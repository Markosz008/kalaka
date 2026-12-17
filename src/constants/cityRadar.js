export const RADAR_CATEGORIES = [
  {
    id: 'traffic',
    label: 'Forgalom',
    shortLabel: 'Forgalom',
    ttlLabel: '45 percig látszik',
    zones: [
      '11-es út',
      'Pismány / Sztaravoda',
      'Izbég / Bükkös',
      'Belváros / Dunakorzó',
      'Pannóniatelep / Papírgyár'
    ],
    presets: [
      { label: 'Lépésben halad', level: 'warn', text: 'Lépésben halad a sor' },
      { label: 'Áll / Baleset', level: 'danger', text: 'Teljesen beállt a forgalom, érdemes kerülni' },
      { label: 'Már halad', level: 'ok', text: 'Folyamatos haladás, tiszta az út' }
    ]
  },
  {
    id: 'transit',
    label: 'HÉV & Busz',
    shortLabel: 'HÉV / Busz',
    ttlLabel: '1 óráig látszik',
    zones: ['H5 HÉV', 'HÉV P+R parkoló', '878 / 879 busz', 'Volánbusz / 11-es'],
    presets: [
      { label: 'Késik / Pótló', level: 'danger', text: 'Jelentős késés vagy pótlóbusz közlekedik' },
      { label: 'P+R megtelt', level: 'warn', text: 'A P+R parkoló gyakorlatilag megtelt' },
      { label: 'Menetrend szerint', level: 'ok', text: 'Rendben, menetrend szerint közlekedik' }
    ]
  },
  {
    id: 'utility',
    label: 'Közmű & Veszély',
    shortLabel: 'Közmű',
    ttlLabel: '3 óráig látszik',
    zones: [
      'Pismány / Sztaravoda',
      'Izbég / Szarvashegy',
      'Belváros',
      'Püspökmajor',
      'Pannóniatelep / Tyúkosdűlő'
    ],
    presets: [
      { label: 'Áramszünet', level: 'danger', text: 'Áramszünet van a környéken' },
      { label: 'Víz / Csőtörés', level: 'danger', text: 'Vízhiány vagy csőtörés' },
      { label: 'Kidőlt fa / Veszély', level: 'warn', text: 'Útakadály, kidőlt fa vagy csúszós szakasz' }
    ]
  },
  {
    id: 'local',
    label: 'Helyi sürgős',
    shortLabel: 'Helyi',
    ttlLabel: '6 óráig látszik',
    zones: ['Pismány', 'Belváros / Duna-part', 'Izbég / Bükkös', 'Püspökmajor', 'Pannóniatelep'],
    presets: [
      { label: 'Kóbor állat', level: 'warn', text: 'Gazdátlan kutya kóborol a környéken' },
      { label: 'Figyelmeztetés', level: 'warn', text: 'Fontos helyi figyelmeztetés a lakóknak' },
      { label: 'Talált tárgy', level: 'ok', text: 'Talált kulcs vagy érték, gazdáját keresi' }
    ]
  }
];

export const RADAR_CATEGORY_MAP = Object.fromEntries(
  RADAR_CATEGORIES.map((c) => [c.id, c])
);

