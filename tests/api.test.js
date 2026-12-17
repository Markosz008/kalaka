import { describe, it, expect, vi, afterEach } from 'vitest';
import { onRequestGet as hevGet } from '../functions/api/hev.js';
import { onRequestGet as healthGet } from '../functions/api/health.js';
import {
  onRequestGet as pushGet,
  onRequestPost as pushPost
} from '../functions/api/radar-push.js';
import { onRequestGet as geocodeGet } from '../functions/api/geocode.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('HÉV API (graceful degradation)', () => {
  it('BKK API kieséskor automatikusan menetrendi fallbackre vált', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('BKK timeout')));

    const res = await hevGet();
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('max-age=30');
    expect(data.ok).toBe(true);
    expect(data.source).toBe('schedule');
    expect(data.departures).toHaveLength(3);
    expect(data.arrivals).toHaveLength(3);
    expect(data.departures[0].timeStr).toMatch(/^\d{2}:\d{2}$/);
    expect(data.arrivals[0].timeStr).toMatch(/^\d{2}:\d{2}$/);
  });
});

describe('Health API (observability)', () => {
  it('hiányzó Supabase env esetén 503 degraded választ ad', async () => {
    const res = await healthGet({ env: {} });
    const data = await res.json();

    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(data.status).toBe('degraded');
    expect(data.checks.supabase.configured).toBe(false);
  });

  it('elérhető Supabase esetén 200 ok választ ad válaszidővel', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 200 })));

    const res = await healthGet({
      env: {
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_ANON_KEY: 'test-anon-key',
        VAPID_PUBLIC_KEY: 'pub',
        VAPID_PRIVATE_KEY: 'priv'
      }
    });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.status).toBe('ok');
    expect(data.checks.supabase.ok).toBe(true);
    expect(typeof data.checks.supabase.latencyMs).toBe('number');
    expect(data.checks.webPush.configured).toBe(true);
  });

  it('Supabase 500 hiba esetén 503 degraded státuszra vált', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('err', { status: 500 })));

    const res = await healthGet({
      env: {
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'test-key'
      }
    });
    const data = await res.json();

    expect(res.status).toBe(503);
    expect(data.status).toBe('degraded');
    expect(data.checks.supabase.status).toBe(500);
  });
});

describe('Health API (Resend kvóta)', () => {
  const env = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'test-anon-key',
    RESEND_API_KEY: 're_test'
  };
  const usage = (dailyUsed, monthlyUsed = 10) =>
    new Response(
      JSON.stringify({
        object: 'usage',
        emails: {
          daily: { used: dailyUsed, limit: 100, resets_at: '2026-12-09T00:00:00.000Z' },
          monthly: { used: monthlyUsed, limit: 3000 }
        }
      }),
      { status: 200 }
    );
  const mockFetch = (usageRes) =>
    vi.fn((url) =>
      Promise.resolve(String(url).includes('api.resend.com') ? usageRes : new Response('{}', { status: 200 }))
    );

  it('a napi keret 80%-a alatt ok marad', async () => {
    vi.stubGlobal('fetch', mockFetch(usage(40)));
    const res = await healthGet({ env });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.status).toBe('ok');
    expect(data.checks.emailFallback.quota.dailyUsed).toBe(40);
  });

  it('a napi keret 80%-ánál warning státuszt ad, de 200-zal', async () => {
    vi.stubGlobal('fetch', mockFetch(usage(85)));
    const res = await healthGet({ env });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.status).toBe('warning');
    expect(data.warnings[0]).toBe('resend_daily_quota:85/100');
  });

  it('küldésre korlátozott kulcsnál nem riaszt, csak jelzi', async () => {
    vi.stubGlobal('fetch', mockFetch(new Response('{}', { status: 401 })));
    const res = await healthGet({ env });
    const data = await res.json();

    expect(data.status).toBe('ok');
    expect(data.checks.emailFallback.quota.reason).toBe('usage_forbidden');
  });
});

