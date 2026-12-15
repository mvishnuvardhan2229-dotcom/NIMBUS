import { CheckCircle2, Clock3, Lock, RefreshCw, XCircle } from 'lucide-react';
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

function formatFinishReason(reason?: string | null): string | null {
  switch (reason) {
    case 'COMPLETED_ALL':
      return 'All questions completed';
    case 'MANUAL_FINISH':
      return 'Submitted early via Finish Attempt';
    case 'TIMER_EXPIRED':
      return 'Timer completed';
    case 'MATCH_ENDED':
      return 'Match ended by host';
    default:
      return null;
  }
}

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
  const resolvedLeaderboard = globalPublished
    ? (results?.leaderboard && results.leaderboard.length > 0
        ? results.leaderboard
        : liveLeaderboard)
    : [];
  const resolvedTopThree = globalPublished
    ? (results?.topThree && results.topThree.length > 0
        ? results.topThree
        : results?.winners ?? [])
    : [];

  const correctCount = myResult?.correctCount ?? 0;
  const wrongCount = myResult?.wrongCount ?? 0;
  const unansweredCount = myResult?.unansweredCount ?? 0;
  const attemptedCount = myResult?.attemptedCount ?? correctCount + wrongCount;
  const finishReasonLabel = formatFinishReason(myResult?.finishReason);

  return (
    <div className="space-y-6">
      {/* Top 3 Winners Podium — STRICTLY only after Admin publishes global results */}
      {globalPublished && resolvedTopThree.length > 0 && (
        <WinnersPodium
          winners={resolvedTopThree}
          myParticipantId={myParticipantId}
          reducedMotion={reducedMotion}
        />
      )}

      {/* Individual Performance Card — shown immediately upon personal attempt completion */}
      <section className="surface-panel rounded-3xl p-6 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-cyan-300">Individual Performance Report</p>
            <h3 className="mt-1 font-display text-2xl font-extrabold text-white">
              {myResult?.displayName || fallbackDisplayName}
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
              {(myResult?.studentId || fallbackStudentId) && (
                <span className="font-mono text-slate-200">
                  ID: {myResult?.studentId || fallbackStudentId}
                </span>
              )}
              {finishReasonLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{finishReasonLabel}</span>
                </>
              )}
            </div>
          </div>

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

        {results?.revealed && myResult ? (
          <div className="mt-6 space-y-6">
            {/* Key Individual Metrics */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-2xl border border-cyan-400/30 bg-cyan-500/8 p-3.5">
                <p className="text-[11px] text-slate-300">Total Marks</p>
                <p className="mt-1 font-mono text-xl font-extrabold text-cyan-200 tabular-nums">
                  {formatScoreMilli(myResult.scoreMilli)}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-800 bg-[#080d1d] p-3.5">
                <p className="text-[11px] text-slate-400">Attempted</p>
                <p className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
                  {attemptedCount}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-800 bg-[#080d1d] p-3.5">
                <p className="text-[11px] text-slate-400">Correct</p>
                <p className="mt-1 font-mono text-xl font-bold text-emerald-300 tabular-nums">
                  {correctCount}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-800 bg-[#080d1d] p-3.5">
                <p className="text-[11px] text-slate-400">Wrong</p>
                <p className="mt-1 font-mono text-xl font-bold text-rose-300 tabular-nums">
                  {wrongCount}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-800 bg-[#080d1d] p-3.5">
                <p className="text-[11px] text-slate-400">Unanswered</p>
                <p className="mt-1 font-mono text-xl font-bold text-amber-300 tabular-nums">
                  {unansweredCount}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-800 bg-[#080d1d] p-3.5">
                <p className="text-[11px] text-slate-400">
                  {globalPublished ? 'Official Rank' : 'Answer Time'}
                </p>
                {globalPublished && myResult.rank !== null ? (
                  <p className="mt-1 font-mono text-xl font-bold text-amber-200 tabular-nums">
                    #{myResult.rank}
                    <span className="text-xs font-normal text-slate-400">
                      /{myResult.totalParticipants}
                    </span>
                  </p>
                ) : (
                  <p className="mt-1 font-mono text-lg font-bold text-white tabular-nums">
                    {formatDurationMs(myResult.totalAnswerTimeMs)}
                  </p>
                )}
              </div>
            </div>

            {/* Pre-Publish Privacy Notice */}
            {!globalPublished && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-700/80 bg-[#070d1c] px-4 py-3.5 text-xs text-slate-300"
              >
                <div className="flex items-start gap-2.5">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
                  <span>
                    <strong className="text-white">Global rankings are private until published.</strong>{' '}
                    Your official rank, Top 3 winners podium, and full leaderboard will appear here
                    automatically once the host publishes results.
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-400 tabular-nums">
                  <Clock3 className="h-3.5 w-3.5" />
                  Time: {formatDurationMs(myResult.totalAnswerTimeMs)}
                </span>
              </div>
            )}

            {/* Question-by-Question Review */}
            {results.review.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-display text-sm font-bold text-white">
                    Question-by-Question Review
                  </h4>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {results.review.length} questions
                  </span>
                </div>

                {results.review.map((item, idx) => {
                  const submittedDisplay =
                    item.questionType === 'MULTIPLE_CHOICE' && item.selectedOptionId
                      ? item.options.find((o) => o.optionId === item.selectedOptionId)?.label ??
                        item.selectedOptionId
                      : item.selectedOptionId;
                  const correctDisplay =
                    item.questionType === 'MULTIPLE_CHOICE' && item.correctOptionId
                      ? item.options.find((o) => o.optionId === item.correctOptionId)?.label ??
                        item.correctOptionId
                      : item.acceptedAnswers?.join(' | ') ?? item.correctOptionId;
                  const wasUnanswered = item.selectedOptionId === null;

                  return (
                    <article
                      key={item.questionId}
                      className="rounded-2xl border border-slate-800 bg-[#080d1d] p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-cyan-200">Q#{idx + 1}</span>
                        {results.answersRevealed && item.isCorrect !== undefined && (
                          <span
                            className={[
                              'inline-flex items-center gap-1.5 font-semibold',
                              item.isCorrect
                                ? 'text-emerald-300'
                                : wasUnanswered
                                  ? 'text-amber-300'
                                  : 'text-rose-300',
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
                                : 'Wrong'}
                            {item.scoreDeltaMilli !== undefined
                              ? ` (${item.scoreDeltaMilli >= 0 ? '+' : ''}${formatScoreMilli(item.scoreDeltaMilli)} pts)`
                              : ''}
                          </span>
                        )}
                      </div>

                      <p className="mt-1.5 text-sm font-medium text-white">{item.prompt}</p>

                      <div className="mt-2.5 flex flex-wrap gap-x-6 gap-y-1 text-slate-300">
                        <span>
                          Your answer:{' '}
                          <strong className={wasUnanswered ? 'text-amber-200' : 'text-white'}>
                            {submittedDisplay ?? 'Unanswered'}
                          </strong>
                        </span>
                        {results.answersRevealed && correctDisplay && (
                          <span>
                            Correct answer:{' '}
                            <strong className="text-emerald-300">{correctDisplay}</strong>
                          </span>
                        )}
                      </div>

                      {results.answersRevealed && item.explanation && (
                        <p className="mt-2.5 rounded-xl border border-slate-800/80 bg-slate-950/60 p-2.5 leading-relaxed text-slate-300">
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
          <p className="mt-4 text-xs text-slate-400">
            {loading
              ? 'Loading your individual performance report from the server…'
              : 'Your answers have been saved. Click Refresh Results if your report has not loaded yet.'}
          </p>
        )}
      </section>

      {/* Global Leaderboard — STRICTLY only rendered after globalPublished === true */}
      {globalPublished && resolvedLeaderboard.length > 0 && (
        <LeaderboardTable
          entries={resolvedLeaderboard}
          myParticipantId={myParticipantId}
          title="Published Global Leaderboard"
        />
      )}
    </div>
  );
}
