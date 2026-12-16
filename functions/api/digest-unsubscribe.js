// Leiratkozás az esti összefoglalóról, bejelentkezés nélkül, a levélben kapott kóddal.
// GET: megerősítő oldal (hogy a levelezők linkellenőrzője ne iratkoztasson le magától).
// POST: leiratkozás (a gomb, illetve a Gmail/Apple Mail "egy kattintásos" leiratkozása).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function page(title, bodyHtml, status = 200) {
  return new Response(
    `<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${title}</title></head>
<body style="margin:0;background:#F5F2EB;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#18261F;">
<div style="max-width:440px;margin:0 auto;padding:48px 20px;">
<div style="font-size:13px;font-weight:800;color:#1E4635;margin-bottom:12px;">Kaláka · Szentendre</div>
${bodyHtml}
</div></body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  );
}

function getServiceHeaders(env, extra = {}) {
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const headers = { apikey: key, 'Content-Type': 'application/json', ...extra };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  return headers;
}

function getToken(request) {
  const t = new URL(request.url).searchParams.get('t') || '';
  return UUID_RE.test(t) ? t : null;
}

const invalid = () =>
  page(
    'Érvénytelen link',
    '<h1 style="font-size:20px;">Ez a leiratkozó link nem érvényes</h1><p style="font-size:14px;line-height:1.5;">Az esti leveleket a Kaláka appban, a profilodnál is kikapcsolhatod.</p>',
    400
  );

export async function onRequestGet({ request }) {
  const token = getToken(request);
  if (!token) return invalid();
  return page(
    'Leiratkozás',
    `<h1 style="font-size:20px;margin:0 0 10px 0;">Leiratkozol a Kaláka értesítő leveleiről?</h1>
<p style="font-size:14px;line-height:1.5;color:#3F4B44;">Ezután nem kapsz esti összefoglalót és „útba eshet” levelet a környékbeli fuvarkérésekről. Az üzeneteidről szóló értesítések maradnak.</p>
<form method="POST" action="/api/digest-unsubscribe?t=${token}">
<button type="submit" style="margin-top:12px;background:#1E4635;color:#fff;border:0;font-weight:800;font-size:15px;padding:13px 22px;border-radius:14px;">Igen, leiratkozom</button>
</form>`
  );
}

export async function onRequestPost({ request, env }) {
  const token = getToken(request);
  if (!token) return invalid();
  const res = await fetch(
    `${env.SUPABASE_URL}/rest/v1/email_digest_prefs?unsub_token=eq.${token}`,
    {
      method: 'PATCH',
      headers: getServiceHeaders(env, { Prefer: 'return=representation' }),
      body: JSON.stringify({ enabled: false, updated_at: new Date().toISOString() })
    }
  );
  const rows = res.ok ? await res.json() : [];
  if (!rows.length) return invalid();
  return page(
    'Leiratkoztál',
    `<h1 style="font-size:20px;margin:0 0 10px 0;">Kész, leiratkoztál ✓</h1>
<p style="font-size:14px;line-height:1.5;color:#3F4B44;">Több esti összefoglalót és „útba eshet” levelet nem küldünk. Ha meggondolod magad, a Kalákában bármikor bekapcsolhatod a telefonos értesítéseket.</p>
<a href="https://kalakazz.hu/" style="display:inline-block;margin-top:12px;color:#1E4635;font-weight:800;">Vissza a Kalákára</a>`
  );
}
