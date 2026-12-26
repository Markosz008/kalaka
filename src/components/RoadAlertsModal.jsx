import React, { useState, useEffect, useMemo, useRef, useCallback, Suspense } from 'react';
import {
  RADAR_CATEGORIES,
  RADAR_CATEGORY_MAP,
  RADAR_ZONE_COORDS,
  distanceKm,
  nearestTrafficZone,
  formatShortTime
} from '../constants/cityRadar.js';
import { SZENTENDRE_ZONES } from '../constants/szentendreData.js';
import { getCurrentPushSubscription, getDeviceInstallInfo } from '../lib/webPush.js';
import InstallPushGuideModal from './InstallPushGuideModal.jsx';
import ScrollLock from './ScrollLock.jsx';

// A térkép csak akkor töltődik be, ha valaki rákoppint.
const RadarMap = React.lazy(() => import('./RadarMap.jsx'));
// Ennél messzebbről nem kínáljuk fel azonnal a szavazást.
const FAR_KM = 2.5;

const SEVERITY_RANK = { danger: 3, warn: 2, ok: 1 };
const PLACE_STORAGE_KEY = 'kalaka_radar_place';
const TRAFFIC_ZONES = RADAR_CATEGORY_MAP.traffic.zones;

// Az egykoppintásos gombok. A zóna a forgalomnál a kiválasztott hely,
// a HÉV-nél mindig a H5.
const QUICK_ACTIONS = [
  { id: 'dugo', label: 'Dugó', icon: '🚗', category: 'traffic', level: 'warn', text: 'Dugó, lassan halad a sor', tone: 'amber' },
  { id: 'baleset', label: 'Baleset', icon: '⚠️', category: 'traffic', level: 'danger', text: 'Baleset, áll a forgalom', tone: 'red' },
  { id: 'hev', label: 'HÉV késik', icon: '🚆', category: 'transit', level: 'danger', text: 'Késik a HÉV', fixedZone: 'H5 HÉV', tone: 'red' },
  { id: 'jeges', label: 'Csúszós út', icon: '❄️', category: 'traffic', level: 'warn', text: 'Csúszós, jeges útszakasz', tone: 'sky' }
];

// A „Más” lap: ugyanúgy egy koppintás, a hely a telefonból jön. Az „Egyéb” enged szöveget.
const OTHER_ACTIONS = [
  { id: 'lezaras', label: 'Útlezárás', icon: '🚧', category: 'traffic', level: 'warn', text: 'Útlezárás, kerülni kell' },
  { id: 'aram', label: 'Áramszünet', icon: '💡', category: 'utility', level: 'danger', text: 'Áramszünet van a környéken' },
  { id: 'viz', label: 'Víz / csőtörés', icon: '💧', category: 'utility', level: 'danger', text: 'Vízhiány vagy csőtörés' },
  { id: 'fa', label: 'Kidőlt fa', icon: '🌳', category: 'utility', level: 'warn', text: 'Kidőlt fa vagy útakadály' },
  { id: 'busz', label: 'Busz késik', icon: '🚌', category: 'transit', level: 'danger', text: 'Késik a busz', fixedZone: '878 / 879 busz' },
  { id: 'pr', label: 'P+R megtelt', icon: '🅿️', category: 'transit', level: 'warn', text: 'A P+R parkoló megtelt', fixedZone: 'HÉV P+R parkoló' },
  { id: 'allat', label: 'Kóbor állat', icon: '🐕', category: 'local', level: 'warn', text: 'Gazdátlan állat kóborol a környéken' }
];


const LEVEL_STYLE = {
  danger: { dot: 'bg-red-600', tag: 'bg-red-100 text-red-900', tile: 'bg-red-50', label: 'Áll' },
  warn: { dot: 'bg-amber-500', tag: 'bg-amber-100 text-amber-950', tile: 'bg-amber-50', label: 'Lassú' },
  ok: { dot: 'bg-emerald-500', tag: 'bg-emerald-100 text-emerald-900', tile: 'bg-emerald-50', label: 'Rendben' },
  faded: { dot: 'bg-stone-400', tag: 'bg-stone-200 text-stone-700', tile: 'bg-stone-100', label: 'Nemrég' },
  none: { dot: 'bg-stone-300', tag: 'bg-stone-100 text-stone-600', tile: 'bg-white', label: '' }
};

function minutesAgo(iso) {
  if (!iso) return '';
  const diff = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (diff < 1) return 'most';
  if (diff < 60) return `${diff} perce`;
  return formatShortTime(iso);
}

