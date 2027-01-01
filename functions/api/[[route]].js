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

  // 公开 GET 接口边缘缓存（60秒）：命中直接返回，不查数据库。
  // 后台/用户/认证接口不缓存；带登录头不缓存。数据变更最多延迟60秒可见。
  const isPublicGet = method === 'GET' && !request.headers.get('Authorization') && (
    ['/categories', '/banners', '/config', '/nav', '/media', '/home-modules', '/page-articles', '/page-sections', '/bootstrap'].includes(path) ||
    path.startsWith('/pages/') ||
    path === '/articles' || /^\/articles\/\d+$/.test(path)
  );
  let edgeCache = null;
  if (isPublicGet && typeof caches !== 'undefined' && caches.default) {
    try {
      edgeCache = caches.default;
      const hit = await edgeCache.match(request);
      if (hit) {
        const h = new Headers(hit.headers);
        h.set('X-Edge-Cache', 'HIT');
        return new Response(hit.body, { status: hit.status, headers: h });
      }
    } catch (e) { edgeCache = null; }
  }
  const finish = (response) => {
    if (!edgeCache || !response || response.status !== 200) return response;
    const h = new Headers(response.headers);
    h.set('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=120');
    h.set('X-Edge-Cache', 'MISS');
    const out = new Response(response.body, { status: response.status, headers: h });
    try {
      const put = edgeCache.put(request, out.clone());
      if (context.waitUntil) context.waitUntil(put); else put.catch(() => {});
    } catch (e) { /* 缓存失败不影响响应 */ }
    return out;
  };

  try {
    // 数据库增量迁移（版本门：已迁移则跳过，见 schema.js）
    if (env.FUXICUN_DB) {
      await migrateDatabase(env.FUXICUN_DB, env);
    }

    // 公开只读 API（无需密钥，任意智能体可调用；只返回已发布公开内容）
    if (path.startsWith('/public/v1')) {
      return await handlePublicV1(request, env, path, method);
    }

    // 全栈 API v1（每用户 API Key 鉴权，不走 Turnstile）
    if (path.startsWith('/v1')) {
      return await handleV1(request, env, path, method);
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
      return await handleAuth(request, env, path, method);
    }

    // 用户中心路由（我的文章/发布/头像/密码）
    if (path.startsWith('/user')) {
      return await handleUser(request, env, path, method);
    }

    // 安装向导路由（初始化数据库/创建管理员）
    if (path.startsWith('/install')) {
      return await handleInstall(request, env, path, method);
    }

    // 公开接口（无需认证）：分类、轮播图、网站配置、导航菜单、首页模块、自定义页面
    if (['/categories', '/banners', '/config', '/nav', '/media', '/home-modules', '/page-articles', '/page-sections', '/bootstrap'].includes(path) || path.startsWith('/pages/')) {
      return finish(await handlePublic(request, env, path, method));
    }

    // 后台管理路由（需认证，权限按路径区分）
    if (path.startsWith('/admin')) {
      return await handleAdmin(request, env, path, method);
    }

    // 文章评论路由（/articles/:id/comments）
    if (path.match(/^\/articles\/\d+\/comments/)) {
      return await handleComments(request, env, path, method);
    }

    // 文章路由（列表/详情/创建/更新/删除/点赞）
    if (path.startsWith('/articles')) {
      return finish(await handleArticles(request, env, path, method));
    }

    // 评论路由（独立删除接口）
    if (path.startsWith('/comments')) {
      return await handleComments(request, env, path, method);
    }

    // 文件上传路由（图片/视频）
    if (path.startsWith('/upload')) {
      return await handleUpload(request, env, path, method);
    }

    // 未匹配任何路由
    return errorResponse('接口不存在', 404);
  } catch (e) {
    console.error('API 服务器错误:', e);
    return errorResponse('服务器内部错误', 500);
  }
}
