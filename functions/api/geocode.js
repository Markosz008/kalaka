// Címkereső proxy a Geoapify felé.
// - Az API-kulcs a szerveren marad (GEOAPIFY_API_KEY környezeti változó).
// - A gyakori kereséseket a Cloudflare gyorsítótárában tartjuk, így a második ember már azonnal kap választ,
//   és a napi ingyenes keret is lassabban fogy.
// - Ha a kulcs hiányzik vagy a Geoapify nem válaszol, üres listát adunk, és a böngésző a régi
//   (Photon / Nominatim) keresőre vált.

const CACHE_SECONDS = 60 * 60 * 24 * 7; // 7 nap
const ALLOWED_ORIGINS = ['https://kalakazz.hu', 'http://localhost:5173', 'http://localhost:4173'];

function jsonResp(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders }
  });
}

function isAllowedRequest(request) {
  // Csak a saját oldalunkról jövő kéréseket szolgáljuk ki, hogy más ne a mi keretünket használja.
  const origin = request.headers.get('Origin') || '';
  const referer = request.headers.get('Referer') || '';
  const source = origin || referer;
  if (!source) return false;
  return ALLOWED_ORIGINS.some((o) => source === o || source.startsWith(`${o}/`)) ||
    /^https:\/\/([a-z0-9-]+\.)?kalaka-szentendre\.pages\.dev(\/|$)/.test(source);
}

function roundCoord(v, fallback) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : fallback;
}

export function formatGeoapifyResult(r) {
  const lat = Number(r?.lat);
  const lng = Number(r?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (r.country_code && r.country_code !== 'hu') return null;

  const city = r.city || r.town || r.village || r.municipality || '';
  const street = r.street || '';
  const house = r.housenumber ? `${String(r.housenumber).replace(/\.$/, '')}.` : '';
  const name = r.name && r.name !== street ? r.name : '';

  let main;
  if (street) {
    main = `${city ? `${city}, ` : ''}${street}${house ? ` ${house}` : ''}`;
  } else if (name) {
    main = `${city && !name.includes(city) ? `${city}, ` : ''}${name}`;
  } else {
    main = r.address_line1 || r.formatted || city;
  }
  if (!main) return null;

  const district = r.district || r.suburb || '';
  const subtitle = [r.postcode, city, district && district !== city ? district : '']
    .filter(Boolean)
    .join(' • ');

  return {
    source: 'geoapify',
    label: main,
    subtitle: subtitle || 'Magyarország',
    lat,
    lng
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim().replace(/\s+/g, ' ').slice(0, 120);

  if (q.length < 3) return jsonResp({ results: [] });
  if (!isAllowedRequest(request)) return jsonResp({ results: [], error: 'forbidden' }, 403);
  if (!env.GEOAPIFY_API_KEY) return jsonResp({ results: [], error: 'not_configured' }, 503);

  const lat = roundCoord(url.searchParams.get('lat'), 47.67);
  const lng = roundCoord(url.searchParams.get('lng'), 19.08);

  // Gyorsítótár-kulcs: kisbetűs szöveg + kerekített súlypont. A kulcs nem tartalmazza az API-kulcsot.
  const cacheKey = new Request(
    `https://geocode-cache.kalakazz.hu/v1?q=${encodeURIComponent(q.toLowerCase())}&lat=${lat}&lng=${lng}`
  );
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }

  const apiUrl =
    `https://api.geoapify.com/v1/geocode/autocomplete?text=${encodeURIComponent(q)}` +
    `&lang=hu&limit=6&format=json&filter=countrycode:hu&bias=proximity:${lng},${lat}` +
    `&apiKey=${encodeURIComponent(env.GEOAPIFY_API_KEY)}`;

  let results = [];
  try {
    const res = await fetch(apiUrl, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) {
      console.warn(JSON.stringify({ event: 'geocode_upstream_error', status: res.status }));
      return jsonResp({ results: [], error: 'upstream' }, 502);
    }
    const data = await res.json();
    const seen = new Set();
    for (const r of data?.results || []) {
      const item = formatGeoapifyResult(r);
      if (!item) continue;
      const k = item.label.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      results.push(item);
    }
  } catch (err) {
    console.warn(JSON.stringify({ event: 'geocode_upstream_error', message: String(err?.message || err) }));
    return jsonResp({ results: [], error: 'upstream' }, 502);
  }

  const response = jsonResp({ results }, 200, {
    'Cache-Control': `public, max-age=${CACHE_SECONDS}`
  });
  if (cache) context.waitUntil?.(cache.put(cacheKey, response.clone()));
  return response;
}
