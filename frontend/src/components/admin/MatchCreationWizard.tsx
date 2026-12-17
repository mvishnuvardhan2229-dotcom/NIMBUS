import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Database,
  FileSpreadsheet,
  Layers,
  Lock,
  Plus,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Swords,
  Users,
  Zap,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import {
  MatchQuestionSchema,
  type AuthorizedRosterEntry,
  type CreateMatchRequest,
  type GameType,
  type LocalQuestionPack,
  type MatchQuestionInput,
  type ScoringProfile,
} from '../../contracts/api';
import {
  LIVE_QUIZ_SCORING_PROFILES,
  SCORING_PROFILES,
  TEAM_IDENTITIES,
  buildCreateMatchPayload,
  formatRevealPolicy,
  formatScoringProfile,
  formatTimerMode,
  selectQuestionsForMatch,
  type TimerMode,
  type TugQuestionDistributionMode,
} from '../../lib/match-rules';
import type { ResultRevealPolicy } from '../../contracts/api';
import { stageStudentRosterImport, type StagedRosterImportResult } from '../../lib/roster';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';

export type WizardStep = 1 | 2 | 3;

export type VerificationMode = 'OPEN' | 'PERMANENT_REGISTRY' | 'MATCH_ROSTER';

export interface MatchCreationWizardProps {
  readonly questionPacks: readonly LocalQuestionPack[];
  readonly initialPackId?: string;
  readonly activeMatchBlocked: boolean;
  readonly activeMatchTitle?: string | null;
  readonly busy: boolean;
  readonly onOpenQuestionBank: () => void;
  readonly onCreateMatch: (payload: CreateMatchRequest) => Promise<void>;
}

function makeRequestId(): string {
  return `req_${crypto.randomUUID().replaceAll('-', '').slice(0, 14)}`;
}

const STEP_META: readonly { readonly step: WizardStep; readonly title: string; readonly subtitle: string }[] = [
  { step: 1, title: 'Configuration', subtitle: 'Format, timer, scoring & verification' },
  { step: 2, title: 'Questions', subtitle: 'Pack, count & question preview' },
  { step: 3, title: 'Review', subtitle: 'Verify rules & launch match' },
];

