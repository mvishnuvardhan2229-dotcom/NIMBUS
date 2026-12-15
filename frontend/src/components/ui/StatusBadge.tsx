import type { GameMode, GameType, MatchStatus } from '../../contracts/api';

type BadgeTone = 'neutral' | 'cyan' | 'amber' | 'emerald' | 'rose' | 'violet';

const TONE_PILL: Record<BadgeTone, string> = {
  neutral: 'bg-[#F3EFE4] text-[#544C63] border-[#DFD8C8]',
  cyan: 'bg-[#DCEBFF] text-[#1552B8] border-[#2575FC]/35',
  amber: 'bg-[#FFF0D6] text-[#8F6500] border-[#F5B700]/55',
  emerald: 'bg-[#DDF7EB] text-[#116944] border-[#1FA971]/40',
  rose: 'bg-[#FDE5E4] text-[#B32624] border-[#E64946]/40',
  violet: 'bg-[#EDE6FF] text-[#4E23C4] border-[#6C3CE9]/35',
};

const MATCH_STATUS_TONE: Record<MatchStatus, BadgeTone> = {
  CREATED: 'neutral',
  LOBBY: 'cyan',
  IN_PROGRESS: 'emerald',
  PAUSED: 'amber',
  INTERRUPTED: 'rose',
  COMPLETED: 'violet',
  CANCELLED: 'rose',
};

export interface StatusBadgeProps {
  readonly label: string;
  readonly tone?: BadgeTone;
  readonly status?: MatchStatus;
  readonly liveDot?: boolean;
}

export function StatusBadge({ label, tone, status, liveDot = false }: StatusBadgeProps) {
  const resolvedTone = tone ?? (status ? MATCH_STATUS_TONE[status] : 'neutral');

  return (
    <span
      className={[
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-bold tracking-wide',
        TONE_PILL[resolvedTone],
      ].join(' ')}
    >
      {liveDot ? (
        <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-current animate-pulse" />
      ) : null}
      <span>{label}</span>
    </span>
  );
}

export function MatchTypeBadge({
  gameType,
  mode,
}: {
  readonly gameType: GameType;
  readonly mode: GameMode;
}) {
  return (
    <div className="inline-flex flex-wrap items-center gap-2 text-xs font-bold">
      <span
        className={[
          'rounded-full border px-2.5 py-0.5',
          gameType === 'TUG_OF_WAR'
            ? 'border-[#E64946]/35 bg-[#FFE8E7] text-[#B32624]'
            : 'border-[#6C3CE9]/35 bg-[#EDE6FF] text-[#4E23C4]',
        ].join(' ')}
      >
        {gameType === 'TUG_OF_WAR' ? 'Tug of War' : 'Live Quiz'}
      </span>
      <span
        className={[
          'rounded-full border px-2.5 py-0.5',
          mode === 'COMPETITION'
            ? 'border-[#DFD8C8] bg-[#F3EFE4] text-[#544C63]'
            : 'border-[#F5B700]/50 bg-[#FFF0D6] text-[#8F6500]',
        ].join(' ')}
      >
        {mode === 'COMPETITION' ? 'Official Rules' : 'Custom Mode'}
      </span>
    </div>
  );
}