describe('Health API (terhelés-figyelés)', () => {
  const env = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-key'
  };
  const mockFetch = (metrics) =>
    vi.fn((url) =>
      Promise.resolve(
        String(url).includes('system_load_metrics')
          ? new Response(JSON.stringify(metrics), { status: 200 })
          : new Response('{}', { status: 200 })
      )
    );

  it('alacsony terhelésnél ok marad', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch({ realtime_users: 12, realtime_subscriptions: 60, db_size_mb: 40, connections: 9, max_connections: 60 })
    );
    const res = await healthGet({ env });
    const data = await res.json();
    expect(data.status).toBe('ok');
    expect(data.checks.load.realtimeUsers).toBe(12);
  });

  it('150 egyidejű felhasználónál figyelmeztet', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch({ realtime_users: 160, realtime_subscriptions: 900, db_size_mb: 40, connections: 9, max_connections: 60 })
    );
    const res = await healthGet({ env });
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.status).toBe('warning');
    expect(data.warnings).toContain('realtime_users:160/150');
  });

  it('ha a mérőfüggvény nem elérhető, nem riaszt', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url) =>
        Promise.resolve(
          String(url).includes('system_load_metrics') ? new Response('{}', { status: 404 }) : new Response('{}', { status: 200 })
        )
      )
    );
    const res = await healthGet({ env });
    const data = await res.json();
    expect(data.status).toBe('ok');
    expect(data.checks.load.checked).toBe(false);
  });
});

describe('Radar Push API (security gate)', () => {
  const baseEnv = {
    VAPID_PUBLIC_KEY: 'pub',
    VAPID_PRIVATE_KEY: 'priv',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    RESEND_API_KEY: 'resend-key'
  };

  it('hiányzó VAPID_PUBLIC_KEY esetén 500-at ad GET-re', async () => {
    const res = await pushGet({ env: {} });
    expect(res.status).toBe(500);
  });

  it('VAPID_PUBLIC_KEY meglétekor no-store headerrel visszaadja a kulcsot', async () => {
    const res = await pushGet({ env: { VAPID_PUBLIC_KEY: 'pub-key-123' } });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(data.publicKey).toBe('pub-key-123');
  });

  it('Authorization Bearer token nélkül 401-gyel elutasítja a POST kérést', async () => {
    const req = new Request('https://kalakazz.hu/api/radar-push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'new_ride', ride_id: '123' })
    });

    const res = await pushPost({ request: req, env: baseEnv });
    expect(res.status).toBe(401);
  });

  it('nem béta-tag bejelentkezett felhasználót 403-mal elutasít', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'user-1' }), { status: 200 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify([{ beta_approved: false, is_admin: false, is_suspended: false }]),
            { status: 200 }
          )
        )
    );

    const req = new Request('https://kalakazz.hu/api/radar-push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-jwt'
      },
      body: JSON.stringify({ mode: 'alert', alert_id: 'alert-1' })
    });

    const res = await pushPost({ request: req, env: baseEnv });
    expect(res.status).toBe(403);
  });

  it('óránként 3 fuvar-értesítés után nem küld többet', async () => {
    const createdAt = new Date().toISOString();
    vi.stubGlobal(
      'fetch',
      vi.fn((url) => {
        const u = String(url);
        if (u.includes('/auth/v1/user')) {
          return Promise.resolve(new Response(JSON.stringify({ id: 'user-1' }), { status: 200 }));
        }
        if (u.includes('/rest/v1/profiles')) {
          return Promise.resolve(
            new Response(JSON.stringify([{ beta_approved: true, is_admin: false, is_suspended: false }]), { status: 200 })
          );
        }
        if (u.includes('/rest/v1/rides?id=eq.')) {
          return Promise.resolve(
            new Response(
              JSON.stringify([{ id: 'ride-9', user_id: 'user-1', kind: 'offer', created_at: createdAt, push_sent_at: null }]),
              { status: 200 }
            )
          );
        }
        if (u.includes('/rest/v1/rides?user_id=eq.')) {
          return Promise.resolve(new Response(JSON.stringify([{ id: 'a' }, { id: 'b' }, { id: 'c' }]), { status: 200 }));
        }
        return Promise.resolve(new Response('[]', { status: 200 }));
      })
    );

    const req = new Request('https://kalakazz.hu/api/radar-push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-jwt' },
      body: JSON.stringify({ mode: 'new_ride', ride_id: 'ride-9' })
    });

    const res = await pushPost({ request: req, env: baseEnv });
    const data = await res.json();
    expect(data.skipped).toBe(true);
    expect(data.reason).toBe('rate_limited');
  });

  it('felfüggesztett béta-tagot 403-mal elutasít', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'user-2' }), { status: 200 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify([{ beta_approved: true, is_admin: false, is_suspended: true }]),
            { status: 200 }
          )
        )
    );

    const req = new Request('https://kalakazz.hu/api/radar-push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-jwt'
      },
      body: JSON.stringify({ mode: 'alert', alert_id: 'alert-1' })
    });

    const res = await pushPost({ request: req, env: baseEnv });
    expect(res.status).toBe(403);
  });

  it('már értesített üzenetre nem küld újra push-t vagy e-mailt', async () => {
    const nowIso = new Date().toISOString();
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'user-1' }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ beta_approved: true, is_admin: false, is_suspended: false }]),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: 'agr-1',
              requester_id: 'user-1',
              helper_id: 'user-2',
              status: 'agreed',
              ride_id: 'ride-1',
              favor_id: null
            }
          ]),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ id: 'msg-1', body: 'Szia', created_at: nowIso, notified_at: nowIso }]),
          { status: 200 }
        )
      );

    vi.stubGlobal('fetch', mockFetch);

    const req = new Request('https://kalakazz.hu/api/radar-push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-jwt'
      },
      body: JSON.stringify({ mode: 'agreement', agreement_id: 'agr-1' })
    });

    const res = await pushPost({ request: req, env: baseEnv });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.skipped).toBe(true);
    expect(data.reason).toBe('no_recent_or_already_notified');
    expect(mockFetch).toHaveBeenCalledTimes(4);
  });

  it('kikapcsolt e-mail értesítésű címzettnek nem küld fallback e-mailt', async () => {
    const nowIso = new Date().toISOString();
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'user-1' }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ beta_approved: true, is_admin: false, is_suspended: false }]),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: 'agr-1',
              requester_id: 'user-1',
              helper_id: 'user-2',
              status: 'agreed',
              ride_id: 'ride-1',
              favor_id: null
            }
          ]),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ id: 'msg-2', body: 'Indulok', created_at: nowIso, notified_at: null }]),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 'msg-2' }]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ email_notifications_enabled: false, is_suspended: false }]),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }));

    vi.stubGlobal('fetch', mockFetch);

    const req = new Request('https://kalakazz.hu/api/radar-push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-jwt'
      },
      body: JSON.stringify({ mode: 'agreement', agreement_id: 'agr-1' })
    });

    const res = await pushPost({ request: req, env: baseEnv });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.emailFallback).toEqual({ sent: false, reason: 'opted_out' });
    expect(mockFetch).toHaveBeenCalledTimes(8);
  });
});

