// ========================================
// 文件说明：用户中心路由（统一用户相关操作）
// 文件路径：functions/api/routes/user.js
// 功能：我的文章、发布文章、更新文章、头像上传、个人信息编辑
// ========================================

import { successResponse, errorResponse, listResponse } from '../utils/response.js';
import { dbQuery, dbQueryFirst, dbRun } from '../utils/db.js';
import { authenticate } from '../middleware/auth.js';
import { hashPassword, verifyPassword } from '../utils/hash.js';
import { clearArticlesCache } from '../utils/cache.js';
import { generateSlug, sanitizeHtml } from '../utils/helpers.js';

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
 * 用户中心路由分发
 * @param {Request} request - 请求对象
 * @param {Object} env - Cloudflare 环境变量
 * @param {string} path - 请求路径
 * @param {string} method - HTTP 方法
 */
export async function handleUser(request, env, path, method) {
  // 认证检查：所有用户中心接口都需要登录
  const auth = await authenticate(request, env);
  if (auth.error) return auth.error;

  // === 我的文章 ===
  if (path === '/user/articles' && method === 'GET') {
    return await getUserArticles(request, env, auth.user.id);
  }

  // === 发布文章（普通用户投稿，需审核） ===
  if (path === '/user/articles' && method === 'POST') {
    return await createUserArticle(request, env, auth.user);
  }

  // === 我的文章详情（仅作者本人，任意状态，供编辑页加载草稿） ===
  const detailMatch = path.match(/^\/user\/articles\/(\d+)$/);
  if (detailMatch && method === 'GET') {
    return await getUserArticle(env, detailMatch[1], auth.user);
  }

  // === 更新我的文章 ===
  const updateMatch = path.match(/^\/user\/articles\/(\d+)$/);
  if (updateMatch && method === 'PUT') {
    return await updateUserArticle(request, env, updateMatch[1], auth.user);
  }

  // === 删除我的文章 ===
  const deleteMatch = path.match(/^\/user\/articles\/(\d+)$/);
  if (deleteMatch && method === 'DELETE') {
    return await deleteUserArticle(request, env, deleteMatch[1], auth.user);
  }

  // === 头像上传 ===
  if (path === '/user/avatar' && method === 'POST') {
    return await uploadAvatar(request, env, auth.user);
  }

  // === 修改密码 ===
  if (path === '/user/password' && method === 'PUT') {
    return await changePassword(request, env, auth.user);
  }

  // === 我的评论 ===
  if (path === '/user/comments' && method === 'GET') {
    return await getUserComments(request, env, auth.user.id);
  }

  return errorResponse('接口不存在', 404);
}

