// Kaláka-kiírás lejárata: lépésenként ugró csúszka + a szövegből kiolvasott időpont.

export const EXPIRY_STEPS_HOURS = [1, 2, 3, 6, 12, 24, 48, 72, 120, 168];
export const DEFAULT_ASK_STEP = 5; // „holnap estig”
export const DEFAULT_OFFER_STEP = 9; // egy hét

const HU_DAYS = ['vasárnap', 'hétfő', 'kedd', 'szerda', 'csütörtök', 'péntek', 'szombat'];

function endOfDay(d) {
  const x = new Date(d);
  x.setHours(23, 59, 0, 0);
  return x;
}

// Egy lépés → lejárat időpontja. Egy napnál hosszabbnál a nap végéig él (ne legyen „kedd 14:37”).
export function expiryForStep(step, now = new Date()) {
  const h = EXPIRY_STEPS_HOURS[Math.max(0, Math.min(EXPIRY_STEPS_HOURS.length - 1, step))];
  const d = new Date(now.getTime() + h * 3600000);
  return h >= 24 ? endOfDay(d) : d;
}

export function minutesUntil(date, now = new Date()) {
  return Math.max(60, Math.round((date.getTime() - now.getTime()) / 60000));
}

// A csúszka melyik lépésen álljon egy adott lejárathoz (a legközelebbi).
export function stepForMinutes(mins, now = new Date()) {
  let best = 0;
  let bestDiff = Infinity;
  EXPIRY_STEPS_HOURS.forEach((_, i) => {
    const diff = Math.abs(minutesUntil(expiryForStep(i, now), now) - mins);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  });
  return best;
}

const DAY_PATTERNS = [
  [1, /\bhétfő(n|re|ig)?\b/],
  [2, /\bkedd(en|re|ig)?\b/],
  [3, /\bszerd(a|án|ára|áig)\b/],
  [4, /\bcsütörtök(ön|re|ig)?\b/],
  [5, /\bpéntek(en|re|ig)?\b/],
  [6, /\bszombat(on|ra|ig)?\b/],
  [0, /\bvasárnap(ra|ig)?\b/]
];

// Szövegből kiolvasott lejárat (Date), vagy null, ha nincs benne időpont.
export function detectExpiryFromText(text, now = new Date()) {
  const t = ` ${(text || '').toLowerCase()} `;
  if (/\bholnapután(ra|ig)?\b/.test(t)) {
    const d = new Date(now);
    d.setDate(d.getDate() + 2);
    return endOfDay(d);
  }
  if (/\bholnap(ra|ig)?\b/.test(t)) {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    return endOfDay(d);
  }
  if (/\bhétvég(e|én|ére|éig)\b/.test(t)) {
    const d = new Date(now);
    const add = (7 - d.getDay()) % 7; // következő (vagy mai) vasárnap
    d.setDate(d.getDate() + add);
    return endOfDay(d);
  }
  for (const [day, re] of DAY_PATTERNS) {
    if (re.test(t)) {
      const d = new Date(now);
      let add = (day - d.getDay() + 7) % 7;
      if (add === 0) add = 7;
      d.setDate(d.getDate() + add);
      return endOfDay(d);
    }
  }
  if (/\bma(\s|$|ra|i)|\bma\b|\bmára\b|\bmost\b|\bdélutánra\b|\bestére\b/.test(t)) {
    const d = endOfDay(now);
    return d.getTime() - now.getTime() < 3600000 ? new Date(now.getTime() + 3600000) : d;
  }
  return null;
}

export function formatExpiryLabel(date, now = new Date()) {
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dayDiff = Math.round((startOf(date) - startOf(now)) / 86400000);
  const hm = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (dayDiff === 0) return `ma ${hm}`;
  if (dayDiff === 1) return `holnap ${hm}`;
  return `${HU_DAYS[date.getDay()]} ${hm}`;
}

export function formatRelative(date, now = new Date()) {
  // Egy napon túl a nap neve már elmondja („holnap”, „kedd”), ott nem írunk mellé számot
  const h = (date.getTime() - now.getTime()) / 3600000;
  if (h < 1.5) return 'kb. 1 óra múlva';
  if (h < 24) return `kb. ${Math.round(h)} óra múlva`;
  return '';
}
