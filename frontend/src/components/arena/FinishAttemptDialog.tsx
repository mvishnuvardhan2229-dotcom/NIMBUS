import { useEffect } from 'react';
import { AlertTriangle, Flag } from 'lucide-react';
import { Button } from '../ui/Button';

export interface FinishAttemptDialogProps {
  readonly open: boolean;
  readonly answeredCount: number;
  readonly totalQuestions: number;
  readonly loading: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function FinishAttemptDialog({
  open,
  answeredCount,
  totalQuestions,
  loading,
  onCancel,
  onConfirm,
}: FinishAttemptDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading, onCancel]);

  if (!open) return null;

  const unansweredCount = Math.max(0, totalQuestions - answeredCount);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#1D1628]/55 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="finish-attempt-title"
        aria-describedby="finish-attempt-desc"
        className="tactile-card-lg w-full max-w-md rounded-3xl bg-white p-6"
      >
        <div className="flex items-start gap-3.5">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border-2 border-[#1D1628] bg-[#FFF0D6] text-[#1D1628]">
            <Flag className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3
              id="finish-attempt-title"
              className="font-display text-lg font-black text-[#1D1628]"
            >
              Lock in your answers?
            </h3>
            <p id="finish-attempt-desc" className="mt-1.5 text-sm leading-relaxed text-[#544C63]">
              Once you finish, your score locks in and your personal review opens right away.
              Everyone else can keep playing until time runs out.
            </p>
          </div>
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-3 rounded-2xl border-2 border-[#1D1628] bg-[#FAF8F2] p-3.5 text-center font-mono tabular-nums">
          <div>
            <dt className="text-[11px] font-bold text-[#544C63]">Answered</dt>
            <dd className="mt-0.5 text-xl font-black text-[#1FA971]">{answeredCount}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-bold text-[#544C63]">Unanswered</dt>
            <dd className="mt-0.5 text-xl font-black text-[#E64946]">{unansweredCount}</dd>
          </div>
        </dl>

        {unansweredCount > 0 && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border-2 border-[#1D1628] bg-[#FFF0D6] px-3.5 py-2.5 text-xs font-semibold text-[#1D1628]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#E64946]" />
            <span>
              You still have {unansweredCount} blank question{unansweredCount === 1 ? '' : 's'} —
              those will score zero if you finish now.
            </span>
          </div>
        )}

        <div className="mt-6 flex flex-wrap justify-end gap-2.5">
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={loading}
            onClick={onCancel}
          >
            Keep Playing
          </Button>
          <Button
            type="button"
            variant="amber"
            size="md"
            loading={loading}
            onClick={onConfirm}
          >
            Yes, Finish Attempt
          </Button>
        </div>
      </div>
    </div>
  );
}
