import React from 'react';
import AddressAutocompleteInput from './AddressAutocompleteInput.jsx';
import { VALIDITY_OPTIONS } from '../constants/szentendreData.js';
import {
  getDayChipLabel,
  resolveEffectiveDayOffset,
  formatScheduleShort,
  parseScheduleDays
} from '../lib/appStorage.js';
import RideComposerFields, { RideModeTabs } from './RideComposerFields.jsx';
import ScrollLock from './ScrollLock.jsx';

export default function NewPostModal({
  isOpen,
  editingItemId,
  newKind,
  setNewKind,
  newFavorMode,
  setNewFavorMode,
  newFrom,
  setNewFrom,
  setNewFromCoords,
  newTo,
  setNewTo,
  setNewToCoords,
  newTime,
  setNewTime,
  newDayOffset = 0,
  setNewDayOffset,
  newSeats,
  setNewSeats,
  newScheduleText,
  setNewScheduleText,
  newNote,
  setNewNote,
  newValidMins,
  setNewValidMins,
  newMinHearts,
  setNewMinHearts,
  showModalAdvanced,
  setShowModalAdvanced,
  onClose,
  onSubmit
}) {
  // A megjegyzés mező alapból rejtve, hogy rövidebb legyen az űrlap
  const [showNote, setShowNote] = React.useState(false);
  if (!isOpen) return null;
  const noteOpen = showNote || Boolean(newNote);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={editingItemId ? 'Kiírás szerkesztése' : 'Új kiírás'}
      className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <ScrollLock />
      <form
        onSubmit={onSubmit}
        className="bg-limestone w-full max-w-md rounded-t-3xl sm:rounded-3xl p-4 sm:p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-3 kalaka-sheet overflow-y-auto box-border"
      >
        <div className="flex justify-between items-center">
          <h3 className="font-display font-extrabold text-lg">
            {editingItemId ? 'Kiírás szerkesztése' : 'Új kiírás'}
          </h3>
          <button
            type="button"
            aria-label="Űrlap bezárása"
            onClick={onClose}
            className="text-sm font-bold text-[#5C6B62] px-2 py-1"
          >
            Bezárás ✕
          </button>
        </div>

        <RideModeTabs
          mode={newKind}
          withFavor
          onChange={(k) => {
            setNewKind(k);
            if (k === 'favor') {
              setNewFrom('');
              setShowModalAdvanced(false);
            } else if (k === 'ask') {
              setNewSeats('1');
            } else if (Number(newSeats) === 1) {
              setNewSeats('3');
            }
          }}
        />

        {newKind === 'favor' ? (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-1 bg-[#EFEBE3] p-1 rounded-full text-sm font-bold">
              <button
                type="button"
                onClick={() => setNewFavorMode('ask')}
                className={`min-h-[40px] rounded-full transition ${
                  newFavorMode === 'ask'
                    ? 'bg-terracotta text-white shadow-sm'
                    : 'text-[#5C6B62]'
                }`}
              >
                Segítséget kérek
              </button>
              <button
                type="button"
                onClick={() => setNewFavorMode('offer')}
                className={`min-h-[40px] rounded-full transition ${
                  newFavorMode === 'offer'
                    ? 'bg-pilis text-white shadow-sm'
                    : 'text-[#5C6B62]'
                }`}
              >
                Felajánlok
              </button>
            </div>

            <input
              type="text"
              required
              value={newFrom}
              onChange={(e) => setNewFrom(e.target.value)}
              placeholder={
                newFavorMode === 'offer'
                  ? 'Mit ajánlasz fel a szomszédoknak?'
                  : 'Miben kérsz segítséget?'
              }
              className="w-full bg-white rounded-2xl px-4 py-3 text-base box-border focus:outline-none focus:ring-2 focus:ring-pilis/30"
            />
          </div>
        ) : (
          <div className="bg-white rounded-2xl px-2 py-1.5 space-y-1.5">
            <AddressAutocompleteInput
              value={newFrom}
              onChange={(val) => {
                setNewFromCoords(null);
                setNewFrom(val);
              }}
              onSelectPlace={(pl) =>
                setNewFromCoords(pl ? { lat: pl.lat, lng: pl.lng } : null)
              }
              placeholder="Honnan indulsz?"
              dotColor="border-pilis"
            />
            <div className="border-t border-[#ECE7DC] pt-1.5">
              <AddressAutocompleteInput
                value={newTo}
                onChange={(val) => {
                  setNewToCoords(null);
                  setNewTo(val);
                }}
                onSelectPlace={(pl) =>
                  setNewToCoords(pl ? { lat: pl.lat, lng: pl.lng } : null)
                }
                placeholder="Hová mész?"
                isSolidDot
              />
            </div>
          </div>
        )}

        {newKind !== 'favor' ? (
          <RideComposerFields
            mode={newKind}
            onModeChange={setNewKind}
            time={newTime}
            onTimeChange={setNewTime}
            dayOffset={newDayOffset}
            onDayOffsetChange={setNewDayOffset}
            seats={newSeats}
            onSeatsChange={(n) => setNewSeats(String(n))}
            schedule={newScheduleText}
            onScheduleChange={setNewScheduleText}
          />
        ) : (
          <>
            <button
              type="button"
              onClick={() => setShowModalAdvanced((v) => !v)}
              className="text-xs font-bold text-[#5C6B62] hover:text-pilis text-left"
            >
              {showModalAdvanced
                ? 'Időtartam és feltétel elrejtése ▴'
                : 'Időtartam vagy bizalmi feltétel beállítása ▾'}
            </button>

            {showModalAdvanced && (
              <>
                <div className="bg-white rounded-2xl p-3.5 space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#18261F]">Ki jelentkezhet?</span>
                    <span className="font-bold text-pilis">
                      {Number(newMinHearts) === 0
                        ? 'Bárki'
                        : `Min. ${newMinHearts} visszaigazolt segítség`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="10"
                    value={newMinHearts}
                    onChange={(e) => setNewMinHearts(e.target.value)}
                    className="w-full accent-pilis"
                  />
                </div>

                <div className="bg-white rounded-2xl px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#18261F]">
                    Érvényesség
                  </span>
                  <select
                    value={newValidMins}
                    onChange={(e) => setNewValidMins(Number(e.target.value))}
                    className="text-xs font-bold text-pilis bg-[#EFEBE3] px-3 py-2 rounded-full"
                  >
                    {VALIDITY_OPTIONS.map((opt) => (
                      <option key={opt.minutes} value={opt.minutes}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}
          </>
        )}

        {noteOpen ? (
          <input
            type="text"
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            placeholder="Megjegyzés (nem kötelező)"
            className="w-full bg-white rounded-2xl px-4 py-3 text-base box-border focus:outline-none focus:ring-2 focus:ring-pilis/30"
          />
        ) : (
          <button
            type="button"
            onClick={() => setShowNote(true)}
            className="text-xs font-bold text-pilis px-1"
          >
            + Megjegyzés hozzáadása
          </button>
        )}

        <button
          type="submit"
          className="w-full bg-pilis text-white font-bold min-h-[48px] rounded-full text-sm"
        >
          {editingItemId
            ? 'Módosítások mentése'
            : newKind === 'recurring'
            ? `Közzététel · ${formatScheduleShort(parseScheduleDays(newScheduleText))} ${newTime}`
            : newKind === 'offer' || newKind === 'ask'
            ? `Közzététel · ${getDayChipLabel(
                resolveEffectiveDayOffset(newTime, newDayOffset).offset
              )} ${newTime}`
            : 'Közzététel'}
        </button>
      </form>
    </div>
  );
}