export function MatchCreationWizard({
  questionPacks,
  initialPackId,
  activeMatchBlocked,
  activeMatchTitle,
  busy,
  onOpenQuestionBank,
  onCreateMatch,
}: MatchCreationWizardProps) {
  const [step, setStep] = useState<WizardStep>(1);

  // Step 1: Configuration
  const [title, setTitle] = useState('NIMBUS Live Competition');
  const [gameType, setGameType] = useState<GameType>('LIVE_QUIZ');
  const [maxParticipants, setMaxParticipants] = useState<number>(100);
  const [timerMode, setTimerMode] = useState<TimerMode>('PER_QUESTION');
  const [uniformPerQuestionSec, setUniformPerQuestionSec] = useState<string>('');
  const [wholeQuizHours, setWholeQuizHours] = useState<number>(0);
  const [wholeQuizMinutes, setWholeQuizMinutes] = useState<number>(15);
  const [wholeQuizSeconds, setWholeQuizSeconds] = useState<number>(0);
  const [scoringProfile, setScoringProfile] = useState<ScoringProfile>('OFFICIAL_PDF');
  const [resultRevealPolicy, setResultRevealPolicy] = useState<ResultRevealPolicy>('AFTER_ADMIN_PUBLISH');
  const [negativeMarkingPoints, setNegativeMarkingPoints] = useState<number>(100);
  const [jumbleQuestions, setJumbleQuestions] = useState<boolean>(true);
  const [tugDistributionMode, setTugDistributionMode] = useState<TugQuestionDistributionMode>('SHARED_SET');
  const [allowAnswerChange, setAllowAnswerChange] = useState<boolean>(false);
  const [allowCustomNavigation, setAllowCustomNavigation] = useState<boolean>(false);
  const [verificationMode, setVerificationMode] = useState<VerificationMode>('OPEN');
  const [stagedRoster, setStagedRoster] = useState<StagedRosterImportResult | null>(null);
  const [rosterError, setRosterError] = useState('');
  const rosterFileRef = useRef<HTMLInputElement>(null);

  // Step 2: Questions
  const [questionSource, setQuestionSource] = useState<'pack' | 'raw'>('pack');
  const [selectedPackId, setSelectedPackId] = useState<string>(
    () => initialPackId || questionPacks[0]?.packId || '',
  );
  const [requestedCount, setRequestedCount] = useState<number>(() => {
    const initial = questionPacks.find((p) => p.packId === (initialPackId || questionPacks[0]?.packId));
    return initial ? initial.questions.length : 10;
  });
  const [rawJson, setRawJson] = useState<string>('');

  // Stable requestId per creation attempt (regenerated only after successful launch or edits)
  const [requestId, setRequestId] = useState<string>(() => makeRequestId());
  const [stepError, setStepError] = useState<string>('');

  const selectedPack = useMemo(
    () => questionPacks.find((p) => p.packId === selectedPackId) ?? questionPacks[0] ?? null,
    [questionPacks, selectedPackId],
  );

  // Parse candidate questions from either selected pack or raw JSON
  const parsedPool = useMemo<{
    readonly questions: readonly MatchQuestionInput[];
    readonly error?: string;
  }>(() => {
    if (questionSource === 'pack') {
      if (!selectedPack) {
        return { questions: [], error: 'Create or import a question pack in the Question Bank first.' };
      }
      return { questions: selectedPack.questions };
    }
    const trimmed = rawJson.trim();
    if (!trimmed) {
      return { questions: [], error: 'Paste a JSON array of questions or { "questions": [...] }.' };
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { questions?: unknown }).questions)
          ? (parsed as { questions: unknown[] }).questions
          : null;
      if (!list || list.length === 0) {
        return { questions: [], error: 'JSON must contain at least one question.' };
      }
      const validated: MatchQuestionInput[] = [];
      for (let i = 0; i < list.length; i += 1) {
        const res = MatchQuestionSchema.safeParse(list[i]);
        if (!res.success) {
          const first = res.error.issues[0];
          return {
            questions: [],
            error: `Question #${i + 1}: ${first?.path.join('.') || 'field'} — ${first?.message ?? 'invalid'}`,
          };
        }
        validated.push(res.data);
      }
      return { questions: validated };
    } catch {
      return { questions: [], error: 'Invalid JSON syntax.' };
    }
  }, [questionSource, selectedPack, rawJson]);

  const subsetSelection = useMemo(
    () => selectQuestionsForMatch(parsedPool.questions, requestedCount),
    [parsedPool.questions, requestedCount],
  );

  function handleGameTypeChange(nextType: GameType): void {
    setGameType(nextType);
    setMaxParticipants(nextType === 'TUG_OF_WAR' ? 10 : 100);
    if (nextType === 'LIVE_QUIZ' && scoringProfile === 'ACCURACY_PLUS_SPEED') {
      setScoringProfile('OFFICIAL_PDF');
    }
    setStepError('');
    setRequestId(makeRequestId());
  }

  function handleSelectPack(packId: string): void {
    setSelectedPackId(packId);
    const pack = questionPacks.find((p) => p.packId === packId);
    if (pack) {
      setRequestedCount(pack.questions.length);
    }
    setStepError('');
    setRequestId(makeRequestId());
  }

  async function handleRosterFile(file?: File): Promise<void> {
    if (!file) return;
    setRosterError('');
    try {
      const lower = file.name.toLowerCase();
      const result = await stageStudentRosterImport({
        fileName: file.name,
        ...(lower.endsWith('.xlsx')
          ? { arrayBuffer: await file.arrayBuffer() }
          : { textContent: await file.text() }),
      });
      setStagedRoster(result);
      if (result.validEntries.length === 0) {
        setRosterError('No valid student rows found in this file. Check Student ID (IDNO) vs Roll Number.');
      }
    } catch (err) {
      setStagedRoster(null);
      setRosterError(err instanceof Error ? err.message : 'Failed to parse roster file.');
    }
  }

  const wholeQuizTotalSec =
    Math.max(0, Math.round(wholeQuizHours)) * 3600 +
    Math.max(0, Math.round(wholeQuizMinutes)) * 60 +
    Math.max(0, Math.round(wholeQuizSeconds));

  function validateStep1(): string | null {
    if (!title.trim()) return 'Enter a competition title.';
    if (gameType === 'TUG_OF_WAR' && (maxParticipants < 2 || maxParticipants > 10)) {
      return 'Tug of War supports between 2 and 10 total players (maximum 5 per team).';
    }
    if (gameType === 'LIVE_QUIZ' && (maxParticipants < 1 || maxParticipants > 500)) {
      return 'Live Quiz supports between 1 and 500 concurrent participants.';
    }
    if (timerMode === 'WHOLE_QUIZ' && (wholeQuizTotalSec < 10 || wholeQuizTotalSec > 14_400)) {
      return 'Whole-quiz timer must be between 10 seconds and 4 hours (04:00:00). Rejecting zero or out-of-range duration.';
    }
    if (timerMode === 'PER_QUESTION' && uniformPerQuestionSec.trim() !== '') {
      const parsed = Number(uniformPerQuestionSec);
      if (!Number.isFinite(parsed) || parsed < 5 || parsed > 3600) {
        return 'Per-question override must be between 5 and 3,600 seconds (or leave blank to use pack timings).';
      }
    }
    if (scoringProfile === 'ACCURACY_NEGATIVE' && (negativeMarkingPoints < 0 || negativeMarkingPoints > 1000)) {
      return 'Negative marking penalty must be between 0 and 1,000 points.';
    }
    if (verificationMode === 'MATCH_ROSTER' && (!stagedRoster || stagedRoster.validEntries.length === 0)) {
      return 'Upload a valid student roster file or switch verification to Open / Permanent Student Registry.';
    }
    return null;
  }

  function validateStep2(): string | null {
    if (parsedPool.error) return parsedPool.error;
    if (!subsetSelection.ok) return subsetSelection.error ?? 'Select a valid question count.';
    return null;
  }

  function goToStep(target: WizardStep): void {
    setStepError('');
    if (target > step) {
      if (step === 1) {
        const err = validateStep1();
        if (err) {
          setStepError(err);
          return;
        }
      }
      if (target === 3) {
        const err1 = validateStep1();
        if (err1) {
          setStep(1);
          setStepError(err1);
          return;
        }
        const err2 = validateStep2();
        if (err2) {
          setStep(2);
          setStepError(err2);
          return;
        }
      }
    }
    setStep(target);
  }

  async function handleLaunch(): Promise<void> {
    setStepError('');
    const err1 = validateStep1();
    if (err1) {
      setStep(1);
      setStepError(err1);
      return;
    }
    const err2 = validateStep2();
    if (err2) {
      setStep(2);
      setStepError(err2);
      return;
    }

    const wholeQuizTimerSec =
      timerMode === 'WHOLE_QUIZ' ? wholeQuizTotalSec : null;
    const perQuestionOverride =
      timerMode === 'PER_QUESTION' && uniformPerQuestionSec.trim() !== ''
        ? Math.round(Number(uniformPerQuestionSec))
        : null;

    const authorizedRoster: readonly AuthorizedRosterEntry[] | undefined =
      verificationMode === 'MATCH_ROSTER' && stagedRoster
        ? stagedRoster.validEntries
        : undefined;

    try {
      const payload = buildCreateMatchPayload({
        requestId,
        title: title.trim(),
        gameType,
        mode: 'CUSTOM',
        resultRevealPolicy,
        officialTimeLimitSec: 60,
        maxParticipants,
        questionDistributionMode: gameType === 'TUG_OF_WAR' ? tugDistributionMode : undefined,
        usePermanentStudentRegistry: verificationMode === 'PERMANENT_REGISTRY',
        requireRosterVerification: verificationMode === 'MATCH_ROSTER',
        authorizedRoster,
        jumbleQuestions,
        perQuestionTimeLimitOverrideSec: perQuestionOverride,
        questions: subsetSelection.selected,
        customOptions: {
          scoringProfile,
          negativeMarkingPoints: scoringProfile === 'ACCURACY_NEGATIVE' ? negativeMarkingPoints : 0,
          allowAnswerChange:
            gameType === 'LIVE_QUIZ'
              ? timerMode === 'WHOLE_QUIZ'
                ? true
                : allowAnswerChange
              : false,
          allowCustomNavigation:
            gameType === 'LIVE_QUIZ'
              ? timerMode === 'WHOLE_QUIZ'
                ? true
                : allowCustomNavigation
              : false,
          wholeQuizTimerSec,
        },
      });
      await onCreateMatch(payload);
      setRequestId(makeRequestId());
    } catch (err) {
      setStepError(err instanceof Error ? err.message : 'Failed to build or create competition.');
    }
  }

  const activeProfileMeta =
    SCORING_PROFILES.find((p) => p.id === scoringProfile) ?? SCORING_PROFILES[0];

  return (
    <div className="min-w-0 space-y-6">
      {/* 3-Step Progress Stepper */}
      <div className="calm-panel rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-[11px] font-bold tracking-[0.18em] text-[#6C3CE9] uppercase">
              Competition Setup Wizard
            </p>
            <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-[#1D1628]">
              Create New Competition
            </h2>
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold text-[#544C63]">
            <Lock className="h-3.5 w-3.5 shrink-0 text-[#6C3CE9]" />
            <span>Rankings &amp; winners stay hidden until Admin publishes</span>
          </div>
        </div>

        <ol className="mt-6 grid gap-3 sm:grid-cols-3">
          {STEP_META.map((item) => {
            const isCurrent = step === item.step;
            const isComplete = step > item.step;
            return (
              <li key={item.step} className="min-w-0">
                <button
                  type="button"
                  onClick={() => goToStep(item.step)}
                  className={[
                    'flex w-full items-center gap-3.5 rounded-xl border px-4 py-3.5 text-left transition-all cursor-pointer',
                    isCurrent
                      ? 'border-[#6C3CE9] bg-[#EDE6FF]/70 text-[#1D1628]'
                      : isComplete
                        ? 'border-[#1FA971]/50 bg-[#DDF7EB]/60 text-[#116944]'
                        : 'border-[#DFD8C8] bg-[#FAF8F2] text-[#544C63] hover:border-[#1D1628]/40 hover:text-[#1D1628]',
                  ].join(' ')}
                >
                  <span
                    className={[
                      'grid h-8 w-8 shrink-0 place-items-center rounded-lg font-mono text-xs font-bold',
                      isCurrent
                        ? 'bg-[#6C3CE9] text-white'
                        : isComplete
                          ? 'bg-[#1FA971] text-white'
                          : 'bg-[#F3EFE4] text-[#544C63]',
                    ].join(' ')}
                  >
                    {isComplete ? <CheckCircle2 className="h-4 w-4" /> : item.step}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-display text-sm font-bold text-[#1D1628]">
                      {item.step}. {item.title}
                    </span>
                    <span className="block truncate text-[11px] text-[#544C63]">{item.subtitle}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {activeMatchBlocked && (
        <div className="flex items-start gap-3 rounded-xl border border-[#F5B700]/60 bg-[#FFF0D6] p-4 text-xs text-[#1D1628]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#8F6500]" />
          <div>
            <p className="font-bold">An active competition is currently running</p>
            <p className="mt-0.5 text-[#544C63]">
              {activeMatchTitle ? `"${activeMatchTitle}"` : 'Another match'} is still active. Only one
              live match can run at a time — finish or cancel it before launching a new competition.
            </p>
          </div>
        </div>
      )}

      {stepError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[#E64946]/45 bg-[#FDE5E4] px-4 py-3 text-xs font-semibold text-[#B32624]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{stepError}</span>
        </div>
      )}

      {/* STEP 1: CONFIGURATION */}
      {step === 1 && (
        <div className="calm-panel space-y-6 rounded-2xl p-5 sm:p-7">
          {/* Title & Format */}
          <div className="grid gap-5 lg:grid-cols-12">
            <div className="min-w-0 lg:col-span-6">
              <Input
                label="Competition Title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={160}
                placeholder="e.g. RGUKT Ongole Algorithms Round 1"
                hint="Displayed on the student join screen, projector stage, and archive."
              />
            </div>
            <div className="min-w-0 lg:col-span-6">
              <label className="mb-1.5 block text-xs font-bold text-[#1D1628]">
                Maximum Participants
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="number"
                  min={gameType === 'TUG_OF_WAR' ? 2 : 1}
                  max={gameType === 'TUG_OF_WAR' ? 10 : 500}
                  value={maxParticipants}
                  onChange={(e) => setMaxParticipants(Number(e.target.value) || 0)}
                  className="min-h-11 w-36 max-w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-3.5 py-2.5 font-mono text-sm font-bold text-[#1D1628] tabular-nums outline-none focus:border-[#6C3CE9]"
                />
                <p className="text-xs text-[#544C63]">
                  {gameType === 'TUG_OF_WAR'
                    ? 'Strict cap: up to 5 players per team (10 players total).'
                    : 'Enforced by the GameRoom server (up to 500 concurrent participants).'}
                </p>
              </div>
            </div>
          </div>

          {/* Game Type Selector */}
          <div>
            <p className="mb-2.5 text-xs font-bold text-[#1D1628]">Competition Format</p>
            <div className="grid gap-3.5 md:grid-cols-2">
              <button
                type="button"
                onClick={() => handleGameTypeChange('LIVE_QUIZ')}
                className={[
                  'min-w-0 rounded-xl border p-4 text-left transition-all cursor-pointer',
                  gameType === 'LIVE_QUIZ'
                    ? 'border-[#6C3CE9] bg-[#EDE6FF]/70 text-[#1D1628]'
                    : 'border-[#DFD8C8] bg-[#FAF8F2] text-[#544C63] hover:border-[#1D1628]/40',
                ].join(' ')}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-display text-base font-bold text-[#1D1628]">
                    <Zap className="h-4 w-4 text-[#6C3CE9]" />
                    Live Quiz
                  </span>
                  <span className="font-mono text-[11px] font-bold text-[#6C3CE9]">Individual</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#544C63]">
                  Up to 500 concurrent participants with independent timers, authoritative scoring,
                  live leaderboard ranking, and private post-match review.
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleGameTypeChange('TUG_OF_WAR')}
                className={[
                  'min-w-0 rounded-xl border p-4 text-left transition-all cursor-pointer',
                  gameType === 'TUG_OF_WAR'
                    ? 'border-[#E64946] bg-[#FFE0DC]/60 text-[#1D1628]'
                    : 'border-[#DFD8C8] bg-[#FAF8F2] text-[#544C63] hover:border-[#1D1628]/40',
                ].join(' ')}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-display text-base font-bold text-[#1D1628]">
                    <Swords className="h-4 w-4 text-[#E64946]" />
                    Tug of War
                  </span>
                  <span className="font-mono text-[11px] font-bold text-[#E64946]">
                    {TEAM_IDENTITIES.A.shortName} vs {TEAM_IDENTITIES.B.shortName}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#544C63]">
                  Two teams (1–5 players each, max 10 total). Backend scoring governs live rope
                  tension across all four scoring profiles.
                </p>
              </button>
            </div>
          </div>

          {/* Timer Mode: Strictly 2 Options */}
          <div className="border-t border-[#DFD8C8] pt-5">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-[#6C3CE9]" />
              <h3 className="font-display text-sm font-bold text-[#1D1628]">Timer Mode</h3>
            </div>
            <p className="mt-1 text-xs text-[#544C63]">
              Choose how the authoritative server deadline governs this competition.
            </p>

            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <button
                type="button"
                onClick={() => setTimerMode('PER_QUESTION')}
                className={[
                  'min-w-0 rounded-xl border p-4 text-left transition-all cursor-pointer',
                  timerMode === 'PER_QUESTION'
                    ? 'border-[#6C3CE9] bg-[#EDE6FF]/70 text-[#1D1628]'
                    : 'border-[#DFD8C8] bg-[#FAF8F2] text-[#544C63] hover:border-[#1D1628]/40',
                ].join(' ')}
              >
                <p className="font-display text-sm font-bold text-[#1D1628]">Per-Question Timer</p>
                <p className="mt-1 text-xs text-[#544C63]">
                  Each question runs on its own countdown timer from the question pack (or an
                  optional uniform override below).
                </p>
              </button>

              <button
                type="button"
                onClick={() => setTimerMode('WHOLE_QUIZ')}
                className={[
                  'min-w-0 rounded-xl border p-4 text-left transition-all cursor-pointer',
                  timerMode === 'WHOLE_QUIZ'
                    ? 'border-[#6C3CE9] bg-[#EDE6FF]/70 text-[#1D1628]'
                    : 'border-[#DFD8C8] bg-[#FAF8F2] text-[#544C63] hover:border-[#1D1628]/40',
                ].join(' ')}
              >
                <p className="font-display text-sm font-bold text-[#1D1628]">Whole-Quiz Timer</p>
                <p className="mt-1 text-xs text-[#544C63]">
                  One server-authoritative match deadline for the entire competition. Match ends
                  automatically when time expires.
                </p>
              </button>
            </div>

            {timerMode === 'PER_QUESTION' ? (
              <div className="calm-subpanel mt-3 flex flex-wrap items-center gap-3 rounded-xl p-4">
                <label className="text-xs font-semibold text-[#1D1628]">
                  Optional uniform time per question (sec):
                </label>
                <input
                  type="number"
                  min={5}
                  max={3600}
                  placeholder="Use pack timings"
                  value={uniformPerQuestionSec}
                  onChange={(e) => setUniformPerQuestionSec(e.target.value)}
                  className="min-h-10 w-40 max-w-full box-border rounded-xl border border-[#DFD8C8] bg-white px-3 py-1.5 font-mono text-xs text-[#1D1628] placeholder:text-[#544C63]/60 outline-none focus:border-[#6C3CE9]"
                />
                <span className="text-[11px] text-[#544C63]">
                  Leave blank to keep each question&apos;s own time limit.
                </span>
              </div>
            ) : (
              <div className="mt-3 space-y-3 rounded-xl border border-[#6C3CE9]/35 bg-[#EDE6FF]/50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#1D1628]">
                    Whole-Quiz Duration (Hours : Minutes : Seconds)
                  </span>
                  <span className="rounded-lg border border-[#6C3CE9]/30 bg-white px-2.5 py-1 font-mono text-xs font-extrabold text-[#4E23C4] tabular-nums">
                    Configured:{' '}
                    {`${String(Math.floor(wholeQuizTotalSec / 3600)).padStart(2, '0')}:${String(
                      Math.floor((wholeQuizTotalSec % 3600) / 60),
                    ).padStart(2, '0')}:${String(wholeQuizTotalSec % 60).padStart(2, '0')}`}{' '}
                    ({wholeQuizTotalSec.toLocaleString()}s)
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  {(
                    [
                      {
                        label: 'Hours',
                        value: wholeQuizHours,
                        min: 0,
                        max: 4,
                        onChange: (v: number) => setWholeQuizHours(Math.max(0, Math.min(4, v))),
                      },
                      {
                        label: 'Minutes',
                        value: wholeQuizMinutes,
                        min: 0,
                        max: 59,
                        onChange: (v: number) => setWholeQuizMinutes(Math.max(0, Math.min(59, v))),
                      },
                      {
                        label: 'Seconds',
                        value: wholeQuizSeconds,
                        min: 0,
                        max: 59,
                        onChange: (v: number) => setWholeQuizSeconds(Math.max(0, Math.min(59, v))),
                      },
                    ] as const
                  ).map((unit) => (
                    <div
                      key={unit.label}
                      className="flex flex-col items-center rounded-xl border border-[#DFD8C8] bg-white p-2.5"
                    >
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#544C63]">
                        {unit.label}
                      </span>
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={`Decrease ${unit.label}`}
                          onClick={() => unit.onChange(unit.value - 1)}
                          className="grid h-8 w-8 place-items-center rounded-lg border border-[#DFD8C8] bg-[#FAF8F2] text-sm font-black text-[#1D1628] hover:border-[#6C3CE9] cursor-pointer"
                        >
                          −
                        </button>
                        <input
                          type="number"
                          aria-label={`Whole quiz ${unit.label.toLowerCase()}`}
                          min={unit.min}
                          max={unit.max}
                          value={unit.value}
                          onChange={(e) => unit.onChange(Math.round(Number(e.target.value) || 0))}
                          className="h-8 w-14 rounded-lg border border-[#DFD8C8] bg-[#FAF8F2] text-center font-mono text-sm font-bold text-[#1D1628] tabular-nums outline-none focus:border-[#6C3CE9]"
                        />
                        <button
                          type="button"
                          aria-label={`Increase ${unit.label}`}
                          onClick={() => unit.onChange(unit.value + 1)}
                          className="grid h-8 w-8 place-items-center rounded-lg border border-[#DFD8C8] bg-[#FAF8F2] text-sm font-black text-[#1D1628] hover:border-[#6C3CE9] cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-[#544C63]">
                  Participants can move Previous / Next, Save &amp; Next, and Finish Quiz before the server deadline expires (10s min, 4h max).
                </p>
              </div>
            )}
          </div>

          {/* Scoring Profile */}
          <div className="border-t border-[#DFD8C8] pt-5">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-[#6C3CE9]" />
              <h3 className="font-display text-sm font-bold text-[#1D1628]">Scoring Profile</h3>
            </div>
            <p className="mt-1 text-xs text-[#544C63]">
              {gameType === 'TUG_OF_WAR'
                ? 'All four scoring profiles are enforced server-side and directly drive the authoritative Tug of War rope movement.'
                : 'Live Quiz exposes its three approved server-authoritative profiles: Accuracy Only, Official Standard, and Accuracy + Negative Marking.'}
            </p>

            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {(gameType === 'TUG_OF_WAR' ? SCORING_PROFILES : LIVE_QUIZ_SCORING_PROFILES).map(
                (profile) => {
                  const selected = scoringProfile === profile.id;
                  return (
                  <button
                    key={profile.id}
                    type="button"
                    onClick={() => setScoringProfile(profile.id)}
                    className={[
                      'min-w-0 rounded-xl border p-4 text-left transition-all cursor-pointer',
                      selected
                        ? 'border-[#6C3CE9] bg-[#EDE6FF]/70 text-[#1D1628]'
                        : 'border-[#DFD8C8] bg-[#FAF8F2] text-[#544C63] hover:border-[#1D1628]/40',
                    ].join(' ')}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-sm font-bold text-[#1D1628]">{profile.label}</span>
                      {selected && (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-[#6C3CE9]" />
                      )}
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#544C63]">
                      {gameType === 'TUG_OF_WAR'
                        ? profile.tugOfWarSummary
                        : profile.liveQuizSummary}
                    </p>
                    <p className="mt-2 rounded-lg border border-[#DFD8C8] bg-white px-2.5 py-2 text-[11px] leading-relaxed text-[#1D1628]">
                      {profile.id === 'OFFICIAL_PDF'
                        ? gameType === 'LIVE_QUIZ'
                          ? 'Example (60s question): correct at 6s = 554 pts; correct at 54s = 506 pts. Wrong / timeout = 0.'
                          : 'Example: if this question is worth 10 points, every correct answer adds 10 to the team; wrong / timeout = 0.'
                        : profile.id === 'ACCURACY_ONLY'
                          ? 'Example: a 10-point question gives +10 for correct, 0 for wrong or timeout. Speed does not change points.'
                          : profile.id === 'ACCURACY_PLUS_SPEED'
                            ? 'Example: 10 base points + 6 seconds remaining = 16 points. Faster correct answers earn more; wrong / timeout = 0.'
                            : 'Example: with a 10-point question and 2-point penalty, correct = +10 and wrong = −2. Timeout = 0.'}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] p-4 text-xs leading-relaxed text-[#544C63]">
              <p className="font-bold text-[#1D1628]">How to choose</p>
              <p className="mt-1">
                {gameType === 'LIVE_QUIZ'
                  ? 'Official PDF follows the competition rule (500 base points plus whole seconds remaining). Accuracy Only awards question base points regardless of speed; Accuracy + Negative Marking deducts your configured decimal penalty for wrong answers (0 for unanswered).'
                  : 'For Tug of War, Official PDF follows the document: each correct answer adds that question’s configured points to the team; wrong answers add zero. Accuracy + Speed and Negative Marking are optional custom variations. The rope moves from the server-calculated team score difference.'}
              </p>
              <p className="mt-2 font-medium text-[#1D1628]">
                Tie-breaker: if total scores are equal, the player / team with the lower total answer time ranks higher.
              </p>
            </div>

            {scoringProfile === 'ACCURACY_NEGATIVE' && (
              <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-[#F5B700]/60 bg-[#FFF0D6] p-4">
                <label className="text-xs font-bold text-[#1D1628]">
                  Negative Marking Penalty (points deducted per wrong answer):
                </label>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  step={0.5}
                  value={negativeMarkingPoints}
                  onChange={(e) => setNegativeMarkingPoints(Math.max(0, Number(e.target.value) || 0))}
                  className="min-h-10 w-28 max-w-full box-border rounded-xl border border-[#DFD8C8] bg-white px-3 py-1.5 font-mono text-xs font-bold text-[#1D1628] tabular-nums outline-none focus:border-[#6C3CE9]"
                />
                <span className="text-[11px] font-semibold text-[#8F6500]">
                  Unanswered questions score 0; wrong answers deduct {negativeMarkingPoints} pts.
                </span>
              </div>
            )}
          </div>

          {/* Jumbling & Format-Specific Controls */}
          <div className="grid gap-4 border-t border-[#DFD8C8] pt-5 md:grid-cols-2">
            <label className="calm-subpanel flex cursor-pointer items-start gap-3 rounded-xl p-4">
              <input
                type="checkbox"
                checked={jumbleQuestions}
                onChange={(e) => setJumbleQuestions(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#6C3CE9]"
              />
              <div className="min-w-0">
                <span className="flex items-center gap-1.5 font-display text-sm font-bold text-[#1D1628]">
                  <Shuffle className="h-3.5 w-3.5 text-[#6C3CE9]" />
                  Server-Side Question Jumbling
                </span>
                <p className="mt-1 text-xs text-[#544C63]">
                  Cryptographically shuffles question order on the server before storing in SQLite
                  so order stays consistent across reconnects and review.
                </p>
              </div>
            </label>

            {gameType === 'TUG_OF_WAR' ? (
              <div className="calm-subpanel min-w-0 rounded-xl p-4">
                <p className="font-display text-sm font-bold text-[#1D1628]">
                  Tug of War Question Distribution
                </p>
                <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                  {(['SHARED_SET', 'UNIQUE_PER_PLAYER'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setTugDistributionMode(mode)}
                      className={[
                        'min-h-10 flex-1 rounded-xl border px-3 py-2 text-xs font-bold transition-colors cursor-pointer',
                        tugDistributionMode === mode
                          ? 'border-[#6C3CE9] bg-[#EDE6FF] text-[#4E23C4]'
                          : 'border-[#DFD8C8] bg-white text-[#544C63] hover:text-[#1D1628]',
                      ].join(' ')}
                    >
                      {mode === 'SHARED_SET' ? 'Shared Set (All Players)' : 'Unique Per Player'}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="calm-subpanel min-w-0 space-y-2.5 rounded-xl p-4">
                <p className="font-display text-sm font-bold text-[#1D1628]">
                  Participant Interaction Options
                </p>
                <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#544C63]">
                  <input
                    type="checkbox"
                    checked={allowAnswerChange}
                    onChange={(e) => setAllowAnswerChange(e.target.checked)}
                    className="h-4 w-4 accent-[#6C3CE9]"
                  />
                  Allow participants to change their answer before the round closes
                </label>
                <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#544C63]">
                  <input
                    type="checkbox"
                    checked={allowCustomNavigation}
                    onChange={(e) => setAllowCustomNavigation(e.target.checked)}
                    className="h-4 w-4 accent-[#6C3CE9]"
                  />
                  Enable custom question navigation by host
                </label>
              </div>
            )}
          </div>

          {/* Answer Visibility & Result Publication */}
          <div className="border-t border-[#DFD8C8] pt-5">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-[#6C3CE9]" />
              <h3 className="font-display text-sm font-bold text-[#1D1628]">
                Answer Visibility &amp; Result Release
              </h3>
            </div>
            <p className="mt-1 text-xs text-[#544C63]">
              Enforced on the backend GameRoom Durable Object. The public leaderboard stays hidden until you click Publish Results.
            </p>
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              {(
                [
                  {
                    policy: 'IMMEDIATE' as ResultRevealPolicy,
                    title: 'Show Answers Immediately',
                    desc: 'Students see right/wrong feedback right after each submitted answer.',
                  },
                  {
                    policy: 'AFTER_ADMIN_PUBLISH' as ResultRevealPolicy,
                    title: 'Show Answers After Quiz',
                    desc: 'Hidden mid-quiz; unlocks in personal review once completed or published.',
                  },
                  {
                    policy: 'SCORE_ONLY' as ResultRevealPolicy,
                    title: 'Never Reveal Answers',
                    desc: 'Final scores publish after Admin approval, but answer keys stay hidden forever.',
                  },
                ] as const
              ).map((opt) => {
                const active = resultRevealPolicy === opt.policy;
                return (
                  <button
                    key={opt.policy}
                    type="button"
                    onClick={() => setResultRevealPolicy(opt.policy)}
                    className={[
                      'min-w-0 rounded-xl border p-3.5 text-left transition-all cursor-pointer',
                      active
                        ? 'border-[#6C3CE9] bg-[#EDE6FF]/70 text-[#1D1628]'
                        : 'border-[#DFD8C8] bg-[#FAF8F2] text-[#544C63] hover:border-[#1D1628]/40',
                    ].join(' ')}
                  >
                    <p className="font-display text-xs font-bold text-[#1D1628]">{opt.title}</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-[#544C63]">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Student Verification */}
          <div className="border-t border-[#DFD8C8] pt-5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#6C3CE9]" />
              <h3 className="font-display text-sm font-bold text-[#1D1628]">
                Student Identity Verification
              </h3>
            </div>
            <p className="mt-1 text-xs text-[#544C63]">
              Control who can join this competition using their 7-character Student ID (distinct from class Roll Number).
            </p>

            <div className="mt-3 grid gap-3 md:grid-cols-3">
              {[
                {
                  id: 'OPEN' as const,
                  label: 'Open Campus Entry',
                  desc: 'Validates 7-character Student ID format; no pre-registered roster required.',
                  icon: Users,
                },
                {
                  id: 'PERMANENT_REGISTRY' as const,
                  label: 'Permanent Registry (D1)',
                  desc: 'Verifies Student ID against the permanent campus Student Registry automatically.',
                  icon: Database,
                },
                {
                  id: 'MATCH_ROSTER' as const,
                  label: 'Match-Specific Roster',
                  desc: 'Upload a CSV, XLSX, or JSON list of authorized Student IDs for this match only.',
                  icon: FileSpreadsheet,
                },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = verificationMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setVerificationMode(opt.id)}
                    className={[
                      'min-w-0 rounded-xl border p-3.5 text-left transition-all cursor-pointer',
                      active
                        ? 'border-[#6C3CE9] bg-[#EDE6FF]/70 text-[#1D1628]'
                        : 'border-[#DFD8C8] bg-[#FAF8F2] text-[#544C63] hover:border-[#1D1628]/40',
                    ].join(' ')}
                  >
                    <span className="flex items-center gap-2 font-display text-xs font-bold text-[#1D1628]">
                      <Icon className="h-3.5 w-3.5 text-[#6C3CE9]" />
                      {opt.label}
                    </span>
                    <p className="mt-1 text-[11px] leading-relaxed text-[#544C63]">{opt.desc}</p>
                  </button>
                );
              })}
            </div>

            {verificationMode === 'MATCH_ROSTER' && (
              <div className="calm-subpanel mt-3 space-y-3 rounded-xl p-4">
                <input
                  ref={rosterFileRef}
                  type="file"
                  accept=".xlsx,.csv,.json"
                  className="hidden"
                  onChange={(e) => {
                    void handleRosterFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-[#544C63]">
                    Upload authorized student list (maps <code className="rounded bg-white px-1 font-mono text-[#1D1628]">IDNO</code> to
                    Student ID; never substitutes Roll Number).
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => rosterFileRef.current?.click()}
                  >
                    Upload Roster File
                  </Button>
                </div>
                {rosterError && <p className="text-xs font-semibold text-[#B32624]">{rosterError}</p>}
                {stagedRoster && (
                  <div className="rounded-xl border border-[#1FA971]/40 bg-[#DDF7EB] px-3.5 py-2.5 text-xs font-semibold text-[#116944] tabular-nums">
                    Authorized: <strong>{stagedRoster.validEntries.length}</strong> students ·
                    Duplicates skipped: {stagedRoster.duplicateRows.length} · Invalid rows:{' '}
                    {stagedRoster.invalidRows.length}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Step 1 Footer */}
          <div className="flex items-center justify-end border-t border-[#DFD8C8] pt-5">
            <Button
              type="button"
              variant="primary"
              onClick={() => goToStep(2)}
              rightIcon={<ArrowRight className="h-4 w-4" />}
            >
              Continue to Questions
            </Button>
          </div>
        </div>
      )}

      {/* STEP 2: QUESTIONS */}
      {step === 2 && (
        <div className="calm-panel space-y-6 rounded-2xl p-5 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-display text-lg font-bold text-[#1D1628]">
                Select Question Source &amp; Count
              </h3>
              <p className="mt-0.5 text-xs text-[#544C63]">
                Choose a saved question pack and specify exactly how many questions to include in this competition.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setQuestionSource('pack')}
                className={[
                  'min-h-9 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer',
                  questionSource === 'pack'
                    ? 'border-[#6C3CE9] bg-[#EDE6FF] text-[#4E23C4]'
                    : 'border-[#DFD8C8] bg-[#FAF8F2] text-[#544C63] hover:text-[#1D1628]',
                ].join(' ')}
              >
                Question Pack Library
              </button>
              <button
                type="button"
                onClick={() => setQuestionSource('raw')}
                className={[
                  'min-h-9 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer',
                  questionSource === 'raw'
                    ? 'border-[#6C3CE9] bg-[#EDE6FF] text-[#4E23C4]'
                    : 'border-[#DFD8C8] bg-[#FAF8F2] text-[#544C63] hover:text-[#1D1628]',
                ].join(' ')}
              >
                Paste Raw JSON
              </button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={onOpenQuestionBank}
                leftIcon={<Plus className="h-3.5 w-3.5" />}
              >
                Manage Packs
              </Button>
            </div>
          </div>

          {questionSource === 'pack' ? (
            <div className="space-y-4">
              {questionPacks.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#DFD8C8] bg-[#FAF8F2] p-8 text-center">
                  <Layers className="mx-auto h-8 w-8 text-[#544C63]" />
                  <p className="mt-2 text-sm font-bold text-[#1D1628]">No question packs saved yet</p>
                  <p className="mt-1 text-xs text-[#544C63]">
                    Open the Question Bank to create or import a CSV, Excel, or JSON pack.
                  </p>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    className="mt-4"
                    onClick={onOpenQuestionBank}
                  >
                    Open Question Bank
                  </Button>
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {questionPacks.map((pack) => {
                    const active = selectedPack?.packId === pack.packId;
                    return (
                      <button
                        key={pack.packId}
                        type="button"
                        onClick={() => handleSelectPack(pack.packId)}
                        className={[
                          'min-w-0 rounded-xl border p-4 text-left transition-all cursor-pointer',
                          active
                            ? 'border-[#6C3CE9] bg-[#EDE6FF]/70 text-[#1D1628]'
                            : 'border-[#DFD8C8] bg-[#FAF8F2] text-[#544C63] hover:border-[#1D1628]/40',
                        ].join(' ')}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-display text-sm font-bold text-[#1D1628] line-clamp-1">
                            {pack.title}
                          </span>
                          <span className="shrink-0 font-mono text-xs font-bold text-[#6C3CE9] tabular-nums">
                            {pack.questions.length}Q
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[#544C63] line-clamp-1">
                          {pack.topic || 'General'}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="min-w-0">
              <label className="mb-1.5 block text-xs font-bold text-[#1D1628]">
                Paste Validated NIMBUS Question JSON
              </label>
              <textarea
                rows={8}
                value={rawJson}
                onChange={(e) => setRawJson(e.target.value)}
                placeholder='{ "questions": [ { "questionId": "q_001", "orderIndex": 0, ... } ] }'
                className="w-full max-w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] p-3.5 font-mono text-xs text-[#1D1628] placeholder:text-[#544C63]/50 outline-none focus:border-[#6C3CE9]"
              />
            </div>
          )}

          {/* Question Count Selector */}
          <div className="calm-subpanel rounded-xl p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="font-display text-sm font-bold text-[#1D1628]">
                  Number of Questions to Include
                </p>
                <p className="mt-0.5 text-xs text-[#544C63]">
                  Available in selected source:{' '}
                  <strong className="font-mono text-[#1D1628] tabular-nums">
                    {parsedPool.questions.length}
                  </strong>
                  {jumbleQuestions
                    ? ' · Server will cryptographically jumble question order on match creation.'
                    : ' · Delivered in pack order.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={requestedCount}
                  onChange={(e) => setRequestedCount(Number(e.target.value) || 0)}
                  aria-label="Number of questions to include"
                  className="min-h-10 w-24 box-border rounded-xl border border-[#DFD8C8] bg-white px-3 py-2 font-mono text-sm font-bold text-[#1D1628] tabular-nums outline-none focus:border-[#6C3CE9]"
                />
                {[5, 10, 20].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={parsedPool.questions.length < preset}
                    onClick={() => setRequestedCount(preset)}
                    className="min-h-10 rounded-xl border border-[#DFD8C8] bg-white px-2.5 py-2 font-mono text-xs font-bold text-[#544C63] transition-colors hover:border-[#6C3CE9] hover:text-[#1D1628] disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    {preset}Q
                  </button>
                ))}
                {parsedPool.questions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setRequestedCount(parsedPool.questions.length)}
                    className="min-h-10 rounded-xl border border-[#6C3CE9]/35 bg-[#EDE6FF] px-3 py-2 font-mono text-xs font-bold text-[#4E23C4] hover:bg-[#E1D4FF]"
                  >
                    All ({parsedPool.questions.length})
                  </button>
                )}
              </div>
            </div>

            {!subsetSelection.ok && (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-xl border border-[#E64946]/45 bg-[#FDE5E4] px-3.5 py-2.5 text-xs font-semibold text-[#B32624]"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{subsetSelection.error}</span>
              </div>
            )}
          </div>

          {/* Question List Preview */}
          {subsetSelection.ok && subsetSelection.selected.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#544C63]">
                <span>
                  Previewing <strong className="text-[#1D1628]">{subsetSelection.selected.length}</strong>{' '}
                  selected questions
                </span>
                <span>Server-authoritative rules · Clean schema</span>
              </div>
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {subsetSelection.selected.map((q, idx) => (
                  <div
                    key={`${q.questionId}-${idx}`}
                    className="flex items-start justify-between gap-3 rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#1D1628] line-clamp-2">
                        <span className="mr-2 font-mono font-bold text-[#6C3CE9]">#{idx + 1}</span>
                        {q.prompt}
                      </p>
                      <p className="mt-1 text-[11px] text-[#544C63]">
                        {q.questionType === 'EXACT_MATCH' ? 'Short Answer' : `${q.options.length} Options`}
                        {q.topic ? ` · ${q.topic}` : ''}
                      </p>
                    </div>
                    <div className="shrink-0 text-right font-mono text-[11px] text-[#544C63] tabular-nums">
                      <div>
                        {timerMode === 'PER_QUESTION' && uniformPerQuestionSec.trim()
                          ? `${uniformPerQuestionSec}s`
                          : `${q.timeLimitSec}s`}
                      </div>
                      <div className="font-bold text-[#6C3CE9]">{q.basePoints} pts</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Step 2 Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#DFD8C8] pt-5">
            <Button
              type="button"
              variant="secondary"
              onClick={() => goToStep(1)}
              leftIcon={<ArrowLeft className="h-4 w-4" />}
            >
              Back to Configuration
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={!subsetSelection.ok}
              onClick={() => goToStep(3)}
              rightIcon={<ArrowRight className="h-4 w-4" />}
            >
              Review Competition
            </Button>
          </div>
        </div>
      )}

      {/* STEP 3: REVIEW & LAUNCH */}
      {step === 3 && (
        <div className="calm-panel space-y-6 rounded-2xl p-5 sm:p-7">
          <div>
            <p className="text-[11px] font-bold tracking-[0.16em] text-[#116944] uppercase">
              Final Pre-Launch Check
            </p>
            <h3 className="mt-1 font-display text-xl font-bold text-[#1D1628]">{title.trim()}</h3>
            <p className="mt-1 text-xs text-[#544C63]">
              Confirm all authoritative server rules below before provisioning the live GameRoom.
            </p>
          </div>

          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="calm-subpanel rounded-xl p-4">
              <dt className="text-[11px] font-bold uppercase tracking-wider text-[#544C63]">Format</dt>
              <dd className="mt-1 font-display text-sm font-bold text-[#1D1628]">
                {gameType === 'LIVE_QUIZ' ? 'Live Quiz (Individual)' : 'Tug of War (Team A vs B)'}
              </dd>
              {gameType === 'TUG_OF_WAR' && (
                <dd className="mt-0.5 text-[11px] text-[#544C63]">
                  {tugDistributionMode === 'SHARED_SET' ? 'Shared Question Set' : 'Unique Per Player'}
                </dd>
              )}
            </div>

            <div className="calm-subpanel rounded-xl p-4">
              <dt className="text-[11px] font-bold uppercase tracking-wider text-[#544C63]">Timer Mode</dt>
              <dd className="mt-1 font-display text-sm font-bold text-[#1D1628]">
                {formatTimerMode(
                  timerMode,
                  timerMode === 'WHOLE_QUIZ' ? wholeQuizTotalSec : null,
                )}
              </dd>
              {timerMode === 'PER_QUESTION' && (
                <dd className="mt-0.5 text-[11px] text-[#544C63]">
                  {uniformPerQuestionSec.trim()
                    ? `Uniform ${uniformPerQuestionSec}s per question`
                    : 'Uses each question’s configured time limit'}
                </dd>
              )}
            </div>

            <div className="calm-subpanel rounded-xl p-4">
              <dt className="text-[11px] font-bold uppercase tracking-wider text-[#544C63]">Scoring Profile</dt>
              <dd className="mt-1 font-display text-sm font-bold text-[#1D1628]">
                {activeProfileMeta.label}
              </dd>
              <dd className="mt-0.5 text-[11px] text-[#544C63]">
                {scoringProfile === 'ACCURACY_NEGATIVE'
                  ? `-${negativeMarkingPoints} pts penalty on wrong answers`
                  : formatScoringProfile(scoringProfile)}
              </dd>
            </div>

            <div className="calm-subpanel rounded-xl p-4">
              <dt className="text-[11px] font-bold uppercase tracking-wider text-[#544C63]">Questions</dt>
              <dd className="mt-1 font-mono text-sm font-bold text-[#6C3CE9] tabular-nums">
                {subsetSelection.selected.length} questions
              </dd>
              <dd className="mt-0.5 text-[11px] text-[#544C63]">
                {questionSource === 'pack' && selectedPack
                  ? `From "${selectedPack.title}"`
                  : 'From pasted JSON'}
                {jumbleQuestions ? ' · Server Jumbled' : ' · Pack Order'}
              </dd>
            </div>

            <div className="calm-subpanel rounded-xl p-4">
              <dt className="text-[11px] font-bold uppercase tracking-wider text-[#544C63]">Capacity</dt>
              <dd className="mt-1 font-mono text-sm font-bold text-[#1D1628] tabular-nums">
                Max {maxParticipants} {gameType === 'TUG_OF_WAR' ? 'players (5/team)' : 'participants'}
              </dd>
              <dd className="mt-0.5 text-[11px] text-[#544C63]">
                {verificationMode === 'PERMANENT_REGISTRY'
                  ? 'Verified via Permanent D1 Student Registry'
                  : verificationMode === 'MATCH_ROSTER'
                    ? `Match Roster (${stagedRoster?.validEntries.length ?? 0} students)`
                    : 'Open entry (7-char Student ID format)'}
              </dd>
            </div>

            <div className="calm-subpanel rounded-xl p-4">
              <dt className="text-[11px] font-bold uppercase tracking-wider text-[#544C63]">Answer &amp; Result Visibility</dt>
              <dd className="mt-1 font-display text-sm font-bold text-[#116944]">
                {formatRevealPolicy(resultRevealPolicy)}
              </dd>
              <dd className="mt-0.5 text-[11px] text-[#544C63]">
                Public leaderboard, Top 3 winners, and global rank stay private until Admin publishes.
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#DFD8C8] pt-5">
            <Button
              type="button"
              variant="secondary"
              onClick={() => goToStep(2)}
              leftIcon={<ArrowLeft className="h-4 w-4" />}
            >
              Back to Questions
            </Button>

            <Button
              type="button"
              variant="primary"
              loading={busy}
              disabled={busy || activeMatchBlocked}
              onClick={() => void handleLaunch()}
              leftIcon={<Sparkles className="h-4 w-4" />}
            >
              {busy ? 'Provisioning GameRoom…' : 'Launch Competition'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
