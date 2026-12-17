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
      className="tactile-card rounded-3xl p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-display text-sm font-black text-[#1D1628]">Question Navigator</p>
          <p className="mt-0.5 font-mono text-xs font-bold text-[#544C63] tabular-nums">
            <span className="text-[#1FA971]">{answeredCount} answered</span>
            <span aria-hidden="true"> · </span>
            <span>{unansweredCount} left</span>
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
            Save &amp; Prev
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={disabled || !hasNext}
            onClick={() => onNavigate(currentIndex + 1)}
            rightIcon={<ChevronRight className="h-4 w-4" />}
          >
            Save &amp; Next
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
                'relative flex min-h-11 min-w-11 items-center justify-center rounded-xl border-2 font-mono text-xs font-extrabold tabular-nums transition-all cursor-pointer',
                'disabled:cursor-not-allowed disabled:opacity-50',
                isCurrent
                  ? 'border-[#1D1628] bg-[#6C3CE9] text-white shadow-[2px_2px_0px_#1D1628]'
                  : isAnswered
                    ? 'border-[#1D1628] bg-[#DDF7EB] text-[#116944] hover:bg-[#C6F1DD]'
                    : 'border-[#1D1628] bg-[#FAF8F2] text-[#1D1628] hover:bg-[#F3EFE4]',
              ].join(' ')}
            >
              <span>{idx + 1}</span>
              {isAnswered && (
                <Check
                  aria-hidden="true"
                  className="absolute top-1 right-1 h-2.5 w-2.5"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Compact State Legend */}
      <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] font-bold text-[#544C63]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-sm border-2 border-[#1D1628] bg-[#6C3CE9]" />
          Current
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-sm border-2 border-[#1D1628] bg-[#DDF7EB]" />
          Answered
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-sm border-2 border-[#1D1628] bg-[#FAF8F2]" />
          Unanswered
        </span>
      </div>
    </section>
  );
}
