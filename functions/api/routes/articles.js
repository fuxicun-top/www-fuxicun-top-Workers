// ========================================
// 文件说明：文章路由（前台公开+用户操作）
// 文件路径：functions/api/routes/articles.js
// 功能：文章列表、详情、创建、更新、删除、点赞
// ========================================

import { successResponse, errorResponse, listResponse } from '../utils/response.js';
import { dbQuery, dbQueryFirst, dbRun } from '../utils/db.js';
import { authenticate } from '../middleware/auth.js';
import { generateSlug, sanitizeHtml, escapeHtml } from '../utils/helpers.js';
import { clearArticlesCache, isCacheEnabled, withCacheHeader } from '../utils/cache.js';

// excerpt/summary 双兼容 + status 钳制（DB 列名只有 excerpt，响应同时带 summary 同值）
const ARTICLE_STATUSES = ['draft', 'pending', 'published', 'rejected'];
function resolveArticleStatus(requested, role, fallback) {
  if (requested === undefined || requested === null || requested === '') return fallback;
  if (!ARTICLE_STATUSES.includes(requested)) return fallback;
  // 普通用户只能 draft/pending，传 published/rejected 钳制为 pending
  if (!['editor', 'admin'].includes(role) && !['draft', 'pending'].includes(requested)) return 'pending';
  return requested;
}
function withSummary(article) {
  if (article) {
    if (article.excerpt === undefined || article.excerpt === null) article.excerpt = '';
    article.summary = article.excerpt;
  }
  return article;
}
// 转入 published（或 published_at 为空）时刷新发布时间；已发布编辑不刷新；下线/转草稿保留原 published_at
function nextPublishedAt(oldArticle, newStatus) {
  if (newStatus === 'published' && (!oldArticle || oldArticle.status !== 'published' || !oldArticle.published_at)) {
    return new Date().toISOString();
  }
  return oldArticle ? (oldArticle.published_at || null) : null;
}

/**
 * 文章路由分发
 * @param {Request} request - 请求对象
 * @param {Object} env - Cloudflare 环境变量
 * @param {string} path - 请求路径
 * @param {string} method - HTTP 方法
 */
export async function handleArticles(request, env, path, method) {
  // === 公开接口（无需认证） ===

  // 文章列表
  if (path === '/articles' && method === 'GET') {
    return await getArticles(request, env);
  }

  // 文章详情 - 数字 ID 或 slug 方式
  const detailMatch = path.match(/^\/articles\/([^\/]+)$/);
  if (detailMatch && method === 'GET') {
    var identifier = detailMatch[1];
    var decoded;
    try { decoded = decodeURIComponent(identifier); } catch (e) { decoded = identifier; }

    // 先按 slug 查找
    var article = await dbQueryFirst(
      env.FUXICUN_DB,
      "SELECT id FROM articles WHERE slug = ? AND status = 'published'",
      [decoded]
    );
    if (article) {
      return await getArticleDetailBySlug(env, decoded);
    }

    // slug 未找到且是纯数字，再按 ID 查找
    if (/^\d+$/.test(identifier)) {
      return await getArticleDetail(env, identifier);
    }

    return errorResponse('文章不存在', 404);
  }

  // === 需要登录的接口 ===

  // 创建文章
  if (path === '/articles' && method === 'POST') {
    return await createArticle(request, env);
  }

  // 更新文章
  const updateMatch = path.match(/^\/articles\/(\d+)$/);
  if (updateMatch && method === 'PUT') {
    return await updateArticle(request, env, updateMatch[1]);
  }

  // 删除文章
  const deleteMatch = path.match(/^\/articles\/(\d+)$/);
  if (deleteMatch && method === 'DELETE') {
    return await deleteArticle(request, env, deleteMatch[1]);
  }

  // 点赞/取消点赞
  const likeMatch = path.match(/^\/articles\/(\d+)\/like$/);
  if (likeMatch && method === 'POST') {
    return await likeArticle(request, env, likeMatch[1]);
  }

  // 点赞状态查询（公开接口，用于页面加载时恢复按钮高亮）
  const likeStatusMatch = path.match(/^\/articles\/(\d+)\/like-status$/);
  if (likeStatusMatch && method === 'GET') {
    return await getLikeStatus(request, env, likeStatusMatch[1]);
  }

  // 评论策略查询（公开接口，前端用于控制表单显示）
  const policyMatch = path.match(/^\/articles\/(\d+)\/comment-policy$/);
  if (policyMatch && method === 'GET') {
    return await getCommentPolicy(request, env, policyMatch[1]);
  }

  return errorResponse('接口不存在', 404);
}

