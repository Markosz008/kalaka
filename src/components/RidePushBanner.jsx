import React, { useState } from 'react';
import { getDeviceInstallInfo } from '../lib/webPush.js';

// Kis sáv a fuvarlista tetején azoknak, akiknél nincs bekapcsolva az értesítés.
// Bezárás után egy hétig nem jön vissza.
const HIDE_MS = 7 * 24 * 60 * 60 * 1000;
const storageKey = (uid) => `kalaka_ride_push_banner_${uid}`;

function wasDismissedRecently(uid) {
  try {
    const ts = Number(localStorage.getItem(storageKey(uid)) || 0);
    return ts > 0 && Date.now() - ts < HIDE_MS;
  } catch {
    return false;
  }
}

export default function RidePushBanner({ userId, pushEnabled, onEnable }) {
  const [dismissed, setDismissed] = useState(() => (userId ? wasDismissedRecently(userId) : true));

  if (!userId || pushEnabled || dismissed) return null;
  const info = getDeviceInstallInfo();
  // iPhone-on a böngészőben még nincs értesítés, de a főképernyőre tétel után lesz, ezért ott mutatjuk.
  if (info.permission === 'denied' || (info.permission === 'unsupported' && !info.isIOS)) return null;

  const needsInstall = info.isIOS && !info.isStandalone;

  const dismiss = () => {
    try {
      localStorage.setItem(storageKey(userId), String(Date.now()));
    } catch {
      // ha nincs tárhely, csak erre a megnyitásra tűnik el
    }
    setDismissed(true);
  };

  return (
    <div className="bg-pilis-soft/70 border border-pilis/20 rounded-2xl p-3 flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-extrabold text-[#18261F]">Nem kapsz értesítést új fuvarról</div>
        <p className="text-[0.6875rem] text-[#5C6B62] leading-snug">
          {needsInstall
            ? 'Tedd ki a Kalákát a főképernyőre, és szólunk, ha valaki arra megy, amerre te.'
            : 'Kapcsold be, és szólunk, ha valaki arra megy, amerre te.'}
        </p>
      </div>
      <button
        type="button"
        onClick={onEnable}
        className="shrink-0 bg-pilis hover:bg-pilis-light text-white text-xs font-bold px-3 py-2 rounded-xl transition"
      >
        Bekapcsolom
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Sáv bezárása"
        className="shrink-0 text-[#5C6B62] text-sm font-bold px-1"
      >
        ✕
      </button>
    </div>
  );
}
