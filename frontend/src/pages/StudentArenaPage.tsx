import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  CheckCircle2,
  Crown,
  Flag,
  Flame,
  Lock,
  LogOut,
  Megaphone,
  PauseCircle,
  Save,
  Sparkles,
  Swords,
  Trophy,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { FinishAttemptDialog } from '../components/arena/FinishAttemptDialog';
import { IndividualResultsView } from '../components/arena/IndividualResultsView';
import { LiveQuizNavigator } from '../components/arena/LiveQuizNavigator';
import { ParticipantEntryView } from '../components/arena/ParticipantEntryView';
import { StudentQuestionTimerHeader } from '../components/arena/QuestionCountdown';
import { TugOfWarRope3D } from '../components/arena/TugOfWarRope3D';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/Button';
import { ConnectionStatus, type ConnectionHealthState } from '../components/ui/ConnectionStatus';
import { WaitingRoomMascot } from '../components/ui/Mascots';
import { MatchTypeBadge } from '../components/ui/StatusBadge';
import type {
  GameMode,
  GameType,
  JoinMatchResponse,
  LiveQuizProgressionMode,
  MatchStatus,
  ParticipantMyResultsResponse,
  PublicMatchStatusResponse,
  ResultRevealPolicy,
  VerifyStudentResponse,
} from '../contracts/api';
import type {
  LeaderboardEntry,
  PublicParticipant,
  PublicQuestion,
  ServerReconnectSnapshot,
  ServerWsMessage,
  TugLiveState,
} from '../contracts/ws';
import { usePreferences } from '../hooks/usePreferences';
import { useRealtimeConnection } from '../hooks/useRealtimeConnection';
import { ApiClientError, NimbusApiClient } from '../lib/api-client';
import {
  canStudentChangeAnswer,
  type CustomTeamOverrides,
  formatDurationMs,
  formatMatchStatus,
  formatRevealPolicy,
  formatScoreMilli,
  getTeamIdentity,
  type TimerMode,
} from '../lib/match-rules';
import {
  resolveEffectiveEntryMode,
  resolveInitialEntryIntent,
  shouldPromptForTeamSelectionBeforeJoin,
  type ParticipantEntryIntent,
} from '../lib/participant-entry';
import type { FatalWsAuthError, RealtimeCredential, RealtimeStatus } from '../lib/realtime-client';
import { serverClock } from '../lib/server-clock';
import { soundEffects } from '../lib/sound-effects';
import {
  clearStudentSession,
  loadStudentSessionWithStatus,
  mapReconnectResponseToStudentSession,
  saveStudentSession,
  type StoredStudentSession,
} from '../lib/student-session';

const createId = () => crypto.randomUUID();
const STUDENT_ID_REGEX = /^(?:\d{7}|[ONSR]\d{6})$/;

interface AcceptedAnswerState {
  readonly questionId: string;
  readonly selectedOptionId: string;
  readonly isCorrect?: boolean;
  readonly scoreDeltaMilli?: number;
  readonly answerDurationMs: number;
}

function mapConnectionHealth(status: RealtimeStatus): ConnectionHealthState {
  switch (status) {
    case 'connected':
      return 'CONNECTED';
    case 'connecting':
      return 'CONNECTING';
    case 'reconnecting':
      return 'RECONNECTING';
    case 'closed':
      return 'OFFLINE';
    default:
      return 'READY';
  }
}

const TUG_LOSS_QUOTES = [
  'No worry — loss is not permanent; it is simply a trying step toward winning.',
  'Every strong team stumbled before taking the rope back. Keep pushing!',
  'Defeat today builds sharper reflexes tomorrow. Come back stronger!',
  'A close battle proves you showed up to fight. Never stop trying!',
  'Champions are forged in the matches that pushed them hardest.',
] as const;

