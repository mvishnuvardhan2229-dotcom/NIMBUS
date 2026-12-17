import {
  Award,
  CheckCircle2,
  Clock3,
  Crown,
  Lock,
  Medal,
  Printer,
  RefreshCw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ParticipantMyResultsResponse } from '../../contracts/api';
import type { LeaderboardEntry } from '../../contracts/ws';
import { formatDurationMs, formatScoreMilli } from '../../lib/match-rules';
import { Button } from '../ui/Button';
import { LeaderboardTable } from './LeaderboardTable';
import { WinnersPodium } from './WinnersPodium';

export interface IndividualResultsViewProps {
  readonly results: ParticipantMyResultsResponse | null;
  readonly loading: boolean;
  readonly fallbackDisplayName: string;
  readonly fallbackStudentId?: string;
  readonly myParticipantId: string;
  readonly liveLeaderboard: readonly LeaderboardEntry[];
  readonly reducedMotion?: boolean;
  readonly onRefresh: () => void;
}

function formatFinishReason(reason?: string | null): { label: string; mode: 'Manual' | 'Automatic' } | null {
  switch (reason) {
    case 'COMPLETED_ALL':
    case 'MANUAL_FINISH':
      return { label: reason === 'COMPLETED_ALL' ? 'Completed all questions' : 'Submitted manually', mode: 'Manual' };
    case 'TIMER_EXPIRED':
      return { label: 'Submitted on timer expiry', mode: 'Automatic' };
    case 'MATCH_ENDED':
      return { label: 'Finalized by host', mode: 'Automatic' };
    default:
      return null;
  }
}

function formatMmSs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '00:00';
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

const RANK_CELEBRATION_THEMES = {
  1: {
    place: '1st Place',
    gradient: 'from-[#FEF3C7] via-[#FDE68A] to-[#F59E0B]/30',
    border: 'border-[#D97706]',
    badgeBg: 'bg-[#F59E0B] text-white',
    textColor: 'text-[#78350F]',
    icon: Crown,
  },
  2: {
    place: '2nd Place',
    gradient: 'from-[#F8FAFC] via-[#E2E8F0] to-[#CBD5E1]/60',
    border: 'border-[#64748B]',
    badgeBg: 'bg-[#64748B] text-white',
    textColor: 'text-[#1E293B]',
    icon: Medal,
  },
  3: {
    place: '3rd Place',
    gradient: 'from-[#FFF7ED] via-[#FED7AA] to-[#EA580C]/25',
    border: 'border-[#C2410C]',
    badgeBg: 'bg-[#C2410C] text-white',
    textColor: 'text-[#7C2D12]',
    icon: Award,
  },
} as const;

