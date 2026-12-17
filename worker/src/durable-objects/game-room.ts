import { DurableObject } from 'cloudflare:workers';
import { z } from 'zod';
import { ArchiveService } from '../archive/archive-service';
import { sha256Canonical } from '../archive/chunking';
import { classifyAwsError, redactSecretPatterns } from '../archive/errors';
import type { AnswerRecord, ArchiveMatchInput, QuestionSnapshotItem } from '../archive/types';
import { verifyAdminToken } from '../auth/admin-auth';
import { constantTimeEqual, generateSafeId, generateSecureToken, sha256Hex } from '../auth/tokens';
import { createWorkerDynamoContext } from '../aws/dynamodb-client';
import {
  evaluateExactMatchAnswer,
  isAnswerRevealVisibleForPolicy,
  isScoreVisibleForPolicy,
  OFFICIAL_LIVE_QUIZ_BASE_POINTS,
  OFFICIAL_LIVE_QUIZ_MAX_PLAYERS,
  rankLiveQuizParticipants,
  resolveLiveQuizMatchRules,
  resolveVerificationMode,
  RuleValidationError,
  scoreCustomLiveQuizAnswer,
  scoreOfficialLiveQuizAnswer,
  validateHostCommandRules,
  type CustomQuizRulesConfig,
  type OfficialLiveQuizTimerSec,
  type QuestionType,
} from '../engine/live-quiz-rules';
import {
  assertParticipantExpectedQuestion,
  computeTugLiveProgress,
  computeTugOfWarOutcome,
  generateMirroredUniqueTugQuestionAllocations,
  generateTugParticipantQuestionOrder,
  resolveTugOfWarMatchRules,
  scoreTugOfWarAnswer,
  shuffleQuestionOrderCrypto,
  TUG_ROPE_CENTER,
  validateTugTeamJoin,
  validateTugTeamStartReadiness,
  type TugUniqueSlotSummary,
} from '../engine/tug-of-war-rules';
import {
  GAME_ROOM_MIGRATIONS,
  runSqliteMigrations,
  type SqlStorageLike,
} from '../engine/sqlite-migrations';
import {
  assertEventSeqNotStale,
  computeDeadlineMs,
  computeRemainingMs,
  DEFAULT_DEADLINE_GRACE_MS,
  DEFAULT_RECONNECT_TOKEN_TTL_MS,
  DEFAULT_STALE_INTERRUPTION_THRESHOLD_MS,
  isDeadlinePassed,
  WindowRateLimiter,
} from '../engine/timing';
import type {
  AdminParticipantView,
  CreateMatchPayload,
  EngineSnapshotView,
  FinishReason,
  IdentitySource,
  LiveQuizProgressionMode,
  MatchStatus,
  PublicParticipantView,
  PublicQuestionView,
  RejectedJoinAttemptView,
  RoundStatus,
  SessionRole,
  TugLiveStateView,
  VerificationMode,
  WebSocketSessionAttachment,
} from '../engine/types';
import type { WorkerEnv } from '../env';
import {
  FinishAttemptHttpRequestSchema,
  HostLifecycleCommandSchema,
  JoinMatchRequestSchema,
  ParticipantMyResultsRequestSchema,
  ReconnectHttpRequestSchema,
  RevokeSessionRequestSchema,
  RosterJoinMatchRequestSchema,
  VerifyStudentRequestSchema,
} from '../protocol/http-schemas';
import {
  MAX_WS_MESSAGE_BYTES,
  parseClientWsMessage,
  WS_PROTOCOL_VERSION,
  type ClientWsMessage,
  type ServerWsMessage,
} from '../protocol/ws-protocol';
import { getStudentById } from '../student-registry';
import type { GameCoordinator } from './game-coordinator';

export type HostLifecycleCommandInput = z.infer<typeof HostLifecycleCommandSchema>;

export const DEFAULT_SESSION_TOKEN_TTL_MS = 4 * 3_600_000; // 4 hours
export const DEFAULT_UNAUTH_HANDSHAKE_TIMEOUT_MS = 10_000; // 10 seconds
export const DEFAULT_LEADERBOARD_COALESCE_MS = 300;
export const DEFAULT_MAX_ARCHIVE_ATTEMPTS = 10;
export const DEFAULT_HTTP_RATE_LIMIT_MAX = 20;
export const DEFAULT_HTTP_RATE_LIMIT_WINDOW_MS = 10_000;
export const MAX_PLAYER_LEADERBOARD_ENTRIES = 25;