export function StudentArenaPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { soundEnabled, reducedMotion } = usePreferences();
  const api = useMemo(() => new NimbusApiClient(), []);

  // Entry form & Student ID verification state
  const initialMatchParam = searchParams.get('matchId')?.trim() ?? '';
  const initialSessionLookup = useMemo(
    () =>
      initialMatchParam
        ? loadStudentSessionWithStatus(initialMatchParam)
        : { status: 'missing' as const },
    // Run once for initial mount URL param
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [matchId, setMatchId] = useState(initialMatchParam);
  const [displayName, setDisplayName] = useState('');
  const [studentId, setStudentId] = useState('');
  const [manualRollNumber, setManualRollNumber] = useState('');
  const [manualBranch, setManualBranch] = useState('');
  const [manualSection, setManualSection] = useState('');
  const [teamId, setTeamId] = useState<'A' | 'B'>('A');
  const [previewMatch, setPreviewMatch] = useState<PublicMatchStatusResponse | null>(null);
  const [checkingMatch, setCheckingMatch] = useState(false);
  const [verifyingStudent, setVerifyingStudent] = useState(false);
  const [studentVerification, setStudentVerification] = useState<VerifyStudentResponse | null>(null);
  const [savedSession, setSavedSession] = useState<StoredStudentSession | null>(
    initialSessionLookup.status === 'valid' ? initialSessionLookup.session : null,
  );

  // Active session & live match state
  const [joined, setJoined] = useState<JoinMatchResponse | null>(null);
  const [credential, setCredential] = useState<RealtimeCredential | null>(null);
  const [matchTitle, setMatchTitle] = useState('');
  const [gameType, setGameType] = useState<GameType | null>(null);
  const [gameMode, setGameMode] = useState<GameMode>('COMPETITION');
  const [timerMode, setTimerMode] = useState<TimerMode>('PER_QUESTION');
  const [progressionMode, setProgressionMode] = useState<LiveQuizProgressionMode>('INDEPENDENT');
  const [serverAllowAnswerChange, setServerAllowAnswerChange] = useState<boolean | undefined>(
    undefined,
  );
  const [revealPolicy, setRevealPolicy] = useState<ResultRevealPolicy>('AFTER_ADMIN_PUBLISH');
  const [matchStatus, setMatchStatus] = useState<MatchStatus>('LOBBY');
  const [interruptedReason, setInterruptedReason] = useState<string | null>(null);
  const [lobbyMeta, setLobbyMeta] = useState<
    CustomTeamOverrides & {
      readonly lobbyLocked?: boolean;
      readonly allowTeamSwitch?: boolean;
      readonly announcement?: string | null;
    }
  >({});
  const [switchingTeam, setSwitchingTeam] = useState(false);
  const [participants, setParticipants] = useState<PublicParticipant[]>([]);
  const [myParticipant, setMyParticipant] = useState<PublicParticipant | null>(null);
  const [isReady, setIsReady] = useState(false);

  // Question & gameplay state (supports Per-Question Independent, Whole-Quiz Navigable, and Tug of War)
  const [question, setQuestion] = useState<PublicQuestion | null>(null);
  const [quizQuestions, setQuizQuestions] = useState<PublicQuestion[]>([]);
  const [savedAnswers, setSavedAnswers] = useState<Record<string, AcceptedAnswerState>>({});
  const [questionIndex, setQuestionIndex] = useState(0);
  const [questionCount, setQuestionCount] = useState(0);
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [tugStep, setTugStep] = useState(1);
  const [participantCompleted, setParticipantCompleted] = useState(false);
  const [deadlineAtMs, setDeadlineAtMs] = useState<number | null>(null);
  const [roundDurationSec, setRoundDurationSec] = useState<number>(60);
  const [isDeadlineExpired, setIsDeadlineExpired] = useState(false);
  const [selectedOption, setSelectedOption] = useState('');
  const [blankAnswerText, setBlankAnswerText] = useState('');
  const [submittingAnswer, setSubmittingAnswer] = useState(false);
  const [accepted, setAccepted] = useState<AcceptedAnswerState | null>(null);
  const [lastFeedback, setLastFeedback] = useState<{
    readonly text: string;
    readonly tone: 'emerald' | 'rose' | 'cyan';
  } | null>(null);
  const [answerError, setAnswerError] = useState('');

  // Finish Attempt dialog state
  const [finishDialogOpen, setFinishDialogOpen] = useState(false);
  const [finishingAttempt, setFinishingAttempt] = useState(false);

  // Scoreboard, Tug & Post-Match Review state
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [tugState, setTugState] = useState<TugLiveState | null>(null);
  const [resultsPublished, setResultsPublished] = useState(false);
  const [myDetailedResults, setMyDetailedResults] =
    useState<ParticipantMyResultsResponse | null>(null);
  const [loadingMyResults, setLoadingMyResults] = useState(false);
  const [lossQuoteIndex, setLossQuoteIndex] = useState(0);

  // Form / UI feedback
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(
    initialSessionLookup.status === 'expired'
      ? 'Your previous session for this match expired. Join again if the waiting room is open.'
      : '',
  );
  const [fatalSessionBanner, setFatalSessionBanner] = useState<string | null>(null);
  const [teamPromptNotice, setTeamPromptNotice] = useState('');

  const entryIntent = useMemo(
    () => resolveInitialEntryIntent(searchParams),
    [searchParams],
  );
  const effectiveEntryMode = useMemo(
    () => resolveEffectiveEntryMode(entryIntent, previewMatch),
    [entryIntent, previewMatch],
  );

  const handleSelectEntryMode = useCallback(
    (nextMode: ParticipantEntryIntent) => {
      setError('');
      setTeamPromptNotice('');
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set('entry', nextMode);

      const previewConflicts =
        (nextMode === 'arena' && previewMatch?.gameType === 'TUG_OF_WAR') ||
        (nextMode === 'team' && previewMatch?.gameType === 'LIVE_QUIZ');
      if (previewConflicts) {
        setPreviewMatch(null);
        setStudentVerification(null);
        setMatchId('');
        nextParams.delete('matchId');
      }
      setSearchParams(nextParams, { replace: true });
    },
    [previewMatch, searchParams, setSearchParams],
  );

  const advanceTimerRef = useRef<number | null>(null);
  const autoResumeAttemptedRef = useRef(false);
  const savedAnswersRef = useRef<Record<string, AcceptedAnswerState>>({});
  savedAnswersRef.current = savedAnswers;

  // Lookup stored session when matchId changes in entry form
  useEffect(() => {
    const trimmed = matchId.trim();
    if (trimmed.length >= 4) {
      const lookup = loadStudentSessionWithStatus(trimmed);
      if (lookup.status === 'valid') {
        setSavedSession(lookup.session);
      } else {
        setSavedSession(null);
        if (lookup.status === 'expired') {
          setError('Your previous session for this match expired. Join again if the waiting room is open.');
        }
      }
    } else {
      setSavedSession(null);
      setPreviewMatch(null);
      setStudentVerification(null);
    }
  }, [matchId]);

  const lookupMatch = useCallback(
    async (targetId: string) => {
      const cleanId = targetId.trim();
      if (cleanId.length < 4) return null;
      setCheckingMatch(true);
      setError('');
      setStudentVerification(null);
      try {
        const status = await api.publicMatchStatus(cleanId);
        setPreviewMatch(status);
        return status;
      } catch (err) {
        setPreviewMatch(null);
        setError(
          err instanceof ApiClientError
            ? err.status === 404
              ? 'Match not found. Check the QR link or match code with your host.'
              : err.message
            : 'Match not found.',
        );
        return null;
      } finally {
        setCheckingMatch(false);
      }
    },
    [api],
  );

  useEffect(() => {
    if (initialMatchParam.length >= 4 && !joined) {
      void lookupMatch(initialMatchParam);
    }
  }, [initialMatchParam, joined, lookupMatch]);

  // Clear pending transition timeout on unmount
  useEffect(() => {
    return () => {
      if (advanceTimerRef.current !== null) {
        window.clearTimeout(advanceTimerRef.current);
      }
    };
  }, []);

  const handleVerifyStudent = useCallback(async () => {
    const cleanMatchId = matchId.trim();
    const cleanStudentId = studentId.trim().toUpperCase();
    setError('');
    if (!STUDENT_ID_REGEX.test(cleanStudentId)) {
      setError(
        'Enter your 7-character Student ID (7 digits like 2300101, or O/N/S/R + 6 digits like O210123).',
      );
      return;
    }

    setVerifyingStudent(true);
    try {
      if (cleanMatchId.length < 4) {
        const res = await api.lookupStudent(cleanStudentId);
        setStudentVerification(res);
        if (res.verified && res.student) {
          setDisplayName(res.student.fullName);
        }
        return;
      }
      let matchStatusInfo = previewMatch;
      if (!matchStatusInfo || matchStatusInfo.matchId !== cleanMatchId) {
        matchStatusInfo = await api.publicMatchStatus(cleanMatchId);
        setPreviewMatch(matchStatusInfo);
      }
      const res = await api.verifyStudent(cleanMatchId, cleanStudentId);
      setStudentVerification(res);
      if (res.verified && res.student) {
        setDisplayName(res.student.fullName);
      }
    } catch (err) {
      setStudentVerification(null);
      setError(err instanceof ApiClientError ? err.message : 'Unable to verify Student ID.');
    } finally {
      setVerifyingStudent(false);
    }
  }, [api, matchId, previewMatch, studentId]);

  const applyReconnectSnapshot = useCallback(
    (snapshot: ServerReconnectSnapshot, resolvedGameType: GameType | null) => {
      serverClock.synchronize(snapshot.serverNowMs);
      setMatchStatus(snapshot.matchStatus);
      setInterruptedReason(snapshot.interruptedReason);
      setResultsPublished(snapshot.resultsPublished);
      setLeaderboard(snapshot.leaderboard);
      if (snapshot.tugState) setTugState(snapshot.tugState);
      if (snapshot.timerMode) setTimerMode(snapshot.timerMode);
      if (snapshot.progressionMode) setProgressionMode(snapshot.progressionMode);
      if (snapshot.questionCount !== undefined) setQuestionCount(snapshot.questionCount);
      if (snapshot.currentStepIndex !== undefined) setCurrentStepIndex(snapshot.currentStepIndex);
      if (snapshot.quizQuestions) setQuizQuestions(snapshot.quizQuestions);
      setLobbyMeta((prev) => ({
        lobbyLocked: snapshot.lobbyLocked ?? prev.lobbyLocked,
        allowTeamSwitch: snapshot.allowTeamSwitch ?? prev.allowTeamSwitch,
        teamAName: snapshot.teamAName !== undefined ? snapshot.teamAName : prev.teamAName,
        teamBName: snapshot.teamBName !== undefined ? snapshot.teamBName : prev.teamBName,
        teamAColor: snapshot.teamAColor !== undefined ? snapshot.teamAColor : prev.teamAColor,
        teamBColor: snapshot.teamBColor !== undefined ? snapshot.teamBColor : prev.teamBColor,
        announcement: snapshot.announcement !== undefined ? snapshot.announcement : prev.announcement,
      }));

      const restoredAnswers: Record<string, AcceptedAnswerState> = {};
      if (snapshot.savedAnswers) {
        for (const [qId, ans] of Object.entries(snapshot.savedAnswers)) {
          restoredAnswers[qId] = {
            questionId: ans.questionId,
            selectedOptionId: ans.selectedOptionId,
            isCorrect: ans.isCorrect,
            scoreDeltaMilli: ans.scoreDeltaMilli,
            answerDurationMs: ans.answerDurationMs,
          };
        }
      }
      setSavedAnswers(restoredAnswers);

      if (snapshot.myParticipant) {
        setMyParticipant(snapshot.myParticipant);
        if (snapshot.myParticipant.displayName) {
          setDisplayName(snapshot.myParticipant.displayName);
        }
      }

      const isFinished = Boolean(snapshot.participantFinished);
      if (isFinished) {
        setParticipantCompleted(true);
        setQuestion(null);
        setDeadlineAtMs(null);
        setIsDeadlineExpired(false);
        setAccepted(null);
        setSelectedOption('');
        setBlankAnswerText('');
        return;
      }

      setQuestion(snapshot.currentQuestion);
      if (snapshot.currentQuestion) {
        setQuestionIndex(snapshot.currentQuestion.questionIndex);
        if (snapshot.timerMode === 'WHOLE_QUIZ' && snapshot.matchDeadlineAtMs) {
          setRoundDurationSec(
            Math.max(
              10,
              Math.ceil((snapshot.matchDeadlineAtMs - snapshot.serverNowMs) / 1000),
            ),
          );
        } else {
          setRoundDurationSec(snapshot.currentQuestion.timeLimitSec);
        }
        setParticipantCompleted(false);
      } else if (snapshot.matchStatus === 'IN_PROGRESS' && resolvedGameType === 'TUG_OF_WAR') {
        setParticipantCompleted(true);
      }

      if (snapshot.timerMode === 'WHOLE_QUIZ' && snapshot.matchDeadlineAtMs) {
        setDeadlineAtMs(snapshot.matchDeadlineAtMs);
        setIsDeadlineExpired(snapshot.matchDeadlineAtMs <= snapshot.serverNowMs);
      } else if (snapshot.activeRound && snapshot.activeRound.roundStatus === 'ACTIVE') {
        setDeadlineAtMs(snapshot.activeRound.deadlineAtMs);
        setIsDeadlineExpired(
          snapshot.activeRound.deadlineAtMs !== null && snapshot.activeRound.remainingMs === 0,
        );
      } else {
        setDeadlineAtMs(null);
        setIsDeadlineExpired(false);
      }

      const activeSaved =
        snapshot.myAcceptedAnswerForActiveRound ??
        (snapshot.currentQuestion ? restoredAnswers[snapshot.currentQuestion.questionId] : undefined) ??
        null;
      if (activeSaved) {
        setAccepted({
          questionId: activeSaved.questionId,
          selectedOptionId: activeSaved.selectedOptionId,
          isCorrect: activeSaved.isCorrect,
          scoreDeltaMilli: activeSaved.scoreDeltaMilli,
          answerDurationMs: activeSaved.answerDurationMs,
        });
        setSelectedOption(activeSaved.selectedOptionId);
        setBlankAnswerText(activeSaved.selectedOptionId);
      } else {
        setAccepted(null);
        setSelectedOption('');
        setBlankAnswerText('');
      }
    },
    [],
  );

  const handleWsMessage = useCallback(
    (msg: ServerWsMessage) => {
      if (msg.type === 'auth.validated' && joined) {
        setFatalSessionBanner(null);
        saveStudentSession({
          matchId: joined.matchId,
          participantId: joined.participantId,
          displayName,
          teamId: joined.teamId,
          reconnectToken: msg.reconnectToken,
          reconnectTokenExpiresAtMs: msg.reconnectTokenExpiresAtMs,
        });
      }

      if (msg.type === 'lobby.snapshot') {
        setParticipants(msg.participants);
        setMatchStatus(msg.status);
        const me = msg.participants.find((p) => p.participantId === joined?.participantId);
        if (me) setMyParticipant(me);
      }

      if (msg.type === 'player.joined') {
        setParticipants((prev) => {
          const without = prev.filter((p) => p.participantId !== msg.participant.participantId);
          return [...without, msg.participant];
        });
      }

      if (msg.type === 'player.disconnected') {
        setParticipants((prev) =>
          prev.map((p) =>
            p.participantId === msg.participantId ? { ...p, connected: false } : p,
          ),
        );
      }

      if (msg.type === 'match.state') {
        setMatchStatus(msg.status);
        if (gameType !== 'LIVE_QUIZ' || progressionMode === 'HOST_PACED') {
          setQuestionIndex(msg.currentQuestionIndex);
        }
        setInterruptedReason(msg.interruptedReason);
        setResultsPublished(msg.resultsPublished);
        if (msg.tugState) setTugState(msg.tugState);
        if (msg.status === 'COMPLETED') {
          setFinishDialogOpen(false);
          soundEffects.victory(soundEnabled);
        }
      }

      if (msg.type === 'question.delivered') {
        if (advanceTimerRef.current !== null) {
          window.clearTimeout(advanceTimerRef.current);
          advanceTimerRef.current = null;
        }
        setQuestion(msg.question);
        setQuestionIndex(msg.question.questionIndex);
        if (timerMode === 'WHOLE_QUIZ') {
          // Ensure question is known in local list and never shrink timer bar unexpectedly
          setQuizQuestions((prev) => {
            if (prev.some((q) => q.questionId === msg.question.questionId)) return prev;
            return [...prev, msg.question].sort((a, b) => a.questionIndex - b.questionIndex);
          });
          setRoundDurationSec((prev) =>
            Math.max(prev, Math.ceil((msg.deadlineAtMs - msg.startedAtMs) / 1000)),
          );
        } else {
          setRoundDurationSec(msg.question.timeLimitSec);
        }
        setDeadlineAtMs(msg.deadlineAtMs);
        setIsDeadlineExpired(false);
        setSubmittingAnswer(false);
        setAnswerError('');
        setLastFeedback(null);
        setParticipantCompleted(false);

        const existingSaved = savedAnswersRef.current[msg.question.questionId] ?? null;
        if (existingSaved) {
          setAccepted(existingSaved);
          setSelectedOption(existingSaved.selectedOptionId);
          setBlankAnswerText(existingSaved.selectedOptionId);
        } else {
          setAccepted(null);
          setSelectedOption('');
          setBlankAnswerText('');
        }
      }

      if (msg.type === 'timer.sync') {
        if (msg.roundStatus === 'ACTIVE' && msg.deadlineAtMs !== null) {
          setDeadlineAtMs(msg.deadlineAtMs);
          setIsDeadlineExpired(msg.remainingMs === 0);
        } else if (progressionMode === 'HOST_PACED') {
          setDeadlineAtMs(null);
          setIsDeadlineExpired(msg.roundStatus === 'CLOSED');
        }
      }

      if (msg.type === 'answer.accepted') {
        setSubmittingAnswer(false);
        setAnswerError('');
        const nextAccepted: AcceptedAnswerState = {
          questionId: msg.questionId,
          selectedOptionId: msg.selectedOptionId,
          isCorrect: msg.isCorrect,
          scoreDeltaMilli: msg.scoreDeltaMilli,
          answerDurationMs: msg.answerDurationMs,
        };
        setAccepted(nextAccepted);
        setSavedAnswers((prev) => ({ ...prev, [msg.questionId]: nextAccepted }));
        setSelectedOption(msg.selectedOptionId);
        soundEffects.accepted(soundEnabled);

        if (msg.isCorrect === true) {
          const pts =
            msg.scoreDeltaMilli !== undefined ? ` (+${formatScoreMilli(msg.scoreDeltaMilli)} pts)` : '';
          setLastFeedback({ text: `Correct answer recorded${pts}.`, tone: 'emerald' });
        } else if (msg.isCorrect === false) {
          setLastFeedback({ text: 'Answer recorded by server.', tone: 'rose' });
        } else {
          setLastFeedback({ text: 'Answer saved on server.', tone: 'cyan' });
        }

        // Independent Live Quiz (Per-Question) AND Tug of War: advance instantaneously!
        if (msg.participantCompleted) {
          setParticipantCompleted(true);
          setQuestion(null);
          setAccepted(null);
          setDeadlineAtMs(null);
          setIsDeadlineExpired(false);
          setFinishDialogOpen(false);
        } else if (msg.nextQuestion) {
          const upcoming = msg.nextQuestion;
          const nextDeadline =
            msg.nextQuestionDeadlineAtMs ?? msg.acceptedAtMs + upcoming.timeLimitSec * 1000;
          setQuestion(upcoming);
          setQuestionIndex(upcoming.questionIndex);
          setCurrentStepIndex((s) => s + 1);
          setTugStep((s) => s + 1);
          setRoundDurationSec(upcoming.timeLimitSec);
          setDeadlineAtMs(nextDeadline);
          setIsDeadlineExpired(false);
          setSelectedOption('');
          setBlankAnswerText('');
          setAccepted(null);
          setAnswerError('');
          setLastFeedback(null);
        }
      }

      if (msg.type === 'player.finished') {
        if (advanceTimerRef.current !== null) {
          window.clearTimeout(advanceTimerRef.current);
          advanceTimerRef.current = null;
        }
        setParticipantCompleted(true);
        setQuestion(null);
        setAccepted(null);
        setDeadlineAtMs(null);
        setIsDeadlineExpired(false);
        setFinishDialogOpen(false);
        setFinishingAttempt(false);
        soundEffects.victory(soundEnabled);
      }

      if (msg.type === 'answer.rejected') {
        setSubmittingAnswer(false);
        setAnswerError(msg.message);
        soundEffects.rejected(soundEnabled);
      }

      if (msg.type === 'leaderboard.updated') {
        setLeaderboard(msg.entries);
        if (msg.tugState) setTugState(msg.tugState);
        const me = msg.entries.find((e) => e.participantId === joined?.participantId);
        if (me) setMyParticipant(me);
      }

      if (msg.type === 'reconnect.snapshot') {
        applyReconnectSnapshot(msg, gameType);
      }
    },
    [applyReconnectSnapshot, displayName, gameType, joined, progressionMode, soundEnabled, timerMode],
  );

  const handleFatalWsAuth = useCallback(
    (detail: FatalWsAuthError) => {
      if (joined) {
        clearStudentSession(joined.matchId);
      }
      setSavedSession(null);
      setCredential(null);
      setFatalSessionBanner(detail.message);
    },
    [joined],
  );

  const realtime = useRealtimeConnection({
    matchId: joined?.matchId ?? null,
    credential,
    onMessage: handleWsMessage,
    onCredential: setCredential,
    onFatalAuthError: handleFatalWsAuth,
  });

  const handleDeadlineExpired = useCallback(() => {
    setIsDeadlineExpired(true);
  }, []);

  const isWholeQuizLive =
    gameType === 'LIVE_QUIZ' &&
    progressionMode === 'INDEPENDENT' &&
    timerMode === 'WHOLE_QUIZ';
  const isIndependentLiveQuiz =
    gameType === 'LIVE_QUIZ' && progressionMode === 'INDEPENDENT';

  const allowAnswerChangeActive =
    isWholeQuizLive
      ? matchStatus === 'IN_PROGRESS' && !isDeadlineExpired && !participantCompleted
      : canStudentChangeAnswer({
          gameType,
          mode: gameMode,
          matchStatus,
          serverAllowAnswerChange,
          isDeadlineExpired,
        });

  // Best-effort visibility change logging — NEVER auto-submits answers (AGENTS.md)
  useEffect(() => {
    if (!joined) return;
    const onVisibility = () => {
      realtime.send({
        protocolVersion: '1.0',
        messageId: createId(),
        matchId: joined.matchId,
        type: 'player.visibility',
        state: document.visibilityState === 'hidden' ? 'HIDDEN' : 'VISIBLE',
      });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [joined, realtime]);

  const submitAnswer = useCallback(
    (optionId: string) => {
      if (
        !joined ||
        !question ||
        submittingAnswer ||
        participantCompleted ||
        matchStatus !== 'IN_PROGRESS' ||
        realtime.status !== 'connected'
      ) {
        return;
      }
      if (accepted) {
        if (!allowAnswerChangeActive || accepted.selectedOptionId === optionId) {
          return;
        }
      }
      if (isDeadlineExpired || (deadlineAtMs !== null && serverClock.remainingMs(deadlineAtMs) === 0)) {
        setIsDeadlineExpired(true);
        setAnswerError('The question deadline has passed.');
        return;
      }
      soundEffects.select(soundEnabled);
      setSelectedOption(optionId);
      setSubmittingAnswer(true);
      setAnswerError('');
      const sent = realtime.send({
        protocolVersion: '1.0',
        messageId: createId(),
        matchId: joined.matchId,
        type: 'player.answer',
        questionId: question.questionId,
        selectedOptionId: optionId,
        idempotencyKey: createId(),
      });
      if (!sent) {
        setSubmittingAnswer(false);
        setAnswerError('Answer could not be transmitted. Check your connection and try again.');
      }
    },
    [
      accepted,
      allowAnswerChangeActive,
      deadlineAtMs,
      isDeadlineExpired,
      joined,
      matchStatus,
      participantCompleted,
      question,
      realtime,
      soundEnabled,
      submittingAnswer,
    ],
  );

  // Whole-Quiz Timer navigation (Save & Previous / Save & Next / Question Number Navigator)
  const navigateToQuestion = useCallback(
    (targetIndex: number) => {
      if (
        !joined ||
        !isWholeQuizLive ||
        participantCompleted ||
        matchStatus !== 'IN_PROGRESS' ||
        targetIndex < 0 ||
        targetIndex >= quizQuestions.length
      ) {
        return;
      }
      const targetQuestion = quizQuestions[targetIndex];
      if (targetQuestion) {
        setQuestion(targetQuestion);
        setQuestionIndex(targetQuestion.questionIndex);
        setCurrentStepIndex(targetIndex);
        setAnswerError('');
        setLastFeedback(null);
        const existing = savedAnswers[targetQuestion.questionId] ?? null;
        if (existing) {
          setAccepted(existing);
          setSelectedOption(existing.selectedOptionId);
          setBlankAnswerText(existing.selectedOptionId);
        } else {
          setAccepted(null);
          setSelectedOption('');
          setBlankAnswerText('');
        }
      }
      if (realtime.status === 'connected') {
        realtime.send({
          protocolVersion: '1.0',
          messageId: createId(),
          matchId: joined.matchId,
          type: 'player.navigate',
          questionIndex: targetIndex,
        });
      }
    },
    [isWholeQuizLive, joined, matchStatus, participantCompleted, quizQuestions, realtime, savedAnswers],
  );

  // Saves non-empty edited response on the current question (without ever overwriting with blank) then navigates
  const saveAndNavigateQuestion = useCallback(
    (targetIndex: number) => {
      if (
        question &&
        isWholeQuizLive &&
        !participantCompleted &&
        matchStatus === 'IN_PROGRESS' &&
        !isDeadlineExpired &&
        realtime.status === 'connected'
      ) {
        const qType = question.questionType ?? 'MULTIPLE_CHOICE';
        if (qType === 'EXACT_MATCH') {
          const trimmedBlank = blankAnswerText.trim();
          const alreadySavedText = accepted?.selectedOptionId?.trim() ?? '';
          if (trimmedBlank.length > 0 && trimmedBlank !== alreadySavedText && (!accepted || allowAnswerChangeActive)) {
            submitAnswer(trimmedBlank);
          }
        } else if (
          selectedOption &&
          selectedOption !== accepted?.selectedOptionId &&
          (!accepted || allowAnswerChangeActive)
        ) {
          submitAnswer(selectedOption);
        }
      }
      navigateToQuestion(targetIndex);
    },
    [
      accepted,
      allowAnswerChangeActive,
      blankAnswerText,
      isDeadlineExpired,
      isWholeQuizLive,
      matchStatus,
      navigateToQuestion,
      participantCompleted,
      question,
      realtime.status,
      selectedOption,
      submitAnswer,
    ],
  );

  // Fetch individual score, rank & question-by-question review once attempt finishes or results publish
  const fetchMyDetailedResults = useCallback(async () => {
    if (!joined) return;
    const tokenPayload =
      credential?.type === 'reconnect'
        ? { reconnectToken: credential.token }
        : credential?.type === 'session'
          ? { sessionToken: credential.token }
          : savedSession?.reconnectToken
            ? { reconnectToken: savedSession.reconnectToken }
            : { sessionToken: joined.sessionToken };
    setLoadingMyResults(true);
    try {
      const res = await api.myMatchResults(joined.matchId, tokenPayload);
      setMyDetailedResults(res);
      if (res.tugState) setTugState(res.tugState);
      if (res.globalPublished || res.resultsPublished) {
        setResultsPublished(true);
        if (res.leaderboard && res.leaderboard.length > 0) {
          setLeaderboard([...res.leaderboard]);
        }
      }
      if (res.myResult) {
        const {
          rank: _rank,
          totalParticipants: _total,
          studentId: _sid,
          attemptedCount: _att,
          finishedAtMs: _fin,
          finishReason: _fr,
          ...participantView
        } = res.myResult;
        setMyParticipant(participantView);
      }
    } catch {
      // Ignore transient errors; student can retry via button.
    } finally {
      setLoadingMyResults(false);
    }
  }, [api, credential, joined, savedSession]);

  useEffect(() => {
    if (!joined) return;
    if (matchStatus === 'COMPLETED' || resultsPublished || participantCompleted) {
      void fetchMyDetailedResults();
    }
  }, [fetchMyDetailedResults, joined, matchStatus, participantCompleted, resultsPublished]);

  // Individual Finish ("Finish My Attempt") via authoritative HTTP endpoint
  const handleConfirmFinishAttempt = useCallback(async () => {
    if (!joined || finishingAttempt) return;
    setFinishingAttempt(true);
    setAnswerError('');
    try {
      const tokenPayload =
        credential?.type === 'reconnect'
          ? { reconnectToken: credential.token }
          : credential?.type === 'session'
            ? { sessionToken: credential.token }
            : savedSession?.reconnectToken
              ? { reconnectToken: savedSession.reconnectToken }
              : { sessionToken: joined.sessionToken };
      await api.finishAttempt(joined.matchId, {
        ...tokenPayload,
        idempotencyKey: createId(),
      });
      setParticipantCompleted(true);
      setQuestion(null);
      setAccepted(null);
      setDeadlineAtMs(null);
      setIsDeadlineExpired(false);
      setFinishDialogOpen(false);
      soundEffects.victory(soundEnabled);
      await fetchMyDetailedResults();
    } catch (err) {
      setAnswerError(
        err instanceof ApiClientError ? err.message : 'Unable to finish attempt. Please try again.',
      );
      setFinishDialogOpen(false);
    } finally {
      setFinishingAttempt(false);
    }
  }, [api, credential, fetchMyDetailedResults, finishingAttempt, joined, savedSession, soundEnabled]);

  // Keyboard shortcuts (1–8) for desktop accessibility during live MCQ questions
  useEffect(() => {
    if (
      !question ||
      (question.questionType ?? 'MULTIPLE_CHOICE') !== 'MULTIPLE_CHOICE' ||
      matchStatus !== 'IN_PROGRESS' ||
      submittingAnswer ||
      isDeadlineExpired ||
      participantCompleted ||
      finishDialogOpen
    ) {
      return;
    }
    if (accepted && !allowAnswerChangeActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const idx = Number(e.key) - 1;
      if (Number.isInteger(idx) && idx >= 0 && idx < question.options.length) {
        e.preventDefault();
        if (isWholeQuizLive) {
        setSelectedOption(question.options[idx].optionId);
      } else {
        submitAnswer(question.options[idx].optionId);
      }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    accepted,
    allowAnswerChangeActive,
    finishDialogOpen,
    isDeadlineExpired,
    matchStatus,
    participantCompleted,
    question,
    submitAnswer,
    submittingAnswer,
  ]);

  async function handleJoin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    const cleanMatchId = matchId.trim();
    const cleanStudentId = studentId.trim().toUpperCase();

    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(cleanMatchId)) {
      setError('Enter a valid match code (4–64 letters, numbers, hyphens, or underscores).');
      return;
    }
    if (!STUDENT_ID_REGEX.test(cleanStudentId)) {
      setError(
        'Enter your 7-character Student ID (7 digits like 2300101, or O/N/S/R + 6 digits like O210123) — not your class Roll Number.',
      );
      return;
    }

    setBusy(true);
    try {
      const status = await api.publicMatchStatus(cleanMatchId);
      setPreviewMatch(status);

      const isStrictMode =
        status.verificationMode === 'PERMANENT_REGISTRY' ||
        status.verificationMode === 'MATCH_ROSTER' ||
        Boolean(status.rosterVerificationRequired) ||
        Boolean(status.usePermanentStudentRegistry);

      // Verify Student ID first if not yet verified for this match + ID
      let activeVerification =
        studentVerification &&
        studentVerification.matchId === cleanMatchId &&
        studentVerification.studentId === cleanStudentId
          ? studentVerification
          : null;

      if (!activeVerification) {
        activeVerification = await api.verifyStudent(cleanMatchId, cleanStudentId);
        setStudentVerification(activeVerification);
        if (activeVerification.verified && activeVerification.student) {
          setDisplayName(activeVerification.student.fullName);
        }
      }

      if (!activeVerification.canJoin) {
        throw new Error(activeVerification.message || 'Student ID is not authorized for this match.');
      }

      const resolvedNameToSend = activeVerification.verified && activeVerification.student
        ? activeVerification.student.fullName
        : displayName.trim();

      if (!isStrictMode && !resolvedNameToSend) {
        throw new Error('Enter your display name to join this open competition.');
      }

      setMatchTitle(status.title);
      setGameType(status.gameType);
      setGameMode(status.mode);
      setTimerMode(status.timerMode ?? 'PER_QUESTION');
      setProgressionMode(status.progressionMode ?? 'INDEPENDENT');
      setServerAllowAnswerChange(
        status.allowAnswerChange ?? status.customConfig?.allowAnswerChange,
      );
      setRevealPolicy(status.resultRevealPolicy);
      setQuestionCount(status.questionCount);
      setResultsPublished(status.resultsPublished);
      setLobbyMeta({
        lobbyLocked: status.lobbyLocked,
        allowTeamSwitch: status.allowTeamSwitch,
        teamAName: status.teamAName,
        teamBName: status.teamBName,
        teamAColor: status.teamAColor,
        teamBColor: status.teamBColor,
        announcement: status.announcement,
      });
      setFatalSessionBanner(null);

      if (shouldPromptForTeamSelectionBeforeJoin(effectiveEntryMode, status.gameType)) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.set('entry', 'team');
        nextParams.set('matchId', cleanMatchId);
        setSearchParams(nextParams, { replace: true });
        setTeamPromptNotice(
          `This match is Tug of War. Choose ${getTeamIdentity('A', status).name} or ${getTeamIdentity('B', status).name} below, then submit to join your squad.`,
        );
        return;
      }

      setTeamPromptNotice('');

      if (status.status !== 'LOBBY' && status.status !== 'CREATED') {
        throw new Error(
          `This match is currently ${formatMatchStatus(status.status).toLowerCase()} and is not accepting new registrations.`,
        );
      }

      const response = await api.joinMatch(
        cleanMatchId,
        {
          displayName: resolvedNameToSend,
          studentId: cleanStudentId,
          ...(status.gameType === 'TUG_OF_WAR' ? { teamId } : {}),
          ...(!activeVerification.verified && manualRollNumber.trim()
            ? { rollNumber: manualRollNumber.trim() }
            : {}),
          ...(!activeVerification.verified && manualBranch.trim()
            ? { branch: manualBranch.trim() }
            : {}),
          ...(!activeVerification.verified && manualSection.trim()
            ? { section: manualSection.trim() }
            : {}),
        },
        isStrictMode,
      );

      const resolvedDisplayName = response.displayName?.trim() || resolvedNameToSend || cleanStudentId;
      setDisplayName(resolvedDisplayName);

      saveStudentSession({
        matchId: response.matchId,
        participantId: response.participantId,
        displayName: resolvedDisplayName,
        teamId: response.teamId,
        reconnectToken: response.reconnectToken,
        reconnectTokenExpiresAtMs: response.reconnectTokenExpiresAtMs,
      });

      setSearchParams({ matchId: response.matchId }, { replace: true });
      setJoined(response);
      setCredential({ type: 'session', token: response.sessionToken });
      setMatchStatus(status.status);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Could not join this match.',
      );
    } finally {
      setBusy(false);
    }
  }

  const resumeSession = useCallback(
    async (sessionToResume: StoredStudentSession) => {
      setBusy(true);
      setError('');
      setFatalSessionBanner(null);
      try {
        const status = await api.publicMatchStatus(sessionToResume.matchId);
        const reconnected = await api.reconnectMatch(
          sessionToResume.matchId,
          sessionToResume.reconnectToken,
        );
        const restored = mapReconnectResponseToStudentSession(
          reconnected,
          sessionToResume.displayName,
        );

        setPreviewMatch(status);
        setMatchTitle(status.title);
        setGameType(status.gameType);
        setGameMode(status.mode);
        setTimerMode(status.timerMode ?? 'PER_QUESTION');
        setProgressionMode(status.progressionMode ?? 'INDEPENDENT');
        setServerAllowAnswerChange(
          status.allowAnswerChange ?? status.customConfig?.allowAnswerChange,
        );
        setRevealPolicy(status.resultRevealPolicy);
        setQuestionCount(status.questionCount);
        setDisplayName(restored.displayName);
        setResultsPublished(status.resultsPublished);

        saveStudentSession(restored.stored);
        setSavedSession(restored.stored);
        setSearchParams({ matchId: restored.joined.matchId }, { replace: true });
        setJoined(restored.joined);
        applyReconnectSnapshot(restored.snapshot, status.gameType);
        setCredential({ type: 'session', token: restored.joined.sessionToken });
      } catch (err) {
        clearStudentSession(sessionToResume.matchId);
        setSavedSession(null);
        setError(
          err instanceof ApiClientError
            ? `Session expired or revoked: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Could not resume your previous session. Please join again if the lobby is open.',
        );
      } finally {
        setBusy(false);
      }
    },
    [api, applyReconnectSnapshot, setSearchParams],
  );

  // Automatically restore an active student session after a page refresh when ?matchId= matches
  useEffect(() => {
    if (autoResumeAttemptedRef.current || joined) return;
    if (initialMatchParam && initialSessionLookup.status === 'valid') {
      autoResumeAttemptedRef.current = true;
      void resumeSession(initialSessionLookup.session);
    }
  }, [initialMatchParam, initialSessionLookup, joined, resumeSession]);

  function handleResumeSavedSession() {
    if (!savedSession) return;
    void resumeSession(savedSession);
  }

  function toggleReady() {
    if (!joined || realtime.status !== 'connected') return;
    const nextReady = !isReady;
    const sent = realtime.send({
      protocolVersion: '1.0',
      messageId: createId(),
      matchId: joined.matchId,
      type: 'player.ready',
      ready: nextReady,
    });
    if (sent) {
      setIsReady(nextReady);
      soundEffects.select(soundEnabled);
    }
  }

  async function handleSwitchMyTeam(nextTeamId: 'A' | 'B') {
    if (!joined || switchingTeam) return;
    setSwitchingTeam(true);
    setAnswerError('');
    try {
      const tokenPayload =
        credential?.type === 'reconnect'
          ? { reconnectToken: credential.token }
          : credential?.type === 'session'
            ? { sessionToken: credential.token }
            : savedSession?.reconnectToken
              ? { reconnectToken: savedSession.reconnectToken }
              : { sessionToken: joined.sessionToken };
      const res = await api.switchMyTeam(joined.matchId, {
        ...tokenPayload,
        teamId: nextTeamId,
      });
      setJoined((cur) => (cur ? { ...cur, teamId: res.teamId } : cur));
      setParticipants((cur) =>
        cur.map((p) => (p.participantId === joined.participantId ? { ...p, teamId: res.teamId } : p)),
      );
      if (savedSession) {
        saveStudentSession({ ...savedSession, teamId: res.teamId });
      }
      soundEffects.accepted(soundEnabled);
    } catch (err) {
      setAnswerError(
        err instanceof ApiClientError ? err.message : 'Could not switch teams right now.',
      );
    } finally {
      setSwitchingTeam(false);
    }
  }

  function leaveArena() {
    realtime.disconnect();
    if (joined) clearStudentSession(joined.matchId);
    setJoined(null);
    setSavedSession(null);
    setCredential(null);
    setQuestion(null);
    setQuizQuestions([]);
    setSavedAnswers({});
    setAccepted(null);
    setLeaderboard([]);
    setParticipants([]);
    setTugState(null);
    setMyParticipant(null);
    setIsReady(false);
    setParticipantCompleted(false);
    setFinishDialogOpen(false);
    setLastFeedback(null);
    setFatalSessionBanner(null);
    setIsDeadlineExpired(false);
    setServerAllowAnswerChange(undefined);
    setMyDetailedResults(null);
    setBlankAnswerText('');
  }

  const answeredIdsSet = useMemo(() => new Set(Object.keys(savedAnswers)), [savedAnswers]);
  const answeredCount = answeredIdsSet.size;
  const globalPublished = Boolean(
    myDetailedResults?.globalPublished ?? resultsPublished,
  );
  const myRank = globalPublished
    ? leaderboard.find((e) => e.participantId === joined?.participantId)
    : undefined;
  const resolvedRankNumber = globalPublished
    ? (myDetailedResults?.myResult?.rank ?? myRank?.rank ?? null)
    : null;
  const activeStepDisplay =
    gameType === 'TUG_OF_WAR'
      ? tugStep
      : isWholeQuizLive
        ? currentStepIndex + 1
        : questionIndex + 1;

  return (
    <AppShell>
      <div className="mx-auto max-w-5xl min-w-0">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <Link
            to="/"
            className="inline-flex min-h-10 items-center gap-2 text-xs font-extrabold text-[#544C63] transition-colors hover:text-[#1D1628]"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Home
          </Link>
          {joined ? <ConnectionStatus state={mapConnectionHealth(realtime.status)} /> : null}
        </div>

        {!joined ? (
          <ParticipantEntryView
            effectiveMode={effectiveEntryMode}
            onSelectMode={handleSelectEntryMode}
            matchId={matchId}
            onMatchIdChange={(val) => {
              setMatchId(val);
              setStudentVerification(null);
            }}
            displayName={displayName}
            onDisplayNameChange={setDisplayName}
            studentId={studentId}
            onStudentIdChange={(value) => {
              setStudentId(value.toUpperCase());
              setStudentVerification(null);
            }}
            manualRollNumber={manualRollNumber}
            onManualRollNumberChange={setManualRollNumber}
            manualBranch={manualBranch}
            onManualBranchChange={setManualBranch}
            manualSection={manualSection}
            onManualSectionChange={setManualSection}
            teamId={teamId}
            onTeamIdChange={(nextTeam) => {
              setTeamId(nextTeam);
              setTeamPromptNotice('');
            }}
            previewMatch={previewMatch}
            checkingMatch={checkingMatch}
            onCheckMatch={() => void lookupMatch(matchId)}
            verifyingStudent={verifyingStudent}
            studentVerification={studentVerification}
            onVerifyStudent={() => void handleVerifyStudent()}
            onResetVerification={() => {
              setStudentVerification(null);
              setDisplayName('');
              setError('');
            }}
            savedSession={savedSession}
            onResumeSavedSession={() => void handleResumeSavedSession()}
            onDismissSavedSession={() => {
              if (!savedSession) return;
              clearStudentSession(savedSession.matchId);
              setSavedSession(null);
            }}
            busy={busy}
            error={error}
            teamPromptNotice={teamPromptNotice}
            onSubmit={handleJoin}
          />
        ) : (
          /* ================= ACTIVE PARTICIPANT ARENA ================= */
          <div className="space-y-6">
            {/* Match Context Header */}
            <section className="tactile-card flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-white px-5 py-5 sm:px-7">
              <div className="min-w-0 flex-1">
                {gameType ? <MatchTypeBadge gameType={gameType} mode={gameMode} /> : null}
                <h1 className="mt-2 truncate font-display text-2xl font-black text-[#1D1628] sm:text-3xl">
                  {matchTitle}
                </h1>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-[#544C63]">
                  <span className="font-extrabold text-[#1D1628]">{displayName}</span>
                  {joined.teamId ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className="font-extrabold"
                        style={{ color: getTeamIdentity(joined.teamId, lobbyMeta).color }}
                      >
                        {getTeamIdentity(joined.teamId, lobbyMeta).fullLabel}
                      </span>
                    </>
                  ) : null}
                  {joined.identityVerified ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-extrabold text-[#1FA971]">ID Verified ✓</span>
                    </>
                  ) : null}
                  <span aria-hidden="true">·</span>
                  <span className="font-mono font-bold text-[#1D1628]">{joined.matchId}</span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="rounded-xl border-2 border-[#1D1628] bg-[#FAF8F2] px-3 py-1.5 text-right font-mono tabular-nums">
                  <p className="text-[10px] font-bold text-[#544C63] uppercase">Status</p>
                  <p className="text-xs font-black text-[#1D1628]">
                    {formatMatchStatus(matchStatus)}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={leaveArena}
                  leftIcon={<LogOut className="h-4 w-4" />}
                >
                  Leave
                </Button>
              </div>
            </section>

            {/* Fatal Session / Reconnection Alert Banner */}
            {fatalSessionBanner ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#1D1628] bg-[#FDE5E4] px-5 py-4 text-sm font-bold text-[#B32624]"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{fatalSessionBanner}</span>
                </div>
                <Button size="sm" variant="secondary" onClick={leaveArena}>
                  Back to Join Screen
                </Button>
              </div>
            ) : realtime.status === 'reconnecting' || realtime.status === 'closed' ? (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#1D1628] bg-[#FFF0D6] px-5 py-3.5 text-sm font-bold text-[#1D1628]"
              >
                <span>
                  {realtime.status === 'reconnecting'
                    ? 'Wi-Fi blinked — reconnecting you right now…'
                    : 'Connection dropped. Sit tight — your answers are safe!'}
                </span>
              </div>
            ) : null}

            {/* WAITING ROOM STATE */}
            {matchStatus === 'LOBBY' || matchStatus === 'CREATED' ? (
              <section className="tactile-card-lg rounded-3xl bg-white p-6 sm:p-9">
                <div className="mx-auto max-w-xl text-center">
                  <div className="flex justify-center">
                    <WaitingRoomMascot />
                  </div>
                  <h2 className="mt-5 font-display text-2xl font-black text-[#1D1628] sm:text-3xl">
                    Hang tight, you&apos;re in!
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed font-medium text-[#544C63]">
                    Keep this tab open on your phone. The host will kick off the match once the
                    hall is ready!
                  </p>

                  {lobbyMeta.announcement ? (
                    <div className="mt-4 flex items-center justify-center gap-2 rounded-2xl border border-[#0F4C5C]/30 bg-[#E6F4F5] px-4 py-3 text-xs font-bold text-[#0B3B3C]">
                      <Megaphone className="h-4 w-4 shrink-0 text-[#0F4C5C]" />
                      <span>{lobbyMeta.announcement}</span>
                    </div>
                  ) : null}

                  {lobbyMeta.lobbyLocked ? (
                    <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[#F59E0B]/40 bg-[#FEF3C7] px-3.5 py-1 text-[11px] font-bold text-[#92400E]">
                      <Lock className="h-3.5 w-3.5" />
                      Waiting room locked by host
                    </div>
                  ) : null}

                  <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-xs font-bold text-[#1D1628] tabular-nums">
                    <span className="rounded-full border-2 border-[#1D1628] bg-[#FAF8F2] px-3.5 py-1.5">
                      Players here: <strong>{Math.max(participants.length, 1)}</strong>
                    </span>
                    <span className="rounded-full border-2 border-[#1D1628] bg-[#FFF0D6] px-3.5 py-1.5">
                      Questions: <strong>{questionCount}</strong>
                    </span>
                    {gameType === 'LIVE_QUIZ' && (
                      <span className="rounded-full border-2 border-[#1D1628] bg-[#EDE6FF] px-3.5 py-1.5">
                        Timer:{' '}
                        <strong>
                          {timerMode === 'WHOLE_QUIZ' ? 'Whole-Quiz' : 'Per-Question'}
                        </strong>
                      </span>
                    )}
                  </div>

                  <div className="mt-7 flex flex-wrap justify-center gap-3">
                    <Button
                      size="lg"
                      variant={isReady ? 'emerald' : 'primary'}
                      disabled={realtime.status !== 'connected'}
                      onClick={toggleReady}
                      leftIcon={<CheckCircle2 className="h-4 w-4" />}
                    >
                      {isReady ? "I'm Ready! ✓" : "Tap When You're Ready"}
                    </Button>
                    {gameType === 'TUG_OF_WAR' &&
                      joined.teamId &&
                      lobbyMeta.allowTeamSwitch !== false && (
                        <Button
                          size="lg"
                          variant="secondary"
                          loading={switchingTeam}
                          disabled={switchingTeam}
                          onClick={() => void handleSwitchMyTeam(joined.teamId === 'A' ? 'B' : 'A')}
                          leftIcon={<ArrowLeftRight className="h-4 w-4" />}
                        >
                          Switch to {getTeamIdentity(joined.teamId === 'A' ? 'B' : 'A', lobbyMeta).name}
                        </Button>
                      )}
                  </div>
                  {answerError ? (
                    <p role="alert" className="mt-3 text-xs font-bold text-[#B32624]">
                      {answerError}
                    </p>
                  ) : null}
                </div>

                {/* Live Lobby Roster */}
                {participants.length > 0 && (
                  <div className="mt-8 border-t-2 border-dashed border-[#DFD8C8] pt-6">
                    <p className="mb-3 text-xs font-extrabold tracking-wider text-[#544C63] uppercase">
                      In the room right now ({participants.length})
                    </p>
                    <div className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-3">
                      {participants.map((p) => (
                        <div
                          key={p.participantId}
                          className={[
                            'flex items-center justify-between gap-2 rounded-xl border-2 border-[#1D1628] px-3.5 py-2.5 text-xs',
                            p.participantId === joined.participantId
                              ? 'bg-[#EDE6FF] font-bold text-[#1D1628]'
                              : 'bg-[#FAF8F2] text-[#1D1628]',
                          ].join(' ')}
                        >
                          <span className="truncate font-bold">
                            {p.displayName}
                            {p.participantId === joined.participantId ? ' (You)' : ''}
                          </span>
                          <span className="ml-2 shrink-0 text-[11px] font-extrabold">
                            {p.teamId ? (
                              <span
                                className="font-bold"
                                style={{ color: getTeamIdentity(p.teamId, lobbyMeta).color }}
                              >
                                {getTeamIdentity(p.teamId, lobbyMeta).name}
                              </span>
                            ) : p.connected ? (
                              <span className="text-[#1FA971]">Online</span>
                            ) : (
                              <span className="text-[#544C63]">Offline</span>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Waiting-Room Realistic Rope & Avatar Lineup for Tug of War */}
                {gameType === 'TUG_OF_WAR' && (
                  <div className="mt-6">
                    <TugOfWarRope3D
                      tugState={
                        tugState ?? {
                          teams: {
                            A: {
                              teamId: 'A',
                              playerCount: participants.filter((p) => p.teamId === 'A').length,
                              finishedCount: 0,
                              totalScoreMilli: 0,
                              aggregateAnswerTimeMs: 0,
                              totalCorrect: 0,
                              totalWrong: 0,
                              totalUnanswered: 0,
                              stepsCompleted: 0,
                            },
                            B: {
                              teamId: 'B',
                              playerCount: participants.filter((p) => p.teamId === 'B').length,
                              finishedCount: 0,
                              totalScoreMilli: 0,
                              aggregateAnswerTimeMs: 0,
                              totalCorrect: 0,
                              totalWrong: 0,
                              totalUnanswered: 0,
                              stepsCompleted: 0,
                            },
                          },
                          leadingTeamId: 'TIE',
                          ropePosition: 0,
                          ropeRange: { min: -100, center: 0, max: 100 },
                        }
                      }
                      participants={participants}
                      myParticipantId={joined.participantId}
                      matchStatus={matchStatus}
                      reducedMotion={reducedMotion}
                      customTeams={lobbyMeta}
                    />
                  </div>
                )}
              </section>
            ) : (
              /* ================= LIVE / PAUSED / COMPLETED ARENA ================= */
              <div className="space-y-6">
                {/* Compact Telemetry Strip — Per-Question Live Quiz hides live stats/counts/scores during play */}
                {!(
                  isIndependentLiveQuiz &&
                  !isWholeQuizLive &&
                  matchStatus === 'IN_PROGRESS' &&
                  !participantCompleted
                ) ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <StatTile
                      label={gameType === 'TUG_OF_WAR' ? 'Progress' : 'Question'}
                      value={
                        questionCount
                          ? `${Math.min(activeStepDisplay, questionCount)} / ${questionCount}`
                          : '—'
                      }
                    />
                    <StatTile
                      label={(isIndependentLiveQuiz || gameType === 'TUG_OF_WAR') && !globalPublished ? 'Answered' : 'Your Rank'}
                      value={
                        (isIndependentLiveQuiz || gameType === 'TUG_OF_WAR') && !globalPublished
                          ? `${answeredCount} / ${questionCount || '—'}`
                          : resolvedRankNumber
                            ? `#${resolvedRankNumber}`
                            : '—'
                      }
                    />
                    <StatTile
                      label="Your Score"
                      value={
                        (myParticipant?.scoreMilli ?? myDetailedResults?.myResult?.scoreMilli) !== null &&
                        (myParticipant?.scoreMilli ?? myDetailedResults?.myResult?.scoreMilli) !== undefined
                          ? `${formatScoreMilli(myParticipant?.scoreMilli ?? myDetailedResults?.myResult?.scoreMilli)} pts`
                          : participantCompleted
                            ? 'Calculating…'
                            : 'On finish'
                      }
                    />
                    <StatTile
                      label="Time Used"
                      value={formatDurationMs(
                        myParticipant?.totalAnswerTimeMs ?? myDetailedResults?.myResult?.totalAnswerTimeMs,
                      )}
                    />
                  </div>
                ) : (
                  <div className="tactile-card flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white px-5 py-3 text-xs font-bold text-[#1D1628]">
                    <span>
                      Question{' '}
                      <span className="font-mono text-[#0F4C5C] tabular-nums">
                        {Math.min(activeStepDisplay, questionCount || activeStepDisplay)}
                        {questionCount ? ` of ${questionCount}` : ''}
                      </span>
                    </span>
                    <span className="text-[11px] font-semibold text-[#544C63]">
                      Sequential Timed Mode · Answers lock on click
                    </span>
                  </div>
                )}

                {/* Live Tug of War Rope Arena */}
                {gameType === 'TUG_OF_WAR' && tugState ? (
                  <TugOfWarRope3D
                    tugState={tugState}
                    participants={participants}
                    myParticipantId={joined.participantId}
                    matchStatus={matchStatus}
                    reducedMotion={reducedMotion}
                    customTeams={lobbyMeta}
                  />
                ) : gameType === 'TUG_OF_WAR' && matchStatus === 'IN_PROGRESS' ? (
                  <div
                    role="status"
                    className="tactile-card flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#FFF0D6] px-5 py-3.5 text-xs font-bold text-[#1D1628]"
                  >
                    <span className="flex items-center gap-2">
                      <Swords className="h-4 w-4 shrink-0 text-[#D97706]" />
                      <span>
                        Watch the big screen for the live rope! Team totals unlock under{' '}
                        <strong>{formatRevealPolicy(revealPolicy)}</strong>.
                      </span>
                    </span>
                  </div>
                ) : null}

                {/* ACTIVE QUESTION PANEL */}
                {matchStatus === 'IN_PROGRESS' && question && !participantCompleted ? (
                  <div className="space-y-4">
                    <section
                      aria-label="Active question"
                      className="tactile-card-lg overflow-hidden rounded-3xl bg-white"
                    >
                      <StudentQuestionTimerHeader
                        questionLabel={
                          isWholeQuizLive
                            ? `Q${activeStepDisplay} of ${questionCount || quizQuestions.length} · Whole-Quiz`
                            : `Question ${activeStepDisplay}${questionCount ? ` of ${questionCount}` : ''}`
                        }
                        pointsSummary={
                          previewMatch?.scoringProfile === 'ACCURACY_ONLY'
                            ? `${question.basePoints} pts`
                            : previewMatch?.scoringProfile === 'ACCURACY_NEGATIVE'
                              ? `${question.basePoints} pts · negative marking`
                              : previewMatch?.scoringProfile === 'ACCURACY_PLUS_SPEED' ||
                                  previewMatch?.scoringProfile === 'OFFICIAL_PDF' ||
                                  (gameType === 'LIVE_QUIZ' && gameMode === 'COMPETITION')
                                ? `${question.basePoints} pts + speed bonus`
                                : `${question.basePoints} base pts`
                        }
                        deadlineAtMs={deadlineAtMs}
                        roundDurationSec={roundDurationSec}
                        active={matchStatus === 'IN_PROGRESS' && deadlineAtMs !== null}
                        playCountdownTicks={!accepted || isWholeQuizLive}
                        soundEnabled={soundEnabled}
                        reducedMotion={reducedMotion}
                        onExpired={handleDeadlineExpired}
                      />

                      <div className="px-5 pb-6 sm:px-8 sm:pb-8">
                        <h2 className="mt-6 font-display text-xl font-black leading-snug text-[#1D1628] sm:text-2xl lg:text-3xl">
                          {question.prompt}
                        </h2>

                        <div className="mt-7">
                          {(question.questionType ?? 'MULTIPLE_CHOICE') === 'EXACT_MATCH' ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                const trimmed = blankAnswerText.trim();
                                if (trimmed) submitAnswer(trimmed);
                              }}
                              className="space-y-4"
                            >
                              <div>
                                <label
                                  htmlFor="exact-match-input"
                                  className="mb-2 block text-xs font-extrabold text-[#1D1628]"
                                >
                                  Type Your Short Answer
                                </label>
                                <input
                                  id="exact-match-input"
                                  type="text"
                                  value={blankAnswerText}
                                  maxLength={256}
                                  disabled={
                                    (Boolean(accepted) && !allowAnswerChangeActive) ||
                                    submittingAnswer ||
                                    isDeadlineExpired ||
                                    realtime.status !== 'connected'
                                  }
                                  onChange={(e) => setBlankAnswerText(e.target.value)}
                                  placeholder="Type your answer here…"
                                  className="min-h-12 w-full box-border rounded-2xl border-2 border-[#1D1628] bg-[#FAF8F2] px-4 py-3 text-base font-bold text-[#1D1628] placeholder:text-[#544C63]/50 focus:border-[#6C3CE9] focus:outline-none disabled:opacity-65"
                                />
                              </div>
                              <Button
                                type="submit"
                                size="lg"
                                disabled={
                                  !blankAnswerText.trim() ||
                                  (Boolean(accepted) && !allowAnswerChangeActive) ||
                                  submittingAnswer ||
                                  isDeadlineExpired ||
                                  realtime.status !== 'connected'
                                }
                                loading={submittingAnswer}
                              >
                                {accepted && allowAnswerChangeActive ? 'Update Answer' : 'Lock In Answer'}
                              </Button>
                            </form>
                          ) : (
                            <div className="grid gap-3.5 sm:grid-cols-2">
                              {question.options.map((opt, idx) => {
                                const isSelected = selectedOption === opt.optionId;
                                const isLockedForOption = Boolean(accepted)
                                  ? !allowAnswerChangeActive ||
                                    accepted?.selectedOptionId === opt.optionId
                                  : false;
                                const tileTone =
                                  isSelected && accepted?.isCorrect === true
                                    ? 'answer-tile-correct'
                                    : isSelected && accepted?.isCorrect === false
                                      ? 'answer-tile-wrong'
                                      : isSelected
                                        ? 'answer-tile-selected'
                                        : '';

                                return (
                                  <button
                                    key={opt.optionId}
                                    type="button"
                                    disabled={
                                      isLockedForOption ||
                                      submittingAnswer ||
                                      isDeadlineExpired ||
                                      realtime.status !== 'connected'
                                    }
                                    onClick={() => {
                                      if (isWholeQuizLive) {
                                        setSelectedOption(opt.optionId);
                                        setAnswerError('');
                                        soundEffects.select(soundEnabled);
                                      } else {
                                        submitAnswer(opt.optionId);
                                      }
                                    }}
                                    className={[
                                      'answer-tile flex min-h-16 items-center gap-4 px-4 py-4 text-left text-sm font-bold sm:text-base cursor-pointer',
                                      'disabled:cursor-not-allowed disabled:opacity-65',
                                      tileTone,
                                    ].join(' ')}
                                  >
                                    <span
                                      className={[
                                        'grid h-10 w-10 shrink-0 place-items-center rounded-xl border-2 border-[#1D1628] font-mono text-sm font-black',
                                        isSelected
                                          ? 'bg-[#6C3CE9] text-white'
                                          : 'bg-[#FFF0D6] text-[#1D1628]',
                                      ].join(' ')}
                                    >
                                      {String.fromCharCode(65 + idx)}
                                    </span>
                                    <span className="min-w-0 break-words leading-snug">
                                      {opt.label}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* Submission Feedback + Finish My Attempt Bar */}
                        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t-2 border-dashed border-[#DFD8C8] pt-5">
                          <div className="min-w-0 flex-1">
                            {submittingAnswer ? (
                              <p role="status" className="text-xs font-extrabold text-[#6C3CE9]">
                                Sending your answer…
                              </p>
                            ) : accepted && lastFeedback ? (
                              <div
                                role="status"
                                className={[
                                  'inline-flex flex-wrap items-center gap-2 rounded-xl border-2 border-[#1D1628] px-3.5 py-2 text-xs font-bold',
                                  lastFeedback.tone === 'emerald'
                                    ? 'bg-[#DDF7EB] text-[#116944]'
                                    : lastFeedback.tone === 'rose'
                                      ? 'bg-[#FDE5E4] text-[#B32624]'
                                      : 'bg-[#EDE6FF] text-[#4E23C4]',
                                ].join(' ')}
                              >
                                <CheckCircle2 className="h-4 w-4 shrink-0" />
                                <span>
                                  {lastFeedback.text}
                                  {allowAnswerChangeActive
                                    ? ' You can switch your pick until the clock hits zero.'
                                    : ''}
                                </span>
                                <span className="font-mono opacity-80 tabular-nums">
                                  {formatDurationMs(accepted.answerDurationMs)}
                                </span>
                              </div>
                            ) : (
                              <p className="text-xs font-semibold text-[#544C63]">
                                {(question.questionType ?? 'MULTIPLE_CHOICE') === 'EXACT_MATCH'
                                  ? 'Type your answer above (capital letters and extra spaces don’t matter).'
                                  : `Tap an option (or press 1–${question.options.length} on a keyboard).`}
                                {isWholeQuizLive
                                  ? ' Jump between questions freely until the timer ends.'
                                  : isIndependentLiveQuiz
                                    ? ' Answering moves you right to the next question.'
                                    : ''}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {isWholeQuizLive && (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  disabled={submittingAnswer || isDeadlineExpired || currentStepIndex <= 0}
                                  onClick={() => navigateToQuestion(currentStepIndex - 1)}
                                >
                                  Previous
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  disabled={submittingAnswer || isDeadlineExpired || currentStepIndex <= 0}
                                  onClick={() => saveAndNavigateQuestion(currentStepIndex - 1)}
                                >
                                  Save &amp; Previous
                                </Button>
                                {(question.questionType ?? 'MULTIPLE_CHOICE') !== 'EXACT_MATCH' && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="emerald"
                                    loading={submittingAnswer}
                                    disabled={
                                      !selectedOption ||
                                      selectedOption === accepted?.selectedOptionId ||
                                      submittingAnswer ||
                                      isDeadlineExpired ||
                                      realtime.status !== 'connected'
                                    }
                                    leftIcon={<Save className="h-3.5 w-3.5" />}
                                    onClick={() => submitAnswer(selectedOption)}
                                  >
                                    {accepted ? 'Update Answer' : 'Save Answer'}
                                  </Button>
                                )}
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="primary"
                                  disabled={
                                    submittingAnswer ||
                                    isDeadlineExpired ||
                                    currentStepIndex >= quizQuestions.length - 1
                                  }
                                  onClick={() => saveAndNavigateQuestion(currentStepIndex + 1)}
                                >
                                  Save &amp; Next
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  disabled={
                                    submittingAnswer ||
                                    isDeadlineExpired ||
                                    currentStepIndex >= quizQuestions.length - 1
                                  }
                                  onClick={() => navigateToQuestion(currentStepIndex + 1)}
                                >
                                  Next
                                </Button>
                              </>
                            )}
                            {isWholeQuizLive && (
                              <Button
                                type="button"
                                size="sm"
                                variant="amber"
                                disabled={
                                  submittingAnswer ||
                                  finishingAttempt ||
                                  answeredCount < (questionCount || quizQuestions.length)
                                }
                                title={
                                  answeredCount < (questionCount || quizQuestions.length)
                                    ? `Save answers for all ${questionCount || quizQuestions.length} questions first`
                                    : 'Submit your completed quiz'
                                }
                                onClick={() => setFinishDialogOpen(true)}
                                leftIcon={<Flag className="h-3.5 w-3.5" />}
                              >
                                Submit Quiz ({answeredCount}/{questionCount || quizQuestions.length})
                              </Button>
                            )}
                          </div>
                        </div>

                        {answerError ? (
                          <p
                            role="alert"
                            className="mt-3 rounded-xl border-2 border-[#1D1628] bg-[#FDE5E4] px-4 py-3 text-xs font-bold text-[#B32624]"
                          >
                            {answerError}
                          </p>
                        ) : null}
                      </div>
                    </section>

                    {/* Whole-Quiz Timer Navigator */}
                    {isWholeQuizLive && quizQuestions.length > 1 && (
                      <LiveQuizNavigator
                        questions={quizQuestions}
                        currentIndex={currentStepIndex}
                        answeredQuestionIds={answeredIdsSet}
                        disabled={submittingAnswer || isDeadlineExpired}
                        onNavigate={saveAndNavigateQuestion}
                      />
                    )}
                  </div>
                ) : (
                  /* NON-ACTIVE / WAITING / PAUSED / COMPLETED PANEL */
                  <section className="tactile-card rounded-3xl bg-white p-8 text-center sm:p-10">
                    <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border-2 border-[#1D1628] bg-[#FFF0D6] text-[#1D1628] shadow-[3px_3px_0px_#1D1628]">
                      {matchStatus === 'COMPLETED' ? (
                        <Crown className="h-7 w-7 text-[#F5B700]" />
                      ) : matchStatus === 'PAUSED' ? (
                        <PauseCircle className="h-7 w-7 text-[#6C3CE9]" />
                      ) : (
                        <Trophy className="h-7 w-7 text-[#6C3CE9]" />
                      )}
                    </div>
                    <h2 className="mt-4 font-display text-2xl font-black text-[#1D1628]">
                      {matchStatus === 'COMPLETED'
                        ? 'Match Wrapped Up!'
                        : matchStatus === 'CANCELLED'
                          ? 'Match Cancelled'
                          : matchStatus === 'PAUSED'
                            ? 'Quick Timeout!'
                            : matchStatus === 'INTERRUPTED'
                              ? 'Match Paused for a Sec'
                              : participantCompleted
                                ? 'All Done!'
                                : 'Get Ready…'}
                    </h2>
                    <p className="mx-auto mt-2.5 max-w-md text-sm leading-relaxed font-medium text-[#544C63]">
                      {matchStatus === 'COMPLETED'
                        ? globalPublished
                          ? 'The host revealed the official winners and scoreboard below!'
                          : 'Check your personal scorecard below. Hall rankings appear once the host hits reveal!'
                        : matchStatus === 'PAUSED'
                          ? 'Your clock is safely frozen. Hang tight until the host resumes.'
                          : matchStatus === 'INTERRUPTED'
                            ? interruptedReason ||
                              'The host is checking something quick and will resume shortly.'
                            : participantCompleted
                              ? gameType === 'TUG_OF_WAR'
                                ? 'You answered all your questions! Watch the rope above as your teammates finish up.'
                                : 'Your answers are locked in! Check your personal breakdown below while everyone else finishes.'
                              : 'Stay on this screen—the host is about to start.'}
                    </p>
                  </section>
                )}

                {/* Tug of War Win / Loss Celebration + Motivational Quotes */}
                {gameType === 'TUG_OF_WAR' && globalPublished && tugState && joined.teamId && (
                  (() => {
                    const isTie = tugState.leadingTeamId === 'TIE';
                    const won = tugState.leadingTeamId === joined.teamId;
                    const myTeamMeta = getTeamIdentity(joined.teamId, lobbyMeta);
                    const winTeamMeta = isTie
                      ? null
                      : getTeamIdentity(tugState.leadingTeamId as 'A' | 'B', lobbyMeta);
                    const quote = TUG_LOSS_QUOTES[lossQuoteIndex % TUG_LOSS_QUOTES.length];

                    if (won) {
                      return (
                        <section
                          role="status"
                          className="rounded-3xl border-2 border-[#D97706] bg-gradient-to-br from-[#FEF3C7] via-[#FDE68A]/70 to-[#DDF7EB] p-6 shadow-md"
                        >
                          <div className="flex flex-wrap items-center gap-4">
                            <div
                              className={`grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[#D97706] text-white ${!reducedMotion ? 'animate-bounce' : ''}`}
                            >
                              <Trophy className="h-7 w-7" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#92400E]">
                                <Sparkles className="h-3.5 w-3.5" /> Official Squad Victory
                              </p>
                              <h3 className="mt-1 font-display text-2xl font-black text-[#78350F]">
                                You Won! Congratulations, {myTeamMeta.name}!
                              </h3>
                              <p className="mt-1 text-xs font-semibold text-[#78350F]">
                                Your squad pulled the rope home with{' '}
                                <strong>{formatScoreMilli(tugState.teams[joined.teamId].totalScoreMilli)} pts</strong>!
                              </p>
                            </div>
                          </div>
                        </section>
                      );
                    }

                    if (isTie) {
                      return (
                        <section
                          role="status"
                          className="rounded-3xl border-2 border-[#0F4C5C] bg-[#E6F4F5] p-6"
                        >
                          <h3 className="font-display text-xl font-black text-[#0B3B3C]">
                            Honors Even — Dead Heat Tie!
                          </h3>
                          <p className="mt-1 text-xs font-semibold text-[#544C63]">
                            Both squads finished dead locked on score and aggregate answer time.
                          </p>
                        </section>
                      );
                    }

                    return (
                      <section
                        role="status"
                        className="rounded-3xl border-2 border-[#0F4C5C]/40 bg-gradient-to-br from-[#F0F9FF] via-[#FFFBEB] to-[#FEF3C7]/70 p-6 shadow-sm"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div className="flex items-start gap-4">
                            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#0F4C5C] text-[#FBBF24]">
                              <Flame className="h-6 w-6" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-extrabold uppercase tracking-wider text-[#0F4C5C]">
                                {winTeamMeta?.name} Took This Match
                              </p>
                              <h3 className="mt-1 font-display text-xl font-black text-[#1D1628]">
                                You Lost This Round — Keep Pushing!
                              </h3>
                              <blockquote className="mt-2 rounded-xl border border-[#DFD8C8] bg-white/90 px-4 py-2.5 text-xs font-bold italic text-[#0B3B3C]">
                                &ldquo;{quote}&rdquo;
                              </blockquote>
                            </div>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => setLossQuoteIndex((i) => (i + 1) % TUG_LOSS_QUOTES.length)}
                          >
                            Next Quote
                          </Button>
                        </div>
                      </section>
                    );
                  })()
                )}

                {/* Individual Score + Own Question-by-Question Review + Top 10 Leaderboard (ALL Modes) */}
                {(matchStatus === 'COMPLETED' || participantCompleted) && (
                  <IndividualResultsView
                    results={myDetailedResults}
                    loading={loadingMyResults}
                    fallbackDisplayName={displayName}
                    fallbackStudentId={joined.studentId ?? studentId}
                    myParticipantId={joined.participantId}
                    liveLeaderboard={leaderboard}
                    reducedMotion={reducedMotion}
                    onRefresh={() => void fetchMyDetailedResults()}
                  />
                )}
              </div>
            )}

            {realtime.error ? (
              <div
                role="alert"
                className="flex items-center gap-2.5 rounded-xl border-2 border-[#1D1628] bg-[#FDE5E4] px-4 py-3 text-xs font-bold text-[#B32624]"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{realtime.error}</span>
              </div>
            ) : null}

            <FinishAttemptDialog
              open={finishDialogOpen}
              answeredCount={answeredCount}
              totalQuestions={questionCount || quizQuestions.length}
              loading={finishingAttempt}
              onCancel={() => setFinishDialogOpen(false)}
              onConfirm={() => void handleConfirmFinishAttempt()}
            />
          </div>
        )}
      </div>
    </AppShell>
  );
}

function StatTile({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="tactile-card rounded-2xl bg-white px-4 py-3.5">
      <p className="text-xs font-bold text-[#544C63]">{label}</p>
      <p className="mt-1.5 font-mono text-lg font-black text-[#1D1628] tabular-nums">{value}</p>
    </div>
  );
}
