// Hibaüzenet a felhasználónak: angol adatbázis-hiba helyett érthető, rövid mondat.
// A saját, magyar nyelvű szabályhibákat (pl. „Már jelentkeztél erre az útra”) változatlanul mutatjuk.
// A nyers hibát a konzolba írjuk, hogy hibakeresésnél meglegyen.
export function humanError(err) {
  const raw = String(err?.message || err || '').trim();
  if (raw) console.warn('[Kaláka hiba]', raw, err);
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'nincs internetkapcsolat. Próbáld újra, ha visszajött.';
  }
  if (/[áéíóöőúüű]/i.test(raw) && raw.length < 160) return raw;
  if (/failed to fetch|network|timeout|load failed/i.test(raw)) {
    return 'gyenge vagy megszakadt a kapcsolat. Próbáld újra.';
  }
  if (/row-level security|permission denied|not authorized|jwt|42501/i.test(raw)) {
    return 'ehhez most nincs jogosultságod. Lépj ki és be, majd próbáld újra.';
  }
  return 'valami nem sikerült a mi oldalunkon. Próbáld újra pár perc múlva.';
}
