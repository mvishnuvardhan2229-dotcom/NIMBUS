import { Crown, Shield, Users, Zap } from 'lucide-react';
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
  readonly reducedMotion?: boolean;
  readonly customTeams?: CustomTeamOverrides | null;
}

const SKIN_TONES = ['#F7C8A0', '#E8A97C', '#D68C59', '#F4D2B5', '#C67A4B'] as const;

function TugPlayerAvatar({
  member,
  side,
  color,
  isLeading,
  isActivePull,
  isMe,
  index,
  reducedMotion,
}: {
  readonly member: PublicParticipant;
  readonly side: 'A' | 'B';
  readonly color: string;
  readonly isLeading: boolean;
  readonly isActivePull: boolean;
  readonly isMe: boolean;
  readonly index: number;
  readonly reducedMotion: boolean;
}) {
  const skin = SKIN_TONES[index % SKIN_TONES.length];
  const leanDeg = !isActivePull
    ? 0
    : side === 'A'
      ? isLeading
        ? -14
        : -7
      : isLeading
        ? 14
        : 7;

  return (
    <div
      className="flex min-w-0 flex-col items-center gap-1"
      title={`${member.displayName}${member.scoreMilli !== null ? ` · ${formatScoreMilli(member.scoreMilli)} pts` : ''}`}
    >
      <div
        className={[
          'relative flex h-12 w-12 items-center justify-center rounded-2xl border-2 bg-white shadow-xs sm:h-14 sm:w-14',
          isMe ? 'ring-2 ring-[#F59E0B] ring-offset-1' : '',
          isActivePull && isLeading && !reducedMotion ? 'animate-pulse' : '',
        ].join(' ')}
        style={{
          borderColor: color,
          transform: reducedMotion ? undefined : `rotate(${leanDeg}deg)`,
          transition: reducedMotion ? undefined : 'transform 350ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        <svg viewBox="0 0 48 48" className="h-10 w-10 sm:h-11 sm:w-11" aria-hidden="true">
          {/* Torso Jersey */}
          <path
            d="M11 43 C11 31 17 28 24 28 C31 28 37 31 37 43 Z"
            fill={color}
            stroke="#1D1628"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          {/* Head */}
          <circle cx="24" cy="17" r="9.5" fill={skin} stroke="#1D1628" strokeWidth="2.4" />
          {/* Headband / Cap */}
          {side === 'A' ? (
            <rect
              x="14.5"
              y="11"
              width="19"
              height="4.5"
              rx="2.2"
              fill="#FBBF24"
              stroke="#1D1628"
              strokeWidth="1.6"
            />
          ) : (
            <path
              d="M14.5 14 C14.5 7 33.5 7 33.5 14 Z"
              fill={color}
              stroke="#1D1628"
              strokeWidth="2"
            />
          )}
          {/* Focused Eyes */}
          <circle cx="21" cy="18" r="1.4" fill="#1D1628" />
          <circle cx="27" cy="18" r="1.4" fill="#1D1628" />
          {/* Arm Gripping Rope */}
          <path
            d={side === 'A' ? 'M31 34 L42 36' : 'M17 34 L6 36'}
            stroke="#1D1628"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          {/* Team Number / Initial */}
          <text
            x="24"
            y="40"
            textAnchor="middle"
            fontSize="8.5"
            fontWeight="900"
            fill="#FFFFFF"
            fontFamily="Outfit, sans-serif"
          >
            {member.displayName.trim().slice(0, 1).toUpperCase() || side}
          </text>
        </svg>

        {!member.connected && (
          <span
            title="Offline"
            className="absolute -top-1 -right-1 h-3 w-3 rounded-full border border-white bg-[#94A3B8]"
          />
        )}
        {member.connected && (
          <span
            title="Online"
            className="absolute -top-1 -right-1 h-3 w-3 rounded-full border border-white bg-[#1FA971]"
          />
        )}
      </div>
      <span
        className="max-w-[74px] truncate rounded-full border px-2 py-0.5 text-[10px] font-extrabold text-[#1D1628]"
        style={{
          borderColor: `${color}66`,
          backgroundColor: isMe ? `${color}22` : '#FFFFFF',
        }}
      >
        {member.displayName.split(/\s+/)[0]}
        {isMe ? '★' : ''}
      </span>
    </div>
  );
}

export function TugOfWarRope3D({
  tugState,
  participants = [],
  myParticipantId,
  matchStatus,
  projectorScale = false,
  reducedMotion = false,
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
  const isActivePull = matchStatus === 'IN_PROGRESS' || isCompleted;
  const winnerLabel =
    tugState.leadingTeamId === 'TIE'
      ? isCompleted
        ? 'Dead Heat Tie!'
        : matchStatus === 'LOBBY' || matchStatus === 'CREATED'
          ? 'Waiting for Kickoff'
          : 'Tied in the Middle!'
      : isCompleted
        ? `${getTeamIdentity(tugState.leadingTeamId, customTeams).name} Wins!`
        : `${getTeamIdentity(tugState.leadingTeamId, customTeams).name} is Pulling Ahead!`;

  const pullForceDelta = Math.abs(teamA.totalScoreMilli - teamB.totalScoreMilli);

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
                {teamAMembers.length || teamA.playerCount}{' '}
                {(teamAMembers.length || teamA.playerCount) === 1 ? 'player' : 'players'}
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

        {/* Center Status / Lead & Pull Force */}
        <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-[#1D1628] bg-[#FFF0D6] px-4 py-2 text-center shadow-[2px_2px_0px_#1D1628]">
          <div className="flex items-center gap-2 font-display text-sm font-black text-[#1D1628] sm:text-base">
            {isCompleted && tugState.leadingTeamId !== 'TIE' ? (
              <Crown className="h-4 w-4 text-[#D97706]" />
            ) : tugState.leadingTeamId !== 'TIE' && isActivePull ? (
              <Zap className="h-4 w-4 text-[#0F4C5C]" />
            ) : (
              <Shield className="h-4 w-4 text-[#0F4C5C]" />
            )}
            <span>{winnerLabel}</span>
          </div>
          <p className="mt-0.5 font-mono text-xs font-bold text-[#544C63] tabular-nums">
            Rope:{' '}
            {tugState.ropePosition > 0
              ? `« ${tugState.ropePosition} ${teamAMeta.shortName}`
              : tugState.ropePosition < 0
                ? `${Math.abs(tugState.ropePosition)} ${teamBMeta.shortName} »`
                : '0 Center'}
            {pullForceDelta > 0 ? ` · Δ${formatScoreMilli(pullForceDelta)} pts` : ''}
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
                {teamBMembers.length || teamB.playerCount}{' '}
                {(teamBMembers.length || teamB.playerCount) === 1 ? 'player' : 'players'}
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

      {/* Turf Tug-of-War Rope Track + Realistic Squad Avatars */}
      <div
        className={`tug-pit-floor relative px-4 ${projectorScale ? 'py-10 sm:px-10' : 'py-7 sm:px-8'}`}
      >
        {/* Dynamic Player Avatars Standing & Pulling Along Both Sides */}
        <div className="mb-4 grid grid-cols-2 items-end gap-4">
          <div className="flex flex-wrap items-end justify-start gap-2.5">
            {teamAMembers.length === 0 ? (
              <span className="rounded-xl border border-dashed border-[#DFD8C8] bg-white/80 px-3 py-2 text-[11px] font-semibold text-[#544C63]">
                Waiting for {teamAMeta.shortName} players…
              </span>
            ) : (
              teamAMembers.map((member, idx) => (
                <TugPlayerAvatar
                  key={member.participantId}
                  member={member}
                  side="A"
                  color={teamAMeta.color}
                  isLeading={tugState.leadingTeamId === 'A'}
                  isActivePull={isActivePull}
                  isMe={member.participantId === myParticipantId}
                  index={idx}
                  reducedMotion={reducedMotion}
                />
              ))
            )}
          </div>

          <div className="flex flex-wrap items-end justify-end gap-2.5">
            {teamBMembers.length === 0 ? (
              <span className="rounded-xl border border-dashed border-[#DFD8C8] bg-white/80 px-3 py-2 text-[11px] font-semibold text-[#544C63]">
                Waiting for {teamBMeta.shortName} players…
              </span>
            ) : (
              teamBMembers.map((member, idx) => (
                <TugPlayerAvatar
                  key={member.participantId}
                  member={member}
                  side="B"
                  color={teamBMeta.color}
                  isLeading={tugState.leadingTeamId === 'B'}
                  isActivePull={isActivePull}
                  isMe={member.participantId === myParticipantId}
                  index={idx + 2}
                  reducedMotion={reducedMotion}
                />
              ))
            )}
          </div>
        </div>

        <div className="mb-2 flex items-center justify-between text-xs font-extrabold">
          <span className="flex items-center gap-1" style={{ color: teamAMeta.color }}>
            {tugState.leadingTeamId === 'A' && isActivePull && !reducedMotion ? (
              <span className="animate-pulse font-mono">««</span>
            ) : null}
            ← {teamAMeta.name} Pull Zone
          </span>
          <span className="text-[#544C63]">Center Chalk Line</span>
          <span className="flex items-center gap-1" style={{ color: teamBMeta.color }}>
            {teamBMeta.name} Pull Zone →
            {tugState.leadingTeamId === 'B' && isActivePull && !reducedMotion ? (
              <span className="animate-pulse font-mono">»»</span>
            ) : null}
          </span>
        </div>

        <div className="relative h-20 w-full select-none">
          {/* Team A Zone Highlight */}
          <div
            aria-hidden="true"
            className="absolute inset-y-3 left-0 w-1/2 rounded-l-2xl border-y-2 border-l-2 border-[#1D1628]"
            style={{ backgroundColor: `${teamAMeta.color}20` }}
          />
          {/* Team B Zone Highlight */}
          <div
            aria-hidden="true"
            className="absolute inset-y-3 right-0 w-1/2 rounded-r-2xl border-y-2 border-r-2 border-[#1D1628]"
            style={{ backgroundColor: `${teamBMeta.color}20` }}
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
                  <path d="M0 0 L12 32 M12 0 L24 32" stroke="#FFF7D6" strokeWidth="3" />
                  <path d="M6 0 L18 32" stroke="#1D1628" strokeWidth="2.5" />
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
            <p
              className="mb-2 flex items-center gap-1.5 text-xs font-extrabold"
              style={{ color: teamAMeta.color }}
            >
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
                      <span style={{ color: teamAMeta.color }}>
                        {formatScoreMilli(p.scoreMilli)} pts
                      </span>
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
            <p
              className="mb-2 flex items-center gap-1.5 text-xs font-extrabold"
              style={{ color: teamBMeta.color }}
            >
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
                      <span style={{ color: teamBMeta.color }}>
                        {formatScoreMilli(p.scoreMilli)} pts
                      </span>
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
