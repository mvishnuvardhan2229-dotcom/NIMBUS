import { Medal, Trophy } from 'lucide-react';
import type { LeaderboardEntry } from '../../contracts/ws';
import { formatDurationMs, formatScoreMilli } from '../../lib/match-rules';

export interface LeaderboardTableProps {
  readonly entries: readonly LeaderboardEntry[];
  readonly myParticipantId?: string;
  readonly maxRows?: number;
  readonly title?: string;
  readonly projectorScale?: boolean;
}

export function LeaderboardTable({
  entries,
  myParticipantId,
  maxRows = 25,
  title = 'Live Standings',
  projectorScale = false,
}: LeaderboardTableProps) {
  const visible = entries.slice(0, maxRows);

  if (visible.length === 0) {
    return null;
  }

  return (
    <section aria-label={title} className="tactile-card overflow-hidden rounded-3xl bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#1D1628] bg-[#FAF8F2] px-5 py-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <Trophy className="h-5 w-5 text-[#F5B700]" />
          <h2
            className={`font-display font-black text-[#1D1628] ${projectorScale ? 'text-2xl' : 'text-lg'}`}
          >
            {title}
          </h2>
        </div>
        <span className="font-mono text-xs font-bold text-[#544C63] tabular-nums">
          Top {visible.length} of {entries.length}
        </span>
      </div>

      {/* Top 3 Podium Strip for 3+ entries */}
      {visible.length >= 3 && (
        <div className="grid gap-3 border-b-2 border-[#1D1628] bg-[#F3EFE4] px-5 py-4 sm:grid-cols-3 sm:px-6">
          {visible.slice(0, 3).map((entry) => {
            const medalTone =
              entry.rank === 1
                ? 'bg-[#FFF0D6]'
                : entry.rank === 2
                  ? 'bg-[#EDE6FF]'
                  : 'bg-[#DDF7EB]';
            return (
              <div
                key={entry.participantId}
                className={[
                  'min-w-0 rounded-2xl border-2 border-[#1D1628] p-4 shadow-[2px_2px_0px_#1D1628]',
                  medalTone,
                  entry.participantId === myParticipantId ? 'ring-2 ring-[#6C3CE9]' : '',
                ].join(' ')}
              >
                <div className="flex items-center justify-between text-xs font-extrabold text-[#1D1628]">
                  <span className="inline-flex items-center gap-1.5">
                    <Medal className="h-3.5 w-3.5" />
                    #{entry.rank}
                  </span>
                  {entry.teamId ? (
                    <span
                      className={
                        entry.teamId === 'A' ? 'text-[#E64946]' : 'text-[#2575FC]'
                      }
                    >
                      {entry.teamId === 'A' ? 'Team Solaris' : 'Team Cobalt'}
                    </span>
                  ) : null}
                </div>
                <p
                  className={`mt-2 truncate font-display font-black text-[#1D1628] ${projectorScale ? 'text-xl' : 'text-base'}`}
                >
                  {entry.displayName}
                </p>
                <div className="mt-2 flex items-baseline justify-between font-mono text-xs tabular-nums">
                  <span
                    className={`font-black text-[#1D1628] ${projectorScale ? 'text-2xl' : 'text-lg'}`}
                  >
                    {formatScoreMilli(entry.scoreMilli)}
                    <span className="ml-1 text-[11px] font-bold text-[#544C63]">pts</span>
                  </span>
                  <span className="font-bold text-[#544C63]">
                    {formatDurationMs(entry.totalAnswerTimeMs)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Detailed Rankings Table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b-2 border-[#1D1628] bg-[#FAF8F2] text-[11px] font-extrabold tracking-wider text-[#544C63] uppercase">
              <th className="px-5 py-3 sm:px-6">Rank</th>
              <th className="px-3 py-3">Player</th>
              <th className="hidden px-3 py-3 text-right sm:table-cell">Accuracy</th>
              <th className="px-3 py-3 text-right">Time</th>
              <th className="px-5 py-3 text-right sm:px-6">Score</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DFD8C8]">
            {visible.map((entry) => {
              const isMe = entry.participantId === myParticipantId;
              return (
                <tr
                  key={entry.participantId}
                  className={
                    isMe
                      ? 'bg-[#EDE6FF] font-bold text-[#1D1628]'
                      : 'text-[#1D1628] transition-colors hover:bg-[#FAF8F2]'
                  }
                >
                  <td className="px-5 py-3 font-mono text-sm font-black text-[#6C3CE9] tabular-nums sm:px-6">
                    #{entry.rank}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`font-bold text-[#1D1628] ${projectorScale ? 'text-lg' : 'text-sm'}`}
                      >
                        {entry.displayName}
                      </span>
                      {isMe ? (
                        <span className="rounded-full border border-[#1D1628] bg-[#F5B700] px-2 py-0.5 text-[10px] font-black text-[#1D1628]">
                          YOU
                        </span>
                      ) : null}
                      {entry.teamId ? (
                        <span
                          className={`text-xs font-extrabold ${entry.teamId === 'A' ? 'text-[#E64946]' : 'text-[#2575FC]'}`}
                        >
                          · Team {entry.teamId}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="hidden px-3 py-3 text-right font-mono text-xs font-bold text-[#544C63] tabular-nums sm:table-cell">
                    {entry.correctCount !== null && entry.wrongCount !== null
                      ? `${entry.correctCount} / ${entry.correctCount + entry.wrongCount + (entry.unansweredCount ?? 0)}`
                      : '—'}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-xs font-bold text-[#544C63] tabular-nums">
                    {formatDurationMs(entry.totalAnswerTimeMs)}
                  </td>
                  <td
                    className={`px-5 py-3 text-right font-mono font-black text-[#1D1628] tabular-nums sm:px-6 ${projectorScale ? 'text-xl' : 'text-sm'}`}
                  >
                    {formatScoreMilli(entry.scoreMilli)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
