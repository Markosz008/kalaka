import React, { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { RADAR_ZONE_COORDS } from '../constants/cityRadar.js';

const OPENFREEMAP_BRIGHT_STYLE = 'https://tiles.openfreemap.org/styles/bright';
const LEVEL_COLOR = { danger: '#C62828', warn: '#D99A00', ok: '#2E7D32' };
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
      el.style.cssText = `min-width:30px;height:30px;padding:0 8px;border-radius:9999px;background:${
        LEVEL_COLOR[al.status_level] || LEVEL_COLOR.warn
      };color:#fff;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.25);font:800 12px/1 system-ui;cursor:pointer`;
      el.textContent = String(n);
      el.onclick = (e) => {
        e.stopPropagation();
        if (onSelect) onSelect(al.id);
      };
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([base[1] + off[1], base[0] + off[0]]).addTo(map)
      );
    });

    if (userPos) {
      const me = document.createElement('div');
      me.style.cssText =
        'width:16px;height:16px;border-radius:9999px;background:#2563EB;border:3px solid #fff;box-shadow:0 0 0 4px rgba(37,99,235,0.28)';
      markersRef.current.push(new maplibregl.Marker({ element: me }).setLngLat([userPos[1], userPos[0]]).addTo(map));
    }
  }, [alerts, userPos, onSelect]);

  return (
    <div className="relative w-full h-80 rounded-2xl overflow-hidden border border-[#DFD9CE] bg-[#EAE5DC]">
      <div ref={containerRef} className="w-full h-full" />
      <div className="absolute left-2 top-2 bg-white/95 rounded-xl px-2.5 py-1.5 text-[0.6875rem] text-[#18261F] shadow-sm border border-[#DFD9CE]">
        A szám: hány szomszéd jelezte. Koppints rá!
      </div>
    </div>
  );
}
