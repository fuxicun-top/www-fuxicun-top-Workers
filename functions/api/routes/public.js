// ========================================
// 文件说明：公开数据路由（无需认证）
// 文件路径：functions/api/routes/public.js
// ========================================

import { successResponse, errorResponse } from '../utils/response.js';
import { dbQuery, dbQueryFirst } from '../utils/db.js';
import { sanitizeHtml } from '../utils/helpers.js';
import { isCacheEnabled, withCacheHeader } from '../utils/cache.js';
import { GALLERY_EXCLUDE_SQL, parseGalleryPinned, cleanGalleryTitle } from '../utils/gallery.js';
import { snapshotGet, snapshotPut } from '../utils/snapshot.js';
import { parseLimit } from '../utils/fields.js';

// yl预览公告隔离：yl域名用yl专属公告键覆盖（含链接），其他域名删除内部键防外露/防同步正式
function overlayYlAnnouncement(request, config) {
  if (new URL(request.url).hostname === 'yl.fuxicun.top') {
    ['enabled','text','link'].forEach(function(k){
      if (config['announcement_yl_'+k] !== undefined) config['announcement_'+k] = config['announcement_yl_'+k];
    });
  }
  delete config.announcement_yl_enabled; delete config.announcement_yl_text; delete config.announcement_yl_link;
  if (new URL(request.url).hostname === 'yl.fuxicun.top' && config.api_docs_overrides_yl !== undefined) config.api_docs_overrides = config.api_docs_overrides_yl;
  delete config.api_docs_overrides_yl;
  return config;
}

// 公开配置白名单：bootstrap/config 只下发前台真正消费的键。
// home_featured/home_news 是内部槽位配置、api_docs_admin_* 与 overrides.admin
// 只允许管理员经 /api/admin/config 读取，绝不进公开接口（含旧 KV/快照缓存）。
const BOOTSTRAP_CONFIG_KEYS = ['site_name','site_description','site_keywords','contact_email','contact_phone','contact_address','icp_number','copyright_text','theme_primary_color','theme_primary_light','theme_primary_bg','theme_secondary_color','theme_memorial_dates','theme_memorial_mode','theme_memorial_banner_enabled','site_title','site_subtitle','logo_text','home_hero_title','home_hero_subtitle','home_intro','announcement_enabled','announcement_text','announcement_link','search_hot_words','footer_links','footer_community_links'];
const PUBLIC_CONFIG_KEYS = BOOTSTRAP_CONFIG_KEYS.concat(['privacy_content','terms_content','api_docs_public_intro','api_docs_public_quickstart','api_docs_user_intro','api_docs_user_quickstart','api_docs_overrides']);
function filterPublicConfig(config, keys) {
  const out = {};
  if (!config || typeof config !== 'object') return out;
  keys.forEach(function (k) { if (config[k] !== undefined) out[k] = config[k]; });
  if (out.api_docs_overrides !== undefined) {
    try {
      const all = JSON.parse(out.api_docs_overrides || '{}');
      const clean = {};
      ['public','user'].forEach(function (suite) {
        if (all && all[suite] && typeof all[suite] === 'object' && !Array.isArray(all[suite])) clean[suite] = all[suite];
      });
      out.api_docs_overrides = JSON.stringify(clean);
    } catch (e) { out.api_docs_overrides = '{}'; }
  }
  return out;
}

export async function handlePublic(request, env, path, method, waitUntil) {
  if (method !== 'GET') {
    return errorResponse('方法不允许', 405);
  }

  if (path === '/bootstrap') {
    return await getBootstrap(request, env, waitUntil);
  }

  if (path === '/categories') {
    return await getCategories(request, env);
  }

  if (path === '/banners') {
    return await getBanners(request, env);
  }

  if (path === '/config') {
    return await getPublicConfig(request, env);
  }

  if (path === '/nav') {
    return await getNavItems(request, env);
  }

  if (path === '/home-modules') {
    return await getHomeModules(request, env);
  }

  if (path === '/page-articles') {
    return await getPageArticles(request, env);
  }

  if (path === '/page-sections') {
    return await getPageSections(request, env);
  }

  // 自定义页面：/pages/:slug
  const pageMatch = path.match(/^\/pages\/([^\/]+)$/);
  if (pageMatch && method === 'GET') {
    return await getPageBySlug(request, env, pageMatch[1]);
  }

  // 公开媒体列表：/media
  if (path === '/media' && method === 'GET') {
    return await getPublicMedia(request, env);
  }

  return errorResponse('接口不存在', 404);
}


