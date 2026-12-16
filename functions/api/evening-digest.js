// Esti e-mail összefoglaló: holnapi fuvarok és a mai új Kaláka-kiírások
// azoknak, akiknek nincs telefonos (push) értesítésük. Amazon SES-en megy ki.
//
// Hívás (csak a GitHub időzítő vagy te): POST /api/evening-digest
//   fejléc: x-cron-secret: <DIGEST_CRON_SECRET>
//   törzs (opcionális): { "dry": true }            -> csak megszámolja, nem küld
//                       { "test_to": "cim@pelda.hu" } -> csak erre az egy címre küld

const TZ = 'Europe/Budapest';
const MAX_RECIPIENTS = 300;
// A Cloudflare ingyenes csomagja hívásonként 50 külső kérést enged: egy körben legfeljebb
// ennyi levél megy ki, a többit a következő hívás küldi (a GitHub addig hív, amíg kell).
const MAX_SENDS_PER_CALL = 30;
const MAX_ITEMS_IN_MAIL = 6;
const WORKDAYS = [1, 2, 3, 4, 5];
const HU_WEEKDAY = ['vasárnap', 'hétfő', 'kedd', 'szerda', 'csütörtök', 'péntek', 'szombat'];

function jsonResp(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

function getServiceHeaders(env, extra = {}) {
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const headers = { apikey: key, 'Content-Type': 'application/json', ...extra };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  return headers;
}

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function timingSafeEqual(a, b) {
  const x = String(a || '');
  const y = String(b || '');
  if (!x || x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

// ---------- idő (budapesti naptár szerint) ----------
const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('hu-HU', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const budapestDate = (d) => dateFmt.format(d);
const budapestTime = (d) => timeFmt.format(d);

function stripAccents(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// Ugyanaz a logika, mint az appban (src/lib/appStorage.js parseScheduleDays).
function parseScheduleDays(label) {
  const raw = String(label || '').trim();
  const low = stripAccents(raw);
  if (!raw || low.startsWith('munkanap')) return [...WORKDAYS];
  if (low.startsWith('minden nap')) return [0, 1, 2, 3, 4, 5, 6];
  if (low.startsWith('hetvege')) return [6, 0];
  const tokenMap = {
    h: 1, hetfo: 1, k: 2, kedd: 2, sze: 3, szerda: 3, cs: 4, csutortok: 4,
    p: 5, pentek: 5, szo: 6, szombat: 6, v: 0, vasarnap: 0
  };
  const days = [];
  for (const tok of low.split(/[,\s]+/).filter(Boolean)) {
    const d = tokenMap[tok.replace(/[^a-z]/g, '')];
    if (d !== undefined && !days.includes(d)) days.push(d);
  }
  return days.length ? days : [...WORKDAYS];
}

function maskAddress(text) {
  return String(text || '').replace(/[,\s]+\d+[a-zA-Z/.-]*\.?\s*$/, '').replace(/^Szentendre,\s*/i, '').trim();
}

// ---------- Amazon SES (v2 API, SigV4 aláírással) ----------
const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function sha256Hex(str) {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(str)));
}
async function hmac(key, data) {
  const k = await crypto.subtle.importKey(
    'raw',
    typeof key === 'string' ? enc.encode(key) : key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return crypto.subtle.sign('HMAC', k, enc.encode(data));
}

async function sesRequest(env, bodyObj) {
  const region = (env.AWS_SES_REGION || 'eu-central-1').trim();
  const host = `email.${region}.amazonaws.com`;
  const path = '/v2/email/outbound-emails';
  const body = JSON.stringify(bodyObj);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = await sha256Hex(body);
  const signedHeaders = 'content-type;host;x-amz-date';
  const canonicalRequest = [
    'POST',
    path,
    '',
    `content-type:application/json\nhost:${host}\nx-amz-date:${amzDate}\n`,
    signedHeaders,
    payloadHash
  ].join('\n');
  const scope = `${dateStamp}/${region}/ses/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256Hex(canonicalRequest)].join('\n');
  const kDate = await hmac(`AWS4${env.AWS_SES_SECRET_ACCESS_KEY.trim()}`, dateStamp);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, 'ses');
  const kSigning = await hmac(kService, 'aws4_request');
  const signature = toHex(await hmac(kSigning, stringToSign));
  const res = await fetch(`https://${host}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Amz-Date': amzDate,
      Authorization: `AWS4-HMAC-SHA256 Credential=${env.AWS_SES_ACCESS_KEY_ID.trim()}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    },
    body
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

// Ha egyszer kiderül, hogy a fiók nem fogadja el az egyedi fejlécet, a többi levél már nélküle megy.
let skipCustomHeaders = false;

export async function sendViaSes(env, { to, subject, html, text, unsubUrl }) {
  const from = env.DIGEST_FROM || 'Kaláka Szentendre <ertesites@kalakazz.hu>';
  const simple = {
    Subject: { Data: subject, Charset: 'UTF-8' },
    Body: { Html: { Data: html, Charset: 'UTF-8' }, Text: { Data: text, Charset: 'UTF-8' } }
  };
  const base = { FromEmailAddress: from, Destination: { ToAddresses: [to] } };
  if (skipCustomHeaders) return sesRequest(env, { ...base, Content: { Simple: simple } });
  let res = await sesRequest(env, {
    ...base,
    Content: {
      Simple: {
        ...simple,
        Headers: [
          { Name: 'List-Unsubscribe', Value: `<${unsubUrl}>` },
          { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' }
        ]
      }
    }
  });
  // Ha a fiók nem fogadja el az egyedi fejlécet, nélküle is kimegy (a levélben benne a leiratkozó link).
  if (!res.ok && res.status === 400 && /header/i.test(res.text)) {
    skipCustomHeaders = true;
    res = await sesRequest(env, { ...base, Content: { Simple: simple } });
  }
  return res;
}

// ---------- adatok ----------
async function getJson(env, path) {
  const res = await fetch(`${env.SUPABASE_URL}${path}`, { headers: getServiceHeaders(env) });
  if (!res.ok) throw new Error(`Supabase ${res.status} ${path.split('?')[0]}`);
  return res.json();
}

async function collectItems(env, tomorrow, tomorrowWeekday) {
  const nowIso = encodeURIComponent(new Date().toISOString());
  const dayAgo = encodeURIComponent(new Date(Date.now() - 24 * 3600 * 1000).toISOString());
  const [rides, favors, names] = await Promise.all([
    getJson(
      env,
      `/rest/v1/rides?status=eq.open&expires_at=gt.${nowIso}&select=id,user_id,kind,origin_text,dest_text,departure_at,seats,note,schedule_label,recurring_id&limit=200`
    ),
    getJson(env, `/rest/v1/favors?status=eq.open&expires_at=gt.${nowIso}&created_at=gt.${dayAgo}&select=id,user_id,title,zone&limit=50`),
    getJson(env, `/rest/v1/profiles?beta_approved=eq.true&select=id,display_name`)
  ]);
  const nameOf = Object.fromEntries(names.map((p) => [p.id, (p.display_name || 'Egy szomszéd').split(' ')[0]]));

  const rideItems = [];
  for (const r of rides) {
    if (r.kind === 'offer' && Number(r.seats) <= 0) continue;
    const dep = new Date(r.departure_at);
    const recMatch = String(r.note || '').match(/^\[Rendszeres:\s*(.*?)\]/);
    const isRec = Boolean(r.recurring_id || r.schedule_label || recMatch);
    if (isRec) {
      const days = parseScheduleDays(r.schedule_label || (recMatch ? recMatch[1] : ''));
      if (!days.includes(tomorrowWeekday)) continue;
    } else if (budapestDate(dep) !== tomorrow) {
      continue;
    }
    rideItems.push({
      userId: r.user_id,
      kind: r.kind,
      time: budapestTime(dep),
      who: nameOf[r.user_id] || 'Egy szomszéd',
      route: `${maskAddress(r.origin_text)} → ${maskAddress(r.dest_text)}`,
      seats: Number(r.seats) || 1
    });
  }
  rideItems.sort((a, b) => (a.kind === b.kind ? a.time.localeCompare(b.time) : a.kind === 'ask' ? -1 : 1));

  const favorItems = favors.map((f) => {
    const raw = String(f.title || '');
    return {
      userId: f.user_id,
      isOffer: /^\[Felajánlás\]/i.test(raw),
      title: raw.replace(/^\[(Felajánlás|Kérés)\]\s*/i, '').trim(),
      zone: f.zone || '',
      who: nameOf[f.user_id] || 'Egy szomszéd'
    };
  });
  return { rideItems, favorItems };
}

// ---------- a levél ----------
function buildMail({ name, rides, favors, weekdayName, baseUrl, unsubUrl }) {
  const asks = rides.filter((r) => r.kind === 'ask').length;
  const offers = rides.length - asks;
  const parts = [];
  if (asks) parts.push(`${asks} fuvarkérés`);
  if (offers) parts.push(`${offers} fuvar szabad hellyel`);
  if (favors.length) parts.push(`${favors.length} új Kaláka-kiírás`);
  // A nap neve a tárgyban: így a Gmail nem fűzi egy szálba a különböző esték leveleit.
  const subject = rides.length
    ? `Holnap (${weekdayName}): ${parts.join(', ')}`
    : `Új a Kalákán: ${parts.join(', ')}`;

  const shownRides = rides.slice(0, MAX_ITEMS_IN_MAIL);
  const shownFavors = favors.slice(0, Math.max(0, MAX_ITEMS_IN_MAIL - shownRides.length));
  const more = rides.length + favors.length - shownRides.length - shownFavors.length;

  // Az időpont elöl áll: így a Gmail nem nézi a "cím, szám" végződést utcacímnek.
  const rideLine = (r) =>
    r.kind === 'ask'
      ? `${r.time} · ${r.who} fuvart keres: ${r.route}`
      : `${r.time} · ${r.who} visz embereket: ${r.route} (${r.seats} szabad hely)`;
  const favorLine = (f) => `${f.who} ${f.isOffer ? 'felajánlja' : 'segítséget kér'}: ${f.title}${f.zone ? ` (${f.zone})` : ''}`;

  const row = (icon, txt, tone) =>
    `<tr><td style="padding:10px 12px;border-bottom:1px solid #EEE8DD;font-size:14px;line-height:1.45;color:#18261F;">
      <span style="display:inline-block;width:22px;">${icon}</span>${tone}${escapeHtml(txt)}</td></tr>`;
  const askTag = '<span style="font-weight:700;color:#A0432B;">Kérés · </span>';
  const offerTag = '<span style="font-weight:700;color:#1E4635;">Szabad hely · </span>';

  const rowsHtml = [
    ...shownRides.map((r) => row(r.kind === 'ask' ? '🙋' : '🚗', rideLine(r), r.kind === 'ask' ? askTag : offerTag)),
    ...shownFavors.map((f) => row('🤝', favorLine(f), ''))
  ].join('');

  const ridesUrl = `${baseUrl}/?open=rides`;
  const favorsUrl = `${baseUrl}/?open=favors`;
  const mainUrl = rides.length ? ridesUrl : favorsUrl;
  const intro = rides.length
    ? `Holnap (${weekdayName}) ezek az utak várnak a környéken. Ha útba esik, egy koppintással jelentkezhetsz.`
    : 'Ma új kiírás került fel a Kalákára, hátha tudsz segíteni.';

  const html = `<!doctype html><html><body style="margin:0;background:#F5F2EB;">
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:520px;margin:0 auto;padding:20px 12px;color:#18261F;">
    <div style="background:#1E4635;border-radius:18px 18px 0 0;padding:16px 20px;">
      <span style="font-size:17px;font-weight:800;color:#FFFFFF;">Kaláka</span>
      <span style="font-size:13px;font-weight:600;color:#BFD9CB;"> · Szentendre</span>
    </div>
    <div style="background:#FFFFFF;border:1px solid #DFD9CE;border-top:0;border-radius:0 0 18px 18px;padding:22px 20px;">
      <h1 style="font-size:20px;line-height:1.3;margin:0 0 8px 0;">Szia ${escapeHtml(name)}!</h1>
      <p style="font-size:14px;line-height:1.5;margin:0 0 12px 0;color:#3F4B44;">${escapeHtml(intro)}</p>
      <div style="background:#E1EFE8;color:#1E4635;border-radius:10px;padding:8px 12px;font-size:12px;font-weight:600;line-height:1.4;margin:0 0 16px 0;">
        🌙 Csak olyan estén írunk, amikor holnapra van kiírás. Legfeljebb napi egy levél.
      </div>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#FBFAF7;border:1px solid #E7E1D6;border-radius:14px;border-collapse:separate;overflow:hidden;">
        ${rowsHtml}
      </table>
      ${more > 0 ? `<p style="font-size:13px;color:#5C6B62;margin:10px 0 0 0;">…és még ${more} további.</p>` : ''}
      <div style="margin:20px 0 4px 0;">
        <a href="${mainUrl}" style="display:inline-block;background:#C86446;color:#FFFFFF;text-decoration:none;font-weight:800;font-size:15px;padding:13px 22px;border-radius:14px;">Megnézem a Kalákában</a>
      </div>
      ${rides.length && favors.length ? `<p style="font-size:13px;margin:10px 0 0 0;"><a href="${favorsUrl}" style="color:#1E4635;font-weight:700;">A Kaláka-kiírások itt vannak</a></p>` : ''}
    </div>
    <p style="font-size:11px;line-height:1.5;color:#5C6B62;margin:16px 8px 0 8px;">
      Azért kapod, mert Kaláka-tag vagy, és a telefonodon nincs bekapcsolva értesítés. Ha bekapcsolod az appban, ezt a levelet nem küldjük.
      <a href="${unsubUrl}" style="color:#5C6B62;">Leiratkozom az esti levelekről</a>
    </p>
  </div></body></html>`;

  const text = [
    `Szia ${name}!`,
    '',
    intro,
    'Csak olyan estén írunk, amikor holnapra van kiírás. Legfeljebb napi egy levél.',
    '',
    ...shownRides.map((r) => `- ${rideLine(r)}`),
    ...shownFavors.map((f) => `- ${favorLine(f)}`),
    more > 0 ? `…és még ${more} további.` : '',
    '',
    `Megnézem: ${mainUrl}`,
    '',
    `Leiratkozás az esti levelekről: ${unsubUrl}`
  ]
    .filter((l, i, arr) => !(l === '' && arr[i - 1] === ''))
    .join('\n');

  return { subject, html, text };
}

async function listAuthEmails(env) {
  const map = {};
  for (let page = 1; page <= 5; page++) {
    const res = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users?page=${page}&per_page=1000`, {
      headers: getServiceHeaders(env)
    });
    if (!res.ok) throw new Error(`Auth ${res.status}`);
    const data = await res.json();
    const users = data?.users || [];
    users.forEach((u) => {
      if (u?.id && u?.email) map[u.id] = u.email;
    });
    if (users.length < 1000) break;
  }
  return map;
}

async function ensurePrefs(env, userIds) {
  if (!userIds.length) return {};
  await fetch(`${env.SUPABASE_URL}/rest/v1/email_digest_prefs?on_conflict=user_id`, {
    method: 'POST',
    headers: getServiceHeaders(env, { Prefer: 'resolution=ignore-duplicates,return=minimal' }),
    body: JSON.stringify(userIds.map((id) => ({ user_id: id })))
  });
  const rows = await getJson(env, `/rest/v1/email_digest_prefs?select=user_id,enabled,unsub_token,last_sent_on`);
  return Object.fromEntries(rows.map((r) => [r.user_id, r]));
}

export async function onRequestPost({ request, env }) {
  const secret = (env.DIGEST_CRON_SECRET || '').trim();
  if (!secret || !timingSafeEqual(request.headers.get('x-cron-secret'), secret)) {
    return jsonResp({ error: 'unauthorized' }, 401);
  }
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return jsonResp({ error: 'supabase_not_configured' }, 500);
  }

  let opts = {};
  try {
    opts = await request.json();
  } catch {
    opts = {};
  }
  const dry = Boolean(opts.dry);
  const testTo = typeof opts.test_to === 'string' ? opts.test_to.trim().toLowerCase() : '';

  if (!dry && !(env.AWS_SES_ACCESS_KEY_ID && env.AWS_SES_SECRET_ACCESS_KEY)) {
    return jsonResp({ error: 'ses_not_configured' }, 500);
  }

  try {
    const now = new Date();
    const today = budapestDate(now);
    const tomorrow = budapestDate(new Date(now.getTime() + 24 * 3600 * 1000));
    const tomorrowWeekday = new Date(`${tomorrow}T12:00:00Z`).getUTCDay();
    const baseUrl = (env.PUBLIC_APP_URL || 'https://kalakazz.hu').replace(/\/$/, '');

    const { rideItems, favorItems } = await collectItems(env, tomorrow, tomorrowWeekday);
    if (!rideItems.length && !favorItems.length && !testTo) {
      return jsonResp({ ok: true, skipped: 'nothing_to_send', tomorrow });
    }

    const [profiles, pushRows, emails] = await Promise.all([
      getJson(env, `/rest/v1/profiles?beta_approved=eq.true&select=id,display_name,email_notifications_enabled,is_suspended`),
      getJson(env, `/rest/v1/push_subscriptions?select=user_id`),
      listAuthEmails(env)
    ]);
    const hasPush = new Set(pushRows.map((p) => p.user_id));

    let candidates;
    if (testTo) {
      candidates = profiles.filter((p) => (emails[p.id] || '').toLowerCase() === testTo);
      if (!candidates.length) return jsonResp({ error: 'test_to_not_a_member' }, 400);
    } else {
      candidates = profiles.filter(
        (p) => !p.is_suspended && p.email_notifications_enabled !== false && !hasPush.has(p.id) && emails[p.id]
      );
    }

    const prefs = dry ? {} : await ensurePrefs(env, candidates.map((p) => p.id));
    const weekdayName = HU_WEEKDAY[tomorrowWeekday];
    const jobs = [];
    for (const p of candidates) {
      const pref = prefs[p.id];
      if (!testTo && pref && (pref.enabled === false || pref.last_sent_on === today)) continue;
      const rides = rideItems.filter((r) => r.userId !== p.id);
      const favors = favorItems.filter((f) => f.userId !== p.id);
      if (!rides.length && !favors.length && !testTo) continue;
      jobs.push({ p, rides, favors, pref });
      if (jobs.length >= MAX_RECIPIENTS) break;
    }

    if (dry) {
      const sample = jobs[0]
        ? buildMail({
            name: (jobs[0].p.display_name || 'Szomszéd').split(' ')[0],
            rides: jobs[0].rides,
            favors: jobs[0].favors,
            weekdayName,
            baseUrl,
            unsubUrl: `${baseUrl}/api/digest-unsubscribe?t=minta`
          })
        : null;
      return jsonResp({
        ok: true,
        dry: true,
        tomorrow,
        rides: rideItems.length,
        favors: favorItems.length,
        recipients: jobs.length,
        sample_subject: sample?.subject || null,
        sample_text: sample?.text || null
      });
    }

    const remaining = Math.max(0, jobs.length - MAX_SENDS_PER_CALL);
    jobs.splice(MAX_SENDS_PER_CALL);
    skipCustomHeaders = false;
    let sent = 0;
    let failed = 0;
    const errors = [];
    const sentIds = [];
    for (let i = 0; i < jobs.length; i += 4) {
      const batch = jobs.slice(i, i + 4);
      const results = await Promise.allSettled(
        batch.map(async ({ p, rides, favors, pref }) => {
          const unsubUrl = `${baseUrl}/api/digest-unsubscribe?t=${encodeURIComponent(pref?.unsub_token || '')}`;
          const mail = buildMail({
            name: (p.display_name || 'Szomszéd').split(' ')[0],
            rides: testTo && !rides.length && !favors.length ? rideItems : rides,
            favors: testTo && !rides.length && !favors.length ? favorItems : favors,
            weekdayName,
            baseUrl,
            unsubUrl
          });
          const res = await sendViaSes(env, { to: emails[p.id], ...mail, unsubUrl });
          if (!res.ok) throw new Error(`SES ${res.status}: ${res.text.slice(0, 200)}`);
          return p.id;
        })
      );
      results.forEach((r) => {
        if (r.status === 'fulfilled') {
          sent += 1;
          sentIds.push(r.value);
        } else {
          failed += 1;
          if (errors.length < 5) errors.push(String(r.reason?.message || r.reason));
        }
      });
    }

    if (sentIds.length && !testTo) {
      await fetch(
        `${env.SUPABASE_URL}/rest/v1/email_digest_prefs?user_id=in.(${sentIds.map(encodeURIComponent).join(',')})`,
        {
          method: 'PATCH',
          headers: getServiceHeaders(env, { Prefer: 'return=minimal' }),
          body: JSON.stringify({ last_sent_on: today, updated_at: new Date().toISOString() })
        }
      );
    }

    console.log(JSON.stringify({ event: 'evening_digest', tomorrow, sent, failed, remaining, test: Boolean(testTo) }));
    return jsonResp({ ok: failed === 0, tomorrow, sent, failed, remaining: testTo ? 0 : remaining, errors });
  } catch (err) {
    console.error(JSON.stringify({ event: 'evening_digest_error', error: String(err?.message || err) }));
    return jsonResp({ error: 'internal', detail: String(err?.message || err) }, 500);
  }
}

export async function onRequest({ request }) {
  if (request.method !== 'POST') return jsonResp({ error: 'method_not_allowed' }, 405);
  return jsonResp({ error: 'unexpected' }, 500);
}
