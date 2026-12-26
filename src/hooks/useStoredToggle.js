import { useState } from 'react';

// Ki/be kapcsoló, ami megjegyzi a felhasználó választását (pl. nyitva szereti-e a térképet).
export default function useStoredToggle(key, defaultValue = false) {
  const [value, setValue] = useState(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? defaultValue : raw === '1';
    } catch {
      return defaultValue;
    }
  });
  const update = (next) => {
    setValue((prev) => {
      const v = typeof next === 'function' ? next(prev) : next;
      try {
        localStorage.setItem(key, v ? '1' : '0');
      } catch {
        /* privát mód: csak erre a látogatásra jegyezzük meg */
      }
      return v;
    });
  };
  return [value, update];
}
