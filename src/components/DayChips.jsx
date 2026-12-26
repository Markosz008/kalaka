import React from 'react';
import {
  getDayChipLabel,
  getUpcomingDayOffsets,
  resolveEffectiveDayOffset,
  toIsoDateInputValue,
  dayOffsetFromDateInput,
  MAX_DAY_OFFSET
} from '../lib/appStorage.js';

// Napválasztó a fuvar kiírásához: Ma · Holnap · Más nap… (a többi nap a naptárból)
export default function DayChips({ value = 0, onChange, timeStr }) {
  const { offset: effective, autoShifted } = resolveEffectiveDayOffset(timeStr, value);
  const quickOffsets = getUpcomingDayOffsets(2);
  const isCustom = effective >= 2;

  const chipClass = (active) =>
    `shrink-0 inline-flex items-center min-h-[36px] text-xs font-bold px-3.5 rounded-full transition ${
      active ? 'bg-pilis text-white' : 'bg-[#EFEBE3] hover:bg-pilis-soft text-pilis'
    }`;

  return (
    <div className="space-y-1">
      <div
        className="flex items-center gap-1.5 flex-wrap"
        role="group"
        aria-label="Indulás napja"
      >
        {quickOffsets.map((off) => (
          <button
            key={off}
            type="button"
            aria-pressed={effective === off}
            onClick={() => onChange(off)}
            className={chipClass(effective === off)}
          >
            {getDayChipLabel(off)}
          </button>
        ))}
        <label className={`${chipClass(isCustom)} relative overflow-hidden cursor-pointer`}>
          {isCustom ? getDayChipLabel(effective) : 'Más nap…'}
          <input
            type="date"
            aria-label="Más nap választása"
            min={toIsoDateInputValue(0)}
            max={toIsoDateInputValue(MAX_DAY_OFFSET)}
            value={toIsoDateInputValue(effective)}
            onClick={(e) => {
              // Asztali Chrome-ban a láthatatlan mezőre kattintva magától nem nyílik a naptár
              try {
                e.currentTarget.showPicker?.();
              } catch {
                /* régebbi böngésző: marad a natív viselkedés */
              }
            }}
            onChange={(e) => {
              const off = dayOffsetFromDateInput(e.target.value);
              if (off !== null) onChange(off);
            }}
            className="absolute inset-0 w-full h-full min-h-0 appearance-none opacity-0 cursor-pointer"
          />
        </label>
      </div>
      {autoShifted && (
        <p className="text-[0.6875rem] font-semibold text-terracotta">
          Ez az időpont ma már elmúlt, holnapra tettük.
        </p>
      )}
    </div>
  );
}
