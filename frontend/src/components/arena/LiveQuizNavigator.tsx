import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import type { PublicQuestion } from '../../contracts/ws';
import { Button } from '../ui/Button';

export interface LiveQuizNavigatorProps {
  readonly questions: readonly PublicQuestion[];
  readonly currentIndex: number;
  readonly answeredQuestionIds: ReadonlySet<string>;
  readonly disabled?: boolean;
  readonly onNavigate: (index: number) => void;
}

export function LiveQuizNavigator({
  questions,
  currentIndex,
  answeredQuestionIds,
  disabled = false,
  onNavigate,
}: LiveQuizNavigatorProps) {
  if (questions.length <= 1) return null;

  const answeredCount = questions.reduce(
    (sum, q) => sum + (answeredQuestionIds.has(q.questionId) ? 1 : 0),
    0,
  );
  const unansweredCount = questions.length - answeredCount;
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex < questions.length - 1;

  return (
    <section
      aria-label="Question navigator"
      className="surface-panel rounded-3xl p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-slate-200">Question Navigator</p>
          <p className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
            <span className="text-emerald-300">{answeredCount} answered</span>
            <span aria-hidden="true"> · </span>
            <span>{unansweredCount} remaining</span>
            <span aria-hidden="true"> · </span>
            <span>{questions.length} total</span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={disabled || !hasPrev}
            onClick={() => onNavigate(currentIndex - 1)}
            leftIcon={<ChevronLeft className="h-4 w-4" />}
          >
            Previous
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={disabled || !hasNext}
            onClick={() => onNavigate(currentIndex + 1)}
            rightIcon={<ChevronRight className="h-4 w-4" />}
          >
            Next
          </Button>
        </div>
      </div>

      {/* Responsive Question Number Grid (44px+ touch targets) */}
      <div
        role="navigation"
        aria-label="Jump to question"
        className="mt-4 grid grid-cols-5 gap-2 sm:grid-cols-8 md:grid-cols-10"
      >
        {questions.map((q, idx) => {
          const isCurrent = idx === currentIndex;
          const isAnswered = answeredQuestionIds.has(q.questionId);
          return (
            <button
              key={q.questionId}
              type="button"
              disabled={disabled}
              aria-current={isCurrent ? 'step' : undefined}
              aria-label={`Question ${idx + 1}${isCurrent ? ' (current)' : ''}${isAnswered ? ' (answered)' : ' (unanswered)'}`}
              onClick={() => onNavigate(idx)}
              className={[
                'relative flex min-h-11 min-w-11 items-center justify-center rounded-xl border font-mono text-xs font-bold tabular-nums transition-all',
                'disabled:cursor-not-allowed disabled:opacity-50',
                isCurrent
                  ? 'border-cyan-400 bg-cyan-400/20 text-white shadow-[0_0_16px_rgba(34,211,238,0.28)]'
                  : isAnswered
                    ? 'border-emerald-400/45 bg-emerald-500/14 text-emerald-100 hover:border-emerald-300'
                    : 'border-slate-700/80 bg-[#080d1d] text-slate-300 hover:border-slate-500 hover:text-white',
              ].join(' ')}
            >
              <span>{idx + 1}</span>
              {isAnswered && (
                <Check
                  aria-hidden="true"
                  className="absolute top-1 right-1 h-2.5 w-2.5 text-emerald-300"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Compact State Legend */}
      <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm border border-cyan-400 bg-cyan-400/30" />
          Current
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm border border-emerald-400/60 bg-emerald-500/25" />
          Answered
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm border border-slate-700 bg-[#080d1d]" />
          Unanswered
        </span>
      </div>
    </section>
  );
}
