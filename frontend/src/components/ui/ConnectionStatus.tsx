export type ConnectionHealthState =
  | 'READY'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'OFFLINE'
  | 'ERROR';

export interface ConnectionStatusProps {
  readonly state: ConnectionHealthState;
  readonly detail?: string;
}

const STATE_CONFIG: Record<
  ConnectionHealthState,
  { readonly dotClass: string; readonly textClass: string; readonly defaultLabel: string }
> = {
  READY: {
    dotClass: 'bg-[#544C63]',
    textClass: 'text-[#544C63] border-[#DFD8C8] bg-[#F3EFE4]',
    defaultLabel: 'Standby',
  },
  CONNECTING: {
    dotClass: 'bg-[#6C3CE9] animate-pulse',
    textClass: 'text-[#4E23C4] border-[#6C3CE9]/40 bg-[#EDE6FF]',
    defaultLabel: 'Connecting',
  },
  CONNECTED: {
    dotClass: 'bg-[#1FA971]',
    textClass: 'text-[#116944] border-[#1FA971]/45 bg-[#DDF7EB]',
    defaultLabel: 'Live Connected',
  },
  RECONNECTING: {
    dotClass: 'bg-[#F5B700] animate-pulse',
    textClass: 'text-[#8F6500] border-[#F5B700]/55 bg-[#FFF0D6]',
    defaultLabel: 'Reconnecting',
  },
  OFFLINE: {
    dotClass: 'bg-[#E64946]',
    textClass: 'text-[#B32624] border-[#E64946]/45 bg-[#FDE5E4]',
    defaultLabel: 'Offline',
  },
  ERROR: {
    dotClass: 'bg-[#E64946]',
    textClass: 'text-[#B32624] border-[#E64946]/45 bg-[#FDE5E4]',
    defaultLabel: 'Disconnected',
  },
};

export function ConnectionStatus({ state, detail }: ConnectionStatusProps) {
  const cfg = STATE_CONFIG[state];

  return (
    <div
      role="status"
      aria-live="polite"
      className={[
        'inline-flex items-center gap-2 rounded-full border-2 border-[#1D1628] px-3 py-1 text-xs font-bold shadow-[2px_2px_0px_#1D1628]',
        cfg.textClass,
      ].join(' ')}
    >
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${cfg.dotClass}`} />
      <span>{detail ?? cfg.defaultLabel}</span>
    </div>
  );
}