// ==============================
// 获取文章列表（公开，带 KV 缓存）
// ==============================
async function getArticles(request, env) {
  const url = new URL(request.url);
  const page = Math.max(1, parseInt(url.searchParams.get('page')) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize')) || 10));
  const category = url.searchParams.get('category') || '';
  const keyword = url.searchParams.get('keyword') || '';
  const featured = url.searchParams.get('featured') || '';
  const sort = url.searchParams.get('sort') || '';
  const offset = (page - 1) * pageSize;

  // 构建缓存键（基于查询参数）
  const cacheKey = 'articles:list:' + page + ':' + pageSize + ':' + category + ':' + keyword + ':' + featured + ':' + sort;

  // 尝试从 KV 缓存读取（仅在无关键词搜索时使用缓存）
  const cacheEnabled = await isCacheEnabled(env, request);
  if (!keyword && cacheEnabled && env.FUXICUN_KV) {
    try {
      const cached = await env.FUXICUN_KV.get(cacheKey, 'json');
      if (cached) {
        return withCacheHeader(listResponse((cached.list || []).map(function (a) { return withSummary({ ...a }); }), cached.total, page, pageSize), 'HIT');
      }
    } catch (e) {
      console.error('KV 读取失败:', e.message);
    }
  }

  // 构建查询条件
  let where = "a.status = 'published'";
  let params = [];

  if (category) {
    where += ' AND c.slug = ?';
    params.push(category);
  }
  if (keyword) {
    where += ' AND a.title LIKE ?';
    params.push('%' + keyword + '%');
  }
  if (featured === '1') {
    where += ' AND a.is_top = 1';
  }

  // 排序方式
  let orderBy = 'a.published_at DESC';
  if (sort === 'likes') {
    orderBy = 'a.likes DESC, a.published_at DESC';
  } else if (sort === 'views') {
    orderBy = 'a.views DESC, a.published_at DESC';
  }

  // 总数与列表并行查询（原串行两次往返）
  const [countResult, articles] = await Promise.all([
    dbQueryFirst(env.FUXICUN_DB,
      'SELECT COUNT(*) as count FROM articles a LEFT JOIN categories c ON a.category_id = c.id WHERE ' + where, params),
    dbQuery(env.FUXICUN_DB,
      'SELECT a.id, a.title, a.slug, a.excerpt, a.cover_image, a.views, a.likes, a.is_top, a.created_at, a.published_at, COALESCE(u.display_name, u.username) as author_name, c.name as category_name, c.slug as category_slug FROM articles a LEFT JOIN users u ON a.author_id = u.id LEFT JOIN categories c ON a.category_id = c.id WHERE ' + where + ' ORDER BY ' + orderBy + ' LIMIT ? OFFSET ?',
      [...params, pageSize, offset])
  ]);

  const resultList = articles.results || [];
  const total = countResult?.count || 0;

  // 为缺少 slug 的文章自动生成
  await Promise.all(resultList.filter(a => !a.slug).map(article => {
    article.slug = generateSlug(article.title);
    return dbRun(env.FUXICUN_DB, 'UPDATE articles SET slug = ? WHERE id = ?', [article.slug, article.id]);
  }));

  // 写入 KV 缓存（TTL 5分钟，仅缓存无关键词的查询）
  if (!keyword && cacheEnabled && env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.put(cacheKey, JSON.stringify({ list: resultList, total: total }), {
        expirationTtl: 300
      });
    } catch (e) {
      console.error('KV 写入失败:', e.message);
    }
  }

  resultList.forEach(withSummary);
  return withCacheHeader(listResponse(resultList, total, page, pageSize), cacheEnabled ? 'MISS' : 'BYPASS');
}

// ==============================
// 获取文章详情（公开，自增浏览量）
// ==============================
async function getArticleDetail(env, id) {
  const article = await dbQueryFirst(
    env.FUXICUN_DB,
    'SELECT a.*, COALESCE(u.display_name, u.username) as author_name, u.avatar as author_avatar, c.name as category_name, c.slug as category_slug FROM articles a LEFT JOIN users u ON a.author_id = u.id LEFT JOIN categories c ON a.category_id = c.id WHERE a.id = ? AND a.status = \'published\'',
    [id]
  );

  if (!article) {
    return errorResponse('文章不存在', 404);
  }

  // 如果文章没有 slug，自动生成并更新
  if (!article.slug) {
    const slug = generateSlug(article.title);
    await dbRun(
      env.FUXICUN_DB,
      'UPDATE articles SET slug = ? WHERE id = ?',
      [slug, id]
    );
    article.slug = slug;
  }

  // 自增浏览量
  await dbRun(
    env.FUXICUN_DB,
    'UPDATE articles SET views = views + 1 WHERE id = ?',
    [id]
  );

  // 对文章内容做 XSS 防护清理
  article.content = sanitizeHtml(article.content);

  return successResponse(withSummary(article));
}

