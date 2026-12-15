import { Award, Crown, Medal } from 'lucide-react';
import type { LeaderboardEntry } from '../../contracts/ws';
import { formatDurationMs, formatScoreMilli } from '../../lib/match-rules';

export interface WinnersPodiumProps {
  readonly winners: readonly LeaderboardEntry[];
  readonly myParticipantId?: string;
  readonly reducedMotion?: boolean;
}

const PODIUM_META = [
  {
    placeLabel: '1st Place · Champ',
    badgeClass: 'bg-[#F5B700] text-[#1D1628]',
    cardClass: 'bg-[#FFF0D6] shadow-[5px_5px_0px_#1D1628]',
    scoreClass: 'text-[#1D1628]',
    icon: Crown,
    orderClass: 'sm:order-2 sm:-mt-3',
  },
  {
    placeLabel: '2nd Place',
    badgeClass: 'bg-[#EDE6FF] text-[#6C3CE9]',
    cardClass: 'bg-white shadow-[4px_4px_0px_#1D1628]',
    scoreClass: 'text-[#6C3CE9]',
    icon: Medal,
    orderClass: 'sm:order-1',
  },
  {
    placeLabel: '3rd Place',
    badgeClass: 'bg-[#DDF7EB] text-[#116944]',
    cardClass: 'bg-white shadow-[4px_4px_0px_#1D1628]',
    scoreClass: 'text-[#1FA971]',
    icon: Award,
    orderClass: 'sm:order-3',
  },
] as const;

export function WinnersPodium({
  winners,
  myParticipantId,
  reducedMotion = false,
}: WinnersPodiumProps) {
  const topThree = winners.slice(0, 3);
  if (topThree.length === 0) return null;

  return (
    <section
      aria-label="Top 3 winners podium"
      className="tactile-card-lg overflow-hidden rounded-3xl bg-white p-6 sm:p-8"
    >
      <div className="text-center">
        <span className="inline-block rounded-full border-2 border-[#1D1628] bg-[#F5B700] px-3 py-1 text-xs font-black text-[#1D1628] uppercase">
          Official Winners
        </span>
        <h3 className="mt-2.5 font-display text-2xl font-black tracking-tight text-[#1D1628] sm:text-3xl">
          Top {topThree.length} Podium
        </h3>
      </div>

      <div className="mt-7 grid gap-4 sm:grid-cols-3 sm:items-end">
        {topThree.map((entry, idx) => {
          const meta = PODIUM_META[idx] ?? PODIUM_META[2];
          const Icon = meta.icon;
          const isMe = entry.participantId === myParticipantId;
          return (
            <article
              key={entry.participantId}
              className={[
                'min-w-0 rounded-2xl border-2 border-[#1D1628] p-5 text-center',
                meta.cardClass,
                meta.orderClass,
                !reducedMotion ? 'transition-transform duration-200 hover:-translate-y-1' : '',
              ].join(' ')}
            >
              <div
                className={[
                  'mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-[#1D1628]',
                  meta.badgeClass,
                ].join(' ')}
              >
                <Icon className="h-6 w-6" />
              </div>

              <p className="mt-3 text-xs font-extrabold uppercase tracking-wider text-[#544C63]">
                #{entry.rank} · {idx === 0 ? 'Winner' : idx === 1 ? 'Runner-Up' : '3rd Place'}
              </p>

              <p className="mt-1 truncate font-display text-lg font-black text-[#1D1628]">
                {entry.displayName}
                {isMe ? ' (You)' : ''}
              </p>

              <p className={`mt-2 font-mono text-2xl font-black tabular-nums ${meta.scoreClass}`}>
                {formatScoreMilli(entry.scoreMilli)} pts
              </p>

              <p className="mt-1.5 font-mono text-xs font-bold text-[#544C63] tabular-nums">
                {entry.correctCount ?? 0} right · {formatDurationMs(entry.totalAnswerTimeMs)}
              </p>
            </article>
          );
        })}
      </div>
    </section>
  );
}
