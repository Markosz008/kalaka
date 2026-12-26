import React from 'react';
import DayChips from './DayChips.jsx';
import WeekdayToggles from './WeekdayToggles.jsx';

// Fuvar kiírásának közös mezői (az Új kiírás ablakban és az útvonal-panelen is).
// A „rendszeres” nem külön fül, hanem a „Van helyem” egy kapcsolója.

export function RideModeTabs({ mode, onChange, withFavor = false }) {
  const tabs = [
    ['offer', 'Van helyem'],
    ['ask', 'Utaznék'],
    ...(withFavor ? [['favor', 'Kaláka']] : [])
  ];
  const activeKey = mode === 'recurring' ? 'offer' : mode;
  return (
    <div
      role="tablist"
      aria-label="Kiírás típusa"
      className={`grid ${withFavor ? 'grid-cols-3' : 'grid-cols-2'} gap-1 bg-[#EFEBE3] p-1 rounded-full text-sm font-bold`}
    >
      {tabs.map(([k, lbl]) => (
        <button
          key={k}
          type="button"
          role="tab"
          aria-selected={activeKey === k}
          onClick={() => {
            if (k === activeKey) return;
            onChange(k);
          }}
          className={`min-h-[40px] rounded-full transition ${
            activeKey === k ? 'bg-pilis text-white' : 'text-[#5C6B62]'
          }`}
        >
          {lbl}
        </button>
      ))}
    </div>
  );
}

function Row({ label, children, stacked = false }) {
  return (
    <div className={`py-2.5 ${stacked ? 'space-y-2' : 'flex items-center justify-between gap-3'}`}>
      <span className="text-sm font-semibold text-[#18261F] shrink-0">{label}</span>
      {children}
    </div>
  );
}

export default function RideComposerFields({
  mode,
  onModeChange,
  time,
  onTimeChange,
  dayOffset = 0,
  onDayOffsetChange,
  seats,
  onSeatsChange,
  schedule,
  onScheduleChange
}) {
  const seatCount = Math.max(1, Math.min(4, Number(seats) || 1));
  const isAsk = mode === 'ask';
  const isRecurring = mode === 'recurring';
  const stepBtn =
    'w-10 h-10 rounded-full bg-[#EFEBE3] text-pilis text-lg font-bold leading-none disabled:opacity-40 transition active:scale-95';

  return (
    <div className="bg-white rounded-2xl px-4 divide-y divide-[#ECE7DC]">
      {isRecurring ? (
        <Row label="Melyik napokon?" stacked>
          <WeekdayToggles value={schedule} onChange={onScheduleChange} />
        </Row>
      ) : (
        <Row label="Mikor?" stacked>
          <DayChips value={dayOffset} onChange={(off) => onDayOffsetChange && onDayOffsetChange(off)} timeStr={time} />
        </Row>
      )}

      <Row label="Hánykor?">
        <input
          type="time"
          value={time}
          onChange={(e) => onTimeChange(e.target.value)}
          aria-label="Indulás időpontja"
          className="text-lg font-bold text-pilis bg-[#EFEBE3] rounded-full px-3.5 min-h-[40px] focus:outline-none focus:ring-2 focus:ring-pilis/30"
        />
      </Row>

      <Row label={isAsk ? 'Hányan utaznátok?' : 'Szabad hely'}>
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Eggyel kevesebb"
            disabled={seatCount <= 1}
            onClick={() => onSeatsChange(seatCount - 1)}
            className={stepBtn}
          >
            −
          </button>
          <span className="w-5 text-center text-lg font-bold text-[#18261F]" aria-live="polite">
            {seatCount}
          </span>
          <button
            type="button"
            aria-label="Eggyel több"
            disabled={seatCount >= 4}
            onClick={() => onSeatsChange(seatCount + 1)}
            className={stepBtn}
          >
            +
          </button>
        </div>
      </Row>

      {!isAsk && (
        <Row label="Minden héten">
          <button
            type="button"
            role="switch"
            aria-checked={isRecurring}
            aria-label="Rendszeres út, minden héten"
            onClick={() => onModeChange(isRecurring ? 'offer' : 'recurring')}
            className={`relative w-12 h-7 rounded-full transition shrink-0 ${isRecurring ? 'bg-pilis' : 'bg-[#DFD9CE]'}`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow transition-transform ${
                isRecurring ? 'translate-x-5' : ''
              }`}
            />
          </button>
        </Row>
      )}
    </div>
  );
}
