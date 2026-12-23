import {
  ArrowRight,
  ArrowUpRight,
  MonitorPlay,
  ShieldCheck,
  Sparkles,
  Swords,
  Ticket,
  Trophy,
  Users,
  Wifi,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/Button';
import {
  LiveQuizMascot,
  TugOfWarMascot,
  WaitingRoomMascot,
} from '../components/ui/Mascots';

export function LandingPage() {
  const navigate = useNavigate();
  const [quickCode, setQuickCode] = useState('');

  function handleQuickJoin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleaned = quickCode.trim();
    if (cleaned) {
      navigate(`/play?matchId=${encodeURIComponent(cleaned)}`);
    } else {
      navigate('/play');
    }
  }

  return (
    <AppShell>
      <div className="space-y-12 sm:space-y-16">
        {/* Hero Stage: Punchy Headline + Ticket-Style Room Code Join Card */}
        <section className="grid items-center gap-8 lg:grid-cols-[1.15fr_0.85fr] lg:gap-10">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full border-2 border-[#1D1628] bg-[#FFF0D6] px-3.5 py-1.5 text-xs font-extrabold text-[#1D1628] shadow-[2px_2px_0px_#1D1628]">
              <Sparkles className="h-3.5 w-3.5 text-[#6C3CE9]" />
              <span>AWS SBG • RGUKT Ongole presents</span>
            </div>

            <h1 className="mt-5 font-display text-4xl font-black leading-[1.03] text-[#1D1628] sm:text-6xl">
              One Code.
              <br />
              Whole Hall.{' '}
              <span className="relative inline-block">
                <span className="relative z-10">Pure Chaos.</span>
                <span
                  aria-hidden="true"
                  className="absolute right-0 bottom-1 left-0 -z-0 h-3.5 -rotate-1 rounded-full bg-[#F5B700]"
                />
              </span>
            </h1>

            <p className="mt-5 max-w-xl text-base leading-relaxed font-medium text-[#544C63] sm:text-lg">
              Two live campus games, one 6-letter code. No app downloads, no boring rules—just
              your phone and bragging rights.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link to="/play?entry=arena">
                <Button size="lg" rightIcon={<ArrowRight className="h-4 w-4" />}>
                  Play Live Quiz
                </Button>
              </Link>
              <Link to="/play?entry=team">
                <Button size="lg" variant="amber" leftIcon={<Swords className="h-4 w-4" />}>
                  Join Tug of War
                </Button>
              </Link>
              <Link to="/admin">
                <Button size="lg" variant="secondary" leftIcon={<ShieldCheck className="h-4 w-4" />}>
                  Host Console
                </Button>
              </Link>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-bold text-[#544C63]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full border border-[#1D1628] bg-[#1FA971]" />
                7-character Student ID check-in
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full border border-[#1D1628] bg-[#F5B700]" />
                Works on campus Wi-Fi
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full border border-[#1D1628] bg-[#6C3CE9]" />
                Pull. Quiz. Brag.
              </span>
            </div>
          </div>

          {/* Ticket-Style Room Code Join Card */}
          <div className="min-w-0">
            <div className="tactile-card-lg relative overflow-hidden rounded-3xl bg-white">
              {/* Ticket Top Band */}
              <div className="flex items-center justify-between border-b-2 border-[#1D1628] bg-[#EDE6FF] px-5 py-3.5 sm:px-6">
                <div className="flex items-center gap-2">
                  <Ticket className="h-4 w-4 text-[#6C3CE9]" />
                  <span className="font-display text-xs font-black tracking-wider text-[#1D1628] uppercase">
                    Match Pass · Campus Arena
                  </span>
                </div>
                <span className="rounded-full border-2 border-[#1D1628] bg-[#F5B700] px-2.5 py-0.5 font-mono text-[11px] font-extrabold text-[#1D1628]">
                  LIVE
                </span>
              </div>

              <div className="p-5 sm:p-7">
                <p className="font-display text-xl font-black text-[#1D1628]">
                  Got a match code?
                </p>
                <p className="mt-1 text-sm text-[#544C63]">
                  Type the code on the big screen to jump right into the waiting room.
                </p>

                <form onSubmit={handleQuickJoin} className="mt-5 space-y-3">
                  <label htmlFor="hero-match-code" className="sr-only">
                    Match code
                  </label>
                  <input
                    id="hero-match-code"
                    type="text"
                    value={quickCode}
                    onChange={(e) => setQuickCode(e.target.value)}
                    placeholder="e.g. m_a1b2c3"
                    maxLength={64}
                    className="min-h-13 w-full box-border rounded-2xl border-2 border-[#1D1628] bg-[#FAF8F2] px-4 py-3 text-center font-mono text-lg font-extrabold tracking-wider text-[#1D1628] placeholder:text-[#544C63]/50 focus:border-[#6C3CE9] focus:outline-none"
                  />
                  <Button
                    type="submit"
                    size="lg"
                    fullWidth
                    rightIcon={<ArrowRight className="h-4 w-4" />}
                  >
                    Jump In →
                  </Button>
                </form>

                {/* Perforated Ticket Divider */}
                <div className="ticket-divider relative mt-6 pt-5">
                  <div className="flex items-center justify-between gap-3 text-xs font-bold text-[#544C63]">
                    <span>No code handy?</span>
                    <Link
                      to="/play"
                      className="font-extrabold text-[#6C3CE9] underline decoration-2 underline-offset-4 hover:text-[#1D1628]"
                    >
                      Open full join screen →
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Two Campus Games Showcase */}
        <section aria-label="Game modes" className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <span className="inline-block rounded-full border-2 border-[#1D1628] bg-[#DDF7EB] px-3 py-1 text-xs font-extrabold text-[#1D1628]">
                PICK YOUR BATTLE
              </span>
              <h2 className="mt-2 font-display text-3xl font-black text-[#1D1628] sm:text-4xl">
                Two Games. Zero Mercy.
              </h2>
            </div>
            <p className="max-w-md text-sm font-medium text-[#544C63]">
              Go head-to-head with your squad or race the whole lecture hall on your own.
            </p>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            {/* Live Quiz Card */}
            <Link
              to="/play?entry=arena"
              className="tactile-press group flex min-w-0 flex-col justify-between overflow-hidden rounded-3xl bg-white p-5 sm:p-7"
            >
              <div>
                <div className="overflow-hidden rounded-2xl border-2 border-[#1D1628] bg-[#EDE6FF]">
                  <LiveQuizMascot className="h-auto w-full transition-transform duration-300 group-hover:scale-[1.02]" />
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1D1628] bg-[#EDE6FF] px-3 py-1 text-xs font-extrabold text-[#1D1628]">
                    <Trophy className="h-3.5 w-3.5 text-[#6C3CE9]" />
                    Solo Speed Run
                  </span>
                  <span className="font-mono text-xs font-bold text-[#544C63]">
                    Up to 500 players
                  </span>
                </div>

                <h3 className="mt-3 font-display text-2xl font-black text-[#1D1628] sm:text-3xl">
                  Live Quiz
                </h3>
                <p className="mt-2 text-sm leading-relaxed font-medium text-[#544C63]">
                  Solo Speed Run — Fast fingers + right answers = top of the projector board.
                </p>
              </div>

              <div className="mt-6 flex items-center justify-between border-t-2 border-dashed border-[#DFD8C8] pt-4">
                <span className="text-xs font-bold text-[#544C63]">
                  Beat the clock for bonus points
                </span>
                <span className="inline-flex items-center gap-1.5 font-display text-sm font-black text-[#6C3CE9]">
                  Enter Quiz
                  <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </span>
              </div>
            </Link>

            {/* Tug of War Card */}
            <Link
              to="/play?entry=team"
              className="tactile-press group flex min-w-0 flex-col justify-between overflow-hidden rounded-3xl bg-white p-5 sm:p-7"
            >
              <div>
                <div className="overflow-hidden rounded-2xl border-2 border-[#1D1628] bg-[#FFF0D6]">
                  <TugOfWarMascot className="h-auto w-full transition-transform duration-300 group-hover:scale-[1.02]" />
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1D1628] bg-[#FFF0D6] px-3 py-1 text-xs font-extrabold text-[#1D1628]">
                    <Swords className="h-3.5 w-3.5 text-[#D97706]" />
                    Team Solaris vs Team Meridian
                  </span>
                  <span className="font-mono text-xs font-bold text-[#544C63]">
                    1–5 per side
                  </span>
                </div>

                <h3 className="mt-3 font-display text-2xl font-black text-[#1D1628] sm:text-3xl">
                  Tug of War
                </h3>
                <p className="mt-2 text-sm leading-relaxed font-medium text-[#544C63]">
                  5v5 Team Battle — Every right answer pulls the rope your way. Don&apos;t let your
                  friends down!
                </p>
              </div>

              <div className="mt-6 flex items-center justify-between border-t-2 border-dashed border-[#DFD8C8] pt-4">
                <span className="text-xs font-bold text-[#544C63]">
                  Ties broken by fastest team
                </span>
                <span className="inline-flex items-center gap-1.5 font-display text-sm font-black text-[#0F4C5C]">
                  Pick a Team
                  <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </span>
              </div>
            </Link>
          </div>
        </section>

        {/* Big Screen & Campus-Proof Banner */}
        <section className="tactile-card-lg overflow-hidden rounded-3xl bg-white">
          <div className="grid items-center gap-6 p-6 sm:p-8 lg:grid-cols-[1.15fr_0.85fr] lg:p-10">
            <div className="min-w-0">
              <span className="inline-block rounded-full border-2 border-[#1D1628] bg-[#F5B700] px-3 py-1 text-xs font-extrabold text-[#1D1628]">
                AUDITORIUM READY
              </span>
              <h2 className="mt-3 font-display text-2xl font-black text-[#1D1628] sm:text-4xl">
                Big-Screen Energy. Phone-Friendly Speed.
              </h2>
              <p className="mt-3 text-sm leading-relaxed font-medium text-[#544C63] sm:text-base">
                Project a huge QR code up front, watch the Tug of War rope tug in real time, and
                celebrate the top 3 winners with the whole hall.
              </p>

              <ul className="mt-5 space-y-2.5 text-sm font-semibold text-[#1D1628]">
                <li className="flex items-center gap-2.5">
                  <Wifi className="h-4 w-4 shrink-0 text-[#1FA971]" />
                  Campus Wi-Fi hiccup? Reconnect right back where you left off.
                </li>
                <li className="flex items-center gap-2.5">
                  <Users className="h-4 w-4 shrink-0 text-[#6C3CE9]" />
                  See your own score right away—hall rankings reveal when the host says go.
                </li>
              </ul>

              <div className="mt-7 flex flex-wrap gap-3">
                <Link to="/projector">
                  <Button variant="secondary" leftIcon={<MonitorPlay className="h-4 w-4" />}>
                    Open Projector Screen
                  </Button>
                </Link>
                <Link to="/admin">
                  <Button variant="ghost" rightIcon={<ArrowRight className="h-4 w-4" />}>
                    Host Console
                  </Button>
                </Link>
              </div>
            </div>

            <div className="flex items-center justify-center rounded-2xl border-2 border-[#1D1628] bg-[#F3EFE4] p-5">
              <WaitingRoomMascot className="w-full max-w-[340px]" />
            </div>
          </div>
        </section>

        {/* How It Works (3 Simple Steps) */}
        <section aria-label="How it works" className="space-y-5">
          <div className="text-center">
            <h2 className="font-display text-2xl font-black text-[#1D1628] sm:text-3xl">
              Ready in 15 Seconds
            </h2>
            <p className="mt-1 text-sm font-medium text-[#544C63]">
              No sign-ups, no passwords for students. Just jump in and play.
            </p>
          </div>

          <div className="grid gap-5 sm:grid-cols-3">
            <div className="tactile-card rounded-3xl bg-white p-6">
              <span className="inline-grid h-10 w-10 place-items-center rounded-xl border-2 border-[#1D1628] bg-[#EDE6FF] font-mono text-base font-black text-[#6C3CE9]">
                1
              </span>
              <h3 className="mt-4 font-display text-lg font-black text-[#1D1628]">
                Grab the code
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#544C63]">
                Scan the QR code on the projector or type the match code from the stage.
              </p>
            </div>

            <div className="tactile-card rounded-3xl bg-white p-6">
              <span className="inline-grid h-10 w-10 place-items-center rounded-xl border-2 border-[#1D1628] bg-[#FFF0D6] font-mono text-base font-black text-[#1D1628]">
                2
              </span>
              <h3 className="mt-4 font-display text-lg font-black text-[#1D1628]">
                Enter your Student ID
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#544C63]">
                Punch in your 7-character RGUKT Student ID and pick Team Solaris or Cobalt for Tug of War.
              </p>
            </div>

            <div className="tactile-card rounded-3xl bg-white p-6">
              <span className="inline-grid h-10 w-10 place-items-center rounded-xl border-2 border-[#1D1628] bg-[#DDF7EB] font-mono text-base font-black text-[#116944]">
                3
              </span>
              <h3 className="mt-4 font-display text-lg font-black text-[#1D1628]">
                Play &amp; climb the board
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#544C63]">
                Answer fast, pull the rope, and check your personal breakdown when you finish.
              </p>
            </div>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
