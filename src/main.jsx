import 'maplibre-gl/dist/maplibre-gl.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import './index.css';

// iOS-en a webes appok alapból nem követik a telefon szövegméret-beállítását (Dynamic Type).
// Itt kiolvassuk a rendszer szövegméretét, és ahhoz igazítjuk az alap betűméretet, amire minden
// rem-alapú méret épül. Alapbeállításnál (17 pt) nem változik semmi; nagyobb szövegnél arányosan nő,
// de legfeljebb 22 px-ig, hogy a felület ne essen szét. Androidon ezt a böngésző maga intézi.
function applyIosTextSize() {
  try {
    const ua = navigator.userAgent || '';
    const isIOS =
      /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    if (!isIOS || !window.CSS?.supports?.('font', '-apple-system-body')) return;
    const probe = document.createElement('span');
    probe.style.font = '-apple-system-body';
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    probe.textContent = 'A';
    document.body.appendChild(probe);
    const systemPx = parseFloat(window.getComputedStyle(probe).fontSize) || 17;
    probe.remove();
    const scaled = Math.round(Math.min(22, Math.max(15, (systemPx * 16) / 17)) * 10) / 10;
    document.documentElement.style.fontSize = scaled === 16 ? '' : `${scaled}px`;
  } catch {}
}
applyIosTextSize();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') applyIosTextSize();
});

if ('serviceWorker' in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {});
          }
        });
      })
      .catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
