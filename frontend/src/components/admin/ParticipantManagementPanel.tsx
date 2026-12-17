import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserX,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AdminParticipantView,
  AdminParticipantsResponse,
} from '../../contracts/api';
import { NimbusApiClient } from '../../lib/api-client';
import {
  type CustomTeamOverrides,
  formatDurationMs,
  formatScoreMilli,
  getTeamIdentity,
} from '../../lib/match-rules';
import { Button } from '../ui/Button';

export interface ParticipantManagementPanelProps {
  readonly api: NimbusApiClient;
  readonly matchId: string;
  /** Incrementing counter from parent WS events to trigger lightweight refresh */
  readonly liveRefreshTick?: number;
  readonly totalQuestions?: number;
  readonly customTeams?: CustomTeamOverrides | null;
  readonly onMoveTeam?: (participantId: string, teamId: 'A' | 'B') => Promise<void>;
  readonly onRevokeParticipant: (participantId: string, displayName: string) => Promise<void>;
}

export function ParticipantManagementPanel({
  api,
  matchId,
  liveRefreshTick = 0,
  totalQuestions,
  customTeams,
  onMoveTeam,
  onRevokeParticipant,
}: ParticipantManagementPanelProps) {
  const [data, setData] = useState<AdminParticipantsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Search & filters
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'CONNECTED' | 'DISCONNECTED' | 'REVOKED' | 'REMOVED'>('ALL');
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [sectionFilter, setSectionFilter] = useState('ALL');
  const [teamFilter, setTeamFilter] = useState<'ALL' | 'A' | 'B'>('ALL');

  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [showRejected, setShowRejected] = useState(false);

  const teamA = getTeamIdentity('A', customTeams);
  const teamB = getTeamIdentity('B', customTeams);

  const loadParticipants = useCallback(async () => {
    if (!matchId) return;
    setLoading(true);
    setError('');
    try {
      const response = await api.matchParticipants(matchId);
      setData(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load match participants.');
    } finally {
      setLoading(false);
    }
  }, [api, matchId]);

  useEffect(() => {
    void loadParticipants();
  }, [loadParticipants, liveRefreshTick]);

  const branches = useMemo(() => {
    const set = new Set<string>();
    for (const p of data?.participants ?? []) {
      if (p.branch) set.add(p.branch);
    }
    return [...set].sort();
  }, [data]);

  const sections = useMemo(() => {
    const set = new Set<string>();
    for (const p of data?.participants ?? []) {
      if (p.section) set.add(p.section);
    }
    return [...set].sort();
  }, [data]);

  const filtered = useMemo<readonly AdminParticipantView[]>(() => {
    const q = query.trim().toLowerCase();
    return (data?.participants ?? []).filter((p) => {
      if (statusFilter === 'REMOVED') {
        if (!p.removed) return false;
      } else {
        if (p.removed) return false;
        if (statusFilter !== 'ALL' && p.connectionStatus !== statusFilter) return false;
      }
      if (branchFilter !== 'ALL' && (p.branch ?? '') !== branchFilter) return false;
      if (sectionFilter !== 'ALL' && (p.section ?? '') !== sectionFilter) return false;
      if (teamFilter !== 'ALL' && p.teamId !== teamFilter) return false;
      if (!q) return true;
      return (
        p.studentId.toLowerCase().includes(q) ||
        p.displayName.toLowerCase().includes(q) ||
        (p.rollNumber ?? '').toLowerCase().includes(q)
      );
    });
  }, [data, query, statusFilter, branchFilter, sectionFilter, teamFilter]);

  async function handleConfirmRevoke(p: AdminParticipantView): Promise<void> {
    setRevokingId(p.participantId);
    try {
      await onRevokeParticipant(p.participantId, p.displayName);
      setConfirmRevokeId(null);
      await loadParticipants();
    } finally {
      setRevokingId(null);
    }
  }

  async function changeRemoval(p: AdminParticipantView, restore: boolean): Promise<void> {
    setRemovingId(p.participantId);
    setError('');
    try {
      if (restore) await api.restoreWaitingRoomParticipant(matchId, p.participantId);
      else await api.removeWaitingRoomParticipant(matchId, p.participantId);
      setConfirmRemoveId(null);
      await loadParticipants();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update participant access.');
    } finally {
      setRemovingId(null);
    }
  }

  async function handleMoveTeamClick(p: AdminParticipantView): Promise<void> {
    if (!onMoveTeam || !p.teamId) return;
    const nextTeam: 'A' | 'B' = p.teamId === 'A' ? 'B' : 'A';
    setMovingId(p.participantId);
    setError('');
    try {
      await onMoveTeam(p.participantId, nextTeam);
      await loadParticipants();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to move participant team.');
    } finally {
      setMovingId(null);
    }
  }

  return (
    <section className="calm-panel min-w-0 space-y-4 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 font-display text-base font-bold text-[#1D1628]">
            <Users className="h-4 w-4 text-[#6C3CE9]" />
            Participant Management
          </h3>
          <p className="mt-0.5 text-xs text-[#544C63]">
            Live roster, connection status, Student ID vs Roll Number verification, and session controls.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          loading={loading}
          onClick={() => void loadParticipants()}
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
        >
          Refresh
        </Button>
      </div>

      {/* Summary KPIs */}
      {data && (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
          <div className="calm-subpanel rounded-xl px-3.5 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#544C63]">Joined</p>
            <p className="mt-0.5 font-mono text-lg font-bold text-[#1D1628] tabular-nums">
              {data.summary.total}
              <span className="text-xs font-normal text-[#544C63]">/{data.maxParticipants}</span>
            </p>
          </div>
          <div className="calm-subpanel rounded-xl px-3.5 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#544C63]">Online</p>
            <p className="mt-0.5 font-mono text-lg font-bold text-[#1FA971] tabular-nums">
              {data.summary.connected}
            </p>
          </div>
          <div className="calm-subpanel rounded-xl px-3.5 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#544C63]">Offline</p>
            <p className="mt-0.5 font-mono text-lg font-bold text-[#8F6500] tabular-nums">
              {data.summary.disconnected}
            </p>
          </div>
          <div className="calm-subpanel rounded-xl px-3.5 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#544C63]">Revoked</p>
            <p className="mt-0.5 font-mono text-lg font-bold text-[#E64946] tabular-nums">
              {data.summary.revoked}
            </p>
          </div>
          {data.gameType === 'LIVE_QUIZ' && data.summary.finished !== undefined && (
            <div className="rounded-xl border border-[#6C3CE9]/25 bg-[#EDE6FF]/60 px-3.5 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#4E23C4]">Finished</p>
              <p className="mt-0.5 font-mono text-lg font-bold text-[#4E23C4] tabular-nums">
                {data.summary.finished}
                <span className="text-xs font-normal text-[#6C3CE9]/75">/{data.summary.total}</span>
              </p>
            </div>
          )}
          {data.summary.verified !== undefined && (
            <div className="rounded-xl border border-[#1FA971]/30 bg-[#DDF7EB]/60 px-3.5 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#116944]">Verified</p>
              <p className="mt-0.5 font-mono text-lg font-bold text-[#116944] tabular-nums">
                {data.summary.verified}
                {(data.summary.manual ?? 0) > 0 && (
                  <span className="ml-1 text-[11px] font-semibold text-[#8F6500]">
                    ({data.summary.manual} manual)
                  </span>
                )}
              </p>
            </div>
          )}
          {data.gameType === 'TUG_OF_WAR' && (
            <>
              <div className="rounded-xl border border-[#E64946]/30 bg-[#FFE0DC]/60 px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#B32624]">Team A</p>
                <p className="mt-0.5 font-mono text-lg font-bold text-[#B32624] tabular-nums">
                  {data.summary.teamACount}/5
                </p>
              </div>
              <div className="rounded-xl border border-[#2575FC]/30 bg-[#DCEBFF]/60 px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#1552B8]">Team B</p>
                <p className="mt-0.5 font-mono text-lg font-bold text-[#1552B8] tabular-nums">
                  {data.summary.teamBCount}/5
                </p>
              </div>
            </>
          )}
        </div>
      )}

      {/* Search & Filter Controls */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative min-w-0 sm:col-span-2">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#544C63]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Student ID, name, or roll number…"
            className="min-h-10 w-full max-w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] py-2 pr-3 pl-9 text-xs text-[#1D1628] placeholder:text-[#544C63]/60 outline-none focus:border-[#6C3CE9]"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          aria-label="Filter by connection status"
          className="min-h-10 w-full max-w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-3 py-2 text-xs font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9]"
        >
          <option value="ALL">All Statuses</option>
          <option value="CONNECTED">Online Only</option>
          <option value="DISCONNECTED">Offline Only</option>
          <option value="REVOKED">Revoked Only</option>
          <option value="REMOVED">Removed Only</option>
        </select>

        {branches.length > 0 && (
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            aria-label="Filter by branch"
            className="min-h-10 w-full max-w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-3 py-2 text-xs font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9]"
          >
            <option value="ALL">All Branches</option>
            {branches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        )}

        {sections.length > 0 && (
          <select
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            aria-label="Filter by section"
            className="min-h-10 w-full max-w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-3 py-2 text-xs font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9]"
          >
            <option value="ALL">All Sections</option>
            {sections.map((s) => (
              <option key={s} value={s}>
                Section {s}
              </option>
            ))}
          </select>
        )}

        {data?.gameType === 'TUG_OF_WAR' && (
          <select
            value={teamFilter}
            onChange={(e) => setTeamFilter(e.target.value as typeof teamFilter)}
            aria-label="Filter by team"
            className="min-h-10 w-full max-w-full box-border rounded-xl border border-[#DFD8C8] bg-[#FAF8F2] px-3 py-2 text-xs font-medium text-[#1D1628] outline-none focus:border-[#6C3CE9]"
          >
            <option value="ALL">All Teams</option>
            <option value="A">{teamA.name}</option>
            <option value="B">{teamB.name}</option>
          </select>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-[#E64946]/40 bg-[#FDE5E4] px-3.5 py-2.5 text-xs font-semibold text-[#B32624]">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Participant Table */}
      <div className="overflow-x-auto rounded-xl border border-[#DFD8C8] bg-white">
        <table className="w-full min-w-[680px] text-left text-xs">
          <thead className="border-b border-[#DFD8C8] bg-[#FAF8F2] text-[10px] font-bold uppercase tracking-wider text-[#544C63]">
            <tr>
              <th className="px-3.5 py-2.5">Student ID</th>
              <th className="px-3.5 py-2.5">Name</th>
              <th className="px-3.5 py-2.5">Roll No.</th>
              <th className="px-3.5 py-2.5">Branch / Sec</th>
              {data?.gameType === 'TUG_OF_WAR' && <th className="px-3.5 py-2.5">Team</th>}
              <th className="px-3.5 py-2.5">Score</th>
              <th className="px-3.5 py-2.5">Status</th>
              <th className="px-3.5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DFD8C8]/70 text-[#1D1628]">
            {filtered.map((p) => (
              <tr key={p.participantId} className="hover:bg-[#FAF8F2]">
                <td className="px-3.5 py-2.5 font-mono font-bold text-[#6C3CE9]">{p.studentId}</td>
                <td className="px-3.5 py-2.5 font-semibold text-[#1D1628]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span>{p.displayName}</span>
                    {p.identityVerified ? (
                      <span
                        title={`Verified (${p.identitySource ?? 'REGISTRY'})`}
                        className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#116944]"
                      >
                        <ShieldCheck className="h-3 w-3" /> Verified
                      </span>
                    ) : p.identitySource === 'MANUAL' ? (
                      <span className="text-[10px] font-bold text-[#8F6500]">Manual</span>
                    ) : null}
                  </div>
                  {p.tabSwitchCount > 0 && (
                    <span className="text-[10px] font-semibold text-[#8F6500]">
                      {p.tabSwitchCount} visibility change{p.tabSwitchCount === 1 ? '' : 's'}
                    </span>
                  )}
                </td>
                <td className="px-3.5 py-2.5 font-mono text-[#544C63]">{p.rollNumber ?? '—'}</td>
                <td className="px-3.5 py-2.5 text-[#544C63]">
                  {[p.branch, p.section].filter(Boolean).join(' / ') || '—'}
                </td>
                {data?.gameType === 'TUG_OF_WAR' && (
                  <td className="px-3.5 py-2.5 font-mono font-bold">
                    {p.teamId === 'A' ? (
                      <span style={{ color: teamA.color }}>{teamA.shortName}</span>
                    ) : p.teamId === 'B' ? (
                      <span style={{ color: teamB.color }}>{teamB.shortName}</span>
                    ) : (
                      '—'
                    )}
                  </td>
                )}
                <td className="px-3.5 py-2.5 font-mono tabular-nums">
                  <div className="font-bold text-[#1D1628]">{formatScoreMilli(p.scoreMilli)}</div>
                  <div className="text-[10px] text-[#544C63]">
                    {p.correctCount}✓ {p.wrongCount}✕
                    {typeof totalQuestions === 'number' && totalQuestions > 0
                      ? ` · ${Math.min(totalQuestions, p.correctCount + p.wrongCount + p.unansweredCount)}/${totalQuestions}`
                      : ''}{' '}
                    · {formatDurationMs(p.totalAnswerTimeMs)}
                  </div>
                </td>
                <td className="px-3.5 py-2.5">
                  <div className="flex flex-col gap-0.5 font-semibold">
                    {p.connectionStatus === 'CONNECTED' ? (
                      <span className="inline-flex items-center gap-1.5 text-[#116944]">
                        <Wifi className="h-3.5 w-3.5" /> Online
                      </span>
                    ) : p.connectionStatus === 'REVOKED' ? (
                      <span className="inline-flex items-center gap-1.5 text-[#B32624]">
                        <UserX className="h-3.5 w-3.5" /> Revoked
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-[#8F6500]">
                        <WifiOff className="h-3.5 w-3.5" /> Offline
                      </span>
                    )}
                    {p.finishedAtMs ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0F4C5C]">
                        <CheckCircle2 className="h-3 w-3" /> Finished
                      </span>
                    ) : data?.status === 'IN_PROGRESS' && !p.removed && p.connectionStatus !== 'REVOKED' ? (
                      <span className="text-[10px] font-bold text-[#544C63]">
                        {p.connectionStatus === 'CONNECTED' ? 'Answering' : 'Disconnected'}
                      </span>
                    ) : null}
                  </div>
                </td>
                <td className="px-3.5 py-2.5 text-right">
                  {p.removed ? (
                    <Button type="button" size="sm" variant="secondary" loading={removingId === p.participantId}
                      disabled={(data?.status !== 'LOBBY' && data?.status !== 'CREATED') || removingId !== null}
                      onClick={() => void changeRemoval(p, true)}>Restore</Button>
                  ) : p.connectionStatus === 'REVOKED' ? (
                    <span className="text-[11px] text-[#544C63]">Session revoked</span>
                  ) : data?.status === 'LOBBY' || data?.status === 'CREATED' ? (
                    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                      {data.gameType === 'TUG_OF_WAR' && onMoveTeam && p.teamId && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          loading={movingId === p.participantId}
                          disabled={movingId !== null}
                          onClick={() => void handleMoveTeamClick(p)}
                        >
                          Move → {p.teamId === 'A' ? teamB.shortName : teamA.shortName}
                        </Button>
                      )}
                      <Button type="button" size="sm" variant="danger" loading={removingId === p.participantId}
                        disabled={removingId !== null}
                        onClick={() => setConfirmRemoveId(p.participantId)}>Remove</Button>
                    </div>
                  ) : confirmRevokeId === p.participantId ? (
                    <div className="inline-flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="danger"
                        loading={revokingId === p.participantId}
                        onClick={() => void handleConfirmRevoke(p)}
                      >
                        Confirm
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfirmRevokeId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setConfirmRevokeId(p.participantId)}
                      leftIcon={<UserX className="h-3.5 w-3.5" />}
                    >
                      Revoke
                    </Button>
                  )}
                </td>
              </tr>
            ))}

            {filtered.length === 0 && (
              <tr>
                <td
                  colSpan={data?.gameType === 'TUG_OF_WAR' ? 8 : 7}
                  className="px-4 py-8 text-center text-xs text-[#544C63]"
                >
                  {data && data.participants.length === 0
                    ? 'No participants have joined this competition yet.'
                    : 'No participants match the current search and filters.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Accessible waiting-room removal confirmation */}
      {confirmRemoveId && data?.status === 'LOBBY' && (() => {
        const participant = data.participants.find((item) => item.participantId === confirmRemoveId);
        if (!participant) return null;
        return (
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-[#1D1628]/55 p-4 backdrop-blur-xs"
            onKeyDown={(event) => {
              if (event.key === 'Escape') setConfirmRemoveId(null);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="remove-participant-title"
              aria-describedby="remove-participant-description"
              className="calm-panel w-full max-w-md rounded-2xl border-2 border-[#1D1628] p-5 shadow-xl"
            >
              <h4 id="remove-participant-title" className="text-base font-bold text-[#1D1628]">Remove participant?</h4>
              <p id="remove-participant-description" className="mt-2 text-sm text-[#544C63]">
                {participant.displayName} will be disconnected from this waiting room and cannot rejoin until an administrator restores access.
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmRemoveId(null)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  loading={removingId === participant.participantId}
                  disabled={removingId !== null}
                  onClick={() => void changeRemoval(participant, false)}
                >
                  Remove participant
                </Button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Collapsible Unauthorized / Rejected Join Attempts Audit Panel */}
      {data && data.rejectedJoinAttempts.length > 0 && (
        <div className="rounded-xl border border-[#F5B700]/60 bg-[#FFF0D6]/50">
          <button
            type="button"
            onClick={() => setShowRejected((prev) => !prev)}
            className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-bold text-[#1D1628]"
          >
            <span className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-[#8F6500]" />
              Rejected / Unauthorized Join Attempts ({data.rejectedJoinAttempts.length})
            </span>
            {showRejected ? (
              <ChevronUp className="h-4 w-4 text-[#8F6500]" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[#8F6500]" />
            )}
          </button>

          {showRejected && (
            <div className="border-t border-[#F5B700]/40 px-4 py-3">
              <div className="max-h-56 space-y-2 overflow-y-auto">
                {data.rejectedJoinAttempts.map((attempt) => (
                  <div
                    key={attempt.attemptId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DFD8C8] bg-white px-3 py-2 text-[11px]"
                  >
                    <div>
                      <span className="font-mono font-bold text-[#8F6500]">
                        {attempt.studentId ?? 'UNKNOWN'}
                      </span>
                      {attempt.displayName && (
                        <span className="ml-2 text-[#1D1628]">({attempt.displayName})</span>
                      )}
                      <p className="mt-0.5 text-[#544C63]">{attempt.message}</p>
                    </div>
                    <div className="text-right font-mono text-[10px] text-[#544C63]">
                      <div className="font-bold text-[#B32624]">{attempt.reasonCode}</div>
                      <div>{new Date(attempt.attemptedAtMs).toLocaleTimeString()}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
