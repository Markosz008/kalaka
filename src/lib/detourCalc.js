import {
  SZENTENDRE_BUS_STOPS,
  SZENTENDRE_ZONES,
  resolveCoordsFromText
} from '../constants/szentendreData.js';

const EXTRA_REGIONAL_POINTS = [
  { keys: ['pomáz', 'pomaz'], lat: 47.6485, lng: 19.0245, label: 'Pomáz' },
  { keys: ['budakalász', 'budakalasz', 'omszk'], lat: 47.6215, lng: 19.0485, label: 'Budakalász' },
  { keys: ['leányfalu', 'leanyfalu'], lat: 47.7175, lng: 19.0885, label: 'Leányfalu' },
  { keys: ['tahitótfalu', 'tahitotfalu'], lat: 47.7525, lng: 19.0765, label: 'Tahitótfalu' },
  { keys: ['dunabogdány', 'dunabogdany'], lat: 47.7985, lng: 19.0435, label: 'Dunabogdány' },
  { keys: ['visegrád', 'visegrad'], lat: 47.7925, lng: 18.9725, label: 'Visegrád' },
  { keys: ['békásmegyer', 'bekasmegyer'], lat: 47.5995, lng: 19.0545, label: 'Békásmegyer' },
  { keys: ['csillaghegy'], lat: 47.5845, lng: 19.0465, label: 'Csillaghegy' },
  { keys: ['rómaifürdő', 'romaifurdo', 'aquincum'], lat: 47.5665, lng: 19.0505, label: 'Óbuda / Aquincum' },
  { keys: ['flórián', 'florian', 'óbuda', 'obuda'], lat: 47.5415, lng: 19.0415, label: 'Óbuda, Flórián tér' },
  { keys: ['margit híd', 'margit hid'], lat: 47.5150, lng: 19.0390, label: 'Margit híd' },
  { keys: ['nyugati'], lat: 47.5105, lng: 19.0565, label: 'Nyugati pályaudvar' },
  { keys: ['pilisborosjenő', 'pilisborosjeno', 'üröm', 'urom'], lat: 47.6035, lng: 19.0085, label: 'Üröm / Pilisborosjenő' },
  { keys: ['szentendre'], lat: 47.6673, lng: 19.0756, label: 'Szentendre' },
  { keys: ['budapest'], lat: 47.5325, lng: 19.0660, label: 'Budapest' }
];

