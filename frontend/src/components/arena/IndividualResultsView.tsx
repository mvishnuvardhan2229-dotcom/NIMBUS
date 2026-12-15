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
      return 'Answered every question';
    case 'MANUAL_FINISH':
      return 'Finished early';
    case 'TIMER_EXPIRED':
      return 'Time ran out';
    case 'MATCH_ENDED':
      return 'Host wrapped up the match';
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

      {/* Individual Performance Card */}
      <section className="tactile-card rounded-3xl bg-white p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <span className="inline-block rounded-full border-2 border-[#1D1628] bg-[#EDE6FF] px-3 py-0.5 text-xs font-extrabold text-[#4E23C4]">
              Your Scorecard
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
              <div className="rounded-2xl border-2 border-[#1D1628] bg-[#EDE6FF] p-3.5 shadow-[2px_2px_0px_#1D1628]">
                <p className="text-[11px] font-bold text-[#4E23C4]">Total Score</p>
                <p className="mt-1 font-mono text-xl font-black text-[#1D1628] tabular-nums">
                  {formatScoreMilli(myResult.scoreMilli)}
                </p>
              </div>
              <div className="rounded-2xl border-2 border-[#1D1628] bg-[#FAF8F2] p-3.5">
                <p className="text-[11px] font-bold text-[#544C63]">Answered</p>
                <p className="mt-1 font-mono text-xl font-black text-[#1D1628] tabular-nums">
                  {attemptedCount}
                </p>
              </div>
              <div className="rounded-2xl border-2 border-[#1D1628] bg-[#DDF7EB] p-3.5">
                <p className="text-[11px] font-bold text-[#116944]">Right</p>
                <p className="mt-1 font-mono text-xl font-black text-[#116944] tabular-nums">
                  {correctCount}
                </p>
              </div>
              <div className="rounded-2xl border-2 border-[#1D1628] bg-[#FDE5E4] p-3.5">
                <p className="text-[11px] font-bold text-[#B32624]">Wrong</p>
                <p className="mt-1 font-mono text-xl font-black text-[#B32624] tabular-nums">
                  {wrongCount}
                </p>
              </div>
              <div className="rounded-2xl border-2 border-[#1D1628] bg-[#FFF0D6] p-3.5">
                <p className="text-[11px] font-bold text-[#8F6500]">Skipped</p>
                <p className="mt-1 font-mono text-xl font-black text-[#8F6500] tabular-nums">
                  {unansweredCount}
                </p>
              </div>
              <div className="rounded-2xl border-2 border-[#1D1628] bg-[#FAF8F2] p-3.5">
                <p className="text-[11px] font-bold text-[#544C63]">
                  {globalPublished ? 'Your Rank' : 'Total Time'}
                </p>
                {globalPublished && myResult.rank !== null ? (
                  <p className="mt-1 font-mono text-xl font-black text-[#6C3CE9] tabular-nums">
                    #{myResult.rank}
                    <span className="text-xs font-bold text-[#544C63]">
                      /{myResult.totalParticipants}
                    </span>
                  </p>
                ) : (
                  <p className="mt-1 font-mono text-lg font-black text-[#1D1628] tabular-nums">
                    {formatDurationMs(myResult.totalAnswerTimeMs)}
                  </p>
                )}
              </div>
            </div>

            {/* Pre-Publish Privacy Notice */}
            {!globalPublished && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#1D1628] bg-[#FFF0D6] px-4 py-3.5 text-xs font-semibold text-[#1D1628]"
              >
                <div className="flex items-start gap-2.5">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#6C3CE9]" />
                  <span>
                    <strong>Hall rankings are under wraps for now!</strong> Your rank, the Top 3
                    podium, and full scoreboard pop in here as soon as the host reveals them.
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-[#544C63] tabular-nums">
                  <Clock3 className="h-3.5 w-3.5" />
                  {formatDurationMs(myResult.totalAnswerTimeMs)}
                </span>
              </div>
            )}

            {/* Question-by-Question Review */}
            {results.review.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-display text-base font-black text-[#1D1628]">
                    Answer Breakdown
                  </h4>
                  <span className="font-mono text-xs font-bold text-[#544C63] tabular-nums">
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
                      className="rounded-2xl border-2 border-[#1D1628] bg-[#FAF8F2] p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="rounded-lg border border-[#1D1628] bg-white px-2 py-0.5 font-mono font-black text-[#6C3CE9]">
                          Q{idx + 1}
                        </span>
                        {results.answersRevealed && item.isCorrect !== undefined && (
                          <span
                            className={[
                              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-bold',
                              item.isCorrect
                                ? 'border-[#1FA971] bg-[#DDF7EB] text-[#116944]'
                                : wasUnanswered
                                  ? 'border-[#F5B700] bg-[#FFF0D6] text-[#8F6500]'
                                  : 'border-[#E64946] bg-[#FDE5E4] text-[#B32624]',
                            ].join(' ')}
                          >
                            {item.isCorrect ? (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            ) : (
                              <XCircle className="h-3.5 w-3.5" />
                            )}
                            {item.isCorrect
                              ? 'Right'
                              : wasUnanswered
                                ? 'Skipped'
                                : 'Wrong'}
                            {item.scoreDeltaMilli !== undefined
                              ? ` (${item.scoreDeltaMilli >= 0 ? '+' : ''}${formatScoreMilli(item.scoreDeltaMilli)} pts)`
                              : ''}
                          </span>
                        )}
                      </div>

                      <p className="mt-2 text-sm font-bold text-[#1D1628]">{item.prompt}</p>

                      <div className="mt-2.5 flex flex-wrap gap-x-6 gap-y-1 text-[#544C63]">
                        <span>
                          Your pick:{' '}
                          <strong className={wasUnanswered ? 'text-[#8F6500]' : 'text-[#1D1628]'}>
                            {submittedDisplay ?? 'Skipped'}
                          </strong>
                        </span>
                        {results.answersRevealed && correctDisplay && (
                          <span>
                            Answer:{' '}
                            <strong className="text-[#116944]">{correctDisplay}</strong>
                          </span>
                        )}
                      </div>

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
              ? 'Grabbing your scorecard…'
              : 'Your answers are saved! Tap Refresh Results if your breakdown hasn’t popped up yet.'}
          </p>
        )}
      </section>

      {/* Global Leaderboard — STRICTLY only rendered after globalPublished === true */}
      {globalPublished && resolvedLeaderboard.length > 0 && (
        <LeaderboardTable
          entries={resolvedLeaderboard}
          myParticipantId={myParticipantId}
          title="Official Hall Leaderboard"
        />
      )}
    </div>
  );
}
