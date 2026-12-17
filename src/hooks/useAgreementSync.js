import { useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase.js';

function isUuid(val) {
  return (
    typeof val === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
  );
}

// A sofőr helyzete élő üzenetként (Broadcast) is jön, ami frissebb lehet az adatbázisnál.
// Összefésüléskor a frissebb helyzet marad meg, hogy a térkép ne ugráljon vissza.
function mergeAgreement(prev, next) {
  if (!prev) return next;
  const merged = { ...prev, ...next };
  const prevAt = prev.driver_updated_at ? Date.parse(prev.driver_updated_at) : 0;
  const nextAt = next?.driver_updated_at ? Date.parse(next.driver_updated_at) : 0;
  if (prevAt > nextAt && next?.driver_lat !== null) {
    merged.driver_lat = prev.driver_lat;
    merged.driver_lng = prev.driver_lng;
    merged.driver_updated_at = prev.driver_updated_at;
  }
  return merged;
}

// Csevegés-szinkron: ha az élő kapcsolat működik, csak ritkán kérdezünk rá tartaléknak.
const POLL_MS_REALTIME_OK = 20000;
const POLL_MS_FALLBACK = 5000;
// A sofőr helyzete 4 mp-enként élő üzenetként megy, az adatbázisba csak percenként írjuk
// (annak, aki később nyitja meg a csevegést, és tartaléknak).
const GPS_BROADCAST_MS = 4000;
const GPS_DB_WRITE_MS = 60000;

export function useAgreementSync(agreement, currentUserId) {
  const [messages, setMessages] = useState([]);
  const [liveAgr, setLiveAgr] = useState(agreement || null);
  const [gpsErrorMsg, setGpsErrorMsg] = useState(null);
  const [gpsActive, setGpsActive] = useState(false);
  const [partnerReadAt, setPartnerReadAt] = useState(null);
  const watchIdRef = useRef(null);
  const channelRef = useRef(null);

  const isLiveDbAgreement = Boolean(supabase && isUuid(agreement?.id));
  const isHelper = liveAgr?.helper_id === currentUserId;
  const isRideAgreement = Boolean(liveAgr?.ride_id);
  const status = liveAgr?.status || 'chatting';

  useEffect(() => {
    setLiveAgr(agreement || null);
    setGpsErrorMsg(null);
    setPartnerReadAt(null);
    if (!agreement?.id || !supabase || !isUuid(agreement.id)) {
      setMessages([]);
      return;
    }

    let mounted = true;
    // Az utolsó üzenet ideje, amit már olvasottnak jelöltünk, hogy ne írjunk feleslegesen.
    let lastMarkedAt = null;

    // "Olvasva" jelzés: ha a beszélgetés látszik, elmentjük, hogy megnéztük.
    // Ha a tábla még nincs létrehozva, a hiba csendben elnyelődik.
    const markReadIfVisible = async (msgs) => {
      if (!currentUserId) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const latest = msgs && msgs.length ? msgs[msgs.length - 1].created_at : 'open';
      if (lastMarkedAt === latest) return;
      lastMarkedAt = latest;
      try {
        await supabase
          .from('agreement_reads')
          .upsert(
            { agreement_id: agreement.id, user_id: currentUserId },
            { onConflict: 'agreement_id,user_id' }
          );
      } catch {
        // nem kritikus
      }
    };
    let isTerminal = ['completed', 'cancelled'].includes(agreement.status);
    let syncing = false;
    let realtimeOk = false;
    let lastSyncAt = 0;

    const syncAgreementState = async () => {
      if (!mounted || syncing) return;
      syncing = true;
      lastSyncAt = Date.now();
      try {
        const [{ data: msgData }, { data: agrData }] = await Promise.all([
          supabase
            .from('messages')
            .select('*')
            .eq('agreement_id', agreement.id)
            .order('created_at', { ascending: true }),
          supabase
            .from('agreements')
            .select('*')
            .eq('id', agreement.id)
            .maybeSingle()
        ]);
        if (!mounted) return;
        if (msgData) {
          setMessages(msgData);
          markReadIfVisible(msgData);
        }
        if (currentUserId) {
          const { data: readRows } = await supabase
            .from('agreement_reads')
            .select('user_id,last_read_at')
            .eq('agreement_id', agreement.id)
            .neq('user_id', currentUserId);
          if (mounted && Array.isArray(readRows)) {
            setPartnerReadAt(readRows[0]?.last_read_at || null);
          }
        }
        if (agrData) {
          isTerminal = ['completed', 'cancelled'].includes(agrData.status);
          setLiveAgr((prev) => mergeAgreement(prev, agrData));
        }
      } finally {
        syncing = false;
      }
    };

    syncAgreementState();

    const channel = supabase
      .channel(`agr-chat-${agreement.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `agreement_id=eq.${agreement.id}`
        },
        (payload) => {
          if (!mounted || !payload.new) return;
          setMessages((prev) =>
            prev.some((m) => m.id === payload.new.id) ? prev : [...prev, payload.new]
          );
          if (payload.new.sender_id !== currentUserId) markReadIfVisible([payload.new]);
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: `agreement_id=eq.${agreement.id}`
        },
        (payload) => {
          if (!mounted || !payload.new) return;
          setMessages((prev) =>
            prev.map((m) => (m.id === payload.new.id ? { ...m, ...payload.new } : m))
          );
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'agreements',
          filter: `id=eq.${agreement.id}`
        },
        (payload) => {
          if (!mounted || !payload.new) return;
          isTerminal = ['completed', 'cancelled'].includes(payload.new.status);
          setLiveAgr((prev) => mergeAgreement(prev, payload.new));
        }
      )
      // "Olvasva" azonnal: ha a másik fél megnyitja a csevegést, élőben jön a jelzés.
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'agreement_reads',
          filter: `agreement_id=eq.${agreement.id}`
        },
        (payload) => {
          const row = payload.new;
          if (!mounted || !row || row.user_id === currentUserId) return;
          setPartnerReadAt(row.last_read_at || null);
        }
      )
      .on('broadcast', { event: 'driver_pos' }, ({ payload }) => {
        if (!mounted || !payload) return;
        const lat = Number(payload.lat);
        const lng = Number(payload.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        setLiveAgr((prev) =>
          prev
            ? {
                ...prev,
                driver_lat: lat,
                driver_lng: lng,
                driver_updated_at: payload.at || new Date().toISOString()
              }
            : prev
        );
      })
      .subscribe((subStatus) => {
        if (subStatus === 'SUBSCRIBED') {
          realtimeOk = true;
          syncAgreementState();
        } else if (subStatus === 'CHANNEL_ERROR' || subStatus === 'TIMED_OUT' || subStatus === 'CLOSED') {
          realtimeOk = false;
        }
      });
    channelRef.current = channel;

    const handleResume = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        syncAgreementState();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleResume);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleResume);
      window.addEventListener('pageshow', handleResume);
      window.addEventListener('online', handleResume);
    }

    // Tartalék-lekérdezés: élő kapcsolat mellett 20 mp-enként, nélküle 5 mp-enként.
    const pollTimer = setInterval(() => {
      if (isTerminal) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const gap = realtimeOk ? POLL_MS_REALTIME_OK : POLL_MS_FALLBACK;
      if (Date.now() - lastSyncAt < gap - 500) return;
      syncAgreementState();
    }, POLL_MS_FALLBACK);

    return () => {
      mounted = false;
      clearInterval(pollTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleResume);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleResume);
        window.removeEventListener('pageshow', handleResume);
        window.removeEventListener('online', handleResume);
      }
      if (channelRef.current === channel) channelRef.current = null;
      supabase.removeChannel(channel);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a feliratkozás csak másik megállapodás megnyitásakor épül újra
  }, [agreement?.id]);

  useEffect(() => {
    if (!isLiveDbAgreement || !isRideAgreement || status !== 'started' || !isHelper) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setGpsActive(false);
      return;
    }

    if (!navigator.geolocation) {
      setGpsErrorMsg('A böngésződ nem támogatja a GPS-helyzetmegosztást.');
      return;
    }

    setGpsActive(true);
    let lastSentAt = 0;
    let lastDbAt = 0;

    watchIdRef.current = navigator.geolocation.watchPosition(
      async (pos) => {
        const now = Date.now();
        if (now - lastSentAt < GPS_BROADCAST_MS) return;
        lastSentAt = now;
        const { latitude: lat, longitude: lng } = pos.coords;
        const at = new Date(now).toISOString();
        setGpsErrorMsg(null);
        // A sofőr saját képernyője is azonnal frissül (az élő üzenetet ő maga nem kapja vissza).
        setLiveAgr((prev) => (prev ? { ...prev, driver_lat: lat, driver_lng: lng, driver_updated_at: at } : prev));
        // Élő üzenet az utasnak: nem kerül az adatbázisba, így a többi felhasználót nem terheli.
        const ch = channelRef.current;
        if (ch) {
          ch.send({ type: 'broadcast', event: 'driver_pos', payload: { lat, lng, at } }).catch(() => {});
        }
        // Az adatbázisba csak percenként (és az első helyzetnél azonnal).
        if (!ch || now - lastDbAt >= GPS_DB_WRITE_MS) {
          lastDbAt = now;
          await supabase
            .from('agreements')
            .update({ driver_lat: lat, driver_lng: lng, driver_updated_at: at })
            .eq('id', liveAgr.id);
        }
      },
      () => {
        setGpsErrorMsg('Engedélyezd a GPS-t, vagy küldd el a pozíciódat gombbal.');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );

    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setGpsActive(false);
    };
  }, [isLiveDbAgreement, isRideAgreement, status, isHelper, liveAgr?.id]);

  return {
    messages,
    setMessages,
    liveAgr,
    setLiveAgr,
    gpsErrorMsg,
    setGpsErrorMsg,
    gpsActive,
    isLiveDbAgreement,
    partnerReadAt
  };
}
