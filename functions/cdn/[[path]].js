// R2 文件公开访问（CDN 代理）+ 图片多档变体 + AVIF 内容协商 + 边缘缓存 + ETag/304
// 变体约定：images/x.jpg 的 480 档为 images/x-480w.webp / x-480w.avif（预生成上传 R2）。
// 协商：请求 *-480/800/1200w.webp 且 Accept 明确含 image/avif 时优先同档 .avif；
//       avif 缺失回退 webp 变体，再缺失回退原图（短缓存），srcset 永不破图，
//       变体补齐后自动生效。不带 image/avif 的 Accept 行为与协商前一致。
// 缓存防串：协商响应带 Vary: Accept，且边缘缓存 key 内部加 __fxfmt=avif|webp 区分，
//       avif/webp 两份响应互不污染；avif 缺失时回退的 webp 只短缓存，
//       避免把 webp 以 immutable 钉死在 avif 缓存位、变体补齐后仍不生效。
import { edgeCache } from '../_edge.js';

const ALLOWED_PREFIXES = ['images/', 'videos/', 'avatars/'];
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  avif: 'image/avif', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm',
  svg: 'image/svg+xml', ico: 'image/x-icon' };
const NEGOTIATED_TIERS = new Set(['480', '640', '800', '1200']);
const TIER_LADDER = [1200, 800, 640, 480]; // 变体缺失时先降到已有低档，最后才回退原图（防新图未生成变体时手机直发 1280 原图）

// Accept 是否明确接受 image/avif（q=0 视为不接受；*/* 不算，避免改变既有客户端行为）
function acceptsAvif(request) {
  const accept = request.headers.get('Accept') || '';
  return accept.split(',').some(part => {
    const [type, ...params] = part.trim().split(';').map(s => s.trim());
    if (type.toLowerCase() !== 'image/avif') return false;
    const q = params.find(p => p.toLowerCase().startsWith('q='));
    return !q || parseFloat(q.slice(2)) > 0;
  });
}

