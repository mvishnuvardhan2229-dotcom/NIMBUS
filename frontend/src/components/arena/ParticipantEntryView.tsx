import type { FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Lock,
  RefreshCw,
  ShieldCheck,
  Swords,
  Trophy,
  Users,
  Wifi,
  Zap,
} from 'lucide-react';
import type { PublicMatchStatusResponse, VerifyStudentResponse } from '../../contracts/api';
import { formatMatchStatus } from '../../lib/match-rules';
import {
  shouldShowTeamSelector,
  type ParticipantEntryIntent,
} from '../../lib/participant-entry';
import type { StoredStudentSession } from '../../lib/student-session';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { LiveQuizMascot } from '../ui/Mascots';
import { MatchTypeBadge } from '../ui/StatusBadge';

export interface ParticipantEntryViewProps {
  readonly effectiveMode: ParticipantEntryIntent;
  readonly onSelectMode: (mode: ParticipantEntryIntent) => void;
  readonly matchId: string;
  readonly onMatchIdChange: (value: string) => void;
  readonly displayName: string;
  readonly onDisplayNameChange: (value: string) => void;
  readonly studentId: string;
  readonly onStudentIdChange: (value: string) => void;
  readonly manualRollNumber: string;
  readonly onManualRollNumberChange: (value: string) => void;
  readonly manualBranch: string;
  readonly onManualBranchChange: (value: string) => void;
  readonly manualSection: string;
  readonly onManualSectionChange: (value: string) => void;
  readonly teamId: 'A' | 'B';
  readonly onTeamIdChange: (team: 'A' | 'B') => void;
  readonly previewMatch: PublicMatchStatusResponse | null;
  readonly checkingMatch: boolean;
  readonly onCheckMatch: () => void;
  readonly verifyingStudent: boolean;
  readonly studentVerification: VerifyStudentResponse | null;
  readonly onVerifyStudent: () => void;
  readonly onResetVerification: () => void;
  readonly savedSession: StoredStudentSession | null;
  readonly onResumeSavedSession: () => void;
  readonly onDismissSavedSession: () => void;
  readonly busy: boolean;
  readonly error: string;
  readonly teamPromptNotice: string;
  readonly onSubmit: (e: FormEvent<HTMLFormElement>) => void;
}

const STUDENT_ID_REGEX = /^(?:\d{7}|[ONSR]\d{6})$/;

