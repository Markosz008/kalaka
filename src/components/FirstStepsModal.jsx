import React, { useState } from 'react';
import AddressAutocompleteInput from './AddressAutocompleteInput.jsx';
import ScrollLock from './ScrollLock.jsx';

// Az első belépés után: egyetlen kérdés, hogy az új tag ne egy üres listát lásson,
// hanem rögtön a saját útvonalát, a rá illő fuvarokat és a "Kiírod ezt az útvonalat?" gombokat.
export default function FirstStepsModal({ isOpen, displayName, onSubmit, onClose }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [fromCoords, setFromCoords] = useState(null);
  const [toCoords, setToCoords] = useState(null);

  if (!isOpen) return null;

  const firstName = String(displayName || '').trim().split(/\s+/)[0];
  const canSubmit = from.trim().length >= 2 && to.trim().length >= 2;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Első lépések a Kalákán"
      className="fixed inset-0 bg-black/55 z-[74] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <ScrollLock />
      <div className="bg-limestone w-full max-w-md rounded-t-3xl sm:rounded-3xl p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] border border-[#DFD9CE] shadow-2xl space-y-4">
        <div className="space-y-1.5">
          <h3 className="font-display font-extrabold text-lg text-[#18261F] leading-snug">
            {firstName ? `Szia ${firstName}! ` : 'Szia! '}Merre jársz rendszeresen?
          </h3>
          <p className="text-sm text-[#4A5850] leading-relaxed">
            Írd be egy gyakori utadat, és megmutatjuk, ki jár arra. Ha autóval mész, egy
            koppintással felajánlhatod a szabad helyeidet, ha nem, kérhetsz fuvart.
          </p>
        </div>

        <div className="bg-white border border-[#DFD9CE] rounded-2xl divide-y divide-[#ECE7DC]">
          <AddressAutocompleteInput
            value={from}
            onChange={(v) => {
              setFrom(v);
              setFromCoords(null);
            }}
            onSelectPlace={(p) => setFromCoords(p ? { lat: p.lat, lng: p.lng } : null)}
            placeholder="Honnan? (pl. Pismány, HÉV-végállomás)"
            dotColor="border-pilis"
          />
          <AddressAutocompleteInput
            value={to}
            onChange={(v) => {
              setTo(v);
              setToCoords(null);
            }}
            onSelectPlace={(p) => setToCoords(p ? { lat: p.lat, lng: p.lng } : null)}
            placeholder="Hová? (pl. Budapest, munkahely, iskola)"
            isSolidDot
          />
        </div>

        <p className="text-xs text-[#5C6B62] leading-relaxed">
          Ha találtok egymásra, a chatben beszélitek meg a részleteket. Később a jobb felső
          sarokban bármikor új útvonalat is megadhatsz.
        </p>

        <div className="space-y-2">
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() =>
              onSubmit({ from: from.trim(), to: to.trim(), fromCoords, toCoords })
            }
            className="w-full bg-pilis hover:bg-pilis-light disabled:opacity-50 text-white font-bold py-3 rounded-xl text-sm shadow-sm transition"
          >
            Mutasd, ki jár arra
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full text-xs font-bold text-[#5C6B62] hover:text-[#18261F] py-1.5 transition"
          >
            Most csak körülnézek
          </button>
        </div>
      </div>
    </div>
  );
}
