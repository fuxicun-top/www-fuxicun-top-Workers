// 全站中间件：
// 1) yl 预览 noindex（与正式共用数据，防收录）
// 2) http -> https 301（先在 yl 验证，合并正式后全站生效）
// 3) HSTS 分级（只在 yl 下发，正式站合并时按此路径推进，勿一步到位）：
//    第1级 max-age=86400（1天，观察期，已完成：www/yl/mima/mail/office/kexue 子域 https 全 200）
//    第2级 max-age=604800（7天）; includeSubDomains —— yl 当前所处级别。
//      yl 无子子域，加 includeSubDomains 安全；正式站域名下有 www/yl/mima/mail/office/kexue 等子域，
//      合并正式时先只上 max-age 分级，includeSubDomains 须待确认全部子域无 http-only 服务后再加，
//      否则任一子域若只有 http 会被浏览器强制 https 打不开且 max-age 内无法回退。
//    第3级 max-age=31536000（1年），在 7 天级别观察无异常后再升。
//    preload 不加：提交浏览器预加载列表后几乎不可撤销，本站不做。
// 4) 首屏服务端直出：首页最新6篇+轮播、文章/新闻/画廊列表首屏，JS 不再推倒重渲染
// 5) 公开 HTML 边缘缓存 + ETag/304（登录态绕过，发布后 purge，s-maxage=60 兜底）
// 6) 页面切换优化注入：View Transitions 过渡（不支持的浏览器自动降级无动画）
//    + /js/fx-transitions.js 链接意图预取/点击即时进度条（限量预取公开页，省额度）
import { imgAttrs, isLoggedIn, withEtag, edgeCache } from './_edge.js';
import { GALLERY_EXCLUDE_SQL, parseGalleryPinned } from './api/utils/gallery.js';
import { snapshotGet, snapshotPut } from './api/utils/snapshot.js';