function StudentVerificationBlock(props: {
  readonly matchId: string;
  readonly studentId: string;
  readonly onStudentIdChange: (value: string) => void;
  readonly displayName: string;
  readonly onDisplayNameChange: (value: string) => void;
  readonly manualRollNumber: string;
  readonly onManualRollNumberChange: (value: string) => void;
  readonly manualBranch: string;
  readonly onManualBranchChange: (value: string) => void;
  readonly manualSection: string;
  readonly onManualSectionChange: (value: string) => void;
  readonly previewMatch: PublicMatchStatusResponse | null;
  readonly verifyingStudent: boolean;
  readonly studentVerification: VerifyStudentResponse | null;
  readonly onVerifyStudent: () => void;
  readonly onResetVerification: () => void;
}) {
  const {
    matchId,
    studentId,
    onStudentIdChange,
    displayName,
    onDisplayNameChange,
    manualRollNumber,
    onManualRollNumberChange,
    manualBranch,
    onManualBranchChange,
    manualSection,
    onManualSectionChange,
    previewMatch,
    verifyingStudent,
    studentVerification,
    onVerifyStudent,
    onResetVerification,
  } = props;

  const isStrictMode =
    previewMatch?.verificationMode === 'PERMANENT_REGISTRY' ||
    previewMatch?.verificationMode === 'MATCH_ROSTER' ||
    Boolean(previewMatch?.rosterVerificationRequired) ||
    Boolean(previewMatch?.usePermanentStudentRegistry);

  const validStudentIdFormat = STUDENT_ID_REGEX.test(studentId.trim().toUpperCase());
  const canClickCheck = validStudentIdFormat && !verifyingStudent;
  const isVerified = Boolean(studentVerification?.verified && studentVerification.student);
  const isRejected = Boolean(studentVerification && !studentVerification.canJoin);
  const isManualUnverified = Boolean(
    studentVerification && !studentVerification.verified && studentVerification.allowManualEntry,
  );
  const showManualFields = isManualUnverified || (!studentVerification && !isStrictMode);

  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <Input
              label={isStrictMode ? 'Campus Student ID (Required)' : 'Student ID'}
              placeholder="O220321 or 2100001"
              value={studentId}
              disabled={isVerified}
              onChange={(e) =>
                onStudentIdChange(
                  e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 7),
                )
              }
              required
              inputMode="text"
              pattern="(\d{7}|[ONSRonsr]\d{6})"
              maxLength={7}
            />
          </div>
          {isVerified ? (
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={onResetVerification}
            >
              Change ID
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="md"
              loading={verifyingStudent}
              disabled={!canClickCheck}
              onClick={onVerifyStudent}
            >
              Check ID
            </Button>
          )}
        </div>
        <p className="mt-1.5 text-xs text-[#544C63]">
          Enter your 7-character Student ID (e.g. O220321) and tap Check ID — works even before entering a Match Code.
        </p>
      </div>

      {/* Verified Student Info Card */}
      {isVerified && studentVerification?.student && (
        <div
          role="status"
          className="rounded-2xl border-2 border-[#1D1628] bg-[#DDF7EB] p-4 shadow-[2px_2px_0px_#1D1628]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-extrabold text-[#116944]">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {studentVerification.identitySource === 'MATCH_ROSTER'
                ? 'Found on match list!'
                : 'Found in campus directory!'}
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#116944]">
              <Lock className="h-3 w-3" />
              Locked in
            </span>
          </div>

          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 border-t-2 border-dashed border-[#1FA971]/40 pt-3 text-xs sm:grid-cols-3">
            <div className="col-span-2 sm:col-span-2">
              <dt className="text-[11px] font-bold text-[#116944]">Name</dt>
              <dd className="mt-0.5 font-display text-sm font-black text-[#1D1628]">
                {studentVerification.student.fullName}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-bold text-[#116944]">Student ID</dt>
              <dd className="mt-0.5 font-mono text-sm font-black text-[#1D1628]">
                {studentVerification.student.studentId}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-bold text-[#116944]">Branch</dt>
              <dd className="mt-0.5 font-bold text-[#1D1628]">
                {studentVerification.student.branch || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-bold text-[#116944]">Section</dt>
              <dd className="mt-0.5 font-bold text-[#1D1628]">
                {studentVerification.student.section || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-bold text-[#116944]">Roll No.</dt>
              <dd className="mt-0.5 font-mono font-bold text-[#1D1628]">
                {studentVerification.student.rollNumber || '—'}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {/* Rejected in Strict Mode */}
      {isRejected && studentVerification && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border-2 border-[#1D1628] bg-[#FDE5E4] p-4 text-xs text-[#1D1628]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#E64946]" />
          <div>
            <p className="font-extrabold text-[#B32624]">Student ID Not on List</p>
            <p className="mt-1 leading-relaxed text-[#544C63]">{studentVerification.message}</p>
          </div>
        </div>
      )}

      {/* Directory Not Found / Open Mode Notice */}
      {isManualUnverified && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border-2 border-[#1D1628] bg-[#FFF0D6] p-3.5 text-xs text-[#1D1628]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#8F6500]" />
          <div>
            <p className="font-extrabold">
              {matchId.trim().length < 4 ? 'Not Found in Campus Registry' : 'Not on Registry · Open Entry Available'}
            </p>
            <p className="mt-0.5 text-[#544C63]">
              {studentVerification?.message ||
                "Didn't spot that ID in the directory yet — ask your Admin to add your Student ID, or enter your name if joining an Open competition."}
            </p>
          </div>
        </div>
      )}

      {/* Prompt to click Check in Strict Mode */}
      {isStrictMode && !studentVerification && (
        <div className="rounded-xl border-2 border-[#1D1628] bg-[#EDE6FF] px-3.5 py-2.5 text-xs font-semibold text-[#1D1628]">
          This match checks Student IDs against the campus list. Type yours above and tap{' '}
          <strong>Check ID</strong>!
        </div>
      )}

      {/* Manual Entry Fields */}
      {showManualFields && !isVerified && !isRejected && (
        <div className="space-y-4">
          <Input
            label={isManualUnverified ? 'Your Name' : 'Nickname / Name'}
            placeholder="How should we show you on the board?"
            value={displayName}
            onChange={(e) => onDisplayNameChange(e.target.value)}
            required
            maxLength={48}
          />
          {isManualUnverified && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Input
                label="Branch (optional)"
                placeholder="e.g. CSE"
                value={manualBranch}
                onChange={(e) => onManualBranchChange(e.target.value)}
                maxLength={32}
              />
              <Input
                label="Section (optional)"
                placeholder="e.g. A"
                value={manualSection}
                onChange={(e) => onManualSectionChange(e.target.value)}
                maxLength={32}
              />
              <Input
                label="Roll No. (optional)"
                placeholder="e.g. 42"
                value={manualRollNumber}
                onChange={(e) => onManualRollNumberChange(e.target.value)}
                maxLength={24}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ParticipantEntryView({
  effectiveMode,
  onSelectMode,
  matchId,
  onMatchIdChange,
  displayName,
  onDisplayNameChange,
  studentId,
  onStudentIdChange,
  manualRollNumber,
  onManualRollNumberChange,
  manualBranch,
  onManualBranchChange,
  manualSection,
  onManualSectionChange,
  teamId,
  onTeamIdChange,
  previewMatch,
  checkingMatch,
  onCheckMatch,
  verifyingStudent,
  studentVerification,
  onVerifyStudent,
  onResetVerification,
  savedSession,
  onResumeSavedSession,
  onDismissSavedSession,
  busy,
  error,
  teamPromptNotice,
  onSubmit,
}: ParticipantEntryViewProps) {
  const showTeamSelection = shouldShowTeamSelector(effectiveMode);
  const matchUnavailable = Boolean(
    previewMatch && previewMatch.status !== 'LOBBY' && previewMatch.status !== 'CREATED',
  );
  const joinBlockedByVerification = Boolean(studentVerification && !studentVerification.canJoin);
  const submitDisabled = busy || matchUnavailable || joinBlockedByVerification;

  return (
    <div className="space-y-6">
      {/* Interactive Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div
          role="group"
          aria-label="Choose participant login mode"
          className="inline-flex w-full rounded-2xl border-2 border-[#1D1628] bg-[#F3EFE4] p-1.5 shadow-[3px_3px_0px_#1D1628] sm:w-auto"
        >
          <button
            type="button"
            onClick={() => onSelectMode('arena')}
            aria-pressed={effectiveMode === 'arena'}
            className={[
              'inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-extrabold whitespace-nowrap transition-all cursor-pointer sm:flex-none',
              effectiveMode === 'arena'
                ? 'border-2 border-[#1D1628] bg-[#6C3CE9] text-white shadow-[2px_2px_0px_#1D1628]'
                : 'border-2 border-transparent text-[#544C63] hover:text-[#1D1628]',
            ].join(' ')}
          >
            <Trophy className="h-4 w-4 shrink-0" />
            <span>Live Quiz</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectMode('team')}
            aria-pressed={effectiveMode === 'team'}
            className={[
              'inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-extrabold whitespace-nowrap transition-all cursor-pointer sm:flex-none',
              effectiveMode === 'team'
                ? 'border-2 border-[#1D1628] bg-[#F5B700] text-[#1D1628] shadow-[2px_2px_0px_#1D1628]'
                : 'border-2 border-transparent text-[#544C63] hover:text-[#1D1628]',
            ].join(' ')}
          >
            <Swords className="h-4 w-4 shrink-0" />
            <span>Tug of War</span>
          </button>
        </div>

        <p className="text-xs font-bold text-[#544C63]">
          {effectiveMode === 'arena'
            ? 'Solo Speed Run · Play against the hall'
            : '5v5 Team Battle · Pick Solaris or Cobalt'}
        </p>
      </div>

      {savedSession ? (
        <div className="rounded-2xl border-2 border-[#1D1628] bg-[#DDF7EB] p-4 shadow-[3px_3px_0px_#1D1628] sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-black text-[#1D1628]">
                Hey {savedSession.displayName}, you&apos;re still in this game!
              </p>
              <p className="mt-1 text-xs font-semibold text-[#116944]">
                Match <span className="font-mono font-bold">{savedSession.matchId}</span>
                {savedSession.teamId ? ` · Team ${savedSession.teamId}` : ' · Live Quiz'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="emerald"
                loading={busy}
                onClick={onResumeSavedSession}
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              >
                Jump Back In
              </Button>
              <Button size="sm" variant="secondary" onClick={onDismissSavedSession}>
                Dismiss
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {!showTeamSelection ? (
        /* ==============================================================
           ENTER ARENA — LIVE QUIZ INDIVIDUAL LOGIN
           ============================================================== */
        <section
          aria-label="Live Quiz participant login"
          className="tactile-card-lg grid overflow-hidden rounded-3xl bg-white lg:grid-cols-[1.15fr_0.85fr]"
        >
          <div className="min-w-0 p-5 sm:p-9">
            <div className="inline-flex items-center gap-2 rounded-full border-2 border-[#1D1628] bg-[#EDE6FF] px-3 py-1 text-xs font-extrabold text-[#4E23C4]">
              <Trophy className="h-3.5 w-3.5 shrink-0" />
              <span>Live Quiz · Solo Speed Run</span>
            </div>
            <h1 className="mt-3 font-display text-3xl font-black tracking-tight text-[#1D1628] sm:text-4xl">
              Jump into the Quiz
            </h1>
            <p className="mt-2 max-w-lg text-sm font-medium text-[#544C63]">
              Type the match code from the big screen, check your Student ID, and you&apos;re in.
            </p>

            <form onSubmit={onSubmit} className="mt-6 space-y-5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="min-w-0 flex-1">
                  <Input
                    label="Match Code"
                    placeholder="e.g. m_a1b2c3d4"
                    value={matchId}
                    onChange={(e) => onMatchIdChange(e.target.value.trim())}
                    required
                    minLength={4}
                    maxLength={64}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  loading={checkingMatch}
                  disabled={matchId.trim().length < 4}
                  onClick={onCheckMatch}
                >
                  Find Match
                </Button>
              </div>

              {previewMatch ? (
                <div
                  className={[
                    'rounded-2xl border-2 border-[#1D1628] px-4 py-3.5',
                    matchUnavailable ? 'bg-[#FFF0D6]' : 'bg-[#EDE6FF]',
                  ].join(' ')}
                >
                  <MatchTypeBadge gameType={previewMatch.gameType} mode={previewMatch.mode} />
                  <p className="mt-1.5 font-display text-base font-black text-[#1D1628]">
                    {previewMatch.title}
                  </p>
                  <p className="mt-1 text-xs font-semibold text-[#544C63]">
                    {formatMatchStatus(previewMatch.status)} · {previewMatch.questionCount} questions
                    {previewMatch.timerMode === 'WHOLE_QUIZ'
                      ? ' · Whole-Quiz Timer'
                      : ' · Per-Question Timer'}
                  </p>
                  {matchUnavailable && (
                    <p className="mt-2 text-xs font-extrabold text-[#B32624]">
                      Heads up: this game is {formatMatchStatus(previewMatch.status).toLowerCase()} and
                      isn&apos;t taking new players right now.
                    </p>
                  )}
                </div>
              ) : null}

              <StudentVerificationBlock
                matchId={matchId}
                studentId={studentId}
                onStudentIdChange={onStudentIdChange}
                displayName={displayName}
                onDisplayNameChange={onDisplayNameChange}
                manualRollNumber={manualRollNumber}
                onManualRollNumberChange={onManualRollNumberChange}
                manualBranch={manualBranch}
                onManualBranchChange={onManualBranchChange}
                manualSection={manualSection}
                onManualSectionChange={onManualSectionChange}
                previewMatch={previewMatch}
                verifyingStudent={verifyingStudent}
                studentVerification={studentVerification}
                onVerifyStudent={onVerifyStudent}
                onResetVerification={onResetVerification}
              />

              {error ? (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border-2 border-[#1D1628] bg-[#FDE5E4] p-3.5 text-xs font-bold text-[#B32624]"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : null}

              <Button
                type="submit"
                size="lg"
                fullWidth
                loading={busy}
                disabled={submitDisabled}
                rightIcon={<ArrowRight className="h-4 w-4" />}
              >
                Enter Arena
              </Button>
            </form>
          </div>

          {/* Right Friendly Cartoon Preview Panel */}
          <aside className="flex min-w-0 flex-col justify-between border-t-2 border-[#1D1628] bg-[#FAF8F2] p-6 sm:p-8 lg:border-t-0 lg:border-l-2">
            <div>
              <div className="overflow-hidden rounded-2xl border-2 border-[#1D1628] bg-[#EDE6FF]">
                <LiveQuizMascot className="h-auto w-full" />
              </div>

              <div className="mt-5 rounded-2xl border-2 border-[#1D1628] bg-white p-4">
                <p className="font-display text-lg font-black text-[#1D1628]">
                  Quick Tips to Win
                </p>
                <p className="mt-1 text-xs leading-relaxed font-medium text-[#544C63]">
                  Once the host starts the match, answer at your own speed—quicker right answers
                  rack up extra bonus points!
                </p>
              </div>
            </div>

            <div className="mt-6 space-y-3 border-t-2 border-dashed border-[#DFD8C8] pt-5 text-xs font-bold text-[#1D1628]">
              <p className="flex items-center gap-2.5">
                <Zap className="h-4 w-4 shrink-0 text-[#6C3CE9]" />
                Tap an answer (or keys 1–4 on a laptop)
              </p>
              <p className="flex items-center gap-2.5">
                <Clock3 className="h-4 w-4 shrink-0 text-[#F5B700]" />
                See your personal score right when you finish
              </p>
              <p className="flex items-center gap-2.5">
                <Wifi className="h-4 w-4 shrink-0 text-[#1FA971]" />
                Drop Wi-Fi? Refresh and jump right back in
              </p>
            </div>
          </aside>
        </section>
      ) : (
        /* ==============================================================
           JOIN TEAM — TUG OF WAR SQUAD DRAFT LOGIN (SOLARIS VS COBALT)
           ============================================================== */
        <section
          aria-label="Tug of War team login"
          className="tactile-card-lg overflow-hidden rounded-3xl bg-white"
        >
          {/* Top Versus Header + Live Team Preview */}
          <div className="tug-pit-floor border-b-2 border-[#1D1628] px-5 py-6 sm:px-9 sm:py-7">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-xl min-w-0">
                <div className="inline-flex items-center gap-2 rounded-full border-2 border-[#1D1628] bg-[#FFF0D6] px-3 py-1 text-xs font-extrabold text-[#1D1628]">
                  <Swords className="h-3.5 w-3.5 shrink-0 text-[#E64946]" />
                  <span>Tug of War · Squad Draft</span>
                </div>
                <h1 className="mt-3 font-display text-3xl font-black tracking-tight text-[#1D1628] sm:text-4xl">
                  Pick a side &amp; start pulling!
                </h1>
                <p className="mt-2 text-sm font-medium text-[#544C63]">
                  Every right answer from your squad yanks the rope closer to victory.
                </p>
              </div>

              <div className="rounded-2xl border-2 border-[#1D1628] bg-white px-4 py-2 text-left shadow-[2px_2px_0px_#1D1628] sm:text-right">
                <p className="text-[11px] font-bold text-[#544C63] uppercase">Squad Size</p>
                <p className="font-display text-base font-black text-[#1D1628] tabular-nums">
                  1–5 per side
                </p>
              </div>
            </div>

            {/* Interactive Rope Tension Preview */}
            <div className="mt-6 rounded-2xl border-2 border-[#1D1628] bg-white px-4 py-4 shadow-[3px_3px_0px_#1D1628] sm:px-6">
              <div className="flex items-center justify-between text-xs font-extrabold">
                <span className={teamId === 'A' ? 'text-[#E64946]' : 'text-[#544C63]'}>
                  Team Solaris (A) {teamId === 'A' ? '✓ Picked' : ''}
                </span>
                <span className="hidden text-[11px] font-bold text-[#544C63] sm:inline">
                  Center Line
                </span>
                <span className={teamId === 'B' ? 'text-[#2575FC]' : 'text-[#544C63]'}>
                  {teamId === 'B' ? 'Picked ✓ ' : ''}Team Cobalt (B)
                </span>
              </div>

              <div
                className="relative mt-3 h-4 rounded-full border-2 border-[#1D1628] bg-[#FAF8F2]"
                aria-hidden="true"
              >
                <div className="absolute inset-y-0 left-0 w-1/2 rounded-l-full bg-[#FFE0DC]" />
                <div className="absolute inset-y-0 right-0 w-1/2 rounded-r-full bg-[#DCEBFF]" />
                <div className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-[#1D1628]" />
                <div
                  className={[
                    'tug-knot-smooth absolute top-1/2 h-6 w-4 -translate-x-1/2 -translate-y-1/2 rounded-md border-2 border-[#1D1628] shadow-[2px_2px_0px_#1D1628]',
                    teamId === 'A'
                      ? 'left-[32%] bg-[#E64946]'
                      : 'left-[68%] bg-[#2575FC]',
                  ].join(' ')}
                />
              </div>
            </div>
          </div>

          <form onSubmit={onSubmit} className="grid lg:grid-cols-[0.94fr_1.06fr]">
            {/* Left Column: Team Solaris / Team Cobalt Selector */}
            <div className="flex min-w-0 flex-col justify-between border-b-2 border-[#1D1628] bg-[#FAF8F2] p-5 sm:p-8 lg:border-r-2 lg:border-b-0">
              <div>
                <p className="font-display text-sm font-black text-[#1D1628]">
                  Step 1 · Pick your squad{' '}
                  <span className="font-sans text-xs font-semibold text-[#544C63]">
                    (up to 5 per side)
                  </span>
                </p>

                {teamPromptNotice ? (
                  <div
                    role="status"
                    className="mt-3 rounded-xl border-2 border-[#1D1628] bg-[#FFF0D6] px-3.5 py-2.5 text-xs font-bold text-[#1D1628]"
                  >
                    {teamPromptNotice}
                  </div>
                ) : null}

                <div className="mt-4 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-1">
                  <button
                    type="button"
                    onClick={() => onTeamIdChange('A')}
                    aria-pressed={teamId === 'A'}
                    className={[
                      'group flex min-h-[108px] w-full flex-col justify-between rounded-2xl border-2 border-[#1D1628] p-4 text-left transition-all cursor-pointer',
                      teamId === 'A'
                        ? 'bg-[#FFE0DC] shadow-[4px_4px_0px_#1D1628]'
                        : 'bg-white hover:bg-[#FFF4F2]',
                    ].join(' ')}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-lg font-black text-[#E64946]">
                        Team Solaris (A)
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#1D1628]">
                        {teamId === 'A' ? (
                          <>
                            <CheckCircle2 className="h-4 w-4 text-[#E64946]" />
                            <span>Picked!</span>
                          </>
                        ) : (
                          <span className="text-[#544C63]">Left side</span>
                        )}
                      </span>
                    </div>
                    <p className="mt-3 text-xs leading-relaxed font-semibold text-[#544C63]">
                      Pulls the rope left toward Team Solaris on every right answer.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => onTeamIdChange('B')}
                    aria-pressed={teamId === 'B'}
                    className={[
                      'group flex min-h-[108px] w-full flex-col justify-between rounded-2xl border-2 border-[#1D1628] p-4 text-left transition-all cursor-pointer',
                      teamId === 'B'
                        ? 'bg-[#DCEBFF] shadow-[4px_4px_0px_#1D1628]'
                        : 'bg-white hover:bg-[#F2F7FF]',
                    ].join(' ')}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-lg font-black text-[#2575FC]">
                        Team Cobalt (B)
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#1D1628]">
                        {teamId === 'B' ? (
                          <>
                            <CheckCircle2 className="h-4 w-4 text-[#2575FC]" />
                            <span>Picked!</span>
                          </>
                        ) : (
                          <span className="text-[#544C63]">Right side</span>
                        )}
                      </span>
                    </div>
                    <p className="mt-3 text-xs leading-relaxed font-semibold text-[#544C63]">
                      Pulls the rope right toward Team Cobalt on every right answer.
                    </p>
                  </button>
                </div>
              </div>

              <div className="mt-6 space-y-2.5 border-t-2 border-dashed border-[#DFD8C8] pt-5 text-xs font-bold text-[#544C63]">
                <p className="flex items-center gap-2">
                  <Users className="h-4 w-4 shrink-0 text-[#E64946]" />
                  Everyone gets the questions in a freshly shuffled order
                </p>
                <p className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-[#2575FC]" />
                  Fastest combined team time breaks any tie
                </p>
              </div>
            </div>

            {/* Right Column: Registration Fields */}
            <div className="min-w-0 p-5 sm:p-8">
              <p className="font-display text-sm font-black text-[#1D1628]">
                Step 2 · Match code &amp; Student ID
              </p>

              <div className="mt-4 space-y-5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="min-w-0 flex-1">
                    <Input
                      label="Match Code"
                      placeholder="e.g. m_tug01"
                      value={matchId}
                      onChange={(e) => onMatchIdChange(e.target.value.trim())}
                      required
                      minLength={4}
                      maxLength={64}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    loading={checkingMatch}
                    disabled={matchId.trim().length < 4}
                    onClick={onCheckMatch}
                  >
                    Find Match
                  </Button>
                </div>

                {previewMatch ? (
                  <div
                    className={[
                      'rounded-2xl border-2 border-[#1D1628] px-4 py-3.5',
                      matchUnavailable ? 'bg-[#FDE5E4]' : 'bg-[#FFF0D6]',
                    ].join(' ')}
                  >
                    <MatchTypeBadge gameType={previewMatch.gameType} mode={previewMatch.mode} />
                    <p className="mt-1.5 font-display text-base font-black text-[#1D1628]">
                      {previewMatch.title}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-[#544C63]">
                      {formatMatchStatus(previewMatch.status)} · {previewMatch.questionCount}{' '}
                      questions
                    </p>
                    {matchUnavailable && (
                      <p className="mt-2 text-xs font-extrabold text-[#B32624]">
                        This match is {formatMatchStatus(previewMatch.status).toLowerCase()} and
                        isn&apos;t open for new players.
                      </p>
                    )}
                  </div>
                ) : null}

                <StudentVerificationBlock
                  matchId={matchId}
                  studentId={studentId}
                  onStudentIdChange={onStudentIdChange}
                  displayName={displayName}
                  onDisplayNameChange={onDisplayNameChange}
                  manualRollNumber={manualRollNumber}
                  onManualRollNumberChange={onManualRollNumberChange}
                  manualBranch={manualBranch}
                  onManualBranchChange={onManualBranchChange}
                  manualSection={manualSection}
                  onManualSectionChange={onManualSectionChange}
                  previewMatch={previewMatch}
                  verifyingStudent={verifyingStudent}
                  studentVerification={studentVerification}
                  onVerifyStudent={onVerifyStudent}
                  onResetVerification={onResetVerification}
                />

                {error ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border-2 border-[#1D1628] bg-[#FDE5E4] p-3.5 text-xs font-bold text-[#B32624]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                ) : null}

                <div className="pt-1">
                  <Button
                    type="submit"
                    size="lg"
                    variant={teamId === 'A' ? 'primary' : 'amber'}
                    fullWidth
                    loading={busy}
                    disabled={submitDisabled}
                    rightIcon={<ArrowRight className="h-4 w-4" />}
                    className={
                      teamId === 'A'
                        ? '!bg-[#E64946] hover:!bg-[#D43B38] !text-white'
                        : '!bg-[#2575FC] hover:!bg-[#1C64E0] !text-white'
                    }
                  >
                    {teamId === 'A' ? 'Join Team Solaris (A)' : 'Join Team Cobalt (B)'}
                  </Button>
                </div>
              </div>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
