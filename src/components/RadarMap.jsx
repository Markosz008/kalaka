import React, { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { RADAR_ZONE_COORDS } from '../constants/cityRadar.js';

const OPENFREEMAP_BRIGHT_STYLE = 'https://tiles.openfreemap.org/styles/bright';
const LEVEL_COLOR = { danger: '#C62828', warn: '#D99A00', ok: '#2E7D32', faded: '#A8A29E' };
const colorOf = (al) => (al.faded ? LEVEL_COLOR.faded : LEVEL_COLOR[al.status_level] || LEVEL_COLOR.warn);
// Ugyanabban a zónában több kategória is lehet: kicsit szétcsúsztatjuk őket.
const CATEGORY_OFFSET = {
  traffic: [0, 0],
  transit: [0.0007, 0.0011],
  utility: [-0.0007, 0.0011],
  local: [0.0007, -0.0011]
};

export default function RadarMap({ alerts = [], userPos = null, onSelect }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef([]);
  const fittedKeyRef = useRef('');
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return undefined;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: OPENFREEMAP_BRIGHT_STYLE,
      center: [19.063, 47.672],
      zoom: 12.3,
      attributionControl: false
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.on('load', () => setLoaded(true));
    mapRef.current = map;
    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    const points = [];
    alerts.forEach((al) => {
      // Ha a bejelentő helyzetéből van pont, az; különben a zóna közepe.
      const hasPoint = Number.isFinite(al.lat) && Number.isFinite(al.lng);
      const base = hasPoint ? [al.lat, al.lng] : RADAR_ZONE_COORDS[al.zone];
      if (!base) return;
      const off = hasPoint ? [0, 0] : CATEGORY_OFFSET[al.category] || [0, 0];
      const n = Math.max(1, Number(al.confirm_count) || 1);
      const el = document.createElement('button');
      el.type = 'button';
      el.setAttribute('aria-label', `${al.zone}: ${al.message}`);
      el.style.cssText = `min-width:30px;height:30px;padding:0 8px;border-radius:9999px;background:${colorOf(al)};color:#fff;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.25);font:800 12px/1 system-ui;cursor:pointer`;
      el.textContent = String(n);
      points.push([base[1] + off[1], base[0] + off[0]]);
      // Koppintásra a térképen marad, és egy kártya mondja el, mit jelent a pötty.
      el.onclick = (e) => {
        e.stopPropagation();
        setSelectedId(al.id);
        map.easeTo({ center: [base[1] + off[1], base[0] + off[0]], duration: 300 });
      };
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([base[1] + off[1], base[0] + off[0]]).addTo(map)
      );
    });

    // A térkép úgy igazodik, hogy minden jelzés látsszon (csak ha a jelzések köre változott,
    // hogy a felhasználó nagyítását ne írjuk felül minden frissítésnél).
    const key = alerts.map((a) => a.id).sort().join(',');
    if (points.length && key !== fittedKeyRef.current) {
      fittedKeyRef.current = key;
      if (points.length === 1) {
        map.jumpTo({ center: points[0], zoom: 13.5 });
      } else {
        const bounds = points.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(points[0], points[0]));
        map.fitBounds(bounds, { padding: 50, maxZoom: 14, duration: 0 });
      }
    }

    if (userPos) {
      const me = document.createElement('div');
      me.style.cssText =
        'width:16px;height:16px;border-radius:9999px;background:#2563EB;border:3px solid #fff;box-shadow:0 0 0 4px rgba(37,99,235,0.28)';
      markersRef.current.push(new maplibregl.Marker({ element: me }).setLngLat([userPos[1], userPos[0]]).addTo(map));
    }
  }, [alerts, userPos]);

  // Ha a kiválasztott jelzés közben lejárt vagy lezárult, a kártya is eltűnik.
  const selected = alerts.find((a) => a.id === selectedId) || null;

  return (
    <div className="relative w-full h-80 rounded-2xl overflow-hidden border border-[#DFD9CE] bg-[#EAE5DC]">
      <div ref={containerRef} className="w-full h-full" />
      {!loaded && (
        <div className="absolute inset-0 flex items-center justify-center text-xs font-semibold text-[#5C6B62] pointer-events-none">
          Térkép betöltése…
        </div>
      )}
      <div className="absolute left-2 top-2 bg-white/95 rounded-xl px-2.5 py-1.5 text-[0.6875rem] text-[#18261F] shadow-sm border border-[#DFD9CE]">
        A szám: hány szomszéd jelezte. Koppints rá!
      </div>
      {selected && <AlertCard alert={selected} onClose={() => setSelectedId(null)} onDetails={onSelect} />}
    </div>
  );
}

function agoText(iso) {
  if (!iso) return '';
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'most';
  if (min < 60) return `${min} perce`;
  return `${Math.floor(min / 60)} órája`;
}

// Mit jelent a pötty: forgalmi jelzésnél a bejelentő a sorból szól, így a pötty
// azt mutatja, meddig ért a sor, nem feltétlenül az akadály helyét.
function placeNote(al) {
  const hasPoint = Number.isFinite(al.lat) && Number.isFinite(al.lng);
  if (!hasPoint) return 'A városrész közepén jelölve, pontos helyet nem adtak meg.';
  if ((al.category || 'traffic') === 'traffic') {
    return 'Innen jelezték: a sor legalább eddig ért. Maga az akadály ennél előrébb lehet.';
  }
  return 'Innen jelezték (kb. 200 méteres pontossággal).';
}

function AlertCard({ alert: al, onClose, onDetails }) {
  const n = Math.max(1, Number(al.confirm_count) || 1);
  const updates = Array.isArray(al.updates) ? al.updates : [];
  const latest = updates.length ? updates[updates.length - 1] : null;
  const dot = colorOf(al);
  return (
    <div className="absolute left-2 right-14 bottom-2 bg-white rounded-2xl p-3 shadow-lg border border-[#DFD9CE] text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: dot }} />
          <span className="font-bold text-[#18261F] truncate">{al.zone}</span>
        </div>
        <button type="button" onClick={onClose} aria-label="Kártya bezárása" className="text-[#5C6B62] font-bold px-1 -mt-0.5">
          ✕
        </button>
      </div>
      <div className="font-bold text-sm text-[#18261F] mt-1 leading-snug">
        {al.faded ? 'Nemrég: ' : ''}
        {al.message}
      </div>
      <div className="text-[0.6875rem] text-[#5C6B62] mt-0.5">
        {n} szomszéd jelezte · utoljára {agoText(al.last_confirmed_at || al.created_at)}
      </div>
      {latest?.text && (
        <div className="text-[0.6875rem] text-[#2A3A31] bg-limestone rounded-lg px-2 py-1 mt-1.5">
          Friss: {latest.text}
        </div>
      )}
      <div className="text-[0.6875rem] text-[#3F5A4C] mt-1.5 leading-snug">📍 {placeNote(al)}</div>
      {onDetails && (
        <button
          type="button"
          onClick={() => onDetails(al.id)}
          className="mt-2 text-[0.6875rem] font-bold text-pilis underline underline-offset-2"
        >
          {al.faded ? 'Még így van? Szavazz a listában ›' : 'Részletek és szavazás a listában ›'}
        </button>
      )}
    </div>
  );
}