// ==============================
// 通过 slug 获取文章详情（SEO 友好 URL）
// ==============================
async function getArticleDetailBySlug(env, slug) {
  const article = await dbQueryFirst(
    env.FUXICUN_DB,
    "SELECT a.*, COALESCE(u.display_name, u.username) as author_name, u.avatar as author_avatar, c.name as category_name, c.slug as category_slug FROM articles a LEFT JOIN users u ON a.author_id = u.id LEFT JOIN categories c ON a.category_id = c.id WHERE a.slug = ? AND a.status = 'published'",
    [slug]
  );

  if (!article) {
    return errorResponse('文章不存在', 404);
  }

  // 自增浏览量
  await dbRun(
    env.FUXICUN_DB,
    'UPDATE articles SET views = views + 1 WHERE id = ?',
    [article.id]
  );

  // 对文章内容做 XSS 防护清理
  article.content = sanitizeHtml(article.content);

  return successResponse(withSummary(article));
}

// ==============================
// 创建文章（普通用户投稿需审核）
// ==============================
async function createArticle(request, env) {
  const auth = await authenticate(request, env);
  if (auth.error) return auth.error;

  try {
    const body = await request.json();
    const { title, content, cover_image, category_id, is_top } = body;
    const excerpt = body.excerpt ? body.excerpt : (body.summary ?? body.excerpt ?? '');

    if (!title || !content) {
      return errorResponse('标题和内容为必填项');
    }

    if (title.length > 200) {
      return errorResponse('标题不能超过200个字符');
    }

    // 通知公告和村内新闻分类只允许编辑者和管理员发布
    if (category_id) {
      const restricted = await dbQueryFirst(
        env.FUXICUN_DB,
        "SELECT slug FROM categories WHERE id = ? AND slug IN ('announcements', 'village-news')",
        [category_id]
      );
      if (restricted && !['editor', 'admin'].includes(auth.user.role)) {
        return errorResponse('该分类仅允许编辑者和管理员发布文章', 403);
      }
    }

    // 状态：可传 draft/pending（普通用户传 published 钳制为 pending）；
    // 未传/非法时默认普通用户 pending、编辑者/管理员 published（保存草稿必须真的是 draft）
    const status = resolveArticleStatus(body.status, auth.user.role,
      ['editor', 'admin'].includes(auth.user.role) ? 'published' : 'pending');
    const publishedAt = nextPublishedAt(null, status);

    // 生成 SEO 友好的 slug
    const slug = generateSlug(title);

    // 只有编辑者和管理员可以设置精选
    const topValue = (['editor', 'admin'].includes(auth.user.role) && is_top) ? 1 : 0;

    const result = await dbRun(
      env.FUXICUN_DB,
      "INSERT INTO articles (title, slug, content, excerpt, cover_image, category_id, author_id, status, is_top, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [title, slug, content, excerpt, cover_image || '', category_id || null, auth.user.id, status, topValue, publishedAt]
    );

    // 清除文章列表 KV 缓存
    await clearArticlesCache(env);

    return successResponse(
      { id: result.meta.last_row_id, slug: slug, status: status, excerpt: excerpt, summary: excerpt, published_at: publishedAt },
      status === 'published' ? '发布成功' : (status === 'draft' ? '草稿已保存' : '提交成功，等待审核'));
  } catch (e) {
    console.error('创建文章失败:', e);
    return errorResponse('创建文章失败');
  }
}