// 首页/全站首屏合并接口（瘦身版）：只带首屏必需配置，隐私/协议/API文档大字段不进 bootstrap
// （文档/协议页单独取 /api/config），配置+导航+轮播+首页模块一次返回，D1 batch 一次往返，
// 替代前端分别请求 /config /nav /banners /home-modules（且 /config 原被请求3次）
async function getBootstrap(request, env, waitUntil) {
  // 清单6/8：bootstrap 快照进 KV（yl 隔离键 yl:snapshot:bootstrap，TTL 120s，写后失效），
  // 边缘 ETag/300s 之外再挡一层 D1；快照异常回退直查。
  const snap = await snapshotGet(env, request, 'bootstrap');
  if (snap && snap.config) return successResponse(Object.assign({}, snap, { config: filterPublicConfig(overlayYlAnnouncement(request, Object.assign({}, snap.config)), BOOTSTRAP_CONFIG_KEYS) }));
  const db = env.FUXICUN_DB;
  const stmts = [
    db.prepare("SELECT key, value FROM site_config WHERE key IN ('site_name', 'site_description', 'site_keywords', 'contact_email', 'contact_phone', 'contact_address', 'icp_number', 'copyright_text', 'theme_primary_color', 'theme_primary_light', 'theme_primary_bg', 'theme_secondary_color', 'theme_memorial_dates', 'theme_memorial_mode', 'theme_memorial_banner_enabled', 'site_title','site_subtitle','logo_text','home_hero_title','home_hero_subtitle','home_intro','announcement_enabled','announcement_text','announcement_link','announcement_yl_enabled','announcement_yl_text','announcement_yl_link','search_hot_words','footer_links','footer_community_links')"),
    db.prepare("SELECT id, name, url, is_external FROM nav_items WHERE status = 'active' ORDER BY sort_order"),
    db.prepare("SELECT id, title, subtitle, image_url, link_url FROM banners WHERE status = 'active' ORDER BY sort_order"),
    db.prepare("SELECT id, type, title, subtitle, sort_order, config FROM home_modules WHERE status = 'active' ORDER BY sort_order")
  ];
  let results;
  if (typeof db.batch === 'function') {
    results = await db.batch(stmts);
  } else {
    results = await Promise.all(stmts.map(s => s.all()));
  }
  const config = {};
  (results[0].results || []).forEach(c => { config[c.key] = c.value; });
  const publicConfig = filterPublicConfig(overlayYlAnnouncement(request, config), BOOTSTRAP_CONFIG_KEYS);
  const modules = (results[3].results || []).map(m => {
    if (m.config) { try { m.config = JSON.parse(m.config); } catch (e) { m.config = {}; } }
    else m.config = {};
    return m;
  });
  const data = {
    config: publicConfig,
    nav: results[1].results || [],
    banners: results[2].results || [],
    homeModules: modules
  };
  snapshotPut(env, request, 'bootstrap', data, 120, waitUntil);
  return successResponse(data);
}

async function getCategories(request, env) {
  const cacheEnabled = await isCacheEnabled(env, request);
  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      const cached = await env.FUXICUN_KV.get('cache:categories', 'json');
      if (cached) return withCacheHeader(successResponse(cached), 'HIT');
    } catch (e) { /* 降级到数据库 */ }
  }

  const categories = await dbQuery(
    env.FUXICUN_DB,
    'SELECT id, name, slug, description FROM categories ORDER BY sort_order'
  );
  const list = categories.results || [];

  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.put('cache:categories', JSON.stringify(list), { expirationTtl: 3600 });
    } catch (e) { /* 忽略缓存写入失败 */ }
  }

  return withCacheHeader(successResponse(list), cacheEnabled ? 'MISS' : 'BYPASS');
}

async function getBanners(request, env) {
  const cacheEnabled = await isCacheEnabled(env, request);
  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      const cached = await env.FUXICUN_KV.get('cache:banners', 'json');
      if (cached) return withCacheHeader(successResponse(cached), 'HIT');
    } catch (e) { /* 降级到数据库 */ }
  }

  const banners = await dbQuery(
    env.FUXICUN_DB,
    "SELECT id, title, subtitle, image_url, link_url FROM banners WHERE status = 'active' ORDER BY sort_order"
  );
  const list = banners.results || [];

  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.put('cache:banners', JSON.stringify(list), { expirationTtl: 3600 });
    } catch (e) { /* 忽略缓存写入失败 */ }
  }

  return withCacheHeader(successResponse(list), cacheEnabled ? 'MISS' : 'BYPASS');
}