// ==============================
// 我的文章列表
// ==============================
async function getUserArticles(request, env, userId) {
  const url = new URL(request.url);
  const page = Math.max(1, parseInt(url.searchParams.get('page')) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize')) || 10));
  const status = url.searchParams.get('status') || '';
  const keyword = url.searchParams.get('keyword') || '';
  const offset = (page - 1) * pageSize;

  // 筛选：status 精确匹配、keyword 标题模糊（参数化防注入）
  let where = 'a.author_id = ?';
  const params = [userId];
  if (status) {
    where += ' AND a.status = ?';
    params.push(status);
  }
  if (keyword) {
    where += ' AND a.title LIKE ?';
    params.push('%' + keyword + '%');
  }

  // 统计总数
  const countResult = await dbQueryFirst(
    env.FUXICUN_DB,
    'SELECT COUNT(*) as count FROM articles a WHERE ' + where,
    params
  );

  // 查询文章列表（JOIN categories 返回 category_name，保持旧字段并补 summary/published_at）
  const articles = await dbQuery(
    env.FUXICUN_DB,
    'SELECT a.id, a.title, a.slug, a.excerpt, a.cover_image, a.category_id, a.status, a.views, a.likes, a.published_at, a.created_at, a.updated_at, c.name as category_name, c.slug as category_slug FROM articles a LEFT JOIN categories c ON a.category_id = c.id WHERE ' + where + ' ORDER BY a.created_at DESC LIMIT ? OFFSET ?',
    [...params, pageSize, offset]
  );

  const list = (articles.results || []).map(withSummary);
  return listResponse(list, countResult?.count || 0, page, pageSize);
}

// ==============================
// 我的文章详情（仅作者本人，任意状态）
// ==============================
async function getUserArticle(env, id, user) {
  const article = await dbQueryFirst(
    env.FUXICUN_DB,
    'SELECT a.*, c.name as category_name, c.slug as category_slug FROM articles a LEFT JOIN categories c ON a.category_id = c.id WHERE a.id = ?',
    [id]
  );

  if (!article) {
    return errorResponse('文章不存在', 404);
  }
  if (article.author_id !== user.id) {
    return errorResponse('无权限查看此文章', 403);
  }

  article.content = sanitizeHtml(article.content);
  return successResponse(withSummary(article));
}

// ==============================
// 用户发布文章（普通用户投稿，需审核）
// ==============================
async function createUserArticle(request, env, user) {
  try {
    const body = await request.json();
    const { title, content, cover_image, category_id } = body;
    const excerpt = body.excerpt ? body.excerpt : (body.summary ?? body.excerpt ?? '');

    // 参数校验
    if (!title || !content) {
      return errorResponse('标题和内容为必填项');
    }

    if (title.length > 200) {
      return errorResponse('标题不能超过200个字符');
    }

    // 状态：可传 draft/pending（普通用户传 published 钳制为 pending）；
    // 未传/非法时默认普通用户 pending、编辑者/管理员 published（保存草稿必须真的是 draft）
    const status = resolveArticleStatus(body.status, user.role,
      ['editor', 'admin'].includes(user.role) ? 'published' : 'pending');
    const publishedAt = nextPublishedAt(null, status);

    // 生成 SEO 友好的 slug
    const slug = generateSlug(title);

    const result = await dbRun(
      env.FUXICUN_DB,
      "INSERT INTO articles (title, slug, content, excerpt, cover_image, category_id, author_id, status, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [title, slug, content, excerpt, cover_image || '', category_id || null, user.id, status, publishedAt]
    );

    // 清除文章列表缓存
    await clearArticlesCache(env);

    return successResponse(
      { id: result.meta.last_row_id, slug: slug, status: status, excerpt: excerpt, summary: excerpt, published_at: publishedAt },
      status === 'published' ? '发布成功' : (status === 'draft' ? '草稿已保存' : '提交成功，等待审核')
    );
  } catch (e) {
    console.error('用户创建文章失败:', e);
    return errorResponse('创建文章失败');
  }
}

// ==============================
// 用户更新自己的文章
// ==============================
async function updateUserArticle(request, env, id, user) {
  try {
    // 查询文章并验证所有权
    const article = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT * FROM articles WHERE id = ?',
      [id]
    );

    if (!article) {
      return errorResponse('文章不存在', 404);
    }

    // 只有作者本人可以修改自己的文章
    if (article.author_id !== user.id) {
      return errorResponse('无权限修改此文章', 403);
    }

    const body = await request.json();
    const { title, content, cover_image, category_id } = body;
    const excerpt = body.excerpt ? body.excerpt : (body.summary ?? body.excerpt ?? article.excerpt);
    // 未传/非法状态保持原状态；普通用户传 published 钳制为 pending
    const status = resolveArticleStatus(body.status, user.role, article.status);
    const publishedAt = nextPublishedAt(article, status);

    await dbRun(
      env.FUXICUN_DB,
      "UPDATE articles SET title = ?, content = ?, excerpt = ?, cover_image = ?, category_id = ?, status = ?, published_at = ?, updated_at = datetime('now') WHERE id = ?",
      [title || article.title, content || article.content, excerpt, cover_image ?? article.cover_image, category_id ?? article.category_id, status, publishedAt, id]
    );

    // 清除文章列表缓存
    await clearArticlesCache(env);

    return successResponse(
      { id: Number(id), status: status, excerpt: excerpt ?? '', summary: excerpt ?? '', published_at: publishedAt },
      '更新成功');
  } catch (e) {
    console.error('用户更新文章失败:', e);
    return errorResponse('更新文章失败');
  }
}

