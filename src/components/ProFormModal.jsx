import React from 'react';
import { SZENTENDRE_ZONES, SERVICE_GROUPS } from '../constants/szentendreData.js';
import ScrollLock from './ScrollLock.jsx';

export default function ProFormModal({
  isOpen,
  editingProId,
  formError,
  bizGroup,
  setBizGroup,
  professionInput,
  setProfessionInput,
  showProfessionDropdown,
  setShowProfessionDropdown,
  exactProfessionExists,
  matchingProfessionsInForm,
  bizName,
  setBizName,
  bizExperienceYears,
  setBizExperienceYears,
  bizSpec,
  setBizSpec,
  bizAddress,
  setBizAddress,
  bizCoords,
  setBizCoords,
  locatingAddress,
  onCapturePinFromGps,
  bizBio,
  setBizBio,
  bizPhone,
  setBizPhone,
  bizBaseZone,
  setBizBaseZone,
  bizIsSelfProvider,
  setBizIsSelfProvider,
  formSaving,
  onClose,
  onSubmit
}) {
  const hasExtra = Boolean(
    (bizExperienceYears && String(bizExperienceYears).trim()) ||
      (bizSpec && bizSpec.trim()) ||
      (bizAddress && bizAddress.trim()) ||
      (bizBio && bizBio.trim())
  );
  const [showExtra, setShowExtra] = React.useState(false);
  if (!isOpen) return null;
  const extraOpen = showExtra || hasExtra;
  // Az új (még nem létező) szakmánál kell megadni, melyik területhez tartozik; meglévőnél a választás beállítja
  const needsGroup = !exactProfessionExists && professionInput.trim().length >= 2;

  const field =
    'w-full bg-white rounded-2xl px-4 py-3 text-base box-border focus:outline-none focus:ring-2 focus:ring-pilis/30';
  const label = 'text-xs font-bold block mb-1 text-[#18261F]';

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <ScrollLock />
      <form
        onSubmit={onSubmit}
        className="bg-limestone w-full max-w-md rounded-t-3xl sm:rounded-3xl p-4 sm:p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-3 shadow-2xl kalaka-sheet overflow-y-auto box-border"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display font-extrabold text-lg text-[#18261F]">
            {editingProId ? 'Adatlap szerkesztése' : 'Új szaki'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-sm font-bold text-[#5C6B62] px-2 py-1 shrink-0"
          >
            Bezárás ✕
          </button>
        </div>

        {formError && (
          <div className="bg-red-100 text-red-900 rounded-xl p-2.5 text-xs font-semibold">{formError}</div>
        )}

        <div className="relative">
          <label className={label}>Szakma</label>
          <input
            type="text"
            required
            value={professionInput}
            onFocus={() => setShowProfessionDropdown(true)}
            onChange={(e) => {
              setProfessionInput(e.target.value);
              setShowProfessionDropdown(true);
            }}
            placeholder="Pl. fodrász, villanyszerelő"
            className={`${field} font-semibold`}
            autoComplete="off"
          />

          {showProfessionDropdown && (
            <div className="mt-1 bg-white rounded-2xl shadow-lg max-h-40 overflow-y-auto divide-y divide-[#ECE7DC]">
              {!exactProfessionExists && professionInput.trim().length >= 2 && (
                <button
                  type="button"
                  onClick={() => {
                    const formatted =
                      professionInput.trim().charAt(0).toUpperCase() + professionInput.trim().slice(1);
                    setProfessionInput(formatted);
                    setShowProfessionDropdown(false);
                  }}
                  className="w-full text-left px-4 py-2.5 text-xs font-bold text-pilis bg-pilis-soft/40 hover:bg-pilis-soft"
                >
                  + Új szakma: „{professionInput.trim()}”
                </button>
              )}

              {matchingProfessionsInForm.slice(0, 8).map((item) => (
                <button
                  key={item.name}
                  type="button"
                  onClick={() => {
                    setProfessionInput(item.name);
                    setBizGroup(item.group);
                    setShowProfessionDropdown(false);
                  }}
                  className="w-full text-left px-4 py-2.5 text-sm font-medium hover:bg-limestone"
                >
                  {item.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {needsGroup && (
          <div>
            <label className={label}>Melyik területhez tartozik?</label>
            <select value={bizGroup} onChange={(e) => setBizGroup(e.target.value)} className={`${field} font-semibold`}>
              {SERVICE_GROUPS.filter((g) => g.id !== 'all').map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className={label}>Név vagy vállalkozás</label>
          <input
            type="text"
            required
            value={bizName}
            onChange={(e) => setBizName(e.target.value)}
            placeholder="Pl. Kovács Anna Fodrászat"
            className={field}
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={label}>Telefonszám</label>
            <input
              type="tel"
              required
              value={bizPhone}
              onChange={(e) => setBizPhone(e.target.value)}
              placeholder="+36 30 123 4567"
              className={field}
            />
          </div>
          <div>
            <label className={label}>Városrész</label>
            <select value={bizBaseZone} onChange={(e) => setBizBaseZone(e.target.value)} className={`${field} font-semibold`}>
              {SZENTENDRE_ZONES.map((z) => (
                <option key={z.id} value={z.name}>
                  {z.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {!editingProId && (
          <label className="flex items-center gap-2.5 px-1 cursor-pointer">
            <input
              type="checkbox"
              checked={bizIsSelfProvider}
              onChange={(e) => setBizIsSelfProvider(e.target.checked)}
              className="w-5 h-5 rounded text-pilis focus:ring-pilis"
            />
            <span className="text-sm font-semibold text-[#18261F]">Én vagyok a szaki, üzenetet is fogadok</span>
          </label>
        )}

        {extraOpen ? (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className={label}>Miben a legjobb?</label>
                <input
                  type="text"
                  value={bizSpec}
                  onChange={(e) => setBizSpec(e.target.value)}
                  placeholder="Pl. női hajvágás, festés"
                  className={field}
                />
              </div>
              <div>
                <label className={label}>Tapasztalat</label>
                <input
                  type="number"
                  min="0"
                  max="70"
                  value={bizExperienceYears}
                  onChange={(e) => setBizExperienceYears(e.target.value)}
                  placeholder="év"
                  className={field}
                />
              </div>
            </div>

            <div>
              <label className={label}>Cím, ha van üzlet vagy műhely</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={bizAddress}
                  onChange={(e) => {
                    setBizAddress(e.target.value);
                    setBizCoords(null);
                  }}
                  placeholder="Pl. Szentendre, Dumtsa Jenő u. 14."
                  className={`${field} flex-1 min-w-0`}
                />
                <button
                  type="button"
                  disabled={locatingAddress}
                  onClick={onCapturePinFromGps}
                  className="shrink-0 bg-pilis-soft text-pilis font-bold text-xs px-3.5 rounded-2xl"
                >
                  {locatingAddress ? '...' : bizCoords ? 'GPS ✓' : 'GPS'}
                </button>
              </div>
            </div>

            <div>
              <label className={label}>Bemutatkozás</label>
              <textarea
                rows={3}
                value={bizBio}
                onChange={(e) => setBizBio(e.target.value)}
                placeholder="Pár mondat a munkáról, és hogyan érdemes időpontot kérni"
                className={field}
              />
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setShowExtra(true)} className="text-xs font-bold text-pilis px-1">
            + További adatok (nem kötelező)
          </button>
        )}

        <button
          type="submit"
          disabled={formSaving}
          className="w-full bg-pilis hover:bg-pilis-light text-white font-bold min-h-[48px] rounded-full text-sm transition"
        >
          {formSaving ? 'Mentés...' : editingProId ? 'Módosítások mentése' : 'Közzététel'}
        </button>
      </form>
    </div>
  );
}