async function getPublicConfig(request, env) {
  // 尝试从 KV 缓存读取
  const cacheEnabled = await isCacheEnabled(env, request);
  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      const cached = await env.FUXICUN_KV.get('cache:config:' + new URL(request.url).hostname, 'json');
      if (cached) return withCacheHeader(successResponse(filterPublicConfig(overlayYlAnnouncement(request, Object.assign({}, cached)), PUBLIC_CONFIG_KEYS)), 'HIT');
    } catch (e) { /* 降级到数据库 */ }
  }

  const configs = await dbQuery(
    env.FUXICUN_DB,
    "SELECT key, value FROM site_config WHERE key IN ('site_name', 'site_description', 'site_keywords', 'contact_email', 'contact_phone', 'contact_address', 'icp_number', 'copyright_text', 'theme_primary_color', 'theme_primary_light', 'theme_primary_bg', 'theme_secondary_color', 'theme_memorial_dates', 'theme_memorial_mode', 'theme_memorial_banner_enabled', 'site_title','site_subtitle','logo_text','home_hero_title','home_hero_subtitle','home_intro','announcement_enabled','announcement_text','announcement_link','announcement_yl_enabled','announcement_yl_text','announcement_yl_link','search_hot_words','footer_links','footer_community_links','privacy_content','terms_content','api_docs_public_intro','api_docs_public_quickstart','api_docs_user_intro','api_docs_user_quickstart','api_docs_overrides','api_docs_overrides_yl')"
  );
  const result = {};
  (configs.results || []).forEach(function(c) {
    result[c.key] = c.value;
  });
  const publicResult = filterPublicConfig(overlayYlAnnouncement(request, result), PUBLIC_CONFIG_KEYS);

  // 写入 KV 缓存（10分钟，只写过滤后的公开白名单）
  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.put('cache:config:' + new URL(request.url).hostname, JSON.stringify(publicResult), { expirationTtl: 3600 });
    } catch (e) { /* 忽略缓存写入失败 */ }
  }

  return withCacheHeader(successResponse(publicResult), cacheEnabled ? 'MISS' : 'BYPASS');
}

// 获取导航菜单（公开，带 KV 缓存）
async function getNavItems(request, env) {
  // 尝试从 KV 缓存读取
  const cacheEnabled = await isCacheEnabled(env, request);
  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      const cached = await env.FUXICUN_KV.get('cache:nav', 'json');
      if (cached) return withCacheHeader(successResponse(cached), 'HIT');
    } catch (e) { /* 降级到数据库 */ }
  }

  const items = await dbQuery(
    env.FUXICUN_DB,
    "SELECT id, name, url, is_external FROM nav_items WHERE status = 'active' ORDER BY sort_order"
  );
  const list = items.results || [];

  // 写入 KV 缓存（10分钟）
  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.put('cache:nav', JSON.stringify(list), { expirationTtl: 3600 });
    } catch (e) { /* 忽略缓存写入失败 */ }
  }

  return withCacheHeader(successResponse(list), cacheEnabled ? 'MISS' : 'BYPASS');
}

// 通过 slug 获取自定义页面（公开，带 KV 缓存）
async function getPageBySlug(request, env, slug) {
  // 尝试从 KV 缓存读取
  const cacheKey = 'cache:page:' + slug;
  const cacheEnabled = await isCacheEnabled(env, request);
  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      const cached = await env.FUXICUN_KV.get(cacheKey, 'json');
      if (cached) return withCacheHeader(successResponse(cached), 'HIT');
    } catch (e) { /* 降级到数据库 */ }
  }

  const page = await dbQueryFirst(
    env.FUXICUN_DB,
    "SELECT id, title, slug, content, cover_image, created_at, updated_at FROM pages WHERE slug = ? AND status = 'published'",
    [slug]
  );

  if (!page) {
    return errorResponse('页面不存在', 404);
  }

  // 对页面内容做 XSS 防护清理
  page.content = sanitizeHtml(page.content);

  // 写入 KV 缓存（10分钟）
  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.put(cacheKey, JSON.stringify(page), { expirationTtl: 3600 });
    } catch (e) { /* 忽略缓存写入失败 */ }
  }

  return withCacheHeader(successResponse(page), cacheEnabled ? 'MISS' : 'BYPASS');
}

