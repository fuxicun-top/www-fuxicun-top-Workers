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
import { parseLimit, pickFields } from '../utils/fields.js';

// 清单7：卡片字段白名单（fields=card）；不带 fields 返回旧版全字段兼容旧调用
const CARD_FIELDS = ['id', 'title', 'slug', 'excerpt', 'summary', 'cover_image',
  'published_at', 'category_name', 'category_slug', 'author_name', 'views', 'likes'];
const LIST_ALLOWED = [...CARD_FIELDS, 'is_top', 'created_at'];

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
  // 浏览量/点赞批量上报（sendBeacon，清单10）
  if (path === '/articles/beacon' && method === 'POST') {
    return await handleBeacon(request, env);
  }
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
    // 清单9：slug/id 合并单查询（slug 优先），不再先探测再查详情两次往返
    return await getArticleDetailMerged(env, decoded);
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
  const pageSize = parseLimit(url, 10, 100); // limit 与 pageSize 等价（清单7）
  const fields = url.searchParams.get('fields') || '';
  const category = url.searchParams.get('category') || '';
  const keyword = url.searchParams.get('keyword') || '';
  const featured = url.searchParams.get('featured') || '';
  const sort = url.searchParams.get('sort') || '';
  const offset = (page - 1) * pageSize;

  // 构建缓存键（基于查询参数）
  const cacheKey = 'articles:list:' + page + ':' + pageSize + ':' + category + ':' + keyword + ':' + featured + ':' + sort + ':' + fields;

  // 尝试从 KV 缓存读取（仅在无关键词搜索时使用缓存）
  const cacheEnabled = await isCacheEnabled(env, request);
  if (!keyword && cacheEnabled && env.FUXICUN_KV) {
    try {
      const cached = await env.FUXICUN_KV.get(cacheKey, 'json');
      if (cached) {
        return withCacheHeader(listResponse((cached.list || []).map(function (a) {
          return pickFields(withSummary({ ...a }), fields, { card: CARD_FIELDS }, LIST_ALLOWED);
        }), cached.total, page, pageSize), 'HIT');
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
  let orderBy = 'a.published_at DESC, a.id DESC'; // 走复合索引 idx_articles_status_published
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
        expirationTtl: 1800
      });
    } catch (e) {
      console.error('KV 写入失败:', e.message);
    }
  }

  resultList.forEach(withSummary);
  const outList = fields
    ? resultList.map(a => pickFields(a, fields, { card: CARD_FIELDS }, LIST_ALLOWED))
    : resultList;
  return withCacheHeader(listResponse(outList, total, page, pageSize), cacheEnabled ? 'MISS' : 'BYPASS');
}

// ==============================
// 获取文章详情（公开；slug/id 合并单查询，显式字段白名单）
// 浏览量不再在 GET 里同步自增（清单10：前端 sendBeacon 批量上报），
// 这样详情 GET 可走边缘缓存+ETag，计数不阻塞阅读。
// ==============================
const DETAIL_COLS = 'a.id, a.title, a.slug, a.content, a.excerpt, a.cover_image, a.category_id, ' +
  'a.author_id, a.status, a.is_top, a.views, a.likes, a.comment_policy, a.published_at, a.created_at, a.updated_at, ' +
  'COALESCE(u.display_name, u.username) as author_name, u.avatar as author_avatar, ' +
  'c.name as category_name, c.slug as category_slug';
async function getArticleDetailMerged(env, identifier) {
  const isNumeric = /^\d+$/.test(identifier);
  const article = await dbQueryFirst(
    env.FUXICUN_DB,
    'SELECT ' + DETAIL_COLS + ' FROM articles a ' +
    'LEFT JOIN users u ON a.author_id = u.id LEFT JOIN categories c ON a.category_id = c.id ' +
    "WHERE a.status = 'published' AND (a.slug = ?" + (isNumeric ? ' OR a.id = ?' : '') + ') ' +
    'ORDER BY (a.slug = ?) DESC LIMIT 1',
    isNumeric ? [identifier, parseInt(identifier, 10), identifier] : [identifier, identifier]
  );
  if (!article) return errorResponse('文章不存在', 404);
  if (!article.slug) {
    const slug = generateSlug(article.title);
    try {
      await dbRun(env.FUXICUN_DB, 'UPDATE articles SET slug = ? WHERE id = ?', [slug, article.id]);
      article.slug = slug;
    } catch (e) { /* slug 回填失败不影响阅读 */ }
  }
  article.content = sanitizeHtml(article.content);
  return successResponse(withSummary(article));
}

