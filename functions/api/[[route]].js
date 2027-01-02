// ========================================
// 文件说明：API 主入口（路由分发）
// 文件路径：functions/api/[[route]].js
// 功能：所有 /api/* 请求的统一入口，根据路径分发到对应路由处理器
// 路由结构：
//   /api/auth/*      → 认证（注册/登录/找回密码）
//   /api/user/*      → 用户中心（文章管理/头像上传）
//   /api/install/*   → 安装向导
//   /api/categories  → 分类（公开）
//   /api/banners     → 轮播图（公开）
//   /api/config      → 网站配置（公开）
//   /api/nav         → 导航菜单（公开）
//   /api/media       → 媒体列表（公开）
//   /api/pages/*     → 自定义页面（公开）
//   /api/admin/*     → 后台管理（需认证）
//   /api/articles/*  → 文章（公开+需认证）
//   /api/comments/*  → 评论
//   /api/upload/*    → 文件上传（需认证）
// ========================================

import { handleAuth } from './routes/auth.js';
import { handleInstall } from './routes/install.js';
import { handleAdmin } from './routes/admin.js';
import { handleArticles } from './routes/articles.js';
import { handleComments } from './routes/comments.js';
import { handleUpload } from './routes/upload.js';
import { handlePublic } from './routes/public.js';
import { handleUser } from './routes/user.js';
import { handleV1, handleApiKeys } from './routes/apiv1.js';
import { handlePublicV1 } from './routes/public-v1.js';
import { errorResponse } from './utils/response.js';
import { requireAdmin } from './middleware/auth.js';
import { ADMIN_API_DOCS_HTML } from './routes/admin-api-docs-content.js';
import { migrateDatabase } from './utils/schema.js';
import { isLoggedIn, withEtag, purgePublic } from '../_edge.js';
import { snapshotInvalidate } from './utils/snapshot.js';

/**
 * API 请求处理入口
 * 所有 /api/* 请求经 Cloudflare Pages Functions 路由到此处
 * @param {Object} context - Pages Functions 上下文
 * @param {Request} context.request - 请求对象
 * @param {Object} context.env - 环境变量（含 D1/KV/R2 绑定）
 */