// 公开媒体列表（画廊：管理员固定图按设置顺序排前面，其余图片按时间排后面；
// 头像/logo 类媒体排除；分页返回。视频保持原逻辑）
async function getPublicMedia(request, env) {
  const url = new URL(request.url);
  const page = Math.max(1, parseInt(url.searchParams.get('page')) || 1);
  const pageSize = parseLimit(url, 8, 50); // limit 与 pageSize 等价
  const type = url.searchParams.get('type') || 'image';
  const offset = (page - 1) * pageSize;
  const isImage = type.indexOf('image') === 0;

  const cacheKey = 'cache:media:v2:' + type + ':' + page + ':' + pageSize;
  const cacheEnabled = await isCacheEnabled(env, request);
  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      const cached = await env.FUXICUN_KV.get(cacheKey, 'json');
      if (cached) return withCacheHeader(successResponse(cached), 'HIT');
    } catch (e) { /* 降级到数据库 */ }
  }

  let pinned = [];
  let where = 'type LIKE ?';
  let orderBy = 'created_at DESC, id DESC';
  if (isImage) {
    const cfg = await dbQueryFirst(env.FUXICUN_DB,
      "SELECT value FROM site_config WHERE key = 'gallery_pinned'");
    pinned = parseGalleryPinned(cfg && cfg.value);
    where += ' AND ' + GALLERY_EXCLUDE_SQL;
    if (pinned.length > 0) {
      const cases = pinned.map(function(p, i) { return 'WHEN ' + p.id + ' THEN ' + i; }).join(' ');
      orderBy = 'CASE id ' + cases + ' ELSE 9999 END, created_at DESC, id DESC';
    }
  }

  const [countResult, result] = await Promise.all([
    dbQueryFirst(env.FUXICUN_DB, 'SELECT COUNT(*) as count FROM media WHERE ' + where, [type + '%']),
    dbQuery(env.FUXICUN_DB,
      'SELECT id, filename, original_name, url, type, created_at FROM media WHERE ' + where +
      ' ORDER BY ' + orderBy + ' LIMIT ? OFFSET ?',
      [type + '%', pageSize, offset])
  ]);

  const pinnedTitle = {};
  pinned.forEach(function(p) { pinnedTitle[p.id] = p.title; });
  const list = (result.results || []).map(function(m) {
    const isPinned = Object.prototype.hasOwnProperty.call(pinnedTitle, m.id);
    return Object.assign({}, m, {
      pinned: isPinned,
      title: isPinned && pinnedTitle[m.id] ? pinnedTitle[m.id] : cleanGalleryTitle(m.original_name)
    });
  });

  const data = {
    list: list,
    total: countResult?.count || 0,
    page: page,
    pageSize: pageSize
  };

  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.put(cacheKey, JSON.stringify(data), { expirationTtl: 1800 });
    } catch (e) { /* 忽略缓存写入失败 */ }
  }

  return withCacheHeader(successResponse(data), cacheEnabled ? 'MISS' : 'BYPASS');
}

// 首页模块列表（公开，仅返回 active 模块）
async function getHomeModules(request, env) {
  // 尝试从 KV 缓存读取
  const cacheKey = 'cache:home-modules';
  const cacheEnabled = await isCacheEnabled(env, request);
  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      const cached = await env.FUXICUN_KV.get(cacheKey, 'json');
      if (cached) return withCacheHeader(successResponse(cached), 'HIT');
    } catch (e) { /* 降级到数据库 */ }
  }

  const modules = await dbQuery(
    env.FUXICUN_DB,
    "SELECT id, type, title, subtitle, sort_order, config FROM home_modules WHERE status = 'active' ORDER BY sort_order"
  );

  const list = (modules.results || []).map(function(m) {
    // 解析 config JSON
    if (m.config) {
      try { m.config = JSON.parse(m.config); } catch (e) { m.config = {}; }
    } else {
      m.config = {};
    }
    return m;
  });

  // 写入 KV 缓存（5分钟）
  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.put(cacheKey, JSON.stringify(list), { expirationTtl: 1800 });
    } catch (e) { /* 忽略缓存写入失败 */ }
  }

  return withCacheHeader(successResponse(list), cacheEnabled ? 'MISS' : 'BYPASS');
}