export async function onRequest(context) {
  const { params, env, request } = context;
  const key = params.path.join('/');
  if (!key) return new Response('Not Found', { status: 404 });
  if (!ALLOWED_PREFIXES.some(p => key.startsWith(p))) return new Response('Forbidden', { status: 403 });

  const rangeHeader = request.headers.get('Range');
  // 可协商的变体请求：*-480/800/1200w.webp（Range 请求不协商，保持字节语义）
  const tier = key.match(/^(.+)-(480|640|800|1200)w\.webp$/i);
  const negotiable = !!tier && NEGOTIATED_TIERS.has(tier[2]) && !rangeHeader;
  const wantsAvif = negotiable && acceptsAvif(request);
  // 边缘缓存 key：协商类请求按格式分开存取，防 avif/webp 串缓存
  let cacheKey = request;
  if (negotiable) {
    const u = new URL(request.url);
    u.searchParams.set('__fxfmt', wantsAvif ? 'avif' : 'webp');
    cacheKey = new Request(u.toString(), { method: 'GET' });
  }

  const cache = edgeCache();
  if (cache && request.method === 'GET' && !rangeHeader) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const etag = hit.headers.get('ETag');
        const inm = request.headers.get('If-None-Match');
        if (etag && inm && inm.includes(etag)) return new Response(null, { status: 304, headers: hit.headers });
        const h = new Headers(hit.headers); h.set('X-Edge-Cache', 'HIT');
        return new Response(hit.body, { status: hit.status, headers: h });
      }
    } catch (e) { /* 缓存异常降级回源 */ }
  }

  try {
    let object = null, servedKey = key, isFallback = false, fallbackKind = '';
    const variant = key.match(/^(.+)-(\d+)w\.(webp|avif)$/i);
    if (rangeHeader) {
      const m = rangeHeader.match(/bytes=(\d+)-(\d*)/);
      const opts = m ? { range: { offset: parseInt(m[1]), length: m[2] ? parseInt(m[2]) - parseInt(m[1]) + 1 : undefined } } : undefined;
      object = await env.FUXICUN_BUCKET.get(key, opts);
    } else if (wantsAvif) {
      // 优先同档 avif -> webp 变体 -> 原图
      const avifKey = tier[1] + '-' + tier[2] + 'w.avif';
      object = await env.FUXICUN_BUCKET.get(avifKey);
      if (object) servedKey = avifKey;
      if (!object) {
        object = await env.FUXICUN_BUCKET.get(key);
        if (object) { isFallback = true; fallbackKind = 'webp'; }
      }
      if (!object) {
        for (const w of TIER_LADDER.filter(w => w < parseInt(tier[2]))) {
          object = await env.FUXICUN_BUCKET.get(tier[1] + '-' + w + 'w.webp');
          if (object) { servedKey = tier[1] + '-' + w + 'w.webp'; isFallback = true; fallbackKind = 'webp'; break; }
        }
      }
      if (!object) {
        for (const ext of ['webp', 'jpg', 'jpeg', 'png']) {
          object = await env.FUXICUN_BUCKET.get(tier[1] + '.' + ext);
          if (object) { servedKey = tier[1] + '.' + ext; isFallback = true; fallbackKind = 'original'; break; }
        }
      }
    } else {
      object = await env.FUXICUN_BUCKET.get(key);
      if (!object && variant) {
        // 变体缺失回退：直达 .avif 先回退同档 .webp，再回退原图
        const lowerTiers = TIER_LADDER.filter(w => w < parseInt(variant[2]))
          .map(w => variant[1] + '-' + w + 'w.' + variant[3].toLowerCase());
        const candidates = variant[3].toLowerCase() === 'avif'
          ? [variant[1] + '-' + variant[2] + 'w.webp', ...lowerTiers,
             ...TIER_LADDER.filter(w => w < parseInt(variant[2])).map(w => variant[1] + '-' + w + 'w.webp'),
             variant[1] + '.webp', variant[1] + '.jpg', variant[1] + '.jpeg', variant[1] + '.png']
          : [...lowerTiers, ...['webp', 'jpg', 'jpeg', 'png'].map(ext => variant[1] + '.' + ext)];
        for (const cand of candidates) {
          object = await env.FUXICUN_BUCKET.get(cand);
          if (object) {
            servedKey = cand; isFallback = true;
            fallbackKind = cand.endsWith('w.webp') ? 'webp' : 'original';
            break;
          }
        }
      }
    }
    if (!object) return new Response('File Not Found', { status: 404 });

    const servedExt = servedKey.split('.').pop().toLowerCase();
    const etag = object.httpEtag || ('"' + (object.etag || servedKey) + '"');
    const headers = new Headers();
    // 变体格式以实际服务文件后缀为准（R2 元数据可能缺失/为 octet-stream）
    headers.set('Content-Type', MIME[servedExt] || object.httpMetadata?.contentType || 'application/octet-stream');
    headers.set('Cache-Control', isFallback ? 'public, max-age=3600' : 'public, max-age=31536000, immutable');
    headers.set('ETag', etag);
    headers.set('Access-Control-Allow-Origin', '*');
    headers.set('Accept-Ranges', 'bytes');
    if (negotiable) headers.set('Vary', 'Accept');
    if (isFallback) headers.set('X-Img-Fallback', fallbackKind || 'original');
    if (variant) headers.set('X-Img-Format', servedExt);

    const inm = request.headers.get('If-None-Match');
    if (!rangeHeader && inm && inm.split(',').map(s => s.trim()).includes(etag)) {
      return new Response(null, { status: 304, headers });
    }
    if (rangeHeader && object.range) {
      const start = object.range.offset, len = object.range.length;
      headers.set('Content-Range', `bytes ${start}-${start + len - 1}/${object.size}`);
      headers.set('Content-Length', String(len));
      return new Response(object.body, { status: 206, headers });
    }
    if (object.size) headers.set('Content-Length', String(object.size));
    headers.set('X-Edge-Cache', 'MISS');
    const response = new Response(object.body, { headers });
    if (cache && request.method === 'GET' && !rangeHeader) {
      try {
        const put = cache.put(cacheKey, response.clone());
        if (context.waitUntil) context.waitUntil(put); else put.catch(() => {});
      } catch (e) { /* 忽略 */ }
    }
    return response;
  } catch (e) {
    console.error('R2 get error:', e);
    return new Response('Internal Server Error', { status: 500 });
  }
}
