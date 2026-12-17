import { Lock, Save, Settings2, Sparkles, Unlock } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { EngineSnapshotView, UpdateLobbyConfigRequest } from '../../contracts/api';
import { getTeamIdentity } from '../../lib/match-rules';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';

export interface EditableWaitingRoomPanelProps {
  readonly engine: EngineSnapshotView;
  readonly teamACount: number;
  readonly teamBCount: number;
  readonly saving: boolean;
  readonly onSave: (payload: UpdateLobbyConfigRequest) => Promise<void>;
}

function secondsToHms(totalSec: number | null | undefined): { h: string; m: string; s: string } {
  const safe = Math.max(10, Math.round(totalSec ?? 300));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return { h: String(h), m: String(m), s: String(s) };
}

export function EditableWaitingRoomPanel({
  engine,
  teamACount,
  teamBCount,
  saving,
  onSave,
}: EditableWaitingRoomPanelProps) {
  const isEditable = engine.status === 'CREATED' || engine.status === 'LOBBY';
  const isTug = engine.gameType === 'TUG_OF_WAR';

  const [title, setTitle] = useState(engine.title);
  const [maxParticipantsInput, setMaxParticipantsInput] = useState(
    String(engine.maxParticipants ?? (isTug ? 10 : 500)),
  );
  const [timerMode, setTimerMode] = useState<'PER_QUESTION' | 'WHOLE_QUIZ'>(
    engine.timerMode === 'WHOLE_QUIZ' || engine.wholeQuizTimerSec ? 'WHOLE_QUIZ' : 'PER_QUESTION',
  );
  const initialHms = secondsToHms(engine.wholeQuizTimerSec);
  const [hoursInput, setHoursInput] = useState(initialHms.h);
  const [minutesInput, setMinutesInput] = useState(initialHms.m);
  const [secondsInput, setSecondsInput] = useState(initialHms.s);
  const [jumbleQuestions, setJumbleQuestions] = useState(engine.jumbleQuestions ?? true);
  const [lobbyLocked, setLobbyLocked] = useState(Boolean(engine.lobbyLocked));
  const [allowTeamSwitch, setAllowTeamSwitch] = useState(engine.allowTeamSwitch !== false);
  const [teamAName, setTeamAName] = useState(engine.teamAName ?? getTeamIdentity('A').name);
  const [teamBName, setTeamBName] = useState(engine.teamBName ?? getTeamIdentity('B').name);
  const [teamAColor, setTeamAColor] = useState(engine.teamAColor ?? getTeamIdentity('A').color);
  const [teamBColor, setTeamBColor] = useState(engine.teamBColor ?? getTeamIdentity('B').color);
  const [announcement, setAnnouncement] = useState(engine.announcement ?? '');
  const [distributionMode, setDistributionMode] = useState<'SHARED_SET' | 'UNIQUE_PER_PLAYER'>(
    engine.questionDistributionMode ?? 'SHARED_SET',
  );
  const [formError, setFormError] = useState('');

  useEffect(() => {
    setTitle(engine.title);
    setMaxParticipantsInput(String(engine.maxParticipants ?? (isTug ? 10 : 500)));
    setTimerMode(
      engine.timerMode === 'WHOLE_QUIZ' || engine.wholeQuizTimerSec ? 'WHOLE_QUIZ' : 'PER_QUESTION',
    );
    const hms = secondsToHms(engine.wholeQuizTimerSec);
    setHoursInput(hms.h);
    setMinutesInput(hms.m);
    setSecondsInput(hms.s);
    setJumbleQuestions(engine.jumbleQuestions ?? true);
    setLobbyLocked(Boolean(engine.lobbyLocked));
    setAllowTeamSwitch(engine.allowTeamSwitch !== false);
    setTeamAName(engine.teamAName ?? getTeamIdentity('A').name);
    setTeamBName(engine.teamBName ?? getTeamIdentity('B').name);
    setTeamAColor(engine.teamAColor ?? getTeamIdentity('A').color);
    setTeamBColor(engine.teamBColor ?? getTeamIdentity('B').color);
    setAnnouncement(engine.announcement ?? '');
    setDistributionMode(engine.questionDistributionMode ?? 'SHARED_SET');
    setFormError('');
  }, [engine, isTug]);

  if (!isEditable) return null;

  const capLimit = isTug ? 10 : 500;
  const minCap = isTug ? 2 : 1;

  const parsedHours = Math.max(0, Number.parseInt(hoursInput || '0', 10) || 0);
  const parsedMinutes = Math.max(0, Number.parseInt(minutesInput || '0', 10) || 0);
  const parsedSeconds = Math.max(0, Number.parseInt(secondsInput || '0', 10) || 0);
  const computedWholeQuizSec = parsedHours * 3600 + parsedMinutes * 60 + parsedSeconds;

  const maxSquadSize = Math.max(1, teamACount, teamBCount);
  const perSlotFloor = Math.floor(engine.questionCount / maxSquadSize);
  const remainderToDrop = engine.questionCount % maxSquadSize;
  const toNextExact = remainderToDrop === 0 ? 0 : maxSquadSize - remainderToDrop;

  function stepDuration(deltaSec: number): void {
    const next = Math.max(10, Math.min(14400, computedWholeQuizSec + deltaSec));
    const hms = secondsToHms(next);
    setHoursInput(hms.h);
    setMinutesInput(hms.m);
    setSecondsInput(hms.s);
  }

  async function handleSave(): Promise<void> {
    setFormError('');
    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 3) {
      setFormError('Match title must be at least 3 characters.');
      return;
    }
    const parsedMax = Number.parseInt(maxParticipantsInput, 10);
    if (!Number.isFinite(parsedMax) || parsedMax < minCap || parsedMax > capLimit) {
      setFormError(`Maximum participants must be between ${minCap} and ${capLimit}.`);
      return;
    }
    if (!isTug && timerMode === 'WHOLE_QUIZ' && (computedWholeQuizSec < 10 || computedWholeQuizSec > 14400)) {
      setFormError('Whole-quiz timer must be between 10 seconds and 4 hours.');
      return;
    }
    await onSave({
      title: trimmedTitle,
      maxParticipants: parsedMax,
      ...(!isTug
        ? {
            wholeQuizTimerSec: timerMode === 'WHOLE_QUIZ' ? computedWholeQuizSec : null,
            jumbleQuestions,
          }
        : {
            allowTeamSwitch,
            teamAName: teamAName.trim() || getTeamIdentity('A').name,
            teamBName: teamBName.trim() || getTeamIdentity('B').name,
            teamAColor,
            teamBColor,
            questionDistributionMode: distributionMode,
          }),
      lobbyLocked,
      announcement: announcement.trim() ? announcement.trim() : null,
    });
  }

  return (
    <section className="calm-panel rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DFD8C8] pb-4">
        <div className="flex items-center gap-2.5">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-[#0F4C5C]/10 text-[#0F4C5C]">
            <Settings2 className="h-4 w-4" />
          </div>
          <div>
            <h3 className="font-display text-base font-bold text-[#1D1628]">
              Editable Waiting Room Controls
            </h3>
            <p className="text-xs text-[#544C63]">
              Update title, capacity, lobby lock, host announcement, and mode rules before clicking Start Match.
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant={lobbyLocked ? 'amber' : 'secondary'}
          loading={saving}
          leftIcon={lobbyLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          onClick={() => void onSave({ lobbyLocked: !lobbyLocked })}
        >
          {lobbyLocked ? 'Lobby Locked · Reopen' : 'Lock Waiting Room'}
        </Button>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="sm:col-span-2 lg:col-span-2">
          <Input
            label="Competition Title"
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <Input
          label={`Max Participants (${minCap}–${capLimit})`}
          inputMode="numeric"
          value={maxParticipantsInput}
          onChange={(e) => setMaxParticipantsInput(e.target.value.replace(/[^0-9]/g, ''))}
        />

        <div className="sm:col-span-2 lg:col-span-3">
          <Input
            label="Waiting Room Announcement Banner (shown live to students)"
            placeholder="Optional host note, e.g. Stay on Wi-Fi, match starts at 2:15 PM..."
            value={announcement}
            maxLength={240}
            onChange={(e) => setAnnouncement(e.target.value)}
          />
        </div>

        {!isTug && (
          <div className="calm-subpanel space-y-3 rounded-xl p-4 sm:col-span-2 lg:col-span-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-[#1D1628]">Live Quiz Timer Mode</p>
                <p className="text-[11px] text-[#544C63]">
                  Switch between Whole-Quiz countdown and Per-Question timers while still in the waiting room.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setTimerMode('WHOLE_QUIZ')}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                    timerMode === 'WHOLE_QUIZ'
                      ? 'border-[#0F4C5C] bg-[#0F4C5C] text-white'
                      : 'border-[#DFD8C8] bg-white text-[#1D1628]'
                  }`}
                >
                  Whole Quiz Timer
                </button>
                <button
                  type="button"
                  onClick={() => setTimerMode('PER_QUESTION')}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                    timerMode === 'PER_QUESTION'
                      ? 'border-[#0F4C5C] bg-[#0F4C5C] text-white'
                      : 'border-[#DFD8C8] bg-white text-[#1D1628]'
                  }`}
                >
                  Per Question Timer
                </button>
              </div>
            </div>

            {timerMode === 'WHOLE_QUIZ' && (
              <div className="flex flex-wrap items-end gap-3 pt-1">
                <div className="w-20">
                  <Input
                    label="Hours"
                    inputMode="numeric"
                    value={hoursInput}
                    onChange={(e) => setHoursInput(e.target.value.replace(/[^0-9]/g, '').slice(0, 1))}
                  />
                </div>
                <div className="w-24">
                  <Input
                    label="Minutes"
                    inputMode="numeric"
                    value={minutesInput}
                    onChange={(e) => setMinutesInput(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))}
                  />
                </div>
                <div className="w-24">
                  <Input
                    label="Seconds"
                    inputMode="numeric"
                    value={secondsInput}
                    onChange={(e) => setSecondsInput(e.target.value.replace(/[^0-9]/g, '').slice(0, 2))}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5 pb-1">
                  <Button type="button" size="sm" variant="secondary" onClick={() => stepDuration(-60)}>
                    -1m
                  </Button>
                  <Button type="button" size="sm" variant="secondary" onClick={() => stepDuration(60)}>
                    +1m
                  </Button>
                  <Button type="button" size="sm" variant="secondary" onClick={() => stepDuration(300)}>
                    +5m
                  </Button>
                </div>
              </div>
            )}

            <label className="flex items-center gap-2 pt-1 text-xs font-semibold text-[#1D1628]">
              <input
                type="checkbox"
                checked={jumbleQuestions}
                onChange={(e) => setJumbleQuestions(e.target.checked)}
                className="h-4 w-4 rounded border-[#DFD8C8] accent-[#0F4C5C]"
              />
              Randomize question order per participant (server-persisted across reconnects)
            </label>
          </div>
        )}

        {isTug && (
          <div className="calm-subpanel space-y-4 rounded-xl p-4 sm:col-span-2 lg:col-span-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    label="Team A Display Name"
                    value={teamAName}
                    maxLength={32}
                    onChange={(e) => setTeamAName(e.target.value)}
                  />
                </div>
                <label className="flex flex-col items-center gap-1 text-[10px] font-bold text-[#544C63]">
                  Color
                  <input
                    type="color"
                    value={teamAColor}
                    onChange={(e) => setTeamAColor(e.target.value)}
                    aria-label="Team A Color"
                    className="h-10 w-12 cursor-pointer rounded-xl border border-[#DFD8C8] bg-white p-1"
                  />
                </label>
              </div>
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    label="Team B Display Name"
                    value={teamBName}
                    maxLength={32}
                    onChange={(e) => setTeamBName(e.target.value)}
                  />
                </div>
                <label className="flex flex-col items-center gap-1 text-[10px] font-bold text-[#544C63]">
                  Color
                  <input
                    type="color"
                    value={teamBColor}
                    onChange={(e) => setTeamBColor(e.target.value)}
                    aria-label="Team B Color"
                    className="h-10 w-12 cursor-pointer rounded-xl border border-[#DFD8C8] bg-white p-1"
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-[#1D1628]">
                <input
                  type="checkbox"
                  checked={allowTeamSwitch}
                  onChange={(e) => setAllowTeamSwitch(e.target.checked)}
                  className="h-4 w-4 rounded border-[#DFD8C8] accent-[#0F4C5C]"
                />
                Allow participants to switch teams themselves in the Waiting Room
              </label>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setDistributionMode('SHARED_SET')}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                    distributionMode === 'SHARED_SET'
                      ? 'border-[#0F4C5C] bg-[#0F4C5C] text-white'
                      : 'border-[#DFD8C8] bg-white text-[#1D1628]'
                  }`}
                >
                  Shared Question Set
                </button>
                <button
                  type="button"
                  onClick={() => setDistributionMode('UNIQUE_PER_PLAYER')}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                    distributionMode === 'UNIQUE_PER_PLAYER'
                      ? 'border-[#0F4C5C] bg-[#0F4C5C] text-white'
                      : 'border-[#DFD8C8] bg-white text-[#1D1628]'
                  }`}
                >
                  Unique Per Player Split
                </button>
              </div>
            </div>

            <p className="rounded-xl border border-[#DFD8C8] bg-white px-3.5 py-2 text-xs leading-relaxed text-[#544C63]">
              {distributionMode === 'SHARED_SET' ? (
                <>
                  <strong className="text-[#1D1628]">Shared Question Set:</strong> Every player on
                  both teams answers all selected questions. Example: 10 questions with 3 players
                  each = 10 questions per player.
                </>
              ) : (
                <>
                  <strong className="text-[#1D1628]">Unique Per Player Split:</strong> Questions
                  divide across squad slots without overlap. Example: 10 questions with 5 players
                  each = 2 unique questions per player.
                </>
              )}
            </p>

            {distributionMode === 'UNIQUE_PER_PLAYER' && (
              <div className="flex items-start gap-2 rounded-xl border border-[#0F4C5C]/20 bg-white px-3.5 py-2.5 text-xs text-[#544C63]">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                <span>
                  Squad split planner ({teamACount} vs {teamBCount}, pool {engine.questionCount} Qs):{' '}
                  {remainderToDrop === 0 ? (
                    <strong className="text-[#116944]">
                      Exact split ({perSlotFloor} questions per slot on both squads).
                    </strong>
                  ) : (
                    <>
                      <strong className="text-[#1D1628]">
                        Add {toNextExact} question{toNextExact === 1 ? '' : 's'}
                      </strong>{' '}
                      to reach {perSlotFloor + 1} per slot, or{' '}
                      <strong className="text-[#1D1628]">
                        trim {remainderToDrop} question{remainderToDrop === 1 ? '' : 's'}
                      </strong>{' '}
                      for {perSlotFloor} per slot.
                    </>
                  )}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {formError && (
        <p className="mt-3 rounded-xl border border-[#E64946]/35 bg-[#FDE5E4] px-3.5 py-2 text-xs font-semibold text-[#B32624]">
          {formError}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="primary"
          loading={saving}
          leftIcon={<Save className="h-3.5 w-3.5" />}
          onClick={() => void handleSave()}
        >
          Save Waiting Room Changes
        </Button>
      </div>
    </section>
  );
}
