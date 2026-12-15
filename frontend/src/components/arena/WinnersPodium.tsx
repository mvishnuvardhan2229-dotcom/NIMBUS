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
    placeLabel: '1st Place · Winner',
    badgeClass: 'border-amber-300/60 bg-amber-400/18 text-amber-200',
    cardClass:
      'border-amber-400/50 bg-gradient-to-b from-amber-500/18 via-[#0d1429] to-[#080d1d] shadow-[0_0_32px_rgba(251,191,36,0.16)]',
    scoreClass: 'text-amber-200',
    icon: Crown,
    orderClass: 'sm:order-2 sm:-mt-3',
  },
  {
    placeLabel: '2nd Place · Runner-Up',
    badgeClass: 'border-cyan-300/50 bg-cyan-400/15 text-cyan-200',
    cardClass:
      'border-cyan-400/35 bg-gradient-to-b from-cyan-500/12 via-[#0b1224] to-[#080d1d]',
    scoreClass: 'text-cyan-200',
    icon: Medal,
    orderClass: 'sm:order-1',
  },
  {
    placeLabel: '3rd Place · Third Place',
    badgeClass: 'border-slate-400/45 bg-slate-500/15 text-slate-200',
    cardClass:
      'border-slate-600/45 bg-gradient-to-b from-slate-500/12 via-[#0b1224] to-[#080d1d]',
    scoreClass: 'text-slate-100',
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
      className="surface-stage overflow-hidden rounded-3xl border border-amber-400/30 p-6 sm:p-8"
    >
      <div className="text-center">
        <p className="text-xs font-semibold tracking-[0.16em] text-amber-300 uppercase">
          Official Published Results
        </p>
        <h3 className="mt-1.5 font-display text-2xl font-black tracking-tight text-white sm:text-3xl">
          Top {topThree.length} Winners Podium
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
                'rounded-2xl border p-5 text-center',
                meta.cardClass,
                meta.orderClass,
                !reducedMotion ? 'transition-transform duration-300 hover:-translate-y-0.5' : '',
              ].join(' ')}
            >
              <div
                className={[
                  'mx-auto inline-flex h-11 w-11 items-center justify-center rounded-2xl border',
                  meta.badgeClass,
                ].join(' ')}
              >
                <Icon className="h-5 w-5" />
              </div>

              <p className="mt-3 text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                #{entry.rank} · {idx === 0 ? 'Winner' : idx === 1 ? 'Runner-Up' : 'Third Place'}
              </p>

              <p className="mt-1 truncate font-display text-lg font-extrabold text-white">
                {entry.displayName}
                {isMe ? ' (You)' : ''}
              </p>

              <p className={`mt-2 font-mono text-2xl font-black tabular-nums ${meta.scoreClass}`}>
                {formatScoreMilli(entry.scoreMilli)} pts
              </p>

              <p className="mt-1.5 font-mono text-xs text-slate-400 tabular-nums">
                {entry.correctCount ?? 0} correct · {formatDurationMs(entry.totalAnswerTimeMs)}
              </p>
            </article>
          );
        })}
      </div>
    </section>
  );
}
