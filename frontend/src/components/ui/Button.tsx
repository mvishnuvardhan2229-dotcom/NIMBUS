import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'amber' | 'emerald';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly loading?: boolean;
  readonly leftIcon?: ReactNode;
  readonly rightIcon?: ReactNode;
  readonly fullWidth?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[#6C3CE9] text-white font-bold hover:bg-[#5B2DD6] active:bg-[#5024C4] tactile-press-sm',
  amber:
    'bg-[#F5B700] text-[#1D1628] font-extrabold hover:bg-[#FFC41A] active:bg-[#E5AA00] tactile-press-sm',
  emerald:
    'bg-[#1FA971] text-white font-bold hover:bg-[#199663] active:bg-[#158054] tactile-press-sm',
  secondary:
    'bg-white text-[#1D1628] font-bold hover:bg-[#F3EFE4] active:bg-[#EAE3D2] border-2 border-[#1D1628] shadow-[2px_2px_0px_#1D1628] hover:-translate-x-px hover:-translate-y-px hover:shadow-[3px_3px_0px_#1D1628] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#1D1628]',
  ghost:
    'bg-transparent text-[#544C63] font-semibold hover:text-[#1D1628] hover:bg-[#F3EFE4] border-2 border-transparent',
  danger:
    'bg-[#FDE5E4] text-[#B32624] font-bold hover:bg-[#FAD2D0] active:bg-[#F7C2BF] border-2 border-[#1D1628] shadow-[2px_2px_0px_#1D1628]',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-10 px-3.5 text-xs rounded-xl gap-1.5',
  md: 'min-h-11 px-4.5 text-sm rounded-xl gap-2',
  lg: 'min-h-12 px-6 text-sm sm:text-base rounded-2xl gap-2.5',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  leftIcon,
  rightIcon,
  fullWidth = false,
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={[
        'inline-flex items-center justify-center whitespace-nowrap shrink-0 transition-all duration-150 ease-out select-none cursor-pointer',
        'disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none disabled:transform-none',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        fullWidth ? 'w-full' : '',
        className,
      ].join(' ')}
      {...rest}
    >
      {loading ? (
        <span
          aria-hidden="true"
          className="h-4 w-4 shrink-0 rounded-full border-2 border-current border-t-transparent animate-spin"
        />
      ) : (
        leftIcon
      )}
      <span>{children}</span>
      {!loading ? rightIcon : null}
    </button>
  );
}
