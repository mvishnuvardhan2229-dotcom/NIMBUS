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
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="finish-attempt-title"
        aria-describedby="finish-attempt-desc"
        className="w-full max-w-md rounded-3xl border border-amber-400/35 bg-[#0b1224] p-6 shadow-2xl"
      >
        <div className="flex items-start gap-3.5">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-amber-400/35 bg-amber-500/12 text-amber-300">
            <Flag className="h-5 w-5" />
          </div>
          <div>
            <h3
              id="finish-attempt-title"
              className="font-display text-lg font-extrabold text-white"
            >
              Finish your quiz attempt?
            </h3>
            <p id="finish-attempt-desc" className="mt-1.5 text-sm leading-relaxed text-slate-300">
              Submitting now locks your attempt immediately and shows your individual performance
              report. Other participants will continue without interruption.
            </p>
          </div>
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-3 rounded-2xl border border-slate-800 bg-[#070c1b] p-3.5 text-center font-mono tabular-nums">
          <div>
            <dt className="text-[11px] text-slate-400">Answered</dt>
            <dd className="mt-0.5 text-lg font-bold text-emerald-300">{answeredCount}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-slate-400">Unanswered</dt>
            <dd className="mt-0.5 text-lg font-bold text-amber-300">{unansweredCount}</dd>
          </div>
        </dl>

        {unansweredCount > 0 && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <span>
              {unansweredCount} unanswered question{unansweredCount === 1 ? '' : 's'} will be locked
              as unanswered and scored zero. You cannot reopen your attempt after finishing.
            </span>
          </div>
        )}

        <div className="mt-6 flex flex-wrap justify-end gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="md"
            disabled={loading}
            onClick={onCancel}
          >
            Continue Quiz
          </Button>
          <Button
            type="button"
            variant="amber"
            size="md"
            loading={loading}
            onClick={onConfirm}
          >
            Confirm Finish Attempt
          </Button>
        </div>
      </div>
    </div>
  );
}