export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  // 提取 /api 后的路径，如 /api/auth/login → /auth/login
  const path = url.pathname.replace('/api', '');
  const method = request.method;

  // 处理 CORS 预检请求（同源部署不需要，但保留以防调试）
  if (method === 'OPTIONS' && !path.startsWith('/public/v1')) {
    return new Response(null, { status: 204 });
  }

  // 公开 GET 真缓存边缘（清单5/6/17）：分级 TTL 60-300s + ETag/304，命中不查 D1；
  // 带登录头/Cookie 一律绕过防串数据；写后 purge（finishWrite）。
  const isPublicGet = method === 'GET' && !isLoggedIn(request) && (
    ['/categories', '/banners', '/config', '/nav', '/media', '/home-modules', '/page-articles', '/page-sections', '/bootstrap'].includes(path) ||
    path.startsWith('/pages/') || path.startsWith('/public/v1/') ||
    path === '/articles' || /^\/articles\/[^/]+$/.test(path) ||
    // 评论列表不进边缘缓存：发表后须立即可见（曾 s-maxage=60+SWR 导致评论成功列表仍空、刷新仍空）
    /^\/articles\/\d+\/comment-policy$/.test(path)
  );
  // 慢变配置类 300s；文章/媒体/评论/搜索 60s 短 TTL（搜索结果边缘缓存，清单17）
  const LONG_TTL = ['/categories', '/banners', '/config', '/nav', '/home-modules', '/bootstrap', '/page-sections'];
  const isLongTtl = LONG_TTL.includes(path) || path.startsWith('/pages/') ||
    /^\/public\/v1\/(site|categories|openapi\.json|sitemap|llms\.txt)$/.test(path) ||
    /\/comment-policy$/.test(path);
  const CACHE_CC = isLongTtl
    ? 'public, max-age=60, s-maxage=300, stale-while-revalidate=600'
    : 'public, max-age=30, s-maxage=60, stale-while-revalidate=120';
  // 缓存键归一化：参数排序 + 去跟踪参数 + 搜索词去首尾空格，提高命中率防碎片
  const cacheKeyRequest = (() => {
    const u = new URL(request.url);
    const entries = [...u.searchParams.entries()]
      .filter(([k]) => !/^(utm_|fbclid$|gclid$|spm$|from$)/.test(k))
      .map(([k, v]) => [k, (k === 'q' || k === 'keyword') ? v.trim() : v])
      .sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    u.search = '';
    entries.forEach(([k, v]) => u.searchParams.append(k, v));
    return new Request(u.toString(), { method: 'GET' });
  })();
  let edgeCache = null;
  if (isPublicGet && typeof caches !== 'undefined' && caches.default) {
    try {
      edgeCache = caches.default;
      const hit = await edgeCache.match(cacheKeyRequest);
      if (hit) {
        const etag = hit.headers.get('ETag');
        const inm = request.headers.get('If-None-Match');
        const h = new Headers(hit.headers); h.set('X-Edge-Cache', 'HIT');
        if (etag && inm && inm.split(',').map(x => x.trim().replace(/^W\//, '')).includes(etag.replace(/^W\//, ''))) {
          h.delete('Content-Length'); h.delete('Content-Encoding');
          return new Response(null, { status: 304, headers: h });
        }
        return new Response(hit.body, { status: hit.status, headers: h });
      }
    } catch (e) { edgeCache = null; }
  }
  const finish = async (response) => {
    if (!response || response.status !== 200 || !isPublicGet) return response;
    const out = await withEtag(request, response, CACHE_CC);
    if (out.status === 304) return out;
    const h = new Headers(out.headers); h.set('X-Edge-Cache', 'MISS');
    const finalRes = new Response(out.body, { status: 200, headers: h });
    if (edgeCache) {
      try {
        const put = edgeCache.put(cacheKeyRequest, finalRes.clone());
        if (context.waitUntil) context.waitUntil(put); else put.catch(() => {});
      } catch (e) { /* 缓存失败不影响响应 */ }
    }
    return finalRes;
  };
  // 写操作成功后 purge 公开缓存 + 失效 KV 快照（发布/改配置/导航/轮播/媒体/分类后立即可见）
  // 浏览量 beacon / 点赞 / 评论是高频小写，不 purge 全站（评论靠 60s TTL + KV 评论缓存失效）
  const isHighFreqWrite = path === '/articles/beacon' || /\/like$/.test(path) ||
    /^\/articles\/\d+\/comments$/.test(path) || path.startsWith('/auth');
  // 文章写操作 purge 详情页：写前查旧 slug（改名/删除后查不到），写后从响应取新 slug
  let preSlug = null;
  const articleWriteMatch = method !== 'GET' && path.match(/^\/(?:admin\/|user\/|v1\/)?articles\/([^/]+)(?:\/(?:publish|unpublish|status))?$/);
  if (articleWriteMatch && env.FUXICUN_DB && !isHighFreqWrite) {
    try {
      const key = decodeURIComponent(articleWriteMatch[1]);
      const row = /^\d+$/.test(key)
        ? await env.FUXICUN_DB.prepare('SELECT slug FROM articles WHERE id = ?').bind(parseInt(key)).first()
        : await env.FUXICUN_DB.prepare('SELECT slug FROM articles WHERE slug = ?').bind(key).first();
      if (row && row.slug) preSlug = row.slug;
    } catch (e) { /* 查不到不阻塞写操作，靠 TTL 兜底 */ }
  }
  const finishWrite = async (response) => {
    if (response && response.status >= 200 && response.status < 300 && method !== 'GET' && !isHighFreqWrite) {
      const slugs = new Set();
      if (preSlug) slugs.add(preSlug);
      try {
        const data = await response.clone().json();
        const d = data && data.data;
        if (d && d.slug) slugs.add(d.slug);
        if (d && d.article && d.article.slug) slugs.add(d.article.slug);
      } catch (e) { /* 非 JSON 响应跳过 */ }
      const extra = [...slugs].filter(Boolean).map(slug => '/articles/' + encodeURIComponent(slug));
      const purge = Promise.all([
        purgePublic(url.origin, extra).catch(() => {}),
        snapshotInvalidate(env).catch(() => {})
      ]);
      if (context.waitUntil) context.waitUntil(purge); else await purge;
    }
    return response;
  };

  try {
    // 数据库增量迁移（版本门：已迁移则跳过，见 schema.js）
    if (env.FUXICUN_DB) {
      await migrateDatabase(env.FUXICUN_DB, env);
    }

    // 公开只读 API（无需密钥，任意智能体可调用；只返回已发布公开内容）
    if (path.startsWith('/public/v1')) {
      return finish(await handlePublicV1(request, env, path, method));
    }

    // 全栈 API v1（每用户 API Key 鉴权，不走 Turnstile）
    if (path.startsWith('/v1')) {
      return method === 'GET' ? await handleV1(request, env, path, method) : finishWrite(await handleV1(request, env, path, method));
    }

    // 管理员 API 文档正文（仅管理员 JWT，未登录/非管理员拦截）
    if (path === '/admin/api-docs' && method === 'GET') {
      const auth = await requireAdmin(request, env);
      if (auth.error) return auth.error;
      return new Response(ADMIN_API_DOCS_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    }

    // API Key 管理（个人中心 / 管理员后台；JWT 或 Key+登录密码）
    if (path.startsWith('/user/api-keys') || path.startsWith('/admin/api-keys')) {
      return await handleApiKeys(request, env, path, method);
    }

    // 认证相关路由（注册/登录/找回密码/个人信息）
    if (path.startsWith('/auth')) {
      return finishWrite(await handleAuth(request, env, path, method));
    }

    // 用户中心路由（我的文章/发布/头像/密码）
    if (path.startsWith('/user')) {
      return finishWrite(await handleUser(request, env, path, method));
    }

    // 安装向导路由（初始化数据库/创建管理员）
    if (path.startsWith('/install')) {
      return await handleInstall(request, env, path, method);
    }

    // 公开接口（无需认证）：分类、轮播图、网站配置、导航菜单、首页模块、自定义页面
    if (['/categories', '/banners', '/config', '/nav', '/media', '/home-modules', '/page-articles', '/page-sections', '/bootstrap'].includes(path) || path.startsWith('/pages/')) {
      return finish(await handlePublic(request, env, path, method, context.waitUntil && context.waitUntil.bind(context)));
    }

    // 后台管理路由（需认证，权限按路径区分）
    if (path.startsWith('/admin')) {
      return finishWrite(await handleAdmin(request, env, path, method));
    }

    // 文章评论路由（/articles/:id/comments）
    if (path.match(/^\/articles\/\d+\/comments/)) {
      return method === 'GET' ? finish(await handleComments(request, env, path, method))
        : finishWrite(await handleComments(request, env, path, method));
    }

    // 文章路由（列表/详情/创建/更新/删除/点赞）
    if (path.startsWith('/articles')) {
      return method === 'GET' ? finish(await handleArticles(request, env, path, method)) : finishWrite(await handleArticles(request, env, path, method));
    }

    // 评论路由（独立删除接口）
    if (path.startsWith('/comments')) {
      return finishWrite(await handleComments(request, env, path, method));
    }

    // 文件上传路由（图片/视频）
    if (path.startsWith('/upload')) {
      return finishWrite(await handleUpload(request, env, path, method));
    }

    // 未匹配任何路由
    return errorResponse('接口不存在', 404);
  } catch (e) {
    console.error('API 服务器错误:', e);
    return errorResponse('服务器内部错误', 500);
  }
}
