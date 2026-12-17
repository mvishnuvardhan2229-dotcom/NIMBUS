import { Crown, Shield, Users } from 'lucide-react';
import type { TugLiveStateView } from '../../contracts/api';
import type { PublicParticipant } from '../../contracts/ws';
import {
  type CustomTeamOverrides,
  formatDurationMs,
  formatScoreMilli,
  getTeamIdentity,
  ropePositionToLeftPercent,
} from '../../lib/match-rules';

export interface TugOfWarRope3DProps {
  readonly tugState: TugLiveStateView;
  readonly participants?: readonly PublicParticipant[];
  readonly myParticipantId?: string;
  readonly matchStatus?: string;
  readonly projectorScale?: boolean;
  readonly customTeams?: CustomTeamOverrides | null;
}

export function TugOfWarRope3D({
  tugState,
  participants = [],
  myParticipantId,
  matchStatus,
  projectorScale = false,
  customTeams,
}: TugOfWarRope3DProps) {
  const leftPercent = ropePositionToLeftPercent(tugState.ropePosition);
  const clampedPercent = Math.max(8, Math.min(92, leftPercent));
  const teamA = tugState.teams.A;
  const teamB = tugState.teams.B;

  const teamAMembers = participants.filter((p) => p.teamId === 'A');
  const teamBMembers = participants.filter((p) => p.teamId === 'B');

  const teamAMeta = getTeamIdentity('A', customTeams);
  const teamBMeta = getTeamIdentity('B', customTeams);

  const isCompleted = matchStatus === 'COMPLETED';
  const winnerLabel =
    tugState.leadingTeamId === 'TIE'
      ? isCompleted
        ? 'Dead Heat Tie!'
        : 'Tied in the Middle!'
      : isCompleted
        ? `${getTeamIdentity(tugState.leadingTeamId, customTeams).name} Wins!`
        : `${getTeamIdentity(tugState.leadingTeamId, customTeams).name} is Pulling Ahead!`;

  return (
    <section
      aria-label="Tug of War live rope arena"
      className="tactile-card-lg overflow-hidden rounded-3xl bg-white"
    >
      {/* Top Team Scoreboard Bar */}
      <div className="grid grid-cols-1 gap-4 border-b-2 border-[#1D1628] bg-white px-5 py-5 sm:grid-cols-[1fr_auto_1fr] sm:items-center sm:px-7">
        {/* Team A */}
        <div className="flex min-w-0 items-center justify-between gap-3 sm:justify-start">
          <div
            className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border-2 border-[#1D1628] font-display text-xl font-black text-white shadow-[2px_2px_0px_#1D1628]"
            style={{ backgroundColor: teamAMeta.color }}
          >
            A
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3
                className={`font-display font-black text-[#1D1628] ${projectorScale ? 'text-2xl' : 'text-lg'}`}
              >
                {teamAMeta.fullLabel}
              </h3>
              <span className="text-xs font-bold text-[#544C63]">
                {teamA.playerCount} {teamA.playerCount === 1 ? 'player' : 'players'}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-semibold text-[#544C63] tabular-nums">
              <span>{teamA.totalCorrect} right</span>
              <span aria-hidden="true">·</span>
              <span>
                {teamA.finishedCount}/{teamA.playerCount} done
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatDurationMs(teamA.aggregateAnswerTimeMs)}</span>
            </div>
          </div>
          <div className="ml-auto text-right">
            <p
              className={`font-mono font-black tabular-nums ${projectorScale ? 'text-4xl' : 'text-2xl sm:text-3xl'}`}
              style={{ color: teamAMeta.color }}
            >
              {formatScoreMilli(teamA.totalScoreMilli)}
            </p>
            <p className="text-[11px] font-bold text-[#544C63]">pts</p>
          </div>
        </div>

        {/* Center Status / Lead */}
        <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-[#1D1628] bg-[#FFF0D6] px-4 py-2 text-center shadow-[2px_2px_0px_#1D1628]">
          <div className="flex items-center gap-2 font-display text-sm font-black text-[#1D1628] sm:text-base">
            {isCompleted && tugState.leadingTeamId !== 'TIE' ? (
              <Crown className="h-4 w-4 text-[#F5B700]" />
            ) : (
              <Shield className="h-4 w-4 text-[#6C3CE9]" />
            )}
            <span>{winnerLabel}</span>
          </div>
          <p className="mt-0.5 font-mono text-xs font-bold text-[#544C63] tabular-nums">
            Rope:{' '}
            {tugState.ropePosition > 0
              ? `+${tugState.ropePosition} ${teamAMeta.shortName}`
              : tugState.ropePosition < 0
                ? `${Math.abs(tugState.ropePosition)} ${teamBMeta.shortName}`
                : '0 Center'}
          </p>
        </div>

        {/* Team B */}
        <div className="flex min-w-0 items-center justify-between gap-3 sm:flex-row-reverse sm:justify-start">
          <div
            className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border-2 border-[#1D1628] font-display text-xl font-black text-white shadow-[2px_2px_0px_#1D1628]"
            style={{ backgroundColor: teamBMeta.color }}
          >
            B
          </div>
          <div className="min-w-0 sm:text-right">
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <h3
                className={`font-display font-black text-[#1D1628] ${projectorScale ? 'text-2xl' : 'text-lg'}`}
              >
                {teamBMeta.fullLabel}
              </h3>
              <span className="text-xs font-bold text-[#544C63]">
                {teamB.playerCount} {teamB.playerCount === 1 ? 'player' : 'players'}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-semibold text-[#544C63] tabular-nums sm:justify-end">
              <span>{teamB.totalCorrect} right</span>
              <span aria-hidden="true">·</span>
              <span>
                {teamB.finishedCount}/{teamB.playerCount} done
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatDurationMs(teamB.aggregateAnswerTimeMs)}</span>
            </div>
          </div>
          <div className="ml-auto text-right sm:mr-auto sm:ml-0 sm:text-left">
            <p
              className={`font-mono font-black tabular-nums ${projectorScale ? 'text-4xl' : 'text-2xl sm:text-3xl'}`}
              style={{ color: teamBMeta.color }}
            >
              {formatScoreMilli(teamB.totalScoreMilli)}
            </p>
            <p className="text-[11px] font-bold text-[#544C63]">pts</p>
          </div>
        </div>
      </div>

      {/* Warm Sunny Turf Tug-of-War Rope Track */}
      <div
        className={`tug-pit-floor relative px-5 ${projectorScale ? 'py-14 sm:px-10' : 'py-9 sm:px-8'}`}
      >
        <div className="mb-3 flex items-center justify-between text-xs font-extrabold">
          <span style={{ color: teamAMeta.color }}>← {teamAMeta.name} Pull Zone</span>
          <span className="text-[#544C63]">Center Chalk Line</span>
          <span style={{ color: teamBMeta.color }}>{teamBMeta.name} Pull Zone →</span>
        </div>

        <div className="relative h-20 w-full select-none">
          {/* Team A Zone Highlight */}
          <div
            aria-hidden="true"
            className="absolute inset-y-3 left-0 w-1/2 rounded-l-2xl border-y-2 border-l-2 border-[#1D1628]"
            style={{ backgroundColor: `${teamAMeta.color}24` }}
          />
          {/* Team B Zone Highlight */}
          <div
            aria-hidden="true"
            className="absolute inset-y-3 right-0 w-1/2 rounded-r-2xl border-y-2 border-r-2 border-[#1D1628]"
            style={{ backgroundColor: `${teamBMeta.color}24` }}
          />

          {/* Center Chalk Line */}
          <div
            aria-hidden="true"
            className="absolute inset-y-1 left-1/2 w-1 -translate-x-1/2 rounded-full bg-[#1D1628]"
          />

          {/* Scale Tick Marks */}
          {[12.5, 25, 37.5, 62.5, 75, 87.5].map((pct) => (
            <div
              key={pct}
              aria-hidden="true"
              className="absolute top-4 bottom-4 w-0.5 bg-[#1D1628]/20"
              style={{ left: `${pct}%` }}
            />
          ))}

          {/* Tactile Braided Rope SVG */}
          <div className="absolute inset-x-2 top-1/2 -translate-y-1/2 overflow-hidden rounded-full">
            <svg
              viewBox="0 0 1000 32"
              preserveAspectRatio="none"
              className="tug-rope-smooth h-5 w-full sm:h-6"
              style={{
                transform: `translateX(${(clampedPercent - 50) * 0.25}%)`,
              }}
              aria-hidden="true"
            >
              <defs>
                <pattern
                  id="nimbusWarmRopeBraid"
                  width="24"
                  height="32"
                  patternUnits="userSpaceOnUse"
                  patternTransform="skewX(-25)"
                >
                  <rect width="24" height="32" fill="#F5B700" />
                  <path
                    d="M0 0 L12 32 M12 0 L24 32"
                    stroke="#FFF7D6"
                    strokeWidth="3"
                  />
                  <path
                    d="M6 0 L18 32"
                    stroke="#1D1628"
                    strokeWidth="2.5"
                  />
                </pattern>
              </defs>
              <rect
                x="0"
                y="5"
                width="1000"
                height="22"
                rx="11"
                fill="url(#nimbusWarmRopeBraid)"
                stroke="#1D1628"
                strokeWidth="4"
              />
            </svg>
          </div>

          {/* Authoritative Center Knot & Flag Marker */}
          <div
            data-testid="tug-rope-knot"
            data-rope-position={tugState.ropePosition}
            className="tug-knot-smooth absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${clampedPercent}%` }}
          >
            <div className="relative flex flex-col items-center">
              <div
                className="h-10 w-5 rounded-lg border-2 border-[#1D1628] shadow-[2px_2px_0px_#1D1628]"
                style={{
                  backgroundColor:
                    tugState.leadingTeamId === 'A'
                      ? teamAMeta.color
                      : tugState.leadingTeamId === 'B'
                        ? teamBMeta.color
                        : '#0F4C5C',
                }}
              />
              <div
                className="mt-0.5 h-3.5 w-3.5 rotate-45 rounded-xs border-2 border-[#1D1628]"
                style={{
                  backgroundColor:
                    tugState.leadingTeamId === 'A'
                      ? teamAMeta.color
                      : tugState.leadingTeamId === 'B'
                        ? teamBMeta.color
                        : '#F59E0B',
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Team Rosters */}
      {(teamAMembers.length > 0 || teamBMembers.length > 0) && (
        <div className="grid gap-4 border-t-2 border-[#1D1628] bg-[#FAF8F2] px-5 py-4 sm:grid-cols-2 sm:px-7">
          <div className="min-w-0">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-extrabold" style={{ color: teamAMeta.color }}>
              <Users className="h-3.5 w-3.5" /> {teamAMeta.name} Squad ({teamAMembers.length}/5)
            </p>
            <div className="space-y-1.5">
              {teamAMembers.map((p) => (
                <div
                  key={p.participantId}
                  className={[
                    'flex items-center justify-between gap-2 rounded-xl border-2 border-[#1D1628] px-3 py-2 text-xs',
                    p.participantId === myParticipantId
                      ? 'font-bold text-[#1D1628]'
                      : 'bg-white text-[#1D1628]',
                  ].join(' ')}
                  style={
                    p.participantId === myParticipantId
                      ? { backgroundColor: `${teamAMeta.color}22` }
                      : undefined
                  }
                >
                  <span className="truncate font-bold">
                    {p.displayName}
                    {p.participantId === myParticipantId ? ' (You)' : ''}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 font-mono font-bold tabular-nums">
                    {p.scoreMilli !== null ? (
                      <span style={{ color: teamAMeta.color }}>{formatScoreMilli(p.scoreMilli)} pts</span>
                    ) : null}
                    <span className={p.connected ? 'text-[#1FA971]' : 'text-[#544C63]'}>
                      {p.connected ? 'Online' : 'Offline'}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="min-w-0">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-extrabold" style={{ color: teamBMeta.color }}>
              <Users className="h-3.5 w-3.5" /> {teamBMeta.name} Squad ({teamBMembers.length}/5)
            </p>
            <div className="space-y-1.5">
              {teamBMembers.map((p) => (
                <div
                  key={p.participantId}
                  className={[
                    'flex items-center justify-between gap-2 rounded-xl border-2 border-[#1D1628] px-3 py-2 text-xs',
                    p.participantId === myParticipantId
                      ? 'font-bold text-[#1D1628]'
                      : 'bg-white text-[#1D1628]',
                  ].join(' ')}
                  style={
                    p.participantId === myParticipantId
                      ? { backgroundColor: `${teamBMeta.color}22` }
                      : undefined
                  }
                >
                  <span className="truncate font-bold">
                    {p.displayName}
                    {p.participantId === myParticipantId ? ' (You)' : ''}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 font-mono font-bold tabular-nums">
                    {p.scoreMilli !== null ? (
                      <span style={{ color: teamBMeta.color }}>{formatScoreMilli(p.scoreMilli)} pts</span>
                    ) : null}
                    <span className={p.connected ? 'text-[#1FA971]' : 'text-[#544C63]'}>
                      {p.connected ? 'Online' : 'Offline'}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