// ==============================
// 浏览量/点赞批量上报（清单10）
// POST /api/articles/beacon  {events:[{type:'view'|'like',id}], dry?:true}
// - view：按文章聚合一次 UPDATE 批量自增（同批重复 id 合并计数）
// - like：幂等确保点赞（已点过不重复加、不取消；取消仍走原 /like 接口）
// - dry=true 只校验不落库（预览测试防刷真实计数）
// ==============================
const beaconBuckets = new Map();
async function handleBeacon(request, env) {
  try {
    const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';
    const now = Math.floor(Date.now() / 60000);
    const bkey = ip + ':' + now;
    const count = (beaconBuckets.get(bkey) || 0) + 1;
    beaconBuckets.set(bkey, count);
    if (beaconBuckets.size > 5000) {
      for (const k of beaconBuckets.keys()) if (!k.endsWith(':' + now)) beaconBuckets.delete(k);
    }
    if (count > 120) return errorResponse('上报过于频繁', 429);

    let body = {};
    try { body = await request.json(); } catch (e) { return errorResponse('请求格式错误', 400); }
    const events = Array.isArray(body.events) ? body.events.slice(0, 20) : [];
    const dry = body.dry === true || new URL(request.url).searchParams.get('dry') === '1';
    const views = new Map();
    const likes = new Set();
    for (const ev of events) {
      const id = parseInt(ev && ev.id, 10);
      if (!id || id <= 0) continue;
      if (ev.type === 'view') views.set(id, Math.min(5, (views.get(id) || 0) + 1));
      else if (ev.type === 'like') likes.add(id);
    }
    if (dry) {
      return successResponse({ dry: true, views: [...views.entries()].map(([id, n]) => ({ id, n })),
        likes: [...likes] }, 'dry-run 未落库');
    }
    // 浏览量批量写：一条 UPDATE 用 CASE 聚合（只对已发布文章计数）
    if (views.size) {
      const ids = [...views.keys()];
      const cases = ids.map(() => 'WHEN ? THEN ?').join(' ');
      const binds = [];
      ids.forEach(id => binds.push(id, views.get(id)));
      await dbRun(env.FUXICUN_DB,
        "UPDATE articles SET views = views + CASE id " + cases + " ELSE 0 END " +
        "WHERE status = 'published' AND id IN (" + ids.map(() => '?').join(',') + ')',
        [...binds, ...ids]);
    }
    // 点赞幂等确保：登录按 user_id、游客按浏览器标识 guest_id 去重（与 /like 口径一致）
    if (likes.size) {
      let auth = null;
      try {
        const r = await authenticate(request, env);
        if (!r.error) auth = r;
      } catch (e) { /* 游客 */ }
      const likePolicy = await dbQueryFirst(env.FUXICUN_DB,
        "SELECT value FROM site_config WHERE key = 'like_policy'");
      if (likePolicy?.value !== 'closed' && !(likePolicy?.value === 'login_required' && !auth)) {
        await ensureGuestIdColumn(env);
        const guestId = getGuestId(request) ||
          (/^[A-Za-z0-9_-]{16,64}$/.test(body.guest_id || '') ? body.guest_id : null);
        if (auth) await mergeGuestLikes(env, auth.user.id, guestId);
        for (const id of likes) {
          const exists = await findLike(env, id, auth, guestId, ip);
          if (!exists) {
            try {
              if (auth) await dbRun(env.FUXICUN_DB, 'INSERT INTO likes (user_id, article_id) VALUES (?, ?)', [auth.user.id, id]);
              else await dbRun(env.FUXICUN_DB, 'INSERT INTO likes (guest_ip, guest_id, article_id) VALUES (?, ?, ?)', [ip, guestId, id]);
              await dbRun(env.FUXICUN_DB, 'UPDATE articles SET likes = likes + 1 WHERE id = ?', [id]);
            } catch (e) { /* 并发重复撞唯一索引，幂等忽略 */ }
          }
        }
      }
    }
    return successResponse({ views: views.size, likes: likes.size }, '已记录');
  } catch (e) {
    console.error('beacon 上报失败:', e);
    return errorResponse('上报失败', 500);
  }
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
// 点赞身份：登录按 user_id，游客按浏览器标识 guest_id（前端 localStorage+Cookie 持久生成）
// 旧数据只有 guest_ip：同浏览器首次带 guest_id 时认领旧 IP 记录，IP 变化不再丢点赞
// ==============================
function getGuestId(request) {
  const v = request.headers.get('x-guest-id') || '';
  if (/^[A-Za-z0-9_-]{16,64}$/.test(v)) return v;
  // 兜底读 Cookie：前端 localStorage 被清/分区时，服务端下发的 Cookie 仍能找回同一标识
  const m = (request.headers.get('cookie') || '').match(/(?:^|; )fx_guest_id=([A-Za-z0-9_-]{16,64})/);
  return m ? m[1] : null;
}
function guestCookieHeader(guestId) {
  return guestId
    ? 'fx_guest_id=' + guestId + '; Max-Age=' + (10 * 365 * 24 * 3600) + '; Path=/; SameSite=Lax; Secure'
    : null;
}
let guestIdColumnReady = false;
async function ensureGuestIdColumn(env) {
  // 迁移版本门可能被正式站旧代码先占位，点赞接口自愈补列（幂等，每 isolate 只跑一次防拖慢）
  if (guestIdColumnReady) return;
  guestIdColumnReady = true;
  try { await dbRun(env.FUXICUN_DB, 'ALTER TABLE likes ADD COLUMN guest_id TEXT'); } catch (e) { /* 已存在 */ }
  try {
    await dbRun(env.FUXICUN_DB,
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_likes_article_guest_id ON likes(article_id, guest_id) WHERE guest_id IS NOT NULL');
  } catch (e) { /* 已存在 */ }
}
// 登录合并：本浏览器游客点赞转到账号；账号已赞同一篇则删游客行并回退计数，防重复计数
async function mergeGuestLikes(env, userId, guestId) {
  if (!guestId) return;
  const rows = await dbQuery(env.FUXICUN_DB,
    'SELECT id, article_id FROM likes WHERE guest_id = ? AND user_id IS NULL', [guestId]);
  for (const row of (rows.results || [])) {
    const mine = await dbQueryFirst(env.FUXICUN_DB,
      'SELECT id FROM likes WHERE user_id = ? AND article_id = ?', [userId, row.article_id]);
    if (mine) {
      await dbRun(env.FUXICUN_DB, 'DELETE FROM likes WHERE id = ?', [row.id]);
      await dbRun(env.FUXICUN_DB, 'UPDATE articles SET likes = MAX(0, likes - 1) WHERE id = ?', [row.article_id]);
    } else {
      await dbRun(env.FUXICUN_DB,
        'UPDATE likes SET user_id = ?, guest_id = NULL, guest_ip = NULL WHERE id = ?', [userId, row.id]);
    }
  }
}
async function findLike(env, articleId, auth, guestId, clientIp, localLiked) {
  if (auth) {
    return await dbQueryFirst(env.FUXICUN_DB,
      'SELECT id FROM likes WHERE user_id = ? AND article_id = ?', [auth.user.id, articleId]);
  }
  if (guestId) {
    let row = await dbQueryFirst(env.FUXICUN_DB,
      'SELECT id FROM likes WHERE guest_id = ? AND article_id = ?', [guestId, articleId]);
    if (!row && clientIp && clientIp !== 'unknown') {
      // 认领旧版按 IP 记录的本浏览器点赞（guest_id 为空的旧行）
      row = await dbQueryFirst(env.FUXICUN_DB,
        'SELECT id FROM likes WHERE guest_ip = ? AND article_id = ? AND guest_id IS NULL AND user_id IS NULL',
        [clientIp, articleId]);
      if (!row && localLiked) {
        // 本地明确已赞但标识对不上（标识被清重生）：按 IP 认领该游客行并换绑新标识，
        // 计数不变。无本地已赞信号时不认领，避免同 IP 他人点赞串台
        row = await dbQueryFirst(env.FUXICUN_DB,
          'SELECT id FROM likes WHERE guest_ip = ? AND article_id = ? AND user_id IS NULL ORDER BY id DESC',
          [clientIp, articleId]);
      }
      if (row) await dbRun(env.FUXICUN_DB, 'UPDATE likes SET guest_id = ? WHERE id = ?', [guestId, row.id]);
    }
    return row;
  }
  return await dbQueryFirst(env.FUXICUN_DB,
    'SELECT id FROM likes WHERE guest_ip = ? AND article_id = ?', [clientIp, articleId]);
}
async function likeCount(env, articleId) {
  const row = await dbQueryFirst(env.FUXICUN_DB, 'SELECT likes FROM articles WHERE id = ?', [articleId]);
  return row ? row.likes : 0;
}
function noStore(resp, guestId) {
  const h = new Headers(resp.headers); h.set('Cache-Control', 'no-store');
  const cookie = guestCookieHeader(guestId);
  if (cookie) h.append('Set-Cookie', cookie);
  return new Response(resp.body, { status: resp.status, headers: h });
}

// ==============================
// 点赞/取消点赞（登录按账号，游客按浏览器标识）
// ==============================
async function likeArticle(request, env, id) {
  let auth = null;
  try {
    const authResult = await authenticate(request, env);
    if (!authResult.error) auth = authResult;
  } catch (e) { /* 未登录 */ }
  const guestId = getGuestId(request);
  const clientIp = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';
  try {
    await ensureGuestIdColumn(env);
    const likePolicy = await dbQueryFirst(env.FUXICUN_DB,
      "SELECT value FROM site_config WHERE key = 'like_policy'");
    if (likePolicy?.value === 'closed') return errorResponse('点赞功能已关闭', 403);
    if (likePolicy?.value === 'login_required' && !auth) return errorResponse('需要登录后才能点赞', 403);
    const article = await dbQueryFirst(env.FUXICUN_DB, 'SELECT id FROM articles WHERE id = ?', [id]);
    if (!article) return errorResponse('文章不存在', 404);
    if (auth) await mergeGuestLikes(env, auth.user.id, guestId);
    const localLiked = request.headers.get('x-local-liked') === '1';
    const existing = await findLike(env, id, auth, guestId, clientIp, localLiked);
    if (existing) {
      await dbRun(env.FUXICUN_DB, 'DELETE FROM likes WHERE id = ?', [existing.id]);
      await dbRun(env.FUXICUN_DB, 'UPDATE articles SET likes = MAX(0, likes - 1) WHERE id = ?', [id]);
      return noStore(successResponse({ liked: false, likes: await likeCount(env, id) }, '已取消点赞'), guestId);
    }
    if (request.headers.get('x-like-intent') === 'cancel') {
      // 本地红心但服务端查不到对应行：这是取消意图，不能误当新点赞重复计数
      return noStore(successResponse({ liked: false, likes: await likeCount(env, id) }, '已取消点赞'), guestId);
    }
    try {
      if (auth) await dbRun(env.FUXICUN_DB, 'INSERT INTO likes (user_id, article_id) VALUES (?, ?)', [auth.user.id, id]);
      else await dbRun(env.FUXICUN_DB, 'INSERT INTO likes (guest_ip, guest_id, article_id) VALUES (?, ?, ?)', [clientIp, guestId, id]);
    } catch (e) {
      // 并发重复插入撞唯一索引：视为已点赞，不重复计数
      const again = await findLike(env, id, auth, guestId, clientIp);
      if (!again) throw e;
      return noStore(successResponse({ liked: true, likes: await likeCount(env, id) }, '点赞成功'), guestId);
    }
    await dbRun(env.FUXICUN_DB, 'UPDATE articles SET likes = likes + 1 WHERE id = ?', [id]);
    return noStore(successResponse({ liked: true, likes: await likeCount(env, id) }, '点赞成功'), guestId);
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
        await env.FUXICUN_KV.put(cacheKey, JSON.stringify(data), { expirationTtl: 3600 });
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
    let auth = null;
    try {
      const authResult = await authenticate(request, env);
      if (!authResult.error) auth = authResult;
    } catch (e) { /* 未登录 */ }
    const guestId = getGuestId(request);
    const clientIp = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';
    await ensureGuestIdColumn(env);
    if (auth) await mergeGuestLikes(env, auth.user.id, guestId);
    const existing = await findLike(env, articleId, auth, guestId, clientIp, request.headers.get('x-local-liked') === '1');
    // 同时返回数据库真实计数：文章页 HTML 有边缘缓存，刷新后靠这里校准次数
    return noStore(successResponse({ liked: !!existing, likes: await likeCount(env, articleId) }), guestId);
  } catch (e) {
    console.error('查询点赞状态失败:', e);
    return noStore(successResponse({ liked: false, likes: null }));
  }
}
