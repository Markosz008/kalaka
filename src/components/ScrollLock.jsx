import { useEffect } from 'react';

// Felugró ablak alatt a háttéroldal ne görögjön.
// iOS-en a sima overflow:hidden nem elég: a görgetés "átcsúszik" a háttérre, és az iOS
// az állapotsor alatti tartalmat (így a modal fejlécét is) elmossa. A body rögzítése
// (position: fixed + a görgetési pozíció megőrzése) mindkettőt megszünteti.
// Számlálóval működik, így egymásra nyíló ablakoknál (pl. chat → profil) is helyes.
let lockCount = 0;
let savedScrollY = 0;
let savedStyle = null;

function lock() {
  if (typeof document === 'undefined') return;
  lockCount += 1;
  if (lockCount > 1) return;
  savedScrollY = window.scrollY || window.pageYOffset || 0;
  const s = document.body.style;
  savedStyle = {
    position: s.position,
    top: s.top,
    left: s.left,
    right: s.right,
    width: s.width,
    overflow: s.overflow
  };
  s.position = 'fixed';
  s.top = `-${savedScrollY}px`;
  s.left = '0';
  s.right = '0';
  s.width = '100%';
  s.overflow = 'hidden';
}

function unlock() {
  if (typeof document === 'undefined') return;
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount > 0 || !savedStyle) return;
  Object.assign(document.body.style, savedStyle);
  savedStyle = null;
  window.scrollTo(0, savedScrollY);
}

export default function ScrollLock() {
  useEffect(() => {
    lock();
    return unlock;
  }, []);
  return null;
}
