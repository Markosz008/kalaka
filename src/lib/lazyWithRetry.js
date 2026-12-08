import React from 'react';

// Ha új verzió került ki, a régi verzióval nyitva maradt appban a lustán betöltött részek
// (pl. az élő térkép) régi fájlnevei már nem léteznek, és a betöltés elbukik.
// Ilyenkor egyszer automatikusan újratöltjük az oldalt; ha 30 mp-en belül megint hibázik,
// a hibát továbbadjuk az ErrorBoundary-nek, hogy ne kerüljünk újratöltési körbe.
const RELOAD_KEY = 'kalaka_chunk_reload_at';

export function lazyWithRetry(factory) {
  return React.lazy(async () => {
    try {
      return await factory();
    } catch (err) {
      let last = 0;
      try {
        last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
      } catch {}
      if (Date.now() - last > 30000) {
        try {
          sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
        } catch {}
        window.location.reload();
        return new Promise(() => {});
      }
      throw err;
    }
  });
}