export function haversineKm(a, b) {
  if (!a || !b) return 0;
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

export function resolvePointCoords(text) {
  if (!text) return null;
  const clean = String(text).replace(/^\d{2}:\d{2}\s*/, '').trim();
  const baseHit = resolveCoordsFromText(clean);
  if (baseHit) return baseHit;

  const q = clean.toLowerCase();
  const regionalHit = EXTRA_REGIONAL_POINTS.find((p) =>
    p.keys.some((k) => q.includes(k))
  );
  if (regionalHit) {
    return { lat: regionalHit.lat, lng: regionalHit.lng, label: regionalHit.label };
  }
  return null;
}

export function estimateRideDetour(originCoords, destCoords, pickupCoords) {
  if (!pickupCoords || (!originCoords && !destCoords)) return null;

  let rawExtraKm = 0;
  if (originCoords && destCoords) {
    const direct = haversineKm(originCoords, destCoords);
    const viaPickup = haversineKm(originCoords, pickupCoords) + haversineKm(pickupCoords, destCoords);
    rawExtraKm = Math.max(0, viaPickup - direct);
  } else {
    rawExtraKm = haversineKm(originCoords || destCoords, pickupCoords);
  }

  const extraKm = Math.round(rawExtraKm * 1.35 * 10) / 10;
  const extraMins = extraKm < 0.3 ? 0 : Math.max(1, Math.round(extraKm * 2.4));
  const kmStr = extraKm.toFixed(1).replace('.', ',');

  if (extraKm <= 1.0) {
    return {
      extraKm,
      extraMins,
      level: 'on_route',
      label: extraKm < 0.3 ? 'Útba esik' : `Útba esik (+${kmStr} km)`,
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200'
    };
  }

  if (extraKm <= 2.5) {
    return {
      extraKm,
      extraMins,
      level: 'small',
      label: `Kis kitérő (+${kmStr} km • ~${extraMins} perc)`,
      badgeClass: 'bg-amber-50 text-amber-900 border-amber-200'
    };
  }

  return {
    extraKm,
    extraMins,
    level: 'large',
    label: `Nagy kitérő (+${kmStr} km • ~${extraMins} perc)`,
    badgeClass: 'bg-red-50 text-red-800 border-red-200'
  };
}

// Hol tart a pont az indulás → érkezés szakaszon (0 = indulás, 1 = érkezés), egyenesre vetítve.
function routeProgress(originCoords, destCoords, p) {
  if (!originCoords || !destCoords || !p) return 0.5;
  const dx = destCoords.lng - originCoords.lng;
  const dy = destCoords.lat - originCoords.lat;
  const len2 = dx * dx + dy * dy;
  if (!len2) return 0;
  const t = ((p.lng - originCoords.lng) * dx + (p.lat - originCoords.lat) * dy) / len2;
  return Math.max(0, Math.min(1, t));
}

export function getSuggestedPickupOptions(originCoords, destCoords, rideStops = [], { originLabel } = {}) {
  const seen = new Set();
  const options = [];

  // 1) A sofőr indulási pontja mindig az első lehetőség (pl. Újpest-Városkapu)
  if (originLabel && originCoords) {
    const key = String(originLabel).toLowerCase();
    seen.add(key);
    options.push({
      id: 'ride-origin',
      name: originLabel,
      shortName: originLabel,
      subtitle: 'A sofőr indulási pontja',
      time: '',
      lat: originCoords.lat,
      lng: originCoords.lng,
      isDriverStop: true,
      isOrigin: true,
      detour: estimateRideDetour(originCoords, destCoords, originCoords)
    });
  }

  if (Array.isArray(rideStops)) {
    rideStops.forEach((st) => {
      if (!st?.name) return;
      const key = st.name.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const coords = st.lat && st.lng ? { lat: st.lat, lng: st.lng } : resolvePointCoords(st.name);
      const detour = estimateRideDetour(originCoords, destCoords, coords);
      options.push({
        id: `ride-${key}`,
        name: st.name,
        shortName: st.name.replace(/^Szentendre,\s*/i, ''),
        subtitle: st.time ? `Sofőr megállója • ${st.time}` : 'Sofőr megállója',
        time: st.time || '',
        lat: coords?.lat || null,
        lng: coords?.lng || null,
        isDriverStop: true,
        detour
      });
    });
  }

  SZENTENDRE_BUS_STOPS.forEach((s) => {
    const shortName = s.name.replace(/^Szentendre,\s*/i, '');
    const key = shortName.toLowerCase();
    if (seen.has(key) || seen.has(s.name.toLowerCase())) return;
    seen.add(key);
    const coords = { lat: s.lat, lng: s.lng };
    const detour = estimateRideDetour(originCoords, destCoords, coords);
    options.push({
      id: s.id,
      name: shortName,
      shortName,
      subtitle: `${s.zone} • ${s.lines}`,
      time: '',
      lat: s.lat,
      lng: s.lng,
      isDriverStop: false,
      detour
    });
  });

  SZENTENDRE_ZONES.forEach((z) => {
    const key = z.name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const coords = { lat: z.lat, lng: z.lng };
    const detour = estimateRideDetour(originCoords, destCoords, coords);
    options.push({
      id: `zone-${z.id}`,
      name: `${z.name} (városrész)`,
      shortName: z.name,
      subtitle: 'Szentendre városrész',
      time: '',
      lat: z.lat,
      lng: z.lng,
      isDriverStop: false,
      detour
    });
  });

  // 2) Útközbeni települések Szentendrén kívül (Békásmegyer, Budakalász, Óbuda…)
  EXTRA_REGIONAL_POINTS.forEach((p) => {
    if (p.label === 'Szentendre' || p.label === 'Budapest') return;
    const key = p.label.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const coords = { lat: p.lat, lng: p.lng };
    options.push({
      id: `regional-${key}`,
      name: p.label,
      shortName: p.label,
      subtitle: 'Útközben',
      time: '',
      lat: p.lat,
      lng: p.lng,
      isDriverStop: false,
      detour: estimateRideDetour(originCoords, destCoords, coords)
    });
  });

  options.forEach((o) => {
    o.progress = o.isOrigin ? 0 : routeProgress(originCoords, destCoords, { lat: o.lat, lng: o.lng });
  });

  // 3) Sorrend: indulási pont, aztán az útba eső pontok az útvonal mentén (indulástól érkezésig),
  //    utána a kis kitérők, végül a nagy kitérők.
  const rank = (o) => {
    if (o.isOrigin) return 0;
    const lvl = o.detour?.level;
    if (lvl === 'on_route') return 1;
    if (lvl === 'small') return 2;
    return 3;
  };
  options.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (ra === 1) return a.progress - b.progress;
    const da = a.detour ? a.detour.extraKm : 99;
    const db = b.detour ? b.detour.extraKm : 99;
    return da - db;
  });

  return options;
}
