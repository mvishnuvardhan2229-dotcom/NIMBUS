import {
  Download,
  Menu,
  Sparkles,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { usePreferences } from '../../hooks/usePreferences';
import { Button } from '../ui/Button';
import { NimbusBrandMark } from '../ui/Mascots';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface AppShellProps {
  readonly children: ReactNode;
}

const NAV_ITEMS = [
  { to: '/', label: 'Overview', end: true },
  { to: '/play', label: 'Play Arena', end: false },
  { to: '/admin', label: 'Host Console', end: false },
  { to: '/projector', label: 'Projector', end: false },
] as const;

export function AppShell({ children }: AppShellProps) {
  const { soundEnabled, toggleSound, reducedMotion, toggleReducedMotion } = usePreferences();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [isStandalone, setIsStandalone] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia?.('(display-mode: standalone)').matches ?? false
      : false,
  );

  useEffect(() => {
    const onInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
    };
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    window.addEventListener('beforeinstallprompt', onInstall);
    window.addEventListener('appinstalled', onInstalled);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      window.removeEventListener('beforeinstallprompt', onInstall);
      window.removeEventListener('appinstalled', onInstalled);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const installPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstallPrompt(null);
      setIsStandalone(true);
    }
  };

  return (
    <div className="arena-shell-bg flex min-h-screen w-full flex-col overflow-x-hidden text-[#1D1628]">
      {/* Warm Tactile Top Bar */}
      <header className="sticky top-0 z-40 border-b-2 border-[#1D1628] bg-[#FAF8F2]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link
            to="/"
            className="flex min-w-0 shrink-0 items-center gap-2.5 whitespace-nowrap transition-transform hover:-translate-y-0.5"
          >
            <NimbusBrandMark className="h-9 w-9 shrink-0" />
            <div className="flex items-baseline gap-2">
              <span className="font-display text-xl font-black tracking-tight text-[#1D1628]">
                NIMBUS
              </span>
              <span className="hidden rounded-full border border-[#1D1628] bg-[#FFF0D6] px-2 py-0.5 text-[10px] font-bold text-[#1D1628] sm:inline-block">
                AWS SBG · RGUKT Ongole
              </span>
            </div>
          </Link>

          <nav aria-label="Primary navigation" className="hidden items-center gap-1.5 lg:flex">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  [
                    'shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-bold transition-all',
                    isActive
                      ? 'border-2 border-[#1D1628] bg-[#F5B700] text-[#1D1628] shadow-[2px_2px_0px_#1D1628]'
                      : 'border-2 border-transparent text-[#544C63] hover:bg-[#F3EFE4] hover:text-[#1D1628]',
                  ].join(' ')
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={toggleSound}
              aria-pressed={soundEnabled}
              aria-label={soundEnabled ? 'Mute sound effects' : 'Enable sound effects'}
              title={soundEnabled ? 'Sound On' : 'Sound Muted'}
              className="hidden h-10 w-10 place-items-center rounded-xl border-2 border-[#1D1628] bg-white text-[#1D1628] shadow-[2px_2px_0px_#1D1628] transition-colors hover:bg-[#F3EFE4] sm:grid"
            >
              {soundEnabled ? (
                <Volume2 className="h-4 w-4 text-[#6C3CE9]" />
              ) : (
                <VolumeX className="h-4 w-4 text-[#544C63]" />
              )}
            </button>

            <button
              type="button"
              onClick={toggleReducedMotion}
              aria-pressed={reducedMotion}
              aria-label={reducedMotion ? 'Enable standard motion' : 'Enable reduced motion'}
              title={reducedMotion ? 'Reduced Motion' : 'Playful Motion'}
              className="hidden h-10 w-10 place-items-center rounded-xl border-2 border-[#1D1628] bg-white text-[#1D1628] shadow-[2px_2px_0px_#1D1628] transition-colors hover:bg-[#F3EFE4] sm:grid"
            >
              <Sparkles
                className={`h-4 w-4 ${reducedMotion ? 'text-[#544C63]/50' : 'text-[#F5B700]'}`}
              />
            </button>

            {installPrompt && !isStandalone && (
              <button
                type="button"
                onClick={() => void installPwa()}
                className="hidden min-h-10 items-center gap-1.5 rounded-xl border-2 border-[#1D1628] bg-[#EDE6FF] px-3 text-xs font-bold text-[#1D1628] shadow-[2px_2px_0px_#1D1628] transition-colors hover:bg-[#E1D4FF] md:inline-flex"
              >
                <Download className="h-3.5 w-3.5" />
                Install
              </button>
            )}

            <Link to="/play" className="hidden sm:inline-flex">
              <Button size="sm">Join Game</Button>
            </Link>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-label="Toggle navigation menu"
              className="grid h-11 w-11 place-items-center rounded-xl border-2 border-[#1D1628] bg-white text-[#1D1628] shadow-[2px_2px_0px_#1D1628] lg:hidden"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Live Offline Connectivity Notice */}
        {!isOnline && (
          <div
            role="status"
            className="border-t-2 border-[#1D1628] bg-[#FFF0D6] px-4 py-2 text-center text-xs font-bold text-[#1D1628]"
          >
            <span className="inline-flex items-center gap-2">
              <WifiOff className="h-4 w-4 shrink-0 text-[#E64946]" />
              Offline right now — don&apos;t close this tab! Your game syncs back as soon as Wi-Fi returns.
            </span>
          </div>
        )}

        {mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="flex flex-col gap-1.5 border-t-2 border-[#1D1628] bg-[#FAF8F2] px-4 py-3.5 lg:hidden"
          >
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  [
                    'min-h-11 flex items-center rounded-xl px-3.5 py-2.5 text-sm font-bold',
                    isActive
                      ? 'border-2 border-[#1D1628] bg-[#F5B700] text-[#1D1628] shadow-[2px_2px_0px_#1D1628]'
                      : 'text-[#544C63] hover:bg-[#F3EFE4] hover:text-[#1D1628]',
                  ].join(' ')
                }
              >
                {item.label}
              </NavLink>
            ))}
            <div className="mt-2 flex flex-wrap gap-2 border-t-2 border-dashed border-[#DFD8C8] pt-3">
              <button
                type="button"
                onClick={toggleSound}
                aria-pressed={soundEnabled}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border-2 border-[#1D1628] bg-white px-3 text-xs font-bold text-[#1D1628]"
              >
                {soundEnabled ? <Volume2 className="h-4 w-4 text-[#6C3CE9]" /> : <VolumeX className="h-4 w-4 text-[#544C63]" />}
                {soundEnabled ? 'Sound On' : 'Sound Off'}
              </button>
              <button
                type="button"
                onClick={toggleReducedMotion}
                aria-pressed={reducedMotion}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border-2 border-[#1D1628] bg-white px-3 text-xs font-bold text-[#1D1628]"
              >
                <Sparkles className="h-4 w-4 text-[#F5B700]" />
                {reducedMotion ? 'Reduced Motion' : 'Full Motion'}
              </button>
              {installPrompt && !isStandalone ? (
                <button
                  type="button"
                  onClick={() => void installPwa()}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border-2 border-[#1D1628] bg-[#EDE6FF] px-3 text-xs font-bold text-[#1D1628]"
                >
                  <Download className="h-4 w-4" />
                  Install App
                </button>
              ) : null}
            </div>
          </nav>
        )}
      </header>

      <main className="mx-auto w-full max-w-6xl min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-10">
        {children}
      </main>

      {/* Deep Cerulean-Teal Footer — Intentionally Distinct From Main Paper Interface */}
      <footer className="border-t-2 border-[#082F36] bg-[#0B3B3C] px-4 pt-10 pb-8 text-[#F8FAFC] print:hidden sm:px-6">
        <div className="mx-auto max-w-6xl">
          <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {/* Column 1: Brand & Campus Credit */}
            <div className="space-y-3">
              <div className="flex items-center gap-2.5">
                <NimbusBrandMark className="h-8 w-8 shrink-0" />
                <div>
                  <span className="block font-display text-lg font-black tracking-tight text-white">
                    NIMBUS
                  </span>
                  <span className="block text-[11px] font-bold text-[#FBBF24]">
                    AWS Student Builder Group · RGUKT Ongole
                  </span>
                </div>
              </div>
              <p className="text-xs leading-relaxed text-[#CDE4E5]">
                Built for campus competitions at RGUKT Ongole. Join with your Student ID from
                mobile or laptop and compete in real time.
              </p>
            </div>

            {/* Column 2: Play */}
            <div className="space-y-2.5">
              <p className="font-display text-xs font-black tracking-wider text-[#FBBF24] uppercase">
                Jump In &amp; Play
              </p>
              <ul className="space-y-2 text-xs font-semibold text-[#CDE4E5]">
                <li>
                  <Link to="/play?entry=arena" className="transition-colors hover:text-white">
                    Join Live Quiz
                  </Link>
                </li>
                <li>
                  <Link to="/play?entry=team" className="transition-colors hover:text-white">
                    Join Tug of War Team
                  </Link>
                </li>
                <li>
                  <Link to="/projector" className="transition-colors hover:text-white">
                    Auditorium Projector Screen
                  </Link>
                </li>
              </ul>
            </div>

            {/* Column 3: Host Tools */}
            <div className="space-y-2.5">
              <p className="font-display text-xs font-black tracking-wider text-[#FBBF24] uppercase">
                For Hosts
              </p>
              <ul className="space-y-2 text-xs font-semibold text-[#CDE4E5]">
                <li>
                  <Link to="/admin" className="transition-colors hover:text-white">
                    Admin Console
                  </Link>
                </li>
                <li>
                  <Link to="/questions" className="transition-colors hover:text-white">
                    Question Bank Studio
                  </Link>
                </li>
                <li>
                  <Link to="/admin/login" className="transition-colors hover:text-white">
                    Host Sign In
                  </Link>
                </li>
              </ul>
            </div>

            {/* Column 4: Preferences & Install */}
            <div className="space-y-3">
              <p className="font-display text-xs font-black tracking-wider text-[#FBBF24] uppercase">
                Your Device
              </p>
              <div className="flex flex-wrap gap-2">
                {installPrompt && !isStandalone && (
                  <button
                    type="button"
                    onClick={() => void installPwa()}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#FBBF24]/50 bg-[#F59E0B] px-3 text-xs font-bold text-[#082F36] shadow-xs hover:bg-[#FBBF24]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Install App
                  </button>
                )}
                <button
                  type="button"
                  onClick={toggleSound}
                  aria-pressed={soundEnabled}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#CDE4E5]/25 bg-[#125254] px-3 text-xs font-bold text-[#F8FAFC] hover:bg-[#176466]"
                >
                  {soundEnabled ? (
                    <Volume2 className="h-3.5 w-3.5 text-[#FBBF24]" />
                  ) : (
                    <VolumeX className="h-3.5 w-3.5 text-[#CDE4E5]" />
                  )}
                  <span>{soundEnabled ? 'Sound On' : 'Muted'}</span>
                </button>
                <button
                  type="button"
                  onClick={toggleReducedMotion}
                  aria-pressed={reducedMotion}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#CDE4E5]/25 bg-[#125254] px-3 text-xs font-bold text-[#F8FAFC] hover:bg-[#176466]"
                >
                  <Sparkles
                    className={`h-3.5 w-3.5 ${reducedMotion ? 'text-[#CDE4E5]' : 'text-[#FBBF24]'}`}
                  />
                  <span>{reducedMotion ? 'Reduced Motion' : 'Full Motion'}</span>
                </button>
              </div>
              <p className="text-[11px] font-medium text-[#CDE4E5]">
                {isStandalone
                  ? 'Installed on your home screen.'
                  : 'Works great in your browser — or install as an app.'}
              </p>
            </div>
          </div>

          <div className="mt-8 flex flex-col items-start justify-between gap-2 border-t border-dashed border-[#CDE4E5]/20 pt-5 text-xs font-semibold text-[#CDE4E5] sm:flex-row sm:items-center">
            <p>© {new Date().getFullYear()} NIMBUS · AWS Student Builder Group, RGUKT Ongole.</p>
            <p className="text-[#FBBF24]">Think Fast. Compete Fair.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
