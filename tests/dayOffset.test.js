import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  resolveEffectiveDayOffset,
  getDayChipLabel,
  dayOffsetFromDateInput,
  toIsoDateInputValue
} from '../src/lib/appStorage.js';
import { formatDepartureForPush } from '../functions/api/radar-push.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('Napválasztás a fuvar kiírásához', () => {
  it('ha a "Ma" van kijelölve, de az időpont elmúlt, holnapra teszi és ezt jelzi', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 10, 0)); // csütörtök 10:00 helyi idő
    expect(resolveEffectiveDayOffset('09:15', 0)).toEqual({ offset: 1, autoShifted: true });
    expect(resolveEffectiveDayOffset('11:00', 0)).toEqual({ offset: 0, autoShifted: false });
  });

  it('későbbi napnál nem tolja el a napot, akkor sem, ha az óra ma már elmúlt', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 10, 0));
    expect(resolveEffectiveDayOffset('09:15', 2)).toEqual({ offset: 2, autoShifted: false });
  });

  it('a napgombok felirata: Ma, Holnap, majd rövid nap + dátum', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 10, 0));
    expect(getDayChipLabel(0)).toBe('Ma');
    expect(getDayChipLabel(1)).toBe('Holnap');
    expect(getDayChipLabel(2)).toBe('Szo 12.');
  });

  it('a dátumválasztóból csak a következő 14 napot fogadja el', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 10, 0));
    expect(dayOffsetFromDateInput(toIsoDateInputValue(5))).toBe(5);
    expect(dayOffsetFromDateInput('2026-12-09')).toBeNull();
    expect(dayOffsetFromDateInput('2027-01-30')).toBeNull();
  });
});

describe('Fuvar-push dátumfelirata', () => {
  const now = new Date('2026-12-10T08:00:00Z');
  it('ma / holnap / hét napja / dátum', () => {
    expect(formatDepartureForPush('2026-12-10T08:15:00Z', now)).toBe('ma 09:15');
    expect(formatDepartureForPush('2026-12-11T06:40:00Z', now)).toBe('holnap 07:40');
    expect(formatDepartureForPush('2026-12-12T08:15:00Z', now)).toBe('szombat 09:15');
    expect(formatDepartureForPush('2026-12-20T08:15:00Z', now)).toBe('dec. 20. 09:15');
  });
});
