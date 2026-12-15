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
  UserCheck,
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
  const canClickCheck = matchId.trim().length >= 4 && validStudentIdFormat && !verifyingStudent;
  const isVerified = Boolean(studentVerification?.verified && studentVerification.student);
  const isRejected = Boolean(studentVerification && !studentVerification.canJoin);
  const isManualUnverified = Boolean(
    studentVerification && !studentVerification.verified && studentVerification.allowManualEntry,
  );
  const showManualFields = isManualUnverified || (!studentVerification && !isStrictMode);

  return (
    <div className="space-y-4">
      {/* Student ID Input + Adjacent Check Button */}
      <div>
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Input
              label={isStrictMode ? 'Verified Student ID' : 'Student ID'}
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
              variant="ghost"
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
              Check
            </Button>
          )}
        </div>
        <p className="mt-1.5 text-xs text-slate-400">
          Enter your 7-character Campus Student ID, then click Check to verify.
        </p>
      </div>

      {/* Verified Official Student Info Card (read-only anti-tamper display) */}
      {isVerified && studentVerification?.student && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-400/40 bg-emerald-500/10 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-bold text-emerald-200">
              <UserCheck className="h-4 w-4 text-emerald-300" />
              {studentVerification.identitySource === 'MATCH_ROSTER'
                ? 'Verified via Match Roster'
                : 'Verified via Campus Student Registry'}
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-200/80">
              <Lock className="h-3 w-3" />
              Official record locked
            </span>
          </div>

          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-emerald-400/20 pt-3 text-xs sm:grid-cols-3">
            <div className="col-span-2 sm:col-span-2">
              <dt className="text-[11px] text-emerald-200/70">Full Name</dt>
              <dd className="mt-0.5 font-display text-sm font-bold text-white">
                {studentVerification.student.fullName}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-emerald-200/70">Student ID</dt>
              <dd className="mt-0.5 font-mono text-sm font-bold text-emerald-100">
                {studentVerification.student.studentId}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-emerald-200/70">Branch</dt>
              <dd className="mt-0.5 font-medium text-slate-100">
                {studentVerification.student.branch || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-emerald-200/70">Section</dt>
              <dd className="mt-0.5 font-medium text-slate-100">
                {studentVerification.student.section || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-emerald-200/70">Roll Number</dt>
              <dd className="mt-0.5 font-mono text-slate-100">
                {studentVerification.student.rollNumber || '—'}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {/* Rejected in Strict Mode — NO manual entry bypass */}
      {isRejected && studentVerification && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-rose-500/40 bg-rose-500/12 p-4 text-xs text-rose-100"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <div>
            <p className="font-semibold text-rose-100">Student ID Not Authorized</p>
            <p className="mt-1 leading-relaxed text-rose-200/90">{studentVerification.message}</p>
          </div>
        </div>
      )}

      {/* Open Mode Manual / Unverified Entry Notice */}
      {isManualUnverified && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3.5 text-xs text-amber-100"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <div>
            <p className="font-semibold text-amber-100">Manual / Unverified Entry</p>
            <p className="mt-0.5 text-amber-100/85">
              This Student ID was not found in the campus registry. This open competition allows
              manual entry — your entry will be marked as unverified for the host.
            </p>
          </div>
        </div>
      )}

      {/* Prompt to click Check in Strict Mode before joining */}
      {isStrictMode && !studentVerification && (
        <div className="rounded-xl border border-cyan-400/25 bg-cyan-500/8 px-3.5 py-2.5 text-xs text-cyan-100">
          This competition requires Student ID verification. Enter your Student ID above and click{' '}
          <strong>Check</strong> to load your official details.
        </div>
      )}

      {/* Manual Entry Fields (Open Mode only — never shown when verified or strict-rejected) */}
      {showManualFields && !isVerified && !isRejected && (
        <div className="space-y-4">
          <Input
            label={isManualUnverified ? 'Full Name (Manual Entry)' : 'Display Name'}
            placeholder="Your name on the leaderboard"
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
          className="inline-flex w-full rounded-2xl border border-slate-800/90 bg-[#070c1b]/95 p-1.5 sm:w-auto"
        >
          <button
            type="button"
            onClick={() => onSelectMode('arena')}
            aria-pressed={effectiveMode === 'arena'}
            className={[
              'inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold whitespace-nowrap transition-all sm:flex-none',
              effectiveMode === 'arena'
                ? 'bg-cyan-400/18 text-cyan-100 shadow-[inset_0_1px_0_rgba(125,211,252,0.3)]'
                : 'text-slate-400 hover:text-slate-100',
            ].join(' ')}
          >
            <Trophy className="h-4 w-4 shrink-0" />
            <span>Enter Arena</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectMode('team')}
            aria-pressed={effectiveMode === 'team'}
            className={[
              'inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold whitespace-nowrap transition-all sm:flex-none',
              effectiveMode === 'team'
                ? 'bg-amber-400/18 text-amber-100 shadow-[inset_0_1px_0_rgba(253,224,71,0.3)]'
                : 'text-slate-400 hover:text-slate-100',
            ].join(' ')}
          >
            <Swords className="h-4 w-4 shrink-0" />
            <span>Join Team</span>
          </button>
        </div>

        <p className="text-xs text-slate-400">
          {effectiveMode === 'arena'
            ? 'Live Quiz · Individual participant check-in'
            : 'Tug of War · Team A vs Team B squad check-in'}
        </p>
      </div>

      {savedSession ? (
        <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-emerald-100">
                Active session found for {savedSession.displayName}
              </p>
              <p className="mt-1 text-xs text-emerald-200/80">
                Match <span className="font-mono">{savedSession.matchId}</span>
                {savedSession.teamId ? ` · Team ${savedSession.teamId}` : ' · Live Quiz Arena'}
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
                Reconnect to match
              </Button>
              <Button size="sm" variant="ghost" onClick={onDismissSavedSession}>
                Dismiss
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {!showTeamSelection ? (
        /* ==============================================================
           ENTER ARENA — LIVE QUIZ INDIVIDUAL LOGIN (CYAN PRECISION STAGE)
           ============================================================== */
        <section
          aria-label="Live Quiz participant login"
          className="surface-panel grid overflow-hidden rounded-3xl border-cyan-400/20 lg:grid-cols-[1.14fr_0.86fr]"
        >
          {/* Left Primary Check-In Form */}
          <div className="p-6 sm:p-10">
            <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
              <Trophy className="h-3.5 w-3.5 shrink-0" />
              <span>Live Quiz · Individual Arena</span>
            </div>
            <h1 className="mt-3 font-display text-3xl font-black tracking-tight text-white sm:text-4xl">
              Enter the Live Quiz Arena
            </h1>
            <p className="mt-2.5 max-w-lg text-sm leading-relaxed text-slate-300">
              Scan the stage QR or enter the match code below, then verify your Student ID to check
              in.
            </p>

            <form onSubmit={onSubmit} className="mt-7 space-y-5">
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    label="Match code"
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
                  Find
                </Button>
              </div>

              {previewMatch ? (
                <div
                  className={[
                    'rounded-2xl border px-4 py-3.5',
                    matchUnavailable
                      ? 'border-amber-400/40 bg-amber-500/10'
                      : 'border-cyan-400/30 bg-cyan-500/8',
                  ].join(' ')}
                >
                  <MatchTypeBadge gameType={previewMatch.gameType} mode={previewMatch.mode} />
                  <p className="mt-1.5 font-display text-base font-bold text-white">
                    {previewMatch.title}
                  </p>
                  <p className="mt-1 text-xs text-slate-300">
                    {formatMatchStatus(previewMatch.status)} · {previewMatch.questionCount} questions
                    {previewMatch.timerMode === 'WHOLE_QUIZ'
                      ? ' · Whole-Quiz Timer'
                      : ' · Per-Question Timer'}
                  </p>
                  {matchUnavailable && (
                    <p className="mt-2 text-xs font-medium text-amber-200">
                      This competition is {formatMatchStatus(previewMatch.status).toLowerCase()} and
                      is no longer accepting new registrations.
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
                  className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-200"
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

          {/* Right Live Quiz Precision Broadcast Stage */}
          <aside className="relative flex flex-col justify-between overflow-hidden border-t border-slate-800/80 bg-[radial-gradient(ellipse_85%_65%_at_75%_15%,rgba(34,211,238,0.16),transparent_62%),linear-gradient(160deg,#08142b_0%,#060b19_65%,#0a1228_100%)] p-6 sm:p-9 lg:border-t-0 lg:border-l">
            <div>
              <p className="text-xs font-semibold text-cyan-300">Server-Authoritative Quiz</p>

              <div className="mt-6 rounded-2xl border border-cyan-400/20 bg-[#050a17]/85 p-5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Timer Mode</span>
                  <span className="font-mono font-semibold text-cyan-300">
                    {previewMatch?.timerMode === 'WHOLE_QUIZ'
                      ? 'Whole-Quiz Timer'
                      : 'Per-Question Timer'}
                  </span>
                </div>

                <div className="mt-4">
                  <p className="font-display text-xl font-black text-white">
                    Independent Progression
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                    Once the host starts the match, move smoothly from question to question at your
                    own pace with authoritative server deadlines and instant individual review upon
                    completion.
                  </p>
                </div>

                <div className="mt-4 space-y-2" aria-hidden="true">
                  <div className="h-2 overflow-hidden rounded-full bg-slate-800/90">
                    <div className="h-full w-4/5 rounded-full bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400" />
                  </div>
                  <div className="flex justify-between font-mono text-[11px] text-slate-400 tabular-nums">
                    <span>Own Report Instant</span>
                    <span>Rank On Host Publish</span>
                  </div>
                </div>
              </div>

              <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-slate-800/80 pt-5 text-xs">
                <div>
                  <dt className="text-slate-400">Global Standings</dt>
                  <dd className="mt-1 font-display text-base font-bold text-white">
                    Host Published
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">Tie-breaker</dt>
                  <dd className="mt-1 font-display text-base font-bold text-white">
                    Lowest Answer Time
                  </dd>
                </div>
              </dl>
            </div>

            <div className="mt-8 space-y-3 border-t border-slate-800/80 pt-5 text-xs text-slate-300">
              <p className="flex items-center gap-2.5">
                <Zap className="h-4 w-4 shrink-0 text-cyan-300" />
                Submit an answer to advance immediately on your own timer
              </p>
              <p className="flex items-center gap-2.5">
                <Clock3 className="h-4 w-4 shrink-0 text-sky-300" />
                See your full personal breakdown as soon as you finish
              </p>
              <p className="flex items-center gap-2.5">
                <Wifi className="h-4 w-4 shrink-0 text-emerald-300" />
                Refresh or reconnect anytime without losing saved answers
              </p>
            </div>
          </aside>
        </section>
      ) : (
        /* ==============================================================
           JOIN TEAM — TUG OF WAR SQUAD DRAFT LOGIN (DUAL CYAN/AMBER DECK)
           ============================================================== */
        <section
          aria-label="Tug of War team login"
          className="surface-panel overflow-hidden rounded-3xl border-amber-400/20"
        >
          {/* Top Versus Battle Stage Header with Live Interactive Rope Preview */}
          <div className="tug-pit-floor relative border-b border-slate-800/85 px-6 py-7 sm:px-10 sm:py-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-xl">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                  <Swords className="h-3.5 w-3.5 shrink-0" />
                  <span>Tug of War · Head-to-Head Team Draft</span>
                </div>
                <h1 className="mt-2.5 font-display text-3xl font-black tracking-tight text-white sm:text-4xl">
                  Pick your side and pull for victory
                </h1>
                <p className="mt-2 text-sm text-slate-300">
                  Choose Team A or Team B below. Every correct answer from your squad adds team
                  points and pulls the arena rope toward your anchor.
                </p>
              </div>

              <div className="text-left sm:text-right">
                <p className="text-xs text-slate-400">Squad format</p>
                <p className="mt-0.5 font-display text-base font-bold text-white tabular-nums">
                  1–5 players per side
                </p>
              </div>
            </div>

            {/* Interactive Dimensional Rope Tension Preview */}
            <div className="mt-6 rounded-2xl border border-slate-800/90 bg-[#060a17]/85 px-4 py-4 sm:px-6">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className={teamId === 'A' ? 'text-cyan-300' : 'text-slate-400'}>
                  Team A Anchor {teamId === 'A' ? '· Selected' : ''}
                </span>
                <span className="hidden text-[11px] font-normal text-slate-500 sm:inline">
                  Center Line
                </span>
                <span className={teamId === 'B' ? 'text-amber-300' : 'text-slate-400'}>
                  {teamId === 'B' ? 'Selected · ' : ''}Team B Anchor
                </span>
              </div>

              <div className="relative mt-3 h-3 rounded-full bg-slate-900" aria-hidden="true">
                <div className="absolute inset-y-0 left-0 w-1/2 rounded-l-full bg-gradient-to-r from-cyan-400/45 to-transparent" />
                <div className="absolute inset-y-0 right-0 w-1/2 rounded-r-full bg-gradient-to-l from-amber-400/45 to-transparent" />
                <div className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-slate-600/80" />
                <div
                  className={[
                    'tug-knot-smooth absolute top-1/2 h-5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-md border',
                    teamId === 'A'
                      ? 'left-[34%] border-cyan-200 bg-cyan-400 shadow-[0_0_16px_rgba(34,211,238,0.65)]'
                      : 'left-[66%] border-amber-200 bg-amber-400 shadow-[0_0_16px_rgba(251,191,36,0.65)]',
                  ].join(' ')}
                />
              </div>
            </div>
          </div>

          {/* Lower Split Body: Left Team Draft Cards + Right Squad Registration Form */}
          <form onSubmit={onSubmit} className="grid lg:grid-cols-[0.94fr_1.06fr]">
            {/* Left Column: Tactile Team A / Team B Draft Selector */}
            <div className="flex flex-col justify-between border-b border-slate-800/80 bg-[#070c1b]/65 p-6 sm:p-8 lg:border-r lg:border-b-0">
              <div>
                <p className="text-xs font-semibold text-slate-300">
                  Step 1 · Choose your team{' '}
                  <span className="font-normal text-slate-400">(max 5 per team)</span>
                </p>

                {teamPromptNotice ? (
                  <div
                    role="status"
                    className="mt-3 rounded-xl border border-amber-400/40 bg-amber-500/12 px-3.5 py-2.5 text-xs text-amber-100"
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
                      'group flex min-h-[108px] w-full flex-col justify-between rounded-2xl border p-4 text-left transition-all',
                      teamId === 'A'
                        ? 'border-cyan-400/75 bg-gradient-to-br from-cyan-500/20 via-cyan-500/8 to-[#070d1e] shadow-[inset_0_1px_0_rgba(125,211,252,0.28)]'
                        : 'border-slate-800 bg-[#080e1f] hover:border-cyan-400/35 hover:bg-[#0b1329]',
                    ].join(' ')}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-lg font-extrabold text-white">Team A</span>
                      <span
                        className={[
                          'inline-flex items-center gap-1.5 text-xs font-semibold',
                          teamId === 'A' ? 'text-cyan-300' : 'text-slate-500',
                        ].join(' ')}
                      >
                        {teamId === 'A' ? (
                          <>
                            <CheckCircle2 className="h-4 w-4" />
                            <span>Selected</span>
                          </>
                        ) : (
                          <span>Left anchor</span>
                        )}
                      </span>
                    </div>
                    <p className="mt-3 text-xs leading-relaxed text-slate-300">
                      Cyan squad · Pulls the arena rope left on every correct answer.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => onTeamIdChange('B')}
                    aria-pressed={teamId === 'B'}
                    className={[
                      'group flex min-h-[108px] w-full flex-col justify-between rounded-2xl border p-4 text-left transition-all',
                      teamId === 'B'
                        ? 'border-amber-400/75 bg-gradient-to-br from-amber-500/20 via-amber-500/8 to-[#120e17] shadow-[inset_0_1px_0_rgba(253,224,71,0.28)]'
                        : 'border-slate-800 bg-[#080e1f] hover:border-amber-400/35 hover:bg-[#121121]',
                    ].join(' ')}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-lg font-extrabold text-white">Team B</span>
                      <span
                        className={[
                          'inline-flex items-center gap-1.5 text-xs font-semibold',
                          teamId === 'B' ? 'text-amber-300' : 'text-slate-500',
                        ].join(' ')}
                      >
                        {teamId === 'B' ? (
                          <>
                            <CheckCircle2 className="h-4 w-4" />
                            <span>Selected</span>
                          </>
                        ) : (
                          <span>Right anchor</span>
                        )}
                      </span>
                    </div>
                    <p className="mt-3 text-xs leading-relaxed text-slate-300">
                      Amber squad · Pulls the arena rope right on every correct answer.
                    </p>
                  </button>
                </div>
              </div>

              <div className="mt-6 space-y-2.5 border-t border-slate-800/80 pt-5 text-xs text-slate-400">
                <p className="flex items-center gap-2">
                  <Users className="h-4 w-4 shrink-0 text-amber-300" />
                  Independently shuffled question order for every teammate
                </p>
                <p className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-cyan-300" />
                  Server enforces team caps and aggregate answer-time tie-breaks
                </p>
              </div>
            </div>

            {/* Right Column: Squad Registration Fields */}
            <div className="p-6 sm:p-8">
              <p className="text-xs font-semibold text-slate-300">
                Step 2 · Verify match &amp; student details
              </p>

              <div className="mt-4 space-y-5">
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <Input
                      label="Match code"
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
                    Find
                  </Button>
                </div>

                {previewMatch ? (
                  <div
                    className={[
                      'rounded-2xl border px-4 py-3.5',
                      matchUnavailable
                        ? 'border-rose-400/40 bg-rose-500/10'
                        : 'border-amber-400/30 bg-amber-500/8',
                    ].join(' ')}
                  >
                    <MatchTypeBadge gameType={previewMatch.gameType} mode={previewMatch.mode} />
                    <p className="mt-1.5 font-display text-base font-bold text-white">
                      {previewMatch.title}
                    </p>
                    <p className="mt-1 text-xs text-slate-300">
                      {formatMatchStatus(previewMatch.status)} · {previewMatch.questionCount}{' '}
                      questions
                    </p>
                    {matchUnavailable && (
                      <p className="mt-2 text-xs font-medium text-rose-200">
                        This competition is {formatMatchStatus(previewMatch.status).toLowerCase()} and
                        is no longer accepting new team joins.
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
                    className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-200"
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
                  >
                    {`Join Team ${teamId}`}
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
