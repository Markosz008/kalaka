export async function onRequestGet(context) {
  const { env = {} } = context || {};
  const startedAt = Date.now();
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  };

  const supabaseUrl = (env.SUPABASE_URL || '').trim().replace(/\/$/, '');
  const apiKey = (env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const pushConfigured = Boolean((env.VAPID_PUBLIC_KEY || '').trim() && (env.VAPID_PRIVATE_KEY || '').trim());
  const emailFallbackConfigured = Boolean((env.RESEND_API_KEY || '').trim());

  const supabaseCheck = {
    ok: false,
    configured: Boolean(supabaseUrl && apiKey),
    status: null,
    latencyMs: null
  };

  if (supabaseCheck.configured) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);
    const pingStart = Date.now();
    try {
      const res = await fetch(`${supabaseUrl}/auth/v1/health`, {
        headers: { apikey: apiKey },
        signal: controller.signal
      });
      supabaseCheck.status = res.status;
      supabaseCheck.ok = res.ok;
    } catch (err) {
      supabaseCheck.error = err?.name === 'AbortError' ? 'timeout' : 'network_error';
    } finally {
      clearTimeout(timeoutId);
      supabaseCheck.latencyMs = Date.now() - pingStart;
    }
  }

  const [emailQuota, load] = await Promise.all([
    checkResendQuota(env),
    supabaseCheck.ok ? checkDatabaseLoad(env, supabaseUrl) : Promise.resolve({ checked: false, reason: 'skipped' })
  ]);

  const healthy = supabaseCheck.ok;
  const warnings = [];
  if (emailQuota.warning) warnings.push(emailQuota.warning);
  if (Array.isArray(load.warnings)) warnings.push(...load.warnings);

  const payload = {
    // 'degraded' (503): az app nem működik. 'warning' (200): működik, de hamarosan baj lesz.
    status: !healthy ? 'degraded' : warnings.length ? 'warning' : 'ok',
    service: 'kalaka-szentendre',
    timestamp: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    warnings,
    checks: {
      supabase: supabaseCheck,
      webPush: { configured: pushConfigured },
      emailFallback: { configured: emailFallbackConfigured, quota: emailQuota },
      load
    }
  };

  if (!healthy) {
    console.error(JSON.stringify({ event: 'health_check_degraded', ...payload }));
  } else if (warnings.length) {
    console.warn(JSON.stringify({ event: 'health_check_warning', warnings, quota: emailQuota, load }));
  }

  return new Response(JSON.stringify(payload), {
    status: healthy ? 200 : 503,
    headers
  });
}

// A Resend ingyenes csomagja napi 100 / havi 3000 levelet enged, és túllépéskor
// 429-et ad, a levelet nem küldi el később sem. Ez a figyelmeztetés időben szól.
const QUOTA_WARN_RATIO = 0.8;

async function checkResendQuota(env) {
  // A küldésre korlátozott kulcs (sending access) a /usage végpontot nem érheti el,
  // ezért külön, teljes jogú kulcs is megadható RESEND_USAGE_API_KEY néven.
  const key = (env.RESEND_USAGE_API_KEY || env.RESEND_API_KEY || '').trim();
  if (!key) return { checked: false, reason: 'not_configured' };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch('https://api.resend.com/usage', {
      headers: { Authorization: `Bearer ${key}` },
      signal: controller.signal
    });
    if (!res.ok) {
      return { checked: false, reason: res.status === 401 || res.status === 403 ? 'usage_forbidden' : `http_${res.status}` };
    }
    const data = await res.json();
    const daily = data?.emails?.daily || {};
    const monthly = data?.emails?.monthly || {};
    const result = {
      checked: true,
      dailyUsed: daily.used ?? null,
      dailyLimit: daily.limit ?? null,
      dailyResetsAt: daily.resets_at ?? null,
      monthlyUsed: monthly.used ?? null,
      monthlyLimit: monthly.limit ?? null
    };

    const over = (used, limit) =>
      typeof used === 'number' && typeof limit === 'number' && limit > 0 && used >= limit * QUOTA_WARN_RATIO;

    if (over(result.dailyUsed, result.dailyLimit)) {
      result.warning = `resend_daily_quota:${result.dailyUsed}/${result.dailyLimit}`;
    } else if (over(result.monthlyUsed, result.monthlyLimit)) {
      result.warning = `resend_monthly_quota:${result.monthlyUsed}/${result.monthlyLimit}`;
    }
    return result;
  } catch (err) {
    return { checked: false, reason: err?.name === 'AbortError' ? 'timeout' : 'network_error' };
  } finally {
    clearTimeout(timeoutId);
  }
}

// Terhelés-figyelés: a Supabase ingyenes csomagja kb. 200 egyidejű élő (Realtime) kapcsolatot,
// 500 MB adatbázist és korlátozott számú adatbázis-kapcsolatot enged. Ezek 75%-ánál
// figyelmeztetünk; a figyelmeztetéstől az óránkénti GitHub-ellenőrzés hibát jelez és e-mailt küld.
export const LOAD_LIMITS = {
  realtimeUsers: 150,
  dbSizeMb: 375,
  connectionsRatio: 0.75
};

async function checkDatabaseLoad(env, supabaseUrl) {
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!key || !supabaseUrl) return { checked: false, reason: 'not_configured' };
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/system_load_metrics`, {
      method: 'POST',
      headers,
      body: '{}',
      signal: controller.signal
    });
    if (!res.ok) return { checked: false, reason: `http_${res.status}` };
    const m = await res.json();
    const result = {
      checked: true,
      realtimeUsers: m?.realtime_users ?? null,
      realtimeSubscriptions: m?.realtime_subscriptions ?? null,
      dbSizeMb: m?.db_size_mb ?? null,
      connections: m?.connections ?? null,
      maxConnections: m?.max_connections ?? null,
      warnings: []
    };
    const limitUsers = Number(env.LOAD_WARN_REALTIME_USERS) || LOAD_LIMITS.realtimeUsers;
    if (typeof result.realtimeUsers === 'number' && result.realtimeUsers >= limitUsers) {
      result.warnings.push(`realtime_users:${result.realtimeUsers}/${limitUsers}`);
    }
    if (typeof result.dbSizeMb === 'number' && result.dbSizeMb >= LOAD_LIMITS.dbSizeMb) {
      result.warnings.push(`db_size_mb:${result.dbSizeMb}/500`);
    }
    if (
      typeof result.connections === 'number' &&
      typeof result.maxConnections === 'number' &&
      result.maxConnections > 0 &&
      result.connections >= result.maxConnections * LOAD_LIMITS.connectionsRatio
    ) {
      result.warnings.push(`db_connections:${result.connections}/${result.maxConnections}`);
    }
    return result;
  } catch (err) {
    return { checked: false, reason: err?.name === 'AbortError' ? 'timeout' : 'network_error' };
  } finally {
    clearTimeout(timeoutId);
  }
}
