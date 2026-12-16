import { sendViaSes, escapeHtml as escapeMailHtml } from './evening-digest.js';

const te = new TextEncoder();

const ALLOWED_RADAR_ZONES = {
  traffic: [
    '11-es út',
    'Pismány / Sztaravoda',
    'Izbég / Bükkös',
    'Belváros / Dunakorzó',
    'Pannóniatelep / Papírgyár'
  ],
  transit: ['H5 HÉV', 'HÉV P+R parkoló', '878 / 879 busz', 'Volánbusz / 11-es'],
  utility: [
    'Pismány / Sztaravoda',
    'Izbég / Szarvashegy',
    'Belváros',
    'Püspökmajor',
    'Pannóniatelep / Tyúkosdűlő'
  ],
  local: ['Pismány', 'Belváros / Duna-part', 'Izbég / Bükkös', 'Püspökmajor', 'Pannóniatelep']
};

function isValidRadarZone(category, zone) {
  const zones = ALLOWED_RADAR_ZONES[category];
  return Array.isArray(zones) && zones.includes(zone);
}

const ALLOWED_PUSH_HOST_SUFFIXES = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'web.push.apple.com',
  '.push.apple.com',
  'updates.push.services.mozilla.com',
  '.push.services.mozilla.com',
  '.notify.windows.com',
  '.push.samsungosp.com'
];

function isAllowedPushEndpoint(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return ALLOWED_PUSH_HOST_SUFFIXES.some((s) =>
      s.startsWith('.') ? host.endsWith(s) : host === s
    );
  } catch {
    return false;
  }
}