// ==============================
// 用户删除自己的文章
// ==============================
async function deleteUserArticle(request, env, id, user) {
  try {
    const article = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT * FROM articles WHERE id = ?',
      [id]
    );

    if (!article) {
      return errorResponse('文章不存在', 404);
    }

    // 只有作者本人可以删除自己的文章（不限角色，editor 删自己文章可用）
    if (article.author_id !== user.id) {
      return errorResponse('无权限删除此文章', 403);
    }

    // 级联删除评论和点赞（先删关联数据，再删文章）
    await dbRun(env.FUXICUN_DB, 'DELETE FROM comments WHERE article_id = ?', [id]);
    await dbRun(env.FUXICUN_DB, 'DELETE FROM likes WHERE article_id = ?', [id]);
    await dbRun(env.FUXICUN_DB, 'DELETE FROM articles WHERE id = ?', [id]);

    // 清除文章列表缓存
    await clearArticlesCache(env);

    return successResponse(null, '删除成功');
  } catch (e) {
    console.error('用户删除文章失败:', e);
    return errorResponse('删除文章失败');
  }
}

// ==============================
// 头像上传
// ==============================
async function uploadAvatar(request, env, user) {
  try {
    const formData = await request.formData();
    const file = formData.get('avatar');

    if (!file) {
      return errorResponse('请选择头像图片');
    }

    // 允许的图片类型
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (!allowedTypes.includes(file.type)) {
      return errorResponse('仅支持 JPG、PNG、WebP、GIF 格式图片');
    }

    // 头像最大 2MB
    if (file.size > 2 * 1024 * 1024) {
      return errorResponse('头像图片大小不能超过 2MB');
    }

    // 生成唯一文件名
    const ext = file.name.split('.').pop().toLowerCase();
    const key = 'avatars/' + user.id + '-' + Date.now() + '.' + ext;

    // 上传到 R2
    await env.FUXICUN_BUCKET.put(key, file.stream(), {
      httpMetadata: {
        contentType: file.type,
        cacheControl: 'public, max-age=31536000, immutable'
      }
    });

    // 头像访问 URL（使用 R2 自定义域名）
    const avatarUrl = 'https://www.fuxicun.top/cdn/' + key;

    // 更新用户头像
    await dbRun(
      env.FUXICUN_DB,
      "UPDATE users SET avatar = ?, updated_at = datetime('now') WHERE id = ?",
      [avatarUrl, user.id]
    );

    return successResponse({ avatar: avatarUrl }, '头像更新成功');
  } catch (e) {
    console.error('头像上传失败:', e);
    return errorResponse('头像上传失败');
  }
}

// ==============================
// 获取用户评论列表
// ==============================
async function getUserComments(request, env, userId) {
  const url = new URL(request.url);
  const page = parseInt(url.searchParams.get('page')) || 1;
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize')) || 10));
  const offset = (page - 1) * pageSize;

  // 统计总数
  const countResult = await dbQueryFirst(
    env.FUXICUN_DB,
    'SELECT COUNT(*) as count FROM comments WHERE user_id = ?',
    [userId]
  );

  // 查询评论列表，联表获取文章标题
  const comments = await dbQuery(
    env.FUXICUN_DB,
    `SELECT c.id, c.content, c.status, c.created_at, c.article_id, a.title AS article_title
     FROM comments c
     LEFT JOIN articles a ON c.article_id = a.id
     WHERE c.user_id = ?
     ORDER BY c.created_at DESC
     LIMIT ? OFFSET ?`,
    [userId, pageSize, offset]
  );

  return listResponse(comments.results || [], countResult?.count || 0, page, pageSize);
}

// ==============================
// 修改密码
// ==============================
async function changePassword(request, env, user) {
  try {
    const { old_password, new_password } = await request.json();

    if (!old_password || !new_password) {
      return errorResponse('请输入当前密码和新密码');
    }

    // 统一密码最小长度为 8 位
    if (new_password.length < 8) {
      return errorResponse('新密码长度不能少于8位');
    }

    // 验证旧密码
    const userRecord = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT password_hash FROM users WHERE id = ?',
      [user.id]
    );

    const valid = await verifyPassword(old_password, userRecord.password_hash);
    if (!valid) {
      return errorResponse('当前密码错误');
    }

    // 更新密码
    const newHash = await hashPassword(new_password);
    await dbRun(
      env.FUXICUN_DB,
      "UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?",
      [newHash, user.id]
    );

    return successResponse(null, '密码修改成功');
  } catch (e) {
    console.error('修改密码失败:', e);
    return errorResponse('修改失败');
  }
}
