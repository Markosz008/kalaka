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

  const emailQuota = await checkResendQuota(env);

  const healthy = supabaseCheck.ok;
  const warnings = [];
  if (emailQuota.warning) warnings.push(emailQuota.warning);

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
      emailFallback: { configured: emailFallbackConfigured, quota: emailQuota }
    }
  };

  if (!healthy) {
    console.error(JSON.stringify({ event: 'health_check_degraded', ...payload }));
  } else if (warnings.length) {
    console.warn(JSON.stringify({ event: 'health_check_warning', warnings, quota: emailQuota }));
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
