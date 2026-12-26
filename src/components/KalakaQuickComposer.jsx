import React, { useState, useEffect, useRef } from 'react';
import { FavorModeTabs, FavorExpirySlider, FavorZonePicker, useAutoFavorExpiry } from './FavorComposerFields.jsx';

const PLACEHOLDERS_ASK = [
  'Pl. Kölcsönkérnék egy létrát ma délutánra',
  'Pl. Valaki be tudna ugrani a patikába?',
  'Pl. Keresek fúrót 1 órára'
];

const PLACEHOLDERS_OFFER = [
  'Pl. Megmaradt 10 tő paradicsompalánta',
  'Pl. Délután megyek a belvárosba, elhozok csomagot',
  'Pl. Hétvégére kölcsönadom az utánfutómat'
];

// A Kaláka fül kiírója. Amíg üres, csak a mező látszik; gépeléskor nyílik ki a lejárat és a közzététel.
export default function KalakaQuickComposer({ userZone = 'Pismány', onSubmitFavor, prefill = null }) {
  const [mode, setMode] = useState('ask');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [showNote, setShowNote] = useState(false);
  const [zone, setZone] = useState(userZone);
  const [validMins, setValidMins] = useState(1440);
  const [saving, setSaving] = useState(false);
  const [placeholderIdx, setPlaceholderIdx] = useState(0);
  const titleInputRef = useRef(null);
  const { hint, onManualChange, reset } = useAutoFavorExpiry({ mode, title, validMins, setValidMins });

  useEffect(() => setZone(userZone), [userZone]);

  useEffect(() => {
    const timer = setInterval(() => setPlaceholderIdx((i) => (i + 1) % 3), 5000);
    return () => clearInterval(timer);
  }, []);

  // Példa kiválasztásakor kitöltjük a mezőt (még átírható, mielőtt közzéteszi)
  useEffect(() => {
    if (!prefill?.title) return;
    setMode(prefill.mode === 'offer' ? 'offer' : 'ask');
    setTitle(prefill.title);
    requestAnimationFrame(() => titleInputRef.current?.focus({ preventScroll: true }));
  }, [prefill]);

  const placeholder = (mode === 'offer' ? PLACEHOLDERS_OFFER : PLACEHOLDERS_ASK)[placeholderIdx];
  const expanded = title.trim().length > 0;

  const handleSubmit = async (e) => {
    e.preventDefault();
    const clean = title.trim();
    if (!clean || saving) return;
    setSaving(true);
    try {
      const prefix = mode === 'offer' ? '[Felajánlás] ' : '[Kérés] ';
      const ok = await onSubmitFavor({
        title: `${prefix}${clean}`,
        description: note.trim(),
        validMins: Number(validMins) || 1440,
        minHearts: 0,
        zone
      });
      if (ok) {
        setTitle('');
        setNote('');
        setShowNote(false);
        reset();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form id="kalaka-composer" onSubmit={handleSubmit} className="bg-white rounded-2xl p-3.5 shadow-sm space-y-3">
      <FavorModeTabs mode={mode} onChange={setMode} />

      <input
        type="text"
        ref={titleInputRef}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={placeholder}
        aria-label={mode === 'offer' ? 'Mit ajánlasz fel?' : 'Miben kérsz segítséget?'}
        className="w-full bg-[#EFEBE3] rounded-2xl px-4 py-3 text-base text-[#18261F] placeholder:text-[#7A867E] focus:outline-none focus:ring-2 focus:ring-pilis/30"
      />

      {expanded && (
        <div className="bg-[#F5F2EB] rounded-2xl">
          <FavorExpirySlider validMins={validMins} onChange={onManualChange} hint={hint} />
        </div>
      )}

      {expanded && showNote && (
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Részletek (mikor, hol érdemes átvenni)"
          className="w-full bg-[#EFEBE3] rounded-2xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-pilis/30"
        />
      )}

      <div className="flex items-center justify-between gap-2">
        <FavorZonePicker zone={zone} onChange={setZone} />
        {expanded && !showNote && (
          <button type="button" onClick={() => setShowNote(true)} className="text-xs font-bold text-pilis px-1">
            + Részletek
          </button>
        )}
      </div>

      {expanded && (
        <button
          type="submit"
          disabled={saving}
          className="w-full bg-pilis hover:bg-pilis-light text-white font-bold min-h-[48px] rounded-full text-sm transition active:scale-[0.98]"
        >
          {saving ? 'Közzététel…' : 'Közzététel'}
        </button>
      )}
    </form>
  );
}
