import React, { useState } from 'react';
import { ENDORSEMENT_STRENGTH_TAGS } from '../lib/prosHelpers.js';

// Szakis csevegés: a teendő lent, a beírómező fölött jelenik meg, ahol a szem jár.
// A szakinak: elvállalás. A megrendelőnek: lezárás, utána rögtön ajánlásírás.
export default function ProActionCard({
  status,
  isHelper,
  isRequester,
  partnerName,
  busy,
  endorsed,
  endorseSaving,
  onAccept,
  onComplete,
  onSubmitEndorsement
}) {
  const [tags, setTags] = useState([]);
  const [note, setNote] = useState('');
  const [dismissed, setDismissed] = useState(false);

  const name = partnerName || 'a szaki';
  const cardClass = 'mx-4 mb-2 bg-emerald-50 border border-emerald-200 rounded-2xl p-3 space-y-2';
  const buttonClass =
    'w-full bg-pilis hover:bg-pilis-light disabled:opacity-60 text-white font-bold text-sm py-2.5 rounded-xl transition';

  if (status === 'chatting' && isHelper) {
    return (
      <div className={cardClass}>
        <div className="text-xs text-emerald-950">
          <span className="font-bold">Elvállalod a munkát?</span> Ha megjelölöd, a végén igazolt ajánlást kaphatsz.
        </div>
        <button type="button" disabled={busy} onClick={onAccept} className={buttonClass}>
          Elvállaltam
        </button>
      </div>
    );
  }

  if (status === 'agreed' && isRequester) {
    return (
      <div className={cardClass}>
        <div className="text-xs text-emerald-950">
          <span className="font-bold">Elkészült a munka?</span> Zárd le, és írhatsz igazolt ajánlást.
        </div>
        <button type="button" disabled={busy} onClick={onComplete} className={buttonClass}>
          Igen, lezárom
        </button>
      </div>
    );
  }

  if (status === 'completed' && isRequester) {
    if (endorsed === null || endorsed === 'deleted') return null;
    if (endorsed) {
      return (
        <div className="mx-4 mb-2 text-center text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-2xl py-2">
          Köszönjük! Az ajánlásod megjelent {name} adatlapján ✓
        </div>
      );
    }
    if (dismissed) return null;
    return (
      <div className={cardClass}>
        <div className="flex items-start justify-between gap-2">
          <div className="text-xs text-emerald-950">
            <span className="font-bold">Írj pár szót a szomszédoknak.</span> Az ajánlásod igazolt lesz.
          </div>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="shrink-0 text-[0.6875rem] font-bold text-[#5C6B62]"
          >
            Később
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {ENDORSEMENT_STRENGTH_TAGS.map((tag) => {
            const on = tags.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                onClick={() => setTags((prev) => (on ? prev.filter((t) => t !== tag) : [...prev, tag]))}
                className={`text-[0.6875rem] font-bold px-2.5 py-1 rounded-full border transition ${
                  on ? 'bg-pilis text-white border-pilis' : 'bg-white text-[#18261F] border-[#DFD9CE]'
                }`}
              >
                {tag}
              </button>
            );
          })}
        </div>
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          placeholder="Egy mondat a munkáról (nem kötelező)"
          className="w-full bg-white border border-[#DFD9CE] rounded-xl px-3 py-2 text-base box-border"
        />
        <button
          type="button"
          disabled={endorseSaving || (tags.length === 0 && !note.trim())}
          onClick={() => onSubmitEndorsement({ tags, comment: note.trim() })}
          className={buttonClass}
        >
          {endorseSaving ? 'Mentés...' : 'Ajánlás közzététele'}
        </button>
      </div>
    );
  }

  return null;
}