export function formatShortTime(isoStr) {
  if (!isoStr) return '';
  try {
    return new Date(isoStr).toLocaleTimeString('hu-HU', {
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '';
  }
}

export function formatMinutesLeft(expiresAtIso) {
  if (!expiresAtIso) return '';
  const diffMin = Math.round((new Date(expiresAtIso).getTime() - Date.now()) / 60000);
  if (diffMin <= 0) return 'hamarosan eltűnik';
  if (diffMin < 60) return `még kb. ${diffMin} percig látható`;
  const hrs = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  return mins > 0 ? `még ${hrs} ó ${mins} percig látható` : `még ${hrs} óráig látható`;
}

// A Radar-zónák közelítő középpontjai (térképhez és helymeghatározáshoz).
// Szándékosan durvák: a zóna egy városrészt vagy útszakaszt jelöl, nem pontos címet.
export const RADAR_ZONE_COORDS = {
  '11-es út': [47.6761, 19.0754],
  'Pismány / Sztaravoda': [47.689, 19.0535],
  'Izbég / Bükkös': [47.6745, 19.06],
  'Belváros / Dunakorzó': [47.6679, 19.077],
  'Pannóniatelep / Papírgyár': [47.6512, 19.0715],
  'H5 HÉV': [47.6602, 19.0738],
  'HÉV P+R parkoló': [47.6609, 19.0726],
  '878 / 879 busz': [47.6894, 19.0762],
  'Volánbusz / 11-es': [47.6752, 19.0762],
  'Izbég / Szarvashegy': [47.6818, 19.0377],
  Belváros: [47.6673, 19.0756],
  'Püspökmajor': [47.6635, 19.0645],
  'Pannóniatelep / Tyúkosdűlő': [47.6512, 19.0715],
  Pismány: [47.6895, 19.0555],
  'Belváros / Duna-part': [47.6685, 19.0785],
  Pannóniatelep: [47.6512, 19.0715]
};

// A 11-es út szentendrei szakaszának néhány pontja (déltől északig).
// A szakasz déli része Budakalászon át az M0-ig tart, mert az ottani dugó a szentendreieket is érinti.
const ROUTE_11_POINTS = [
  // Budakalászi szakasz: a 2026.12.17-i, a 11-esen álló sorból küldött jelzés (47.622, 19.066) alapján.
  [47.6080, 19.0680],
  [47.6150, 19.0670],
  [47.6220, 19.0660],
  [47.6340, 19.0680],
  [47.6455, 19.0705],
  [47.6512, 19.0715],
  [47.6602, 19.0738],
  [47.6761, 19.0754],
  [47.6894, 19.0762],
  [47.7005, 19.0795]
];

// Távolság a 11-es szakasz vonalától (szakaszonként, nem csak a töréspontoktól).
function distanceToRoute11Km(pos) {
  const kx = 111.32 * Math.cos((pos[0] * Math.PI) / 180);
  const ky = 110.57;
  let best = Infinity;
  for (let i = 0; i < ROUTE_11_POINTS.length - 1; i++) {
    const [aLat, aLng] = ROUTE_11_POINTS[i];
    const [bLat, bLng] = ROUTE_11_POINTS[i + 1];
    const ax = (aLng - pos[1]) * kx;
    const ay = (aLat - pos[0]) * ky;
    const bx = (bLng - pos[1]) * kx;
    const by = (bLat - pos[0]) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const px = ax + t * dx;
    const py = ay + t * dy;
    best = Math.min(best, Math.sqrt(px * px + py * py));
  }
  return best;
}

export function distanceKm(a, b) {
  if (!a || !b) return Infinity;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

// GPS-pozícióból a legvalószínűbb forgalmi zóna. Ha a 11-es közelében vagy, az nyer.
export function nearestTrafficZone(pos) {
  if (!pos) return null;
  // Szentendrén belül a régi pontokhoz mérünk (a belváros és Pannóniatelep közel van a 11-eshez,
  // ott a városrész a pontosabb). Délre, Budakalász felé a teljes útvonalhoz.
  const near11 =
    ROUTE_11_POINTS.slice(4).some((p) => distanceKm(pos, p) < 0.35) ||
    (pos[0] < 47.6455 && distanceToRoute11Km(pos) < 0.4);
  if (near11) return '11-es út';
  let best = null;
  let bestD = Infinity;
  for (const z of RADAR_CATEGORY_MAP.traffic.zones) {
    if (z === '11-es út') continue;
    const d = distanceKm(pos, RADAR_ZONE_COORDS[z]);
    if (d < bestD) {
      bestD = d;
      best = z;
    }
  }
  // Ha egyik városrészhez sem vagyunk közel, nem találunk ki zónát: a felhasználó választ kézzel.
  return bestD < 2.5 ? best : null;
}
