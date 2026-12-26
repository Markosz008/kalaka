import React, { useState, useEffect, useMemo, useRef, useCallback, Suspense } from 'react';
import {
  RADAR_CATEGORIES,
  RADAR_CATEGORY_MAP,
  RADAR_ZONE_COORDS,
  distanceKm,
  nearestTrafficZone,
  formatShortTime
} from '../constants/cityRadar.js';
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

const QUICK_TONES = {
  amber: 'bg-amber-50 text-amber-950 active:bg-amber-100',
  red: 'bg-red-50 text-red-950 active:bg-red-100',
  sky: 'bg-sky-50 text-sky-950 active:bg-sky-100'
};

const LEVEL_STYLE = {
  danger: { dot: 'bg-red-600', tag: 'bg-red-100 text-red-900', tile: 'bg-red-50 border-red-200', label: 'Áll' },
  warn: { dot: 'bg-amber-500', tag: 'bg-amber-100 text-amber-950', tile: 'bg-amber-50 border-amber-200', label: 'Lassú' },
  ok: { dot: 'bg-emerald-500', tag: 'bg-emerald-100 text-emerald-900', tile: 'bg-emerald-50 border-emerald-200', label: 'Rendben' },
  faded: { dot: 'bg-stone-400', tag: 'bg-stone-200 text-stone-700', tile: 'bg-stone-50 border-stone-300', label: 'Nemrég' },
  none: { dot: 'bg-stone-300', tag: 'bg-stone-100 text-stone-600', tile: 'bg-white border-[#DFD9CE]', label: '' }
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
  onFocusHandled
}) {
  const [sheet, setSheet] = useState(null); // null | 'quick' | 'other'
  const [place, setPlace] = useState(() => (typeof window === 'undefined' ? null : readStoredPlace()));
  const [placeOpen, setPlaceOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const [focusId, setFocusId] = useState(null);
  const [view, setView] = useState('list');
  const [userPos, setUserPos] = useState(null);
  const [placeFromGps, setPlaceFromGps] = useState(false);
  // A „Mit látsz?” lap helymeghatározása: idle | locating | ok | far | fail
  const [gps, setGps] = useState('idle');
  const posAtRef = useRef(0);
  const [revealedVotes, setRevealedVotes] = useState({});
  const [formCat, setFormCat] = useState('utility');
  const [formZone, setFormZone] = useState(RADAR_CATEGORY_MAP.utility.zones[0]);
  const [formLevel, setFormLevel] = useState('warn');
  const [formText, setFormText] = useState('');
  const [submitting, setSubmitting] = useState(false);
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
    setPlaceOpen(false);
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

  const formCategoryConfig = RADAR_CATEGORY_MAP[formCat] || RADAR_CATEGORIES[0];

  useEffect(() => {
    if (!formCategoryConfig.zones.includes(formZone)) {
      setFormZone(formCategoryConfig.zones[0]);
    }
  }, [formCat, formCategoryConfig, formZone]);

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

  const findActive = useCallback(
    (category, zone) =>
      realAlerts.find(
        (a) => !a.faded && (a.category || 'traffic') === category && a.zone === zone && a.status_level !== 'ok'
      ),
    [realAlerts]
  );

  // Csempék: kategóriánként a legsúlyosabb élő jelzés.
  const tiles = useMemo(
    () =>
      RADAR_CATEGORIES.map((c) => {
        const list = realAlerts.filter((a) => (a.category || 'traffic') === c.id);
        return { cat: c, top: list[0] || null, extra: Math.max(0, list.length - 1) };
      }),
    [realAlerts]
  );

  const formMatch = useMemo(() => findActive(formCat, formZone), [findActive, formCat, formZone]);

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
    setPlaceOpen(false);
    setPlaceFromGps(false);
    try {
      window.localStorage.setItem(PLACE_STORAGE_KEY, z);
    } catch {
      /* privát módban nem baj */
    }
  };

  // A jelzés helye a telefon helyzetéből jön; csak ha ez nem megy, kérünk kézi választást.
  const applyPosition = (p) => {
    const z = nearestTrafficZone(p);
    if (z) {
      setPlace(z);
      setPlaceFromGps(true);
      setPlaceOpen(false);
      setGps('ok');
    } else {
      setPlaceFromGps(false);
      setPlaceOpen(true);
      setGps('far');
    }
  };

  const locateMe = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGps('fail');
      setPlaceOpen(true);
      return;
    }
    setGps('locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p = [pos.coords.latitude, pos.coords.longitude];
        setUserPos(p);
        posAtRef.current = Date.now();
        applyPosition(p);
      },
      () => {
        setGps('fail');
        setPlaceFromGps(false);
        setPlaceOpen(true);
      },
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 30000 }
    );
  };

  const openQuick = () => {
    setSheet('quick');
    setPlaceOpen(false);
    if (userPos && Date.now() - posAtRef.current < 120000) {
      applyPosition(userPos);
    } else {
      locateMe();
    }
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

  const quickBlocked = (q) => !q.fixedZone && (gps === 'locating' || !place);

  const quickHint = (q) => {
    if (!q.fixedZone && gps === 'locating') return 'Keresem, hol vagy…';
    if (!q.fixedZone && !place) return '';
    const zone = q.fixedZone || place;
    const existing = findActive(q.category, zone);
    if (!existing) return 'Új jelzés';
    if (isMine(existing)) return 'Hozzáírjuk a jelzésedhez';
    const n = Math.max(1, Number(existing.confirm_count) || 1);
    return existing.message === q.text
      ? `Már ${n}-en jelezték · megerősíted`
      : 'Már van itt jelzés · hozzáírjuk';
  };

  const handleQuick = async (q) => {
    if (submitting || quickBlocked(q)) return;
    const zone = q.fixedZone || place;
    // Pontot csak akkor küldünk, ha a hely tényleg a telefon helyzetéből jött.
    const coords = !q.fixedZone && placeFromGps && userPos ? userPos : null;
    setSubmitting(true);
    const res = await onSubmitCityAlert(
      { category: q.category, zone, level: q.level, message: q.text },
      { silent: true, coords }
    );
    setSubmitting(false);
    if (!res) return;
    setSheet(null);
    setPlaceOpen(false);
    const created = res?.action !== 'merged';
    const n = Number(res?.confirm_count) || 1;
    showToast({
      text: created
        ? `Elküldve: ${q.label}, ${zone}. Köszi, hogy szóltál!`
        : `Megerősítetted: ${q.label}, ${zone}. Már ${n} szomszéd jelezte.`,
      alertId: created ? res?.alert_id : null,
      reopenPlace: created && !q.fixedZone
    });
    if (res?.alert_id) setFocusId(res.alert_id);
  };

  const handleUndo = async (reopenPlace) => {
    const id = toast?.alertId;
    clearTimeout(toastTimerRef.current);
    setToast(null);
    if (!id) return;
    await onDeleteRoadAlert(id);
    if (reopenPlace) {
      setSheet('quick');
      setPlaceFromGps(false);
      setPlaceOpen(true);
    }
  };

  const handleOtherSubmit = async () => {
    const clean = formText.trim();
    if (clean.length < 4 || submitting) return;
    setSubmitting(true);
    const res = await onSubmitCityAlert(
      { category: formCat, zone: formZone, level: formLevel, message: clean },
      { silent: true }
    );
    setSubmitting(false);
    if (!res) return;
    setFormText('');
    setSheet(null);
    showToast({
      text: res?.action === 'merged' ? 'Hozzáírtuk a meglévő jelzéshez ✓' : 'Jelzés elküldve, köszi! ✓',
      alertId: res?.action === 'merged' ? null : res?.alert_id,
      reopenPlace: false
    });
    if (res?.alert_id) setFocusId(res.alert_id);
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
            <p className="text-xs text-[#5C6B62]">
              Szomszédok jelzései forgalomról, HÉV-ről, közműről.
            </p>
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
          {tiles.some((t) => t.top) && (
          <div className="grid grid-cols-2 gap-2">
            {tiles.map(({ cat, top, extra }) => {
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
                  className={`text-left rounded-2xl border p-3 min-h-[5.25rem] ${style.tile} ${top ? 'active:scale-[0.98] transition' : ''}`}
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
                    focused ? 'border-2 border-pilis shadow-[0_0_0_4px_rgba(30,70,53,0.12)]' : 'border border-[#DFD9CE]'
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
                    <div className="bg-limestone/70 rounded-xl p-2 space-y-1 border border-[#E7E1D6]">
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
                            className="text-xs font-bold py-2 rounded-xl border bg-white text-[#18261F] border-[#DFD9CE]"
                          >
                            Még így van
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => onVoteCityAlert(al.id, 'clear')}
                            className="text-xs font-bold py-2 rounded-xl border bg-white text-[#18261F] border-[#DFD9CE]"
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
                          className="text-xs font-bold py-2 rounded-xl bg-limestone text-[#18261F]"
                        >
                          Frissítem
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => onVoteCityAlert(al.id, 'clear')}
                          className="text-xs font-bold py-2 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-900"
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
                            className={`text-xs font-bold py-2 rounded-xl border transition ${
                              myVote === 'confirm'
                                ? 'bg-pilis text-white border-pilis'
                                : 'bg-limestone text-[#18261F] border-[#DFD9CE]'
                            }`}
                          >
                            {myVote === 'confirm' ? 'Még így van ✓' : 'Még így van'}
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => onVoteCityAlert(al.id, 'clear')}
                            className={`text-xs font-bold py-2 rounded-xl border transition ${
                              myVote === 'clear'
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'bg-limestone text-[#18261F] border-[#DFD9CE]'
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
                    <button type="button" onClick={() => setSheet(null)} className="text-sm font-bold text-[#5C6B62] px-1">
                      ✕
                    </button>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 bg-limestone rounded-xl px-3 py-2">
                    <div className="text-xs text-[#5C6B62] min-w-0">
                      {gps === 'locating' ? (
                        <span className="font-semibold text-[#18261F]">📍 Keresem, hol vagy…</span>
                      ) : place ? (
                        <>
                          Itt jelzed: <span className="font-bold text-[#18261F]">{place}</span>
                          <div className="text-xs">
                            {placeFromGps
                              ? 'a telefonod helyzete alapján'
                              : gps === 'far'
                              ? 'most nem Szentendrén vagy, kézzel választva'
                              : gps === 'fail'
                              ? 'a helyzeted nem érhető el, kézzel választva'
                              : 'kézzel választva'}
                          </div>
                        </>
                      ) : (
                        <span className="font-semibold text-[#18261F]">
                          {gps === 'far' ? 'Most nem Szentendrén vagy. Hol láttad?' : 'Hol vagy?'}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {gps !== 'locating' && place && (
                        <button
                          type="button"
                          onClick={() => setPlaceOpen(!placeOpen)}
                          className="text-xs font-bold text-pilis underline underline-offset-2"
                        >
                          {placeOpen ? 'elrejt' : 'másik hely'}
                        </button>
                      )}
                      {!placeFromGps && gps !== 'locating' && (
                        <button
                          type="button"
                          onClick={locateMe}
                          className="text-xs font-bold px-2.5 py-1.5 rounded-full bg-pilis-soft text-pilis"
                        >
                          📍 Itt vagyok
                        </button>
                      )}
                    </div>
                  </div>
                  {placeOpen && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {TRAFFIC_ZONES.map((z) => (
                        <button
                          key={z}
                          type="button"
                          onClick={() => choosePlace(z)}
                          className={`text-xs font-semibold px-3.5 min-h-[36px] rounded-full ${
                            z === place ? 'bg-pilis text-white' : 'bg-[#EFEBE3] text-[#18261F]'
                          }`}
                        >
                          {z}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2 mt-3">
                    {QUICK_ACTIONS.map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        disabled={submitting || quickBlocked(q)}
                        onClick={() => handleQuick(q)}
                        className={`text-left rounded-2xl p-3 min-h-[5.5rem] transition active:scale-[0.97] disabled:opacity-50 ${QUICK_TONES[q.tone]}`}
                      >
                        <div className="text-xl leading-none">{q.icon}</div>
                        <div className="font-display font-extrabold text-base mt-1.5">{q.label}</div>
                        {quickHint(q) && (
                          <div className="text-xs font-semibold opacity-80 mt-0.5 leading-snug">{quickHint(q)}</div>
                        )}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSheet('other')}
                    className="w-full mt-2 text-sm font-bold py-3 rounded-2xl bg-limestone text-[#18261F]"
                  >
                    Más (lezárás, áram, víz…)
                  </button>
                  <p className="text-xs text-[#5C6B62] mt-2 text-center">
                    Egy koppintás és már küldjük is. 6 másodpercig visszavonhatod.
                  </p>
                </>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleOtherSubmit();
                  }}
                  className="space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <button type="button" onClick={() => setSheet('quick')} className="text-sm font-bold text-pilis">
                      ‹ Vissza
                    </button>
                    <span className="text-xs font-semibold text-[#5C6B62]">{formCategoryConfig.ttlLabel}</span>
                  </div>
                  <h4 className="font-display font-extrabold text-lg text-[#18261F]">Mi történt?</h4>

                  <div className="grid grid-cols-4 gap-1 bg-[#EFEBE3] p-1 rounded-full text-xs font-bold">
                    {RADAR_CATEGORIES.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setFormCat(c.id)}
                        className={`min-h-[36px] px-1 rounded-full transition truncate ${
                          formCat === c.id ? 'bg-pilis text-white' : 'text-[#5C6B62]'
                        }`}
                      >
                        {c.shortLabel}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {formCategoryConfig.zones.map((z) => (
                      <button
                        key={z}
                        type="button"
                        onClick={() => setFormZone(z)}
                        aria-pressed={formZone === z}
                        className={`text-xs font-semibold px-3.5 min-h-[36px] rounded-full transition ${
                          formZone === z ? 'bg-pilis text-white' : 'bg-[#EFEBE3] text-[#18261F]'
                        }`}
                      >
                        {z}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {formCategoryConfig.presets
                      .filter((p) => p.level !== 'ok')
                      .map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => {
                            setFormText(p.text);
                            setFormLevel(p.level);
                          }}
                          aria-pressed={formText === p.text}
                          className={`text-xs font-semibold px-3.5 min-h-[36px] rounded-full transition ${
                            formText === p.text ? 'bg-pilis text-white' : 'bg-[#EFEBE3] text-[#18261F]'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                  </div>

                  <input
                    type="text"
                    value={formText}
                    onChange={(e) => setFormText(e.target.value)}
                    placeholder="Pár szó elég (pl. kidőlt fa a Dózsa Gy. úton)"
                    className="w-full bg-[#EFEBE3] rounded-2xl px-4 py-3 text-base box-border focus:outline-none focus:ring-2 focus:ring-pilis/30"
                  />

                  <label className="flex items-center gap-2.5 text-sm text-[#18261F] cursor-pointer">
                    <input
                      type="checkbox"
                      className="w-5 h-5 rounded text-pilis focus:ring-pilis"
                      checked={formLevel === 'danger'}
                      onChange={(e) => setFormLevel(e.target.checked ? 'danger' : 'warn')}
                    />
                    Komoly, érdemes elkerülni
                  </label>

                  {formMatch && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl px-2.5 py-1.5 text-xs text-amber-950">
                      {isMine(formMatch)
                        ? 'Erről már te szóltál, ez frissítésként kerül a jelzésed alá.'
                        : 'Erről már szóltak, a tiédet hozzáírjuk.'}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || formText.trim().length < 4}
                    className="w-full bg-pilis disabled:opacity-50 text-white font-bold py-3 rounded-2xl text-sm"
                  >
                    {formMatch ? 'Hozzáírom' : 'Küldés'}
                  </button>
                </form>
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