export function IndividualResultsView({
  results,
  loading,
  fallbackDisplayName,
  fallbackStudentId,
  myParticipantId,
  liveLeaderboard,
  reducedMotion = false,
  onRefresh,
}: IndividualResultsViewProps) {
  const myResult = results?.myResult ?? null;
  const globalPublished = Boolean(results?.globalPublished ?? results?.resultsPublished);
  const resolvedLeaderboard = (
    globalPublished
      ? results?.leaderboard && results.leaderboard.length > 0
        ? results.leaderboard
        : liveLeaderboard
      : []
  ).slice(0, 10);
  const resolvedTopThree = globalPublished
    ? results?.topThree && results.topThree.length > 0
      ? results.topThree
      : results?.winners ?? []
    : [];

  const myRank = globalPublished ? (myResult?.rank ?? null) : null;
  const [showRankCelebration, setShowRankCelebration] = useState(false);

  // Trigger Top-3 celebration at most ONCE per published match & participant
  useEffect(() => {
    if (!globalPublished || !results?.matchId || !myParticipantId) return;
    if (myRank !== 1 && myRank !== 2 && myRank !== 3) return;
    const storageKey = `nimbus.celebrated.${results.matchId}.${myParticipantId}`;
    try {
      if (window.localStorage.getItem(storageKey)) {
        return;
      }
      window.localStorage.setItem(storageKey, String(Date.now()));
      setShowRankCelebration(true);
    } catch {
      setShowRankCelebration(true);
    }
  }, [globalPublished, myParticipantId, myRank, results?.matchId]);

  const correctCount = myResult?.correctCount ?? 0;
  const wrongCount = myResult?.wrongCount ?? 0;
  const unansweredCount = myResult?.unansweredCount ?? 0;
  const attemptedCount = myResult?.attemptedCount ?? correctCount + wrongCount;
  const totalQuestionsCount =
    results?.review && results.review.length > 0
      ? results.review.length
      : attemptedCount + unansweredCount;

  const computedMaxMilli =
    results?.maxPossibleScoreMilli && results.maxPossibleScoreMilli > 0
      ? results.maxPossibleScoreMilli
      : (results?.review ?? []).reduce((sum, item) => sum + (item.basePoints ?? 10) * 1000, 0);

  const scorePct =
    myResult?.scoreMilli !== null &&
    myResult?.scoreMilli !== undefined &&
    computedMaxMilli > 0
      ? Math.max(0, (myResult.scoreMilli / computedMaxMilli) * 100).toFixed(1)
      : null;

  const finishMeta = formatFinishReason(myResult?.finishReason);
  const activeCelebration =
    showRankCelebration && (myRank === 1 || myRank === 2 || myRank === 3)
      ? RANK_CELEBRATION_THEMES[myRank]
      : null;

  return (
    <div className="space-y-6">
      {/* Personalized One-Time Top 3 Celebration */}
      {activeCelebration && (
        <section
          role="status"
          aria-live="polite"
          className={[
            'relative overflow-hidden rounded-3xl border-2 bg-gradient-to-br p-6 shadow-md',
            activeCelebration.border,
            activeCelebration.gradient,
            !reducedMotion ? 'transition-all duration-500' : '',
          ].join(' ')}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div
                className={[
                  'grid h-14 w-14 shrink-0 place-items-center rounded-2xl shadow-sm',
                  activeCelebration.badgeBg,
                  !reducedMotion ? 'animate-bounce' : '',
                ].join(' ')}
              >
                <activeCelebration.icon className="h-7 w-7" />
              </div>
              <div>
                <p className={`inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider ${activeCelebration.textColor}`}>
                  <Sparkles className="h-3.5 w-3.5" />
                  Official Podium Finish
                </p>
                <h3 className={`mt-1 font-display text-xl font-black sm:text-2xl ${activeCelebration.textColor}`}>
                  Congratulations! You secured {activeCelebration.place}
                </h3>
                <p className={`mt-0.5 text-xs font-semibold ${activeCelebration.textColor} opacity-85`}>
                  {myResult?.displayName || fallbackDisplayName} · {formatScoreMilli(myResult?.scoreMilli)} pts
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setShowRankCelebration(false)}
              className="print:hidden"
            >
              Dismiss
            </Button>
          </div>
        </section>
      )}

      {/* Top 3 Winners Podium — STRICTLY only after Admin publishes global results */}
      {globalPublished && resolvedTopThree.length > 0 && (
        <WinnersPodium
          winners={resolvedTopThree}
          myParticipantId={myParticipantId}
          reducedMotion={reducedMotion}
        />
      )}

      {/* Individual Performance Card */}
      <section className="tactile-card rounded-3xl bg-white p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <span className="inline-block rounded-full border border-[#0F4C5C]/25 bg-[#E6F4F5] px-3 py-0.5 text-xs font-extrabold text-[#0B3B3C]">
              Official Quiz Performance Report
            </span>
            <h3 className="mt-2 font-display text-2xl font-black text-[#1D1628]">
              {myResult?.displayName || fallbackDisplayName}
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-[#544C63]">
              {(myResult?.studentId || fallbackStudentId) && (
                <span className="font-mono font-bold text-[#1D1628]">
                  ID: {myResult?.studentId || fallbackStudentId}
                </span>
              )}
              {finishMeta && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Submission: <strong className="text-[#1D1628]">{finishMeta.mode}</strong> ({finishMeta.label})
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {results?.revealed && myResult && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => window.print()}
                leftIcon={<Printer className="h-3.5 w-3.5" />}
              >
                Print / PDF Report
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              loading={loading}
              onClick={onRefresh}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              Refresh Results
            </Button>
          </div>
        </div>

        {results?.revealed && myResult ? (
          <div className="mt-6 space-y-6">
            {/* Complete Individual Performance Metrics */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-4">
              <div className="rounded-2xl border border-[#0F4C5C]/25 bg-[#E6F4F5] p-3.5">
                <p className="text-[11px] font-bold text-[#0F4C5C]">Marks Obtained</p>
                <p className="mt-1 font-mono text-xl font-black text-[#1D1628] tabular-nums">
                  {formatScoreMilli(myResult.scoreMilli)}
                  {computedMaxMilli > 0 && (
                    <span className="text-xs font-bold text-[#544C63]">
                      {' '}/ {formatScoreMilli(computedMaxMilli)}
                    </span>
                  )}
                </p>
              </div>
              <div className="rounded-2xl border border-[#DFD8C8] bg-[#FAF8F2] p-3.5">
                <p className="text-[11px] font-bold text-[#544C63]">Percentage</p>
                <p className="mt-1 font-mono text-xl font-black text-[#0F4C5C] tabular-nums">
                  {scorePct !== null ? `${scorePct}%` : '—'}
                </p>
              </div>
              <div className="rounded-2xl border border-[#DFD8C8] bg-[#FAF8F2] p-3.5">
                <p className="text-[11px] font-bold text-[#544C63]">Questions</p>
                <p className="mt-1 font-mono text-base font-black text-[#1D1628] tabular-nums">
                  {attemptedCount}/{totalQuestionsCount} answered
                </p>
                <p className="text-[10px] font-semibold text-[#544C63]">
                  {unansweredCount} unanswered
                </p>
              </div>
              <div className="rounded-2xl border border-[#1FA971]/40 bg-[#DDF7EB] p-3.5">
                <p className="text-[11px] font-bold text-[#116944]">Right / Wrong</p>
                <p className="mt-1 font-mono text-lg font-black tabular-nums">
                  <span className="text-[#116944]">{correctCount}✓</span>
                  <span className="mx-1.5 text-[#544C63]">·</span>
                  <span className="text-[#B32624]">{wrongCount}✕</span>
                </p>
              </div>
              <div className="rounded-2xl border border-[#DFD8C8] bg-[#FAF8F2] p-3.5">
                <p className="text-[11px] font-bold text-[#544C63]">Submission Time</p>
                <p className="mt-1 font-mono text-base font-black text-[#1D1628] tabular-nums">
                  {formatMmSs(myResult.totalAnswerTimeMs)}
                </p>
              </div>
              <div className="rounded-2xl border border-[#DFD8C8] bg-[#FAF8F2] p-3.5">
                <p className="text-[11px] font-bold text-[#544C63]">
                  {globalPublished ? 'Final Rank' : 'Submission Type'}
                </p>
                {globalPublished && myResult.rank !== null ? (
                  <p className="mt-1 font-mono text-xl font-black text-[#0F4C5C] tabular-nums">
                    #{myResult.rank}
                    <span className="text-xs font-bold text-[#544C63]">
                      /{myResult.totalParticipants}
                    </span>
                  </p>
                ) : (
                  <p className="mt-1 text-sm font-black text-[#1D1628]">
                    {finishMeta?.mode ?? 'Finalized'}
                  </p>
                )}
              </div>
            </div>

            {/* Pre-Publish Privacy Notice */}
            {!globalPublished && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F59E0B]/40 bg-[#FEF3C7] px-4 py-3.5 text-xs font-semibold text-[#78350F]"
              >
                <div className="flex items-start gap-2.5">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
                  <span>
                    <strong>Rankings remain hidden until the host clicks Publish Results.</strong>{' '}
                    Other participants&apos; scores, ranks, and the Top 10 leaderboard unlock only after publication.
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold tabular-nums">
                  <Clock3 className="h-3.5 w-3.5" />
                  {formatDurationMs(myResult.totalAnswerTimeMs)}
                </span>
              </div>
            )}

            {/* Question-by-Question Review in Participant's Own Order */}
            {results.review.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-display text-base font-black text-[#1D1628]">
                    Question-by-Question Answer Review
                  </h4>
                  <span className="font-mono text-xs font-bold text-[#544C63] tabular-nums">
                    {results.review.length} questions (your quiz order)
                  </span>
                </div>

                {results.review.map((item, idx) => {
                  const wasUnanswered = item.selectedOptionId === null;
                  const exactMatchAccepted =
                    item.acceptedAnswers && item.acceptedAnswers.length > 0
                      ? item.acceptedAnswers.join(' | ')
                      : item.correctOptionId;

                  return (
                    <article
                      key={item.questionId}
                      className="rounded-2xl border border-[#DFD8C8] bg-[#FAF8F2] p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="rounded-lg border border-[#0F4C5C]/25 bg-white px-2 py-0.5 font-mono font-black text-[#0F4C5C]">
                          Q{idx + 1}
                        </span>
                        {results.answersRevealed && item.isCorrect !== undefined && (
                          <span
                            className={[
                              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-bold',
                              item.isCorrect
                                ? 'border-[#1FA971] bg-[#DDF7EB] text-[#116944]'
                                : wasUnanswered
                                  ? 'border-[#F59E0B] bg-[#FEF3C7] text-[#92400E]'
                                  : 'border-[#E64946] bg-[#FDE5E4] text-[#B32624]',
                            ].join(' ')}
                          >
                            {item.isCorrect ? (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            ) : (
                              <XCircle className="h-3.5 w-3.5" />
                            )}
                            {item.isCorrect
                              ? 'Correct'
                              : wasUnanswered
                                ? 'Unanswered'
                                : 'Incorrect'}
                            {item.scoreDeltaMilli !== undefined
                              ? ` (${item.scoreDeltaMilli >= 0 ? '+' : ''}${formatScoreMilli(item.scoreDeltaMilli)} pts)`
                              : ''}
                          </span>
                        )}
                      </div>

                      <p className="mt-2 text-sm font-bold text-[#1D1628]">{item.prompt}</p>

                      {item.questionType === 'MULTIPLE_CHOICE' && item.options.length > 0 ? (
                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
                          {item.options.map((opt, optIdx) => {
                            const isSelected = item.selectedOptionId === opt.optionId;
                            const isActualCorrect =
                              results.answersRevealed && item.correctOptionId === opt.optionId;
                            const isWrongPick = isSelected && results.answersRevealed && !isActualCorrect;
                            const rowClass = isActualCorrect
                              ? 'border-[#1FA971] bg-[#DDF7EB] text-[#116944]'
                              : isWrongPick
                                ? 'border-[#E64946] bg-[#FDE5E4] text-[#B32624]'
                                : isSelected
                                  ? 'border-[#0F4C5C] bg-[#E6F4F5] text-[#0B3B3C]'
                                  : 'border-[#DFD8C8] bg-white text-[#544C63]';

                            return (
                              <div
                                key={opt.optionId}
                                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 font-semibold ${rowClass}`}
                              >
                                <span className="min-w-0 break-words">
                                  <strong className="mr-1.5 font-mono">
                                    {String.fromCharCode(65 + optIdx)}.
                                  </strong>
                                  {opt.label}
                                </span>
                                <span className="shrink-0 text-[10px] font-extrabold uppercase">
                                  {isActualCorrect && isSelected
                                    ? 'Your Answer ✓'
                                    : isActualCorrect
                                      ? 'Correct Answer'
                                      : isWrongPick
                                        ? 'Your Answer ✕'
                                        : ''}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="mt-2.5 flex flex-wrap gap-3 text-xs">
                          <span
                            className={`rounded-xl border px-3 py-1.5 font-bold ${
                              wasUnanswered
                                ? 'border-[#F59E0B] bg-[#FEF3C7] text-[#92400E]'
                                : item.isCorrect
                                  ? 'border-[#1FA971] bg-[#DDF7EB] text-[#116944]'
                                  : 'border-[#E64946] bg-[#FDE5E4] text-[#B32624]'
                            }`}
                          >
                            Your entry: {item.selectedOptionId ?? 'Unanswered'}
                          </span>
                          {results.answersRevealed && exactMatchAccepted && (
                            <span className="rounded-xl border border-[#1FA971] bg-[#DDF7EB] px-3 py-1.5 font-bold text-[#116944]">
                              Accepted answer: {exactMatchAccepted}
                            </span>
                          )}
                        </div>
                      )}

                      {wasUnanswered && (
                        <p className="mt-2 text-[11px] font-semibold text-[#92400E]">
                          No answer was submitted for this question.
                        </p>
                      )}

                      {results.answersRevealed && item.explanation && (
                        <p className="mt-2.5 rounded-xl border border-[#DFD8C8] bg-white p-3 leading-relaxed text-[#544C63]">
                          {item.explanation}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <p className="mt-4 text-xs font-medium text-[#544C63]">
            {loading
              ? 'Loading your official scorecard…'
              : 'Your answers are saved. Click Refresh Results if your scorecard has not loaded yet.'}
          </p>
        )}
      </section>

      {/* Top 10 Global Leaderboard — STRICTLY only rendered after globalPublished === true */}
      {globalPublished && resolvedLeaderboard.length > 0 && (
        <LeaderboardTable
          entries={resolvedLeaderboard}
          myParticipantId={myParticipantId}
          title="Official Top 10 Leaderboard"
        />
      )}
    </div>
  );
}
