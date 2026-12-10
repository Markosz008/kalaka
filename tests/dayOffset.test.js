import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  resolveEffectiveDayOffset,
  getDayChipLabel,
  dayOffsetFromDateInput,
  toIsoDateInputValue,
  parseScheduleDays,
  formatScheduleLabel,
  formatScheduleShort,
  nextRecurringDeparture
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

describe('Rendszeres út napjai', () => {
  it('a régi címkéket a megfelelő napokra fordítja', () => {
    expect(parseScheduleDays('Munkanapokon (H–P)')).toEqual([1, 2, 3, 4, 5]);
    expect(parseScheduleDays('Minden nap')).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(parseScheduleDays('Hétvégén (Szo–V)')).toEqual([6, 0]);
    expect(parseScheduleDays('Hétfő, Szerda, Péntek')).toEqual([1, 3, 5]);
    expect(parseScheduleDays('Kedd, Csütörtök')).toEqual([2, 4]);
  });

  it('az új címke visszaolvasható, és a rövid felirat is helyes', () => {
    const label = formatScheduleLabel([1, 2, 3, 5]);
    expect(label).toBe('Hétfő, Kedd, Szerda, Péntek');
    expect(parseScheduleDays(label)).toEqual([1, 2, 3, 5]);
    expect(formatScheduleShort([1, 2, 3, 5])).toBe('H, K, Sze, P');
    expect(formatScheduleLabel([5, 4, 3, 2, 1])).toBe('Munkanapokon (H–P)');
  });

  it('kihagyott napon a következő érvényes napra ugrik', () => {
    // 2026-12-10 csütörtök 06:00, a csütörtök ki van kapcsolva
    const now = new Date(2026, 11, 10, 6, 0);
    const next = nextRecurringDeparture('07:40', [1, 2, 3, 5], 15, now);
    expect(next.getDay()).toBe(5);
    expect(next.getDate()).toBe(11);
    // péntek este: a következő a hétfő
    const fridayEvening = new Date(2026, 11, 11, 20, 0);
    expect(nextRecurringDeparture('07:40', [1, 2, 3, 5], 15, fridayEvening).getDate()).toBe(14);
  });
});
