import React from 'react';
import { SZENTENDRE_ZONES } from '../constants/szentendreData.js';
import {
  EXPIRY_STEPS_HOURS,
  DEFAULT_ASK_STEP,
  DEFAULT_OFFER_STEP,
  detectExpiryFromText,
  expiryForStep,
  stepForMinutes,
  minutesUntil,
  formatExpiryLabel,
  formatRelative
} from '../lib/favorExpiry.js';

// Kaláka-kiírás közös mezői (a Kaláka fülön és az Új kiírás ablakban is).
// A lejáratot a csúszka adja percben (validMins); a szülő a szövegből is beállíthatja.

export function FavorModeTabs({ mode, onChange }) {
  return (
    <div role="tablist" aria-label="Kérés vagy felajánlás" className="grid grid-cols-2 gap-1 bg-[#EFEBE3] p-1 rounded-full text-sm font-bold">
      {[
        ['ask', 'Segítséget kérek'],
        ['offer', 'Felajánlok']
      ].map(([k, lbl]) => (
        <button
          key={k}
          type="button"
          role="tab"
          aria-selected={mode === k}
          onClick={() => onChange(k)}
          className={`min-h-[40px] rounded-full transition ${mode === k ? 'bg-pilis text-white' : 'text-[#5C6B62]'}`}
        >
          {lbl}
        </button>
      ))}
    </div>
  );
}

export function FavorExpirySlider({ validMins, onChange, hint }) {
  const now = new Date();
  const step = stepForMinutes(validMins, now);
  const expiry = new Date(now.getTime() + validMins * 60000);
  const pct = (step / (EXPIRY_STEPS_HOURS.length - 1)) * 100;
  return (
    <div className="bg-white rounded-2xl px-4 pt-3 pb-2.5">
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <div>
          <div className="text-xs text-[#5C6B62]">Lejár</div>
          <div className="text-base font-bold text-pilis" aria-live="polite" aria-atomic="true">
            {formatExpiryLabel(expiry, now)}
          </div>
        </div>
        <div className="text-xs text-[#5C6B62]">{formatRelative(expiry, now)}</div>
      </div>
      <input
        type="range"
        min="0"
        max={EXPIRY_STEPS_HOURS.length - 1}
        step="1"
        value={step}
        aria-label="Meddig éljen a kiírás"
        onChange={(e) => onChange(minutesUntil(expiryForStep(Number(e.target.value), new Date())), true)}
        className="kalaka-range w-full"
        style={{ '--p': `${pct}%` }}
      />
      {/* A feliratok pontosan a saját lépésük alatt állnak (a gomb 28 px-es, ezért 14 px a pálya széle) */}
      <div className="relative h-5 mt-1 mx-[14px] text-[0.75rem] text-[#9AA59E]">
        {[
          [0, '1 óra'],
          [5, '1 nap'],
          [7, '3 nap'],
          [9, '1 hét']
        ].map(([i, lbl]) => (
          <span
            key={lbl}
            className="absolute top-0 whitespace-nowrap -translate-x-1/2"
            style={{ left: `${(i / (EXPIRY_STEPS_HOURS.length - 1)) * 100}%` }}
          >
            {lbl}
          </span>
        ))}
      </div>
      {hint && <p className="text-xs text-[#5C6B62] mt-1.5">{hint}</p>}
    </div>
  );
}

export function FavorZonePicker({ zone, onChange }) {
  return (
    <label className="inline-flex items-center gap-1 text-xs font-semibold text-[#5C6B62] bg-[#EFEBE3] rounded-full pl-3 pr-1 min-h-[32px] cursor-pointer">
      <span aria-hidden="true">📍</span>
      <select
        value={zone}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Városrész"
        className="bg-transparent font-semibold text-[#18261F] pr-1 focus:outline-none"
      >
        {SZENTENDRE_ZONES.map((z) => (
          <option key={z.id} value={z.name}>
            {z.name}
          </option>
        ))}
      </select>
    </label>
  );
}

// Amíg a felhasználó nem nyúlt a csúszkához, a lejárat a szövegből (vagy alapértékből) jön.
export function useAutoFavorExpiry({ mode, title, validMins, setValidMins, enabled = true }) {
  const touchedRef = React.useRef(false);
  const [hint, setHint] = React.useState('');
  React.useEffect(() => {
    if (!enabled || touchedRef.current) return;
    const now = new Date();
    const detected = detectExpiryFromText(title, now);
    const next = detected
      ? minutesUntil(detected, now)
      : minutesUntil(expiryForStep(mode === 'offer' ? DEFAULT_OFFER_STEP : DEFAULT_ASK_STEP, now), now);
    setHint(detected ? 'A szövegből állítottuk be, áthúzhatod.' : '');
    if (Math.abs(next - validMins) > 1) setValidMins(next);
    // validMins szándékosan nincs a függőségek között: csak szöveg- vagy módváltásra igazodunk
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, title, enabled]);
  const onManualChange = (mins) => {
    touchedRef.current = true;
    setHint('');
    setValidMins(mins);
  };
  const reset = () => {
    touchedRef.current = false;
    setHint('');
  };
  return { hint, onManualChange, reset };
}
