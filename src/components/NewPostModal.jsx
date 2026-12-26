import React from 'react';
import AddressAutocompleteInput from './AddressAutocompleteInput.jsx';
import {
  getDayChipLabel,
  resolveEffectiveDayOffset,
  formatScheduleShort,
  parseScheduleDays
} from '../lib/appStorage.js';
import RideComposerFields, { RideModeTabs } from './RideComposerFields.jsx';
import { FavorModeTabs, FavorExpirySlider, FavorZonePicker, useAutoFavorExpiry } from './FavorComposerFields.jsx';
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
  newFavorZone,
  setNewFavorZone,
  defaultZone = 'Pismány',
  onClose,
  onSubmit
}) {
  // A megjegyzés mező alapból rejtve, hogy rövidebb legyen az űrlap
  const [showNote, setShowNote] = React.useState(false);
  const favorExpiry = useAutoFavorExpiry({
    mode: newFavorMode,
    title: newFrom,
    validMins: Number(newValidMins) || 1440,
    setValidMins: setNewValidMins,
    enabled: Boolean(isOpen && newKind === 'favor' && !editingItemId)
  });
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
          <div className="space-y-3">
            <FavorModeTabs mode={newFavorMode} onChange={setNewFavorMode} />
            <input
              type="text"
              required
              value={newFrom}
              onChange={(e) => setNewFrom(e.target.value)}
              placeholder={newFavorMode === 'offer' ? 'Mit ajánlasz fel a szomszédoknak?' : 'Miben kérsz segítséget?'}
              className="w-full bg-white rounded-2xl px-4 py-3 text-base box-border focus:outline-none focus:ring-2 focus:ring-pilis/30"
            />
            <FavorExpirySlider
              validMins={Number(newValidMins) || 1440}
              onChange={favorExpiry.onManualChange}
              hint={favorExpiry.hint}
            />
            <FavorZonePicker zone={newFavorZone || defaultZone} onChange={setNewFavorZone} />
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
        ) : null}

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