// 0–1: mennyi van még hátra a jelzés idejéből (a legutóbbi megerősítéstől számolva).
function freshness(al) {
  const start = new Date(al.last_confirmed_at || al.created_at).getTime();
  const end = new Date(al.expires_at).getTime();
  if (!start || !end || end <= start) return 0;
  return Math.max(0, Math.min(1, (end - Date.now()) / (end - start)));
}

function readStoredPlace() {
  try {
    const v = window.localStorage.getItem(PLACE_STORAGE_KEY);
    return TRAFFIC_ZONES.includes(v) ? v : null;
  } catch {
    return null;
  }
}

export default function RoadAlertsModal({
  isOpen,
  onClose,
  roadAlerts,
  myAlertVotes,
  currentUserId,
  supabase,
  showNotice,
  onNeedAuth,
  onSubmitCityAlert,
  onVoteCityAlert,
  onDeleteRoadAlert,
  focusAlertId = null,
  onFocusHandled,
  userZone = null
}) {
  const [sheet, setSheet] = useState(null); // null | 'quick' | 'other'
  const [place, setPlace] = useState(() => (typeof window === 'undefined' ? null : readStoredPlace()));
  const [toast, setToast] = useState(null);
  const [focusId, setFocusId] = useState(null);
  const [view, setView] = useState('list');
  const [userPos, setUserPos] = useState(null);
  const posAtRef = useRef(0);
  const [revealedVotes, setRevealedVotes] = useState({});
  const [formText, setFormText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sendingId, setSendingId] = useState(null);
  const [whereFor, setWhereFor] = useState(null); // „Hely módosítása” után: melyik jelzést küldjük újra
  const [noteOpenId, setNoteOpenId] = useState(null);
  const [noteText, setNoteText] = useState('');
  const [vpStyle, setVpStyle] = useState(null);
  const [showPushGuide, setShowPushGuide] = useState(false);
  const [pushActive, setPushActive] = useState(false);
  const [radarCatCount, setRadarCatCount] = useState(0);
  const scrollAreaRef = useRef(null);
  const toastTimerRef = useRef(null);

  const scrollFocusedInput = useCallback((explicitEl) => {
    const run = () => {
      const box = scrollAreaRef.current;
      const target = explicitEl || document.activeElement;
      if (!box || !target || !box.contains(target)) return;
      if (typeof window !== 'undefined') window.scrollTo(0, 0);
      const boxRect = box.getBoundingClientRect();
      const elRect = target.getBoundingClientRect();
      const desiredBottom = boxRect.bottom - 76;
      if (elRect.bottom > desiredBottom) {
        box.scrollTop += elRect.bottom - desiredBottom;
      } else if (elRect.top < boxRect.top + 12) {
        box.scrollTop -= boxRect.top + 12 - elRect.top;
      }
    };
    setTimeout(run, 60);
    setTimeout(run, 260);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    (async () => {
      const sub = await getCurrentPushSubscription();
      if (!alive) return;
      const active = Boolean(sub?.endpoint) && getDeviceInstallInfo().permission === 'granted';
      setPushActive(active);
      if (active && supabase && currentUserId) {
        const { data } = await supabase
          .from('push_subscriptions')
          .select('categories')
          .eq('user_id', currentUserId)
          .eq('endpoint', sub.endpoint)
          .maybeSingle();
        if (alive) {
          const activeRadar = Array.isArray(data?.categories)
            ? data.categories.filter((id) => RADAR_CATEGORY_MAP[id])
            : [];
          setRadarCatCount(activeRadar.length);
        }
      } else if (alive) {
        setRadarCatCount(0);
      }
    })();
    return () => {
      alive = false;
    };
  }, [isOpen, showPushGuide, supabase, currentUserId]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined' || !window.visualViewport) {
      setVpStyle(null);
      return;
    }
    const vv = window.visualViewport;
    const syncViewport = () => {
      setVpStyle({
        height: `${Math.round(vv.height)}px`,
        top: `${Math.round(vv.offsetTop)}px`
      });
      scrollFocusedInput();
    };
    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    return () => {
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
    };
  }, [isOpen, scrollFocusedInput]);

  // Bezáráskor minden ideiglenes állapotot alaphelyzetbe teszünk.
  useEffect(() => {
    if (isOpen) return;
    setSheet(null);
    setToast(null);
    setFocusId(null);
    setNoteOpenId(null);
    setView('list');
    setRevealedVotes({});
    if (focusAlertId && onFocusHandled) onFocusHandled();
  }, [isOpen, focusAlertId, onFocusHandled]);

  // Helyzet csak akkor, ha a felhasználó korábban már engedélyezte: így nem ugrik fel kérdés.
  useEffect(() => {
    if (!isOpen || typeof navigator === 'undefined' || !navigator.geolocation) return undefined;
    let alive = true;
    (async () => {
      try {
        const st = await navigator.permissions?.query?.({ name: 'geolocation' });
        if (!alive || st?.state !== 'granted') return;
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (!alive) return;
            setUserPos([pos.coords.latitude, pos.coords.longitude]);
            posAtRef.current = Date.now();
          },
          () => {},
          { enableHighAccuracy: false, maximumAge: 300000, timeout: 8000 }
        );
      } catch {
        /* régebbi böngésző: marad kézi helyválasztás */
      }
    })();
    return () => {
      alive = false;
    };
  }, [isOpen]);

  useEffect(() => () => clearTimeout(toastTimerRef.current), []);

  const realAlerts = useMemo(() => {
    return (roadAlerts || [])
      .filter((a) => a && a.id !== 'default-ok')
      .sort((a, b) => {
        // Az elhalványult (nemrég lejárt) jelzések a friss jelzések után jönnek.
        if (Boolean(a.faded) !== Boolean(b.faded)) return a.faded ? 1 : -1;
        const sevDiff = (SEVERITY_RANK[b.status_level] || 1) - (SEVERITY_RANK[a.status_level] || 1);
        if (sevDiff !== 0) return sevDiff;
        const confDiff = (b.confirm_count || 1) - (a.confirm_count || 1);
        if (confDiff !== 0) return confDiff;
        return new Date(b.last_confirmed_at || b.created_at) - new Date(a.last_confirmed_at || a.created_at);
      });
  }, [roadAlerts]);

  // Csempék: kategóriánként a legsúlyosabb élő jelzés.
  const tiles = useMemo(
    () =>
      RADAR_CATEGORIES.map((c) => {
        const list = realAlerts.filter((a) => (a.category || 'traffic') === c.id);
        return { cat: c, top: list[0] || null, extra: Math.max(0, list.length - 1) };
      }),
    [realAlerts]
  );

  // Értesítésből érkezve a megfelelő jelzéshez ugrunk.
  useEffect(() => {
    if (!isOpen || !focusAlertId) return;
    if (!realAlerts.some((a) => a.id === focusAlertId)) return;
    setView('list');
    setFocusId(focusAlertId);
    setTimeout(() => {
      const el = document.getElementById(`radar-card-${focusAlertId}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
    if (onFocusHandled) onFocusHandled();
  }, [isOpen, focusAlertId, realAlerts, onFocusHandled]);

  const handleMapSelect = useCallback((id) => {
    setView('list');
    setFocusId(id);
    setTimeout(() => {
      const el = document.getElementById(`radar-card-${id}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  }, []);

  if (!isOpen) return null;

  const isMine = (al) => Boolean(currentUserId && al.reporter_id === currentUserId);

  const showToast = (next) => {
    clearTimeout(toastTimerRef.current);
    setToast(next);
    toastTimerRef.current = setTimeout(() => setToast(null), 6000);
  };

  const choosePlace = (z) => {
    setPlace(z);
    try {
      window.localStorage.setItem(PLACE_STORAGE_KEY, z);
    } catch {
      /* privát módban nem baj */
    }
  };

  // A „Mit látsz?” lap: csak a négy csempe. A helyet a háttérben már most elkérjük, hogy a koppintás gyors legyen.
  const openQuick = () => {
    setSheet('quick');
    if (userPos && Date.now() - posAtRef.current < 120000) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserPos([pos.coords.latitude, pos.coords.longitude]);
        posAtRef.current = Date.now();
      },
      () => {},
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 60000 }
    );
  };

  const isFar = (al) => {
    if (!userPos) return false;
    return distanceKm(userPos, RADAR_ZONE_COORDS[al.zone]) > FAR_KM;
  };

  const focusCard = (id) => {
    setView('list');
    setFocusId(id);
    setTimeout(() => {
      const el = document.getElementById(`radar-card-${id}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 40);
  };

  // Durva kerekítés (kb. 400 m), hogy a jelzés ne mutassa meg, melyik utcában van a jelző
  const roundCoarse = (p) => (p ? [Math.round(p[0] / 0.004) * 0.004, Math.round(p[1] / 0.004) * 0.004] : null);

  // Egy ponthoz a téma legközelebbi városrésze (2,5 km-en belül)
  const zoneInCategory = (cat, p) => {
    if (cat === 'traffic') return nearestTrafficZone(p);
    let best = null;
    let bestD = Infinity;
    for (const z of RADAR_CATEGORY_MAP[cat]?.zones || []) {
      const c = RADAR_ZONE_COORDS[z];
      if (!c) continue;
      const d = distanceKm(p, c);
      if (d < bestD) {
        bestD = d;
        best = z;
      }
    }
    return bestD <= 2.5 ? best : null;
  };

  // Ha a telefon nem tudja a helyet: a legutóbb kézzel választott hely, különben a profil városrésze
  const fallbackZone = (cat = 'traffic') => {
    const zones = RADAR_CATEGORY_MAP[cat]?.zones || TRAFFIC_ZONES;
    if (place && zones.includes(place)) return place;
    const z = SZENTENDRE_ZONES.find((x) => x.name === userZone);
    const t = z ? zoneInCategory(cat, [z.lat, z.lng]) : null;
    return t || zones.find((x) => x.startsWith('Belváros')) || zones[0];
  };

  const resolveQuickPlace = (cat = 'traffic') =>
    new Promise((resolve) => {
      const fallback = () => resolve({ zone: fallbackZone(cat), coords: null });
      const applyPos = (p) => {
        const z = zoneInCategory(cat, p);
        if (z) resolve({ zone: z, coords: roundCoarse(p) });
        else fallback();
      };
      if (userPos && Date.now() - posAtRef.current < 120000) {
        applyPos(userPos);
        return;
      }
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        fallback();
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const p = [pos.coords.latitude, pos.coords.longitude];
          setUserPos(p);
          posAtRef.current = Date.now();
          applyPos(p);
        },
        fallback,
        { enableHighAccuracy: true, timeout: 6000, maximumAge: 60000 }
      );
    });

  // Egy koppintás: a hely a telefonból jön, nem kérdezünk. overrideZone csak a „Hely módosítása” után.
  const handleQuick = async (q, overrideZone = null) => {
    if (submitting) return;
    setSubmitting(true);
    setSendingId(q.id);
    let zone = q.fixedZone || overrideZone;
    let coords = null;
    if (!zone) {
      const found = await resolveQuickPlace(q.category);
      zone = found.zone;
      coords = found.coords;
    }
    const res = await onSubmitCityAlert(
      { category: q.category, zone, level: q.level, message: q.text },
      { silent: true, coords }
    );
    setSubmitting(false);
    setSendingId(null);
    if (!res) return;
    if (overrideZone) choosePlace(overrideZone);
    setSheet(null);
    setWhereFor(null);
    const created = res?.action !== 'merged';
    const n = Number(res?.confirm_count) || 1;
    showToast({
      text: created
        ? `Elküldve: ${q.label}, ${zone}. Köszi, hogy szóltál!`
        : `Megerősítetted: ${q.label}, ${zone}. Már ${n} szomszéd jelezte.`,
      alertId: created ? res?.alert_id : null,
      reopenPlace: created && !q.fixedZone && q.category === 'traffic',
      quick: q
    });
    if (res?.alert_id) setFocusId(res.alert_id);
  };

  const handleUndo = async (reopenPlace) => {
    const id = toast?.alertId;
    const q = toast?.quick || null;
    clearTimeout(toastTimerRef.current);
    setToast(null);
    if (!id) return;
    await onDeleteRoadAlert(id);
    if (reopenPlace && q) {
      setWhereFor(q);
      setSheet('where');
    }
  };

  const handleNoteSubmit = async (alertId) => {
    const clean = noteText.trim();
    if (clean.length < 3 || submitting) return;
    setSubmitting(true);
    const ok = await onVoteCityAlert(alertId, 'confirm', clean);
    setSubmitting(false);
    if (ok) {
      setNoteText('');
      setNoteOpenId(null);
    }
  };

  const toggleNote = (id) => {
    setNoteOpenId(noteOpenId === id ? null : id);
    setNoteText('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Szentendre most – Városi Radar"
      style={vpStyle || undefined}
      className="fixed inset-x-0 top-0 h-[100dvh] bg-black/50 z-50 flex items-end sm:items-center justify-center pt-[calc(env(safe-area-inset-top)+0.75rem)] px-0 pb-0 sm:p-4"
    >
      <ScrollLock />
      <div
        className={`relative bg-limestone w-full max-w-md rounded-t-3xl sm:rounded-3xl px-4 sm:px-5 pt-4 sm:pt-5 pb-0 shadow-2xl max-h-full flex flex-col overflow-hidden box-border ${
          // A „Mit látsz?” lap az ablakon belül nyílik: üres Radarnál se legyen kisebb nála, ne kelljen görgetni
          sheet ? 'min-h-[min(40rem,100%)]' : ''
        }`}
      >
        <div className="flex justify-between items-start gap-2 pb-3 shrink-0">
          <div>
            <h3 className="font-display font-extrabold text-xl text-[#18261F] leading-tight">
              Szentendre most
            </h3>

          </div>
          <button
            type="button"
            aria-label="Ablak bezárása"
            onClick={onClose}
            className="text-sm font-bold text-[#5C6B62] px-2 py-1 shrink-0"
          >
            Bezárás ✕
          </button>
        </div>

        <div
          ref={scrollAreaRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-3 pb-28"
        >
          {/* Csempe csak ott, ahol van jelzés, és csak ha legalább két témában van:
              egyetlen jelzésnél a csempe ugyanazt mondaná, mint alatta a kártya */}
          {tiles.filter((t) => t.top).length >= 2 && (
          <div className="grid grid-cols-2 gap-2">
            {tiles.filter((t) => t.top).map(({ cat, top, extra }) => {
              const style = !top
                ? LEVEL_STYLE.none
                : top.faded
                ? LEVEL_STYLE.faded
                : LEVEL_STYLE[top.status_level] || LEVEL_STYLE.warn;
              const n = top ? Math.max(1, Number(top.confirm_count) || 1) : 0;
              const Tag = top ? 'button' : 'div';
              return (
                <Tag
                  key={cat.id}
                  {...(top ? { type: 'button', onClick: () => focusCard(top.id) } : {})}
                  className={`text-left rounded-2xl p-3 min-h-[5.25rem] ${style.tile} ${top ? 'active:scale-[0.98] transition' : ''}`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#3F4B44]">
                    <span className={`w-2 h-2 rounded-full ${style.dot}`} />
                    {cat.shortLabel}
                  </div>
                  <div className="font-bold text-sm text-[#18261F] mt-1 leading-snug line-clamp-2">
                    {top ? `${top.faded ? 'Nemrég · ' : ''}${top.zone}: ${top.message}` : 'Nincs friss jelzés'}
                  </div>
                  <div className="text-xs text-[#5C6B62] mt-0.5">
                    {top
                      ? top.faded
                        ? `${minutesAgo(top.last_confirmed_at || top.created_at)} jelezték · még így van?`
                        : `${n} szomszéd · ${minutesAgo(top.last_confirmed_at || top.created_at)}${extra ? ` · +${extra}` : ''}`
                      : 'Senki nem szólt az elmúlt órában'}
                  </div>
                </Tag>
              );
            })}
          </div>
          )}

          {realAlerts.length > 0 && (
          <div className="grid grid-cols-2 gap-1 bg-[#EFEBE3] p-1 rounded-full text-sm font-bold">
            {[
              ['list', `Lista${realAlerts.length ? ` (${realAlerts.length})` : ''}`],
              ['map', 'Térkép']
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`min-h-[40px] rounded-full transition ${view === id ? 'bg-pilis text-white' : 'text-[#5C6B62]'}`}
              >
                {label}
              </button>
            ))}
          </div>
          )}

          {view === 'map' && realAlerts.length > 0 ? (
            <Suspense
              fallback={<div className="h-80 rounded-2xl bg-[#EAE5DC] animate-pulse" />}
            >
              <RadarMap alerts={realAlerts} userPos={userPos} onSelect={handleMapSelect} />
            </Suspense>
          ) : realAlerts.length === 0 ? (
            <div className="bg-white rounded-2xl px-4 py-6 text-center">
              <div className="text-2xl" aria-hidden="true">🌤️</div>
              <div className="font-bold text-[#18261F] mt-1">Csend van a környéken</div>
              <div className="text-sm text-[#5C6B62] mt-0.5">Az elmúlt órában senki nem jelzett gondot.</div>
            </div>
          ) : (
            realAlerts.map((al) => {
              const faded = Boolean(al.faded);
              const style = faded ? LEVEL_STYLE.faded : LEVEL_STYLE[al.status_level] || LEVEL_STYLE.warn;
              const catInfo = RADAR_CATEGORY_MAP[al.category] || RADAR_CATEGORIES[0];
              const myVote = myAlertVotes?.[al.id];
              const confirms = Math.max(1, Number(al.confirm_count) || 1);
              const clears = Number(al.clear_count) || 0;
              const updates = Array.isArray(al.updates) ? al.updates.slice(-3) : [];
              const mine = isMine(al);
              const fresh = freshness(al);
              const focused = focusId === al.id;

              return (
                <div
                  key={al.id}
                  id={`radar-card-${al.id}`}
                  className={`${faded ? 'bg-stone-50' : 'bg-white'} rounded-2xl p-3.5 text-xs space-y-2 transition-shadow ${
                    focused ? 'ring-2 ring-pilis/40' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={`text-xs font-extrabold px-2 py-0.5 rounded-full ${style.tag}`}>
                        {faded ? 'Nemrég' : al.status_level === 'ok' ? 'Rendben' : catInfo.shortLabel}
                      </span>
                      <span className="text-[0.75rem] font-bold text-[#18261F] truncate">{al.zone}</span>
                    </div>
                    <span className="text-xs text-[#5C6B62] shrink-0">
                      {minutesAgo(al.last_confirmed_at || al.created_at)}
                    </span>
                  </div>

                  <div className={`font-bold text-sm leading-snug break-words ${faded ? 'text-[#5C6B62]' : 'text-[#18261F]'}`}>
                    {al.message}
                  </div>

                  <div className="text-xs text-[#5C6B62]">
                    {mine
                      ? confirms > 1
                        ? `Te jelezted · ${confirms - 1} szomszéd megerősítette`
                        : 'Te jelezted'
                      : confirms >= 3
                      ? `✓ ${confirms} szomszéd jelezte`
                      : `${al.author_name || 'Helyi lakos'} jelezte${confirms > 1 ? ` · +${confirms - 1} megerősítés` : ''}`}
                    {clears > 0 && ` · ${clears} szerint megoldódott`}
                  </div>

                  {faded ? (
                    <div className="text-xs font-semibold text-stone-600 bg-stone-100 rounded-lg px-2 py-1">
                      {minutesAgo(al.last_confirmed_at || al.created_at)} erősítette meg utoljára valaki. Lehet, hogy már
                      rendben van, de az is lehet, hogy csak senki nem szólt.
                    </div>
                  ) : (
                    <div className="h-1 rounded-full bg-limestone overflow-hidden" aria-hidden="true">
                      <div className={`h-full rounded-full ${style.dot}`} style={{ width: `${Math.round(fresh * 100)}%` }} />
                    </div>
                  )}

                  {updates.length > 0 && (
                    <div className="bg-[#F5F2EB] rounded-xl p-2.5 space-y-1">
                      {updates.map((u, idx) => (
                        <div key={idx} className="text-xs text-[#2A3A31] leading-snug">
                          <span className="font-bold text-[#5C6B62] mr-1.5">{formatShortTime(u.at)}</span>
                          <span>{u.text}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {al.status_level !== 'ok' &&
                    (faded ? (
                      // Elhalványult jelzésnél mindenki (a bejelentő is) egy koppintással dönthet.
                      <div className="pt-0.5 space-y-1.5">
                        <span className="text-[0.75rem] font-bold text-[#3F5A4C]">Arra jársz? Még így van?</span>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => onVoteCityAlert(al.id, 'confirm')}
                            className="text-xs font-bold min-h-[40px] rounded-full bg-[#EFEBE3] text-[#18261F]"
                          >
                            Még így van
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => onVoteCityAlert(al.id, 'clear')}
                            className="text-xs font-bold min-h-[40px] rounded-full bg-[#EFEBE3] text-[#18261F]"
                          >
                            Megoldódott
                          </button>
                        </div>
                      </div>
                    ) : mine ? (
                      <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => toggleNote(al.id)}
                          className="text-xs font-bold min-h-[40px] rounded-full bg-[#EFEBE3] text-[#18261F]"
                        >
                          Frissítem
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => onVoteCityAlert(al.id, 'clear')}
                          className="text-xs font-bold min-h-[40px] rounded-full bg-pilis-soft text-pilis"
                        >
                          Megoldódott, lezárom
                        </button>
                      </div>
                    ) : isFar(al) && !revealedVotes[al.id] ? (
                      <div className="pt-0.5 flex items-center justify-between gap-2 text-xs text-[#5C6B62]">
                        <span>Messze vagy innen, a szomszédok frissítik.</span>
                        <button
                          type="button"
                          onClick={() => setRevealedVotes((r) => ({ ...r, [al.id]: true }))}
                          className="font-bold text-pilis underline underline-offset-2 shrink-0"
                        >
                          Arra jártam
                        </button>
                      </div>
                    ) : (
                      <div className="pt-0.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[0.75rem] font-bold text-[#3F5A4C]">Arra jársz? Még így van?</span>
                          <button
                            type="button"
                            onClick={() => toggleNote(al.id)}
                            className="text-xs font-bold text-[#5C6B62] underline underline-offset-2"
                          >
                            Hozzáírok
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => onVoteCityAlert(al.id, 'confirm')}
                            className={`text-xs font-bold min-h-[40px] rounded-full transition ${
                              myVote === 'confirm' ? 'bg-pilis text-white' : 'bg-[#EFEBE3] text-[#18261F]'
                            }`}
                          >
                            {myVote === 'confirm' ? 'Még így van ✓' : 'Még így van'}
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => onVoteCityAlert(al.id, 'clear')}
                            className={`text-xs font-bold min-h-[40px] rounded-full transition ${
                              myVote === 'clear' ? 'bg-pilis text-white' : 'bg-[#EFEBE3] text-[#18261F]'
                            }`}
                          >
                            {myVote === 'clear' ? 'Megoldódott ✓' : 'Megoldódott'}
                          </button>
                        </div>
                      </div>
                    ))}

                  {noteOpenId === al.id && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleNoteSubmit(al.id);
                      }}
                      className="flex items-center gap-1.5 pt-1"
                    >
                      <input
                        type="text"
                        value={noteText}
                        onFocus={(e) => scrollFocusedInput(e.target)}
                        onChange={(e) => setNoteText(e.target.value)}
                        placeholder="Rövid frissítés (pl. OMV-től 30 perc)"
                        className="flex-1 min-w-0 bg-limestone rounded-xl px-2.5 py-1.5 text-base focus:outline-none focus:border-pilis"
                      />
                      <button
                        type="submit"
                        disabled={submitting}
                        className="bg-pilis text-white font-bold text-xs px-3 py-2 rounded-xl shrink-0"
                      >
                        Küld
                      </button>
                    </form>
                  )}
                </div>
              );
            })
          )}

          <button
            type="button"
            onClick={() => setShowPushGuide(true)}
            className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl bg-white text-left text-xs"
          >
            <span className="font-bold text-[#18261F]">
              {pushActive && radarCatCount > 0
                ? `🔔 Radar-értesítések bekapcsolva (${radarCatCount} téma)`
                : '🔔 Kérj értesítést, ha baj van az utadon'}
            </span>
            <span className="shrink-0 text-xs font-bold text-pilis">
              {pushActive && radarCatCount > 0 ? 'Módosítás ›' : 'Beállítás ›'}
            </span>
          </button>
        </div>

        {toast && (
          <div className="absolute left-3 right-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-20 bg-[#18261F] text-white rounded-2xl px-3.5 py-3 shadow-xl text-xs">
            <div className="font-semibold leading-snug">{toast.text}</div>
            {toast.alertId && (
              <div className="flex gap-3 mt-2">
                <button type="button" onClick={() => handleUndo(false)} className="font-bold text-[#F5C9B8]">
                  Visszavonás
                </button>
                {toast.reopenPlace && (
                  <button type="button" onClick={() => handleUndo(true)} className="font-bold text-white/80">
                    Hely módosítása
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <div className="absolute left-0 right-0 bottom-0 z-10 px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] bg-gradient-to-t from-limestone via-limestone to-transparent">
          <button
            type="button"
            onClick={openQuick}
            className="w-full bg-terracotta text-white font-display font-extrabold text-base py-3.5 rounded-2xl shadow-lg active:scale-[0.98] transition"
          >
            Mit látsz? Szólj egy koppintással
          </button>
        </div>

        {sheet && (
          <div className="absolute inset-0 z-30 bg-black/35 flex items-end" onClick={() => setSheet(null)}>
            <div
              className="w-full bg-white rounded-t-3xl px-4 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-h-[90%] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {sheet === 'quick' ? (
                <>
                  <div className="flex items-center justify-between">
                    <h4 className="font-display font-extrabold text-lg text-[#18261F]">Mit látsz?</h4>
                    <button
                      type="button"
                      aria-label="Bezárás"
                      onClick={() => setSheet(null)}
                      className="w-10 h-10 grid place-items-center rounded-full text-[#5C6B62] hover:bg-[#F5F2EB]"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 mt-2">
                    {QUICK_ACTIONS.map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        disabled={submitting}
                        onClick={() => handleQuick(q)}
                        className="text-left rounded-2xl p-3.5 min-h-[5.5rem] bg-[#F5F2EB] text-[#18261F] flex flex-col justify-between transition active:scale-[0.97] disabled:opacity-60"
                      >
                        <span className="text-2xl leading-none" aria-hidden="true">
                          {q.icon}
                        </span>
                        <span className="font-display font-extrabold text-base">
                          {sendingId === q.id ? 'Küldés…' : q.label}
                        </span>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSheet('other')}
                    className="w-full mt-3 text-sm font-semibold text-[#5C6B62] py-2"
                  >
                    Más (lezárás, áram, víz…)
                  </button>
                  <p className="text-xs text-[#9AA59E] mt-1 text-center">Egy koppintás, és már küldjük. 6 mp-ig visszavonhatod.</p>
                </>
              ) : sheet === 'where' && whereFor ? (
                <>
                  <div className="flex items-center justify-between">
                    <h4 className="font-display font-extrabold text-lg text-[#18261F]">
                      {whereFor.icon} {whereFor.label}, hol?
                    </h4>
                    <button
                      type="button"
                      aria-label="Bezárás"
                      onClick={() => {
                        setSheet(null);
                        setWhereFor(null);
                      }}
                      className="w-10 h-10 grid place-items-center rounded-full text-[#5C6B62] hover:bg-[#F5F2EB]"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {TRAFFIC_ZONES.map((z) => (
                      <button
                        key={z}
                        type="button"
                        disabled={submitting}
                        onClick={() => handleQuick(whereFor, z)}
                        className="text-sm font-semibold px-4 min-h-[40px] rounded-full bg-[#EFEBE3] text-[#18261F] disabled:opacity-60"
                      >
                        {z}
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-[#9AA59E] mt-3 text-center">Egy koppintás, és már küldjük.</p>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <button type="button" onClick={() => setSheet('quick')} className="text-sm font-bold text-pilis min-h-[40px]">
                      ‹ Vissza
                    </button>
                    <button
                      type="button"
                      aria-label="Bezárás"
                      onClick={() => setSheet(null)}
                      className="w-10 h-10 grid place-items-center rounded-full text-[#5C6B62] hover:bg-[#F5F2EB]"
                    >
                      ✕
                    </button>
                  </div>
                  <h4 className="font-display font-extrabold text-lg text-[#18261F]">Mi történt?</h4>
                  <ul className="mt-2 bg-[#F5F2EB] rounded-2xl divide-y divide-[#ECE7DC] overflow-hidden">
                    {OTHER_ACTIONS.map((q) => (
                      <li key={q.id}>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => handleQuick(q)}
                          className="w-full flex items-center gap-3 px-4 min-h-[48px] text-left text-sm font-semibold text-[#18261F] transition [@media(hover:hover)]:hover:bg-[#EFEBE3] active:bg-[#EAE5DC] disabled:opacity-60"
                        >
                          <span className="text-lg w-6 text-center" aria-hidden="true">
                            {q.icon}
                          </span>
                          {sendingId === q.id ? 'Küldés…' : q.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = formText.trim();
                      if (clean.length < 4) return;
                      handleQuick({ id: 'egyeb', label: 'Jelzés', icon: '📣', category: 'local', level: 'warn', text: clean }).then(
                        () => setFormText('')
                      );
                    }}
                    className="mt-3 flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={formText}
                      onChange={(e) => setFormText(e.target.value)}
                      placeholder="Valami más? Írd ide röviden"
                      aria-label="Egyéb jelzés"
                      className="flex-1 min-w-0 bg-[#EFEBE3] rounded-full px-4 min-h-[44px] text-base focus:outline-none focus:ring-2 focus:ring-pilis/30"
                    />
                    {formText.trim().length >= 4 && (
                      <button
                        type="submit"
                        disabled={submitting}
                        className="shrink-0 bg-pilis text-white font-bold text-sm px-4 min-h-[44px] rounded-full disabled:opacity-60"
                      >
                        {sendingId === 'egyeb' ? '…' : 'Küldés'}
                      </button>
                    )}
                  </form>
                  <p className="text-xs text-[#9AA59E] mt-3 text-center">Egy koppintás, és már küldjük. 6 mp-ig visszavonhatod.</p>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <InstallPushGuideModal
        isOpen={showPushGuide}
        onClose={() => setShowPushGuide(false)}
        supabase={supabase}
        currentUserId={currentUserId}
        onNeedAuth={onNeedAuth}
        showNotice={showNotice}
        onStatusChange={setPushActive}
        initialFocus="radar"
      />
    </div>
  );
}