// ==============================
// 更新文章
// ==============================
async function updateArticle(request, env, id) {
  const auth = await authenticate(request, env);
  if (auth.error) return auth.error;

  try {
    const article = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT * FROM articles WHERE id = ?',
      [id]
    );

    if (!article) {
      return errorResponse('文章不存在', 404);
    }

    // 只有作者、编辑者、管理员可以修改
    if (article.author_id !== auth.user.id && !['editor', 'admin'].includes(auth.user.role)) {
      return errorResponse('无权限修改此文章', 403);
    }

    const body = await request.json();
    const { title, content, cover_image, category_id, is_top } = body;
    const excerpt = body.excerpt ? body.excerpt : (body.summary ?? body.excerpt ?? article.excerpt);
    // 未传/非法状态保持原状态；普通用户传 published 钳制为 pending
    const status = resolveArticleStatus(body.status, auth.user.role, article.status);
    const publishedAt = nextPublishedAt(article, status);

    // 通知公告和村内新闻分类只允许编辑者和管理员操作
    if (category_id && category_id !== article.category_id) {
      const restricted = await dbQueryFirst(
        env.FUXICUN_DB,
        "SELECT slug FROM categories WHERE id = ? AND slug IN ('announcements', 'village-news')",
        [category_id]
      );
      if (restricted && !['editor', 'admin'].includes(auth.user.role)) {
        return errorResponse('该分类仅允许编辑者和管理员发布文章', 403);
      }
    }

    // 只有编辑者和管理员可以修改精选状态
    const topValue = ['editor', 'admin'].includes(auth.user.role)
      ? (is_top !== undefined ? (is_top ? 1 : 0) : article.is_top)
      : article.is_top;

    await dbRun(
      env.FUXICUN_DB,
      "UPDATE articles SET title = ?, content = ?, excerpt = ?, cover_image = ?, category_id = ?, is_top = ?, status = ?, published_at = ?, updated_at = datetime('now') WHERE id = ?",
      [title || article.title, content || article.content, excerpt, cover_image ?? article.cover_image, category_id ?? article.category_id, topValue, status, publishedAt, id]
    );

    // 清除文章列表 KV 缓存
    await clearArticlesCache(env);

    return successResponse(
      { id: Number(id), status: status, excerpt: excerpt ?? '', summary: excerpt ?? '', published_at: publishedAt },
      '更新成功');
  } catch (e) {
    console.error('更新文章失败:', e);
    return errorResponse('更新文章失败');
  }
}

// ==============================
// 删除文章
// ==============================
async function deleteArticle(request, env, id) {
  const auth = await authenticate(request, env);
  if (auth.error) return auth.error;

  try {
    const article = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT * FROM articles WHERE id = ?',
      [id]
    );

    if (!article) {
      return errorResponse('文章不存在', 404);
    }

    // 只有作者本人（不限角色，editor 删自己文章可用）和管理员可以删除
    if (article.author_id !== auth.user.id && auth.user.role !== 'admin') {
      return errorResponse('无权限删除此文章', 403);
    }

    // 级联删除评论和点赞（先删关联数据，再删文章）
    await dbRun(env.FUXICUN_DB, 'DELETE FROM comments WHERE article_id = ?', [id]);
    await dbRun(env.FUXICUN_DB, 'DELETE FROM likes WHERE article_id = ?', [id]);
    await dbRun(env.FUXICUN_DB, 'DELETE FROM articles WHERE id = ?', [id]);

    // 清除文章列表 KV 缓存
    await clearArticlesCache(env);

    return successResponse(null, '删除成功');
  } catch (e) {
    console.error('删除文章失败:', e);
    return errorResponse('删除文章失败');
  }
}