export class GameRoomError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode: number) {
    super(`[${code}:${statusCode}] ${message}`);
    this.name = 'GameRoomError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

interface MatchStateRow extends Record<string, unknown> {
  id: number;
  match_id: string;
  title: string;
  game_type: 'LIVE_QUIZ' | 'TUG_OF_WAR';
  mode: 'COMPETITION' | 'CUSTOM';
  status: MatchStatus;
  result_reveal_policy: 'IMMEDIATE' | 'SCORE_ONLY' | 'AFTER_MATCH_END' | 'AFTER_ADMIN_PUBLISH' | 'WINNERS_ONLY';
  results_published: number;
  results_published_at_ms: number | null;
  published_version: number;
  created_by_admin_id: string;
  created_at_ms: number;
  started_at_ms: number | null;
  completed_at_ms: number | null;
  paused_at_ms: number | null;
  interrupted_reason: string | null;
  event_seq: number;
  current_question_index: number;
  config_json: string;
  coordinator_sync_pending: number;
  leaderboard_dirty: number;
  match_deadline_at_ms: number | null;
  match_remaining_ms_on_pause: number | null;
}

interface QuestionRow extends Record<string, unknown> {
  question_index: number;
  question_id: string;
  question_type?: QuestionType;
  topic?: string | null;
  prompt: string;
  options_json: string;
  correct_option_id: string;
  accepted_answers_json?: string | null;
  explanation: string;
  time_limit_sec: number;
  base_points: number;
}

interface ParticipantRow extends Record<string, unknown> {
  participant_id: string;
  display_name: string;
  student_id: string;
  team_id: 'A' | 'B' | null;
  score_milli: number;
  total_answer_time_ms: number;
  correct_count: number;
  wrong_count: number;
  unanswered_count: number;
  visibility_change_count: number;
  ready: number;
  joined_at_ms: number;
  finished_at_ms: number | null;
  question_order_json: string | null;
  current_step_index: number;
  current_question_started_at_ms: number | null;
  current_question_deadline_at_ms?: number | null;
  current_question_remaining_ms_on_pause?: number | null;
  disconnected_at_ms: number | null;
  roll_number?: string | null;
  branch?: string | null;
  section?: string | null;
  identity_verified?: number;
  identity_source?: IdentitySource | null;
  finish_reason?: FinishReason | null;
  removed_at_ms?: number | null;
  removed_by_admin_id?: string | null;
}

interface JoinAttemptRow extends Record<string, unknown> {
  attempt_id: number;
  student_id: string;
  display_name: string;
  team_id: string | null;
  reason_code: string;
  message: string;
  attempted_at_ms: number;
}

interface SessionRow extends Record<string, unknown> {
  session_id: string;
  role: SessionRole;
  principal_id: string;
  session_token_hash: string;
  session_token_expires_at_ms: number | null;
  reconnect_token_hash: string | null;
  reconnect_token_expires_at_ms: number | null;
  connected: number;
  last_seen_at_ms: number;
  created_at_ms: number;
  revoked_at_ms: number | null;
}

interface ActiveRoundRow extends Record<string, unknown> {
  id: number;
  question_index: number;
  question_id: string;
  round_status: RoundStatus;
  started_at_ms: number | null;
  deadline_at_ms: number | null;
  remaining_ms_on_pause: number | null;
  closed_at_ms: number | null;
  round_version: number;
}

interface AcceptedAnswerRow extends Record<string, unknown> {
  answer_id: string;
  participant_id: string;
  question_id: string;
  question_index: number;
  selected_option_id: string;
  is_correct: number;
  score_delta_milli: number;
  answer_duration_ms: number;
  accepted_at_ms: number;
  idempotency_key: string;
}

interface OutboxRow extends Record<string, unknown> {
  id: number;
  match_id: string;
  status: 'PENDING' | 'RETRY_PENDING' | 'COMPLETED' | 'PERMANENT_FAILURE';
  attempts: number;
  archive_payload_json: string;
  archive_digest: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  next_retry_at_ms: number | null;
  created_at_ms: number;
  updated_at_ms: number;
  completed_at_ms: number | null;
  publish_sync_status: 'NONE' | 'PENDING' | 'SYNCED' | 'PERMANENT_FAILURE';
  publish_sync_attempts: number;
  publish_next_retry_at_ms: number | null;
}

interface MatchConfigJson {
  readonly defaultRoundGraceMs: number;
  readonly reconnectTokenTtlMs: number;
  readonly sessionTokenTtlMs: number;
  readonly staleInterruptionThresholdMs: number;
  readonly unauthHandshakeTimeoutMs: number;
  readonly leaderboardCoalesceMs: number;
  readonly maxArchiveAttempts: number;
  readonly httpRateLimitMaxRequests: number;
  readonly httpRateLimitWindowMs: number;
  readonly officialTimeLimitSec: OfficialLiveQuizTimerSec | null;
  readonly maxParticipants: number;
  readonly questionDistributionMode: 'SHARED_SET' | 'UNIQUE_PER_PLAYER';
  readonly progressionMode: LiveQuizProgressionMode;
  readonly jumbleQuestions?: boolean;
  readonly uniqueAllocationSummary?: TugUniqueSlotSummary;
  readonly verificationMode: VerificationMode;
  readonly requireRosterVerification?: boolean;
  readonly usePermanentStudentRegistry?: boolean;
  readonly lobbyLocked?: boolean;
  readonly allowTeamSwitch?: boolean;
  readonly teamAName?: string;
  readonly teamBName?: string;
  readonly teamAColor?: string;
  readonly teamBColor?: string;
  readonly announcement?: string | null;
  readonly customConfig: CustomQuizRulesConfig;
}

interface LeaderboardEntryView extends PublicParticipantView {
  readonly rank: number;
}

function hashStringFnv1a(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function shuffleDeterministicSeed<T>(items: readonly T[], seed: string): T[] {
  const out = [...items];
  let state = hashStringFnv1a(seed);
  const nextRand = (): number => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

function toPublicQuestion(
  q: QuestionRow,
  opts?: {
    readonly questionIndexOverride?: number;
    readonly matchId?: string;
    readonly participantId?: string;
    readonly jumbleOptions?: boolean;
  },
): PublicQuestionView {
  const parsedOptions = JSON.parse(q.options_json) as Array<{ optionId: string; label: string }>;
  const options =
    opts?.jumbleOptions && opts.matchId && opts.participantId && parsedOptions.length > 1
      ? shuffleDeterministicSeed(
          parsedOptions,
          `${opts.matchId}#${opts.participantId}#${q.question_id}#opts`,
        )
      : parsedOptions;
  return {
    questionIndex: opts?.questionIndexOverride ?? q.question_index,
    questionId: q.question_id,
    questionType: q.question_type ?? 'MULTIPLE_CHOICE',
    ...(q.topic ? { topic: q.topic } : {}),
    prompt: q.prompt,
    options,
    timeLimitSec: q.time_limit_sec,
    basePoints: q.base_points,
  };
}

function toPublicParticipant(
  p: ParticipantRow,
  connected: boolean,
  revealScores: boolean,
): PublicParticipantView {
  return {
    participantId: p.participant_id,
    displayName: p.display_name,
    teamId: p.team_id,
    scoreMilli: revealScores ? p.score_milli : null,
    totalAnswerTimeMs: revealScores ? p.total_answer_time_ms : null,
    correctCount: revealScores ? p.correct_count : null,
    wrongCount: revealScores ? p.wrong_count : null,
    unansweredCount: revealScores ? p.unanswered_count : null,
    connected,
  };
}

/**
 * Authoritative per-match real-time Durable Object engine backed by SQLite,
 * native WebSocket Hibernation, and Durable Object Alarms.
 */
export class GameRoom extends DurableObject<WorkerEnv> {
  private readonly sql: SqlStorageLike;
  private readonly wsRateLimiter = new WindowRateLimiter(40, 5_000);
  private httpRateLimiter: WindowRateLimiter | null = null;
  private httpRateLimiterKeyConfig = '';
  private lastLeaderboardBroadcastAtMs = 0;
  private leaderboardCoalesceScheduled = false;
  public leaderboardBroadcastCount = 0;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
    this.sql = ctx.storage.sql as unknown as SqlStorageLike;

    ctx.blockConcurrencyWhile(async () => {
      runSqliteMigrations({
        sql: this.sql,
        transactionSync: (fn) => this.ctx.storage.transactionSync(fn),
        migrations: GAME_ROOM_MIGRATIONS,
      });
    });
  }

  private getMatchStateOrThrow(): MatchStateRow {
    const rows = this.sql
      .exec<MatchStateRow>('SELECT * FROM match_state WHERE id = 1')
      .toArray();
    if (rows.length === 0) {
      throw new GameRoomError('NOT_FOUND', 'Match room is not initialized', 404);
    }
    return rows[0];
  }

  private getMatchConfig(state: MatchStateRow): MatchConfigJson {
    const parsed = JSON.parse(state.config_json) as Partial<MatchConfigJson>;
    const verificationMode = resolveVerificationMode(parsed);
    return {
      defaultRoundGraceMs: parsed.defaultRoundGraceMs ?? DEFAULT_DEADLINE_GRACE_MS,
      reconnectTokenTtlMs: parsed.reconnectTokenTtlMs ?? DEFAULT_RECONNECT_TOKEN_TTL_MS,
      sessionTokenTtlMs: parsed.sessionTokenTtlMs ?? DEFAULT_SESSION_TOKEN_TTL_MS,
      staleInterruptionThresholdMs:
        parsed.staleInterruptionThresholdMs ?? DEFAULT_STALE_INTERRUPTION_THRESHOLD_MS,
      unauthHandshakeTimeoutMs:
        parsed.unauthHandshakeTimeoutMs ?? DEFAULT_UNAUTH_HANDSHAKE_TIMEOUT_MS,
      leaderboardCoalesceMs: parsed.leaderboardCoalesceMs ?? DEFAULT_LEADERBOARD_COALESCE_MS,
      maxArchiveAttempts: parsed.maxArchiveAttempts ?? DEFAULT_MAX_ARCHIVE_ATTEMPTS,
      httpRateLimitMaxRequests: parsed.httpRateLimitMaxRequests ?? DEFAULT_HTTP_RATE_LIMIT_MAX,
      httpRateLimitWindowMs: parsed.httpRateLimitWindowMs ?? DEFAULT_HTTP_RATE_LIMIT_WINDOW_MS,
      officialTimeLimitSec: parsed.officialTimeLimitSec ?? null,
      maxParticipants: parsed.maxParticipants ?? OFFICIAL_LIVE_QUIZ_MAX_PLAYERS,
      questionDistributionMode: parsed.questionDistributionMode ?? 'SHARED_SET',
      progressionMode: parsed.progressionMode ?? 'INDEPENDENT',
      jumbleQuestions: parsed.jumbleQuestions ?? false,
      ...(parsed.uniqueAllocationSummary
        ? { uniqueAllocationSummary: parsed.uniqueAllocationSummary }
        : {}),
      verificationMode,
      requireRosterVerification: verificationMode !== 'OPEN',
      usePermanentStudentRegistry: verificationMode === 'PERMANENT_REGISTRY',
      lobbyLocked: parsed.lobbyLocked ?? false,
      allowTeamSwitch: parsed.allowTeamSwitch ?? false,
      teamAName: parsed.teamAName,
      teamBName: parsed.teamBName,
      teamAColor: parsed.teamAColor,
      teamBColor: parsed.teamBColor,
      announcement: parsed.announcement ?? null,
      customConfig: parsed.customConfig
        ? {
            scoringProfile:
              parsed.customConfig.scoringProfile ??
              (parsed.customConfig.negativeMarkingMilli > 0
                ? 'ACCURACY_NEGATIVE'
                : 'ACCURACY_ONLY'),
            negativeMarkingMilli: parsed.customConfig.negativeMarkingMilli ?? 0,
            allowAnswerChange: parsed.customConfig.allowAnswerChange ?? false,
            allowCustomNavigation: parsed.customConfig.allowCustomNavigation ?? false,
            wholeQuizTimerSec: parsed.customConfig.wholeQuizTimerSec ?? null,
            maxParticipants:
              parsed.customConfig.maxParticipants ??
              parsed.maxParticipants ??
              OFFICIAL_LIVE_QUIZ_MAX_PLAYERS,
          }
        : {
            scoringProfile: 'OFFICIAL_PDF',
            negativeMarkingMilli: 0,
            allowAnswerChange: false,
            allowCustomNavigation: false,
            wholeQuizTimerSec: null,
            maxParticipants: parsed.maxParticipants ?? OFFICIAL_LIVE_QUIZ_MAX_PLAYERS,
          },
    };
  }

  private isIndependentLiveQuiz(state: MatchStateRow, config: MatchConfigJson): boolean {
    return state.game_type === 'LIVE_QUIZ' && config.progressionMode === 'INDEPENDENT';
  }

  private isWholeQuizTimerMode(state: MatchStateRow, config: MatchConfigJson): boolean {
    return state.mode === 'CUSTOM' && config.customConfig.wholeQuizTimerSec !== null;
  }

  private canRevealScoresToPlayer(state: MatchStateRow): boolean {
    return isScoreVisibleForPolicy({
      policy: state.result_reveal_policy,
      matchStatus: state.status,
      resultsPublished: state.results_published === 1,
    });
  }

  private canRevealAnswersToPlayer(state: MatchStateRow): boolean {
    return isAnswerRevealVisibleForPolicy({
      policy: state.result_reveal_policy,
      matchStatus: state.status,
      resultsPublished: state.results_published === 1,
    });
  }

  private getActiveRound(): ActiveRoundRow | null {
    const rows = this.sql
      .exec<ActiveRoundRow>('SELECT * FROM active_round WHERE id = 1')
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  private getQuestionCount(): number {
    return this.sql
      .exec<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM match_questions')
      .one().cnt;
  }

  private computeMatchRemainingMs(state: MatchStateRow, nowMs: number): number | null {
    if (state.match_deadline_at_ms !== null) {
      return computeRemainingMs(nowMs, state.match_deadline_at_ms);
    }
    return state.match_remaining_ms_on_pause;
  }

  private getQuestionByIndex(index: number): QuestionRow | null {
    const rows = this.sql
      .exec<QuestionRow>('SELECT * FROM match_questions WHERE question_index = ?', index)
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  private appendEventInTx(eventType: string, payload: unknown, nowMs: number): number {
    const row = this.sql
      .exec<{ event_seq: number }>('SELECT event_seq FROM match_state WHERE id = 1')
      .one();
    const nextSeq = row.event_seq + 1;
    this.sql.exec('UPDATE match_state SET event_seq = ? WHERE id = 1', nextSeq);
    this.sql.exec(
      'INSERT INTO match_events (seq, event_type, payload_json, created_at_ms) VALUES (?, ?, ?, ?)',
      nextSeq,
      eventType,
      JSON.stringify(payload),
      nowMs,
    );
    return nextSeq;
  }

  private saveRecoverySnapshotInTx(seq: number, status: MatchStatus, nowMs: number): void {
    const state = this.getMatchStateOrThrow();
    const round = this.getActiveRound();
    const participantCount = this.sql
      .exec<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM participants WHERE removed_at_ms IS NULL')
      .one().cnt;
    this.sql.exec(
      'INSERT INTO recovery_snapshots (seq, match_status, state_json, created_at_ms) VALUES (?, ?, ?, ?)',
      seq,
      status,
      JSON.stringify({
        matchId: state.match_id,
        status,
        currentQuestionIndex: state.current_question_index,
        round,
        participantCount,
      }),
      nowMs,
    );
  }

  /**
   * Reconciles SQLite `sessions.connected` against live hibernated/active sockets
   * and returns the live connected player principal IDs.
   */
  private reconcileAndGetConnectedPlayers(): Set<string> {
    const connectedPrincipals = new Set<string>();
    const liveSessionIds = new Set<string>();

    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WebSocketSessionAttachment | null;
      if (att?.authenticated) {
        liveSessionIds.add(att.sessionId);
        if (att.role === 'PLAYER') {
          connectedPrincipals.add(att.principalId);
        }
      }
    }

    const dbConnected = this.sql
      .exec<{ session_id: string }>('SELECT session_id FROM sessions WHERE connected = 1')
      .toArray();
    for (const row of dbConnected) {
      if (!liveSessionIds.has(row.session_id)) {
        this.sql.exec('UPDATE sessions SET connected = 0 WHERE session_id = ?', row.session_id);
      }
    }

    return connectedPrincipals;
  }

  private buildPublicParticipants(revealScores: boolean): PublicParticipantView[] {
    const connectedSet = this.reconcileAndGetConnectedPlayers();
    const rows = this.sql
      .exec<ParticipantRow>('SELECT * FROM participants WHERE removed_at_ms IS NULL ORDER BY joined_at_ms ASC')
      .toArray();
    return rows.map((p) =>
      toPublicParticipant(p, connectedSet.has(p.participant_id), revealScores),
    );
  }

  private buildLeaderboard(revealScores: boolean): LeaderboardEntryView[] {
    const connectedSet = this.reconcileAndGetConnectedPlayers();
    const state = this.getMatchStateOrThrow();
    const config = this.getMatchConfig(state);
    const rows = this.sql
      .exec<ParticipantRow>(
        'SELECT * FROM participants WHERE removed_at_ms IS NULL ORDER BY score_milli DESC, total_answer_time_ms ASC, participant_id ASC',
      )
      .toArray();

    if (state.game_type === 'LIVE_QUIZ') {
      const questions = this.sql
        .exec<{ question_id: string; time_limit_sec: number }>(
          'SELECT question_id, time_limit_sec FROM match_questions ORDER BY question_index ASC',
        )
        .toArray();
      const questionTimeMsById = new Map(questions.map((q) => [q.question_id, q.time_limit_sec * 1000]));
      const answeredRows = this.sql
        .exec<{ participant_id: string; question_id: string }>(
          'SELECT participant_id, question_id FROM accepted_answers',
        )
        .toArray();
      const answeredByParticipant = new Map<string, Set<string>>();
      for (const a of answeredRows) {
        let set = answeredByParticipant.get(a.participant_id);
        if (!set) {
          set = new Set<string>();
          answeredByParticipant.set(a.participant_id, set);
        }
        set.add(a.question_id);
      }

      const isWholeQuiz = this.isWholeQuizTimerMode(state, config);
      const wholeQuizDurationMs = (config.customConfig.wholeQuizTimerSec ?? 0) * 1000;
      const isMatchFinal = state.status === 'COMPLETED';
      const defaultOrder = questions.map((q) => q.question_id);

      const rankInputs = rows.map((p) => {
        const answeredSet = answeredByParticipant.get(p.participant_id) ?? new Set<string>();
        const isAttemptClosed = isMatchFinal || p.finished_at_ms !== null;
        let unansweredPenaltyMs = 0;

        if (isAttemptClosed) {
          for (const q of questions) {
            if (!answeredSet.has(q.question_id)) {
              unansweredPenaltyMs += isWholeQuiz
                ? Math.max(q.time_limit_sec * 1000, wholeQuizDurationMs)
                : q.time_limit_sec * 1000;
            }
          }
        } else if (this.isIndependentLiveQuiz(state, config) && !isWholeQuiz) {
          const order = p.question_order_json
            ? (JSON.parse(p.question_order_json) as string[])
            : defaultOrder;
          const limit = Math.min(order.length, Math.max(0, p.current_step_index));
          for (let i = 0; i < limit; i++) {
            const qId = order[i];
            if (!answeredSet.has(qId)) {
              unansweredPenaltyMs += questionTimeMsById.get(qId) ?? 60_000;
            }
          }
        } else if (p.unanswered_count > 0) {
          const avgDurationMs =
            questions.length > 0
              ? Math.round(
                  questions.reduce((acc, q) => acc + q.time_limit_sec * 1000, 0) / questions.length,
                )
              : 60_000;
          unansweredPenaltyMs = p.unanswered_count * avgDurationMs;
        }

        return {
          participantId: p.participant_id,
          scoreMilli: p.score_milli,
          totalAnswerTimeMs: p.total_answer_time_ms,
          unansweredCount: p.unanswered_count,
          unansweredPenaltyMs,
          row: p,
        };
      });

      const ranked = rankLiveQuizParticipants(rankInputs);
      return ranked.map((entry) => ({
        ...toPublicParticipant(
          entry.participant.row,
          connectedSet.has(entry.participant.participantId),
          revealScores,
        ),
        rank: entry.rank,
      }));
    }

    let lastScore: number | null = null;
    let lastTime: number | null = null;
    let lastRank = 0;

    return rows.map((p, index) => {
      let rank: number;
      if (p.score_milli === lastScore && p.total_answer_time_ms === lastTime) {
        rank = lastRank;
      } else {
        rank = index + 1;
        lastScore = p.score_milli;
        lastTime = p.total_answer_time_ms;
        lastRank = rank;
      }
      return {
        ...toPublicParticipant(p, connectedSet.has(p.participant_id), revealScores),
        rank,
      };
    });
  }

  private broadcastLobbySnapshots(
    state: MatchStateRow,
    eventSeq: number,
    includePlayers = false,
  ): void {
    const hostParticipants = this.buildPublicParticipants(true);
    this.broadcastMessage(
      {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'lobby.snapshot',
        eventSeq,
        status: state.status,
        participants: hostParticipants,
      },
      'HOST',
    );

    if (!includePlayers) {
      return;
    }

    const playerParticipants = this.canRevealScoresToPlayer(state)
      ? hostParticipants
      : this.buildPublicParticipants(false);
    this.broadcastMessage(
      {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'lobby.snapshot',
        eventSeq,
        status: state.status,
        participants: playerParticipants.slice(0, MAX_PLAYER_LEADERBOARD_ENTRIES),
      },
      'PLAYER',
    );
  }

  private scheduleLeaderboardCoalesce(nowMs: number, coalesceMs: number): void {
    if (coalesceMs <= 0 || nowMs - this.lastLeaderboardBroadcastAtMs >= coalesceMs) {
      this.flushCoalescedLeaderboard(nowMs, { includePlayers: false });
      return;
    }
    if (this.leaderboardCoalesceScheduled) {
      return;
    }
    this.leaderboardCoalesceScheduled = true;
    const waitMs = Math.max(10, coalesceMs - (nowMs - this.lastLeaderboardBroadcastAtMs));
    this.ctx.waitUntil(
      new Promise<void>((resolve) => {
        setTimeout(() => {
          this.leaderboardCoalesceScheduled = false;
          try {
            this.flushCoalescedLeaderboard(Date.now(), { includePlayers: false });
          } finally {
            resolve();
          }
        }, waitMs);
      }),
    );
  }

  /**
   * Emits at most one coalesced leaderboard update per window:
   * full entries to HOST sockets, and policy-gated capped entries to PLAYER sockets
   * (by default only on post-question/post-match flushes, never per answer).
   */
  public flushCoalescedLeaderboard(
    nowMs = Date.now(),
    options?: { readonly force?: boolean; readonly includePlayers?: boolean },
  ): void {
    const rows = this.sql
      .exec<MatchStateRow>('SELECT * FROM match_state WHERE id = 1')
      .toArray();
    if (rows.length === 0 || (!options?.force && rows[0].leaderboard_dirty === 0)) {
      return;
    }
    const state = rows[0];
    this.sql.exec('UPDATE match_state SET leaderboard_dirty = 0 WHERE id = 1');
    this.lastLeaderboardBroadcastAtMs = nowMs;
    this.leaderboardBroadcastCount += 1;

    const fullEntries = this.buildLeaderboard(true);
    const tugState = this.buildTugLiveState(state);
    this.broadcastMessage(
      {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'leaderboard.updated',
        eventSeq: state.event_seq,
        entries: fullEntries,
        ...(tugState ? { tugState } : {}),
      },
      'HOST',
    );

    if ((options?.includePlayers ?? true) && this.canRevealScoresToPlayer(state)) {
      const playerEntries =
        state.result_reveal_policy === 'WINNERS_ONLY'
          ? fullEntries.filter((entry) => entry.rank <= 3)
          : fullEntries.slice(0, MAX_PLAYER_LEADERBOARD_ENTRIES);
      this.broadcastMessage(
        {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'leaderboard.updated',
          eventSeq: state.event_seq,
          entries: playerEntries,
          ...(tugState ? { tugState } : {}),
        },
        'PLAYER',
      );
    }
  }

  private getQuestionById(questionId: string): QuestionRow | null {
    const rows = this.sql
      .exec<QuestionRow>('SELECT * FROM match_questions WHERE question_id = ?', questionId)
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  private buildTugLiveState(state: MatchStateRow): TugLiveStateView | undefined {
    if (state.game_type !== 'TUG_OF_WAR') {
      return undefined;
    }
    const config = this.getMatchConfig(state);
    const questions = this.sql
      .exec<QuestionRow>('SELECT base_points, time_limit_sec FROM match_questions')
      .toArray();
    const maxTeamPossibleScoreMilliPerPlayer = questions.reduce((sum, q) => {
      if (state.mode === 'CUSTOM') {
        if (config.customConfig.scoringProfile === 'OFFICIAL_PDF') {
          return sum + (OFFICIAL_LIVE_QUIZ_BASE_POINTS + q.time_limit_sec) * 1000;
        }
        if (config.customConfig.scoringProfile === 'ACCURACY_PLUS_SPEED') {
          return sum + (q.base_points + q.time_limit_sec) * 1000;
        }
      }
      return sum + q.base_points * 1000;
    }, 0);
    const participants = this.sql
      .exec<ParticipantRow>('SELECT * FROM participants WHERE removed_at_ms IS NULL ORDER BY participant_id ASC')
      .toArray();
    const progress = computeTugLiveProgress({
      participants: participants.map((p) => ({
        participantId: p.participant_id,
        teamId: p.team_id === 'B' ? 'B' : 'A',
        scoreMilli: p.score_milli,
        totalAnswerTimeMs: p.total_answer_time_ms,
        correctCount: p.correct_count,
        wrongCount: p.wrong_count,
        unansweredCount: p.unanswered_count,
        finished: p.finished_at_ms !== null,
      })),
      maxTeamPossibleScoreMilliPerPlayer,
    });
    const sumTeamField = (
      teamId: 'A' | 'B',
      selector: (p: ParticipantRow) => number,
    ): number =>
      participants.filter((p) => p.team_id === teamId).reduce((acc, p) => acc + selector(p), 0);

    return {
      teams: {
        A: {
          teamId: 'A',
          playerCount: progress.teams.A.playerCount,
          finishedCount: progress.teams.A.completedPlayers,
          totalScoreMilli: progress.teams.A.scoreMilli,
          aggregateAnswerTimeMs: progress.teams.A.totalAnswerTimeMs,
          totalCorrect: progress.teams.A.correctCount,
          totalWrong: progress.teams.A.wrongCount,
          totalUnanswered: sumTeamField('A', (p) => p.unanswered_count),
          stepsCompleted: sumTeamField('A', (p) => p.current_step_index),
        },
        B: {
          teamId: 'B',
          playerCount: progress.teams.B.playerCount,
          finishedCount: progress.teams.B.completedPlayers,
          totalScoreMilli: progress.teams.B.scoreMilli,
          aggregateAnswerTimeMs: progress.teams.B.totalAnswerTimeMs,
          totalCorrect: progress.teams.B.correctCount,
          totalWrong: progress.teams.B.wrongCount,
          totalUnanswered: sumTeamField('B', (p) => p.unanswered_count),
          stepsCompleted: sumTeamField('B', (p) => p.current_step_index),
        },
      },
      leadingTeamId: progress.leaderTeamId,
      ropePosition: progress.ropePosition,
      ropeRange: {
        min: progress.ropeMin,
        center: TUG_ROPE_CENTER,
        max: progress.ropeMax,
      },
    };
  }

  private buildArchivePayloadInTx(state: MatchStateRow, completedAtIso: string): ArchiveMatchInput {
    const questions = this.sql
      .exec<QuestionRow>('SELECT * FROM match_questions ORDER BY question_index ASC')
      .toArray();
    const participants = this.sql
      .exec<ParticipantRow>('SELECT * FROM participants WHERE removed_at_ms IS NULL ORDER BY participant_id ASC')
      .toArray();
    const answers = this.sql
      .exec<AcceptedAnswerRow>('SELECT * FROM accepted_answers ORDER BY question_index ASC')
      .toArray();

    const snapshotQuestions: QuestionSnapshotItem[] = questions.map((q) => {
      const qType = q.question_type ?? 'MULTIPLE_CHOICE';
      const acceptedAnswers = q.accepted_answers_json
        ? (JSON.parse(q.accepted_answers_json) as string[])
        : undefined;
      return {
        questionId: q.question_id,
        orderIndex: q.question_index,
        ...(qType !== 'MULTIPLE_CHOICE' ? { questionType: qType } : {}),
        ...(q.topic ? { topic: q.topic } : {}),
        prompt: q.prompt,
        options: JSON.parse(q.options_json) as Array<{ optionId: string; label: string }>,
        correctOptionId: q.correct_option_id,
        ...(acceptedAnswers ? { acceptedAnswers } : {}),
        explanation: q.explanation,
        timeLimitSec: q.time_limit_sec,
        basePoints: q.base_points,
      };
    });

    const answersByParticipantId: Record<string, AnswerRecord[]> = {};
    for (const p of participants) {
      answersByParticipantId[p.participant_id] = [];
    }
    for (const a of answers) {
      const list = answersByParticipantId[a.participant_id];
      if (list) {
        list.push({
          questionId: a.question_id,
          questionOrder: a.question_index,
          selectedOptionId: a.selected_option_id,
          isCorrect: a.is_correct === 1,
          scoreDeltaMilli: a.score_delta_milli,
          answerDurationMs: a.answer_duration_ms,
          submittedAt: new Date(a.accepted_at_ms).toISOString(),
          idempotencyKey: a.idempotency_key,
        });
      }
    }

    let tugOfWarOutcome: ArchiveMatchInput['summary']['tugOfWarOutcome'];
    let winnerTeamId: ArchiveMatchInput['summary']['winnerTeamId'];
    if (state.game_type === 'TUG_OF_WAR') {
      const maxTeamPossibleScoreMilliPerPlayer = questions.reduce(
        (sum, q) => sum + q.base_points * 1000,
        0,
      );
      tugOfWarOutcome = computeTugOfWarOutcome({
        participants: participants.map((p) => ({
          participantId: p.participant_id,
          teamId: p.team_id === 'B' ? 'B' : 'A',
          scoreMilli: p.score_milli,
          totalAnswerTimeMs: p.total_answer_time_ms,
          correctCount: p.correct_count,
          wrongCount: p.wrong_count,
          unansweredCount: p.unanswered_count,
          finished: p.finished_at_ms !== null,
        })),
        maxTeamPossibleScoreMilliPerPlayer,
      });
      winnerTeamId = tugOfWarOutcome.winnerTeamId;
    }

    return {
      summary: {
        matchId: state.match_id,
        title: state.title,
        gameType: state.game_type,
        mode: state.mode,
        ...(tugOfWarOutcome ? { tugOfWarOutcome, winnerTeamId } : {}),
        resultRevealPolicy: state.result_reveal_policy,
        resultsPublished: state.results_published === 1,
        ...(state.results_published_at_ms !== null
          ? { resultsPublishedAt: new Date(state.results_published_at_ms).toISOString() }
          : {}),
        publishedVersion: state.published_version,
        questionCount: questions.length,
        createdByAdminId: state.created_by_admin_id,
        createdAt: new Date(state.created_at_ms).toISOString(),
        completedAt: completedAtIso,
      },
      questions: snapshotQuestions,
      participants: participants.map((p) => ({
        matchId: state.match_id,
        participantId: p.participant_id,
        displayName: p.display_name,
        studentId: p.student_id,
        ...(p.team_id ? { teamId: p.team_id } : {}),
        scoreMilli: p.score_milli,
        totalAnswerTimeMs: p.total_answer_time_ms,
        correctCount: p.correct_count,
        wrongCount: p.wrong_count,
        unansweredCount: p.unanswered_count,
        visibilityChangeCount: p.visibility_change_count,
        joinedAt: new Date(p.joined_at_ms).toISOString(),
        finishedAt: new Date(p.finished_at_ms ?? state.completed_at_ms ?? Date.now()).toISOString(),
        matchCompletedAt: completedAtIso,
      })),
      answersByParticipantId,
      workerId: `gameroom_${state.match_id}`.slice(0, 64),
    };
  }

  private buildReconnectSnapshot(
    role: SessionRole,
    principalId: string,
    nowMs: number,
  ): Extract<ServerWsMessage, { type: 'reconnect.snapshot' }> {
    const state = this.getMatchStateOrThrow();
    const config = this.getMatchConfig(state);
    const round = this.getActiveRound();
    const isIndepLive = this.isIndependentLiveQuiz(state, config);
    const isWholeQuiz = this.isWholeQuizTimerMode(state, config);
    const questionCount = this.getQuestionCount();

    let currentQuestionRow =
      state.game_type === 'TUG_OF_WAR' || isIndepLive
        ? null
        : state.current_question_index >= 0
          ? this.getQuestionByIndex(state.current_question_index)
          : null;

    const revealScores = role === 'HOST' || this.canRevealScoresToPlayer(state);
    const revealAnswers = role === 'HOST' || this.canRevealAnswersToPlayer(state);

    let myParticipant: PublicParticipantView | null = null;
    let myAcceptedAnswer: Extract<
      ServerWsMessage,
      { type: 'reconnect.snapshot' }
    >['myAcceptedAnswerForActiveRound'] = null;
    let participantFinished = false;
    let participantFinishedAtMs: number | null = null;
    let participantFinishReason: FinishReason | null = null;
    let currentStepIndex: number | undefined;
    let quizQuestions: PublicQuestionView[] | undefined;
    let savedAnswers: Extract<ServerWsMessage, { type: 'reconnect.snapshot' }>['savedAnswers'];
    let playerActiveRoundOverride: Extract<
      ServerWsMessage,
      { type: 'reconnect.snapshot' }
    >['activeRound'] = null;

    if (role === 'PLAYER') {
      const pRows = this.sql
        .exec<ParticipantRow>('SELECT * FROM participants WHERE participant_id = ?', principalId)
        .toArray();
      if (pRows.length > 0) {
        const participant = pRows[0];
        participantFinished = participant.finished_at_ms !== null;
        participantFinishedAtMs = participant.finished_at_ms ?? null;
        participantFinishReason = (participant.finish_reason ?? null) as FinishReason | null;
        currentStepIndex = participant.current_step_index;

        const revealOwnParticipantStats =
          revealScores || (isIndepLive && (participantFinished || state.status === 'COMPLETED'));
        myParticipant = toPublicParticipant(participant, true, revealOwnParticipantStats);

        if (state.game_type === 'TUG_OF_WAR' && round && state.status !== 'CREATED' && state.status !== 'LOBBY') {
          const questionOrder = participant.question_order_json
            ? (JSON.parse(participant.question_order_json) as string[])
            : [];
          if (participant.current_step_index < questionOrder.length) {
            currentQuestionRow = this.getQuestionById(questionOrder[participant.current_step_index]);
          }
        } else if (
          isIndepLive &&
          state.status !== 'CREATED' &&
          state.status !== 'LOBBY' &&
          state.status !== 'CANCELLED'
        ) {
          const allQuestions = this.sql
            .exec<QuestionRow>('SELECT * FROM match_questions ORDER BY question_index ASC')
            .toArray();
          const allAnswers = this.sql
            .exec<AcceptedAnswerRow>(
              'SELECT * FROM accepted_answers WHERE participant_id = ?',
              principalId,
            )
            .toArray();
          savedAnswers = {};
          for (const a of allAnswers) {
            savedAnswers[a.question_id] = {
              questionId: a.question_id,
              selectedOptionId: a.selected_option_id,
              acceptedAtMs: a.accepted_at_ms,
              answerDurationMs: a.answer_duration_ms,
              ...(revealAnswers
                ? { isCorrect: a.is_correct === 1, scoreDeltaMilli: a.score_delta_milli }
                : {}),
            };
          }

          if (isWholeQuiz) {
            const questionOrder = participant.question_order_json
              ? (JSON.parse(participant.question_order_json) as string[])
              : allQuestions.map((q) => q.question_id);
            const qById = new Map(allQuestions.map((q) => [q.question_id, q]));
            const orderedRows = questionOrder
              .map((qId) => qById.get(qId))
              .filter((q): q is QuestionRow => q !== undefined);
            const effectiveRows = orderedRows.length > 0 ? orderedRows : allQuestions;
            const shouldJumbleOptions = Boolean(config.jumbleQuestions);
            quizQuestions = effectiveRows.map((q, stepIdx) =>
              toPublicQuestion(q, {
                questionIndexOverride: stepIdx,
                matchId: state.match_id,
                participantId: principalId,
                jumbleOptions: shouldJumbleOptions,
              }),
            );
            const targetIdx = Math.max(
              0,
              Math.min(effectiveRows.length - 1, participant.current_step_index),
            );
            currentQuestionRow = participantFinished ? null : (effectiveRows[targetIdx] ?? null);
            const matchRemMs =
              state.status === 'PAUSED' || state.status === 'INTERRUPTED'
                ? Math.max(0, state.match_remaining_ms_on_pause ?? 0)
                : state.match_deadline_at_ms !== null
                  ? computeRemainingMs(nowMs, state.match_deadline_at_ms)
                  : 0;
            playerActiveRoundOverride = currentQuestionRow
              ? {
                  questionIndex: targetIdx,
                  questionId: currentQuestionRow.question_id,
                  roundStatus:
                    state.status === 'COMPLETED' || participantFinished ? 'CLOSED' : 'ACTIVE',
                  startedAtMs: state.started_at_ms,
                  deadlineAtMs: state.match_deadline_at_ms,
                  remainingMs:
                    state.status === 'COMPLETED' || participantFinished ? 0 : matchRemMs,
                }
              : null;
          } else {
            const questionOrder = participant.question_order_json
              ? (JSON.parse(participant.question_order_json) as string[])
              : allQuestions.map((q) => q.question_id);
            if (!participantFinished && participant.current_step_index < questionOrder.length) {
              currentQuestionRow = this.getQuestionById(questionOrder[participant.current_step_index]);
            }
            if (currentQuestionRow) {
              const pRemMs =
                state.status === 'PAUSED' || state.status === 'INTERRUPTED'
                  ? Math.max(0, participant.current_question_remaining_ms_on_pause ?? 0)
                  : participant.current_question_deadline_at_ms != null
                    ? computeRemainingMs(nowMs, participant.current_question_deadline_at_ms)
                    : 0;
              playerActiveRoundOverride = {
                questionIndex: participant.current_step_index,
                questionId: currentQuestionRow.question_id,
                roundStatus:
                  state.status === 'COMPLETED' || participantFinished ? 'CLOSED' : 'ACTIVE',
                startedAtMs: participant.current_question_started_at_ms,
                deadlineAtMs: participant.current_question_deadline_at_ms ?? null,
                remainingMs: state.status === 'COMPLETED' || participantFinished ? 0 : pRemMs,
              };
            }
          }
        }
      }
      if (currentQuestionRow || round) {
        const targetQuestionId = currentQuestionRow?.question_id ?? round?.question_id;
        if (targetQuestionId) {
          const aRows = this.sql
            .exec<AcceptedAnswerRow>(
              'SELECT * FROM accepted_answers WHERE participant_id = ? AND question_id = ?',
              principalId,
              targetQuestionId,
            )
            .toArray();
          if (aRows.length > 0) {
            const ans = aRows[0];
            myAcceptedAnswer = {
              questionId: ans.question_id,
              selectedOptionId: ans.selected_option_id,
              acceptedAtMs: ans.accepted_at_ms,
              answerDurationMs: ans.answer_duration_ms,
              ...(revealAnswers
                ? { isCorrect: ans.is_correct === 1, scoreDeltaMilli: ans.score_delta_milli }
                : {}),
            };
          }
        }
      }
    }

    const activeRoundView =
      role === 'PLAYER' && isIndepLive
        ? playerActiveRoundOverride
        : round
          ? {
              questionIndex: round.question_index,
              questionId: round.question_id,
              roundStatus: round.round_status,
              startedAtMs: round.started_at_ms,
              deadlineAtMs: round.deadline_at_ms,
              remainingMs:
                round.round_status === 'ACTIVE'
                  ? state.status === 'PAUSED' || state.status === 'INTERRUPTED'
                    ? Math.max(0, round.remaining_ms_on_pause ?? 0)
                    : round.deadline_at_ms !== null
                      ? computeRemainingMs(nowMs, round.deadline_at_ms)
                      : 0
                  : 0,
            }
          : null;

    // For Independent Live Quiz, global leaderboard stays strictly hidden from players until results are published
    // (or policy is IMMEDIATE / AFTER_MATCH_END && COMPLETED).
    const allowPlayerGlobalLeaderboard = isIndepLive
      ? state.results_published === 1 ||
        state.result_reveal_policy === 'IMMEDIATE' ||
        (state.result_reveal_policy === 'AFTER_MATCH_END' && state.status === 'COMPLETED')
      : revealScores && state.status !== 'CREATED' && state.status !== 'LOBBY';

    const leaderboard =
      role === 'HOST'
        ? this.buildLeaderboard(true)
        : allowPlayerGlobalLeaderboard && state.status !== 'CREATED' && state.status !== 'LOBBY'
          ? state.result_reveal_policy === 'WINNERS_ONLY'
            ? this.buildLeaderboard(true).filter((entry) => entry.rank <= 3)
            : this.buildLeaderboard(true).slice(0, MAX_PLAYER_LEADERBOARD_ENTRIES)
          : [];

    const tugState =
      state.game_type === 'TUG_OF_WAR' &&
      (role === 'HOST' || (revealScores && state.status !== 'CREATED' && state.status !== 'LOBBY'))
        ? this.buildTugLiveState(state)
        : undefined;

    return {
      protocolVersion: WS_PROTOCOL_VERSION,
      messageId: generateSafeId('msg', 6),
      matchId: state.match_id,
      type: 'reconnect.snapshot',
      eventSeq: state.event_seq,
      role,
      principalId,
      matchStatus: state.status,
      interruptedReason: state.interrupted_reason,
      resultsPublished: state.results_published === 1,
      timerMode: isWholeQuiz ? 'WHOLE_QUIZ' : 'PER_QUESTION',
      progressionMode: config.progressionMode,
      matchDeadlineAtMs: state.match_deadline_at_ms,
      participantFinished,
      participantFinishedAtMs,
      ...(participantFinishReason ? { finishReason: participantFinishReason } : {}),
      questionCount,
      ...(currentStepIndex !== undefined ? { currentStepIndex } : {}),
      ...(quizQuestions ? { quizQuestions } : {}),
      ...(savedAnswers ? { savedAnswers } : {}),
      currentQuestion: currentQuestionRow
        ? role === 'PLAYER' && state.game_type === 'LIVE_QUIZ'
          ? toPublicQuestion(currentQuestionRow, {
              questionIndexOverride:
                playerActiveRoundOverride?.questionIndex ?? currentQuestionRow.question_index,
              matchId: state.match_id,
              participantId: principalId,
              jumbleOptions: Boolean(config.jumbleQuestions),
            })
          : toPublicQuestion(currentQuestionRow)
        : null,
      activeRound: activeRoundView,
      myParticipant,
      myAcceptedAnswerForActiveRound: myAcceptedAnswer,
      leaderboard,
      ...(tugState ? { tugState } : {}),
      serverNowMs: nowMs,
    };
  }

  private broadcastMessage(message: ServerWsMessage, filterRole?: SessionRole): void {
    const serialized = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WebSocketSessionAttachment | null;
      if (!att?.authenticated) {
        continue;
      }
      if (filterRole && att.role !== filterRole) {
        continue;
      }
      try {
        ws.send(serialized);
      } catch {
        // Ignore stale closing sockets; webSocketClose/webSocketError cleans up.
      }
    }
  }

  private sendWs(ws: WebSocket, message: ServerWsMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Ignore closing/disconnected socket errors safely.
    }
  }

  private broadcastServerMessageWithPrivacy(msg: ServerWsMessage, state: MatchStateRow): void {
    if (msg.type === 'match.state' && state.game_type === 'TUG_OF_WAR') {
      const tugState = this.buildTugLiveState(state);
      const hostMsg: ServerWsMessage = tugState ? { ...msg, tugState } : msg;
      this.broadcastMessage(hostMsg, 'HOST');
      const playerMsg: ServerWsMessage =
        this.canRevealScoresToPlayer(state) && tugState ? { ...msg, tugState } : msg;
      this.broadcastMessage(playerMsg, 'PLAYER');
      return;
    }
    this.broadcastMessage(msg);
  }

  private sendToPrincipal(
    role: SessionRole,
    principalId: string,
    message: ServerWsMessage,
  ): void {
    const serialized = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WebSocketSessionAttachment | null;
      if (!att?.authenticated || att.role !== role || att.principalId !== principalId) {
        continue;
      }
      try {
        ws.send(serialized);
      } catch {
        // Ignore stale closing sockets.
      }
    }
  }

  private async rescheduleNextAlarm(nowMs: number): Promise<void> {
    const candidates: number[] = [];

    const stateRows = this.sql
      .exec<MatchStateRow>('SELECT * FROM match_state WHERE id = 1')
      .toArray();
    if (stateRows.length > 0) {
      const state = stateRows[0];
      const config = this.getMatchConfig(state);
      if (state.status === 'IN_PROGRESS') {
        const round = this.getActiveRound();
        if (round && round.round_status === 'ACTIVE' && round.deadline_at_ms !== null) {
          candidates.push(round.deadline_at_ms);
        }
        if (state.match_deadline_at_ms !== null) {
          candidates.push(state.match_deadline_at_ms);
        }
        if (this.isIndependentLiveQuiz(state, config) && !this.isWholeQuizTimerMode(state, config)) {
          const minRow = this.sql
            .exec<{ min_deadline: number | null }>(
              `SELECT MIN(current_question_deadline_at_ms) AS min_deadline
               FROM participants
               WHERE removed_at_ms IS NULL
                 AND finished_at_ms IS NULL
                 AND current_question_deadline_at_ms IS NOT NULL`,
            )
            .one();
          if (minRow.min_deadline !== null) {
            candidates.push(minRow.min_deadline);
          }
        }
      }
      if (state.coordinator_sync_pending === 1) {
        candidates.push(nowMs + 2_000);
      }
    }

    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WebSocketSessionAttachment | null;
      if (att && !att.authenticated && att.authDeadlineMs !== undefined) {
        candidates.push(att.authDeadlineMs);
      }
    }

    const outboxRows = this.sql
      .exec<OutboxRow>('SELECT * FROM archive_outbox WHERE id = 1')
      .toArray();
    if (outboxRows.length > 0) {
      const ob = outboxRows[0];
      if (ob.status === 'PENDING' || ob.status === 'RETRY_PENDING') {
        candidates.push(ob.next_retry_at_ms ?? nowMs + 500);
      }
      if (ob.publish_sync_status === 'PENDING') {
        candidates.push(ob.publish_next_retry_at_ms ?? nowMs + 500);
      }
    }

    if (candidates.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const earliest = Math.min(...candidates);
    await this.ctx.storage.setAlarm(Math.max(nowMs + 1, earliest));
  }

  private async syncCoordinatorBestEffort(params: {
    readonly matchId: string;
    readonly status: MatchStatus;
    readonly updatedAtMs: number;
    readonly endedAtMs?: number | null;
  }): Promise<boolean> {
    try {
      const coordNs = this.env.GAME_COORDINATOR as unknown as DurableObjectNamespace<GameCoordinator>;
      const stub = coordNs.getByName('global');
      await stub.syncMatchStatus(params);
      this.sql.exec('UPDATE match_state SET coordinator_sync_pending = 0 WHERE id = 1');
      return true;
    } catch {
      this.sql.exec('UPDATE match_state SET coordinator_sync_pending = 1 WHERE id = 1');
      return false;
    }
  }

  /**
   * Initializes immutable match metadata and question snapshot once.
   */
  public async initializeMatch(params: {
    readonly matchId: string;
    readonly adminId: string;
    readonly payload: CreateMatchPayload;
  }): Promise<{ readonly initialized: true; readonly matchId: string }> {
    const nowMs = Date.now();

    const orderedQuestions = [...params.payload.questions].sort(
      (a, b) => a.orderIndex - b.orderIndex,
    );
    const seenQIds = new Set<string>();
    const seenOrderIdx = new Set<number>();

    for (let i = 0; i < orderedQuestions.length; i++) {
      const q = orderedQuestions[i];
      if (seenQIds.has(q.questionId)) {
        throw new GameRoomError('DUPLICATE_QUESTION_ID', `Duplicate questionId: ${q.questionId}`, 400);
      }
      if (seenOrderIdx.has(q.orderIndex)) {
        throw new GameRoomError('DUPLICATE_ORDER_INDEX', `Duplicate orderIndex: ${q.orderIndex}`, 400);
      }
      const qType = q.questionType ?? 'MULTIPLE_CHOICE';
      if (qType === 'MULTIPLE_CHOICE') {
        if (q.options.length < 2) {
          throw new GameRoomError(
            'INVALID_QUESTION_OPTIONS',
            `Multiple choice question "${q.questionId}" requires at least 2 options`,
            400,
          );
        }
        if (!q.options.some((o) => o.optionId === q.correctOptionId)) {
          throw new GameRoomError(
            'INVALID_CORRECT_OPTION',
            `correctOptionId "${q.correctOptionId}" not present in options for "${q.questionId}"`,
            400,
          );
        }
      } else {
        const accepted = (q.acceptedAnswers && q.acceptedAnswers.length > 0
          ? q.acceptedAnswers
          : [q.correctOptionId]
        )
          .map((a) => a.trim())
          .filter((a) => a.length > 0);
        if (accepted.length === 0) {
          throw new GameRoomError(
            'INVALID_EXACT_MATCH_ANSWER',
            `Exact-match question "${q.questionId}" requires at least one non-empty accepted answer`,
            400,
          );
        }
      }
      seenQIds.add(q.questionId);
      seenOrderIdx.add(q.orderIndex);
    }

    let resolvedOfficialTimeLimitSec: OfficialLiveQuizTimerSec | null = null;
    let resolvedMaxParticipants: number;
    let resolvedCustomConfig: CustomQuizRulesConfig;
    try {
      if (params.payload.gameType === 'TUG_OF_WAR') {
        if ((params.payload.config?.questionDistributionMode ?? 'SHARED_SET') === 'UNIQUE_PER_PLAYER' && params.payload.mode !== 'CUSTOM') {
          throw new GameRoomError('OFFICIAL_RULES_LOCKED', 'Unique question allocation changes the official PDF rule that every player answers every question. Select Custom Mode to use it.', 400);
        }
        const tugRules = resolveTugOfWarMatchRules(params.payload);
        resolvedMaxParticipants = tugRules.maxTotalPlayers;
        resolvedCustomConfig = {
          scoringProfile:
            params.payload.mode === 'CUSTOM'
              ? (params.payload.config?.customConfig?.scoringProfile ?? 'ACCURACY_ONLY')
              : 'OFFICIAL_PDF',
          negativeMarkingMilli:
            params.payload.mode === 'CUSTOM' &&
            params.payload.config?.customConfig?.scoringProfile === 'ACCURACY_NEGATIVE'
              ? (params.payload.config.customConfig.negativeMarkingMilli ?? 0)
              : 0,
          allowAnswerChange: false,
          allowCustomNavigation: false,
          wholeQuizTimerSec:
            params.payload.mode === 'CUSTOM'
              ? (params.payload.config?.customConfig?.wholeQuizTimerSec ?? null)
              : null,
          maxParticipants: tugRules.maxTotalPlayers,
        };
      } else {
        const liveRules = resolveLiveQuizMatchRules(params.payload);
        resolvedOfficialTimeLimitSec = liveRules.officialTimeLimitSec;
        resolvedMaxParticipants = liveRules.maxParticipants;
        resolvedCustomConfig = liveRules.custom;
      }
    } catch (err) {
      if (err instanceof RuleValidationError) {
        throw new GameRoomError(err.code, err.message, err.status);
      }
      throw err;
    }

    const verificationMode = resolveVerificationMode(params.payload.config);
    const usePermanentStudentRegistry = verificationMode === 'PERMANENT_REGISTRY';
    const requireRosterVerification = verificationMode !== 'OPEN';
    const progressionMode: LiveQuizProgressionMode =
      params.payload.config?.progressionMode ?? 'INDEPENDENT';
    const config: MatchConfigJson = {
      defaultRoundGraceMs: params.payload.config?.defaultRoundGraceMs ?? DEFAULT_DEADLINE_GRACE_MS,
      reconnectTokenTtlMs:
        params.payload.config?.reconnectTokenTtlMs ?? DEFAULT_RECONNECT_TOKEN_TTL_MS,
      sessionTokenTtlMs:
        params.payload.config?.sessionTokenTtlMs ?? DEFAULT_SESSION_TOKEN_TTL_MS,
      staleInterruptionThresholdMs:
        params.payload.config?.staleInterruptionThresholdMs ??
        DEFAULT_STALE_INTERRUPTION_THRESHOLD_MS,
      unauthHandshakeTimeoutMs:
        params.payload.config?.unauthHandshakeTimeoutMs ?? DEFAULT_UNAUTH_HANDSHAKE_TIMEOUT_MS,
      leaderboardCoalesceMs:
        params.payload.config?.leaderboardCoalesceMs ?? DEFAULT_LEADERBOARD_COALESCE_MS,
      maxArchiveAttempts:
        params.payload.config?.maxArchiveAttempts ?? DEFAULT_MAX_ARCHIVE_ATTEMPTS,
      httpRateLimitMaxRequests:
        params.payload.config?.httpRateLimitMaxRequests ?? DEFAULT_HTTP_RATE_LIMIT_MAX,
      httpRateLimitWindowMs:
        params.payload.config?.httpRateLimitWindowMs ?? DEFAULT_HTTP_RATE_LIMIT_WINDOW_MS,
      officialTimeLimitSec: resolvedOfficialTimeLimitSec,
      maxParticipants: resolvedMaxParticipants,
      questionDistributionMode: params.payload.config?.questionDistributionMode ?? 'SHARED_SET',
      progressionMode,
      jumbleQuestions: Boolean(params.payload.config?.jumbleQuestions),
      verificationMode,
      requireRosterVerification,
      usePermanentStudentRegistry,
      customConfig: resolvedCustomConfig,
    };

    const authorizedRoster = params.payload.config?.authorizedRoster ?? [];
    if (verificationMode === 'MATCH_ROSTER' && authorizedRoster.length === 0) {
      throw new GameRoomError(
        'ROSTER_REQUIRED',
        'Authorized student roster entries are required when Match-Specific Roster Verification is enabled',
        400,
      );
    }

    const persistedQuestions = config.jumbleQuestions
      ? shuffleQuestionOrderCrypto(orderedQuestions)
      : orderedQuestions;

    this.ctx.storage.transactionSync(() => {
      const existing = this.sql
        .exec<MatchStateRow>('SELECT * FROM match_state WHERE id = 1')
        .toArray();
      if (existing.length > 0) {
        if (existing[0].match_id !== params.matchId) {
          throw new GameRoomError('MATCH_ID_MISMATCH', 'Room already bound to a different matchId', 409);
        }
        return;
      }

      this.sql.exec(
        `INSERT INTO match_state (
          id, match_id, title, game_type, mode, status, result_reveal_policy,
          results_published, published_version, created_by_admin_id, created_at_ms,
          event_seq, current_question_index, config_json
        ) VALUES (1, ?, ?, ?, ?, 'CREATED', ?, 0, 0, ?, ?, 1, -1, ?)`,
        params.matchId,
        params.payload.title,
        params.payload.gameType,
        params.payload.mode,
        params.payload.resultRevealPolicy,
        params.adminId,
        nowMs,
        JSON.stringify(config),
      );

      for (let i = 0; i < persistedQuestions.length; i++) {
        const q = persistedQuestions[i];
        const qType = q.questionType ?? 'MULTIPLE_CHOICE';
        const acceptedAnswers =
          qType === 'EXACT_MATCH'
            ? (q.acceptedAnswers && q.acceptedAnswers.length > 0
                ? q.acceptedAnswers
                : [q.correctOptionId]
              )
                .map((a) => a.trim())
                .filter((a) => a.length > 0)
            : null;
        this.sql.exec(
          `INSERT INTO match_questions (
            question_index, question_id, question_type, topic, prompt, options_json,
            correct_option_id, accepted_answers_json, explanation, time_limit_sec, base_points
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          i,
          q.questionId,
          qType,
          q.topic?.trim() || null,
          q.prompt,
          JSON.stringify(qType === 'EXACT_MATCH' ? [] : q.options),
          qType === 'EXACT_MATCH' ? (acceptedAnswers?.[0] ?? q.correctOptionId.trim()) : q.correctOptionId,
          acceptedAnswers ? JSON.stringify(acceptedAnswers) : null,
          q.explanation,
          q.timeLimitSec,
          q.basePoints,
        );
      }

      if (config.verificationMode === 'MATCH_ROSTER' && authorizedRoster.length > 0) {
        const seenRosterIds = new Set<string>();
        for (const entry of authorizedRoster) {
          const normalizedId = entry.studentId.trim().toUpperCase();
          if (seenRosterIds.has(normalizedId)) {
            throw new GameRoomError(
              'DUPLICATE_ROSTER_STUDENT_ID',
              `Authorized roster contains duplicate Student ID "${normalizedId}"`,
              400,
            );
          }
          seenRosterIds.add(normalizedId);
          this.sql.exec(
            `INSERT INTO match_roster (student_id, full_name, roll_number, branch, section, verified_participant_id)
             VALUES (?, ?, ?, ?, ?, NULL)`,
            normalizedId,
            entry.fullName.trim(),
            entry.rollNumber?.trim() || null,
            entry.branch?.trim() || null,
            entry.section?.trim() || null,
          );
        }
      }

      this.sql.exec(
        'INSERT INTO match_events (seq, event_type, payload_json, created_at_ms) VALUES (1, ?, ?, ?)',
        'match.created',
        JSON.stringify({ matchId: params.matchId, status: 'CREATED' }),
        nowMs,
      );
      this.saveRecoverySnapshotInTx(1, 'CREATED', nowMs);
    });

    return { initialized: true, matchId: params.matchId };
  }

  private enforceHttpRateLimit(clientKey: string, scope: 'join' | 'reconnect' | 'verify'): void {
    const state = this.getMatchStateOrThrow();
    const config = this.getMatchConfig(state);
    const sig = `${config.httpRateLimitMaxRequests}:${config.httpRateLimitWindowMs}`;
    if (!this.httpRateLimiter || this.httpRateLimiterKeyConfig !== sig) {
      this.httpRateLimiter = new WindowRateLimiter(
        config.httpRateLimitMaxRequests,
        config.httpRateLimitWindowMs,
      );
      this.httpRateLimiterKeyConfig = sig;
    }
    if (!this.httpRateLimiter.allow(`${scope}:${clientKey}`, Date.now())) {
      throw new GameRoomError(
        'RATE_LIMITED',
        `Too many ${scope} requests; please retry shortly`,
        429,
      );
    }
  }

  private recordRejectedJoinAttempt(params: {
    readonly studentId: string;
    readonly displayName: string;
    readonly teamId?: string | null;
    readonly reasonCode: string;
    readonly message: string;
  }): void {
    try {
      this.sql.exec(
        `INSERT INTO join_attempts (student_id, display_name, team_id, reason_code, message, attempted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)`,
        params.studentId.slice(0, 32),
        params.displayName.slice(0, 80),
        params.teamId ?? null,
        params.reasonCode,
        params.message.slice(0, 240),
        Date.now(),
      );
      this.sql.exec(
        `DELETE FROM join_attempts WHERE attempt_id NOT IN (
           SELECT attempt_id FROM join_attempts ORDER BY attempt_id DESC LIMIT 200
         )`,
      );
    } catch {
      // Never block error reporting if audit table insert fails.
    }
  }

  /**
   * Authoritatively verifies a Student ID prior to joining according to the match's
   * configured verification mode (`OPEN`, `PERMANENT_REGISTRY`, or `MATCH_ROSTER`).
   * Rate-limited per client key and never leaks unrelated student records.
   */
  public async verifyStudentForJoin(
    rawBody: unknown,
    clientKey = 'anonymous',
  ): Promise<{
    readonly matchId: string;
    readonly verificationMode: VerificationMode;
    readonly verified: boolean;
    readonly canJoin: boolean;
    readonly allowManualEntry: boolean;
    readonly identitySource: IdentitySource | null;
    readonly reasonCode?: string;
    readonly message: string;
    readonly student: {
      readonly studentId: string;
      readonly fullName: string;
      readonly rollNumber: string | null;
      readonly branch: string | null;
      readonly section: string | null;
    } | null;
  }> {
    this.enforceHttpRateLimit(clientKey, 'verify');

    const parsed = VerifyStudentRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      const rawId =
        rawBody && typeof rawBody === 'object' && 'studentId' in rawBody
          ? String((rawBody as { studentId?: unknown }).studentId ?? '').trim()
          : '';
      const rollHint = /^\d{1,3}$/.test(rawId)
        ? ' Use your 7-character Student ID (e.g., O123456), not your class Roll Number.'
        : '';
      throw new GameRoomError(
        'INVALID_STUDENT_ID_FORMAT',
        `${parsed.error.issues.map((i) => i.message).join('; ')}${rollHint}`,
        400,
      );
    }

    const state = this.getMatchStateOrThrow();
    if (state.status !== 'LOBBY') {
      throw new GameRoomError(
        state.status === 'CREATED'
          ? 'REGISTRATION_LOCKED'
          : state.status === 'COMPLETED' || state.status === 'CANCELLED'
            ? 'MATCH_CLOSED'
            : 'MATCH_ALREADY_STARTED',
        state.status === 'CREATED'
          ? 'Waiting room is not open yet.'
          : state.status === 'COMPLETED' || state.status === 'CANCELLED'
            ? 'This match has already ended.'
            : 'This match is already in progress and closed to new joins.',
        409,
      );
    }

    const config = this.getMatchConfig(state);
    if (config.lobbyLocked) {
      throw new GameRoomError(
        'REGISTRATION_LOCKED',
        'Waiting room joining is currently locked by the host.',
        409,
      );
    }
    const normalizedStudentId = parsed.data.studentId.trim().toUpperCase();

    const alreadyJoined = this.sql
      .exec<{ participant_id: string }>(
        'SELECT participant_id FROM participants WHERE student_id = ? AND removed_at_ms IS NULL',
        normalizedStudentId,
      )
      .toArray();
    if (alreadyJoined.length > 0) {
      return {
        matchId: state.match_id,
        verificationMode: config.verificationMode,
        verified: false,
        canJoin: false,
        allowManualEntry: false,
        identitySource: null,
        reasonCode: 'DUPLICATE_STUDENT_ID',
        message: 'This Student ID is already registered in this match.',
        student: null,
      };
    }

    if (config.verificationMode === 'MATCH_ROSTER') {
      const rosterRows = this.sql
        .exec<{
          student_id: string;
          full_name: string;
          roll_number: string | null;
          branch: string | null;
          section: string | null;
          verified_participant_id: string | null;
        }>(
          'SELECT student_id, full_name, roll_number, branch, section, verified_participant_id FROM match_roster WHERE student_id = ?',
          normalizedStudentId,
        )
        .toArray();
      if (rosterRows.length === 0) {
        return {
          matchId: state.match_id,
          verificationMode: 'MATCH_ROSTER',
          verified: false,
          canJoin: false,
          allowManualEntry: false,
          identitySource: null,
          reasonCode: 'ROSTER_NOT_AUTHORIZED',
          message: 'Student ID was not found on the authorized roster for this competition.',
          student: null,
        };
      }
      const entry = rosterRows[0];
      if (entry.verified_participant_id) {
        return {
          matchId: state.match_id,
          verificationMode: 'MATCH_ROSTER',
          verified: false,
          canJoin: false,
          allowManualEntry: false,
          identitySource: null,
          reasonCode: 'DUPLICATE_STUDENT_ID',
          message: 'This authorized Student ID has already checked in.',
          student: null,
        };
      }
      return {
        matchId: state.match_id,
        verificationMode: 'MATCH_ROSTER',
        verified: true,
        canJoin: true,
        allowManualEntry: false,
        identitySource: 'MATCH_ROSTER',
        message: 'Verified against the authorized match roster.',
        student: {
          studentId: entry.student_id,
          fullName: entry.full_name,
          rollNumber: entry.roll_number,
          branch: entry.branch,
          section: entry.section,
        },
      };
    }

    if (config.verificationMode === 'PERMANENT_REGISTRY') {
      if (!this.env.STUDENT_REGISTRY) {
        throw new GameRoomError(
          'STUDENT_REGISTRY_NOT_CONFIGURED',
          'Permanent campus Student Registry is not configured for this environment.',
          503,
        );
      }
      let d1Record: Awaited<ReturnType<typeof getStudentById>> = null;
      try {
        d1Record = await getStudentById(this.env, normalizedStudentId);
      } catch {
        throw new GameRoomError(
          'REGISTRY_LOOKUP_FAILED',
          'Unable to verify Student ID right now. Please try again.',
          503,
        );
      }
      if (!d1Record) {
        return {
          matchId: state.match_id,
          verificationMode: 'PERMANENT_REGISTRY',
          verified: false,
          canJoin: false,
          allowManualEntry: false,
          identitySource: null,
          reasonCode: 'ROSTER_NOT_AUTHORIZED',
          message: 'Student ID was not found in the permanent campus Student Registry.',
          student: null,
        };
      }
      if (!d1Record.isActive) {
        return {
          matchId: state.match_id,
          verificationMode: 'PERMANENT_REGISTRY',
          verified: false,
          canJoin: false,
          allowManualEntry: false,
          identitySource: null,
          reasonCode: 'STUDENT_INACTIVE',
          message: 'This Student ID is currently marked inactive in the Student Registry.',
          student: null,
        };
      }
      return {
        matchId: state.match_id,
        verificationMode: 'PERMANENT_REGISTRY',
        verified: true,
        canJoin: true,
        allowManualEntry: false,
        identitySource: 'PERMANENT_REGISTRY',
        message: 'Verified against the permanent campus Student Registry.',
        student: {
          studentId: d1Record.studentId,
          fullName: d1Record.fullName,
          rollNumber: d1Record.rollNumber ?? null,
          branch: d1Record.branch ?? null,
          section: d1Record.section ?? null,
        },
      };
    }

    // OPEN mode: attempt optional D1 lookup; if found and active, verify officially; otherwise allow manual entry.
    let d1Record: Awaited<ReturnType<typeof getStudentById>> = null;
    if (this.env.STUDENT_REGISTRY) {
      try {
        d1Record = await getStudentById(this.env, normalizedStudentId);
      } catch {
        d1Record = null;
      }
    }
    if (d1Record && d1Record.isActive) {
      return {
        matchId: state.match_id,
        verificationMode: 'OPEN',
        verified: true,
        canJoin: true,
        allowManualEntry: false,
        identitySource: 'PERMANENT_REGISTRY',
        message: 'Verified student details found in campus registry.',
        student: {
          studentId: d1Record.studentId,
          fullName: d1Record.fullName,
          rollNumber: d1Record.rollNumber ?? null,
          branch: d1Record.branch ?? null,
          section: d1Record.section ?? null,
        },
      };
    }

    return {
      matchId: state.match_id,
      verificationMode: 'OPEN',
      verified: false,
      canJoin: true,
      allowManualEntry: true,
      identitySource: 'MANUAL',
      message:
        'Student ID not found in campus registry. You can enter your name manually for this open match (marked as manual/unverified).',
      student: null,
    };
  }

  /**
   * Registers a student in the waiting room (`LOBBY`) with unique 7-character Student ID enforcement,
   * authoritative verification mode enforcement (`OPEN`, `PERMANENT_REGISTRY`, `MATCH_ROSTER`),
   * anti-tamper checks on verified identity fields, and opaque CSPRNG tokens.
   */
  public async joinParticipant(
    rawBody: unknown,
    clientKey = 'anonymous',
  ): Promise<{
    readonly matchId: string;
    readonly participantId: string;
    readonly displayName: string;
    readonly teamId?: 'A' | 'B';
    readonly identityVerified: boolean;
    readonly identitySource: IdentitySource;
    readonly rollNumber: string | null;
    readonly branch: string | null;
    readonly section: string | null;
    readonly sessionId: string;
    readonly sessionToken: string;
    readonly reconnectToken: string;
    readonly reconnectTokenExpiresAtMs: number;
    readonly matchStatus: MatchStatus;
  }> {
    this.enforceHttpRateLimit(clientKey, 'join');

    const preState = this.getMatchStateOrThrow();
    const preConfig = this.getMatchConfig(preState);
    const joinSchema =
      preConfig.verificationMode !== 'OPEN'
        ? RosterJoinMatchRequestSchema
        : JoinMatchRequestSchema;

    const rawIdForLog =
      rawBody && typeof rawBody === 'object' && 'studentId' in rawBody
        ? String((rawBody as { studentId?: unknown }).studentId ?? '').trim()
        : '';
    const rawNameForLog =
      rawBody && typeof rawBody === 'object' && 'displayName' in rawBody
        ? String((rawBody as { displayName?: unknown }).displayName ?? '').trim()
        : '';
    const rawTeamForLog =
      rawBody && typeof rawBody === 'object' && 'teamId' in rawBody
        ? String((rawBody as { teamId?: unknown }).teamId ?? '').trim() || null
        : null;

    const parsed = joinSchema.safeParse(rawBody);
    if (!parsed.success) {
      const hasStudentErr = parsed.error.issues.some((i) => i.path.includes('studentId'));
      const rollHint =
        hasStudentErr && /^\d{1,3}$/.test(rawIdForLog)
          ? ' Use your 7-character Student ID, not your class Roll Number.'
          : '';
      const code = hasStudentErr ? 'INVALID_STUDENT_ID_FORMAT' : 'VALIDATION_ERROR';
      const message = `${parsed.error.issues.map((i) => i.message).join('; ')}${rollHint}`;
      this.recordRejectedJoinAttempt({
        studentId: rawIdForLog || '(empty)',
        displayName: rawNameForLog || '(unnamed)',
        teamId: rawTeamForLog,
        reasonCode: code,
        message,
      });
      throw new GameRoomError(code, message, 400);
    }

    const normalizedStudentId = parsed.data.studentId.trim().toUpperCase();

    const state = preState;
    if (state.status !== 'LOBBY') {
      throw new GameRoomError(
        state.status === 'CREATED' ? 'REGISTRATION_LOCKED' : 'MATCH_CLOSED',
        `Cannot join match in status "${state.status}"`,
        409,
      );
    }

    if (state.game_type === 'LIVE_QUIZ' && parsed.data.teamId !== undefined) {
      throw new GameRoomError(
        'VALIDATION_ERROR',
        'Individual Live Quiz participants must not specify a teamId',
        400,
      );
    }

    const config = this.getMatchConfig(state);
    if (config.lobbyLocked) {
      throw new GameRoomError(
        'REGISTRATION_LOCKED',
        'Waiting room joining is currently locked by the host.',
        409,
      );
    }
    // Query D1 ONLY for PERMANENT_REGISTRY or optional lookup in OPEN mode.
    // MATCH_ROSTER strictly NEVER falls back to D1.
    let d1StudentRecord: Awaited<ReturnType<typeof getStudentById>> = null;
    if (
      config.verificationMode === 'PERMANENT_REGISTRY' ||
      (config.verificationMode === 'OPEN' && this.env.STUDENT_REGISTRY)
    ) {
      if (config.verificationMode === 'PERMANENT_REGISTRY' && !this.env.STUDENT_REGISTRY) {
        throw new GameRoomError(
          'STUDENT_REGISTRY_NOT_CONFIGURED',
          'Permanent campus Student Registry is not configured for this environment.',
          503,
        );
      }
      try {
        d1StudentRecord = await getStudentById(this.env, normalizedStudentId);
      } catch {
        if (config.verificationMode === 'PERMANENT_REGISTRY') {
          throw new GameRoomError(
            'REGISTRY_LOOKUP_FAILED',
            'Unable to verify Student ID against permanent Student Registry right now.',
            503,
          );
        }
        d1StudentRecord = null;
      }
    }

    const nowMs = Date.now();
    const participantId = generateSafeId('p', 8);
    const sessionId = generateSafeId('s', 8);
    const sessionToken = generateSecureToken(32);
    const reconnectToken = generateSecureToken(32);
    const [sessionTokenHash, reconnectTokenHash] = await Promise.all([
      sha256Hex(sessionToken),
      sha256Hex(reconnectToken),
    ]);
    const sessionTokenExpiresAtMs = nowMs + config.sessionTokenTtlMs;
    const reconnectTokenExpiresAtMs = nowMs + config.reconnectTokenTtlMs;

    let eventSeq = 0;
    let resolvedDisplayName = parsed.data.displayName.trim();
    let resolvedRollNumber: string | null = null;
    let resolvedBranch: string | null = null;
    let resolvedSection: string | null = null;
    let resolvedIdentityVerified = false;
    let resolvedIdentitySource: IdentitySource = 'MANUAL';
    let assignedTeamOut: 'A' | 'B' | null = null;
    let joinedParticipantHost: PublicParticipantView | null = null;
    let joinedParticipantPlayer: PublicParticipantView | null = null;

    const failJoin = (code: string, message: string, status: number): never => {
      this.recordRejectedJoinAttempt({
        studentId: normalizedStudentId,
        displayName: parsed.data.displayName || '(auto)',
        teamId: parsed.data.teamId ?? null,
        reasonCode: code,
        message,
      });
      throw new GameRoomError(code, message, status);
    };

    const matchesAuthorizedName = (inputName: string, officialName: string): boolean => {
      const normInputName = inputName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!normInputName) return true;
      const normRosterName = officialName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const rosterTokens = new Set(normRosterName.split(' ').filter((t) => t.length >= 2));
      const inputTokens = normInputName.split(' ').filter((t) => t.length >= 2);
      return (
        normInputName === normRosterName ||
        (inputTokens.length > 0 && inputTokens.every((t) => rosterTokens.has(t)))
      );
    };

    const assertNoMetadataTampering = (official: {
      rollNumber: string | null;
      branch: string | null;
      section: string | null;
    }): void => {
      const checkField = (label: string, submitted: string | undefined, expected: string | null) => {
        const cleanSub = submitted?.trim();
        if (!cleanSub || !expected) return;
        if (cleanSub.toLowerCase() !== expected.trim().toLowerCase()) {
          throw new GameRoomError(
            'IDENTITY_TAMPER_REJECTED',
            `Submitted ${label} does not match the verified student record`,
            403,
          );
        }
      };
      checkField('roll number', parsed.data.rollNumber, official.rollNumber);
      checkField('branch', parsed.data.branch, official.branch);
      checkField('section', parsed.data.section, official.section);
    };

    try {
      this.ctx.storage.transactionSync(() => {
        const freshState = this.getMatchStateOrThrow();
        if (freshState.status !== 'LOBBY') {
          throw new GameRoomError(
            freshState.status === 'CREATED' ? 'REGISTRATION_LOCKED' : 'MATCH_CLOSED',
            `Cannot join match in status "${freshState.status}"`,
            409,
          );
        }

        const currentCount = this.sql
          .exec<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM participants WHERE removed_at_ms IS NULL')
          .one().cnt;
        if (currentCount >= config.maxParticipants) {
          throw new GameRoomError(
            'MATCH_FULL',
            `Match has reached maximum participant limit (${config.maxParticipants})`,
            409,
          );
        }

        const dupStudent = this.sql
          .exec<{ participant_id: string }>(
            'SELECT participant_id FROM participants WHERE student_id = ?',
            normalizedStudentId,
          )
          .toArray();
        if (dupStudent.length > 0) {
          throw new GameRoomError(
            'DUPLICATE_STUDENT_ID',
            'A participant with this Student ID is already registered in this match',
            409,
          );
        }

        if (config.verificationMode === 'MATCH_ROSTER') {
          const rosterRows = this.sql
            .exec<{
              student_id: string;
              full_name: string;
              roll_number: string | null;
              branch: string | null;
              section: string | null;
              verified_participant_id: string | null;
            }>(
              'SELECT student_id, full_name, roll_number, branch, section, verified_participant_id FROM match_roster WHERE student_id = ?',
              normalizedStudentId,
            )
            .toArray();
          if (rosterRows.length === 0) {
            throw new GameRoomError(
              'ROSTER_NOT_AUTHORIZED',
              'Student ID was not found on the authorized roster for this competition',
              403,
            );
          }
          const rosterEntry = rosterRows[0];
          if (rosterEntry.verified_participant_id) {
            throw new GameRoomError(
              'DUPLICATE_STUDENT_ID',
              'This authorized Student ID has already checked in',
              409,
            );
          }
          if (!matchesAuthorizedName(parsed.data.displayName, rosterEntry.full_name)) {
            throw new GameRoomError(
              'ROSTER_NAME_MISMATCH',
              'Display name does not match the authorized student roster record for that Student ID',
              403,
            );
          }
          assertNoMetadataTampering({
            rollNumber: rosterEntry.roll_number,
            branch: rosterEntry.branch,
            section: rosterEntry.section,
          });
          resolvedDisplayName = rosterEntry.full_name.slice(0, 48);
          resolvedRollNumber = rosterEntry.roll_number;
          resolvedBranch = rosterEntry.branch;
          resolvedSection = rosterEntry.section;
          resolvedIdentityVerified = true;
          resolvedIdentitySource = 'MATCH_ROSTER';
          this.sql.exec(
            'UPDATE match_roster SET verified_participant_id = ? WHERE student_id = ?',
            participantId,
            normalizedStudentId,
          );
        } else if (config.verificationMode === 'PERMANENT_REGISTRY') {
          if (!d1StudentRecord) {
            throw new GameRoomError(
              'ROSTER_NOT_AUTHORIZED',
              'Student ID was not found in the permanent campus Student Registry',
              403,
            );
          }
          if (!d1StudentRecord.isActive) {
            throw new GameRoomError(
              'STUDENT_INACTIVE',
              'This Student ID is currently marked inactive in the Student Registry',
              403,
            );
          }
          if (!matchesAuthorizedName(parsed.data.displayName, d1StudentRecord.fullName)) {
            throw new GameRoomError(
              'ROSTER_NAME_MISMATCH',
              'Entered name does not match the registered student record for that Student ID',
              403,
            );
          }
          assertNoMetadataTampering({
            rollNumber: d1StudentRecord.rollNumber ?? null,
            branch: d1StudentRecord.branch ?? null,
            section: d1StudentRecord.section ?? null,
          });
          resolvedDisplayName = d1StudentRecord.fullName.slice(0, 48);
          resolvedRollNumber = d1StudentRecord.rollNumber ?? null;
          resolvedBranch = d1StudentRecord.branch ?? null;
          resolvedSection = d1StudentRecord.section ?? null;
          resolvedIdentityVerified = true;
          resolvedIdentitySource = 'PERMANENT_REGISTRY';
        } else {
          // OPEN mode: prefer authoritative D1 record when active, otherwise allow manual unverified entry
          if (d1StudentRecord && d1StudentRecord.isActive) {
            if (
              parsed.data.displayName.trim() &&
              !matchesAuthorizedName(parsed.data.displayName, d1StudentRecord.fullName)
            ) {
              throw new GameRoomError(
                'ROSTER_NAME_MISMATCH',
                'Entered name does not match the verified campus registry record for that Student ID',
                403,
              );
            }
            assertNoMetadataTampering({
              rollNumber: d1StudentRecord.rollNumber ?? null,
              branch: d1StudentRecord.branch ?? null,
              section: d1StudentRecord.section ?? null,
            });
            resolvedDisplayName = d1StudentRecord.fullName.slice(0, 48);
            resolvedRollNumber = d1StudentRecord.rollNumber ?? null;
            resolvedBranch = d1StudentRecord.branch ?? null;
            resolvedSection = d1StudentRecord.section ?? null;
            resolvedIdentityVerified = true;
            resolvedIdentitySource = 'PERMANENT_REGISTRY';
          } else {
            if (!resolvedDisplayName) {
              throw new GameRoomError('VALIDATION_ERROR', 'Display name is required', 400);
            }
            resolvedRollNumber = parsed.data.rollNumber?.trim() || null;
            resolvedBranch = parsed.data.branch?.trim() || null;
            resolvedSection = parsed.data.section?.trim() || null;
            resolvedIdentityVerified = false;
            resolvedIdentitySource = 'MANUAL';
          }
        }

        let assignedTeamId: 'A' | 'B' | null = parsed.data.teamId ?? null;
        let questionOrderJson: string | null = null;
        if (freshState.game_type === 'TUG_OF_WAR') {
          const teamCountRow = this.sql
            .exec<{ cnt: number }>(
              'SELECT COUNT(*) AS cnt FROM participants WHERE team_id = ? AND removed_at_ms IS NULL',
              parsed.data.teamId ?? '',
            )
            .one();
          try {
            assignedTeamId = validateTugTeamJoin({
              teamId: parsed.data.teamId,
              currentTeamCount: teamCountRow.cnt,
            });
          } catch (err) {
            if (err instanceof RuleValidationError) {
              throw new GameRoomError(err.code, err.message, err.status);
            }
            throw err;
          }
          const orderedQuestionIds = this.sql
            .exec<{ question_id: string }>(
              'SELECT question_id FROM match_questions ORDER BY question_index ASC',
            )
            .toArray()
            .map((q) => q.question_id);
          if (config.questionDistributionMode === 'SHARED_SET') {
            const shuffledOrder = generateTugParticipantQuestionOrder({
              matchId: freshState.match_id,
              participantId,
              orderedQuestionIds,
            });
            questionOrderJson = JSON.stringify(shuffledOrder);
          }
        }
        assignedTeamOut = assignedTeamId;

        this.sql.exec(
          `INSERT INTO participants (
            participant_id, display_name, student_id, team_id,
            score_milli, total_answer_time_ms, correct_count, wrong_count,
            unanswered_count, visibility_change_count, ready, joined_at_ms,
            question_order_json, current_step_index, roll_number, branch, section,
            identity_verified, identity_source
          ) VALUES (?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, ?, ?, 0, ?, ?, ?, ?, ?)`,
          participantId,
          resolvedDisplayName,
          normalizedStudentId,
          assignedTeamId,
          nowMs,
          questionOrderJson,
          resolvedRollNumber,
          resolvedBranch,
          resolvedSection,
          resolvedIdentityVerified ? 1 : 0,
          resolvedIdentitySource,
        );

        this.sql.exec(
          `INSERT INTO sessions (
            session_id, role, principal_id, session_token_hash, session_token_expires_at_ms,
            reconnect_token_hash, reconnect_token_expires_at_ms, connected, last_seen_at_ms, created_at_ms
          ) VALUES (?, 'PLAYER', ?, ?, ?, ?, ?, 0, ?, ?)`,
          sessionId,
          participantId,
          sessionTokenHash,
          sessionTokenExpiresAtMs,
          reconnectTokenHash,
          reconnectTokenExpiresAtMs,
          nowMs,
          nowMs,
        );

        eventSeq = this.appendEventInTx(
          'player.joined',
          {
            participantId,
            displayName: resolvedDisplayName,
            identityVerified: resolvedIdentityVerified,
            identitySource: resolvedIdentitySource,
          },
          nowMs,
        );

        joinedParticipantHost = {
          participantId,
          displayName: resolvedDisplayName,
          teamId: assignedTeamId,
          scoreMilli: 0,
          totalAnswerTimeMs: 0,
          correctCount: 0,
          wrongCount: 0,
          unansweredCount: 0,
          connected: false,
        };
        joinedParticipantPlayer = {
          participantId,
          displayName: resolvedDisplayName,
          teamId: assignedTeamId,
          scoreMilli: this.canRevealScoresToPlayer(freshState) ? 0 : null,
          totalAnswerTimeMs: this.canRevealScoresToPlayer(freshState) ? 0 : null,
          correctCount: this.canRevealScoresToPlayer(freshState) ? 0 : null,
          wrongCount: this.canRevealScoresToPlayer(freshState) ? 0 : null,
          unansweredCount: this.canRevealScoresToPlayer(freshState) ? 0 : null,
          connected: false,
        };
      });
    } catch (err) {
      if (err instanceof GameRoomError) {
        failJoin(err.code, err.message.replace(/^\[[A-Z0-9_]+:\d{3}\]\s*/, ''), err.statusCode);
      }
      throw err;
    }

    this.broadcastMessage(
      {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'player.joined',
        eventSeq,
        participant: joinedParticipantHost!,
      },
      'HOST',
    );
    if (state.game_type === 'TUG_OF_WAR') {
      this.broadcastMessage(
        {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'player.joined',
          eventSeq,
          participant: joinedParticipantPlayer!,
        },
        'PLAYER',
      );
    }

    return {
      matchId: state.match_id,
      participantId,
      displayName: resolvedDisplayName,
      ...(assignedTeamOut ? { teamId: assignedTeamOut } : {}),
      identityVerified: resolvedIdentityVerified,
      identitySource: resolvedIdentitySource,
      rollNumber: resolvedRollNumber,
      branch: resolvedBranch,
      section: resolvedSection,
      sessionId,
      sessionToken,
      reconnectToken,
      reconnectTokenExpiresAtMs,
      matchStatus: 'LOBBY',
    };
  }

  /**
   * Issues a HOST WebSocket session for an authorized admin (supports host browser refresh).
   */
  public async createHostSession(adminId: string): Promise<{
    readonly matchId: string;
    readonly sessionId: string;
    readonly sessionToken: string;
    readonly reconnectToken: string;
    readonly reconnectTokenExpiresAtMs: number;
    readonly matchStatus: MatchStatus;
  }> {
    const state = this.getMatchStateOrThrow();
    const config = this.getMatchConfig(state);
    const nowMs = Date.now();
    const sessionId = generateSafeId('h', 8);
    const sessionToken = generateSecureToken(32);
    const reconnectToken = generateSecureToken(32);
    const [sessionTokenHash, reconnectTokenHash] = await Promise.all([
      sha256Hex(sessionToken),
      sha256Hex(reconnectToken),
    ]);
    const sessionTokenExpiresAtMs = nowMs + config.sessionTokenTtlMs;
    const reconnectTokenExpiresAtMs = nowMs + config.reconnectTokenTtlMs;

    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `INSERT INTO sessions (
          session_id, role, principal_id, session_token_hash, session_token_expires_at_ms,
          reconnect_token_hash, reconnect_token_expires_at_ms, connected, last_seen_at_ms, created_at_ms
        ) VALUES (?, 'HOST', ?, ?, ?, ?, ?, 0, ?, ?)`,
        sessionId,
        adminId,
        sessionTokenHash,
        sessionTokenExpiresAtMs,
        reconnectTokenHash,
        reconnectTokenExpiresAtMs,
        nowMs,
        nowMs,
      );
    });

    return {
      matchId: state.match_id,
      sessionId,
      sessionToken,
      reconnectToken,
      reconnectTokenExpiresAtMs,
      matchStatus: state.status,
    };
  }

  /**
   * Revokes a participant or host session and disconnects active WebSockets for that session.
   */
  public async revokeSession(params: {
    readonly adminId: string;
    readonly body: unknown;
  }): Promise<{ readonly revokedCount: number; readonly closedSockets: number }> {
    const parsed = RevokeSessionRequestSchema.safeParse(params.body);
    if (!parsed.success) {
      throw new GameRoomError(
        'VALIDATION_ERROR',
        parsed.error.issues.map((i) => i.message).join('; '),
        400,
      );
    }

    const state = this.getMatchStateOrThrow();
    const nowMs = Date.now();
    const revokedIds = new Set<string>();

    this.ctx.storage.transactionSync(() => {
      if (parsed.data.sessionId) {
        const rows = this.sql
          .exec<{ session_id: string }>(
            'SELECT session_id FROM sessions WHERE session_id = ? AND revoked_at_ms IS NULL',
            parsed.data.sessionId,
          )
          .toArray();
        for (const r of rows) {
          revokedIds.add(r.session_id);
        }
        this.sql.exec(
          'UPDATE sessions SET revoked_at_ms = ?, connected = 0 WHERE session_id = ? AND revoked_at_ms IS NULL',
          nowMs,
          parsed.data.sessionId,
        );
      } else if (parsed.data.participantId) {
        const rows = this.sql
          .exec<{ session_id: string }>(
            "SELECT session_id FROM sessions WHERE role = 'PLAYER' AND principal_id = ? AND revoked_at_ms IS NULL",
            parsed.data.participantId,
          )
          .toArray();
        for (const r of rows) {
          revokedIds.add(r.session_id);
        }
        this.sql.exec(
          "UPDATE sessions SET revoked_at_ms = ?, connected = 0 WHERE role = 'PLAYER' AND principal_id = ? AND revoked_at_ms IS NULL",
          nowMs,
          parsed.data.participantId,
        );
      }
      if (revokedIds.size > 0) {
        this.appendEventInTx(
          'session.revoked',
          { adminId: params.adminId, sessionCount: revokedIds.size },
          nowMs,
        );
      }
    });

    let closedSockets = 0;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WebSocketSessionAttachment | null;
      if (att?.authenticated && revokedIds.has(att.sessionId)) {
        this.sendWs(ws, {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'error',
          code: 'SESSION_REVOKED',
          message: 'Session has been revoked by administrator',
          retryable: false,
        });
        try {
          ws.close(4003, 'Session revoked');
        } catch {
          // Ignore already closing socket.
        }
        closedSockets += 1;
      }
    }

    return { revokedCount: revokedIds.size, closedSockets };
  }

  public async removeWaitingRoomParticipant(params: {
    readonly adminId: string;
    readonly participantId: string;
  }): Promise<{ readonly removed: boolean; readonly closedSockets: number }> {
    const state = this.getMatchStateOrThrow();
    if (state.status !== 'LOBBY') {
      throw new GameRoomError('INVALID_MATCH_STATE', 'Participants can only be removed while the match is in the waiting room.', 409);
    }
    const nowMs = Date.now();
    const sessions = this.sql.exec<{ session_id: string }>(
      "SELECT session_id FROM sessions WHERE role = 'PLAYER' AND principal_id = ? AND revoked_at_ms IS NULL",
      params.participantId,
    ).toArray();
    if (this.sql.exec<{ participant_id: string }>(
      'SELECT participant_id FROM participants WHERE participant_id = ? AND removed_at_ms IS NULL',
      params.participantId,
    ).toArray().length === 0) {
      throw new GameRoomError('NOT_FOUND', 'Active waiting-room participant not found.', 404);
    }
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('UPDATE participants SET removed_at_ms = ?, removed_by_admin_id = ?, ready = 0 WHERE participant_id = ? AND removed_at_ms IS NULL',
        nowMs, params.adminId, params.participantId);
      this.sql.exec("UPDATE sessions SET revoked_at_ms = ?, connected = 0 WHERE role = 'PLAYER' AND principal_id = ? AND revoked_at_ms IS NULL",
        nowMs, params.participantId);
      const seq = this.appendEventInTx('player.removed', { adminId: params.adminId, participantId: params.participantId }, nowMs);
      this.broadcastLobbySnapshots(state, seq, true);
    });
    let closedSockets = 0;
    const revokedIds = new Set(sessions.map((s) => s.session_id));
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = ws.deserializeAttachment() as WebSocketSessionAttachment | null;
      if (attachment?.authenticated && revokedIds.has(attachment.sessionId)) {
        this.sendWs(ws, { protocolVersion: WS_PROTOCOL_VERSION, messageId: generateSafeId('msg', 6),
          matchId: state.match_id, type: 'error', code: 'SESSION_REVOKED',
          message: 'You were removed from this waiting room by the administrator.', retryable: false });
        try { ws.close(4003, 'Removed from waiting room'); } catch { /* already closed */ }
        closedSockets += 1;
      }
    }
    return { removed: true, closedSockets };
  }

  public async restoreWaitingRoomParticipant(params: {
    readonly adminId: string;
    readonly participantId: string;
  }): Promise<{ readonly restored: boolean }> {
    const state = this.getMatchStateOrThrow();
    if (state.status !== 'LOBBY') {
      throw new GameRoomError('INVALID_MATCH_STATE', 'Participants can only be restored while the match is in the waiting room.', 409);
    }
    const nowMs = Date.now();
    const exists = this.sql.exec<{ participant_id: string }>(
      'SELECT participant_id FROM participants WHERE participant_id = ? AND removed_at_ms IS NOT NULL',
      params.participantId,
    ).toArray().length > 0;
    if (!exists) throw new GameRoomError('NOT_FOUND', 'Removed participant not found.', 404);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('UPDATE participants SET removed_at_ms = NULL, removed_by_admin_id = NULL WHERE participant_id = ?',
        params.participantId);
      // Restore is an explicit administrator action; previously issued credentials become valid again.
      this.sql.exec("UPDATE sessions SET revoked_at_ms = NULL, connected = 0 WHERE role = 'PLAYER' AND principal_id = ?",
        params.participantId);
      const seq = this.appendEventInTx('player.restored', { adminId: params.adminId, participantId: params.participantId }, nowMs);
      this.broadcastLobbySnapshots(state, seq, true);
    });
    return { restored: true };
  }

  /**
   * Editable Waiting Room settings across both Live Quiz and Tug of War while in CREATED or LOBBY state.
   */
  public async updateLobbyConfig(params: {
    readonly adminId: string;
    readonly rawBody: unknown;
  }): Promise<{ readonly updated: true; readonly snapshot: EngineSnapshotView }> {
    const schema = z.object({
      title: z.string().trim().min(1).max(160).optional(),
      maxParticipants: z.number().int().min(1).max(500).optional(),
      wholeQuizTimerSec: z.number().int().min(10).max(14_400).nullable().optional(),
      jumbleQuestions: z.boolean().optional(),
      lobbyLocked: z.boolean().optional(),
      allowTeamSwitch: z.boolean().optional(),
      teamAName: z.string().trim().min(1).max(40).optional(),
      teamBName: z.string().trim().min(1).max(40).optional(),
      teamAColor: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
      teamBColor: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
      announcement: z.string().trim().max(280).nullable().optional(),
      questionDistributionMode: z.enum(['SHARED_SET', 'UNIQUE_PER_PLAYER']).optional(),
    });
    const parsed = schema.safeParse(params.rawBody);
    if (!parsed.success) {
      throw new GameRoomError(
        'VALIDATION_ERROR',
        parsed.error.issues.map((i) => `${i.path.join('.') || 'config'}: ${i.message}`).join('; '),
        400,
      );
    }

    const nowMs = Date.now();
    let updatedTitle: string | null = null;
    this.ctx.storage.transactionSync(() => {
      const state = this.getMatchStateOrThrow();
      if (state.status !== 'CREATED' && state.status !== 'LOBBY') {
        throw new GameRoomError(
          'INVALID_STATE_TRANSITION',
          'Waiting room configuration can only be edited before the competition starts.',
          409,
        );
      }
      const config = this.getMatchConfig(state);
      const patch = parsed.data;
      const joinedCnt = this.sql
        .exec<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM participants WHERE removed_at_ms IS NULL')
        .one().cnt;

      const nextMax = patch.maxParticipants ?? config.maxParticipants;
      if (state.game_type === 'TUG_OF_WAR' && (nextMax < 2 || nextMax > 10)) {
        throw new GameRoomError(
          'VALIDATION_ERROR',
          'Tug of War capacity must be between 2 and 10 total players (max 5 per team).',
          400,
        );
      }
      if (nextMax < joinedCnt) {
        throw new GameRoomError(
          'VALIDATION_ERROR',
          `Cannot set max participants to ${nextMax} because ${joinedCnt} students have already joined.`,
          409,
        );
      }

      const nextWholeQuizTimerSec =
        patch.wholeQuizTimerSec !== undefined
          ? patch.wholeQuizTimerSec
          : config.customConfig.wholeQuizTimerSec;
      const isWholeQuiz = nextWholeQuizTimerSec !== null;

      const nextConfig: MatchConfigJson = {
        ...config,
        maxParticipants: nextMax,
        jumbleQuestions: patch.jumbleQuestions ?? config.jumbleQuestions,
        lobbyLocked: patch.lobbyLocked ?? config.lobbyLocked,
        allowTeamSwitch: patch.allowTeamSwitch ?? config.allowTeamSwitch,
        teamAName: patch.teamAName ?? config.teamAName,
        teamBName: patch.teamBName ?? config.teamBName,
        teamAColor: patch.teamAColor ?? config.teamAColor,
        teamBColor: patch.teamBColor ?? config.teamBColor,
        announcement:
          patch.announcement !== undefined ? (patch.announcement || null) : config.announcement,
        questionDistributionMode:
          state.game_type === 'TUG_OF_WAR'
            ? patch.questionDistributionMode ?? config.questionDistributionMode
            : config.questionDistributionMode,
        customConfig: {
          ...config.customConfig,
          wholeQuizTimerSec: nextWholeQuizTimerSec,
          allowAnswerChange: state.game_type === 'LIVE_QUIZ' ? isWholeQuiz : false,
          allowCustomNavigation: state.game_type === 'LIVE_QUIZ' ? isWholeQuiz : false,
          maxParticipants: nextMax,
        },
      };

      const nextTitle = patch.title ?? state.title;
      updatedTitle = nextTitle !== state.title ? nextTitle : null;

      this.sql.exec(
        'UPDATE match_state SET title = ?, config_json = ? WHERE id = 1',
        nextTitle,
        JSON.stringify(nextConfig),
      );
      const freshState = this.getMatchStateOrThrow();
      const seq = this.appendEventInTx(
        'lobby.config_updated',
        { adminId: params.adminId, title: nextTitle, lobbyLocked: nextConfig.lobbyLocked },
        nowMs,
      );
      this.broadcastLobbySnapshots(freshState, seq, true);
      const hostView: ServerWsMessage = {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: freshState.match_id,
        type: 'match.state',
        eventSeq: seq,
        status: freshState.status,
        currentQuestionIndex: freshState.current_question_index,
        resultsPublished: freshState.results_published === 1,
        interruptedReason: freshState.interrupted_reason,
        serverNowMs: nowMs,
      };
      this.broadcastMessage(hostView);
    });

    const snapshot = await this.getEngineSnapshot();
    if (updatedTitle) {
      await this.syncCoordinatorBestEffort({
        matchId: snapshot.matchId,
        status: snapshot.status,
        updatedAtMs: nowMs,
      });
    }
    return { updated: true, snapshot };
  }

  public async moveWaitingRoomParticipant(params: {
    readonly adminId?: string;
    readonly participantId: string;
    readonly teamId: 'A' | 'B';
    readonly initiatedByPlayer?: boolean;
  }): Promise<{ readonly moved: true; readonly teamId: 'A' | 'B' }> {
    const nowMs = Date.now();
    this.ctx.storage.transactionSync(() => {
      const state = this.getMatchStateOrThrow();
      if (state.status !== 'LOBBY' && state.status !== 'CREATED') {
        throw new GameRoomError(
          'INVALID_STATE_TRANSITION',
          'Team changes are locked once the competition starts.',
          409,
        );
      }
      if (state.game_type !== 'TUG_OF_WAR') {
        throw new GameRoomError(
          'VALIDATION_ERROR',
          'Team movement applies only to Tug of War.',
          400,
        );
      }
      const config = this.getMatchConfig(state);
      if (params.initiatedByPlayer && !config.allowTeamSwitch) {
        throw new GameRoomError(
          'TEAM_SWITCH_DISABLED',
          'Participant team switching is disabled by the host.',
          403,
        );
      }
      const pRows = this.sql
        .exec<ParticipantRow>(
          'SELECT * FROM participants WHERE participant_id = ? AND removed_at_ms IS NULL',
          params.participantId,
        )
        .toArray();
      if (pRows.length === 0) {
        throw new GameRoomError('NOT_FOUND', 'Active participant not found.', 404);
      }
      if (pRows[0].team_id === params.teamId) {
        return;
      }
      const targetTeamCount = this.sql
        .exec<{ cnt: number }>(
          'SELECT COUNT(*) AS cnt FROM participants WHERE team_id = ? AND removed_at_ms IS NULL',
          params.teamId,
        )
        .one().cnt;
      validateTugTeamJoin({
        teamId: params.teamId,
        currentTeamCount: targetTeamCount,
      });
      this.sql.exec(
        'UPDATE participants SET team_id = ? WHERE participant_id = ?',
        params.teamId,
        params.participantId,
      );
      const seq = this.appendEventInTx(
        'player.team_moved',
        { participantId: params.participantId, teamId: params.teamId, by: params.adminId ?? 'PLAYER' },
        nowMs,
      );
      this.broadcastLobbySnapshots(state, seq, true);
    });
    return { moved: true, teamId: params.teamId };
  }

  public async switchOwnTeamHttp(rawBody: unknown): Promise<{ readonly moved: true; readonly teamId: 'A' | 'B' }> {
    const schema = z.object({
      sessionToken: z.string().min(16).max(256).optional(),
      reconnectToken: z.string().min(16).max(256).optional(),
      teamId: z.enum(['A', 'B']),
    });
    const parsed = schema.safeParse(rawBody);
    if (!parsed.success) {
      throw new GameRoomError('VALIDATION_ERROR', 'Valid teamId and session token required.', 400);
    }
    const authRes = await this.authenticateSessionToken({
      sessionToken: parsed.data.sessionToken,
      reconnectToken: parsed.data.reconnectToken,
      nowMs: Date.now(),
    });
    if (!authRes.session || authRes.session.role !== 'PLAYER') {
      throw new GameRoomError('UNAUTHORIZED', 'Valid participant session required.', 401);
    }
    return this.moveWaitingRoomParticipant({
      participantId: authRes.session.principal_id,
      teamId: parsed.data.teamId,
      initiatedByPlayer: true,
    });
  }

  /**
   * Validates a reconnect token and restores full match + participant snapshot.
   * Safe against duplicate concurrent/retried reconnect calls.
   */
  public async reconnectWithToken(
    rawBody: unknown,
    clientKey = 'anonymous',
  ): Promise<{
    readonly matchId: string;
    readonly sessionId: string;
    readonly role: SessionRole;
    readonly principalId: string;
    readonly sessionToken: string;
    readonly reconnectToken: string;
    readonly reconnectTokenExpiresAtMs: number;
    readonly snapshot: Extract<ServerWsMessage, { type: 'reconnect.snapshot' }>;
  }> {
    this.enforceHttpRateLimit(clientKey, 'reconnect');

    const parsed = ReconnectHttpRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new GameRoomError('INVALID_SESSION', 'Malformed reconnectToken', 401);
    }

    const state = this.getMatchStateOrThrow();
    const config = this.getMatchConfig(state);
    const nowMs = Date.now();
    const tokenHash = await sha256Hex(parsed.data.reconnectToken);
    const freshSessionToken = generateSecureToken(32);
    const freshSessionHash = await sha256Hex(freshSessionToken);
    const extendedSessionExpiry = nowMs + config.sessionTokenTtlMs;
    const extendedReconnectExpiry = nowMs + config.reconnectTokenTtlMs;

    const session = this.ctx.storage.transactionSync(() => {
      const rows = this.sql
        .exec<SessionRow>(
          'SELECT * FROM sessions WHERE reconnect_token_hash = ? AND revoked_at_ms IS NULL',
          tokenHash,
        )
        .toArray();
      if (rows.length === 0) {
        throw new GameRoomError('INVALID_SESSION', 'Unknown or revoked reconnect token', 401);
      }
      const s = rows[0];
      if (
        s.reconnect_token_expires_at_ms === null ||
        s.reconnect_token_expires_at_ms <= nowMs
      ) {
        throw new GameRoomError('INVALID_SESSION', 'Reconnect token expired', 401);
      }

      this.sql.exec(
        `UPDATE sessions
         SET session_token_hash = ?, session_token_expires_at_ms = ?,
             reconnect_token_expires_at_ms = ?, last_seen_at_ms = ?
         WHERE session_id = ?`,
        freshSessionHash,
        extendedSessionExpiry,
        extendedReconnectExpiry,
        nowMs,
        s.session_id,
      );

      return s;
    });

    const snapshot = this.buildReconnectSnapshot(session.role, session.principal_id, nowMs);
    return {
      matchId: state.match_id,
      sessionId: session.session_id,
      role: session.role,
      principalId: session.principal_id,
      sessionToken: freshSessionToken,
      reconnectToken: parsed.data.reconnectToken,
      reconnectTokenExpiresAtMs: extendedReconnectExpiry,
      snapshot,
    };
  }

  /**
   * Executes an idempotent, server-validated host lifecycle command inside an atomic SQLite transaction.
   */
  public async executeHostCommand(params: {
    readonly adminId: string;
    readonly command: HostLifecycleCommandInput;
    readonly remainderRotationOffset?: number;
  }): Promise<{
    readonly matchId: string;
    readonly status: MatchStatus;
    readonly eventSeq: number;
    readonly currentQuestionIndex: number;
    readonly completedAtMs: number | null;
    readonly serverNowMs: number;
    readonly idempotentReplay: boolean;
    readonly uniqueAllocationApplied?: boolean;
  }> {
    const parsedCmd = HostLifecycleCommandSchema.safeParse(params.command);
    if (!parsedCmd.success) {
      throw new GameRoomError(
        'VALIDATION_ERROR',
        parsedCmd.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        400,
      );
    }

    const cmd = parsedCmd.data;
    const cmdPayloadHash = await sha256Canonical(cmd);
    const nowMs = Date.now();
    const outgoingBroadcasts: ServerWsMessage[] = [];
    const directMessages: Array<{
      readonly role: SessionRole;
      readonly principalId: string;
      readonly message: ServerWsMessage;
    }> = [];
    let shouldScheduleAlarm = false;
    let shouldFlushLeaderboard = false;
    let shouldFlushOutboxImmediately = false;

    const result = this.ctx.storage.transactionSync(() => {
      const idemRows = this.sql
        .exec<{ result_json: string; payload_hash: string | null }>(
          `SELECT result_json, payload_hash FROM idempotency_records
           WHERE scope = 'HOST_COMMAND' AND principal_id = ? AND idempotency_key = ?`,
          params.adminId,
          cmd.commandId,
        )
        .toArray();

      if (idemRows.length > 0) {
        if (idemRows[0].payload_hash && idemRows[0].payload_hash !== cmdPayloadHash) {
          throw new GameRoomError(
            'IDEMPOTENCY_KEY_CONFLICT',
            'commandId was already used with a different command payload',
            409,
          );
        }
        const cached = JSON.parse(idemRows[0].result_json) as {
          matchId: string;
          status: MatchStatus;
          eventSeq: number;
          currentQuestionIndex: number;
          completedAtMs: number | null;
          serverNowMs: number;
        };
        return {
          ...cached,
          idempotentReplay: true as const,
          flushLeaderboardForce: false,
          flushLeaderboardPlayers: false,
          latestStateForBroadcast: null as MatchStateRow | null,
        };
      }

      let shouldFlushLeaderboardForce = false;
      let shouldFlushLeaderboardPlayers = false;

      const state = this.getMatchStateOrThrow();
      const config = this.getMatchConfig(state);
      const seqCheck = assertEventSeqNotStale(state.event_seq, cmd.expectedEventSeq);
      if (!seqCheck.ok) {
        throw new GameRoomError('INVALID_COMMAND_VERSION', seqCheck.reason!, 409);
      }

      try {
        validateHostCommandRules({
          gameType: state.game_type,
          mode: state.mode,
          command: cmd.command,
          currentQuestionIndex: state.current_question_index,
          questionIndex: cmd.questionIndex,
          timeLimitSecOverride: cmd.timeLimitSecOverride,
          allowCustomNavigation: config.customConfig.allowCustomNavigation,
        });
      } catch (err) {
        if (err instanceof RuleValidationError) {
          throw new GameRoomError(err.code, err.message, err.status);
        }
        throw err;
      }

      let nextQuestionIndex = state.current_question_index;
      let completedAtMs = state.completed_at_ms;
      let uniqueAllocationApplied = false;
      const questionCount = this.getQuestionCount();

      const openRoundAt = (targetIndex: number): void => {
        if (targetIndex < 0 || targetIndex >= questionCount) {
          throw new GameRoomError(
            'NO_MORE_QUESTIONS',
            `Question index ${targetIndex} out of bounds (total=${questionCount})`,
            409,
          );
        }
        const q = this.getQuestionByIndex(targetIndex)!;
        const limitSec = cmd.timeLimitSecOverride ?? q.time_limit_sec;
        const deadlineAtMs = computeDeadlineMs(nowMs, limitSec);
        const existingRound = this.getActiveRound();
        const nextRoundVersion = (existingRound?.round_version ?? 0) + 1;

        this.sql.exec(
          `INSERT INTO active_round (
            id, question_index, question_id, round_status, started_at_ms,
            deadline_at_ms, remaining_ms_on_pause, closed_at_ms, round_version
          ) VALUES (1, ?, ?, 'ACTIVE', ?, ?, NULL, NULL, ?)
          ON CONFLICT(id) DO UPDATE SET
            question_index = excluded.question_index,
            question_id = excluded.question_id,
            round_status = 'ACTIVE',
            started_at_ms = excluded.started_at_ms,
            deadline_at_ms = excluded.deadline_at_ms,
            remaining_ms_on_pause = NULL,
            closed_at_ms = NULL,
            round_version = excluded.round_version`,
          targetIndex,
          q.question_id,
          nowMs,
          deadlineAtMs,
          nextRoundVersion,
        );

        nextQuestionIndex = targetIndex;
        shouldScheduleAlarm = true;

        const seq = this.appendEventInTx(
          'question.delivered',
          { questionIndex: targetIndex, questionId: q.question_id, deadlineAtMs },
          nowMs,
        );

        outgoingBroadcasts.push({
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'question.delivered',
          eventSeq: seq,
          question: toPublicQuestion({ ...q, time_limit_sec: limitSec }),
          startedAtMs: nowMs,
          deadlineAtMs,
          serverNowMs: nowMs,
        });
      };

      switch (cmd.command) {
        case 'OPEN_LOBBY': {
          if (state.status !== 'CREATED') {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              `Cannot open lobby from "${state.status}"`,
              409,
            );
          }
          this.sql.exec("UPDATE match_state SET status = 'LOBBY' WHERE id = 1");
          break;
        }

        case 'START_MATCH': {
          if (state.status !== 'LOBBY' && state.status !== 'CREATED') {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              `Cannot start match from "${state.status}"`,
              409,
            );
          }
          if (state.game_type === 'TUG_OF_WAR') {
            const teamCounts = this.sql
              .exec<{ team_id: string | null; cnt: number }>(
                'SELECT team_id, COUNT(*) AS cnt FROM participants WHERE removed_at_ms IS NULL GROUP BY team_id',
              )
              .toArray();
            const teamACount = teamCounts.find((r) => r.team_id === 'A')?.cnt ?? 0;
            const teamBCount = teamCounts.find((r) => r.team_id === 'B')?.cnt ?? 0;
            try {
              validateTugTeamStartReadiness({ teamACount, teamBCount });
            } catch (err) {
              if (err instanceof RuleValidationError) {
                throw new GameRoomError(err.code, err.message, err.status);
              }
              throw err;
            }
            const allQuestions = this.sql
              .exec<QuestionRow>('SELECT * FROM match_questions ORDER BY question_index ASC')
              .toArray();
            const participantsForStart = this.sql
              .exec<ParticipantRow>('SELECT * FROM participants WHERE removed_at_ms IS NULL ORDER BY joined_at_ms ASC')
              .toArray();
            if (config.questionDistributionMode === 'UNIQUE_PER_PLAYER') {
              let allocationResult: ReturnType<typeof generateMirroredUniqueTugQuestionAllocations>;
              try {
                allocationResult = generateMirroredUniqueTugQuestionAllocations({
                  matchId: state.match_id,
                  participants: participantsForStart.map((p) => ({
                    participantId: p.participant_id,
                    teamId: p.team_id === 'B' ? 'B' : 'A',
                    joinedAtMs: p.joined_at_ms,
                  })),
                  orderedQuestionIds: allQuestions.map((q) => q.question_id),
                  remainderRotationOffset: params.remainderRotationOffset ?? 0,
                });
              } catch (err) {
                if (err instanceof RuleValidationError) {
                  throw new GameRoomError(err.code, err.message, err.status);
                }
                throw err;
              }
              for (const p of participantsForStart) {
                this.sql.exec(
                  'UPDATE participants SET question_order_json = ?, current_step_index = 0 WHERE participant_id = ?',
                  JSON.stringify(allocationResult.allocations[p.participant_id]),
                  p.participant_id,
                );
              }
              const nextConfig: MatchConfigJson = {
                ...config,
                uniqueAllocationSummary: allocationResult.summary,
              };
              this.sql.exec(
                'UPDATE match_state SET config_json = ? WHERE id = 1',
                JSON.stringify(nextConfig),
              );
              uniqueAllocationApplied = true;
            }
            const totalTimeLimitSec =
              state.mode === 'CUSTOM' && config.customConfig.wholeQuizTimerSec
                ? config.customConfig.wholeQuizTimerSec
                : allQuestions.reduce((sum, q) => sum + q.time_limit_sec, 0);
            const firstQuestion = allQuestions[0];
            const deadlineAtMs = computeDeadlineMs(nowMs, totalTimeLimitSec);
            const tugMatchDeadline =
              state.mode === 'CUSTOM' && config.customConfig.wholeQuizTimerSec
                ? deadlineAtMs
                : null;
            const existingRound = this.getActiveRound();
            const nextRoundVersion = (existingRound?.round_version ?? 0) + 1;

            this.sql.exec(
              `UPDATE match_state
               SET status = 'IN_PROGRESS',
                   paused_at_ms = NULL,
                   started_at_ms = COALESCE(started_at_ms, ?),
                   match_deadline_at_ms = COALESCE(match_deadline_at_ms, ?)
               WHERE id = 1`,
              nowMs,
              tugMatchDeadline,
            );
            this.sql.exec(
              `INSERT INTO active_round (
                id, question_index, question_id, round_status, started_at_ms,
                deadline_at_ms, remaining_ms_on_pause, closed_at_ms, round_version
              ) VALUES (1, 0, ?, 'ACTIVE', ?, ?, NULL, NULL, ?)
              ON CONFLICT(id) DO UPDATE SET
                question_index = 0,
                question_id = excluded.question_id,
                round_status = 'ACTIVE',
                started_at_ms = excluded.started_at_ms,
                deadline_at_ms = excluded.deadline_at_ms,
                remaining_ms_on_pause = NULL,
                closed_at_ms = NULL,
                round_version = excluded.round_version`,
              firstQuestion.question_id,
              nowMs,
              deadlineAtMs,
              nextRoundVersion,
            );
            this.sql.exec(
              `UPDATE participants
               SET current_step_index = 0,
                   current_question_started_at_ms = ?,
                   finished_at_ms = NULL`,
              nowMs,
            );
            nextQuestionIndex = 0;
            shouldScheduleAlarm = true;
            shouldFlushLeaderboard = true;
            shouldFlushLeaderboardForce = true;
            shouldFlushLeaderboardPlayers = false;

            const deliverySeq = this.appendEventInTx(
              'question.delivered',
              {
                gameType: 'TUG_OF_WAR',
                totalQuestions: allQuestions.length,
                totalTimeLimitSec,
                deadlineAtMs,
              },
              nowMs,
            );
            const allParticipants = this.sql
              .exec<ParticipantRow>('SELECT * FROM participants WHERE removed_at_ms IS NULL ORDER BY joined_at_ms ASC')
              .toArray();
            for (const p of allParticipants) {
              const order = p.question_order_json
                ? (JSON.parse(p.question_order_json) as string[])
                : allQuestions.map((q) => q.question_id);
              const firstQId = order[0];
              const qRow = firstQId ? this.getQuestionById(firstQId) : firstQuestion;
              if (qRow) {
                directMessages.push({
                  role: 'PLAYER',
                  principalId: p.participant_id,
                  message: {
                    protocolVersion: WS_PROTOCOL_VERSION,
                    messageId: generateSafeId('msg', 6),
                    matchId: state.match_id,
                    type: 'question.delivered',
                    eventSeq: deliverySeq,
                    question: toPublicQuestion(qRow),
                    startedAtMs: nowMs,
                    deadlineAtMs,
                    serverNowMs: nowMs,
                  },
                });
              }
            }
            break;
          }

          const hasWholeQuizTimer = this.isWholeQuizTimerMode(state, config);
          const wholeQuizDeadline = hasWholeQuizTimer
            ? computeDeadlineMs(nowMs, config.customConfig.wholeQuizTimerSec!)
            : null;

          if (this.isIndependentLiveQuiz(state, config)) {
            const allQuestions = this.sql
              .exec<QuestionRow>('SELECT * FROM match_questions ORDER BY question_index ASC')
              .toArray();
            if (allQuestions.length === 0) {
              throw new GameRoomError('NO_MORE_QUESTIONS', 'Match has no questions to start', 409);
            }
            const firstQuestion = allQuestions[0];
            const existingRound = this.getActiveRound();
            const nextRoundVersion = (existingRound?.round_version ?? 0) + 1;

            this.sql.exec(
              `UPDATE match_state
               SET status = 'IN_PROGRESS',
                   paused_at_ms = NULL,
                   started_at_ms = COALESCE(started_at_ms, ?),
                   match_deadline_at_ms = COALESCE(match_deadline_at_ms, ?)
               WHERE id = 1`,
              nowMs,
              wholeQuizDeadline,
            );

            // In Independent Per-Question mode, active_round.deadline_at_ms is NULL so global
            // alarm never closes a round for all players; per-participant deadlines drive alarm().
            this.sql.exec(
              `INSERT INTO active_round (
                id, question_index, question_id, round_status, started_at_ms,
                deadline_at_ms, remaining_ms_on_pause, closed_at_ms, round_version
              ) VALUES (1, 0, ?, 'ACTIVE', ?, ?, NULL, NULL, ?)
              ON CONFLICT(id) DO UPDATE SET
                question_index = 0,
                question_id = excluded.question_id,
                round_status = 'ACTIVE',
                started_at_ms = excluded.started_at_ms,
                deadline_at_ms = excluded.deadline_at_ms,
                remaining_ms_on_pause = NULL,
                closed_at_ms = NULL,
                round_version = excluded.round_version`,
              firstQuestion.question_id,
              nowMs,
              wholeQuizDeadline,
              nextRoundVersion,
            );

            const orderedIds = allQuestions.map((q) => q.question_id);
            const qById = new Map(allQuestions.map((q) => [q.question_id, q]));
            const shouldJumblePerParticipant = Boolean(config.jumbleQuestions);
            const firstPerQuestionDeadline = hasWholeQuizTimer
              ? null
              : computeDeadlineMs(nowMs, firstQuestion.time_limit_sec);
            const deliveredDeadline = hasWholeQuizTimer
              ? wholeQuizDeadline!
              : firstPerQuestionDeadline!;

            const activeParticipants = this.sql
              .exec<ParticipantRow>(
                'SELECT * FROM participants WHERE removed_at_ms IS NULL ORDER BY joined_at_ms ASC',
              )
              .toArray();

            for (const p of activeParticipants) {
              const pOrder = shouldJumblePerParticipant
                ? generateTugParticipantQuestionOrder({
                    matchId: state.match_id,
                    participantId: p.participant_id,
                    orderedQuestionIds: orderedIds,
                  })
                : orderedIds;
              const pFirstQ = qById.get(pOrder[0]) ?? firstQuestion;
              const pFirstDeadline = hasWholeQuizTimer
                ? null
                : computeDeadlineMs(nowMs, pFirstQ.time_limit_sec);

              this.sql.exec(
                `UPDATE participants
                 SET question_order_json = ?,
                     current_step_index = 0,
                     current_question_started_at_ms = ?,
                     current_question_deadline_at_ms = ?,
                     current_question_remaining_ms_on_pause = NULL,
                     finished_at_ms = NULL,
                     finish_reason = NULL
                 WHERE participant_id = ?`,
                JSON.stringify(pOrder),
                nowMs,
                pFirstDeadline,
                p.participant_id,
              );
              this.sql.exec(
                `INSERT OR IGNORE INTO participant_question_delivery (
                  participant_id, question_id, first_delivered_at_ms
                ) VALUES (?, ?, ?)`,
                p.participant_id,
                pFirstQ.question_id,
                nowMs,
              );
            }

            shouldScheduleAlarm = true;
            shouldFlushLeaderboard = true;
            shouldFlushLeaderboardForce = true;
            shouldFlushLeaderboardPlayers = false;

            const deliverySeq = this.appendEventInTx(
              'question.delivered',
              {
                gameType: 'LIVE_QUIZ',
                progressionMode: 'INDEPENDENT',
                timerMode: hasWholeQuizTimer ? 'WHOLE_QUIZ' : 'PER_QUESTION',
                totalQuestions: allQuestions.length,
                deadlineAtMs: deliveredDeadline,
              },
              nowMs,
            );

            for (const p of activeParticipants) {
              const pOrder = shouldJumblePerParticipant
                ? generateTugParticipantQuestionOrder({
                    matchId: state.match_id,
                    participantId: p.participant_id,
                    orderedQuestionIds: orderedIds,
                  })
                : orderedIds;
              const pFirstQ = qById.get(pOrder[0]) ?? firstQuestion;
              const pDeliveredDeadline = hasWholeQuizTimer
                ? wholeQuizDeadline!
                : computeDeadlineMs(nowMs, pFirstQ.time_limit_sec);
              const pFirstPublicQ = toPublicQuestion(pFirstQ, {
                questionIndexOverride: 0,
                matchId: state.match_id,
                participantId: p.participant_id,
                jumbleOptions: shouldJumblePerParticipant,
              });
              directMessages.push({
                role: 'PLAYER',
                principalId: p.participant_id,
                message: {
                  protocolVersion: WS_PROTOCOL_VERSION,
                  messageId: generateSafeId('msg', 6),
                  matchId: state.match_id,
                  type: 'question.delivered',
                  eventSeq: deliverySeq,
                  question: pFirstPublicQ,
                  startedAtMs: nowMs,
                  deadlineAtMs: pDeliveredDeadline,
                  serverNowMs: nowMs,
                },
              });
            }
            break;
          }

          this.sql.exec(
            `UPDATE match_state
             SET status = 'IN_PROGRESS',
                 started_at_ms = COALESCE(started_at_ms, ?),
                 match_deadline_at_ms = COALESCE(match_deadline_at_ms, ?)
             WHERE id = 1`,
            nowMs,
            wholeQuizDeadline,
          );
          const initialIndex = cmd.questionIndex ?? 0;
          openRoundAt(initialIndex);
          break;
        }

        case 'NEXT_QUESTION': {
          if (state.game_type === 'TUG_OF_WAR') {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              'NEXT_QUESTION is not supported in Tug of War; participants advance through their shuffled queues independently',
              409,
            );
          }
          if (this.isIndependentLiveQuiz(state, config)) {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              'Live Quiz uses independent participant progression; participants advance automatically without host NEXT_QUESTION',
              409,
            );
          }
          if (state.status !== 'IN_PROGRESS') {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              `NEXT_QUESTION requires IN_PROGRESS, got "${state.status}"`,
              409,
            );
          }
          const currentRound = this.getActiveRound();
          if (currentRound && currentRound.round_status === 'ACTIVE') {
            this.sql.exec(
              "UPDATE active_round SET round_status = 'CLOSED', closed_at_ms = ? WHERE id = 1",
              nowMs,
            );
            if (state.mode === 'COMPETITION') {
              this.sql.exec(
                'UPDATE participants SET unanswered_count = MAX(0, ? - (correct_count + wrong_count))',
                currentRound.question_index + 1,
              );
            }
          }
          shouldFlushLeaderboard = true;
          shouldFlushLeaderboardForce = true;
          shouldFlushLeaderboardPlayers = true;
          const target = cmd.questionIndex ?? state.current_question_index + 1;
          openRoundAt(target);
          break;
        }

        case 'CLOSE_QUESTION': {
          if (this.isIndependentLiveQuiz(state, config)) {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              'CLOSE_QUESTION is not used in independent Live Quiz progression; use PAUSE_MATCH or END_MATCH instead',
              409,
            );
          }
          if (state.status !== 'IN_PROGRESS') {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              `CLOSE_QUESTION requires IN_PROGRESS, got "${state.status}"`,
              409,
            );
          }
          const round = this.getActiveRound();
          if (!round || round.round_status !== 'ACTIVE') {
            throw new GameRoomError('QUESTION_NOT_ACTIVE', 'No active round to close', 409);
          }
          this.sql.exec(
            "UPDATE active_round SET round_status = 'CLOSED', closed_at_ms = ? WHERE id = 1",
            nowMs,
          );
          if (state.game_type === 'TUG_OF_WAR') {
            this.sql.exec(
              `UPDATE participants
               SET unanswered_count = MAX(0, ? - (correct_count + wrong_count)),
                   finished_at_ms = COALESCE(finished_at_ms, ?)`,
              this.getQuestionCount(),
              nowMs,
            );
          } else if (state.mode === 'COMPETITION') {
            this.sql.exec(
              'UPDATE participants SET unanswered_count = MAX(0, ? - (correct_count + wrong_count))',
              round.question_index + 1,
            );
          }
          shouldScheduleAlarm = true;
          shouldFlushLeaderboard = true;
          shouldFlushLeaderboardForce = true;
          shouldFlushLeaderboardPlayers = true;
          const seq = this.appendEventInTx(
            'timer.sync',
            { questionId: round.question_id, roundStatus: 'CLOSED' },
            nowMs,
          );
          outgoingBroadcasts.push({
            protocolVersion: WS_PROTOCOL_VERSION,
            messageId: generateSafeId('msg', 6),
            matchId: state.match_id,
            type: 'timer.sync',
            eventSeq: seq,
            questionIndex: round.question_index,
            questionId: round.question_id,
            roundStatus: 'CLOSED',
            deadlineAtMs: round.deadline_at_ms,
            remainingMs: 0,
            serverNowMs: nowMs,
          });
          break;
        }

        case 'PAUSE_MATCH': {
          if (state.status !== 'IN_PROGRESS') {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              `Cannot pause match from "${state.status}"`,
              409,
            );
          }
          const matchRemOnPause = this.computeMatchRemainingMs(state, nowMs);
          this.sql.exec(
            "UPDATE match_state SET status = 'PAUSED', paused_at_ms = ?, match_remaining_ms_on_pause = ?, match_deadline_at_ms = NULL WHERE id = 1",
            nowMs,
            matchRemOnPause,
          );
          const round = this.getActiveRound();
          if (round && round.round_status === 'ACTIVE' && round.deadline_at_ms !== null) {
            const rem = computeRemainingMs(nowMs, round.deadline_at_ms);
            this.sql.exec(
              'UPDATE active_round SET remaining_ms_on_pause = ?, deadline_at_ms = NULL WHERE id = 1',
              rem,
            );
          }
          if (this.isIndependentLiveQuiz(state, config) && !this.isWholeQuizTimerMode(state, config)) {
            const activePs = this.sql
              .exec<ParticipantRow>(
                `SELECT * FROM participants
                 WHERE removed_at_ms IS NULL AND finished_at_ms IS NULL
                   AND current_question_deadline_at_ms IS NOT NULL`,
              )
              .toArray();
            for (const p of activePs) {
              const pRem = computeRemainingMs(nowMs, p.current_question_deadline_at_ms!);
              this.sql.exec(
                `UPDATE participants
                 SET current_question_remaining_ms_on_pause = ?,
                     current_question_deadline_at_ms = NULL
                 WHERE participant_id = ?`,
                pRem,
                p.participant_id,
              );
            }
          }
          shouldScheduleAlarm = true;
          shouldFlushLeaderboard = true;
          break;
        }

        case 'RESUME_MATCH': {
          if (state.status !== 'PAUSED') {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              `Cannot resume match from "${state.status}"`,
              409,
            );
          }
          const hasWholeQuizTimer = this.isWholeQuizTimerMode(state, config);
          const resumeMatchRem = this.computeMatchRemainingMs(state, nowMs);
          if (hasWholeQuizTimer && resumeMatchRem !== null && resumeMatchRem <= 0) {
            completedAtMs = nowMs;
            this.completeMatchInTx(nowMs, 'TIMER_EXPIRED');
            shouldScheduleAlarm = true;
            shouldFlushLeaderboard = true;
            shouldFlushLeaderboardForce = true;
            shouldFlushLeaderboardPlayers = true;
            break;
          }
          const pausedDurationMs =
            state.paused_at_ms !== null ? Math.max(0, nowMs - state.paused_at_ms) : 0;
          const restoredMatchDeadline =
            resumeMatchRem !== null && resumeMatchRem > 0 ? nowMs + resumeMatchRem : null;
          this.sql.exec(
            "UPDATE match_state SET status = 'IN_PROGRESS', paused_at_ms = NULL, match_deadline_at_ms = ?, match_remaining_ms_on_pause = NULL WHERE id = 1",
            restoredMatchDeadline,
          );
          if (restoredMatchDeadline !== null) {
            shouldScheduleAlarm = true;
          }

          if (this.isIndependentLiveQuiz(state, config)) {
            if (pausedDurationMs > 0) {
              this.sql.exec(
                `UPDATE participant_question_delivery
                 SET first_delivered_at_ms = first_delivered_at_ms + ?
                 WHERE participant_id IN (
                   SELECT participant_id FROM participants
                   WHERE removed_at_ms IS NULL AND finished_at_ms IS NULL
                 )`,
                pausedDurationMs,
              );
            }
            if (hasWholeQuizTimer) {
              if (restoredMatchDeadline !== null) {
                this.sql.exec(
                  'UPDATE active_round SET deadline_at_ms = ?, remaining_ms_on_pause = NULL WHERE id = 1',
                  restoredMatchDeadline,
                );
                const round = this.getActiveRound();
                if (round) {
                  const seq = this.appendEventInTx(
                    'timer.sync',
                    { questionId: round.question_id, deadlineAtMs: restoredMatchDeadline },
                    nowMs,
                  );
                  outgoingBroadcasts.push({
                    protocolVersion: WS_PROTOCOL_VERSION,
                    messageId: generateSafeId('msg', 6),
                    matchId: state.match_id,
                    type: 'timer.sync',
                    eventSeq: seq,
                    questionIndex: round.question_index,
                    questionId: round.question_id,
                    roundStatus: 'ACTIVE',
                    deadlineAtMs: restoredMatchDeadline,
                    remainingMs: resumeMatchRem ?? 0,
                    serverNowMs: nowMs,
                  });
                }
              }
            } else {
              const allQIds = this.sql
                .exec<{ question_id: string }>(
                  'SELECT question_id FROM match_questions ORDER BY question_index ASC',
                )
                .toArray()
                .map((q) => q.question_id);
              const pausedPs = this.sql
                .exec<ParticipantRow>(
                  'SELECT * FROM participants WHERE removed_at_ms IS NULL AND finished_at_ms IS NULL',
                )
                .toArray();
              for (const p of pausedPs) {
                const order = p.question_order_json
                  ? (JSON.parse(p.question_order_json) as string[])
                  : allQIds;
                const rem = p.current_question_remaining_ms_on_pause ?? 0;
                const curQId = order[p.current_step_index];
                const curQ = curQId ? this.getQuestionById(curQId) : null;
                if (rem > 0 && curQ) {
                  const newPDeadline = nowMs + rem;
                  this.sql.exec(
                    `UPDATE participants
                     SET current_question_deadline_at_ms = ?,
                         current_question_remaining_ms_on_pause = NULL,
                         current_question_started_at_ms = CASE
                           WHEN current_question_started_at_ms IS NOT NULL THEN current_question_started_at_ms + ?
                           ELSE ?
                         END
                     WHERE participant_id = ?`,
                    newPDeadline,
                    pausedDurationMs,
                    nowMs,
                    p.participant_id,
                  );
                  const seq = this.appendEventInTx(
                    'timer.sync',
                    { participantId: p.participant_id, questionId: curQ.question_id, deadlineAtMs: newPDeadline },
                    nowMs,
                  );
                  directMessages.push({
                    role: 'PLAYER',
                    principalId: p.participant_id,
                    message: {
                      protocolVersion: WS_PROTOCOL_VERSION,
                      messageId: generateSafeId('msg', 6),
                      matchId: state.match_id,
                      type: 'timer.sync',
                      eventSeq: seq,
                      questionIndex: curQ.question_index,
                      questionId: curQ.question_id,
                      roundStatus: 'ACTIVE',
                      deadlineAtMs: newPDeadline,
                      remainingMs: rem,
                      serverNowMs: nowMs,
                    },
                  });
                } else {
                  this.advanceExpiredParticipantInTx({
                    state,
                    participant: p,
                    order,
                    nowMs,
                    directMessages,
                  });
                }
              }
              shouldScheduleAlarm = true;
            }
            break;
          }

          const round = this.getActiveRound();
          if (round && round.round_status === 'ACTIVE') {
            const rem = round.remaining_ms_on_pause ?? 0;
            if (rem <= 0) {
              // Remaining time was zero at pause; close round rather than gifting extra time.
              this.sql.exec(
                "UPDATE active_round SET round_status = 'CLOSED', closed_at_ms = ?, remaining_ms_on_pause = NULL WHERE id = 1",
                nowMs,
              );
              if (state.game_type === 'TUG_OF_WAR') {
                this.sql.exec(
                  `UPDATE participants
                   SET unanswered_count = MAX(0, ? - (correct_count + wrong_count)),
                       finished_at_ms = COALESCE(finished_at_ms, ?)`,
                  questionCount,
                  nowMs,
                );
              }
              shouldScheduleAlarm = true;
              const seq = this.appendEventInTx(
                'timer.sync',
                { questionId: round.question_id, roundStatus: 'CLOSED' },
                nowMs,
              );
              outgoingBroadcasts.push({
                protocolVersion: WS_PROTOCOL_VERSION,
                messageId: generateSafeId('msg', 6),
                matchId: state.match_id,
                type: 'timer.sync',
                eventSeq: seq,
                questionIndex: round.question_index,
                questionId: round.question_id,
                roundStatus: 'CLOSED',
                deadlineAtMs: null,
                remainingMs: 0,
                serverNowMs: nowMs,
              });
            } else {
              const newDeadline = nowMs + rem;
              this.sql.exec(
                'UPDATE active_round SET deadline_at_ms = ?, remaining_ms_on_pause = NULL WHERE id = 1',
                newDeadline,
              );
              if (state.game_type === 'TUG_OF_WAR' && pausedDurationMs > 0) {
                this.sql.exec(
                  `UPDATE participants
                   SET current_question_started_at_ms = current_question_started_at_ms + ?
                   WHERE current_question_started_at_ms IS NOT NULL AND finished_at_ms IS NULL`,
                  pausedDurationMs,
                );
              }
              shouldScheduleAlarm = true;
              const seq = this.appendEventInTx(
                'timer.sync',
                { questionId: round.question_id, deadlineAtMs: newDeadline },
                nowMs,
              );
              outgoingBroadcasts.push({
                protocolVersion: WS_PROTOCOL_VERSION,
                messageId: generateSafeId('msg', 6),
                matchId: state.match_id,
                type: 'timer.sync',
                eventSeq: seq,
                questionIndex: round.question_index,
                questionId: round.question_id,
                roundStatus: 'ACTIVE',
                deadlineAtMs: newDeadline,
                remainingMs: rem,
                serverNowMs: nowMs,
              });
            }
          }
          break;
        }

        case 'INTERRUPT_MATCH': {
          if (state.status !== 'IN_PROGRESS' && state.status !== 'PAUSED') {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              `Cannot interrupt match from "${state.status}"`,
              409,
            );
          }
          const reason = cmd.reason?.trim() || 'HOST_INTERRUPTED';
          const matchRemOnInterrupt = this.computeMatchRemainingMs(state, nowMs);
          this.sql.exec(
            "UPDATE match_state SET status = 'INTERRUPTED', interrupted_reason = ?, paused_at_ms = COALESCE(paused_at_ms, ?), match_remaining_ms_on_pause = ?, match_deadline_at_ms = NULL WHERE id = 1",
            reason,
            nowMs,
            matchRemOnInterrupt,
          );
          const round = this.getActiveRound();
          if (round && round.round_status === 'ACTIVE' && round.deadline_at_ms !== null) {
            const rem = computeRemainingMs(nowMs, round.deadline_at_ms);
            this.sql.exec(
              'UPDATE active_round SET remaining_ms_on_pause = ?, deadline_at_ms = NULL WHERE id = 1',
              rem,
            );
          }
          if (this.isIndependentLiveQuiz(state, config) && !this.isWholeQuizTimerMode(state, config)) {
            const activePs = this.sql
              .exec<ParticipantRow>(
                `SELECT * FROM participants
                 WHERE removed_at_ms IS NULL AND finished_at_ms IS NULL
                   AND current_question_deadline_at_ms IS NOT NULL`,
              )
              .toArray();
            for (const p of activePs) {
              const pRem = computeRemainingMs(nowMs, p.current_question_deadline_at_ms!);
              this.sql.exec(
                `UPDATE participants
                 SET current_question_remaining_ms_on_pause = ?,
                     current_question_deadline_at_ms = NULL
                 WHERE participant_id = ?`,
                pRem,
                p.participant_id,
              );
            }
          }
          shouldScheduleAlarm = true;
          break;
        }

        case 'RECOVER_MATCH': {
          if (state.status !== 'INTERRUPTED') {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              `RECOVER_MATCH requires INTERRUPTED status, got "${state.status}"`,
              409,
            );
          }
          const action = cmd.recoveryAction ?? 'RESUME_ROUND';
          const round = this.getActiveRound();
          const hasWholeQuizTimer = this.isWholeQuizTimerMode(state, config);
          const recoverMatchRem = this.computeMatchRemainingMs(state, nowMs);

          if (
            action !== 'END_MATCH' &&
            hasWholeQuizTimer &&
            recoverMatchRem !== null &&
            recoverMatchRem <= 0
          ) {
            completedAtMs = nowMs;
            this.completeMatchInTx(nowMs, 'TIMER_EXPIRED');
            shouldScheduleAlarm = true;
            shouldFlushLeaderboard = true;
            shouldFlushLeaderboardForce = true;
            shouldFlushLeaderboardPlayers = true;
            break;
          }

          const restoredMatchDeadline =
            hasWholeQuizTimer && recoverMatchRem !== null && recoverMatchRem > 0
              ? nowMs + recoverMatchRem
              : null;

          if (action === 'RESUME_ROUND') {
            const interruptedDurationMs =
              state.paused_at_ms !== null ? Math.max(0, nowMs - state.paused_at_ms) : 0;
            this.sql.exec(
              "UPDATE match_state SET status = 'IN_PROGRESS', interrupted_reason = NULL, paused_at_ms = NULL, match_deadline_at_ms = ?, match_remaining_ms_on_pause = NULL WHERE id = 1",
              restoredMatchDeadline,
            );
            if (restoredMatchDeadline !== null) {
              shouldScheduleAlarm = true;
            }
            if (this.isIndependentLiveQuiz(state, config)) {
              if (interruptedDurationMs > 0) {
                this.sql.exec(
                  `UPDATE participant_question_delivery
                   SET first_delivered_at_ms = first_delivered_at_ms + ?
                   WHERE participant_id IN (
                     SELECT participant_id FROM participants
                     WHERE removed_at_ms IS NULL AND finished_at_ms IS NULL
                   )`,
                  interruptedDurationMs,
                );
              }
              if (!hasWholeQuizTimer) {
                const pausedPs = this.sql
                  .exec<ParticipantRow>(
                    'SELECT * FROM participants WHERE removed_at_ms IS NULL AND finished_at_ms IS NULL',
                  )
                  .toArray();
                for (const p of pausedPs) {
                  const remMs = cmd.timeLimitSecOverride
                    ? cmd.timeLimitSecOverride * 1000
                    : Math.max(5_000, p.current_question_remaining_ms_on_pause ?? 15_000);
                  const newPDeadline = nowMs + remMs;
                  this.sql.exec(
                    `UPDATE participants
                     SET current_question_deadline_at_ms = ?,
                         current_question_remaining_ms_on_pause = NULL
                     WHERE participant_id = ?`,
                    newPDeadline,
                    p.participant_id,
                  );
                }
                shouldScheduleAlarm = true;
              } else if (restoredMatchDeadline !== null) {
                this.sql.exec(
                  'UPDATE active_round SET deadline_at_ms = ?, remaining_ms_on_pause = NULL WHERE id = 1',
                  restoredMatchDeadline,
                );
                shouldScheduleAlarm = true;
              }
              break;
            }
            if (round && round.round_status === 'ACTIVE') {
              const remMs = cmd.timeLimitSecOverride
                ? cmd.timeLimitSecOverride * 1000
                : Math.max(5_000, round.remaining_ms_on_pause ?? 15_000);
              const newDeadline = nowMs + remMs;
              this.sql.exec(
                'UPDATE active_round SET deadline_at_ms = ?, remaining_ms_on_pause = NULL WHERE id = 1',
                newDeadline,
              );
              if (state.game_type === 'TUG_OF_WAR' && interruptedDurationMs > 0) {
                this.sql.exec(
                  `UPDATE participants
                   SET current_question_started_at_ms = current_question_started_at_ms + ?
                   WHERE current_question_started_at_ms IS NOT NULL AND finished_at_ms IS NULL`,
                  interruptedDurationMs,
                );
              }
              shouldScheduleAlarm = true;
              const seq = this.appendEventInTx(
                'timer.sync',
                { recovered: true, deadlineAtMs: newDeadline },
                nowMs,
              );
              outgoingBroadcasts.push({
                protocolVersion: WS_PROTOCOL_VERSION,
                messageId: generateSafeId('msg', 6),
                matchId: state.match_id,
                type: 'timer.sync',
                eventSeq: seq,
                questionIndex: round.question_index,
                questionId: round.question_id,
                roundStatus: 'ACTIVE',
                deadlineAtMs: newDeadline,
                remainingMs: remMs,
                serverNowMs: nowMs,
              });
            }
          } else if (action === 'CLOSE_ROUND_AND_CONTINUE') {
            this.sql.exec(
              "UPDATE match_state SET status = 'IN_PROGRESS', interrupted_reason = NULL, match_deadline_at_ms = ?, match_remaining_ms_on_pause = NULL WHERE id = 1",
              restoredMatchDeadline,
            );
            if (restoredMatchDeadline !== null) {
              shouldScheduleAlarm = true;
            }
            if (round && round.round_status === 'ACTIVE') {
              this.sql.exec(
                "UPDATE active_round SET round_status = 'CLOSED', closed_at_ms = ?, remaining_ms_on_pause = NULL WHERE id = 1",
                nowMs,
              );
            }
          } else {
            completedAtMs = nowMs;
            this.completeMatchInTx(nowMs, 'MATCH_ENDED');
            shouldScheduleAlarm = true;
            shouldFlushLeaderboard = true;
            shouldFlushLeaderboardForce = true;
            shouldFlushLeaderboardPlayers = true;
          }
          break;
        }

        case 'END_MATCH': {
          if (
            state.status !== 'IN_PROGRESS' &&
            state.status !== 'PAUSED' &&
            state.status !== 'INTERRUPTED' &&
            state.status !== 'LOBBY'
          ) {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              `Cannot end match from "${state.status}"`,
              409,
            );
          }
          completedAtMs = nowMs;
          this.completeMatchInTx(nowMs);
          shouldScheduleAlarm = true;
          shouldFlushLeaderboard = true;
          shouldFlushLeaderboardForce = true;
          shouldFlushLeaderboardPlayers = true;
          break;
        }

        case 'CANCEL_MATCH': {
          if (state.status === 'COMPLETED' || state.status === 'CANCELLED') {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              `Cannot cancel match in terminal status "${state.status}"`,
              409,
            );
          }
          completedAtMs = nowMs;
          this.sql.exec(
            "UPDATE match_state SET status = 'CANCELLED', completed_at_ms = ?, coordinator_sync_pending = 1 WHERE id = 1",
            nowMs,
          );
          const round = this.getActiveRound();
          if (round && round.round_status === 'ACTIVE') {
            this.sql.exec(
              "UPDATE active_round SET round_status = 'CLOSED', closed_at_ms = ? WHERE id = 1",
              nowMs,
            );
          }
          shouldScheduleAlarm = true;
          break;
        }

        case 'PUBLISH_RESULTS': {
          if (state.status !== 'COMPLETED') {
            throw new GameRoomError(
              'INVALID_STATE_TRANSITION',
              `PUBLISH_RESULTS requires COMPLETED status, got "${state.status}"`,
              409,
            );
          }
          const nextPubVer = state.published_version + 1;
          const nextPolicy = cmd.resultRevealPolicy ?? state.result_reveal_policy;
          this.sql.exec(
            `UPDATE match_state
             SET results_published = 1, results_published_at_ms = ?, published_version = ?,
                 result_reveal_policy = ?, leaderboard_dirty = 1
             WHERE id = 1`,
            nowMs,
            nextPubVer,
            nextPolicy,
          );

          const outboxRows = this.sql
            .exec<OutboxRow>('SELECT * FROM archive_outbox WHERE id = 1')
            .toArray();
          if (outboxRows.length > 0) {
            const ob = outboxRows[0];
            if (ob.status === 'PENDING' || ob.status === 'RETRY_PENDING') {
              const payload = JSON.parse(ob.archive_payload_json) as ArchiveMatchInput;
              const updatedPayload: ArchiveMatchInput = {
                ...payload,
                summary: {
                  ...payload.summary,
                  resultsPublished: true,
                  resultsPublishedAt: new Date(nowMs).toISOString(),
                  publishedVersion: nextPubVer,
                  resultRevealPolicy: nextPolicy,
                },
              };
              this.sql.exec(
                'UPDATE archive_outbox SET archive_payload_json = ?, updated_at_ms = ? WHERE id = 1',
                JSON.stringify(updatedPayload),
                nowMs,
              );
            } else if (ob.status === 'COMPLETED') {
              // Archive already landed in DynamoDB -> schedule/run AP9 publishResults sync.
              this.sql.exec(
                `UPDATE archive_outbox
                 SET publish_sync_status = 'PENDING', publish_sync_attempts = 0,
                     publish_next_retry_at_ms = ?, updated_at_ms = ?
                 WHERE id = 1`,
                nowMs + 500,
                nowMs,
              );
              shouldScheduleAlarm = true;
              shouldFlushOutboxImmediately = true;
            }
          }
          shouldFlushLeaderboard = true;
          shouldFlushLeaderboardForce = true;
          shouldFlushLeaderboardPlayers = true;
          break;
        }
      }

      if (nextQuestionIndex !== state.current_question_index) {
        this.sql.exec(
          'UPDATE match_state SET current_question_index = ? WHERE id = 1',
          nextQuestionIndex,
        );
      }

      const updatedState = this.getMatchStateOrThrow();
      const eventSeq = this.appendEventInTx(
        `host.${cmd.command.toLowerCase()}`,
        { status: updatedState.status, currentQuestionIndex: updatedState.current_question_index },
        nowMs,
      );
      this.saveRecoverySnapshotInTx(eventSeq, updatedState.status, nowMs);

      outgoingBroadcasts.push({
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: updatedState.match_id,
        type: 'match.state',
        eventSeq,
        status: updatedState.status,
        currentQuestionIndex: updatedState.current_question_index,
        interruptedReason: updatedState.interrupted_reason,
        resultsPublished: updatedState.results_published === 1,
        serverNowMs: nowMs,
      });

      const responseObj = {
        matchId: updatedState.match_id,
        status: updatedState.status,
        eventSeq,
        currentQuestionIndex: updatedState.current_question_index,
        completedAtMs,
        serverNowMs: nowMs,
        ...(uniqueAllocationApplied ? { uniqueAllocationApplied: true } : {}),
      };

      this.sql.exec(
        `INSERT INTO idempotency_records (scope, principal_id, idempotency_key, payload_hash, result_json, created_at_ms)
         VALUES ('HOST_COMMAND', ?, ?, ?, ?, ?)`,
        params.adminId,
        cmd.commandId,
        cmdPayloadHash,
        JSON.stringify(responseObj),
        nowMs,
      );

      return {
        ...responseObj,
        idempotentReplay: false,
        flushLeaderboardForce: shouldFlushLeaderboardForce,
        flushLeaderboardPlayers: shouldFlushLeaderboardPlayers,
        latestStateForBroadcast: updatedState as MatchStateRow | null,
      };
    });

    if (shouldScheduleAlarm) {
      await this.rescheduleNextAlarm(nowMs);
    }

    // Deliver player-scoped messages (e.g., Tug initial question.delivered) before match.state
    // so client WebSockets receive strictly non-decreasing eventSeq numbers.
    for (const dm of directMessages) {
      this.sendToPrincipal(dm.role, dm.principalId, dm.message);
    }

    if (result.latestStateForBroadcast) {
      for (const msg of outgoingBroadcasts) {
        this.broadcastServerMessageWithPrivacy(msg, result.latestStateForBroadcast);
      }
    } else {
      for (const msg of outgoingBroadcasts) {
        this.broadcastMessage(msg);
      }
    }

    if (shouldFlushLeaderboard) {
      this.flushCoalescedLeaderboard(nowMs, {
        force: result.flushLeaderboardForce ?? false,
        includePlayers: result.flushLeaderboardPlayers ?? false,
      });
    }

    const publicResult = {
      matchId: result.matchId,
      status: result.status,
      eventSeq: result.eventSeq,
      currentQuestionIndex: result.currentQuestionIndex,
      completedAtMs: result.completedAtMs,
      serverNowMs: result.serverNowMs,
      idempotentReplay: result.idempotentReplay,
      ...('uniqueAllocationApplied' in result && result.uniqueAllocationApplied
        ? { uniqueAllocationApplied: true }
        : {}),
    };

    if (shouldFlushOutboxImmediately) {
      this.ctx.waitUntil(this.flushArchiveOutbox().then(() => undefined));
    }

    if (!publicResult.idempotentReplay) {
      const synced = await this.syncCoordinatorBestEffort({
        matchId: publicResult.matchId,
        status: publicResult.status,
        updatedAtMs: publicResult.serverNowMs,
        endedAtMs:
          publicResult.status === 'COMPLETED' || publicResult.status === 'CANCELLED'
            ? publicResult.completedAtMs ?? publicResult.serverNowMs
            : null,
      });
      if (!synced) {
        await this.rescheduleNextAlarm(nowMs);
      }
    }

    return publicResult;
  }

  private advanceExpiredParticipantInTx(params: {
    readonly state: MatchStateRow;
    readonly participant: ParticipantRow;
    readonly order: readonly string[];
    readonly nowMs: number;
    readonly directMessages: Array<{
      readonly role: SessionRole;
      readonly principalId: string;
      readonly message: ServerWsMessage;
    }>;
  }): void {
    const { state, participant, order, nowMs, directMessages } = params;
    const currentQId = order[participant.current_step_index];
    let alreadyAnsweredCurrent = false;
    if (currentQId) {
      alreadyAnsweredCurrent =
        this.sql
          .exec<{ cnt: number }>(
            'SELECT COUNT(*) AS cnt FROM accepted_answers WHERE participant_id = ? AND question_id = ?',
            participant.participant_id,
            currentQId,
          )
          .one().cnt > 0;
    }

    const nextStepIndex = participant.current_step_index + 1;
    const nextUnanswered = alreadyAnsweredCurrent
      ? participant.unanswered_count
      : participant.unanswered_count + 1;

    if (nextStepIndex < order.length) {
      const nextQRow = this.getQuestionById(order[nextStepIndex]);
      if (nextQRow) {
        const nextDeadline = computeDeadlineMs(nowMs, nextQRow.time_limit_sec);
        this.sql.exec(
          `UPDATE participants
           SET unanswered_count = ?,
               current_step_index = ?,
               current_question_started_at_ms = ?,
               current_question_deadline_at_ms = ?,
               current_question_remaining_ms_on_pause = NULL
           WHERE participant_id = ?`,
          nextUnanswered,
          nextStepIndex,
          nowMs,
          nextDeadline,
          participant.participant_id,
        );
        this.sql.exec(
          `INSERT OR IGNORE INTO participant_question_delivery (
            participant_id, question_id, first_delivered_at_ms
          ) VALUES (?, ?, ?)`,
          participant.participant_id,
          nextQRow.question_id,
          nowMs,
        );
        this.sql.exec('UPDATE match_state SET leaderboard_dirty = 1 WHERE id = 1');
        const seq = this.appendEventInTx(
          'question.timeout_advanced',
          {
            participantId: participant.participant_id,
            expiredQuestionId: currentQId ?? null,
            nextQuestionId: nextQRow.question_id,
            nextStepIndex,
          },
          nowMs,
        );
        const alarmConfig = this.getMatchConfig(state);
        directMessages.push({
          role: 'PLAYER',
          principalId: participant.participant_id,
          message: {
            protocolVersion: WS_PROTOCOL_VERSION,
            messageId: generateSafeId('msg', 6),
            matchId: state.match_id,
            type: 'question.delivered',
            eventSeq: seq,
            question: toPublicQuestion(nextQRow, {
              questionIndexOverride: nextStepIndex,
              matchId: state.match_id,
              participantId: participant.participant_id,
              jumbleOptions: Boolean(alarmConfig.jumbleQuestions),
            }),
            startedAtMs: nowMs,
            deadlineAtMs: nextDeadline,
            serverNowMs: nowMs,
          },
        });
        return;
      }
    }

    const answeredTotal = participant.correct_count + participant.wrong_count;
    const finalUnanswered = Math.max(0, order.length - answeredTotal);
    this.sql.exec(
      `UPDATE participants
       SET unanswered_count = ?,
           current_step_index = ?,
           current_question_started_at_ms = NULL,
           current_question_deadline_at_ms = NULL,
           current_question_remaining_ms_on_pause = NULL,
           finished_at_ms = ?,
           finish_reason = 'TIMER_EXPIRED'
       WHERE participant_id = ?`,
      finalUnanswered,
      order.length,
      nowMs,
      participant.participant_id,
    );
    this.sql.exec('UPDATE match_state SET leaderboard_dirty = 1 WHERE id = 1');
    const seq = this.appendEventInTx(
      'player.finished',
      { participantId: participant.participant_id, finishReason: 'TIMER_EXPIRED' },
      nowMs,
    );
    directMessages.push({
      role: 'PLAYER',
      principalId: participant.participant_id,
      message: {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'player.finished',
        eventSeq: seq,
        participantId: participant.participant_id,
        finishedAtMs: nowMs,
        finishReason: 'TIMER_EXPIRED',
        attemptedCount: answeredTotal,
        correctCount: participant.correct_count,
        wrongCount: participant.wrong_count,
        unansweredCount: finalUnanswered,
        scoreMilli: participant.score_milli,
        totalAnswerTimeMs: participant.total_answer_time_ms,
        matchStatus: state.status,
        serverNowMs: nowMs,
      },
    });
  }

  private completeMatchInTx(nowMs: number, defaultFinishReason: FinishReason = 'MATCH_ENDED'): void {
    const beforeState = this.getMatchStateOrThrow();
    const autoPublishOnEnd =
      beforeState.result_reveal_policy === 'AFTER_MATCH_END' && beforeState.results_published === 0;
    this.sql.exec(
      `UPDATE match_state
       SET status = 'COMPLETED',
           completed_at_ms = ?,
           interrupted_reason = NULL,
           coordinator_sync_pending = 1,
           match_deadline_at_ms = NULL,
           match_remaining_ms_on_pause = NULL,
           results_published = CASE WHEN ? = 1 THEN 1 ELSE results_published END,
           results_published_at_ms = CASE WHEN ? = 1 THEN COALESCE(results_published_at_ms, ?) ELSE results_published_at_ms END,
           published_version = CASE WHEN ? = 1 AND published_version = 0 THEN 1 ELSE published_version END
       WHERE id = 1`,
      nowMs,
      autoPublishOnEnd ? 1 : 0,
      autoPublishOnEnd ? 1 : 0,
      nowMs,
      autoPublishOnEnd ? 1 : 0,
    );
    const round = this.getActiveRound();
    if (round && round.round_status === 'ACTIVE') {
      this.sql.exec(
        "UPDATE active_round SET round_status = 'CLOSED', closed_at_ms = ? WHERE id = 1",
        nowMs,
      );
    }

    // Compute accurate unanswered_count for every participant from the immutable match question count
    // and finalize any unfinished attempts without disturbing already-finished attempts.
    const questionCount = this.getQuestionCount();
    this.sql.exec(
      `UPDATE participants
       SET unanswered_count = MAX(0, ? - (correct_count + wrong_count)),
           finished_at_ms = COALESCE(finished_at_ms, ?),
           finish_reason = COALESCE(finish_reason, ?),
           current_question_deadline_at_ms = NULL,
           current_question_remaining_ms_on_pause = NULL`,
      questionCount,
      nowMs,
      defaultFinishReason,
    );

    const refreshed = this.getMatchStateOrThrow();
    const archivePayload = this.buildArchivePayloadInTx(refreshed, new Date(nowMs).toISOString());

    this.sql.exec(
      `INSERT INTO archive_outbox (
        id, match_id, status, attempts, archive_payload_json,
        next_retry_at_ms, created_at_ms, updated_at_ms, publish_sync_status, publish_sync_attempts
      ) VALUES (1, ?, 'PENDING', 0, ?, ?, ?, ?, 'NONE', 0)
      ON CONFLICT(id) DO NOTHING`,
      refreshed.match_id,
      JSON.stringify(archivePayload),
      nowMs + 500,
      nowMs,
      nowMs,
    );
  }

  /**
   * Authoritative, transactional, idempotent answer submission primitive.
   * Persists accepted answer in SQLite before returning acceptance and coalesces leaderboard updates.
   */
  public async submitAnswer(params: {
    readonly participantId: string;
    readonly questionId: string;
    readonly selectedOptionId: string;
    readonly idempotencyKey: string;
  }): Promise<
    | {
        readonly accepted: true;
        readonly duplicate: boolean;
        readonly eventSeq: number;
        readonly acceptedAtMs: number;
        readonly answerDurationMs: number;
        readonly isCorrect?: boolean;
        readonly scoreDeltaMilli?: number;
        readonly nextQuestion?: PublicQuestionView | null;
        readonly nextQuestionStartedAtMs?: number | null;
        readonly nextQuestionDeadlineAtMs?: number | null;
        readonly participantCompleted?: boolean;
        readonly finishReason?: FinishReason;
      }
    | {
        readonly accepted: false;
        readonly eventSeq: number;
        readonly reasonCode: string;
        readonly message: string;
      }
  > {
    const nowMs = Date.now();
    let coalesceMs = DEFAULT_LEADERBOARD_COALESCE_MS;
    let shouldScheduleCoalesce = false;
    let shouldRescheduleAlarm = false;

    const outcome = this.ctx.storage.transactionSync(() => {
      const state = this.getMatchStateOrThrow();
      const config = this.getMatchConfig(state);
      coalesceMs = config.leaderboardCoalesceMs;
      const revealAnswers = this.canRevealAnswersToPlayer(state);
      const isIndepLive = this.isIndependentLiveQuiz(state, config);
      const isWholeQuiz = this.isWholeQuizTimerMode(state, config);

      // 1. Exact idempotency check
      const idemRows = this.sql
        .exec<{ result_json: string }>(
          `SELECT result_json FROM idempotency_records
           WHERE scope = 'ANSWER' AND principal_id = ? AND idempotency_key = ?`,
          params.participantId,
          params.idempotencyKey,
        )
        .toArray();

      if (idemRows.length > 0) {
        const cached = JSON.parse(idemRows[0].result_json) as {
          acceptedAtMs: number;
          answerDurationMs: number;
          isCorrect: boolean;
          scoreDeltaMilli: number;
          eventSeq: number;
          nextQuestion?: PublicQuestionView | null;
          nextQuestionStartedAtMs?: number | null;
          nextQuestionDeadlineAtMs?: number | null;
          participantCompleted?: boolean;
          finishReason?: FinishReason;
        };
        return {
          accepted: true as const,
          duplicate: true,
          eventSeq: cached.eventSeq,
          acceptedAtMs: cached.acceptedAtMs,
          answerDurationMs: cached.answerDurationMs,
          ...(revealAnswers
            ? { isCorrect: cached.isCorrect, scoreDeltaMilli: cached.scoreDeltaMilli }
            : {}),
          ...(cached.nextQuestion !== undefined ? { nextQuestion: cached.nextQuestion } : {}),
          ...(cached.nextQuestionStartedAtMs !== undefined
            ? { nextQuestionStartedAtMs: cached.nextQuestionStartedAtMs }
            : {}),
          ...(cached.nextQuestionDeadlineAtMs !== undefined
            ? { nextQuestionDeadlineAtMs: cached.nextQuestionDeadlineAtMs }
            : {}),
          ...(cached.participantCompleted !== undefined
            ? { participantCompleted: cached.participantCompleted }
            : {}),
          ...(cached.finishReason !== undefined ? { finishReason: cached.finishReason } : {}),
        };
      }

      if (state.status !== 'IN_PROGRESS') {
        return {
          accepted: false as const,
          eventSeq: state.event_seq,
          reasonCode: 'QUESTION_NOT_ACTIVE',
          message: `Match is in status "${state.status}"`,
        };
      }

      const pRows = this.sql
        .exec<ParticipantRow>(
          'SELECT * FROM participants WHERE participant_id = ? AND removed_at_ms IS NULL',
          params.participantId,
        )
        .toArray();
      if (pRows.length === 0) {
        return {
          accepted: false as const,
          eventSeq: state.event_seq,
          reasonCode: 'PARTICIPANT_NOT_FOUND',
          message: 'Participant record not found',
        };
      }
      const participant = pRows[0];

      if (participant.finished_at_ms !== null) {
        return {
          accepted: false as const,
          eventSeq: state.event_seq,
          reasonCode: 'ATTEMPT_ALREADY_FINISHED',
          message: 'Your attempt has already been finalized and locked',
        };
      }

      const round = this.getActiveRound();
      if (!isIndepLive) {
        if (
          !round ||
          round.round_status !== 'ACTIVE' ||
          (state.game_type !== 'TUG_OF_WAR' && round.question_id !== params.questionId)
        ) {
          return {
            accepted: false as const,
            eventSeq: state.event_seq,
            reasonCode: 'QUESTION_NOT_ACTIVE',
            message: 'Submitted question is not currently active',
          };
        }
      }

      let tugParticipant: ParticipantRow | null = null;
      let tugQuestionOrder: string[] = [];
      let liveQuestionOrder: string[] = [];

      if (state.game_type === 'TUG_OF_WAR') {
        tugParticipant = participant;
        tugQuestionOrder = tugParticipant.question_order_json
          ? (JSON.parse(tugParticipant.question_order_json) as string[])
          : [];
        const expectedCheck = assertParticipantExpectedQuestion({
          questionOrder: tugQuestionOrder,
          currentStepIndex: tugParticipant.current_step_index,
          submittedQuestionId: params.questionId,
        });
        if (!expectedCheck.ok) {
          return {
            accepted: false as const,
            eventSeq: state.event_seq,
            reasonCode: 'QUESTION_NOT_ACTIVE',
            message: expectedCheck.reason,
          };
        }
      } else if (isIndepLive && !isWholeQuiz) {
        liveQuestionOrder = participant.question_order_json
          ? (JSON.parse(participant.question_order_json) as string[])
          : this.sql
              .exec<{ question_id: string }>(
                'SELECT question_id FROM match_questions ORDER BY question_index ASC',
              )
              .toArray()
              .map((q) => q.question_id);
        const expectedQId = liveQuestionOrder[participant.current_step_index];
        if (!expectedQId || expectedQId !== params.questionId) {
          return {
            accepted: false as const,
            eventSeq: state.event_seq,
            reasonCode: 'QUESTION_NOT_ACTIVE',
            message: 'Submitted question does not match your current active question',
          };
        }
      }

      // Deadline checks (Whole-Quiz, Independent Per-Question, or Shared Round)
      if (
        isWholeQuiz &&
        (state.match_deadline_at_ms === null ||
          isDeadlinePassed(nowMs, state.match_deadline_at_ms, config.defaultRoundGraceMs))
      ) {
        return {
          accepted: false as const,
          eventSeq: state.event_seq,
          reasonCode: 'ANSWER_DEADLINE_PASSED',
          message: 'Whole-quiz server deadline has passed',
        };
      }

      let effectiveDeadlineMs: number;
      if (isIndepLive) {
        if (isWholeQuiz) {
          effectiveDeadlineMs = state.match_deadline_at_ms!;
        } else {
          if (
            participant.current_question_deadline_at_ms == null ||
            isDeadlinePassed(
              nowMs,
              participant.current_question_deadline_at_ms,
              config.defaultRoundGraceMs,
            )
          ) {
            return {
              accepted: false as const,
              eventSeq: state.event_seq,
              reasonCode: 'ANSWER_DEADLINE_PASSED',
              message: 'Server deadline for your current question has passed',
            };
          }
          effectiveDeadlineMs = participant.current_question_deadline_at_ms;
        }
      } else {
        if (
          !round ||
          round.deadline_at_ms === null ||
          isDeadlinePassed(nowMs, round.deadline_at_ms, config.defaultRoundGraceMs)
        ) {
          return {
            accepted: false as const,
            eventSeq: state.event_seq,
            reasonCode: 'ANSWER_DEADLINE_PASSED',
            message: 'Server deadline for active question has passed',
          };
        }
        effectiveDeadlineMs = round.deadline_at_ms;
      }

      const qRows = this.sql
        .exec<QuestionRow>('SELECT * FROM match_questions WHERE question_id = ?', params.questionId)
        .toArray();
      if (qRows.length === 0) {
        return {
          accepted: false as const,
          eventSeq: state.event_seq,
          reasonCode: 'QUESTION_NOT_ACTIVE',
          message: 'Question not found in match snapshot',
        };
      }
      const question = qRows[0];
      const questionType: QuestionType = question.question_type ?? 'MULTIPLE_CHOICE';
      let normalizedSubmittedSelection = params.selectedOptionId;
      let isCorrectRaw = false;

      if (questionType === 'EXACT_MATCH') {
        const trimmed = params.selectedOptionId.trim();
        if (trimmed.length === 0 || trimmed.length > 256) {
          return {
            accepted: false as const,
            eventSeq: state.event_seq,
            reasonCode: 'INVALID_OPTION',
            message: 'Exact-match answer must be between 1 and 256 characters',
          };
        }
        normalizedSubmittedSelection = trimmed;
        const acceptedList = question.accepted_answers_json
          ? (JSON.parse(question.accepted_answers_json) as string[])
          : [question.correct_option_id];
        isCorrectRaw = evaluateExactMatchAnswer({
          submittedText: trimmed,
          acceptedAnswers: acceptedList,
        });
      } else {
        const options = JSON.parse(question.options_json) as Array<{ optionId: string }>;
        if (!options.some((o) => o.optionId === params.selectedOptionId)) {
          return {
            accepted: false as const,
            eventSeq: state.event_seq,
            reasonCode: 'INVALID_OPTION',
            message: 'Selected option is not valid for this question',
          };
        }
        isCorrectRaw = params.selectedOptionId === question.correct_option_id;
      }

      // 2. Duplicate answer or isolated Custom Mode / Whole-Quiz answer modification check
      const existingAns = this.sql
        .exec<AcceptedAnswerRow>(
          'SELECT * FROM accepted_answers WHERE participant_id = ? AND question_id = ?',
          params.participantId,
          params.questionId,
        )
        .toArray();
      const canChangeAnswer =
        state.mode === 'CUSTOM' && config.customConfig.allowAnswerChange && existingAns.length > 0;
      if (existingAns.length > 0 && !canChangeAnswer) {
        return {
          accepted: false as const,
          eventSeq: state.event_seq,
          reasonCode: 'ANSWER_ALREADY_ACCEPTED',
          message: 'An answer for this question was already accepted',
        };
      }

      // 3. Server-authoritative scoring & answer duration measurement
      let deliveryStartMs = nowMs;
      if (isIndepLive && isWholeQuiz) {
        this.sql.exec(
          `INSERT OR IGNORE INTO participant_question_delivery (
            participant_id, question_id, first_delivered_at_ms
          ) VALUES (?, ?, ?)`,
          params.participantId,
          params.questionId,
          nowMs,
        );
        const delRow = this.sql
          .exec<{ first_delivered_at_ms: number }>(
            `SELECT first_delivered_at_ms FROM participant_question_delivery
             WHERE participant_id = ? AND question_id = ?`,
            params.participantId,
            params.questionId,
          )
          .one();
        deliveryStartMs = delRow.first_delivered_at_ms;
      }

      const scored =
        state.game_type === 'TUG_OF_WAR' && tugParticipant
          ? scoreTugOfWarAnswer({
              isCorrect: isCorrectRaw,
              basePoints: question.base_points,
              questionStartedAtMs:
                tugParticipant.current_question_started_at_ms ?? round?.started_at_ms ?? nowMs,
              acceptedAtMs: nowMs,
              timeLimitSec: question.time_limit_sec,
              deadlineAtMs: effectiveDeadlineMs,
              scoringProfile:
                state.mode === 'CUSTOM' ? config.customConfig.scoringProfile : 'ACCURACY_ONLY',
              negativeMarkingMilli:
                state.mode === 'CUSTOM' ? config.customConfig.negativeMarkingMilli : 0,
            })
          : state.mode === 'COMPETITION' && state.game_type === 'LIVE_QUIZ'
            ? scoreOfficialLiveQuizAnswer({
                isCorrect: isCorrectRaw,
                serverNowMs: nowMs,
                deadlineAtMs: effectiveDeadlineMs,
                timeLimitSec: question.time_limit_sec,
              })
            : state.mode === 'CUSTOM' && state.game_type === 'LIVE_QUIZ'
              ? scoreCustomLiveQuizAnswer({
                  isCorrect: isCorrectRaw,
                  serverNowMs: nowMs,
                  deadlineAtMs: effectiveDeadlineMs,
                  timeLimitSec: question.time_limit_sec,
                  basePoints: question.base_points,
                  custom: config.customConfig,
                })
              : {
                  isCorrect: isCorrectRaw,
                  scoreDeltaMilli: isCorrectRaw ? question.base_points * 1000 : 0,
                  answerDurationMs: Math.max(
                    0,
                    Math.round(question.time_limit_sec * 1000) -
                      computeRemainingMs(nowMs, effectiveDeadlineMs),
                  ),
                  remainingWholeSeconds: Math.floor(
                    computeRemainingMs(nowMs, effectiveDeadlineMs) / 1000,
                  ),
                };

      const isCorrect = scored.isCorrect;
      const scoreDeltaMilli = scored.scoreDeltaMilli;
      const durationMs =
        isIndepLive && isWholeQuiz
          ? Math.max(
              0,
              Math.min(
                (config.customConfig.wholeQuizTimerSec ?? question.time_limit_sec) * 1000,
                nowMs - deliveryStartMs,
              ),
            )
          : scored.answerDurationMs;

      let nextQuestion: PublicQuestionView | null | undefined;
      let nextQuestionStartedAtMs: number | null | undefined;
      let nextQuestionDeadlineAtMs: number | null | undefined;
      let participantCompleted: boolean | undefined;
      let finishReason: FinishReason | undefined;

      if (canChangeAnswer) {
        const prev = existingAns[0];
        const prevCorrect = prev.is_correct === 1 ? 1 : 0;
        const prevWrong = prev.is_correct === 0 ? 1 : 0;
        this.sql.exec(
          `UPDATE accepted_answers
           SET selected_option_id = ?, is_correct = ?, score_delta_milli = ?,
               answer_duration_ms = ?, accepted_at_ms = ?, idempotency_key = ?
           WHERE answer_id = ?`,
          normalizedSubmittedSelection,
          isCorrect ? 1 : 0,
          scoreDeltaMilli,
          durationMs,
          nowMs,
          params.idempotencyKey,
          prev.answer_id,
        );
        this.sql.exec(
          `UPDATE participants
           SET score_milli = score_milli + ?,
               total_answer_time_ms = total_answer_time_ms + ?,
               correct_count = correct_count + ?,
               wrong_count = wrong_count + ?,
               current_step_index = ?
           WHERE participant_id = ?`,
          scoreDeltaMilli - prev.score_delta_milli,
          durationMs - prev.answer_duration_ms,
          (isCorrect ? 1 : 0) - prevCorrect,
          (isCorrect ? 0 : 1) - prevWrong,
          isIndepLive && isWholeQuiz
            ? (() => {
                const order = participant.question_order_json
                  ? (JSON.parse(participant.question_order_json) as string[])
                  : [];
                const idx = order.indexOf(question.question_id);
                return idx >= 0 ? idx : question.question_index;
              })()
            : participant.current_step_index,
          params.participantId,
        );
      } else {
        const answerId = generateSafeId('ans', 8);
        this.sql.exec(
          `INSERT INTO accepted_answers (
            answer_id, participant_id, question_id, question_index,
            selected_option_id, is_correct, score_delta_milli,
            answer_duration_ms, accepted_at_ms, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          answerId,
          params.participantId,
          params.questionId,
          question.question_index,
          normalizedSubmittedSelection,
          isCorrect ? 1 : 0,
          scoreDeltaMilli,
          durationMs,
          nowMs,
          params.idempotencyKey,
        );

        if (state.game_type === 'TUG_OF_WAR' && tugParticipant) {
          const nextStepIndex = tugParticipant.current_step_index + 1;
          const isFinished = nextStepIndex >= tugQuestionOrder.length;
          const nextQRow =
            !isFinished && tugQuestionOrder[nextStepIndex]
              ? this.getQuestionById(tugQuestionOrder[nextStepIndex])
              : null;
          nextQuestion = nextQRow ? toPublicQuestion(nextQRow) : null;
          participantCompleted = isFinished;
          this.sql.exec(
            `UPDATE participants
             SET score_milli = score_milli + ?,
                 total_answer_time_ms = total_answer_time_ms + ?,
                 correct_count = correct_count + ?,
                 wrong_count = wrong_count + ?,
                 current_step_index = ?,
                 current_question_started_at_ms = ?,
                 finished_at_ms = ?,
                 finish_reason = ?
             WHERE participant_id = ?`,
            scoreDeltaMilli,
            durationMs,
            isCorrect ? 1 : 0,
            isCorrect ? 0 : 1,
            nextStepIndex,
            isFinished ? null : nowMs,
            isFinished ? nowMs : null,
            isFinished ? 'COMPLETED_ALL' : null,
            params.participantId,
          );
        } else if (isIndepLive && !isWholeQuiz) {
          const nextStepIndex = participant.current_step_index + 1;
          const isFinished = nextStepIndex >= liveQuestionOrder.length;
          const nextQRow =
            !isFinished && liveQuestionOrder[nextStepIndex]
              ? this.getQuestionById(liveQuestionOrder[nextStepIndex])
              : null;
          nextQuestion = nextQRow
            ? toPublicQuestion(nextQRow, {
                questionIndexOverride: nextStepIndex,
                matchId: state.match_id,
                participantId: params.participantId,
                jumbleOptions: Boolean(config.jumbleQuestions),
              })
            : null;
          participantCompleted = isFinished;
          if (!isFinished && nextQRow) {
            nextQuestionStartedAtMs = nowMs;
            nextQuestionDeadlineAtMs = computeDeadlineMs(nowMs, nextQRow.time_limit_sec);
            this.sql.exec(
              `INSERT OR IGNORE INTO participant_question_delivery (
                participant_id, question_id, first_delivered_at_ms
              ) VALUES (?, ?, ?)`,
              params.participantId,
              nextQRow.question_id,
              nowMs,
            );
            this.sql.exec(
              `UPDATE participants
               SET score_milli = score_milli + ?,
                   total_answer_time_ms = total_answer_time_ms + ?,
                   correct_count = correct_count + ?,
                   wrong_count = wrong_count + ?,
                   current_step_index = ?,
                   current_question_started_at_ms = ?,
                   current_question_deadline_at_ms = ?,
                   current_question_remaining_ms_on_pause = NULL
               WHERE participant_id = ?`,
              scoreDeltaMilli,
              durationMs,
              isCorrect ? 1 : 0,
              isCorrect ? 0 : 1,
              nextStepIndex,
              nextQuestionStartedAtMs,
              nextQuestionDeadlineAtMs,
              params.participantId,
            );
          } else {
            finishReason = 'COMPLETED_ALL';
            nextQuestionStartedAtMs = null;
            nextQuestionDeadlineAtMs = null;
            const totalAnswered = participant.correct_count + participant.wrong_count + 1;
            const finalUnanswered = Math.max(0, liveQuestionOrder.length - totalAnswered);
            this.sql.exec(
              `UPDATE participants
               SET score_milli = score_milli + ?,
                   total_answer_time_ms = total_answer_time_ms + ?,
                   correct_count = correct_count + ?,
                   wrong_count = wrong_count + ?,
                   unanswered_count = ?,
                   current_step_index = ?,
                   current_question_started_at_ms = NULL,
                   current_question_deadline_at_ms = NULL,
                   current_question_remaining_ms_on_pause = NULL,
                   finished_at_ms = ?,
                   finish_reason = 'COMPLETED_ALL'
               WHERE participant_id = ?`,
              scoreDeltaMilli,
              durationMs,
              isCorrect ? 1 : 0,
              isCorrect ? 0 : 1,
              finalUnanswered,
              nextStepIndex,
              nowMs,
              params.participantId,
            );
          }
          shouldRescheduleAlarm = true;
        } else if (isIndepLive && isWholeQuiz) {
          const wholeOrder = participant.question_order_json
            ? (JSON.parse(participant.question_order_json) as string[])
            : [];
          const wholeStepIdx = wholeOrder.indexOf(question.question_id);
          this.sql.exec(
            `UPDATE participants
             SET score_milli = score_milli + ?,
                 total_answer_time_ms = total_answer_time_ms + ?,
                 correct_count = correct_count + ?,
                 wrong_count = wrong_count + ?,
                 current_step_index = ?
             WHERE participant_id = ?`,
            scoreDeltaMilli,
            durationMs,
            isCorrect ? 1 : 0,
            isCorrect ? 0 : 1,
            wholeStepIdx >= 0 ? wholeStepIdx : question.question_index,
            params.participantId,
          );
        } else {
          this.sql.exec(
            `UPDATE participants
             SET score_milli = score_milli + ?,
                 total_answer_time_ms = total_answer_time_ms + ?,
                 correct_count = correct_count + ?,
                 wrong_count = wrong_count + ?
             WHERE participant_id = ?`,
            scoreDeltaMilli,
            durationMs,
            isCorrect ? 1 : 0,
            isCorrect ? 0 : 1,
            params.participantId,
          );
        }
      }

      this.sql.exec('UPDATE match_state SET leaderboard_dirty = 1 WHERE id = 1');

      const eventSeq = this.appendEventInTx(
        'answer.accepted',
        {
          participantId: params.participantId,
          questionId: params.questionId,
          acceptedAtMs: nowMs,
        },
        nowMs,
      );

      const storedResult = {
        acceptedAtMs: nowMs,
        answerDurationMs: durationMs,
        isCorrect,
        scoreDeltaMilli,
        eventSeq,
        ...(nextQuestion !== undefined ? { nextQuestion } : {}),
        ...(nextQuestionStartedAtMs !== undefined ? { nextQuestionStartedAtMs } : {}),
        ...(nextQuestionDeadlineAtMs !== undefined ? { nextQuestionDeadlineAtMs } : {}),
        ...(participantCompleted !== undefined ? { participantCompleted } : {}),
        ...(finishReason !== undefined ? { finishReason } : {}),
      };

      this.sql.exec(
        `INSERT INTO idempotency_records (scope, principal_id, idempotency_key, result_json, created_at_ms)
         VALUES ('ANSWER', ?, ?, ?, ?)`,
        params.participantId,
        params.idempotencyKey,
        JSON.stringify(storedResult),
        nowMs,
      );

      shouldScheduleCoalesce = true;

      return {
        accepted: true as const,
        duplicate: false,
        eventSeq,
        acceptedAtMs: nowMs,
        answerDurationMs: durationMs,
        ...(revealAnswers ? { isCorrect, scoreDeltaMilli } : {}),
        ...(nextQuestion !== undefined ? { nextQuestion } : {}),
        ...(nextQuestionStartedAtMs !== undefined ? { nextQuestionStartedAtMs } : {}),
        ...(nextQuestionDeadlineAtMs !== undefined ? { nextQuestionDeadlineAtMs } : {}),
        ...(participantCompleted !== undefined ? { participantCompleted } : {}),
        ...(finishReason !== undefined ? { finishReason } : {}),
      };
    });

    if (shouldRescheduleAlarm) {
      await this.rescheduleNextAlarm(nowMs);
    }

    if (shouldScheduleCoalesce) {
      this.scheduleLeaderboardCoalesce(nowMs, coalesceMs);
    }

    return outcome;
  }

  /**
   * Authoritative Whole-Quiz question navigation: allows moving to any valid question
   * without resetting or extending the common quiz timer.
   */
  public async navigateParticipantQuestion(params: {
    readonly participantId: string;
    readonly questionIndex: number;
  }): Promise<
    | {
        readonly ok: true;
        readonly eventSeq: number;
        readonly question: PublicQuestionView;
        readonly startedAtMs: number;
        readonly deadlineAtMs: number;
        readonly serverNowMs: number;
      }
    | {
        readonly ok: false;
        readonly code: string;
        readonly message: string;
      }
  > {
    const nowMs = Date.now();
    return this.ctx.storage.transactionSync(() => {
      const state = this.getMatchStateOrThrow();
      const config = this.getMatchConfig(state);
      if (state.status !== 'IN_PROGRESS') {
        return {
          ok: false as const,
          code: 'INVALID_STATE_TRANSITION',
          message: `Cannot navigate questions while match is "${state.status}"`,
        };
      }
      if (!this.isIndependentLiveQuiz(state, config) || !this.isWholeQuizTimerMode(state, config)) {
        return {
          ok: false as const,
          code: 'NAVIGATION_NOT_ALLOWED',
          message: 'Question navigation is only available in Whole-Quiz Timer mode',
        };
      }
      if (
        state.match_deadline_at_ms === null ||
        isDeadlinePassed(nowMs, state.match_deadline_at_ms, config.defaultRoundGraceMs)
      ) {
        return {
          ok: false as const,
          code: 'ANSWER_DEADLINE_PASSED',
          message: 'Whole-quiz timer has expired',
        };
      }
      const pRows = this.sql
        .exec<ParticipantRow>(
          'SELECT * FROM participants WHERE participant_id = ? AND removed_at_ms IS NULL',
          params.participantId,
        )
        .toArray();
      if (pRows.length === 0) {
        return { ok: false as const, code: 'PARTICIPANT_NOT_FOUND', message: 'Participant not found' };
      }
      if (pRows[0].finished_at_ms !== null) {
        return {
          ok: false as const,
          code: 'ATTEMPT_ALREADY_FINISHED',
          message: 'Your attempt has already been finished and locked',
        };
      }
      const questionOrder = pRows[0].question_order_json
        ? (JSON.parse(pRows[0].question_order_json) as string[])
        : this.sql
            .exec<{ question_id: string }>('SELECT question_id FROM match_questions ORDER BY question_index ASC')
            .toArray()
            .map((q) => q.question_id);
      const targetQuestionId =
        params.questionIndex >= 0 && params.questionIndex < questionOrder.length
          ? questionOrder[params.questionIndex]
          : null;
      const qRow = targetQuestionId ? this.getQuestionById(targetQuestionId) : null;
      if (!qRow) {
        return {
          ok: false as const,
          code: 'INVALID_QUESTION_INDEX',
          message: `Question index ${params.questionIndex} is out of bounds`,
        };
      }
      this.sql.exec(
        'UPDATE participants SET current_step_index = ? WHERE participant_id = ?',
        params.questionIndex,
        params.participantId,
      );
      this.sql.exec(
        `INSERT OR IGNORE INTO participant_question_delivery (
          participant_id, question_id, first_delivered_at_ms
        ) VALUES (?, ?, ?)`,
        params.participantId,
        qRow.question_id,
        nowMs,
      );
      return {
        ok: true as const,
        eventSeq: state.event_seq,
        question: toPublicQuestion(qRow, {
          questionIndexOverride: params.questionIndex,
          matchId: state.match_id,
          participantId: params.participantId,
          jumbleOptions: Boolean(config.jumbleQuestions),
        }),
        startedAtMs: state.started_at_ms ?? nowMs,
        deadlineAtMs: state.match_deadline_at_ms,
        serverNowMs: nowMs,
      };
    });
  }

  /**
   * Authoritatively finalizes ONLY the requesting participant's attempt.
   * Idempotent: repeated calls return the locked attempt summary without altering scores or other players.
   */
  public async finishParticipantAttempt(params: {
    readonly participantId: string;
  }): Promise<{
    readonly matchId: string;
    readonly participantId: string;
    readonly alreadyFinished: boolean;
    readonly finishedAtMs: number;
    readonly finishReason: FinishReason;
    readonly attemptedCount: number;
    readonly correctCount: number;
    readonly wrongCount: number;
    readonly unansweredCount: number;
    readonly scoreMilli: number;
    readonly totalAnswerTimeMs: number;
    readonly matchStatus: MatchStatus;
    readonly eventSeq: number;
    readonly serverNowMs: number;
  }> {
    const nowMs = Date.now();
    let coalesceMs = DEFAULT_LEADERBOARD_COALESCE_MS;
    let shouldNotify = false;

    const result = this.ctx.storage.transactionSync(() => {
      const state = this.getMatchStateOrThrow();
      const config = this.getMatchConfig(state);
      coalesceMs = config.leaderboardCoalesceMs;

      if (
        state.status !== 'IN_PROGRESS' &&
        state.status !== 'PAUSED' &&
        state.status !== 'COMPLETED'
      ) {
        throw new GameRoomError(
          'INVALID_STATE_TRANSITION',
          `Cannot finish attempt while match is "${state.status}"`,
          409,
        );
      }

      const pRows = this.sql
        .exec<ParticipantRow>(
          'SELECT * FROM participants WHERE participant_id = ? AND removed_at_ms IS NULL',
          params.participantId,
        )
        .toArray();
      if (pRows.length === 0) {
        throw new GameRoomError('NOT_FOUND', 'Participant record not found', 404);
      }
      const p = pRows[0];
      const questionCount = this.getQuestionCount();
      const attemptedCount = p.correct_count + p.wrong_count;

      if (p.finished_at_ms !== null) {
        return {
          matchId: state.match_id,
          participantId: p.participant_id,
          alreadyFinished: true,
          finishedAtMs: p.finished_at_ms,
          finishReason: (p.finish_reason ?? 'MANUAL_FINISH') as FinishReason,
          attemptedCount,
          correctCount: p.correct_count,
          wrongCount: p.wrong_count,
          unansweredCount: Math.max(0, questionCount - attemptedCount),
          scoreMilli: p.score_milli,
          totalAnswerTimeMs: p.total_answer_time_ms,
          matchStatus: state.status,
          eventSeq: state.event_seq,
          serverNowMs: nowMs,
        };
      }

      const unansweredCount = Math.max(0, questionCount - attemptedCount);
      this.sql.exec(
        `UPDATE participants
         SET finished_at_ms = ?,
             finish_reason = 'MANUAL_FINISH',
             unanswered_count = ?,
             current_question_started_at_ms = NULL,
             current_question_deadline_at_ms = NULL,
             current_question_remaining_ms_on_pause = NULL
         WHERE participant_id = ?`,
        nowMs,
        unansweredCount,
        p.participant_id,
      );
      this.sql.exec('UPDATE match_state SET leaderboard_dirty = 1 WHERE id = 1');
      const eventSeq = this.appendEventInTx(
        'player.finished',
        { participantId: p.participant_id, finishReason: 'MANUAL_FINISH' },
        nowMs,
      );
      shouldNotify = true;

      return {
        matchId: state.match_id,
        participantId: p.participant_id,
        alreadyFinished: false,
        finishedAtMs: nowMs,
        finishReason: 'MANUAL_FINISH' as FinishReason,
        attemptedCount,
        correctCount: p.correct_count,
        wrongCount: p.wrong_count,
        unansweredCount,
        scoreMilli: p.score_milli,
        totalAnswerTimeMs: p.total_answer_time_ms,
        matchStatus: state.status,
        eventSeq,
        serverNowMs: nowMs,
      };
    });

    if (shouldNotify) {
      await this.rescheduleNextAlarm(nowMs);
      this.sendToPrincipal('PLAYER', result.participantId, {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: result.matchId,
        type: 'player.finished',
        eventSeq: result.eventSeq,
        participantId: result.participantId,
        finishedAtMs: result.finishedAtMs,
        finishReason: result.finishReason,
        attemptedCount: result.attemptedCount,
        correctCount: result.correctCount,
        wrongCount: result.wrongCount,
        unansweredCount: result.unansweredCount,
        scoreMilli: result.scoreMilli,
        totalAnswerTimeMs: result.totalAnswerTimeMs,
        matchStatus: result.matchStatus,
        serverNowMs: nowMs,
      });
      this.scheduleLeaderboardCoalesce(nowMs, coalesceMs);
    }

    return result;
  }

  /**
   * HTTP endpoint handler for `POST /api/matches/:matchId/finish`.
   */
  public async finishParticipantHttp(rawBody: unknown) {
    const parsed = FinishAttemptHttpRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new GameRoomError('INVALID_SESSION', 'sessionToken or reconnectToken is required', 401);
    }
    const nowMs = Date.now();
    const authRes = await this.authenticateSessionToken({
      sessionToken: parsed.data.sessionToken,
      reconnectToken: parsed.data.reconnectToken,
      nowMs,
    });
    if (!authRes.session) {
      throw new GameRoomError(
        authRes.expired ? 'SESSION_EXPIRED' : 'INVALID_SESSION',
        authRes.expired ? 'Session or reconnect token has expired' : 'Unknown or revoked session token',
        401,
      );
    }
    if (authRes.session.role !== 'PLAYER') {
      throw new GameRoomError('FORBIDDEN', 'Only PLAYER sessions may finish an attempt', 403);
    }
    return this.finishParticipantAttempt({ participantId: authRes.session.principal_id });
  }

  /**
   * Returns current authoritative engine snapshot for coordinator/admin status queries.
   */
  public async getEngineSnapshot(): Promise<EngineSnapshotView> {
    const state = this.getMatchStateOrThrow();
    const config = this.getMatchConfig(state);
    const round = this.getActiveRound();
    const counts = this.sql
      .exec<{ total_cnt: number; finished_cnt: number }>(
        `SELECT COUNT(*) AS total_cnt,
                SUM(CASE WHEN finished_at_ms IS NOT NULL THEN 1 ELSE 0 END) AS finished_cnt
         FROM participants
         WHERE removed_at_ms IS NULL`,
      )
      .one();
    return {
      matchId: state.match_id,
      title: state.title,
      gameType: state.game_type,
      mode: state.mode,
      status: state.status,
      resultRevealPolicy: state.result_reveal_policy,
      resultsPublished: state.results_published === 1,
      publishedVersion: state.published_version,
      eventSeq: state.event_seq,
      currentQuestionIndex: state.current_question_index,
      questionCount: this.getQuestionCount(),
      progressionMode: config.progressionMode,
      jumbleQuestions: Boolean(config.jumbleQuestions),
      timerMode:
        state.mode === 'CUSTOM' && config.customConfig.wholeQuizTimerSec
          ? 'WHOLE_QUIZ'
          : 'PER_QUESTION',
      wholeQuizTimerSec:
        state.mode === 'CUSTOM' ? config.customConfig.wholeQuizTimerSec : null,
      scoringProfile: config.customConfig.scoringProfile,
      maxParticipants: config.maxParticipants,
      ...(state.game_type === 'TUG_OF_WAR'
        ? {
            questionDistributionMode: config.questionDistributionMode,
            ...(config.uniqueAllocationSummary
              ? { uniqueAllocationSummary: config.uniqueAllocationSummary }
              : {}),
          }
        : {}),
      verificationMode: config.verificationMode,
      rosterVerificationRequired: Boolean(config.requireRosterVerification),
      usePermanentStudentRegistry: Boolean(config.usePermanentStudentRegistry),
      lobbyLocked: Boolean(config.lobbyLocked),
      allowTeamSwitch: Boolean(config.allowTeamSwitch),
      ...(config.teamAName ? { teamAName: config.teamAName } : {}),
      ...(config.teamBName ? { teamBName: config.teamBName } : {}),
      ...(config.teamAColor ? { teamAColor: config.teamAColor } : {}),
      ...(config.teamBColor ? { teamBColor: config.teamBColor } : {}),
      ...(config.announcement ? { announcement: config.announcement } : { announcement: null }),
      finishedParticipantCount: Number(counts.finished_cnt ?? 0),
      totalParticipantCount: Number(counts.total_cnt ?? 0),
      interruptedReason: state.interrupted_reason,
      matchDeadlineAtMs: state.match_deadline_at_ms,
      matchRemainingMsOnPause: state.match_remaining_ms_on_pause,
      allowAnswerChange:
        state.mode === 'CUSTOM' &&
        state.game_type === 'LIVE_QUIZ' &&
        config.customConfig.allowAnswerChange,
      ...(state.game_type === 'TUG_OF_WAR' ? { tugState: this.buildTugLiveState(state) } : {}),
      activeRound: round
        ? {
            questionIndex: round.question_index,
            questionId: round.question_id,
            roundStatus: round.round_status,
            startedAtMs: round.started_at_ms,
            deadlineAtMs: round.deadline_at_ms,
            remainingMsOnPause: round.remaining_ms_on_pause,
            roundVersion: round.round_version,
          }
        : null,
      serverNowMs: Date.now(),
    };
  }

  public async getArchiveOutboxStatus(): Promise<OutboxRow | null> {
    const rows = this.sql.exec<OutboxRow>('SELECT * FROM archive_outbox WHERE id = 1').toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  /**
   * Admin-only full participant management view (includes private Student ID, Roll Number,
   * Branch, Section, verification status, finish state, connection/revocation status, and recent rejected join attempts).
   */
  public async getAdminParticipants(): Promise<{
    readonly participants: AdminParticipantView[];
    readonly rejectedAttempts: RejectedJoinAttemptView[];
    readonly summary: {
      readonly total: number;
      readonly connected: number;
      readonly disconnected: number;
      readonly revoked: number;
      readonly teamA: number;
      readonly teamB: number;
    };
  }> {
    this.getMatchStateOrThrow();
    const connectedSet = this.reconcileAndGetConnectedPlayers();
    const participantRows = this.sql
      .exec<ParticipantRow>('SELECT * FROM participants ORDER BY joined_at_ms ASC')
      .toArray();
    const revokedRows = this.sql
      .exec<{ principal_id: string; active_cnt: number; total_cnt: number }>(
        `SELECT principal_id,
                SUM(CASE WHEN revoked_at_ms IS NULL THEN 1 ELSE 0 END) AS active_cnt,
                COUNT(*) AS total_cnt
         FROM sessions
         WHERE role = 'PLAYER'
         GROUP BY principal_id`,
      )
      .toArray();
    const revokedSet = new Set(
      revokedRows.filter((r) => r.total_cnt > 0 && r.active_cnt === 0).map((r) => r.principal_id),
    );

    const participants: AdminParticipantView[] = participantRows.map((p) => {
      const connected = connectedSet.has(p.participant_id);
      return {
        ...toPublicParticipant(p, connected, true),
        studentId: p.student_id,
        rollNumber: p.roll_number ?? null,
        branch: p.branch ?? null,
        section: p.section ?? null,
        identityVerified: Boolean(p.identity_verified),
        identitySource: (p.identity_source ?? null) as IdentitySource | null,
        ready: p.ready === 1,
        visibilityChangeCount: p.visibility_change_count,
        joinedAtMs: p.joined_at_ms,
        finishedAtMs: p.finished_at_ms ?? null,
        finishReason: (p.finish_reason ?? null) as FinishReason | null,
        currentStepIndex: p.current_step_index,
        disconnectedAtMs: p.disconnected_at_ms ?? null,
        revoked: Boolean(p.removed_at_ms) || revokedSet.has(p.participant_id),
        removed: Boolean(p.removed_at_ms),
      };
    });

    const rejectedAttempts: RejectedJoinAttemptView[] = this.sql
      .exec<JoinAttemptRow>('SELECT * FROM join_attempts ORDER BY attempt_id DESC LIMIT 50')
      .toArray()
      .map((a) => ({
        attemptId: a.attempt_id,
        studentId: a.student_id,
        displayName: a.display_name,
        teamId: a.team_id,
        reasonCode: a.reason_code,
        message: a.message,
        attemptedAtMs: a.attempted_at_ms,
      }));

    return {
      participants,
      rejectedAttempts,
      summary: {
        total: participants.length,
        connected: participants.filter((p) => p.connected && !p.removed).length,
        disconnected: participants.filter((p) => !p.connected && !p.revoked).length,
        revoked: participants.filter((p) => p.revoked).length,
        teamA: participants.filter((p) => p.teamId === 'A' && !p.removed).length,
        teamB: participants.filter((p) => p.teamId === 'B' && !p.removed).length,
      },
    };
  }

  /**
   * Safely purges all GameRoom SQLite data, alarms, and sockets when deleting a non-active match.
   */
  public async deleteMatchData(): Promise<{ readonly cleaned: true }> {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, 'Match deleted by administrator');
      } catch {
        // Ignore closing errors.
      }
    }
    try {
      await this.ctx.storage.deleteAlarm();
    } catch {
      // Ignore if no alarm exists.
    }
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM participant_question_delivery');
      this.sql.exec('DELETE FROM accepted_answers');
      this.sql.exec('DELETE FROM sessions');
      this.sql.exec('DELETE FROM participants');
      this.sql.exec('DELETE FROM match_roster');
      this.sql.exec('DELETE FROM join_attempts');
      this.sql.exec('DELETE FROM active_round');
      this.sql.exec('DELETE FROM idempotency_records');
      this.sql.exec('DELETE FROM match_events');
      this.sql.exec('DELETE FROM recovery_snapshots');
      this.sql.exec('DELETE FROM archive_outbox');
      this.sql.exec('DELETE FROM match_questions');
      this.sql.exec('DELETE FROM match_state');
    });
    return { cleaned: true };
  }

  /**
   * Admin-only aggregate roster verification summary (never exposed on public routes).
   */
  public async getAdminRosterStatus(): Promise<{
    readonly required: boolean;
    readonly totalAuthorized: number;
    readonly verifiedCount: number;
    readonly branches: ReadonlyArray<{ readonly branch: string; readonly count: number; readonly verified: number }>;
  }> {
    const state = this.getMatchStateOrThrow();
    const config = this.getMatchConfig(state);
    const rows = this.sql
      .exec<{
        branch: string | null;
        verified_participant_id: string | null;
      }>('SELECT branch, verified_participant_id FROM match_roster')
      .toArray();
    const branchMap = new Map<string, { count: number; verified: number }>();
    let verifiedCount = 0;
    for (const r of rows) {
      const b = r.branch?.trim() || 'Unspecified';
      const cur = branchMap.get(b) ?? { count: 0, verified: 0 };
      cur.count += 1;
      if (r.verified_participant_id) {
        cur.verified += 1;
        verifiedCount += 1;
      }
      branchMap.set(b, cur);
    }
    return {
      required: Boolean(config.requireRosterVerification),
      totalAuthorized: rows.length,
      verifiedCount,
      branches: [...branchMap.entries()].map(([branch, stats]) => ({
        branch,
        count: stats.count,
        verified: stats.verified,
      })),
    };
  }

  /**
   * Admin-only authoritative results snapshot from GameRoom SQLite, available during
   * and after match completion regardless of whether live host WebSockets are open.
   */
  public async getAdminMatchResults(): Promise<{
    readonly engine: EngineSnapshotView;
    readonly leaderboard: LeaderboardEntryView[];
    readonly outbox: OutboxRow | null;
    readonly questions: Array<{
      readonly questionIndex: number;
      readonly questionId: string;
      readonly questionType: QuestionType;
      readonly topic: string | null;
      readonly prompt: string;
      readonly timeLimitSec: number;
      readonly basePoints: number;
      readonly answeredCount: number;
      readonly correctCount: number;
      readonly wrongCount: number;
      readonly avgDurationMs: number;
    }>;
  }> {
    const engine = await this.getEngineSnapshot();
    const leaderboard = this.buildLeaderboard(true);
    const outbox = await this.getArchiveOutboxStatus();
    const aggRows = this.sql
      .exec<{
        question_id: string;
        answered_cnt: number;
        correct_cnt: number;
        wrong_cnt: number;
        avg_dur: number | null;
      }>(
        `SELECT question_id,
                COUNT(*) AS answered_cnt,
                SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct_cnt,
                SUM(CASE WHEN is_correct = 0 THEN 1 ELSE 0 END) AS wrong_cnt,
                AVG(answer_duration_ms) AS avg_dur
         FROM accepted_answers
         GROUP BY question_id`,
      )
      .toArray();
    const aggByQ = new Map(aggRows.map((r) => [r.question_id, r]));
    const questions = this.sql
      .exec<QuestionRow>('SELECT * FROM match_questions ORDER BY question_index ASC')
      .toArray()
      .map((q) => {
        const agg = aggByQ.get(q.question_id);
        return {
          questionIndex: q.question_index,
          questionId: q.question_id,
          questionType: q.question_type ?? 'MULTIPLE_CHOICE',
          topic: q.topic ?? null,
          prompt: q.prompt,
          timeLimitSec: q.time_limit_sec,
          basePoints: q.base_points,
          answeredCount: Number(agg?.answered_cnt ?? 0),
          correctCount: Number(agg?.correct_cnt ?? 0),
          wrongCount: Number(agg?.wrong_cnt ?? 0),
          avgDurationMs: Math.round(Number(agg?.avg_dur ?? 0)),
        };
      });
    return { engine, leaderboard, outbox, questions };
  }

  /**
   * Participant-authenticated personal score, rank, and question-by-question review.
   * For Independent Live Quiz: immediately reveals the participant's OWN individual result
   * upon finishing their attempt while strictly withholding global rank, Top-3 winners,
   * and global leaderboard until the admin publishes results (`PUBLISH_RESULTS`).
   */
  public async getParticipantResults(rawBody: unknown): Promise<{
    readonly matchId: string;
    readonly title: string;
    readonly gameType: 'LIVE_QUIZ' | 'TUG_OF_WAR';
    readonly mode: 'COMPETITION' | 'CUSTOM';
    readonly status: MatchStatus;
    readonly resultRevealPolicy: MatchStateRow['result_reveal_policy'];
    readonly resultsPublished: boolean;
    readonly globalPublished: boolean;
    readonly scoringProfile?: string;
    readonly maxPossibleScoreMilli?: number;
    readonly revealed: boolean;
    readonly answersRevealed: boolean;
    readonly myResult: (PublicParticipantView & {
      readonly studentId: string;
      readonly attemptedCount: number;
      readonly finishedAtMs: number | null;
      readonly finishReason: FinishReason | null;
      readonly rank: number | null;
      readonly totalParticipants: number;
    }) | null;
    readonly winners: LeaderboardEntryView[];
    readonly topThree: LeaderboardEntryView[];
    readonly leaderboard: LeaderboardEntryView[];
    readonly tugState?: TugLiveStateView;
    readonly review: Array<{
      readonly questionIndex: number;
      readonly questionId: string;
      readonly questionType: QuestionType;
      readonly basePoints?: number;
      readonly prompt: string;
      readonly options: Array<{ optionId: string; label: string }>;
      readonly selectedOptionId: string | null;
      readonly answerDurationMs: number | null;
      readonly isCorrect?: boolean;
      readonly scoreDeltaMilli?: number;
      readonly correctOptionId?: string;
      readonly acceptedAnswers?: string[];
      readonly explanation?: string;
    }>;
  }> {
    const parsed = ParticipantMyResultsRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new GameRoomError('INVALID_SESSION', 'sessionToken or reconnectToken is required', 401);
    }

    const state = this.getMatchStateOrThrow();
    const config = this.getMatchConfig(state);
    const nowMs = Date.now();
    const authRes = await this.authenticateSessionToken({
      sessionToken: parsed.data.sessionToken,
      reconnectToken: parsed.data.reconnectToken,
      nowMs,
    });
    if (!authRes.session) {
      throw new GameRoomError(
        authRes.expired ? 'SESSION_EXPIRED' : 'INVALID_SESSION',
        authRes.expired ? 'Session or reconnect token has expired' : 'Unknown or revoked session token',
        401,
      );
    }
    if (authRes.session.role !== 'PLAYER') {
      throw new GameRoomError('FORBIDDEN', 'Participant results are scoped to PLAYER sessions', 403);
    }

    const participantId = authRes.session.principal_id;
    const pRows = this.sql
      .exec<ParticipantRow>('SELECT * FROM participants WHERE participant_id = ?', participantId)
      .toArray();
    if (pRows.length === 0) {
      throw new GameRoomError('NOT_FOUND', 'Participant record not found', 404);
    }
    const pRow = pRows[0];
    if (parsed.data.studentId !== undefined) {
      const providedId = parsed.data.studentId.trim().toUpperCase();
      if (!constantTimeEqual(providedId, pRow.student_id.toUpperCase())) {
        throw new GameRoomError(
          'STUDENT_IDENTITY_MISMATCH',
          'Provided Student ID does not match the authenticated participant session',
          403,
        );
      }
    }

    const isIndepLive = this.isIndependentLiveQuiz(state, config);
    const participantAttemptDone = pRow.finished_at_ms !== null || state.status === 'COMPLETED';
    const globalPublished = this.canRevealScoresToPlayer(state);
    const allowSelfBreakdownOnFinish = isIndepLive || state.game_type === 'TUG_OF_WAR';
    const individualRevealed =
      globalPublished || (allowSelfBreakdownOnFinish && participantAttemptDone);
    const answersRevealed =
      state.result_reveal_policy === 'SCORE_ONLY'
        ? false
        : this.canRevealAnswersToPlayer(state) || (allowSelfBreakdownOnFinish && participantAttemptDone);

    const fullLeaderboard = this.buildLeaderboard(true);
    const myRankEntry = fullLeaderboard.find((e) => e.participantId === participantId) ?? null;
    const questionCount = this.getQuestionCount();
    const attemptedCount = pRow.correct_count + pRow.wrong_count;
    const effectiveUnanswered = participantAttemptDone
      ? Math.max(0, questionCount - attemptedCount)
      : pRow.unanswered_count;

    const myResult = {
      ...toPublicParticipant(
        { ...pRow, unanswered_count: effectiveUnanswered },
        myRankEntry?.connected ?? false,
        individualRevealed,
      ),
      studentId: pRow.student_id,
      attemptedCount,
      finishedAtMs: pRow.finished_at_ms ?? null,
      finishReason: (pRow.finish_reason ?? null) as FinishReason | null,
      // Global rank stays strictly null until global results are published
      rank: globalPublished ? (myRankEntry?.rank ?? null) : null,
      totalParticipants: fullLeaderboard.length,
    };

    const playerLeaderboardCap = state.game_type === 'LIVE_QUIZ' ? 10 : MAX_PLAYER_LEADERBOARD_ENTRIES;
    const winners = !globalPublished
      ? []
      : state.result_reveal_policy === 'WINNERS_ONLY'
        ? fullLeaderboard.filter((e) => e.rank <= 3)
        : fullLeaderboard.slice(0, playerLeaderboardCap);

    const topThree = !globalPublished
      ? []
      : fullLeaderboard.filter((e) => e.rank <= 3).slice(0, 3);

    const leaderboard = !globalPublished
      ? []
      : state.result_reveal_policy === 'WINNERS_ONLY'
        ? fullLeaderboard.filter((e) => e.rank <= 3)
        : fullLeaderboard.slice(0, playerLeaderboardCap);

    const tugState =
      state.game_type === 'TUG_OF_WAR' && globalPublished ? this.buildTugLiveState(state) : undefined;

    const questions = this.sql
      .exec<QuestionRow>('SELECT * FROM match_questions ORDER BY question_index ASC')
      .toArray();
    const answers = this.sql
      .exec<AcceptedAnswerRow>(
        'SELECT * FROM accepted_answers WHERE participant_id = ?',
        participantId,
      )
      .toArray();
    const answerByQId = new Map(answers.map((a) => [a.question_id, a]));

    // Preserve exact presentation sequence from participant's persisted question_order_json
    const persistedOrder = pRow.question_order_json
      ? (JSON.parse(pRow.question_order_json) as string[])
      : null;

    const questionByIdMap = new Map(questions.map((q) => [q.question_id, q]));
    const reviewQuestions = persistedOrder && persistedOrder.length > 0
      ? persistedOrder
          .map((qId) => questionByIdMap.get(qId))
          .filter((q): q is QuestionRow => q !== undefined)
      : questions;

    const scoringProfile = config.customConfig.scoringProfile;
    const maxPossibleScoreMilli = reviewQuestions.reduce((sum, q) => {
      if (state.game_type === 'LIVE_QUIZ' && scoringProfile === 'OFFICIAL_PDF') {
        return sum + (q.base_points + q.time_limit_sec) * 1000;
      }
      return sum + q.base_points * 1000;
    }, 0);

    const review = individualRevealed
      ? reviewQuestions.map((q) => {
          const ans = answerByQId.get(q.question_id);
          const qType: QuestionType = q.question_type ?? 'MULTIPLE_CHOICE';
          const acceptedList =
            qType === 'EXACT_MATCH'
              ? q.accepted_answers_json
                ? (JSON.parse(q.accepted_answers_json) as string[])
                : [q.correct_option_id]
              : undefined;
          return {
            questionIndex: q.question_index,
            questionId: q.question_id,
            questionType: qType,
            basePoints: q.base_points,
            prompt: q.prompt,
            options: JSON.parse(q.options_json) as Array<{ optionId: string; label: string }>,
            selectedOptionId: ans ? ans.selected_option_id : null,
            answerDurationMs: ans ? ans.answer_duration_ms : null,
            ...(answersRevealed
              ? {
                  isCorrect: ans ? ans.is_correct === 1 : false,
                  scoreDeltaMilli: ans ? ans.score_delta_milli : 0,
                  correctOptionId: q.correct_option_id,
                  ...(acceptedList ? { acceptedAnswers: acceptedList } : {}),
                  explanation: q.explanation,
                }
              : {}),
          };
        })
      : [];

    return {
      matchId: state.match_id,
      title: state.title,
      gameType: state.game_type,
      mode: state.mode,
      status: state.status,
      resultRevealPolicy: state.result_reveal_policy,
      resultsPublished: state.results_published === 1,
      globalPublished,
      scoringProfile,
      maxPossibleScoreMilli,
      revealed: individualRevealed,
      answersRevealed,
      myResult,
      winners,
      topThree,
      leaderboard,
      ...(tugState ? { tugState } : {}),
      review,
    };
  }

  /**
   * Attempts asynchronous flush of the durable archive outbox and post-archive AP9
   * publish-results synchronization with bounded retry limits.
   * Never throws or alters live match state on DynamoDB outage.
   */
  public async flushArchiveOutbox(): Promise<{
    readonly status: 'NONE' | 'COMPLETED' | 'RETRY_PENDING' | 'PERMANENT_FAILURE';
    readonly attempts: number;
    readonly errorCode?: string;
    readonly publishSyncStatus?: OutboxRow['publish_sync_status'];
  }> {
    const outbox = await this.getArchiveOutboxStatus();
    if (!outbox) {
      return { status: 'NONE', attempts: 0 };
    }
    const state = this.getMatchStateOrThrow();
    const config = this.getMatchConfig(state);
    const nowMs = Date.now();

    if (outbox.status === 'PENDING' || outbox.status === 'RETRY_PENDING') {
      const nextAttempt = outbox.attempts + 1;
      const payload = JSON.parse(outbox.archive_payload_json) as ArchiveMatchInput;

      try {
        const dynamoCtx = createWorkerDynamoContext(this.env);
        const archiveService = new ArchiveService({
          client: dynamoCtx.docClient,
          tables: dynamoCtx.config.tables,
        });
        const res = await archiveService.archiveMatch(payload);

        this.sql.exec(
          `UPDATE archive_outbox
           SET status = 'COMPLETED', attempts = ?, archive_digest = ?, last_error_code = NULL,
               last_error_message = NULL, next_retry_at_ms = NULL, updated_at_ms = ?, completed_at_ms = ?
           WHERE id = 1`,
          nextAttempt,
          res.archiveDigest,
          nowMs,
          nowMs,
        );

        // If results were published while initial archival was in flight, ensure AP9 matches current state.
        if (state.results_published === 1 && payload.summary.publishedVersion < state.published_version) {
          await archiveService.publishResults({
            matchId: state.match_id,
            publishedVersion: state.published_version,
            publishedAt: new Date(state.results_published_at_ms ?? nowMs).toISOString(),
            resultRevealPolicy: state.result_reveal_policy,
          });
          this.sql.exec(
            `UPDATE archive_outbox
             SET publish_sync_status = 'SYNCED', updated_at_ms = ?
             WHERE id = 1`,
            nowMs,
          );
        }

        await this.rescheduleNextAlarm(nowMs);
        return { status: 'COMPLETED', attempts: nextAttempt, publishSyncStatus: 'SYNCED' };
      } catch (err) {
        const classified = classifyAwsError(err);
        const isConfigMissing = (err as { code?: string })?.code === 'INVALID_WORKER_AWS_CONFIG';
        const retryable =
          (classified.retryable || isConfigMissing) && nextAttempt < config.maxArchiveAttempts;
        const errCode = isConfigMissing
          ? 'AWS_CREDENTIALS_NOT_CONFIGURED'
          : !retryable && nextAttempt >= config.maxArchiveAttempts
            ? 'ARCHIVE_MAX_RETRIES_EXCEEDED'
            : classified.code;
        const errMsg = redactSecretPatterns(
          (err as Error)?.message ?? 'Archive flush error',
        ).slice(0, 400);
        const nextStatus = retryable ? 'RETRY_PENDING' : 'PERMANENT_FAILURE';
        const backoffMs = Math.min(300_000, 5_000 * 2 ** Math.min(6, nextAttempt - 1));

        this.sql.exec(
          `UPDATE archive_outbox
           SET status = ?, attempts = ?, last_error_code = ?, last_error_message = ?,
               next_retry_at_ms = ?, updated_at_ms = ?
           WHERE id = 1`,
          nextStatus,
          nextAttempt,
          errCode,
          errMsg,
          retryable ? nowMs + backoffMs : null,
          nowMs,
        );
        await this.rescheduleNextAlarm(nowMs);
        return { status: nextStatus, attempts: nextAttempt, errorCode: errCode };
      }
    }

    // Handle post-archive AP9 PUBLISH_RESULTS sync when archive already completed earlier
    if (outbox.status === 'COMPLETED' && outbox.publish_sync_status === 'PENDING') {
      const nextPubAttempt = outbox.publish_sync_attempts + 1;
      try {
        const dynamoCtx = createWorkerDynamoContext(this.env);
        const archiveService = new ArchiveService({
          client: dynamoCtx.docClient,
          tables: dynamoCtx.config.tables,
        });
        await archiveService.publishResults({
          matchId: state.match_id,
          publishedVersion: state.published_version,
          publishedAt: new Date(state.results_published_at_ms ?? nowMs).toISOString(),
          resultRevealPolicy: state.result_reveal_policy,
        });
        this.sql.exec(
          `UPDATE archive_outbox
           SET publish_sync_status = 'SYNCED', publish_sync_attempts = ?,
               publish_next_retry_at_ms = NULL, updated_at_ms = ?
           WHERE id = 1`,
          nextPubAttempt,
          nowMs,
        );
        await this.rescheduleNextAlarm(nowMs);
        return {
          status: 'COMPLETED',
          attempts: outbox.attempts,
          publishSyncStatus: 'SYNCED',
        };
      } catch (err) {
        const classified = classifyAwsError(err);
        const isConfigMissing = (err as { code?: string })?.code === 'INVALID_WORKER_AWS_CONFIG';
        const retryable =
          (classified.retryable || isConfigMissing) && nextPubAttempt < config.maxArchiveAttempts;
        const nextPubStatus = retryable ? 'PENDING' : 'PERMANENT_FAILURE';
        const errCode = isConfigMissing ? 'AWS_CREDENTIALS_NOT_CONFIGURED' : classified.code;
        const errMsg = redactSecretPatterns(
          (err as Error)?.message ?? 'Publish sync error',
        ).slice(0, 400);
        const backoffMs = Math.min(300_000, 5_000 * 2 ** Math.min(6, nextPubAttempt - 1));

        this.sql.exec(
          `UPDATE archive_outbox
           SET publish_sync_status = ?, publish_sync_attempts = ?, publish_next_retry_at_ms = ?,
               last_error_code = ?, last_error_message = ?, updated_at_ms = ?
           WHERE id = 1`,
          nextPubStatus,
          nextPubAttempt,
          retryable ? nowMs + backoffMs : null,
          errCode,
          errMsg,
          nowMs,
        );
        await this.rescheduleNextAlarm(nowMs);
        return {
          status: 'COMPLETED',
          attempts: outbox.attempts,
          errorCode: errCode,
          publishSyncStatus: nextPubStatus,
        };
      }
    }

    return {
      status: outbox.status,
      attempts: outbox.attempts,
      publishSyncStatus: outbox.publish_sync_status,
    };
  }

  /**
   * Handles WebSocket upgrades using Cloudflare's WebSocket Hibernation API.
   * Rejects query-parameter bearer tokens; clients authenticate via `auth.hello`.
   */
  public override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    if (url.searchParams.has('sessionToken') || url.searchParams.has('reconnectToken')) {
      return Response.json(
        {
          error: {
            code: 'QUERY_TOKEN_FORBIDDEN',
            message: 'Session and reconnect tokens must not be passed in URL query parameters; authenticate via auth.hello',
          },
        },
        { status: 400 },
      );
    }

    const stateRows = this.sql
      .exec<MatchStateRow>('SELECT * FROM match_state WHERE id = 1')
      .toArray();
    if (stateRows.length === 0) {
      return Response.json({ error: { code: 'NOT_FOUND', message: 'Match not found' } }, { status: 404 });
    }
    const state = stateRows[0];
    const config = this.getMatchConfig(state);
    const nowMs = Date.now();
    const connectionId = generateSafeId('ws', 6);
    const authDeadlineMs = nowMs + config.unauthHandshakeTimeoutMs;

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const pendingAttachment: WebSocketSessionAttachment = {
      connectionId,
      sessionId: 'pending',
      role: 'PLAYER',
      principalId: 'pending',
      matchId: state.match_id,
      authenticated: false,
      connectedAtMs: nowMs,
      authDeadlineMs,
    };
    this.ctx.acceptWebSocket(server, [`conn:${connectionId}`]);
    server.serializeAttachment(pendingAttachment);
    await this.rescheduleNextAlarm(nowMs);

    return new Response(null, { status: 101, webSocket: client });
  }

  private async authenticateSessionToken(params: {
    readonly sessionToken?: string;
    readonly reconnectToken?: string;
    readonly nowMs: number;
  }): Promise<{ readonly session: SessionRow | null; readonly expired: boolean }> {
    if (params.sessionToken) {
      const hash = await sha256Hex(params.sessionToken);
      const rows = this.sql
        .exec<SessionRow>(
          'SELECT * FROM sessions WHERE session_token_hash = ? AND revoked_at_ms IS NULL',
          hash,
        )
        .toArray();
      if (rows.length === 0) {
        return { session: null, expired: false };
      }
      const s = rows[0];
      if (
        s.session_token_expires_at_ms !== null &&
        s.session_token_expires_at_ms <= params.nowMs
      ) {
        return { session: null, expired: true };
      }
      return { session: s, expired: false };
    }
    if (params.reconnectToken) {
      const hash = await sha256Hex(params.reconnectToken);
      const rows = this.sql
        .exec<SessionRow>(
          'SELECT * FROM sessions WHERE reconnect_token_hash = ? AND revoked_at_ms IS NULL',
          hash,
        )
        .toArray();
      if (rows.length === 0) {
        return { session: null, expired: false };
      }
      const s = rows[0];
      if (s.reconnect_token_expires_at_ms === null || s.reconnect_token_expires_at_ms <= params.nowMs) {
        return { session: null, expired: true };
      }
      return { session: s, expired: false };
    }
    return { session: null, expired: false };
  }

  /**
   * Hibernation wake-up handler for inbound WebSocket messages.
   * Reconstructs state purely from SQLite and `ws.deserializeAttachment()`.
   */
  public override async webSocketMessage(
    ws: WebSocket,
    rawMessage: string | ArrayBuffer,
  ): Promise<void> {
    const nowMs = Date.now();
    const state = this.getMatchStateOrThrow();
    const attachment = ws.deserializeAttachment() as WebSocketSessionAttachment | null;

    if (
      attachment &&
      !attachment.authenticated &&
      attachment.authDeadlineMs !== undefined &&
      nowMs > attachment.authDeadlineMs
    ) {
      this.sendWs(ws, {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'error',
        code: 'AUTH_TIMEOUT',
        message: 'Unauthenticated WebSocket handshake timed out',
        retryable: false,
      });
      try {
        ws.close(4008, 'Authentication timeout');
      } catch {
        // Ignore already closing socket.
      }
      return;
    }

    const rateKey = attachment?.authenticated
      ? attachment.sessionId
      : `unauth:${attachment?.connectionId ?? 'unknown'}`;

    if (!this.wsRateLimiter.allow(rateKey, nowMs)) {
      this.sendWs(ws, {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'error',
        code: 'RATE_LIMITED',
        message: 'Too many WebSocket messages; slow down',
        retryable: true,
      });
      return;
    }

    const parsed = parseClientWsMessage(rawMessage);
    if (!parsed.ok) {
      this.sendWs(ws, {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'error',
        code: parsed.code,
        message: parsed.message,
        retryable: false,
      });
      if (parsed.code === 'MESSAGE_TOO_LARGE') {
        try {
          ws.close(1009, 'Message too large');
        } catch {
          // Ignore closing error.
        }
      }
      return;
    }

    const msg: ClientWsMessage = parsed.message;
    if (msg.matchId !== state.match_id) {
      this.sendWs(ws, {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'error',
        code: 'MATCH_ISOLATION_VIOLATION',
        message: 'Message matchId does not match this GameRoom',
        retryable: false,
        correlationMessageId: msg.messageId,
      });
      return;
    }

    if (msg.type === 'ping') {
      this.sendWs(ws, {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'pong',
        serverNowMs: nowMs,
        ...(msg.clientSentAtMs !== undefined ? { clientSentAtMs: msg.clientSentAtMs } : {}),
      });
      return;
    }

    if (msg.type === 'auth.hello') {
      const authRes = await this.authenticateSessionToken({
        sessionToken: msg.sessionToken,
        reconnectToken: msg.reconnectToken,
        nowMs,
      });
      if (!authRes.session) {
        this.sendWs(ws, {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'error',
          code: authRes.expired ? 'SESSION_EXPIRED' : 'INVALID_SESSION',
          message: authRes.expired
            ? 'Session or reconnect token has expired'
            : 'Session or reconnect token is invalid or revoked',
          retryable: false,
          correlationMessageId: msg.messageId,
        });
        try {
          ws.close(4001, 'Invalid session');
        } catch {
          // Ignore closing error.
        }
        return;
      }

      const session = authRes.session;
      const config = this.getMatchConfig(state);
      const sessionExpiresAt = nowMs + config.sessionTokenTtlMs;
      const reconnectExpiresAt = nowMs + config.reconnectTokenTtlMs;

      let returnedReconnectToken: string;
      if (msg.reconnectToken) {
        returnedReconnectToken = msg.reconnectToken;
        this.sql.exec(
          `UPDATE sessions
           SET connected = 1, last_seen_at_ms = ?,
               session_token_expires_at_ms = ?,
               reconnect_token_expires_at_ms = ?
           WHERE session_id = ?`,
          nowMs,
          sessionExpiresAt,
          reconnectExpiresAt,
          session.session_id,
        );
      } else {
        // Rotate reconnect token and always persist its hash so returned token matches SQLite.
        const freshReconnectToken = generateSecureToken(32);
        const freshReconnectHash = await sha256Hex(freshReconnectToken);
        returnedReconnectToken = freshReconnectToken;
        this.sql.exec(
          `UPDATE sessions
           SET connected = 1, last_seen_at_ms = ?,
               session_token_expires_at_ms = ?,
               reconnect_token_hash = ?,
               reconnect_token_expires_at_ms = ?
           WHERE session_id = ?`,
          nowMs,
          sessionExpiresAt,
          freshReconnectHash,
          reconnectExpiresAt,
          session.session_id,
        );
      }

      const newAttachment: WebSocketSessionAttachment = {
        connectionId: attachment?.connectionId ?? generateSafeId('ws', 6),
        sessionId: session.session_id,
        role: session.role,
        principalId: session.principal_id,
        matchId: state.match_id,
        authenticated: true,
        connectedAtMs: nowMs,
      };
      if (session.role === 'PLAYER') {
        this.sql.exec(
          'UPDATE participants SET disconnected_at_ms = NULL WHERE participant_id = ?',
          session.principal_id,
        );
      }
      ws.serializeAttachment(newAttachment);
      await this.rescheduleNextAlarm(nowMs);

      this.sendWs(ws, {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'auth.validated',
        eventSeq: state.event_seq,
        sessionId: session.session_id,
        role: session.role,
        principalId: session.principal_id,
        reconnectToken: returnedReconnectToken,
        reconnectTokenExpiresAtMs: reconnectExpiresAt,
        serverNowMs: nowMs,
      });
      this.sendWs(ws, this.buildReconnectSnapshot(session.role, session.principal_id, nowMs));

      if (session.role === 'PLAYER') {
        const playerRows = this.sql
          .exec<ParticipantRow>('SELECT * FROM participants WHERE participant_id = ?', session.principal_id)
          .toArray();
        if (playerRows.length > 0) {
          this.broadcastMessage(
            {
              protocolVersion: WS_PROTOCOL_VERSION,
              messageId: generateSafeId('msg', 6),
              matchId: state.match_id,
              type: 'player.joined',
              eventSeq: state.event_seq,
              participant: toPublicParticipant(playerRows[0], true, true),
            },
            'HOST',
          );
        }
      }
      return;
    }

    if (!attachment?.authenticated) {
      this.sendWs(ws, {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'error',
        code: 'UNAUTHORIZED',
        message: 'WebSocket connection must authenticate with auth.hello first',
        retryable: false,
        correlationMessageId: msg.messageId,
      });
      return;
    }

    // Re-verify session existence, revocation, and expiry against SQLite on every wake-up/message.
    const activeSessionRows = this.sql
      .exec<SessionRow>('SELECT * FROM sessions WHERE session_id = ?', attachment.sessionId)
      .toArray();
    if (activeSessionRows.length === 0 || activeSessionRows[0].revoked_at_ms !== null) {
      this.sendWs(ws, {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'error',
        code: 'INVALID_SESSION',
        message: 'Session revoked or missing',
        retryable: false,
        correlationMessageId: msg.messageId,
      });
      try {
        ws.close(4001, 'Session revoked');
      } catch {
        // Ignore closing error.
      }
      return;
    }
    const sessionRow = activeSessionRows[0];
    if (
      sessionRow.session_token_expires_at_ms !== null &&
      sessionRow.session_token_expires_at_ms <= nowMs
    ) {
      this.sendWs(ws, {
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: generateSafeId('msg', 6),
        matchId: state.match_id,
        type: 'error',
        code: 'SESSION_EXPIRED',
        message: 'Session expired; reconnect required',
        retryable: false,
        correlationMessageId: msg.messageId,
      });
      try {
        ws.close(4001, 'Session expired');
      } catch {
        // Ignore closing error.
      }
      return;
    }

    this.sql.exec(
      'UPDATE sessions SET connected = 1, last_seen_at_ms = ? WHERE session_id = ?',
      nowMs,
      attachment.sessionId,
    );

    if (msg.type === 'player.ready') {
      if (attachment.role !== 'PLAYER') {
        return;
      }
      this.sql.exec(
        'UPDATE participants SET ready = ? WHERE participant_id = ?',
        msg.ready ? 1 : 0,
        attachment.principalId,
      );
      this.broadcastLobbySnapshots(state, state.event_seq);
      return;
    }

    if (msg.type === 'player.visibility') {
      if (attachment.role !== 'PLAYER') {
        return;
      }
      // Best-effort integrity signal ONLY: never auto-submit answers on visibility change.
      if (msg.state === 'HIDDEN') {
        this.sql.exec(
          'UPDATE participants SET visibility_change_count = visibility_change_count + 1 WHERE participant_id = ?',
          attachment.principalId,
        );
      }
      return;
    }

    if (msg.type === 'player.navigate') {
      if (attachment.role !== 'PLAYER') {
        this.sendWs(ws, {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'error',
          code: 'FORBIDDEN',
          message: 'Only PLAYER sessions may navigate questions',
          retryable: false,
          correlationMessageId: msg.messageId,
        });
        return;
      }
      const nav = await this.navigateParticipantQuestion({
        participantId: attachment.principalId,
        questionIndex: msg.questionIndex,
      });
      if (nav.ok) {
        this.sendWs(ws, {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'question.delivered',
          eventSeq: nav.eventSeq,
          question: nav.question,
          startedAtMs: nav.startedAtMs,
          deadlineAtMs: nav.deadlineAtMs,
          serverNowMs: nav.serverNowMs,
        });
      } else {
        this.sendWs(ws, {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'error',
          code: nav.code,
          message: nav.message,
          retryable: false,
          correlationMessageId: msg.messageId,
        });
      }
      return;
    }

    if (msg.type === 'player.finish') {
      if (attachment.role !== 'PLAYER') {
        this.sendWs(ws, {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'error',
          code: 'FORBIDDEN',
          message: 'Only PLAYER sessions may finish an attempt',
          retryable: false,
          correlationMessageId: msg.messageId,
        });
        return;
      }
      try {
        const finished = await this.finishParticipantAttempt({
          participantId: attachment.principalId,
        });
        if (finished.alreadyFinished) {
          this.sendWs(ws, {
            protocolVersion: WS_PROTOCOL_VERSION,
            messageId: generateSafeId('msg', 6),
            matchId: state.match_id,
            type: 'player.finished',
            eventSeq: finished.eventSeq,
            participantId: finished.participantId,
            finishedAtMs: finished.finishedAtMs,
            finishReason: finished.finishReason,
            attemptedCount: finished.attemptedCount,
            correctCount: finished.correctCount,
            wrongCount: finished.wrongCount,
            unansweredCount: finished.unansweredCount,
            scoreMilli: finished.scoreMilli,
            totalAnswerTimeMs: finished.totalAnswerTimeMs,
            matchStatus: finished.matchStatus,
            serverNowMs: finished.serverNowMs,
          });
        }
      } catch (err) {
        const roomErr = err as GameRoomError;
        this.sendWs(ws, {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'error',
          code: roomErr.code ?? 'INTERNAL_ERROR',
          message: roomErr.message ?? 'Could not finish attempt',
          retryable: false,
          correlationMessageId: msg.messageId,
        });
      }
      return;
    }

    if (msg.type === 'player.answer') {
      if (attachment.role !== 'PLAYER') {
        this.sendWs(ws, {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'error',
          code: 'FORBIDDEN',
          message: 'Only PLAYER sessions may submit answers',
          retryable: false,
          correlationMessageId: msg.messageId,
        });
        return;
      }

      const res = await this.submitAnswer({
        participantId: attachment.principalId,
        questionId: msg.questionId,
        selectedOptionId: msg.selectedOptionId,
        idempotencyKey: msg.idempotencyKey,
      });

      if (res.accepted) {
        this.sendWs(ws, {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'answer.accepted',
          eventSeq: res.eventSeq,
          participantId: attachment.principalId,
          questionId: msg.questionId,
          selectedOptionId: msg.selectedOptionId,
          idempotencyKey: msg.idempotencyKey,
          acceptedAtMs: res.acceptedAtMs,
          answerDurationMs: res.answerDurationMs,
          duplicate: res.duplicate,
          ...(res.isCorrect !== undefined ? { isCorrect: res.isCorrect } : {}),
          ...(res.scoreDeltaMilli !== undefined ? { scoreDeltaMilli: res.scoreDeltaMilli } : {}),
          ...(res.nextQuestion !== undefined ? { nextQuestion: res.nextQuestion } : {}),
          ...(res.nextQuestionStartedAtMs !== undefined
            ? { nextQuestionStartedAtMs: res.nextQuestionStartedAtMs }
            : {}),
          ...(res.nextQuestionDeadlineAtMs !== undefined
            ? { nextQuestionDeadlineAtMs: res.nextQuestionDeadlineAtMs }
            : {}),
          ...(res.participantCompleted !== undefined
            ? { participantCompleted: res.participantCompleted }
            : {}),
          ...(res.finishReason !== undefined ? { finishReason: res.finishReason } : {}),
        });
        if (res.participantCompleted && !res.duplicate && state.game_type === 'LIVE_QUIZ') {
          const pRow = this.sql
            .exec<ParticipantRow>(
              'SELECT * FROM participants WHERE participant_id = ?',
              attachment.principalId,
            )
            .toArray()[0];
          if (pRow) {
            const totalQ = this.getQuestionCount();
            const attempted = pRow.correct_count + pRow.wrong_count;
            this.sendWs(ws, {
              protocolVersion: WS_PROTOCOL_VERSION,
              messageId: generateSafeId('msg', 6),
              matchId: state.match_id,
              type: 'player.finished',
              eventSeq: res.eventSeq,
              participantId: pRow.participant_id,
              finishedAtMs: pRow.finished_at_ms ?? nowMs,
              finishReason: (pRow.finish_reason ?? 'COMPLETED_ALL') as FinishReason,
              attemptedCount: attempted,
              correctCount: pRow.correct_count,
              wrongCount: pRow.wrong_count,
              unansweredCount: Math.max(0, totalQ - attempted),
              scoreMilli: pRow.score_milli,
              totalAnswerTimeMs: pRow.total_answer_time_ms,
              matchStatus: state.status,
              serverNowMs: nowMs,
            });
          }
        }
      } else {
        this.sendWs(ws, {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'answer.rejected',
          eventSeq: res.eventSeq,
          questionId: msg.questionId,
          idempotencyKey: msg.idempotencyKey,
          reasonCode: res.reasonCode,
          message: res.message,
        });
      }
      return;
    }

    if (msg.type === 'host.command') {
      if (attachment.role !== 'HOST') {
        this.sendWs(ws, {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'error',
          code: 'FORBIDDEN',
          message: 'Host command requires authenticated HOST session',
          retryable: false,
          correlationMessageId: msg.messageId,
        });
        return;
      }

      try {
        await this.executeHostCommand({
          adminId: attachment.principalId,
          command: {
            commandId: msg.commandId,
            command: msg.command,
            expectedEventSeq: msg.expectedEventSeq,
            questionIndex: msg.questionIndex,
            timeLimitSecOverride: msg.timeLimitSecOverride,
            recoveryAction: msg.recoveryAction,
            reason: msg.reason,
            resultRevealPolicy: msg.resultRevealPolicy,
          },
        });
      } catch (err) {
        const roomErr = err as GameRoomError;
        this.sendWs(ws, {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'error',
          code: roomErr.code ?? 'INTERNAL_ERROR',
          message: roomErr.message ?? 'Host command failed',
          retryable: false,
          correlationMessageId: msg.messageId,
        });
      }
    }
  }

  public override async webSocketClose(
    ws: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    this.handleSocketDisconnect(ws);
  }

  public override async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    this.handleSocketDisconnect(ws);
  }

  private handleSocketDisconnect(ws: WebSocket): void {
    const att = ws.deserializeAttachment() as WebSocketSessionAttachment | null;
    if (!att) {
      return;
    }
    this.wsRateLimiter.clear(
      att.authenticated ? att.sessionId : `unauth:${att.connectionId}`,
    );

    if (!att.authenticated) {
      return;
    }

    const otherSameSession = this.ctx
      .getWebSockets()
      .some((other) => {
        if (other === ws) return false;
        const otherAtt = other.deserializeAttachment() as WebSocketSessionAttachment | null;
        return otherAtt?.authenticated && otherAtt.sessionId === att.sessionId;
      });
    if (otherSameSession) {
      return;
    }

    const nowMs = Date.now();
    this.sql.exec(
      'UPDATE sessions SET connected = 0, last_seen_at_ms = ? WHERE session_id = ?',
      nowMs,
      att.sessionId,
    );

    if (att.role === 'PLAYER') {
      this.sql.exec(
        'UPDATE participants SET disconnected_at_ms = ? WHERE participant_id = ?',
        nowMs,
        att.principalId,
      );
      const stateRows = this.sql
        .exec<MatchStateRow>('SELECT * FROM match_state WHERE id = 1')
        .toArray();
      if (stateRows.length > 0) {
        const disconnectMsg: ServerWsMessage = {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: stateRows[0].match_id,
          type: 'player.disconnected',
          eventSeq: stateRows[0].event_seq,
          participantId: att.principalId,
          disconnectedAtMs: nowMs,
        };
        this.broadcastMessage(disconnectMsg, 'HOST');
        if (stateRows[0].game_type === 'TUG_OF_WAR') {
          this.broadcastMessage(disconnectMsg, 'PLAYER');
        }
      }
    }
  }

  /**
   * Durable Object Alarm handler: enforces server round deadlines, closes timed-out
   * unauthenticated WebSockets, reconciles stale sessions/coordinator status, and
   * processes async archive outbox retries.
   */
  public override async alarm(): Promise<void> {
    const nowMs = Date.now();
    const stateRows = this.sql
      .exec<MatchStateRow>('SELECT * FROM match_state WHERE id = 1')
      .toArray();
    if (stateRows.length === 0) {
      return;
    }

    const state = stateRows[0];
    const config = this.getMatchConfig(state);
    const round = this.getActiveRound();
    let syncNeeded: { status: MatchStatus; endedAtMs?: number | null } | null = null;
    const broadcasts: ServerWsMessage[] = [];
    const directMessages: Array<{
      readonly role: SessionRole;
      readonly principalId: string;
      readonly message: ServerWsMessage;
    }> = [];
    let shouldForcePostQuestionLeaderboard = false;
    let shouldFlushHostLeaderboardOnly = false;

    // 1. Close unauthenticated sockets past handshake timeout
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as WebSocketSessionAttachment | null;
      if (att && !att.authenticated && att.authDeadlineMs !== undefined && nowMs >= att.authDeadlineMs) {
        this.sendWs(ws, {
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'error',
          code: 'AUTH_TIMEOUT',
          message: 'Unauthenticated WebSocket handshake timed out',
          retryable: false,
        });
        try {
          ws.close(4008, 'Authentication timeout');
        } catch {
          // Ignore closing error.
        }
      }
    }

    // 2. Reconcile stale connected SQLite flags
    this.reconcileAndGetConnectedPlayers();

    // 3. Enforce Custom Mode whole-quiz timer deadline if set
    if (
      state.mode === 'CUSTOM' &&
      state.status === 'IN_PROGRESS' &&
      state.match_deadline_at_ms !== null &&
      nowMs >= state.match_deadline_at_ms
    ) {
      this.ctx.storage.transactionSync(() => {
        this.completeMatchInTx(nowMs, 'TIMER_EXPIRED');
        const refreshed = this.getMatchStateOrThrow();
        const seq = this.appendEventInTx(
          'match.completed',
          { reason: 'WHOLE_QUIZ_TIMER_EXPIRED' },
          nowMs,
        );
        this.saveRecoverySnapshotInTx(seq, 'COMPLETED', nowMs);
        syncNeeded = { status: 'COMPLETED', endedAtMs: refreshed.completed_at_ms ?? nowMs };
        shouldForcePostQuestionLeaderboard = true;
        broadcasts.push({
          protocolVersion: WS_PROTOCOL_VERSION,
          messageId: generateSafeId('msg', 6),
          matchId: state.match_id,
          type: 'match.state',
          eventSeq: seq,
          status: 'COMPLETED',
          currentQuestionIndex: refreshed.current_question_index,
          interruptedReason: null,
          resultsPublished: refreshed.results_published === 1,
          serverNowMs: nowMs,
        });
      });
    } else if (
      state.status === 'IN_PROGRESS' &&
      this.isIndependentLiveQuiz(state, config) &&
      !this.isWholeQuizTimerMode(state, config)
    ) {
      // 3b. Enforce Independent Per-Question Live Quiz deadlines per participant without affecting others
      const overdueParticipants = this.sql
        .exec<ParticipantRow>(
          `SELECT * FROM participants
           WHERE removed_at_ms IS NULL
             AND finished_at_ms IS NULL
             AND current_question_deadline_at_ms IS NOT NULL
             AND current_question_deadline_at_ms <= ?
           ORDER BY current_question_deadline_at_ms ASC`,
          nowMs,
        )
        .toArray();
      if (overdueParticipants.length > 0) {
        const allQIds = this.sql
          .exec<{ question_id: string }>(
            'SELECT question_id FROM match_questions ORDER BY question_index ASC',
          )
          .toArray()
          .map((q) => q.question_id);
        this.ctx.storage.transactionSync(() => {
          for (const p of overdueParticipants) {
            const order = p.question_order_json
              ? (JSON.parse(p.question_order_json) as string[])
              : allQIds;
            this.advanceExpiredParticipantInTx({
              state,
              participant: p,
              order,
              nowMs,
              directMessages,
            });
          }
        });
        shouldFlushHostLeaderboardOnly = true;
      }
    } else if (
      state.status === 'IN_PROGRESS' &&
      round &&
      round.round_status === 'ACTIVE' &&
      round.deadline_at_ms !== null &&
      nowMs >= round.deadline_at_ms
    ) {
      const overdueMs = nowMs - round.deadline_at_ms;
      this.ctx.storage.transactionSync(() => {
        if (overdueMs > config.staleInterruptionThresholdMs) {
          const rem = Math.max(0, round.remaining_ms_on_pause ?? 0);
          const matchRemOnInterrupt = this.computeMatchRemainingMs(state, nowMs);
          this.sql.exec(
            "UPDATE match_state SET status = 'INTERRUPTED', interrupted_reason = 'MISSED_DEADLINE_RECOVERY_REQUIRED', coordinator_sync_pending = 1, paused_at_ms = COALESCE(paused_at_ms, ?), match_remaining_ms_on_pause = ?, match_deadline_at_ms = NULL WHERE id = 1",
            nowMs,
            matchRemOnInterrupt,
          );
          this.sql.exec(
            'UPDATE active_round SET remaining_ms_on_pause = ?, deadline_at_ms = NULL WHERE id = 1',
            rem,
          );
          const seq = this.appendEventInTx(
            'match.interrupted',
            { reason: 'MISSED_DEADLINE_RECOVERY_REQUIRED', overdueMs },
            nowMs,
          );
          this.saveRecoverySnapshotInTx(seq, 'INTERRUPTED', nowMs);
          syncNeeded = { status: 'INTERRUPTED' };
          broadcasts.push({
            protocolVersion: WS_PROTOCOL_VERSION,
            messageId: generateSafeId('msg', 6),
            matchId: state.match_id,
            type: 'match.state',
            eventSeq: seq,
            status: 'INTERRUPTED',
            currentQuestionIndex: state.current_question_index,
            interruptedReason: 'MISSED_DEADLINE_RECOVERY_REQUIRED',
            resultsPublished: state.results_published === 1,
            serverNowMs: nowMs,
          });
        } else {
          this.sql.exec(
            "UPDATE active_round SET round_status = 'CLOSED', closed_at_ms = ? WHERE id = 1",
            nowMs,
          );
          if (state.game_type === 'TUG_OF_WAR') {
            this.sql.exec(
              `UPDATE participants
               SET unanswered_count = MAX(0, ? - (correct_count + wrong_count)),
                   finished_at_ms = COALESCE(finished_at_ms, ?)`,
              this.getQuestionCount(),
              nowMs,
            );
          } else if (state.mode === 'COMPETITION') {
            this.sql.exec(
              'UPDATE participants SET unanswered_count = MAX(0, ? - (correct_count + wrong_count))',
              round.question_index + 1,
            );
          }
          shouldForcePostQuestionLeaderboard = true;
          const seq = this.appendEventInTx(
            'timer.expired',
            { questionIndex: round.question_index, questionId: round.question_id },
            nowMs,
          );
          broadcasts.push({
            protocolVersion: WS_PROTOCOL_VERSION,
            messageId: generateSafeId('msg', 6),
            matchId: state.match_id,
            type: 'timer.sync',
            eventSeq: seq,
            questionIndex: round.question_index,
            questionId: round.question_id,
            roundStatus: 'CLOSED',
            deadlineAtMs: round.deadline_at_ms,
            remainingMs: 0,
            serverNowMs: nowMs,
          });
        }
      });
    }

    for (const dm of directMessages) {
      this.sendToPrincipal(dm.role, dm.principalId, dm.message);
    }

    const latestAfterAlarm = this.getMatchStateOrThrow();
    for (const msg of broadcasts) {
      this.broadcastServerMessageWithPrivacy(msg, latestAfterAlarm);
    }

    if (shouldForcePostQuestionLeaderboard || shouldFlushHostLeaderboardOnly) {
      this.flushCoalescedLeaderboard(nowMs, {
        force: true,
        includePlayers: shouldForcePostQuestionLeaderboard,
      });
    } else {
      this.flushCoalescedLeaderboard(nowMs, {
        force: false,
        includePlayers: false,
      });
    }

    if (syncNeeded || state.coordinator_sync_pending === 1) {
      const latest = this.getMatchStateOrThrow();
      const isTerminal = latest.status === 'COMPLETED' || latest.status === 'CANCELLED';
      await this.syncCoordinatorBestEffort({
        matchId: latest.match_id,
        status: latest.status,
        updatedAtMs: nowMs,
        endedAtMs: isTerminal ? latest.completed_at_ms ?? nowMs : null,
      });
    }

    await this.flushArchiveOutbox();
    await this.rescheduleNextAlarm(nowMs);
  }

  public async verifyAdminForHost(token: string | null): Promise<string> {
    const principal = await verifyAdminToken({
      token,
      secret: this.env.ADMIN_AUTH_SECRET,
    });
    return principal.adminId;
  }
}

export { MAX_WS_MESSAGE_BYTES };
