import type { ReactNode } from 'react';

export interface CardProps {
  readonly title?: string;
  readonly subtitle?: string;
  readonly headerAction?: ReactNode;
  readonly highlight?: 'none' | 'cyan' | 'amber' | 'emerald' | 'violet';
  readonly className?: string;
  readonly children: ReactNode;
}

const HIGHLIGHT_BORDER: Record<NonNullable<CardProps['highlight']>, string> = {
  none: '',
  cyan: 'border-[#2575FC]',
  amber: 'border-[#F5B700]',
  emerald: 'border-[#1FA971]',
  violet: 'border-[#6C3CE9]',
};

export function Card({
  title,
  subtitle,
  headerAction,
  highlight = 'none',
  className = '',
  children,
}: CardProps) {
  return (
    <section
      className={[
        'tactile-card rounded-3xl p-5 sm:p-6',
        HIGHLIGHT_BORDER[highlight],
        className,
      ].join(' ')}
    >
      {title || subtitle || headerAction ? (
        <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title ? (
              <h2 className="font-display text-lg font-extrabold tracking-tight text-[#1D1628]">
                {title}
              </h2>
            ) : null}
            {subtitle ? <p className="mt-1 text-xs sm:text-sm text-[#544C63]">{subtitle}</p> : null}
          </div>
          {headerAction ? <div className="shrink-0">{headerAction}</div> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}