function b64UrlEncode(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64ToBytes(str) {
  const clean = (str || '').replace(/-/g, '+').replace(/_/g, '/').trim();
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  const raw = atob(clean + pad);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function concatBytes(...arrays) {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hmacSha256(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, dataBytes);
  return new Uint8Array(sig);
}

async function buildVapidJwt(audience, subject, pubKeyB64, privKeyB64) {
  const pubBytes = b64ToBytes(pubKeyB64);
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: b64UrlEncode(pubBytes.slice(1, 33)),
    y: b64UrlEncode(pubBytes.slice(33, 65)),
    d: b64UrlEncode(b64ToBytes(privKeyB64)),
    ext: true
  };
  const signingKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const header = b64UrlEncode(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const claims = b64UrlEncode(te.encode(JSON.stringify({ aud: audience, exp, sub: subject })));
  const unsigned = `${header}.${claims}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signingKey, te.encode(unsigned))
  );
  return `${unsigned}.${b64UrlEncode(sig)}`;
}

async function encryptWebPushPayload(p256dhB64, authB64, payloadObj) {
  const uaPublic = b64ToBytes(p256dhB64);
  const authSecret = b64ToBytes(authB64);
  const plaintext = te.encode(JSON.stringify(payloadObj));

  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));
  const uaPubKey = await crypto.subtle.importKey(
    'raw',
    uaPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPubKey }, asKeyPair.privateKey, 256)
  );

  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(te.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1]));
  const ikm = await hmacSha256(prkKey, keyInfo);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmacSha256(salt, ikm);
  const cek = (await hmacSha256(prk, concatBytes(te.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmacSha256(prk, concatBytes(te.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);

  const cekKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const padded = concatBytes(plaintext, new Uint8Array([2]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, cekKey, padded)
  );

  const rsBytes = new Uint8Array([0, 0, 16, 0]);
  const idLen = new Uint8Array([asPublic.length]);
  return concatBytes(salt, rsBytes, idLen, asPublic, ciphertext);
}

async function sendSingleWebPush(sub, payloadObj, env) {
  if (!isAllowedPushEndpoint(sub.endpoint)) {
    return { ok: false, status: 400, host: 'blocked', endpoint: sub.endpoint };
  }
  const endpointUrl = new URL(sub.endpoint);
  const audience = `${endpointUrl.protocol}//${endpointUrl.host}`;
  const jwt = await buildVapidJwt(
    audience,
    env.VAPID_SUBJECT || 'mailto:info@kalaka-szentendre.hu',
    env.VAPID_PUBLIC_KEY,
    env.VAPID_PRIVATE_KEY
  );
  const body = await encryptWebPushPayload(sub.p256dh, sub.auth, payloadObj);
  const pubKeyUrl = b64UrlEncode(b64ToBytes(env.VAPID_PUBLIC_KEY));

  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${pubKeyUrl}`,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '3600',
      Urgency: 'high'
    },
    body,
    signal: AbortSignal.timeout(8000)
  });

  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 120);
    console.error('WebPush delivery failed:', res.status, endpointUrl.host, errText);
  }
  return { ok: res.ok, status: res.status, host: endpointUrl.host, endpoint: sub.endpoint };
}

function getServiceHeaders(env, extra = {}) {
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const headers = {
    apikey: key,
    'Content-Type': 'application/json',
    ...extra
  };
  if (key.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

function jsonResp(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

async function verifyCaller(request, env) {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const apiKey = (env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!apiKey) return null;
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: apiKey,
      Authorization: authHeader
    }
  });
  if (!res.ok) return null;
  return res.json();
}

async function verifyBetaMember(userId, env) {
  const res = await fetch(
    `${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=beta_approved,is_admin,is_suspended&limit=1`,
    { headers: getServiceHeaders(env) }
  );
  if (!res.ok) return false;
  const rows = await res.json();
  const profile = rows?.[0];
  if (!profile || profile.is_suspended) return false;
  return Boolean(profile.beta_approved || profile.is_admin);
}

// Indulás a push szövegébe: "ma 07:40", "holnap 07:40", "szombat 07:40" vagy "dec. 20. 07:40".
export function formatDepartureForPush(isoStr, now = new Date()) {
  const dep = new Date(isoStr);
  if (Number.isNaN(dep.getTime())) return '';
  const tz = 'Europe/Budapest';
  const time = new Intl.DateTimeFormat('hu-HU', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(dep);
  const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d); // YYYY-MM-DD
  const diffDays = Math.round((Date.parse(dayKey(dep)) - Date.parse(dayKey(now))) / 86400000);
  let day;
  if (diffDays <= 0) day = 'ma';
  else if (diffDays === 1) day = 'holnap';
  else if (diffDays < 7) day = new Intl.DateTimeFormat('hu-HU', { weekday: 'long', timeZone: tz }).format(dep);
  else day = new Intl.DateTimeFormat('hu-HU', { month: 'short', day: 'numeric', timeZone: tz }).format(dep);
  return `${day} ${time}`;
}

// Utólag kideríthető legyen, kinek ment ki a fuvar-értesítés és mit válaszolt a push-szolgáltató.
// Nem kritikus: ha a mentés nem sikerül, az értesítés attól még kiment.
async function saveRidePushResult(env, rideId, pushResult) {
  try {
    await fetch(`${env.SUPABASE_URL}/rest/v1/rides?id=eq.${encodeURIComponent(rideId)}`, {
      method: 'PATCH',
      headers: getServiceHeaders(env),
      body: JSON.stringify({ push_result: { ...pushResult, at: new Date().toISOString() } })
    });
  } catch {}
}

async function dispatchToSubscriptions(subs, payload, env) {
  let sent = 0;
  let failed = 0;
  const staleEndpoints = [];
  const statuses = [];

  for (let i = 0; i < subs.length; i += 25) {
    const batch = subs.slice(i, i + 25);
    const results = await Promise.allSettled(
      batch.map((sub) => sendSingleWebPush(sub, payload, env))
    );
    results.forEach((r) => {
      if (r.status === 'fulfilled' && r.value.ok) {
        sent += 1;
        statuses.push({ host: r.value.host, status: r.value.status });
      } else {
        failed += 1;
        statuses.push(r.status === 'fulfilled' ? { host: r.value.host, status: r.value.status } : { error: String(r.reason?.message || 'rejected') });
        if (r.status === 'fulfilled' && (r.value.status === 404 || r.value.status === 410)) {
          staleEndpoints.push(r.value.endpoint);
        }
      }
    });
  }

  if (staleEndpoints.length > 0) {
    await Promise.allSettled(
      staleEndpoints.map((ep) =>
        fetch(
          `${env.SUPABASE_URL}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(ep)}`,
          { method: 'DELETE', headers: getServiceHeaders(env) }
        )
      )
    );
  }

  return { sent, failed, statuses };
}

export async function onRequestGet(context) {
  const pubKey = (context.env.VAPID_PUBLIC_KEY || '').trim();
  if (!pubKey) {
    return jsonResp({ error: 'Hiányzó VAPID_PUBLIC_KEY a szerveren' }, 500);
  }
  return new Response(JSON.stringify({ publicKey: pubKey }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    }
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return jsonResp({ error: 'Az értesítések átmenetileg nem elérhetők.' }, 500);
  }

  const user = await verifyCaller(request, env);
  if (!user?.id) {
    return jsonResp({ error: 'Bejelentkezés szükséges' }, 401);
  }

  const isBeta = await verifyBetaMember(user.id, env);
  if (!isBeta) {
    return jsonResp({ error: 'Csak jóváhagyott közösségi tagok küldhetnek értesítést' }, 403);
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResp({ error: 'Érvénytelen kérés' }, 400);
  }

  if (body.mode === 'alert' && body.alert_id) {
    const alertId = String(body.alert_id).trim();
    const alertRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/road_alerts?id=eq.${encodeURIComponent(alertId)}&select=id,category,zone,status_level,message,confirm_count,expires_at,push_sent_at`,
      { headers: getServiceHeaders(env) }
    );
    const rows = alertRes.ok ? await alertRes.json() : [];
    const alert = rows[0];
    if (!alert) return jsonResp({ skipped: true, reason: 'not_found' });
    if (!isValidRadarZone(alert.category, alert.zone)) {
      return jsonResp({ skipped: true, reason: 'invalid_zone' }, 400);
    }
    if (alert.status_level === 'ok' || (alert.confirm_count || 0) < 3 || alert.push_sent_at) {
      return jsonResp({ skipped: true, reason: 'threshold_or_sent' });
    }
    if (new Date(alert.expires_at).getTime() <= Date.now()) {
      return jsonResp({ skipped: true, reason: 'expired' });
    }

    const twoHoursAgo = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const coolRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/road_alerts?category=eq.${encodeURIComponent(alert.category)}&zone=eq.${encodeURIComponent(alert.zone)}&push_sent_at=gt.${encodeURIComponent(twoHoursAgo)}&select=id&limit=1`,
      { headers: getServiceHeaders(env) }
    );
    const coolRows = coolRes.ok ? await coolRes.json() : [];
    if (coolRows.length > 0) {
      return jsonResp({ skipped: true, reason: 'cooldown' });
    }

    const claimRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/road_alerts?id=eq.${encodeURIComponent(alertId)}&push_sent_at=is.null`,
      {
        method: 'PATCH',
        headers: getServiceHeaders(env, { Prefer: 'return=representation' }),
        body: JSON.stringify({ push_sent_at: new Date().toISOString() })
      }
    );
    const claimed = claimRes.ok ? await claimRes.json() : [];
    if (!claimed.length) {
      return jsonResp({ skipped: true, reason: 'already_claimed' });
    }

    const catFilter = encodeURIComponent(`{"${alert.category}"}`);
    const subRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/push_subscriptions?categories=cs.${catFilter}&select=endpoint,p256dh,auth`,
      { headers: getServiceHeaders(env) }
    );
    const subs = subRes.ok ? await subRes.json() : [];
    if (!subs.length) {
      return jsonResp({ ok: true, sent: 0, failed: 0 });
    }

    const result = await dispatchToSubscriptions(
      subs,
      {
        title: `${alert.zone} (${alert.confirm_count}+ jelzés)`,
        body: alert.message,
        tag: `kalaka-radar-${alert.category}-${alert.zone}`,
        url: `/?open=radar&alert=${encodeURIComponent(alert.id)}`,
        actions: [
          { action: 'confirm', title: 'Még így van' },
          { action: 'clear', title: 'Megoldódott' }
        ],
        actionUrls: {
          confirm: `/?open=radar&alert=${encodeURIComponent(alert.id)}&vote=confirm`,
          clear: `/?open=radar&alert=${encodeURIComponent(alert.id)}&vote=clear`
        }
      },
      env
    );
    return jsonResp({ ok: true, ...result });
  }

  // "Útba eshet": egy új fuvarkérésről csak azok kapnak külön szólást, akik korábban
  // a kérés kiindulópontjához közel (1,5 km) indultak fuvarral. Push, ha van; különben e-mail.
  // Egy ember naponta legfeljebb egy ilyet kap; aki a fuvarkérés-pusht úgyis megkapta, az nem kap még egyet.
  if (body.mode === 'ask_match' && body.ride_id) {
    const rideId = String(body.ride_id).trim();
    const rideRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/rides?id=eq.${encodeURIComponent(rideId)}&select=id,user_id,kind,origin_text,dest_text,departure_at,created_at`,
      { headers: getServiceHeaders(env) }
    );
    const ride = (rideRes.ok ? await rideRes.json() : [])[0];
    if (!ride) return jsonResp({ skipped: true, reason: 'not_found' });
    if (ride.user_id !== user.id) return jsonResp({ error: 'Nincs jogosultság' }, 403);
    if (ride.kind !== 'ask') return jsonResp({ skipped: true, reason: 'not_ask' });
    if (Date.now() - new Date(ride.created_at).getTime() > 10 * 60 * 1000) {
      return jsonResp({ skipped: true, reason: 'too_old' });
    }
    const depMs = new Date(ride.departure_at).getTime();
    if (!(depMs > Date.now() + 15 * 60 * 1000 && depMs < Date.now() + 48 * 3600 * 1000)) {
      return jsonResp({ skipped: true, reason: 'departure_window' });
    }

    const candRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/ask_match_candidates`, {
      method: 'POST',
      headers: getServiceHeaders(env),
      body: JSON.stringify({ p_ride_id: rideId })
    });
    if (!candRes.ok) return jsonResp({ skipped: true, reason: 'candidates_unavailable' });
    const candidates = await candRes.json();
    if (!candidates.length) return jsonResp({ ok: true, matched: 0 });

    const ids = candidates.map((c) => c.user_id);
    const subRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/push_subscriptions?user_id=in.(${ids.map(encodeURIComponent).join(',')})&select=user_id,endpoint,p256dh,auth,categories`,
      { headers: getServiceHeaders(env) }
    );
    const allSubs = subRes.ok ? await subRes.json() : [];
    const subsByUser = {};
    allSubs.forEach((s) => {
      (subsByUser[s.user_id] = subsByUser[s.user_id] || []).push(s);
    });

    const plan = [];
    for (const c of candidates) {
      const subs = subsByUser[c.user_id] || [];
      if (subs.length) {
        // Aki a fuvarkérés-pusht már megkapta, annak nem szólunk kétszer.
        if (subs.some((s) => Array.isArray(s.categories) && s.categories.includes('ride_ask'))) continue;
        plan.push({ c, channel: 'push', subs });
      } else if (c.email_ok) {
        plan.push({ c, channel: 'email' });
      }
    }
    if (!plan.length) return jsonResp({ ok: true, matched: 0 });

    // Lefoglaljuk (ride, user) párokat: ha a kérés kétszer futna, senki nem kap duplán.
    const logRes = await fetch(`${env.SUPABASE_URL}/rest/v1/ask_match_log?on_conflict=ride_id,user_id`, {
      method: 'POST',
      headers: getServiceHeaders(env, { Prefer: 'resolution=ignore-duplicates,return=representation' }),
      body: JSON.stringify(plan.map((p) => ({ ride_id: rideId, user_id: p.c.user_id, channel: p.channel })))
    });
    const claimedRows = logRes.ok ? await logRes.json() : [];
    const claimedIds = new Set(claimedRows.map((r) => r.user_id));
    const todo = plan.filter((p) => claimedIds.has(p.c.user_id));

    let depLabel = '';
    try {
      depLabel = formatDepartureForPush(ride.departure_at);
    } catch {}
    const strip = (t) => String(t || '').replace(/[,\s]+\d+[a-zA-Z/.-]*\.?\s*$/, '').replace(/^Szentendre,\s*/i, '').trim();
    const route = `${strip(ride.origin_text)} → ${strip(ride.dest_text)}`;
    const baseUrl = (env.PUBLIC_APP_URL || 'https://kalakazz.hu').replace(/\/$/, '');

    let pushSent = 0;
    let emailSent = 0;
    let failed = 0;
    for (const p of todo) {
      try {
        if (p.channel === 'push') {
          const r = await dispatchToSubscriptions(
            p.subs,
            {
              title: 'Útba eshet neked: fuvart keresnek',
              body: `${route}${depLabel ? ` (${depLabel})` : ''}`.slice(0, 160),
              tag: `kalaka-askmatch-${ride.id}`,
              url: '/?open=rides'
            },
            env
          );
          if (r.sent > 0) pushSent += 1;
          else failed += 1;
        } else {
          if (!(env.AWS_SES_ACCESS_KEY_ID && env.AWS_SES_SECRET_ACCESS_KEY)) continue;
          const [uRes, prefRes] = await Promise.all([
            fetch(`${env.SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(p.c.user_id)}`, { headers: getServiceHeaders(env) }),
            fetch(`${env.SUPABASE_URL}/rest/v1/email_digest_prefs?on_conflict=user_id`, {
              method: 'POST',
              headers: getServiceHeaders(env, { Prefer: 'resolution=merge-duplicates,return=representation' }),
              body: JSON.stringify({ user_id: p.c.user_id })
            })
          ]);
          const email = uRes.ok ? (await uRes.json())?.email : null;
          const pref = prefRes.ok ? (await prefRes.json())?.[0] : null;
          if (!email || !pref?.unsub_token || pref.enabled === false) continue;
          const unsubUrl = `${baseUrl}/api/digest-unsubscribe?t=${encodeURIComponent(pref.unsub_token)}`;
          const first = escapeMailHtml(String(p.c.display_name || 'Szomszéd').split(' ')[0]);
          const when = depLabel || '';
          const subject = `Útba eshet: ${when ? `${when} · ` : ''}${route}`;
          const html = `<!doctype html><html><body style="margin:0;background:#F5F2EB;">
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:520px;margin:0 auto;padding:20px 12px;color:#18261F;">
    <div style="background:#1E4635;border-radius:18px 18px 0 0;padding:16px 20px;">
      <span style="font-size:17px;font-weight:800;color:#FFFFFF;">Kaláka</span><span style="font-size:13px;font-weight:600;color:#BFD9CB;"> · Szentendre</span>
    </div>
    <div style="background:#FFFFFF;border:1px solid #DFD9CE;border-top:0;border-radius:0 0 18px 18px;padding:22px 20px;">
      <h1 style="font-size:20px;line-height:1.3;margin:0 0 8px 0;">Szia ${first}!</h1>
      <p style="font-size:14px;line-height:1.5;margin:0 0 14px 0;color:#3F4B44;">Valaki a közeledből fuvart keres. Azért szólunk neked, mert korábban innen nem messze indultál fuvarral.</p>
      <div style="background:#FBFAF7;border:1px solid #E7E1D6;border-radius:14px;padding:12px 14px;font-size:15px;line-height:1.45;">
        <span style="font-weight:700;color:#A0432B;">🙋 ${escapeMailHtml(when)}</span><br>${escapeMailHtml(route)}
      </div>
      <p style="font-size:13px;line-height:1.5;margin:12px 0 0 0;color:#5C6B62;">Ha épp arra mész, egy koppintással jelentkezhetsz. Ha nem, semmi teendőd.</p>
      <div style="margin:18px 0 4px 0;">
        <a href="${baseUrl}/?open=rides" style="display:inline-block;background:#C86446;color:#FFFFFF;text-decoration:none;font-weight:800;font-size:15px;padding:13px 22px;border-radius:14px;">Megnézem a Kalákában</a>
      </div>
    </div>
    <p style="font-size:11px;line-height:1.5;color:#5C6B62;margin:16px 8px 0 8px;">Ilyen levelet ritkán, legfeljebb napi egyet kapsz, és csak akkor, ha a közeledből kérnek fuvart. <a href="${unsubUrl}" style="color:#5C6B62;">Leiratkozom a Kaláka értesítő levelekről</a></p>
  </div></body></html>`;
          const text = `Szia ${String(p.c.display_name || 'Szomszéd').split(' ')[0]}!\n\nValaki a közeledből fuvart keres:\n${when} · ${route}\n\nHa épp arra mész, jelentkezz itt: ${baseUrl}/?open=rides\n\nLeiratkozás: ${unsubUrl}`;
          const r = await sendViaSes(env, { to: email, subject, html, text, unsubUrl });
          if (r.ok) emailSent += 1;
          else failed += 1;
        }
      } catch {
        failed += 1;
      }
    }

    console.log(JSON.stringify({ event: 'ask_match', ride_id: rideId, candidates: candidates.length, pushSent, emailSent, failed }));
    return jsonResp({ ok: true, matched: todo.length, pushSent, emailSent, failed });
  }

  if (body.mode === 'new_ride' && body.ride_id) {
    const rideId = String(body.ride_id).trim();
    const rideRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/rides?id=eq.${encodeURIComponent(rideId)}&select=id,user_id,kind,origin_text,dest_text,departure_at,created_at,push_sent_at`,
      { headers: getServiceHeaders(env) }
    );
    const rideRows = rideRes.ok ? await rideRes.json() : [];
    const ride = rideRows[0];
    if (!ride) return jsonResp({ skipped: true, reason: 'not_found' });
    if (ride.user_id !== user.id) return jsonResp({ error: 'Nincs jogosultság' }, 403);
    if (ride.push_sent_at) return jsonResp({ skipped: true, reason: 'already_sent' });
    if (Date.now() - new Date(ride.created_at).getTime() > 5 * 60 * 1000) {
      return jsonResp({ skipped: true, reason: 'too_old' });
    }

    // Tagonként óránként legfeljebb 3 fuvar-értesítés megy ki mindenkinek, különben
    // egy tag sok kiírással elárasztaná a feliratkozókat. A fuvar ettől kikerül, csak push nélkül.
    const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
    const recentRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/rides?user_id=eq.${encodeURIComponent(user.id)}&push_sent_at=gt.${encodeURIComponent(oneHourAgo)}&select=id&limit=3`,
      { headers: getServiceHeaders(env) }
    );
    const recentRows = recentRes.ok ? await recentRes.json() : [];
    if (recentRows.length >= 3) {
      return jsonResp({ skipped: true, reason: 'rate_limited' });
    }

    const claimRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/rides?id=eq.${encodeURIComponent(rideId)}&push_sent_at=is.null`,
      {
        method: 'PATCH',
        headers: getServiceHeaders(env, { Prefer: 'return=representation' }),
        body: JSON.stringify({ push_sent_at: new Date().toISOString() })
      }
    );
    const claimed = claimRes.ok ? await claimRes.json() : [];
    if (!claimed.length) {
      return jsonResp({ skipped: true, reason: 'already_claimed' });
    }

    const subCat = ride.kind === 'ask' ? 'ride_ask' : 'ride_offer';
    const catFilter = encodeURIComponent(`{"${subCat}"}`);
    const subRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/push_subscriptions?categories=cs.${catFilter}&user_id=neq.${encodeURIComponent(user.id)}&select=id,endpoint,p256dh,auth`,
      { headers: getServiceHeaders(env) }
    );
    const subs = subRes.ok ? await subRes.json() : [];
    if (!subs.length) {
      await saveRidePushResult(env, ride.id, { targets: 0, sent: 0, failed: 0 });
      return jsonResp({ ok: true, sent: 0, failed: 0 });
    }

    let depLabel = '';
    if (ride.departure_at) {
      try {
        depLabel = formatDepartureForPush(ride.departure_at);
      } catch {}
    }

    const routeText = `${ride.origin_text || ''} → ${ride.dest_text || ''}`.trim();
    const result = await dispatchToSubscriptions(
      subs,
      {
        title: ride.kind === 'ask' ? 'Új fuvar-kérés Szentendrén' : 'Új szabad hely Szentendrén',
        body: `${routeText}${depLabel ? ` (${depLabel})` : ''}`.slice(0, 160),
        tag: `kalaka-ride-${ride.id}`,
        url: '/?open=rides'
      },
      env
    );
    await saveRidePushResult(env, ride.id, {
      targets: subs.length,
      sent: result.sent,
      failed: result.failed,
      deliveries: subs.map((sub, i) => ({
        subscription_id: sub.id,
        ...(result.statuses?.[i] || {})
      }))
    });
    return jsonResp({ ok: true, ...result });
  }

  // Új Kaláka-kiírás: most még mindenki megkapja, akinek van értesítése, kivéve aki
  // kikapcsolta ('favor_off'). Ha sok lesz a kiírás, városrészre szűkítjük.
  if (body.mode === 'new_favor' && body.favor_id) {
    const favorId = String(body.favor_id).trim();
    const favRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/favors?id=eq.${encodeURIComponent(favorId)}&select=id,user_id,title,zone,created_at,push_sent_at`,
      { headers: getServiceHeaders(env) }
    );
    const favRows = favRes.ok ? await favRes.json() : [];
    const favor = favRows[0];
    if (!favor) return jsonResp({ skipped: true, reason: 'not_found' });
    if (favor.user_id !== user.id) return jsonResp({ error: 'Nincs jogosultság' }, 403);
    if (favor.push_sent_at) return jsonResp({ skipped: true, reason: 'already_sent' });
    if (Date.now() - new Date(favor.created_at).getTime() > 5 * 60 * 1000) {
      return jsonResp({ skipped: true, reason: 'too_old' });
    }

    // Tagonként óránként legfeljebb 3 Kaláka-értesítés, hogy senkit ne árasszunk el.
    const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
    const recentRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/favors?user_id=eq.${encodeURIComponent(user.id)}&push_sent_at=gt.${encodeURIComponent(oneHourAgo)}&select=id&limit=3`,
      { headers: getServiceHeaders(env) }
    );
    const recentRows = recentRes.ok ? await recentRes.json() : [];
    if (recentRows.length >= 3) {
      return jsonResp({ skipped: true, reason: 'rate_limited' });
    }

    const claimRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/favors?id=eq.${encodeURIComponent(favorId)}&push_sent_at=is.null`,
      {
        method: 'PATCH',
        headers: getServiceHeaders(env, { Prefer: 'return=representation' }),
        body: JSON.stringify({ push_sent_at: new Date().toISOString() })
      }
    );
    const claimed = claimRes.ok ? await claimRes.json() : [];
    if (!claimed.length) {
      return jsonResp({ skipped: true, reason: 'already_claimed' });
    }

    const offFilter = encodeURIComponent('{"favor_off"}');
    const subRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/push_subscriptions?categories=not.cs.${offFilter}&user_id=neq.${encodeURIComponent(user.id)}&select=id,endpoint,p256dh,auth`,
      { headers: getServiceHeaders(env) }
    );
    const subs = subRes.ok ? await subRes.json() : [];
    if (!subs.length) return jsonResp({ ok: true, sent: 0, failed: 0 });

    const rawTitle = String(favor.title || '');
    const isOffer = /^\[Felajánlás\]/i.test(rawTitle);
    const cleanTitle = rawTitle.replace(/^\[(Felajánlás|Kérés)\]\s*/i, '').trim();
    const zone = favor.zone ? ` (${favor.zone})` : '';
    const result = await dispatchToSubscriptions(
      subs,
      {
        title: isOffer ? `Új Kaláka-felajánlás${zone}` : `Segítséget kér egy szomszéd${zone}`,
        body: cleanTitle.slice(0, 160),
        tag: `kalaka-favor-${favor.id}`,
        url: '/?open=favors'
      },
      env
    );
    return jsonResp({ ok: true, ...result });
  }

  if (body.mode === 'agreement' && body.agreement_id) {
    const agrId = String(body.agreement_id).trim();
    const agrRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/agreements?id=eq.${encodeURIComponent(agrId)}&select=id,requester_id,helper_id,status,ride_id,favor_id`,
      { headers: getServiceHeaders(env) }
    );
    const agrRows = agrRes.ok ? await agrRes.json() : [];
    const agr = agrRows[0];
    if (!agr) return jsonResp({ skipped: true, reason: 'not_found' });
    if (['completed', 'cancelled'].includes(agr.status)) {
      return jsonResp({ skipped: true, reason: 'closed' });
    }

    const isParticipant = user.id === agr.requester_id || user.id === agr.helper_id;
    if (!isParticipant) return jsonResp({ error: 'Nincs jogosultság' }, 403);

    const recipientId = user.id === agr.requester_id ? agr.helper_id : agr.requester_id;
    if (!recipientId || recipientId === user.id) {
      return jsonResp({ skipped: true, reason: 'no_recipient' });
    }

    const msgRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/messages?agreement_id=eq.${encodeURIComponent(agrId)}&sender_id=eq.${encodeURIComponent(user.id)}&order=created_at.desc&limit=1&select=id,body,created_at,notified_at`,
      { headers: getServiceHeaders(env) }
    );
    const msgRows = msgRes.ok ? await msgRes.json() : [];
    const latestMsg = msgRows[0];
    if (!latestMsg || latestMsg.notified_at || Date.now() - new Date(latestMsg.created_at).getTime() > 2 * 60 * 1000) {
      return jsonResp({ skipped: true, reason: 'no_recent_or_already_notified' });
    }

    const claimMsgRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/messages?id=eq.${encodeURIComponent(latestMsg.id)}&notified_at=is.null`,
      {
        method: 'PATCH',
        headers: getServiceHeaders(env, { Prefer: 'return=representation' }),
        body: JSON.stringify({ notified_at: new Date().toISOString() })
      }
    );
    const claimedMsgs = claimMsgRes.ok ? await claimMsgRes.json() : [];
    if (!claimedMsgs.length) {
      return jsonResp({ skipped: true, reason: 'already_notified' });
    }

    const subRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/push_subscriptions?user_id=eq.${encodeURIComponent(recipientId)}&select=endpoint,p256dh,auth`,
      { headers: getServiceHeaders(env) }
    );
    const subs = subRes.ok ? await subRes.json() : [];

    const genericTitle = agr.ride_id
      ? 'Új fuvar-üzenet'
      : agr.favor_id
      ? 'Új Kaláka-üzenet'
      : 'Új üzenet a Kalákán';
    const cleanBody = String(latestMsg.body || 'Új üzeneted érkezett').slice(0, 160);

    let result = { sent: 0, failed: 0 };
    if (subs.length > 0) {
      // A push címében a küldő neve áll, hogy több beszélgetésnél is látszódjon, ki írt.
      let pushTitle = genericTitle;
      try {
        const nameRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=display_name`,
          { headers: getServiceHeaders(env) }
        );
        const nameRows = nameRes.ok ? await nameRes.json() : [];
        const senderName = String(nameRows[0]?.display_name || '').trim().slice(0, 40);
        if (senderName) {
          pushTitle = agr.ride_id
            ? `${senderName} írt (fuvar)`
            : agr.favor_id
            ? `${senderName} írt (Kaláka)`
            : `${senderName} írt`;
        }
      } catch {}
      result = await dispatchToSubscriptions(
        subs,
        {
          title: pushTitle,
          body: cleanBody,
          tag: `kalaka-agr-${agr.id}`,
          url: `/?open=messages&agr=${encodeURIComponent(agr.id)}`,
          badge: 1
        },
        env
      );
    }

    let emailFallback = { sent: false, reason: 'push_delivered' };
    if (result.sent === 0) {
      emailFallback = await sendAgreementEmailFallback(env, {
        recipientId,
        senderId: user.id,
        agrId: agr.id,
        latestMsgId: latestMsg.id,
        title: genericTitle
      });
    }

    return jsonResp({ ok: true, ...result, emailFallback });
  }

  return jsonResp({ error: 'Ismeretlen művelet' }, 400);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function sendAgreementEmailFallback(env, { recipientId, senderId, agrId, latestMsgId, title }) {
  if (!env.RESEND_API_KEY) {
    return { sent: false, reason: 'not_configured' };
  }

  try {
    const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const [recipientProfRes, recentNotifRes] = await Promise.all([
      fetch(
        `${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(recipientId)}&select=email_notifications_enabled,is_suspended&limit=1`,
        { headers: getServiceHeaders(env) }
      ),
      fetch(
        `${env.SUPABASE_URL}/rest/v1/messages?agreement_id=eq.${encodeURIComponent(agrId)}&sender_id=eq.${encodeURIComponent(senderId)}&id=neq.${encodeURIComponent(latestMsgId)}&notified_at=gt.${encodeURIComponent(fifteenMinAgo)}&select=id&limit=1`,
        { headers: getServiceHeaders(env) }
      )
    ]);

    const recipientProfRows = recipientProfRes.ok ? await recipientProfRes.json() : [];
    const recipientProf = recipientProfRows?.[0];
    if (recipientProf?.is_suspended || recipientProf?.email_notifications_enabled === false) {
      return { sent: false, reason: 'opted_out' };
    }

    const recentNotifRows = recentNotifRes.ok ? await recentNotifRes.json() : [];
    if (recentNotifRows.length > 0) {
      return { sent: false, reason: 'cooldown' };
    }

    const [userRes, senderRes] = await Promise.all([
      fetch(`${env.SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(recipientId)}`, {
        headers: getServiceHeaders(env)
      }),
      fetch(
        `${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(senderId)}&select=display_name`,
        { headers: getServiceHeaders(env) }
      )
    ]);

    const recipientData = userRes.ok ? await userRes.json() : null;
    const recipientEmail = recipientData?.email;
    if (!recipientEmail) {
      return { sent: false, reason: 'no_email' };
    }

    const senderRows = senderRes.ok ? await senderRes.json() : [];
    const senderName = senderRows?.[0]?.display_name || 'Egy szomszéd';
    const baseUrl = (env.PUBLIC_APP_URL || 'https://kalakazz.hu').replace(/\/$/, '');
    const openUrl = `${baseUrl}/?open=messages&agr=${encodeURIComponent(agrId)}`;
    const fromAddr = env.RESEND_FROM || 'Kaláka Szentendre <ertesites@kalakazz.hu>';

    const html = `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#18261F;background:#F7F5F0;border-radius:16px;">
        <div style="font-size:13px;font-weight:700;color:#1E4D3B;margin-bottom:8px;">Kaláka – Szentendre</div>
        <h2 style="font-size:18px;margin:0 0 12px 0;color:#18261F;">${escapeHtml(senderName)} új üzenetet küldött</h2>
        <div style="background:#FFFFFF;border:1px solid #DFD9CE;border-radius:12px;padding:14px 16px;font-size:14px;line-height:1.5;margin-bottom:18px;">
          Az üzenet szövegét adatvédelmi okokból nem küldjük e-mailben — nyisd meg a Kalákát az elolvasáshoz és a válaszadáshoz.
        </div>
        <a href="${openUrl}" style="display:inline-block;background:#1E4D3B;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:12px 20px;border-radius:12px;">
          Megnyitom a Kalákában
        </a>
        <p style="font-size:11px;color:#5C6B62;margin-top:20px;line-height:1.4;">
          Azért kaptad ezt az e-mailt, mert nincs bekapcsolva telefonos értesítésed. Az e-mail értesítéseket bármikor kikapcsolhatod a Profilodban.
        </p>
      </div>
    `;

    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [recipientEmail],
        subject: `${senderName}: ${title}`,
        text: `${senderName} új üzenetet küldött neked a Kalákán.\n\nOlvasd el és válaszolj itt: ${openUrl}\n\nAz e-mail értesítéseket bármikor kikapcsolhatod a Profilodban.`,
        html
      })
    });

    if (!resendRes.ok) {
      // 429 = elfogyott a Resend napi/havi kerete; a levél végleg elveszett, ezért naplózzuk.
      console.error(JSON.stringify({ event: 'resend_send_failed', status: resendRes.status, agrId }));
      return { sent: false, reason: `resend_${resendRes.status}` };
    }
    return { sent: true };
  } catch {
    return { sent: false, reason: 'exception' };
  }
}
