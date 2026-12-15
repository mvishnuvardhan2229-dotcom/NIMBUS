import { useEffect, useState } from 'react';
import { usePreferences } from '../../hooks/usePreferences';
import { NimbusBrandMark } from './Mascots';

const INTRO_SESSION_KEY = 'nimbus.intro.played.v1';

/**
 * Fast (~1.0s) session-based opening animation on Warm Paper Cream.
 * Non-blocking (pointer-events-none) and respects both reducedMotion preference and OS setting.
 */
export function OpeningIntro() {
  const { reducedMotion } = usePreferences();
  const [phase, setPhase] = useState<'visible' | 'fading' | 'done'>(() => {
    if (typeof window === 'undefined') return 'done';
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 'done';
    try {
      if (window.sessionStorage.getItem(INTRO_SESSION_KEY) === '1') {
        return 'done';
      }
    } catch {
      // Ignore storage access restrictions.
    }
    return 'visible';
  });

  useEffect(() => {
    if (reducedMotion) {
      setPhase('done');
      return;
    }
    if (phase === 'done') return;

    try {
      window.sessionStorage.setItem(INTRO_SESSION_KEY, '1');
    } catch {
      // Ignore storage errors.
    }

    const fadeTimer = window.setTimeout(() => setPhase('fading'), 820);
    const doneTimer = window.setTimeout(() => setPhase('done'), 1120);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [phase, reducedMotion]);

  if (phase === 'done') return null;

  return (
    <div
      aria-hidden="true"
      className={[
        'arena-shell-bg pointer-events-none fixed inset-0 z-50 flex flex-col items-center justify-center p-6',
        phase === 'fading' ? 'animate-intro-exit' : '',
      ].join(' ')}
    >
      <div className="relative flex flex-col items-center">
        {/* Confetti Pop Accents */}
        <svg
          viewBox="0 0 220 120"
          className="animate-confetti-burst pointer-events-none absolute -top-10 h-28 w-56"
          fill="none"
        >
          <circle cx="32" cy="40" r="6" fill="#E64946" stroke="#1D1628" strokeWidth="2.5" />
          <circle cx="188" cy="38" r="6" fill="#2575FC" stroke="#1D1628" strokeWidth="2.5" />
          <rect
            x="56"
            y="14"
            width="10"
            height="10"
            rx="3"
            transform="rotate(-18 56 14)"
            fill="#F5B700"
            stroke="#1D1628"
            strokeWidth="2.2"
          />
          <rect
            x="156"
            y="16"
            width="10"
            height="10"
            rx="3"
            transform="rotate(22 156 16)"
            fill="#1FA971"
            stroke="#1D1628"
            strokeWidth="2.2"
          />
        </svg>

        <div className="animate-spring-pop flex flex-col items-center">
          <NimbusBrandMark className="h-20 w-20" />
          <p className="mt-4 font-display text-3xl font-black tracking-tight text-[#1D1628]">
            NIMBUS
          </p>
        </div>

        {/* Mini Playful Rope-Tug Micro-Animation */}
        <div className="mt-4 w-44 overflow-hidden rounded-full border-2 border-[#1D1628] bg-white px-2 py-1.5 shadow-[3px_3px_0px_#1D1628]">
          <div className="animate-rope-wiggle flex items-center justify-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#E64946]" />
            <span className="h-1.5 flex-1 rounded-full bg-[#F5B700]" />
            <span className="h-3.5 w-2 rounded-sm bg-[#6C3CE9]" />
            <span className="h-1.5 flex-1 rounded-full bg-[#F5B700]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#2575FC]" />
          </div>
        </div>
      </div>
    </div>
  );
}