// 获取内容页面相关文章（公开，带 KV 缓存）
async function getPageArticles(request, env) {
  const url = new URL(request.url);
  const slug = url.searchParams.get('slug') || '';

  if (!slug) {
    return errorResponse('缺少页面标识');
  }

  const paLimit0 = parseLimit(url, 3, 20);
  const cacheKey = 'cache:page-articles:v2:' + slug + ':' + paLimit0;
  const cacheEnabled = await isCacheEnabled(env, request);
  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      const cached = await env.FUXICUN_KV.get(cacheKey, 'json');
      if (cached) return withCacheHeader(successResponse(cached), 'HIT');
    } catch (e) { /* 降级到数据库 */ }
  }

  // 页面与分类的对应关系
  const pageCategoryMap = {
    'about': 'village-news',
    'culture': 'lixue-culture',
    'scenery': 'architecture',
    'ethnic': 'folk-custom',
    'travel': 'travel-guide'
  };

  const categorySlug = pageCategoryMap[slug];
  if (!categorySlug) {
    return errorResponse('无效的页面标识');
  }

  // 获取该页面所有槽位
  const slots = await dbQuery(
    env.FUXICUN_DB,
    "SELECT id, article_id, mode FROM page_articles WHERE page_slug = ? ORDER BY sort_order",
    [slug]
  );

  const slotList = slots.results || [];
  const articles = [];

  for (const slot of slotList) {
    if (slot.mode === 'manual' && slot.article_id) {
      // 手动模式：获取指定文章
      const article = await dbQueryFirst(
        env.FUXICUN_DB,
        `SELECT a.id, a.title, a.slug, a.excerpt, a.cover_image, a.published_at,
                COALESCE(u.display_name, u.username) as author_name
         FROM articles a LEFT JOIN users u ON a.author_id = u.id
         WHERE a.id = ? AND a.status = 'published'`,
        [slot.article_id]
      );
      if (article) articles.push(article);
    } else if (slot.mode === 'latest' || slot.mode === 'likes' || slot.mode === 'views') {
      // 自动模式：按分类获取一篇未使用的文章
      const sortField = slot.mode === 'likes' ? 'a.likes DESC' : slot.mode === 'views' ? 'a.views DESC' : 'a.published_at DESC';
      const usedIds = articles.map(a => a.id);
      const excludeClause = usedIds.length > 0 ? 'AND a.id NOT IN (' + usedIds.join(',') + ')' : '';
      const article = await dbQueryFirst(
        env.FUXICUN_DB,
        `SELECT a.id, a.title, a.slug, a.excerpt, a.cover_image, a.published_at,
                COALESCE(u.display_name, u.username) as author_name
         FROM articles a
         LEFT JOIN users u ON a.author_id = u.id
         LEFT JOIN categories c ON a.category_id = c.id
         WHERE a.status = 'published' AND c.slug = ? ${excludeClause}
         ORDER BY ${sortField} LIMIT 1`,
        [categorySlug]
      );
      if (article) articles.push(article);
    }
  }

  // 未配置条目（或配置不足 3 条）时，按页面对应分类的最新已发布文章自动补齐到 3 条，
  // 避免内容页面底部相关文章为空；管理员在后台添加条目后优先显示配置的条目。
  if (articles.length < 3) {
    const usedIds = articles.map(a => a.id);
    const excludeClause = usedIds.length > 0 ? 'AND a.id NOT IN (' + usedIds.join(',') + ')' : '';
    const fill = await dbQuery(
      env.FUXICUN_DB,
      `SELECT a.id, a.title, a.slug, a.excerpt, a.cover_image, a.published_at,
              COALESCE(u.display_name, u.username) as author_name
       FROM articles a
       LEFT JOIN users u ON a.author_id = u.id
       LEFT JOIN categories c ON a.category_id = c.id
       WHERE a.status = 'published' AND c.slug = ? ${excludeClause}
       ORDER BY a.published_at DESC LIMIT ?`,
      [categorySlug, 3 - articles.length]
    );
    (fill.results || []).forEach(a => articles.push({ ...a, auto_filled: true }));
  }

  const data = { articles: articles.slice(0, paLimit0) };

  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.put(cacheKey, JSON.stringify(data), { expirationTtl: 1800 });
    } catch (e) { /* 忽略 */ }
  }

  return withCacheHeader(successResponse(data), cacheEnabled ? 'MISS' : 'BYPASS');
}

// 获取页面板块内容（公开，带 KV 缓存）
async function getPageSections(request, env) {
  const url = new URL(request.url);
  const slug = url.searchParams.get('slug') || '';

  if (!slug) return errorResponse('缺少页面标识');

  const cacheKey = 'cache:page-sections:' + slug;
  const cacheEnabled = await isCacheEnabled(env, request);
  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      const cached = await env.FUXICUN_KV.get(cacheKey, 'json');
      if (cached) return withCacheHeader(successResponse(cached), 'HIT');
    } catch (e) { /* 降级到数据库 */ }
  }

  const sections = await dbQuery(
    env.FUXICUN_DB,
    "SELECT section_key, title, content, sort_order FROM page_sections WHERE page_slug = ? ORDER BY sort_order",
    [slug]
  );

  const result = sections.results || [];

  if (cacheEnabled && env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.put(cacheKey, JSON.stringify(result), { expirationTtl: 3600 });
    } catch (e) { /* 忽略 */ }
  }

  return withCacheHeader(successResponse(result), cacheEnabled ? 'MISS' : 'BYPASS');
}