describe('Geocode API (címkereső proxy)', () => {
  const makeCtx = (q, headers = {}, env = { GEOAPIFY_API_KEY: 'test-key' }) => ({
    request: new Request(`https://kalakazz.hu/api/geocode?q=${encodeURIComponent(q)}&lat=47.67&lng=19.08`, {
      headers
    }),
    env,
    waitUntil: () => {}
  });

  it('idegen oldalról érkező kérést 403-mal elutasít, a Geoapify-t nem hívja', async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal('fetch', mockFetch);
    const res = await geocodeGet(makeCtx('Katona József utca', { Referer: 'https://mas-oldal.hu/' }));
    expect(res.status).toBe(403);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('hiányzó kulcsnál 503-at ad, hogy a böngésző tartalékra váltson', async () => {
    const res = await geocodeGet(makeCtx('Katona József utca', { Referer: 'https://kalakazz.hu/' }, {}));
    expect(res.status).toBe(503);
  });

  it('a Geoapify találatait magyar címkékké alakítja, a külföldieket kiszűri', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            { country_code: 'hu', city: 'Budapest', street: 'Katona József utca', housenumber: '33', postcode: '1137', district: 'XIII. kerület', lat: 47.51, lon: 19.05 },
            { country_code: 'sk', city: 'Komárno', street: 'Katona József utca', lat: 47.76, lon: 18.12 }
          ]
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', mockFetch);
    const res = await geocodeGet(makeCtx('Katona József utca 33', { Referer: 'https://kalakazz.hu/' }));
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.results).toHaveLength(1);
    expect(data.results[0]).toMatchObject({ label: 'Budapest, Katona József utca 33.', lat: 47.51, lng: 19.05 });
    expect(mockFetch.mock.calls[0][0]).toContain('filter=countrycode:hu');
  });
});