function esc(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function safeCover(url) {
  const v = String(url || '').trim();
  return (/^https?:\/\//i.test(v) || v.startsWith('/')) ? v : '/cdn/images/banners/og-cover.jpg';
}
const CARD_SIZES = '(max-width:360px) calc(100vw - 16px), (max-width:480px) calc((100vw - 32px) / 2), (max-width:768px) calc((100vw - 40px) / 2), (max-width:1200px) calc((100vw - 64px) / 3), 379px';

function articleCard(a, eager) {
  const href = a.slug ? '/articles/' + encodeURIComponent(a.slug)
    : '/article-detail.html?id=' + encodeURIComponent(a.id);
  const title = esc(a.title || ''), cover = safeCover(a.cover_image);
  const date = esc(String(a.published_at || a.created_at || '').slice(0, 10));
  return '<div class="card article-card"><a href="' + href + '" class="card__image-link">' +
    '<img src="' + esc(cover) + '"' + imgAttrs(cover, CARD_SIZES, eager) +
    ' alt="' + title + '" class="card__image" width="800" height="450"></a>' +
    '<div class="card__body">' +
    (a.category_name ? '<span class="card__category">' + esc(a.category_name) + '</span>' : '') +
    '<h3 class="card__title"><a href="' + href + '">' + title + '</a></h3>' +
    '<p class="card__summary">' + esc(String(a.excerpt || a.summary || '').slice(0, 120)) + '</p>' +
    '<div class="card__meta"><span class="card__author">' + esc(a.author_name || '福溪村') + '</span>' +
    '<span class="card__date">' + date + '</span>' +
    '<span class="card__views">' + esc(a.views || 0) + ' 浏览</span></div></div></div>';
}
function latestCard(a) {
  const href = a.slug ? '/articles/' + encodeURIComponent(a.slug)
    : '/article-detail.html?id=' + encodeURIComponent(a.id);
  const title = esc(a.title || ''), cover = safeCover(a.cover_image);
  const author = esc(a.author_name && a.author_name !== '管理员' ? a.author_name : '福溪村');
  const date = esc(String(a.published_at || a.created_at || '').slice(0, 10));
  return '<article class="article-card"><a href="' + href + '">' +
    '<img class="article-card__image" src="' + esc(cover) + '"' + imgAttrs(cover, CARD_SIZES, false) +
    ' alt="' + title + '" width="800" height="450"></a><div class="article-card__body">' +
    '<span class="article-card__category">' + esc(a.category_name || '福溪村') + '</span>' +
    '<h3 class="article-card__title"><a href="' + href + '">' + title + '</a></h3>' +
    '<p class="article-card__excerpt">' + esc(String(a.excerpt || '').slice(0, 120)) + '</p>' +
    '<div class="article-card__meta"><span class="article-card__author">' +
    '<img class="article-card__avatar" src="/images/default/avatar.svg" alt="" width="24" height="24">' +
    '<span>' + author + '</span></span><span>' + date + '</span></div></div></article>';
}


function newsCard(a, eager) {
  const href = a.slug ? '/articles/' + encodeURIComponent(a.slug) : '/article-detail.html?id=' + encodeURIComponent(a.id);
  const title = esc(a.title || ''), cover = safeCover(a.cover_image);
  const date = esc(String(a.published_at || a.created_at || '').slice(0, 10));
  return '<a href="' + href + '" class="news-item"><img src="' + esc(cover) + '"' +
    imgAttrs(cover, CARD_SIZES, eager) + ' alt="' + title + '" class="news-item__image" width="800" height="450">' +
    '<div class="news-item__content">' +
    (a.category_name ? '<span class="news-item__category">' + esc(a.category_name) + '</span>' : '') +
    '<h3 class="news-item__title">' + title + '</h3>' +
    '<p class="news-item__excerpt">' + esc(String(a.excerpt || '').slice(0, 120)) + '</p>' +
    '<div class="news-item__meta"><span>' + esc(a.author_name || '福溪村') + '</span><span>' + date +
    '</span><span>' + esc(a.views || 0) + ' 浏览</span></div></div></a>';
}

const ARTICLE_SQL = "SELECT a.id,a.title,a.slug,a.excerpt,a.cover_image,a.published_at,a.created_at,a.views," +
  "COALESCE(u.display_name,u.username) AS author_name,c.name AS category_name " +
  "FROM articles a LEFT JOIN users u ON a.author_id=u.id LEFT JOIN categories c ON a.category_id=c.id ";

async function ssrHome(context, response) {
  const db = context.env.FUXICUN_DB; if (!db) return response;
  try {
    // 清单8：先读 KV 快照（yl 隔离键），未命中查 D1 后回写快照（TTL 300s，发布时失效）
    let snap = await snapshotGet(context.env, context.request, 'home');
    if (!snap || !Array.isArray(snap.arts)) {
      const [arts, banners] = await db.batch([
        db.prepare(ARTICLE_SQL + "WHERE a.status='published' ORDER BY a.published_at DESC,a.id DESC LIMIT 6"),
        db.prepare("SELECT title,subtitle,image_url,link_url FROM banners WHERE status='active' ORDER BY sort_order LIMIT 5")
      ]);
      snap = { arts: arts.results || [], banners: banners.results || [] };
      snapshotPut(context.env, context.request, 'home', snap, 300, context.waitUntil && context.waitUntil.bind(context));
    }
    let rw = new HTMLRewriter();
    const list = snap.arts || [];
    if (list.length) rw = rw.on('#latest-articles', { element(el) {
      el.setAttribute('data-ssr', '1'); el.setInnerContent(list.map(latestCard).join('\n'), { html: true }); } });
    const bs = snap.banners || [];
    if (bs.length) {
      const slides = '<div class="banner__slides" id="banner-slides">' + bs.map((b, i) => {
        const img = safeCover(b.image_url);
        return '<div class="banner__slide"><img src="' + esc(img) + '"' +
          imgAttrs(img, '100vw', i === 0) + ' alt="' + esc(b.title) + '" width="1600" height="500">' +
          '<div class="banner__overlay"><h2 class="banner__title">' + esc(b.title) + '</h2>' +
          (b.subtitle ? '<p class="banner__subtitle">' + esc(b.subtitle) + '</p>' : '') + '</div></div>';
      }).join('') + '</div>' + (bs.length > 1
        ? '<div class="banner__dots" id="banner-dots">' + bs.map((_, i) =>
            '<div class="banner__dot' + (i === 0 ? ' active' : '') + '" onclick="Banner.goTo(' + i + ')"></div>').join('') + '</div>' +
          '<div class="banner__arrow banner__arrow--prev" onclick="Banner.prev()">&#8249;</div>' +
          '<div class="banner__arrow banner__arrow--next" onclick="Banner.next()">&#8250;</div>' : '');
      rw = rw.on('#banner-container', { element(el) {
        el.setAttribute('data-ssr', '1'); el.setInnerContent(slides, { html: true }); } });
    }
    return rw.transform(response);
  } catch (e) { return response; }
}

async function ssrList(context, response, kind) {
  const db = context.env.FUXICUN_DB; if (!db) return response;
  try {
    if (kind === 'gallery') {
      const gsnap = await snapshotGet(context.env, context.request, 'gallery');
      if (gsnap && Array.isArray(gsnap.items) && gsnap.items.length) {
        const gitems = gsnap.items, gtitles = gsnap.titles || {};
        const gdata = gitems.map(m => ({ url: m.url, title: gtitles[m.id] || '' }));
        const ghtml = gitems.map((m, i) => {
          const name = gtitles[m.id] || '';
          return '<div class="gallery-masonry__item" onclick="GalleryPage.openLightbox(' + i + ')">' +
            '<img src="' + esc(m.url) + '"' + imgAttrs(m.url, '(max-width:480px) calc((100vw - 32px) / 2), (max-width:768px) calc((100vw - 40px) / 2), (max-width:1024px) calc((100vw - 64px) / 3), 284px', i < 2) +
            ' alt="' + esc(name || '福溪村图片') + '" width="800" height="600">' +
            (name ? '<div class="gallery-masonry__overlay"><div class="gallery-masonry__name">' + esc(name) + '</div></div>' : '') + '</div>';
        }).join('') + '<script type="application/json" id="ssr-gallery-data">' +
          JSON.stringify({ list: gdata, total: gsnap.total || gitems.length }).replace(/</g, '\\u003c') + '<\/script>';
        return new HTMLRewriter().on('#gallery-list', { element(el) {
          el.setAttribute('data-ssr', '1'); el.setInnerContent(ghtml, { html: true }); } }).transform(response);
      }
      const cfg = await db.prepare("SELECT value FROM site_config WHERE key='gallery_pinned'").first();
      const pinned = parseGalleryPinned(cfg && cfg.value);
      const order = pinned.length
        ? 'CASE id ' + pinned.map((p, i) => 'WHEN ' + (parseInt(p.id) || 0) + ' THEN ' + i).join(' ') + ' ELSE 9999 END, created_at DESC, id DESC'
        : 'created_at DESC, id DESC';
      const [rows, cnt] = await db.batch([
        db.prepare("SELECT id,url,original_name FROM media WHERE type LIKE 'image%' AND " + GALLERY_EXCLUDE_SQL + " ORDER BY " + order + " LIMIT 12"),
        db.prepare("SELECT COUNT(*) AS n FROM media WHERE type LIKE 'image%' AND " + GALLERY_EXCLUDE_SQL + "")
      ]);
      const items = rows.results || []; if (!items.length) return response;
      const titles = {}; pinned.forEach(p => { titles[p.id] = p.title; });
      snapshotPut(context.env, context.request, 'gallery',
        { items, titles, total: (cnt.results[0] || {}).n || items.length }, 300,
        context.waitUntil && context.waitUntil.bind(context));
      const data = items.map(m => ({ url: m.url, title: titles[m.id] || '' }));
      const html = items.map((m, i) => {
        const name = titles[m.id] || '';
        return '<div class="gallery-masonry__item" onclick="GalleryPage.openLightbox(' + i + ')">' +
          '<img src="' + esc(m.url) + '"' + imgAttrs(m.url, '(max-width:480px) calc((100vw - 32px) / 2), (max-width:768px) calc((100vw - 40px) / 2), (max-width:1024px) calc((100vw - 64px) / 3), 284px', i < 2) +
          ' alt="' + esc(name || '福溪村图片') + '" width="800" height="600">' +
          (name ? '<div class="gallery-masonry__overlay"><div class="gallery-masonry__name">' + esc(name) + '</div></div>' : '') + '</div>';
      }).join('') + '<script type="application/json" id="ssr-gallery-data">' +
        JSON.stringify({ list: data, total: (cnt.results[0] || {}).n || items.length }).replace(/</g, '\\u003c') + '<\/script>';
      return new HTMLRewriter().on('#gallery-list', { element(el) {
        el.setAttribute('data-ssr', '1'); el.setInnerContent(html, { html: true }); } }).transform(response);
    }
    const lsnap = await snapshotGet(context.env, context.request, kind);
    if (lsnap && Array.isArray(lsnap.items) && lsnap.items.length) {
      const lsel = kind === 'news' ? '#news-list' : '#articles-list';
      return new HTMLRewriter().on(lsel, { element(el) {
        el.setAttribute('data-ssr', '1'); el.setAttribute('data-total', String(lsnap.total || lsnap.items.length));
        el.setInnerContent(lsnap.items.map((a, i) => kind === 'news' ? newsCard(a, i === 0) : articleCard(a, i === 0)).join('\n'), { html: true }); } }).transform(response);
    }
    const where = kind === 'news'
      ? "WHERE a.status='published' AND c.slug IN ('announcements','village-news') "
      : "WHERE a.status='published' ";
    const [rows, cnt] = await db.batch([
      db.prepare(ARTICLE_SQL + where + "ORDER BY a.published_at DESC,a.id DESC LIMIT 12"),
      db.prepare("SELECT COUNT(*) AS n FROM articles a LEFT JOIN categories c ON a.category_id=c.id " + where)
    ]);
    const items = rows.results || []; if (!items.length) return response;
    const total = (cnt.results[0] || {}).n || items.length;
    snapshotPut(context.env, context.request, kind, { items, total }, 300,
      context.waitUntil && context.waitUntil.bind(context));
    const sel = kind === 'news' ? '#news-list' : '#articles-list';
    return new HTMLRewriter().on(sel, { element(el) {
      el.setAttribute('data-ssr', '1'); el.setAttribute('data-total', String(total));
      el.setInnerContent(items.map((a, i) => kind === 'news' ? newsCard(a, i === 0) : articleCard(a, i === 0)).join('\n'), { html: true }); } }).transform(response);
  } catch (e) { return response; }
}

const SSR_PAGES = { '/': 'home', '/index.html': 'home', '/articles': 'articles', '/articles.html': 'articles',
  '/news': 'news', '/news.html': 'news', '/gallery': 'gallery', '/gallery.html': 'gallery' };

// 页面切换优化：跨文档 View Transitions（Chrome 等支持时淡入滑动过渡，不支持自动无动画降级）
// + 点击即时进度条样式；预取逻辑在 /js/fx-transitions.js（hover/touchstart/focus 意图预取公开页，限量去重）
const NAV_STYLE = '<style id="fx-nav-style">' +
  '@view-transition{navigation:auto}' +
  '::view-transition-old(root){animation:fx-vt-out .18s ease both}' +
  '::view-transition-new(root){animation:fx-vt-in .22s ease both}' +
  '@keyframes fx-vt-out{to{opacity:0}}' +
  '@keyframes fx-vt-in{from{opacity:0;transform:translateY(6px)}}' +
  '@media (prefers-reduced-motion:reduce){::view-transition-old(root),::view-transition-new(root){animation:none}}' +
  '.fx-nav-progress{position:fixed;top:0;left:0;height:3px;width:0;background:#2d6a4f;z-index:99999;pointer-events:none;opacity:0}' +
  'body.fx-navigating{cursor:progress}' +
  'body.fx-navigating .fx-nav-progress{opacity:1;width:85%;transition:width 8s cubic-bezier(.1,.6,.2,1),opacity .15s ease}' +
  // 清单4：点击即时反馈（按下态）+ 骨架屏同尺寸占位，数据到达不跳版
  'a:active,button:active{opacity:.72}' +
  '.fx-skel{background:linear-gradient(90deg,#eef1ee 25%,#e0e6e0 50%,#eef1ee 75%);background-size:200% 100%;animation:fx-shimmer 1.4s infinite;border-radius:8px}' +
  '@keyframes fx-shimmer{to{background-position:-200% 0}}' +
  '@media (prefers-reduced-motion:reduce){.fx-skel{animation:none}}' +
  '.fx-skel-card{height:280px}' +
  '.fx-skel-search-item{height:112px;margin-bottom:12px}' +
  '.fx-skel-related{height:230px}' +
  '.fx-skel-comment{height:80px;margin-bottom:16px}' +
  // 清单18：SW 新版提示条
  '.fx-sw-update{position:fixed;left:50%;transform:translateX(-50%);bottom:18px;z-index:99998;display:flex;gap:10px;align-items:center;background:#1b4332;color:#fff;padding:10px 14px;border-radius:999px;box-shadow:0 8px 24px rgba(0,0,0,.25);font-size:14px}' +
  '.fx-sw-update__btn{background:#fff;color:#1b4332;border:0;border-radius:999px;padding:6px 14px;font-weight:600;cursor:pointer}' +
  '.fx-sw-update__close{background:transparent;color:#fff;border:0;font-size:18px;cursor:pointer;line-height:1}' +
  '</style>';
const NAV_SCRIPT = '<script src="/js/fx-transitions.js?v=fxnav1" defer></script>' +
  '<script src="/js/fx-perf.js?v=fxperf3" defer></script>';
// 清单13：关键 CSS 小部分内联（首屏骨架/底色/导航高，完整样式仍走哈希 CSS）
// + 内联小脚本同步应用本地缓存主题色，主题大脚本改 defer 也不闪色
// charset 必须在 head 最前（关键 CSS 注入曾把它挤到 1261 字节处，Lighthouse 扣分）
const CRITICAL_HEAD = '<meta charset="UTF-8">' +
  '<link rel="preconnect" href="https://assets.fuxicun.top">' +
  '<link rel="dns-prefetch" href="https://assets.fuxicun.top">' +
  '<style id="fx-critical">' +
  ':root{--color-primary:#2d6a4f;--color-primary-light:#40916c;--color-primary-bg:#f0f7f4;--color-bg-page:#f8f9fa;--color-bg-card:#fff;--header-height:64px}' +
  '@media (max-width:768px){:root{--header-height:56px}}' +
  'html{scrollbar-gutter:stable}body{margin:0;background:var(--color-bg-page);color:#1a1a2e;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}' +
  '.site-header{min-height:var(--header-height);background:var(--color-bg-card)}img{max-width:100%;height:auto}' +
  '.container{max-width:1200px;margin:0 auto;padding:0 16px;box-sizing:border-box}' +
  '</style>' +
  '<script>try{var __fxT=JSON.parse(localStorage.getItem("theme_config")||"null");' +
  'if(__fxT){var __fxR=document.documentElement.style;' +
  '[["theme_primary_color","--color-primary"],["theme_primary_light","--color-primary-light"],' +
  '["theme_primary_bg","--color-primary-bg"],["theme_secondary_color","--color-secondary"]].forEach(function(p){' +
  'var v=__fxT[p[0]];if(/^#[0-9a-fA-F]{3,8}$/.test(v||""))__fxR.setProperty(p[1],v);});}}catch(e){}</script>';
function injectNav(response) {
  return new HTMLRewriter()
    .on('head', { element(el) {
      el.prepend(CRITICAL_HEAD, { html: true });
      el.append(NAV_STYLE, { html: true });
    } })
    // 主题脚本 defer：防闪由上方内联小脚本接管，大脚本不再阻塞首屏解析
    .on('script', { element(el) {
      const src = el.getAttribute('src') || '';
      if (src.includes('fx-theme') && !el.hasAttribute('defer')) el.setAttribute('defer', '');
    } })
    // 原文档自带 charset 与注入的首个 charset 重复，删除原文档的（注入内容不被同一 rewriter 再处理）
    .on('meta[charset]', { element(el) { el.remove(); } })
    .on('body', { element(el) { el.append(NAV_SCRIPT, { html: true }); } })
    .transform(response);
}
const PUBLIC_HTML = new Set([...Object.keys(SSR_PAGES), '/about', '/culture', '/scenery', '/ethnic',
  '/travel', '/stories', '/videos', '/privacy', '/terms', '/search']);
// 文章详情 SSR 页同样走边缘缓存（此前每请求查 D1+R2 读图头，TTFB 实测 240-880ms 波动）
const ARTICLE_DETAIL_RE = /^\/articles\/[^/]+$/;

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const isPreview = url.hostname === 'yl.fuxicun.top';
  // http -> https（CF 后 request.url 协议即客户端协议；本地 dev 不跳）
  if (url.protocol === 'http:' && !/^(localhost|127\.)/.test(url.hostname)) {
    url.protocol = 'https:';
    return Response.redirect(url.toString(), 301);
  }
  if (isPreview && url.pathname === '/robots.txt') {
    return new Response('User-agent: *\nDisallow: /\n', {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow',
        'Strict-Transport-Security': 'max-age=604800; includeSubDomains' } });
  }
  const isArticleDetail = ARTICLE_DETAIL_RE.test(url.pathname);
  const isPublicHtml = context.request.method === 'GET' && (PUBLIC_HTML.has(url.pathname) || isArticleDetail) && !isLoggedIn(context.request);
  // 分级 TTL：文章详情 300s、静态内容页 300s、首页/列表/新闻/画廊/搜索 60s
  const htmlTtl = isArticleDetail ? 300
    : ['/about','/culture','/scenery','/ethnic','/travel','/stories','/videos','/privacy','/terms'].includes(url.pathname) ? 300 : 60;
  const cacheKey = new Request(url.origin + url.pathname, { method: 'GET' });
  const cache = isPublicHtml ? edgeCache() : null;
  if (cache) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const etag = hit.headers.get('ETag');
        const inm = context.request.headers.get('If-None-Match');
        const h = new Headers(hit.headers); h.set('X-Edge-Cache', 'HIT'); h.set('Cache-Control', isArticleDetail ? 'public, max-age=60, s-maxage=300, stale-while-revalidate=600' : 'public, max-age=0, must-revalidate, s-maxage=' + htmlTtl + ', stale-while-revalidate=120');
        if (etag && inm && inm.split(',').map(s => s.trim().replace(/^W\//, '')).includes(etag.replace(/^W\//, ''))) return new Response(null, { status: 304, headers: h });
        return new Response(hit.body, { status: hit.status, headers: h });
      }
    } catch (e) { /* 降级 */ }
  }
  let response = await context.next();
  if (response.status === 404 && context.request.method === 'GET' &&
      !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/cdn/') &&
      !/\.[a-z0-9]{1,8}$/i.test(url.pathname)) {
    try {
      const nf = context.env.ASSETS && await context.env.ASSETS.fetch(new Request(url.origin + '/404.html'));
      if (nf && nf.ok) {
        response = new Response(await nf.text(), { status: 404,
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
    } catch (e) { /* 取不到 404 页时保留原响应 */ }
  }
  const kind = SSR_PAGES[url.pathname];
  const isHtml = (response.headers.get('content-type') || '').includes('text/html');
  if (kind && response.ok && isHtml) {
    response = kind === 'home' ? await ssrHome(context, response) : await ssrList(context, response, kind);
  }
  // 页面切换优化注入（HTML 页；API/CDN 非 HTML 不受影响）。注入在 ETag/边缘缓存之前，缓存副本同样带脚本。
  if (context.request.method === 'GET' && (response.ok || response.status === 404) && isHtml &&
      !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/cdn/')) {
    try { response = injectNav(response); } catch (e) { /* 注入失败不影响页面本身 */ }
  }
  const headers = new Headers(response.headers);
  // 安全头（动态响应）：静态资源由 _headers 下发同款，中间件补齐 SSR/API
  if (!headers.has('X-Content-Type-Options')) headers.set('X-Content-Type-Options', 'nosniff');
  if (!headers.has('Referrer-Policy')) headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (!headers.has('X-Frame-Options')) headers.set('X-Frame-Options', 'SAMEORIGIN');
  if (!headers.has('Permissions-Policy')) headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  // CSP 先 Report-Only 观察（不阻断）：内联脚本/onclick 仍需 unsafe-inline，
  // 观察违规后再逐步收紧转正式；Turnstile/图片外链已放行防误伤。
  if (isHtml && !headers.has('Content-Security-Policy-Report-Only')) {
    headers.set('Content-Security-Policy-Report-Only',
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; " +
      "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; " +
      "font-src 'self' data:; connect-src 'self' https://challenges.cloudflare.com; " +
      "frame-src https://challenges.cloudflare.com; worker-src 'self'; manifest-src 'self'; " +
      "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'");
  }
  if (isPreview) {
    headers.set('X-Robots-Tag', 'noindex, nofollow');
    // HSTS 第2级（分级路径见文件头注释）：7 天 + includeSubDomains（yl 无子子域，安全）
    headers.set('Strict-Transport-Security', 'max-age=604800; includeSubDomains');
  } else if (url.hostname === 'www.fuxicun.top' || url.hostname === 'fuxicun.top') {
    // HSTS 正式分级第1步：1 天观察（不带 includeSubDomains/preload，确认无误后升 7 天→1 年）
    headers.set('Strict-Transport-Security', 'max-age=86400');
  }
  let out = new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  if (isPublicHtml && out.ok) {
    out = await withEtag(context.request, out, isArticleDetail
      ? 'public, max-age=60, s-maxage=300, stale-while-revalidate=600'
      : 'public, max-age=0, must-revalidate, s-maxage=' + htmlTtl + ', stale-while-revalidate=120');
    if (cache && out.status === 200) {
      const h = new Headers(out.headers); h.set('X-Edge-Cache', 'MISS');
      out = new Response(out.body, { status: 200, headers: h });
      try {
        const storeHeaders = new Headers(out.headers);
        storeHeaders.set('Cache-Control', 'public, max-age=' + htmlTtl + ', s-maxage=' + htmlTtl + ', stale-while-revalidate=120');
        const put = cache.put(cacheKey, new Response(out.clone().body, { status: 200, headers: storeHeaders }));
        if (context.waitUntil) context.waitUntil(put); else put.catch(() => {});
      } catch (e) { /* 忽略 */ }
    }
  }
  return out;
}