// ==============================
// 点赞/取消点赞（支持游客，按 IP 去重）
// ==============================
async function likeArticle(request, env, id) {
  // 认证可选：尝试获取登录用户
  let auth = null;
  try {
    const authResult = await authenticate(request, env);
    if (!authResult.error) {
      auth = authResult;
    }
  } catch (e) { /* 未登录 */ }

  try {
    // 检查点赞全局开关
    const likePolicy = await dbQueryFirst(
      env.FUXICUN_DB,
      "SELECT value FROM site_config WHERE key = 'like_policy'"
    );
    if (likePolicy?.value === 'closed') {
      return errorResponse('点赞功能已关闭', 403);
    }
    if (likePolicy?.value === 'login_required' && !auth) {
      return errorResponse('需要登录后才能点赞', 403);
    }

    const article = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT id FROM articles WHERE id = ?',
      [id]
    );

    if (!article) {
      return errorResponse('文章不存在', 404);
    }

    const clientIp = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';

    if (auth) {
      // 登录用户：按 user_id 去重
      const existing = await dbQueryFirst(
        env.FUXICUN_DB,
        'SELECT id FROM likes WHERE user_id = ? AND article_id = ?',
        [auth.user.id, id]
      );

      if (existing) {
        await dbRun(env.FUXICUN_DB, 'DELETE FROM likes WHERE user_id = ? AND article_id = ?', [auth.user.id, id]);
        await dbRun(env.FUXICUN_DB, 'UPDATE articles SET likes = MAX(0, likes - 1) WHERE id = ?', [id]);
        const row = await dbQueryFirst(env.FUXICUN_DB, 'SELECT likes FROM articles WHERE id = ?', [id]);
        return successResponse({ liked: false, likes: row ? row.likes : 0 }, '已取消点赞');
      } else {
        await dbRun(env.FUXICUN_DB, 'INSERT INTO likes (user_id, article_id) VALUES (?, ?)', [auth.user.id, id]);
        await dbRun(env.FUXICUN_DB, 'UPDATE articles SET likes = likes + 1 WHERE id = ?', [id]);
        const row = await dbQueryFirst(env.FUXICUN_DB, 'SELECT likes FROM articles WHERE id = ?', [id]);
        return successResponse({ liked: true, likes: row ? row.likes : 0 }, '点赞成功');
      }
    } else {
      // 游客：按 IP 去重
      const existing = await dbQueryFirst(
        env.FUXICUN_DB,
        'SELECT id FROM likes WHERE guest_ip = ? AND article_id = ?',
        [clientIp, id]
      );

      if (existing) {
        // 游客已点赞，取消需登录（保留点赞数据，引导注册）
        return errorResponse('请先登录后再取消点赞', 401);
      } else {
        await dbRun(env.FUXICUN_DB, 'INSERT INTO likes (guest_ip, article_id) VALUES (?, ?)', [clientIp, id]);
        await dbRun(env.FUXICUN_DB, 'UPDATE articles SET likes = likes + 1 WHERE id = ?', [id]);
        const row = await dbQueryFirst(env.FUXICUN_DB, 'SELECT likes FROM articles WHERE id = ?', [id]);
        return successResponse({ liked: true, likes: row ? row.likes : 0 }, '点赞成功');
      }
    }
  } catch (e) {
    console.error('点赞操作失败:', e);
    return errorResponse('操作失败');
  }
}

// ==============================
// 获取文章评论策略（公开接口）
// 返回文章级策略，未设置则返回全局策略
// ==============================
async function getCommentPolicy(request, env, articleId) {
  try {
    const cacheKey = 'cache:comment-policy:' + articleId;
    const cacheEnabled = await isCacheEnabled(env, request);
    if (cacheEnabled && env.FUXICUN_KV) {
      try {
        const cached = await env.FUXICUN_KV.get(cacheKey, 'json');
        if (cached) return withCacheHeader(successResponse(cached), 'HIT');
      } catch (e) { /* 降级到数据库 */ }
    }

    const article = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT comment_policy FROM articles WHERE id = ?',
      [articleId]
    );

    if (!article) {
      return errorResponse('文章不存在', 404);
    }

    let policy = article.comment_policy;
    if (!policy) {
      const globalPolicy = await dbQueryFirst(
        env.FUXICUN_DB,
        "SELECT value FROM site_config WHERE key = 'comment_policy'"
      );
      policy = globalPolicy?.value || 'open';
    }

    const data = { policy: policy };

    if (cacheEnabled && env.FUXICUN_KV) {
      try {
        await env.FUXICUN_KV.put(cacheKey, JSON.stringify(data), { expirationTtl: 600 });
      } catch (e) { /* 忽略缓存写入失败 */ }
    }

    return withCacheHeader(successResponse(data), cacheEnabled ? 'MISS' : 'BYPASS');
  } catch (e) {
    console.error('获取评论策略失败:', e);
    return errorResponse('获取失败');
  }
}

// ==============================
// 查询当前用户/游客是否已点赞（公开接口）
// 登录用户按 user_id 查询，游客按 IP 查询
// ==============================
async function getLikeStatus(request, env, articleId) {
  try {
    // 尝试获取登录用户
    let auth = null;
    try {
      const authResult = await authenticate(request, env);
      if (!authResult.error) auth = authResult;
    } catch (e) { /* 未登录 */ }

    let liked = false;
    if (auth) {
      const existing = await dbQueryFirst(
        env.FUXICUN_DB,
        'SELECT id FROM likes WHERE user_id = ? AND article_id = ?',
        [auth.user.id, articleId]
      );
      liked = !!existing;
    } else {
      const clientIp = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';
      const existing = await dbQueryFirst(
        env.FUXICUN_DB,
        'SELECT id FROM likes WHERE guest_ip = ? AND article_id = ?',
        [clientIp, articleId]
      );
      liked = !!existing;
    }

    return successResponse({ liked: liked });
  } catch (e) {
    console.error('查询点赞状态失败:', e);
    return successResponse({ liked: false });
  }
}
