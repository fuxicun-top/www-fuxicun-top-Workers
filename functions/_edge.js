// 性能优化共用：边缘缓存 + ETag/304 + 发布后 purge + 图片 srcset 生成
// 免费额度内：只用 Workers Cache API（caches.default），不开通付费图片变换。

export function isLoggedIn(request) {
  if (request.headers.get('Authorization')) return true;
  const cookie = request.headers.get('Cookie') || '';
  return /(?:^|;\s*)(token|auth_token|jwt|session)=[^;]+/.test(cookie);
}

export async function sha256Hex(buf) {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// 给 200 响应加 ETag 并处理 If-None-Match -> 304。body 只读一次后重建。
export async function withEtag(request, response, cacheControl) {
  if (!response || response.status !== 200) return response;
  const buf = await response.clone().arrayBuffer();
  // 弱 ETag：强 ETag 会被 Cloudflare 对 HTML 响应剥掉，浏览器拿不到就发不出 If-None-Match，304 失效（2027-01-02 实测）
  const etag = 'W/"' + (await sha256Hex(buf)).slice(0, 32) + '"';
  const headers = new Headers(response.headers);
  headers.set('ETag', etag);
  if (cacheControl) headers.set('Cache-Control', cacheControl);
  const inm = request.headers.get('If-None-Match');
  if (inm && inm.split(',').map(s => s.trim().replace(/^W\//, '')).includes(etag.replace(/^W\//, ''))) {
    headers.delete('Content-Length');
    headers.delete('Content-Encoding');
    return new Response(null, { status: 304, headers });
  }
  return new Response(buf, { status: 200, headers });
}

export function edgeCache() {
  try { return (typeof caches !== 'undefined' && caches.default) || null; } catch (e) { return null; }
}

// 发布/写入后 purge 公开页与公开接口（当前机房即时生效；其他机房靠 s-maxage 短过期兜底）
const PURGE_PATHS = ['/', '/index.html', '/articles', '/articles.html', '/news', '/news.html',
  '/gallery', '/gallery.html', '/about', '/culture', '/scenery', '/ethnic', '/travel',
  '/stories', '/videos', '/privacy', '/terms', '/search', '/sitemap.xml', '/llms.txt',
  '/api/bootstrap', '/api/config', '/api/nav', '/api/banners', '/api/categories',
  '/api/home-modules', '/api/articles', '/api/articles?page=1&pageSize=9',
  '/api/articles?page=1&pageSize=10', '/api/articles?limit=9&fields=card',
  '/api/articles?page=1&limit=4&fields=card', '/api/media?type=image&page=1&pageSize=12',
  '/api/public/v1/articles', '/api/public/v1/articles?limit=10&fields=card',
  '/api/public/v1/site', '/api/public/v1/categories', '/api/public/v1/sitemap'];
export async function purgePublic(origin, extraPaths) {
  const cache = edgeCache();
  if (!cache) return 0;
  const hosts = [origin, 'https://www.fuxicun.top', 'https://yl.fuxicun.top'];
  let n = 0;
  await Promise.all([...new Set(hosts)].flatMap(h =>
    PURGE_PATHS.concat(extraPaths || []).map(p => cache.delete(new Request(h + p)).then(ok => { if (ok) n++; }).catch(() => {}))));
  return n;
}

// 图片多档 WebP srcset：/cdn/images/x.jpg -> x-{480,640,800,1200}w.webp（640 档补手机高清屏与 800 之间的空档）
// 变体缺失时 /cdn 路由回退原图（200），不会破图；onerror 再兜底原图。
export function imgSrcset(url) {
  const u = String(url || '').trim();
  const m = u.match(/^(https?:\/\/[^/]+)?(\/(?:cdn\/)?images\/.+?)\.(jpe?g|png|webp)(\?.*)?$/i);
  if (!m) return '';
  // 自家域名图片变体统一走本站 /cdn 路由：immutable 长缓存 + AVIF 协商；
  // assets 直达的旧 WebP 变体对象缓存头只有 max-age=1，回访反复下载（2027-01-02 实测）
  const ownHost = !m[1] || /^https?:\/\/(assets\.|www\.|yl\.)?fuxicun\.top$/i.test(m[1]);
  const path = m[2].startsWith('/cdn/') ? m[2] : '/cdn' + m[2];
  const base = ownHost ? path : m[1] + m[2];
  if (/-\d+w$/.test(m[2])) return '';
  return [480, 640, 800, 1200].map(w => base + '-' + w + 'w.webp ' + w + 'w').join(', ');
}
export function imgAttrs(url, sizes, eager) {
  const ss = imgSrcset(url);
  let s = '';
  if (ss) s += ' srcset="' + ss + '" sizes="' + (sizes || '(max-width:480px) calc(100vw - 40px), (max-width:768px) calc(100vw - 88px), 800px') + '"';
  s += eager ? ' loading="eager" fetchpriority="high"' : ' loading="lazy"';
  s += ' decoding="async" onerror="this.onerror=null;this.removeAttribute(\'srcset\');this.src=\'' +
    String(url || '').replace(/'/g, '%27') + '\'"';
  return s;
}
