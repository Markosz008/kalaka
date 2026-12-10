import React, { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import { COOPERATIVE_GESTURE_LOCALE } from '../lib/mapGestures.js';
import { fetchDrivingRoute } from '../lib/routing.js';

const VECTOR_STYLE_URL = 'https://tiles.openfreemap.org/styles/bright';

function createPinEl(label, bgClass) {
  const wrap = document.createElement('div');
  wrap.className = 'flex flex-col items-center pointer-events-none';
  const dot = document.createElement('div');
  dot.className = `px-2 py-0.5 rounded-full text-[0.6875rem] font-extrabold text-white shadow border border-white whitespace-nowrap ${bgClass}`;
  dot.textContent = label;
  wrap.appendChild(dot);
  return wrap;
}

// Kis térkép a fuvarkártyán belül: valós útvonal, indulás, érkezés és a kiválasztott felszállópont.
// A lista görgetését nem zavarja: egy ujjal görget az oldal, két ujjal mozog a térkép.
export default function RideInlineMap({ originCoords, destCoords, pickupCoords, pickupLabel }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const pickupMarkerRef = useRef(null);
  const [summary, setSummary] = useState(null);

  useEffect(() => {
    if (!containerRef.current || !originCoords || !destCoords) return undefined;
    let cancelled = false;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: VECTOR_STYLE_URL,
      center: [(originCoords.lng + destCoords.lng) / 2, (originCoords.lat + destCoords.lat) / 2],
      zoom: 11,
      attributionControl: false,
      cooperativeGestures: true,
      locale: COOPERATIVE_GESTURE_LOCALE
    });
    mapRef.current = map;

    const bounds = new maplibregl.LngLatBounds()
      .extend([originCoords.lng, originCoords.lat])
      .extend([destCoords.lng, destCoords.lat]);
    map.fitBounds(bounds, { padding: 40, maxZoom: 14, duration: 0 });

    const markers = [
      new maplibregl.Marker({ element: createPinEl('Indulás', 'bg-[#1E4D3B]'), anchor: 'bottom' })
        .setLngLat([originCoords.lng, originCoords.lat])
        .addTo(map),
      new maplibregl.Marker({ element: createPinEl('Érkezés', 'bg-[#18261F]'), anchor: 'bottom' })
        .setLngLat([destCoords.lng, destCoords.lat])
        .addTo(map)
    ];

    map.on('load', async () => {
      map.addSource('ride-route', {
        type: 'geojson',
        data: {
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [
              [originCoords.lng, originCoords.lat],
              [destCoords.lng, destCoords.lat]
            ]
          }
        }
      });
      map.addLayer({
        id: 'ride-route-line',
        type: 'line',
        source: 'ride-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#1E4D3B', 'line-width': 4, 'line-opacity': 0.9 }
      });

      const route = await fetchDrivingRoute(originCoords, destCoords).catch(() => null);
      if (cancelled || !route?.coords?.length) return;
      const lineCoords = route.coords.map(([lat, lng]) => [lng, lat]);
      map.getSource('ride-route')?.setData({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: lineCoords }
      });
      const routeBounds = new maplibregl.LngLatBounds();
      lineCoords.forEach((c) => routeBounds.extend(c));
      map.fitBounds(routeBounds, { padding: 40, maxZoom: 14, duration: 300 });
      setSummary({
        km: (route.distanceMeters / 1000).toFixed(1).replace('.', ','),
        mins: Math.max(1, Math.round(route.durationSeconds / 60))
      });
    });

    return () => {
      cancelled = true;
      markers.forEach((m) => m.remove());
      pickupMarkerRef.current?.remove();
      pickupMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a koordináta-mezőkre figyelünk, nem az objektumokra
  }, [originCoords?.lat, originCoords?.lng, destCoords?.lat, destCoords?.lng]);

  // A felszállópont jelölője a kiválasztott megállóval együtt mozog, a térkép nem töltődik újra.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    pickupMarkerRef.current?.remove();
    pickupMarkerRef.current = null;
    if (!pickupCoords) return;
    const label = pickupLabel
      ? `Felszállás: ${String(pickupLabel).replace(/^\d{2}:\d{2}\s*/, '').slice(0, 20)}`
      : 'Felszállás';
    pickupMarkerRef.current = new maplibregl.Marker({
      element: createPinEl(label, 'bg-[#C86446]'),
      anchor: 'bottom'
    })
      .setLngLat([pickupCoords.lng, pickupCoords.lat])
      .addTo(map);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a koordináta-mezőkre figyelünk, nem az objektumokra
  }, [pickupCoords?.lat, pickupCoords?.lng, pickupLabel]);

  if (!originCoords || !destCoords) {
    return (
      <div className="w-full h-24 flex items-center justify-center text-xs text-[#5C6B62] bg-[#E8E4DA] rounded-xl">
        Ehhez a fuvarhoz nincs térképes adat.
      </div>
    );
  }

  return (
    <div className="relative w-full h-52 rounded-xl overflow-hidden border border-[#DFD9CE] bg-[#E8E4DA]">
      <div ref={containerRef} className="absolute inset-0" />
      {summary && (
        <div className="absolute top-2 left-2 bg-[#18261F]/90 text-white text-xs font-bold px-2.5 py-1 rounded-full shadow">
          {summary.km} km • ~{summary.mins} perc
        </div>
      )}
    </div>
  );
}
