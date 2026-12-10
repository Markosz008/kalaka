import React from 'react';
import {
  WEEK_ORDER,
  getWeekdayShort,
  parseScheduleDays,
  formatScheduleLabel,
  describeScheduleDays
} from '../lib/appStorage.js';

// Rendszeres út napjai: egy sor, hét kapcsoló (H K Sze Cs P Szo V), alatta szavakkal az összefoglaló.
// Értékként a régi címkét kapja és adja vissza (pl. "Munkanapokon (H–P)" vagy "Hétfő, Kedd, Péntek"),
// így a meglévő rendszeres utak is helyesen töltődnek be.
export default function WeekdayToggles({ value, onChange, className = '' }) {
  const days = parseScheduleDays(value);

  const toggle = (day) => {
    const next = days.includes(day) ? days.filter((d) => d !== day) : [...days, day];
    if (next.length === 0) return; // legalább egy nap maradjon
    onChange(formatScheduleLabel(next));
  };

  return (
    <div className={`space-y-1 ${className}`}>
      <div className="grid grid-cols-7 gap-1" role="group" aria-label="Melyik napokon indulsz?">
        {WEEK_ORDER.map((day) => {
          const active = days.includes(day);
          return (
            <button
              key={day}
              type="button"
              aria-pressed={active}
              onClick={() => toggle(day)}
              className={`text-[0.6875rem] font-bold border py-1.5 rounded-lg transition ${
                active
                  ? 'bg-pilis text-white border-pilis'
                  : 'bg-white text-[#5C6B62] border-[#DFD9CE] line-through decoration-1'
              }`}
            >
              {getWeekdayShort(day)}
            </button>
          );
        })}
      </div>
      <p className="text-[0.6875rem] font-semibold text-[#5C6B62]">{describeScheduleDays(days)}</p>
    </div>
  );
}
