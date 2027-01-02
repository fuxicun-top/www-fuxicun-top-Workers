// ========================================
// 文件说明：后台管理路由
// 文件路径：functions/api/routes/admin.js
// 功能：仪表盘、文章管理、评论管理、用户管理、分类管理、
//       轮播图管理、网站设置、媒体管理、操作日志、导航管理、自定义页面管理
// ========================================

import { successResponse, errorResponse, listResponse } from '../utils/response.js';
import { dbQuery, dbQueryFirst, dbRun } from '../utils/db.js';
import { requireAdmin, requireEditor } from '../middleware/auth.js';
import { generateSlug, sanitizeHtml, escapeHtml } from '../utils/helpers.js';
import { clearArticlesCache, clearNavCache, clearPageCache, clearConfigCache, clearCategoriesCache, clearBannersCache, clearCommentsCache, clearCommentPolicyCache, clearAllCommentPolicyCache, clearMediaCache } from '../utils/cache.js';
import { GALLERY_EXCLUDE_SQL, parseGalleryPinned } from '../utils/gallery.js';
import { sendMail, getMailConfig, isValidEmail, maskEmail, sanitizeFromName, buildPasswordResetMail } from '../utils/mail.js';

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

// 权限层级与自保：user < editor < admin
const ROLE_RANK = { user: 1, editor: 2, admin: 3 };
const ROLE_LABEL = { user: '普通用户', editor: '编辑者', admin: '管理员' };
async function countActiveAdmins(env) {
  const row = await dbQueryFirst(env.FUXICUN_DB,
    "SELECT COUNT(*) as count FROM users WHERE role = 'admin' AND status = 'active'");
  return row?.count || 0;
}
// 校验当前管理员本人密码（数据库导入/重置/重装等危险操作，与重装原有口径一致）
async function verifyCurrentAdminPassword(env, currentUser, password) {
  if (!password) return '请输入管理员密码确认';
  const me = await dbQueryFirst(env.FUXICUN_DB, 'SELECT password_hash FROM users WHERE id = ?', [currentUser.id]);
  if (!me || !me.password_hash) return '管理员账号异常';
  const { verifyPassword } = await import('../utils/hash.js');
  let valid = false;
  try { valid = await verifyPassword(password, me.password_hash); } catch (e) { valid = false; }
  return valid ? null : '管理员密码错误';
}
function isValidSlug(slug) {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(slug || ''));
}
function isValidLinkUrl(url) {
  const u = String(url || '').trim();
  if (!u || /[\s<>"'`\\]/.test(u)) return false;
  if (/^\/\//.test(u)) return false;
  if (/^(https?:\/\/|mailto:|tel:|#)/i.test(u)) return true;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return false;
  return true; // 站内相对路径
}
async function nextSortOrder(env, table) {
  const row = await dbQueryFirst(env.FUXICUN_DB, 'SELECT MAX(sort_order) as max_sort FROM ' + table);
  return (row && row.max_sort !== null && row.max_sort !== undefined ? row.max_sort : -1) + 1;
}

/**
 * 后台管理路由分发
 * 权限分层（2027-01-02 用户定版）：
 *   - admin-only：网站设置/网站内容管理、导航管理、自定义页面管理、数据库、API Key、管理员文档，
 *     以及用户改角色/启禁用/删除（超级管理员权限不下放）
 *   - editor-allowed：仪表盘、文章全管理（增删改查+上架下架）、评论管理、媒体管理、分类管理、轮播图、
 *     查看用户列表、为普通用户重置密码（只发绑定邮箱）、查看操作日志
 * @param {Request} request - 请求对象
 * @param {Object} env - Cloudflare 环境变量
 * @param {string} path - 请求路径
 * @param {string} method - HTTP 方法
 */
export async function handleAdmin(request, env, path, method) {
  // 管理员专属路由（网站设置、导航管理、自定义页面管理等；用户列表不在此列，见下方 isUserAdminOnly）
  const adminOnlyPaths = [
    '/admin/config',
    '/admin/mail-config',
    '/admin/mail-test',
    '/admin/homepage',
    '/admin/home-modules',
    '/admin/nav',
    '/admin/pages',
    '/admin/database',
    '/admin/page-articles',
    '/admin/page-sections',
    '/admin/gallery'
  ];
  // 用户列表/重置密码/日志编辑者可用；改角色/启禁用/删用户仍仅管理员
  const isUserAdminOnly = /^\/admin\/users\/\d+(\/(role|status))?$/.test(path) && method !== 'GET';
  const isAdminOnly = isUserAdminOnly || adminOnlyPaths.some(function(p) { return path.startsWith(p); });

  const auth = isAdminOnly
    ? await requireAdmin(request, env)
    : await requireEditor(request, env);
  if (auth.error) return auth.error;

  const user = auth.user;

  // === 仪表盘统计 ===
  if (path === '/admin/stats' && method === 'GET') {
    return await getStats(env);
  }
  if (path === '/admin/recent-articles' && method === 'GET') {
    return await getRecentArticles(env);
  }

  // === 用户管理（admin-only） ===
  if (path === '/admin/users' && method === 'GET') {
    return await getUsers(request, env);
  }
  if (path.match(/^\/admin\/users\/\d+\/role$/) && method === 'PUT') {
    return await updateUserRole(request, env, path, user);
  }
  if (path.match(/^\/admin\/users\/\d+\/status$/) && method === 'PUT') {
    return await updateUserStatus(request, env, path, user);
  }
  if (path.match(/^\/admin\/users\/\d+$/) && method === 'DELETE') {
    return await deleteUser(env, path, user);
  }
  // 重置用户密码（editor 仅普通用户且只发绑定邮箱；admin 可指定邮箱，见 adminResetPassword）
  if (path === '/admin/reset-user-password' && method === 'POST') {
    return await adminResetPassword(request, env, user);
  }

  // === 分类管理 ===
  if (path === '/admin/categories' && method === 'GET') {
    return await getCategories(env);
  }
  if (path === '/admin/categories' && method === 'POST') {
    return await createCategory(request, env, user);
  }
  // === 分类管理 - 批量更新排序 ===
  if (path === '/admin/categories/sort' && method === 'PUT') {
    return await sortCategories(request, env, user);
  }

  // === 分类管理 - 更新 ===
  if (path.match(/^\/admin\/categories\/\d+$/) && method === 'PUT') {
    return await updateCategory(request, env, path);
  }
  if (path.match(/^\/admin\/categories\/\d+$/) && method === 'DELETE') {
    return await deleteCategory(env, path);
  }

  // === 轮播图管理 ===
  if (path === '/admin/banners' && method === 'GET') {
    return await getBanners(env);
  }
  if (path === '/admin/banners' && method === 'POST') {
    return await createBanner(request, env, user);
  }
  // === 轮播图管理 - 批量更新排序 ===
  if (path === '/admin/banners/sort' && method === 'PUT') {
    return await sortBanners(request, env, user);
  }
  if (path.match(/^\/admin\/banners\/\d+$/) && method === 'PUT') {
    return await updateBanner(request, env, path);
  }
  if (path.match(/^\/admin\/banners\/\d+$/) && method === 'DELETE') {
    return await deleteBanner(env, path);
  }

  // === 网站设置（admin-only） ===
  if (path === '/admin/config' && method === 'GET') {
    return await getConfig(request, env);
  }
  if (path === '/admin/config' && method === 'PUT') {
    return await updateConfig(request, env, user);
  }

  // === 邮件发送配置（admin-only）：发件人存 DB，密钥只在 CF 环境变量 ===
  if (path === '/admin/mail-config' && method === 'GET') {
    return await getMailConfigAdmin(env, user);
  }
  if (path === '/admin/mail-config' && method === 'PUT') {
    return await updateMailConfigAdmin(request, env, user);
  }
  if (path === '/admin/mail-test' && method === 'POST') {
    return await sendMailTestAdmin(request, env, user);
  }

  // === 首页配置（admin-only，旧版兼容） ===
  if (path === '/admin/homepage' && method === 'GET') {
    return await getHomepageConfig(env);
  }
  if (path === '/admin/homepage' && method === 'PUT') {
    return await updateHomepageConfig(request, env);
  }

  // === 首页模块管理（admin-only） ===
  if (path === '/admin/home-modules' && method === 'GET') {
    return await getHomeModulesAdmin(env);
  }
  if (path === '/admin/home-modules' && method === 'POST') {
    return await createHomeModule(request, env);
  }
  if (path === '/admin/home-modules/sort' && method === 'PUT') {
    return await sortHomeModules(request, env);
  }
  if (path.match(/^\/admin\/home-modules\/\d+$/) && method === 'PUT') {
    return await updateHomeModule(request, env, path);
  }
  if (path.match(/^\/admin\/home-modules\/\d+$/) && method === 'DELETE') {
    return await deleteHomeModule(env, path);
  }

  // === 页面文章管理 ===
  if (path === '/admin/page-articles' && method === 'GET') {
    return await getPageArticlesAdmin(request, env);
  }
  if (path === '/admin/page-articles' && method === 'POST') {
    return await createPageArticle(request, env, user);
  }
  if (path.match(/^\/admin\/page-articles\/\d+$/) && method === 'DELETE') {
    return await deletePageArticle(env, path);
  }
  if (path.match(/^\/admin\/page-articles\/\d+\/mode$/) && method === 'PUT') {
    return await updateSinglePageArticleMode(request, env, path, user);
  }
  if (path === '/admin/page-articles/sort' && method === 'PUT') {
    return await sortPageArticles(request, env, user);
  }

  // === 页面板块管理 ===
  if (path === '/admin/page-sections' && method === 'GET') {
    return await getPageSectionsAdmin(request, env);
  }
  if (path === '/admin/page-sections' && method === 'POST') {
    return await createPageSection(request, env, user);
  }
  if (path.match(/^\/admin\/page-sections\/\d+$/) && method === 'PUT') {
    return await updatePageSection(request, env, path, user);
  }
  if (path.match(/^\/admin\/page-sections\/\d+$/) && method === 'DELETE') {
    return await deletePageSection(env, path);
  }

  // === 文章管理 ===
  if (path === '/admin/articles' && method === 'GET') {
    return await getArticles(request, env);
  }
  if (path === '/admin/articles' && method === 'POST') {
    return await createArticle(request, env, user);
  }
  // 文章详情（editor/admin，任意状态，供编辑页加载草稿；/admin/articles 不在 adminOnly 列表）
  if (path.match(/^\/admin\/articles\/\d+$/) && method === 'GET') {
    return await getArticleById(env, path);
  }
  if (path.match(/^\/admin\/articles\/\d+$/) && method === 'PUT') {
    return await updateArticle(request, env, path);
  }
  if (path.match(/^\/admin\/articles\/\d+$/) && method === 'DELETE') {
    return await deleteArticle(env, path);
  }
  if (path.match(/^\/admin\/articles\/\d+\/status$/) && method === 'PUT') {
    return await updateArticleStatus(request, env, path, user);
  }

  // === 评论管理 ===
  if (path === '/admin/comments' && method === 'GET') {
    return await getComments(request, env);
  }
  if (path.match(/^\/admin\/comments\/\d+\/status$/) && method === 'PUT') {
    return await updateCommentStatus(request, env, path, user);
  }
  if (path.match(/^\/admin\/comments\/\d+$/) && method === 'DELETE') {
    return await deleteComment(env, path, user);
  }

  // === 媒体管理 ===
  if (path === '/admin/media' && method === 'GET') {
    return await getMedia(request, env);
  }
  if (path.match(/^\/admin\/media\/\d+$/) && method === 'DELETE') {
    return await deleteMedia(env, path, user);
  }

  // === 画廊设置（admin-only） ===
  if (path === '/admin/gallery' && method === 'GET') {
    return await getGalleryConfig(env);
  }
  if (path === '/admin/gallery' && method === 'PUT') {
    return await updateGalleryConfig(request, env, user);
  }

  // === 操作日志 ===
  if (path === '/admin/logs' && method === 'GET') {
    return await getLogs(request, env);
  }

  // === 数据库管理 ===
  if (path === '/admin/database/export' && method === 'GET') {
    return await exportBackup(env);
  }
  if (path === '/admin/database/import' && method === 'POST') {
    return await importBackup(request, env, user);
  }
  if (path === '/admin/database/clear' && method === 'POST') {
    return await clearAllData(request, env, user);
  }
  if (path === '/admin/database/reinstall' && method === 'POST') {
    return await reinstallSite(request, env, user);
  }

  // === 导航管理（admin-only） ===
  if (path === '/admin/nav' && method === 'GET') {
    return await getNavItems(env);
  }
  if (path === '/admin/nav' && method === 'POST') {
    return await createNavItem(request, env, user);
  }
  if (path === '/admin/nav/sort' && method === 'PUT') {
    return await sortNavItems(request, env, user);
  }
  if (path.match(/^\/admin\/nav\/\d+$/) && method === 'PUT') {
    return await updateNavItem(request, env, path);
  }
  if (path.match(/^\/admin\/nav\/\d+$/) && method === 'DELETE') {
    return await deleteNavItem(env, path);
  }

  // === 自定义页面管理（admin-only） ===
  if (path === '/admin/pages' && method === 'GET') {
    return await getPages(env);
  }
  if (path === '/admin/pages' && method === 'POST') {
    return await createPage(request, env);
  }
  if (path.match(/^\/admin\/pages\/\d+$/) && method === 'PUT') {
    return await updatePage(request, env, path);
  }
  if (path.match(/^\/admin\/pages\/\d+$/) && method === 'DELETE') {
    return await deletePage(env, path);
  }

  return errorResponse('接口不存在', 404);
}

// ==============================
// 仪表盘 - 统计数据
// ==============================
async function getStats(env) {
  const users = await dbQueryFirst(env.FUXICUN_DB, 'SELECT COUNT(*) as count FROM users');
  const articles = await dbQueryFirst(env.FUXICUN_DB, 'SELECT COUNT(*) as count FROM articles');
  const comments = await dbQueryFirst(env.FUXICUN_DB, 'SELECT COUNT(*) as count FROM comments');
  const views = await dbQueryFirst(env.FUXICUN_DB, 'SELECT COALESCE(SUM(views), 0) as count FROM articles');
  const pendingArticles = await dbQueryFirst(env.FUXICUN_DB, "SELECT COUNT(*) as count FROM articles WHERE status = 'pending'");
  const pendingComments = await dbQueryFirst(env.FUXICUN_DB, "SELECT COUNT(*) as count FROM comments WHERE status = 'pending'");

  return successResponse({
    users: users?.count || 0,
    articles: articles?.count || 0,
    comments: comments?.count || 0,
    totalViews: views?.count || 0,
    pendingArticles: pendingArticles?.count || 0,
    pendingComments: pendingComments?.count || 0
  });
}

// ==============================
// 仪表盘 - 最近文章
// ==============================
async function getRecentArticles(env) {
  const articles = await dbQuery(
    env.FUXICUN_DB,
    'SELECT id, title, status, created_at FROM articles ORDER BY created_at DESC LIMIT 10'
  );
  return successResponse(articles.results || []);
}

// ==============================
// 用户管理 - 列表
// ==============================
async function getUsers(request, env) {
  const url = new URL(request.url);
  const page = parseInt(url.searchParams.get('page')) || 1;
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize')) || 20));
  const keyword = url.searchParams.get('keyword') || '';
  const role = url.searchParams.get('role') || '';
  const offset = (page - 1) * pageSize;

  let where = '1=1';
  let params = [];

  if (keyword) {
    where += ' AND (username LIKE ? OR phone LIKE ?)';
    params.push('%' + keyword + '%', '%' + keyword + '%');
  }
  if (role) {
    where += ' AND role = ?';
    params.push(role);
  }

  const countResult = await dbQueryFirst(
    env.FUXICUN_DB,
    'SELECT COUNT(*) as count FROM users WHERE ' + where,
    params
  );

  const users = await dbQuery(
    env.FUXICUN_DB,
    'SELECT id, username, display_name, phone, email, role, status, created_at FROM users WHERE ' + where + ' ORDER BY created_at DESC LIMIT ? OFFSET ?',
    [...params, pageSize, offset]
  );

  return listResponse(users.results || [], countResult?.count || 0, page, pageSize);
}

// ==============================
// 用户管理 - 修改角色
// ==============================
async function updateUserRole(request, env, path, currentUser) {
  try {
    const id = path.match(/\/admin\/users\/(\d+)\/role/)[1];
    const { role } = await request.json();

    if (!['user', 'editor', 'admin'].includes(role)) {
      return errorResponse('无效的角色');
    }
    const target = await dbQueryFirst(env.FUXICUN_DB, 'SELECT id, username, role, status FROM users WHERE id = ?', [id]);
    if (!target) return errorResponse('用户不存在', 404);
    if (target.role === role) return successResponse(null, '「' + target.username + '」已是' + ROLE_LABEL[role] + '，无需变更');
    // 自保：不能降级自己（防止把自己锁在后台外）
    if (parseInt(id, 10) === currentUser.id && ROLE_RANK[role] < ROLE_RANK[target.role]) {
      return errorResponse('不能降级自己的账号，如需变更请由另一位管理员操作', 403);
    }
    // 最后一个可用管理员不能被降级
    if (target.role === 'admin' && role !== 'admin' && target.status === 'active' && (await countActiveAdmins(env)) <= 1) {
      return errorResponse('不能降级最后一个管理员，请先提升另一位管理员', 403);
    }

    await dbRun(env.FUXICUN_DB, "UPDATE users SET role = ?, updated_at = datetime('now') WHERE id = ?", [role, id]);
    await writeAuditLog(env, currentUser.id, 'user_role_change', 'user', id,
      '将「' + target.username + '」角色由' + ROLE_LABEL[target.role] + '变更为' + ROLE_LABEL[role]);

    return successResponse(null, '已将「' + target.username + '」改为' + ROLE_LABEL[role]);
  } catch (e) {
    console.error('修改用户角色失败:', e);
    return errorResponse('修改角色失败: ' + e.message);
  }
}

// ==============================
// 用户管理 - 修改状态
// ==============================
async function updateUserStatus(request, env, path, currentUser) {
  try {
    const id = path.match(/\/admin\/users\/(\d+)\/status/)[1];
    const { status } = await request.json();

    if (!['active', 'disabled'].includes(status)) {
      return errorResponse('无效的状态');
    }
    const target = await dbQueryFirst(env.FUXICUN_DB, 'SELECT id, username, role, status FROM users WHERE id = ?', [id]);
    if (!target) return errorResponse('用户不存在', 404);
    if (status === 'disabled' && parseInt(id, 10) === currentUser.id) {
      return errorResponse('不能禁用自己的账号', 403);
    }
    if (status === 'disabled' && target.role === 'admin' && target.status === 'active' && (await countActiveAdmins(env)) <= 1) {
      return errorResponse('不能禁用最后一个管理员，请先提升另一位管理员', 403);
    }

    await dbRun(env.FUXICUN_DB, "UPDATE users SET status = ?, updated_at = datetime('now') WHERE id = ?", [status, id]);
    await writeAuditLog(env, currentUser.id, 'user_status_change', 'user', id,
      (status === 'disabled' ? '禁用' : '启用') + '用户「' + target.username + '」');

    return successResponse(null, '已' + (status === 'disabled' ? '禁用' : '启用') + '「' + target.username + '」');
  } catch (e) {
    console.error('修改用户状态失败:', e);
    return errorResponse('修改状态失败: ' + e.message);
  }
}

// ==============================
// 用户管理 - 删除用户
// ==============================
async function deleteUser(env, path, currentUser) {
  const id = path.match(/\/admin\/users\/(\d+)/)[1];

  // 不能删除自己
  if (parseInt(id) === currentUser.id) {
    return errorResponse('不能删除自己的账号');
  }

  const user = await dbQueryFirst(env.FUXICUN_DB, 'SELECT * FROM users WHERE id = ?', [id]);
  if (!user) {
    return errorResponse('用户不存在', 404);
  }

  // 不能删除最后一个管理员
  if (user.role === 'admin' && user.status === 'active' && (await countActiveAdmins(env)) <= 1) {
    return errorResponse('不能删除最后一个管理员', 403);
  }

  // 级联删除用户相关数据（先删文章的评论和点赞，再删文章，最后删用户）
  const userArticles = await dbQuery(env.FUXICUN_DB, 'SELECT id FROM articles WHERE author_id = ?', [id]);
  for (const article of (userArticles.results || [])) {
    await dbRun(env.FUXICUN_DB, 'DELETE FROM comments WHERE article_id = ?', [article.id]);
    await dbRun(env.FUXICUN_DB, 'DELETE FROM likes WHERE article_id = ?', [article.id]);
  }
  await dbRun(env.FUXICUN_DB, 'DELETE FROM articles WHERE author_id = ?', [id]);
  await dbRun(env.FUXICUN_DB, 'DELETE FROM comments WHERE user_id = ?', [id]);
  await dbRun(env.FUXICUN_DB, 'DELETE FROM likes WHERE user_id = ?', [id]);
  await dbRun(env.FUXICUN_DB, 'DELETE FROM sessions WHERE user_id = ?', [id]);
  await dbRun(env.FUXICUN_DB, 'DELETE FROM users WHERE id = ?', [id]);

  // 写入操作日志
  await writeAuditLog(env, currentUser.id, 'user_delete', 'user', id, '删除用户: ' + user.username);

  return successResponse(null, '用户删除成功');
}

// ==============================
// 分类管理 - 列表
// ==============================
async function getCategories(env) {
  const categories = await dbQuery(
    env.FUXICUN_DB,
    'SELECT c.*, (SELECT COUNT(*) FROM articles WHERE category_id = c.id) as article_count FROM categories c ORDER BY sort_order'
  );
  return successResponse(categories.results || []);
}

// ==============================
// 分类管理 - 创建
// ==============================
async function createCategory(request, env, user) {
  const { name, slug, description, sort_order } = await request.json();

  if (!name || !String(name).trim() || !slug || !String(slug).trim()) {
    return errorResponse('名称和别名为必填项');
  }
  if (!isValidSlug(String(slug).trim())) {
    return errorResponse('别名（slug）只能用小写字母、数字和连字符，如 village-news');
  }

  // 检查唯一性
  const dupName = await dbQueryFirst(env.FUXICUN_DB, 'SELECT id FROM categories WHERE name = ?', [String(name).trim()]);
  if (dupName) return errorResponse('分类名称已存在，请更换名称', 409);
  const dupSlug = await dbQueryFirst(env.FUXICUN_DB, 'SELECT id FROM categories WHERE slug = ?', [String(slug).trim()]);
  if (dupSlug) return errorResponse('分类别名（slug）已存在，请更换别名', 409);

  // 未填排序默认排到末尾，不窜到第一
  const sortOrder = (sort_order === undefined || sort_order === null || sort_order === '')
    ? await nextSortOrder(env, 'categories') : parseInt(sort_order, 10) || 0;
  await dbRun(
    env.FUXICUN_DB,
    'INSERT INTO categories (name, slug, description, sort_order) VALUES (?, ?, ?, ?)',
    [String(name).trim(), String(slug).trim(), description || '', sortOrder]
  );

  // 写入操作日志
  await writeAuditLog(env, user.id, 'category_create', 'category', null, '创建分类: ' + name);
  await clearCategoriesCache(env);

  return successResponse(null, '分类创建成功');
}

// ==============================
// 分类管理 - 更新
// ==============================
async function updateCategory(request, env, path) {
  const id = path.match(/\/admin\/categories\/(\d+)/)[1];
  const { name, slug, description, sort_order } = await request.json();

  if (!name || !String(name).trim() || !slug || !String(slug).trim()) {
    return errorResponse('名称和别名为必填项，不能清空');
  }
  if (!isValidSlug(String(slug).trim())) {
    return errorResponse('别名（slug）只能用小写字母、数字和连字符，如 village-news');
  }
  const existingCat = await dbQueryFirst(env.FUXICUN_DB, 'SELECT sort_order FROM categories WHERE id = ?', [id]);
  if (!existingCat) return errorResponse('分类不存在', 404);
  const dupName2 = await dbQueryFirst(env.FUXICUN_DB, 'SELECT id FROM categories WHERE name = ? AND id != ?', [String(name).trim(), id]);
  if (dupName2) return errorResponse('分类名称已存在，请更换名称', 409);
  const dupSlug2 = await dbQueryFirst(env.FUXICUN_DB, 'SELECT id FROM categories WHERE slug = ? AND id != ?', [String(slug).trim(), id]);
  if (dupSlug2) return errorResponse('分类别名（slug）已存在，请更换别名', 409);
  const sortOrder = (sort_order === undefined || sort_order === null || sort_order === '')
    ? existingCat.sort_order : parseInt(sort_order, 10) || 0;

  await dbRun(
    env.FUXICUN_DB,
    'UPDATE categories SET name = ?, slug = ?, description = ?, sort_order = ? WHERE id = ?',
    [String(name).trim(), String(slug).trim(), description || '', sortOrder, id]
  );

  // 清除文章列表缓存（分类变更可能影响文章显示）
  await clearArticlesCache(env);
  await clearCategoriesCache(env);

  return successResponse(null, '分类更新成功');
}

// ==============================
// 分类管理 - 批量更新排序
// 接收格式：[{ id: 1, sort_order: 0 }, { id: 2, sort_order: 1 }, ...]
// ==============================
async function sortCategories(request, env, user) {
  try {
    const { items } = await request.json();
    if (!Array.isArray(items) || items.length === 0) {
      return errorResponse('排序数据格式无效');
    }

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item.id || item.sort_order === undefined) continue;
      await dbRun(
        env.FUXICUN_DB,
        'UPDATE categories SET sort_order = ? WHERE id = ?',
        [item.sort_order, item.id]
      );
    }

    await clearArticlesCache(env);
    await clearCategoriesCache(env);

    await writeAuditLog(env, user.id, 'category_sort', 'category', null, '更新分类排序');

    return successResponse(null, '排序更新成功');
  } catch (e) {
    return errorResponse('排序更新失败: ' + e.message);
  }
}

// ==============================
// 分类管理 - 删除
// ==============================
async function deleteCategory(env, path) {
  const id = path.match(/\/admin\/categories\/(\d+)/)[1];

  // 检查分类下是否有文章
  const articles = await dbQueryFirst(
    env.FUXICUN_DB,
    'SELECT COUNT(*) as count FROM articles WHERE category_id = ?',
    [id]
  );

  if (articles?.count > 0) {
    return errorResponse('该分类下有 ' + articles.count + ' 篇文章，无法删除');
  }

  await dbRun(env.FUXICUN_DB, 'DELETE FROM categories WHERE id = ?', [id]);
  await clearArticlesCache(env);
  await clearCategoriesCache(env);

  return successResponse(null, '分类删除成功');
}

// ==============================
// 轮播图管理 - 列表
// ==============================
async function getBanners(env) {
  const banners = await dbQuery(
    env.FUXICUN_DB,
    'SELECT * FROM banners ORDER BY sort_order'
  );
  return successResponse(banners.results || []);
}

// ==============================
// 轮播图管理 - 创建
// ==============================
async function createBanner(request, env, user) {
  const { title, subtitle, image_url, link_url, sort_order, status } = await request.json();

  if (!title || !String(title).trim() || !image_url || !String(image_url).trim()) {
    return errorResponse('标题和图片为必填项');
  }
  if (link_url && !isValidLinkUrl(link_url)) return errorResponse('跳转链接不合法，请填站内路径或 http(s) 链接');

  // 未填排序默认排末尾；排序基数与首页轮播入口统一为从 0 递增的整表序号
  const sortOrder = (sort_order === undefined || sort_order === null || sort_order === '')
    ? await nextSortOrder(env, 'banners') : parseInt(sort_order, 10) || 0;
  const result = await dbRun(
    env.FUXICUN_DB,
    'INSERT INTO banners (title, subtitle, image_url, link_url, sort_order, status) VALUES (?, ?, ?, ?, ?, ?)',
    [String(title).trim(), subtitle || '', String(image_url).trim(), link_url || '', sortOrder, status === 'inactive' ? 'inactive' : 'active']
  );

  await writeAuditLog(env, user.id, 'banner_create', 'banner', null, '创建轮播图: ' + title);
  await clearBannersCache(env);

  return successResponse({ id: result.meta.last_row_id }, '轮播图创建成功');
}

// ==============================
// 轮播图管理 - 批量更新排序
// 接收格式：[{ id: 1, sort_order: 0 }, { id: 2, sort_order: 1 }, ...]
// ==============================
async function sortBanners(request, env, user) {
  try {
    const { items } = await request.json();
    if (!Array.isArray(items) || items.length === 0) {
      return errorResponse('排序数据格式无效');
    }

    // 逐条更新排序值
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item.id || item.sort_order === undefined) continue;
      await dbRun(
        env.FUXICUN_DB,
        'UPDATE banners SET sort_order = ? WHERE id = ?',
        [item.sort_order, item.id]
      );
    }

    await writeAuditLog(env, user.id, 'banner_sort', 'banner', null, '更新轮播图排序');
    await clearBannersCache(env);

    return successResponse(null, '排序更新成功');
  } catch (e) {
    return errorResponse('排序更新失败: ' + e.message);
  }
}

// ==============================
// 轮播图管理 - 更新
// ==============================
async function updateBanner(request, env, path) {
  const id = path.match(/\/admin\/banners\/(\d+)/)[1];
  const { title, subtitle, image_url, link_url, sort_order, status } = await request.json();

  if (!title || !String(title).trim() || !image_url || !String(image_url).trim()) {
    return errorResponse('标题和图片为必填项，不能清空');
  }
  if (link_url && !isValidLinkUrl(link_url)) return errorResponse('跳转链接不合法，请填站内路径或 http(s) 链接');
  const existingBanner = await dbQueryFirst(env.FUXICUN_DB, 'SELECT sort_order, status FROM banners WHERE id = ?', [id]);
  if (!existingBanner) return errorResponse('轮播图不存在', 404);
  const sortOrder = (sort_order === undefined || sort_order === null || sort_order === '')
    ? existingBanner.sort_order : parseInt(sort_order, 10) || 0;

  await dbRun(
    env.FUXICUN_DB,
    'UPDATE banners SET title = ?, subtitle = ?, image_url = ?, link_url = ?, sort_order = ?, status = ? WHERE id = ?',
    [String(title).trim(), subtitle || '', String(image_url).trim(), link_url || '', sortOrder,
     status === 'inactive' ? 'inactive' : (status === 'active' ? 'active' : existingBanner.status), id]
  );

  await clearBannersCache(env);

  return successResponse(null, '轮播图更新成功');
}

// ==============================
// 轮播图管理 - 删除
// ==============================
async function deleteBanner(env, path) {
  const id = path.match(/\/admin\/banners\/(\d+)/)[1];
  await dbRun(env.FUXICUN_DB, 'DELETE FROM banners WHERE id = ?', [id]);
  await clearBannersCache(env);
  return successResponse(null, '轮播图删除成功');
}

// ==============================
// 网站设置 - 读取
// ==============================
async function getConfig(request, env) {
  const configs = await dbQuery(env.FUXICUN_DB, 'SELECT key, value FROM site_config');
  const result = {};
  (configs.results || []).forEach(function(c) {
    result[c.key] = c.value;
  });
  // yl预览公告隔离键：yl后台读yl专属公告（含链接），正式后台读正式公告；内部键不外露
  if (new URL(request.url).hostname === 'yl.fuxicun.top') {
    ['enabled','text','link'].forEach(function(k){
      if (result['announcement_yl_'+k] !== undefined) result['announcement_'+k] = result['announcement_yl_'+k];
    });
  }
  delete result.announcement_yl_enabled; delete result.announcement_yl_text; delete result.announcement_yl_link;
  // yl预览API文档覆盖隔离键：yl后台读yl专属覆盖，正式读正式覆盖；内部键不外露
  if (new URL(request.url).hostname === 'yl.fuxicun.top' && result.api_docs_overrides_yl !== undefined) result.api_docs_overrides = result.api_docs_overrides_yl;
  delete result.api_docs_overrides_yl;
  // yl违禁词隔离键：yl后台读yl专属词库，正式读正式词库；内部键不外露
  if (new URL(request.url).hostname === 'yl.fuxicun.top' && result.sensitive_words_yl !== undefined) result.sensitive_words = result.sensitive_words_yl;
  delete result.sensitive_words_yl;
  // KV缓存域名隔离：yl后台显示yl专属开关（默认关且运行时强制不启用），正式显示正式开关
  if (new URL(request.url).hostname === 'yl.fuxicun.top') result.cache_enabled = result.cache_enabled_yl !== undefined ? result.cache_enabled_yl : 'false';
  delete result.cache_enabled_yl;
  return successResponse(result);
}

// ==============================
// 网站设置 - 更新
// ==============================
async function updateConfig(request, env, user) {
  const ALLOWED_CONFIG_KEYS = [
    'site_name', 'site_description', 'site_keywords',
    'contact_email', 'contact_phone', 'contact_address',
    'icp_number', 'copyright_text', 'footer_text',
    'theme_primary_color', 'theme_primary_light', 'theme_primary_bg',
    'theme_secondary_color', 'theme_memorial_dates', 'theme_memorial_mode',
    'theme_memorial_banner_enabled',
    'home_featured', 'home_news',
    'rate_limit_exempt_ips',
    'comment_policy', 'comment_review', 'like_policy', 'sensitive_words', 'sensitive_words_yl',
    'cache_enabled', 'cache_enabled_yl',
    'site_title','site_subtitle','logo_text','home_hero_title','home_hero_subtitle','home_intro','announcement_enabled','announcement_text','announcement_link','announcement_yl_enabled','announcement_yl_text','announcement_yl_link','search_hot_words','footer_links','footer_community_links','privacy_content','terms_content','api_docs_public_intro','api_docs_public_quickstart','api_docs_user_intro','api_docs_user_quickstart','api_docs_admin_intro','api_docs_admin_quickstart','api_docs_overrides','api_docs_overrides_yl'
  ];

  const data = await request.json();
  // yl预览与正式共用数据库：yl保存公告改写yl专属隔离键（含链接），前台yl生效、正式不受影响；不再剥离
  if (new URL(request.url).hostname === 'yl.fuxicun.top') {
    ['enabled','text','link'].forEach(function(k){
      if (data['announcement_'+k] !== undefined) { data['announcement_yl_'+k] = data['announcement_'+k]; delete data['announcement_'+k]; }
    });
    if (data.api_docs_overrides !== undefined) { data.api_docs_overrides_yl = data.api_docs_overrides; delete data.api_docs_overrides; }
    // yl保存缓存开关只写yl隔离键，绝不关闭正式KV；运行时yl强制不启用
    if (data.cache_enabled !== undefined) { data.cache_enabled_yl = 'false'; delete data.cache_enabled; }
    if (data.sensitive_words !== undefined) { data.sensitive_words_yl = data.sensitive_words; delete data.sensitive_words; }
  } else {
    delete data.announcement_yl_enabled; delete data.announcement_yl_text; delete data.announcement_yl_link;
    delete data.api_docs_overrides_yl; delete data.cache_enabled_yl; delete data.sensitive_words_yl;
  }
  // API文档覆盖校验：JSON对象，三套分类，单项说明上限20000字
  for (const ok of ['api_docs_overrides','api_docs_overrides_yl']) {
    if (data[ok] === undefined) continue;
    let parsed; try { parsed = JSON.parse(String(data[ok])); } catch (e) { return errorResponse('API文档内容格式错误'); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return errorResponse('API文档内容格式错误');
    for (const suite of Object.keys(parsed)) {
      if (!['public','user','admin'].includes(suite) || !parsed[suite] || typeof parsed[suite] !== 'object') return errorResponse('API文档内容分类错误');
      for (const v of Object.values(parsed[suite])) if (typeof v !== 'string' || v.length > 20000) return errorResponse('API文档单项说明过长或格式错误');
    }
    data[ok] = JSON.stringify(parsed);
  }

  // 查询当前配置值，用于对比变化
  const currentConfig = {};
  try {
    const rows = await dbQuery(env.FUXICUN_DB, "SELECT key, value FROM site_config");
    if (rows.results) {
      rows.results.forEach(row => { currentConfig[row.key] = row.value; });
    }
  } catch (e) { /* 忽略查询失败 */ }

  const changedKeys = [];
  const changedDetails = [];

  for (const [key, value] of Object.entries(data)) {
    if (!ALLOWED_CONFIG_KEYS.includes(key)) continue;
    let strValue = String(value).substring(0, ['api_docs_overrides','api_docs_overrides_yl'].includes(key) ? 500000 : (['privacy_content','terms_content'].includes(key) ? 60000 : 10000));
    // 纪念日清单校验：必须是条目数组，逐条清洗，防止脏数据让前台黑白判断失效
    if (key === 'theme_memorial_dates') {
      let list;
      try { list = JSON.parse(strValue); } catch (e) { return errorResponse('纪念日数据格式错误'); }
      if (!Array.isArray(list) || list.length > 50) return errorResponse('纪念日条目过多或格式错误');
      const cleaned = [];
      for (const item of list) {
        if (typeof item === 'string') {
          if (/^\d{4}-\d{2}-\d{2}$/.test(item)) cleaned.push({ name: '纪念日', type: 'date', date: item, enabled: true });
          continue;
        }
        if (!item || typeof item !== 'object') continue;
        const name = String(item.name || '纪念日').substring(0, 50);
        const enabled = item.enabled !== false;
        if (item.type === 'lunar') {
          // 农历自动换算：只存农历月/日；旧条目只有 lunar 文案时解析迁移，
          // 旧预置 dates 不再保存。勾选状态原样保留。
          let lm = parseInt(item.lunarMonth, 10);
          let ld = parseInt(item.lunarDay, 10);
          if (!(lm >= 1 && lm <= 12 && ld >= 1 && ld <= 30)) {
            const cnMap = { '正':1,'一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10,'冬':11,'腊':12 };
            const dMap = { '一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10,'十一':11,'十二':12,'十三':13,'十四':14,'十五':15,'十六':16,'十七':17,'十八':18,'十九':19,'二十':20,'廿一':21,'二十一':21,'廿二':22,'二十二':22,'廿三':23,'二十三':23,'廿四':24,'二十四':24,'廿五':25,'二十五':25,'廿六':26,'二十六':26,'廿七':27,'二十七':27,'廿八':28,'二十八':28,'廿九':29,'二十九':29,'三十':30 };
            const mm = String(item.lunar || '').match(/^(?:闰)?(.+?)月(初?[一二三四五六七八九十]+|\d+)$/);
            if (mm) {
              lm = mm[1] === '十一' ? 11 : mm[1] === '十二' ? 12 : cnMap[mm[1]];
              const ds = mm[2].replace(/^初/, '');
              ld = /^\d+$/.test(ds) ? parseInt(ds, 10) : dMap[ds];
            }
          }
          if (lm >= 1 && lm <= 12 && ld >= 1 && ld <= 30) {
            cleaned.push({ name, type: 'lunar', lunar: String(item.lunar || '').substring(0, 10), lunarMonth: lm, lunarDay: ld, enabled, builtin: !!item.builtin, note: String(item.note || '').substring(0, 100) });
          }
        } else if (item.type === 'qingming') {
          cleaned.push({ name, type: 'qingming', enabled, builtin: !!item.builtin, note: String(item.note || '').substring(0, 100) });
        } else if (item.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(String(item.date || ''))) {
          cleaned.push({ name, type: 'date', date: item.date, enabled, builtin: !!item.builtin, note: String(item.note || '').substring(0, 100) });
        } else {
          const month = parseInt(item.month, 10);
          const day = parseInt(item.day, 10);
          if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            cleaned.push({ name, type: 'annual', month, day, enabled, builtin: !!item.builtin, note: String(item.note || '').substring(0, 100) });
          }
        }
      }
      strValue = JSON.stringify(cleaned);
    }


    // 公告头条开关清洗：归一化为 true/false（内容取纪念日条目名称+说明，无单独文案）
    if (key === 'theme_memorial_banner_enabled') {
      strValue = strValue === 'false' ? 'false' : 'true';
    }

    // 对比新旧值，只记录真正变化的
    const oldValue = currentConfig[key] || '';
    if (oldValue !== strValue) {
      changedKeys.push(key);
      changedDetails.push({ key, old: oldValue, new: strValue });
    }

    await dbRun(
      env.FUXICUN_DB,
      "INSERT INTO site_config (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      [key, strValue]
    );
  }

  // 同步正式 cache_enabled 到 KV（yl已在上方改写隔离键，不会走到这里）
  if (data.cache_enabled !== undefined && env.FUXICUN_KV) {
    try { await env.FUXICUN_KV.put('setting:cache_enabled', String(data.cache_enabled)); } catch (e) {}
  }

  // 清除配置缓存
  await clearConfigCache(env);

  // 全局评论策略变更时，清除所有文章的评论策略缓存
  if (data.comment_policy !== undefined) {
    await clearAllCommentPolicyCache(env);
  }

  // 记录详细日志：列出实际修改的配置项及变化
  const KEY_NAMES = {
    'site_name': '网站名称', 'site_description': '网站描述', 'site_keywords': '关键词',
    'contact_email': '联系邮箱', 'contact_phone': '联系电话', 'contact_address': '联系地址',
    'icp_number': 'ICP备案号', 'copyright_text': '版权信息', 'footer_text': '页脚文本',
    'theme_primary_color': '主题色', 'theme_primary_light': '主题浅色', 'theme_primary_bg': '主题背景色',
    'theme_secondary_color': '次要色', 'theme_memorial_dates': '纪念日', 'theme_memorial_mode': '纪念模式',
    'theme_memorial_banner_enabled': '黑白公告头条开关',
    'home_featured': '首页推荐', 'home_news': '首页新闻',
    'rate_limit_exempt_ips': '限流豁免IP',
    'comment_policy': '评论策略', 'comment_review': '评论审核', 'like_policy': '点赞策略', 'sensitive_words': '敏感词', 'sensitive_words_yl': '敏感词(yl)',
    'cache_enabled': '缓存开关'
  };

  if (changedDetails.length === 0) {
    await writeAuditLog(env, user.id, 'config_update', 'config', null, '保存设置（无变更）');
  } else {
    // 截断过长的值用于显示
    function truncate(str, max) {
      if (!str) return '(空)';
      return str.length > max ? str.substring(0, max) + '...' : str;
    }

    const logLines = changedDetails.map(d => {
      const name = KEY_NAMES[d.key] || d.key;
      const oldVal = truncate(d.old, 30);
      const newVal = truncate(d.new, 30);
      return name + '：' + oldVal + ' → ' + newVal;
    });
    const logDetail = '修改了 ' + changedDetails.length + ' 项配置：\n' + logLines.join('\n');
    await writeAuditLog(env, user.id, 'config_update', 'config', null, logDetail);
  }

  return successResponse(null, '设置保存成功');
}

// ==============================
// 邮件发送配置（admin-only）
// 发件人名称/邮箱存 site_config（mail_from_name/mail_from_email），
// 优先于环境变量 EMAIL_FROM，留空用环境变量默认。
// API 密钥只放 Cloudflare 环境变量/密钥，不存数据库、不回显，只报状态。
// ==============================
async function getMailConfigAdmin(env, user) {
  const config = await getMailConfig(env);
  const me = await dbQueryFirst(env.FUXICUN_DB, 'SELECT email FROM users WHERE id = ?', [user.id]);
  return successResponse({
    from_name: config.dbFromName || '',
    from_email: config.dbFromEmail || '',
    env_from_email: config.envFromEmail || '',
    effective_from: config.from,
    api_key_configured: config.apiKeyConfigured,
    admin_email_hint: me && me.email ? maskEmail(me.email) : ''
  });
}

async function updateMailConfigAdmin(request, env, user) {
  const data = await request.json();
  const fromName = sanitizeFromName(data.from_name || '');
  const fromEmail = String(data.from_email || '').trim();
  if (fromEmail && !isValidEmail(fromEmail)) {
    return errorResponse('发件邮箱格式不正确（留空则使用环境变量 EMAIL_FROM 默认值）');
  }
  for (const [key, value] of [['mail_from_name', fromName], ['mail_from_email', fromEmail]]) {
    await dbRun(
      env.FUXICUN_DB,
      "INSERT INTO site_config (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      [key, value]
    );
  }
  await clearConfigCache(env);
  const config = await getMailConfig(env);
  await writeAuditLog(env, user.id, 'mail_config_update', 'config', null,
    '修改邮件发送配置：发件人=' + config.from + (fromEmail ? '（数据库配置）' : '（留空，用环境变量默认）'));
  return successResponse({
    from_name: fromName,
    from_email: fromEmail,
    effective_from: config.from,
    api_key_configured: config.apiKeyConfigured
  }, '邮件发送配置保存成功');
}

async function sendMailTestAdmin(request, env, user) {
  const data = await request.json().catch(function () { return {}; });
  let recipient = String((data && data.email) || '').trim();
  if (!recipient) {
    const me = await dbQueryFirst(env.FUXICUN_DB, 'SELECT email FROM users WHERE id = ?', [user.id]);
    recipient = me && me.email ? me.email.trim() : '';
    if (!recipient) {
      return errorResponse('管理员账号未绑定邮箱，请填写测试收件邮箱');
    }
  }
  if (!isValidEmail(recipient)) {
    return errorResponse('测试收件邮箱格式不正确');
  }
  const nowText = new Date().toISOString();
  try {
    const sent = await sendMail(env, {
      to: recipient,
      subject: '福溪村官网 - 邮件发送测试',
      html: '<p>这是福溪村官网后台的邮件发送测试（' + nowText + ' UTC）。</p>' +
        '<p>收到此邮件说明发信配置正常，找回/重置密码邮件可正常发送。</p>'
    });
    await writeAuditLog(env, user.id, 'mail_test_send', 'config', null,
      '发送测试邮件到 ' + maskEmail(recipient) + ' 成功（服务商受理编号 ' + sent.id + '，发件人 ' + sent.from + '）');
    return successResponse(
      { mail_id: sent.id, from: sent.from, email_hint: maskEmail(recipient) },
      '测试邮件已发送到 ' + maskEmail(recipient) + '（服务商已受理，编号 ' + sent.id + '），请查收收件箱（含垃圾箱）'
    );
  } catch (e) {
    await writeAuditLog(env, user.id, 'mail_test_send', 'config', null,
      '发送测试邮件到 ' + maskEmail(recipient) + ' 失败：' + e.message);
    return errorResponse('测试邮件发送失败：' + e.message, 502);
  }
}

// ==============================
// 文章管理 - 列表
// ==============================
async function getArticles(request, env) {
  const url = new URL(request.url);
  const page = parseInt(url.searchParams.get('page')) || 1;
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize')) || 20));
  const status = url.searchParams.get('status') || '';
  const keyword = url.searchParams.get('keyword') || '';
  const offset = (page - 1) * pageSize;

  let where = '1=1';
  let params = [];

  if (status) {
    where += ' AND a.status = ?';
    params.push(status);
  }
  if (keyword) {
    where += ' AND a.title LIKE ?';
    params.push('%' + keyword + '%');
  }

  const countResult = await dbQueryFirst(
    env.FUXICUN_DB,
    'SELECT COUNT(*) as count FROM articles a WHERE ' + where,
    params
  );

  const articles = await dbQuery(
    env.FUXICUN_DB,
    'SELECT a.*, u.username as author_name, c.name as category_name FROM articles a LEFT JOIN users u ON a.author_id = u.id LEFT JOIN categories c ON a.category_id = c.id WHERE ' + where + ' ORDER BY a.created_at DESC LIMIT ? OFFSET ?',
    [...params, pageSize, offset]
  );

  const list = (articles.results || []).map(withSummary);
  return listResponse(list, countResult?.count || 0, page, pageSize);
}

// ==============================
// 文章管理 - 详情（editor/admin，任意状态）
// ==============================
async function getArticleById(env, path) {
  const id = path.match(/\/admin\/articles\/(\d+)/)[1];
  const article = await dbQueryFirst(
    env.FUXICUN_DB,
    'SELECT a.*, u.username as author_name, c.name as category_name, c.slug as category_slug FROM articles a LEFT JOIN users u ON a.author_id = u.id LEFT JOIN categories c ON a.category_id = c.id WHERE a.id = ?',
    [id]
  );
  if (!article) {
    return errorResponse('文章不存在', 404);
  }
  article.content = sanitizeHtml(article.content);
  return successResponse(withSummary(article));
}

// ==============================
// 文章管理 - 创建（管理员直接发布）
// ==============================
async function createArticle(request, env, user) {
  const body = await request.json();
  const { title, content, cover_image, category_id, is_top } = body;
  const excerpt = body.excerpt ? body.excerpt : (body.summary ?? body.excerpt ?? '');

  if (!title || !content) {
    return errorResponse('标题和内容为必填项');
  }

  // editor/admin 可选 draft/pending/published/rejected，未传/非法钳制为默认 published
  const articleStatus = resolveArticleStatus(body.status, user.role, 'published');
  const publishedAt = nextPublishedAt(null, articleStatus);
  const topValue = is_top ? 1 : 0;

  // 使用公共 slug 生成函数
  const slug = generateSlug(title);

  const result = await dbRun(
    env.FUXICUN_DB,
    "INSERT INTO articles (title, slug, content, excerpt, cover_image, category_id, author_id, status, is_top, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [title, slug, sanitizeHtml(content), excerpt, cover_image || '', category_id || null, user.id, articleStatus, topValue, publishedAt]
  );

  // 清除文章列表缓存
  await clearArticlesCache(env);

  // 写入操作日志
  await writeAuditLog(env, user.id, 'article_create', 'article', result.meta.last_row_id, '创建文章: ' + title);

  return successResponse(
    { id: result.meta.last_row_id, slug: slug, status: articleStatus, excerpt: excerpt, summary: excerpt, published_at: publishedAt },
    '文章创建成功');
}

// ==============================
// 文章管理 - 更新
// ==============================
async function updateArticle(request, env, path) {
  const id = path.match(/\/admin\/articles\/(\d+)/)[1];
  const body = await request.json();
  const { title, content, cover_image, category_id, is_top } = body;

  const article = await dbQueryFirst(env.FUXICUN_DB, 'SELECT * FROM articles WHERE id = ?', [id]);
  if (!article) {
    return errorResponse('文章不存在', 404);
  }

  const excerpt = body.excerpt ? body.excerpt : (body.summary ?? body.excerpt ?? article.excerpt);
  // 支持改 status（保存草稿/发布）；未传/非法保持原状态。
  // 转入 published 或 published_at 为空时刷新发布时间，下线/转草稿保留原 published_at
  const status = resolveArticleStatus(body.status, 'admin', article.status);
  const publishedAt = nextPublishedAt(article, status);
  const topValue = is_top !== undefined ? (is_top ? 1 : 0) : article.is_top;

  await dbRun(
    env.FUXICUN_DB,
    "UPDATE articles SET title = ?, content = ?, excerpt = ?, cover_image = ?, category_id = ?, is_top = ?, status = ?, published_at = ?, updated_at = datetime('now') WHERE id = ?",
    [title || article.title, content ? sanitizeHtml(content) : article.content, excerpt, cover_image ?? article.cover_image, category_id ?? article.category_id, topValue, status, publishedAt, id]
  );

  await clearArticlesCache(env);

  await writeAuditLog(env, null, 'article_update', 'article', id, '更新文章: ' + (title || article.title));

  return successResponse(
    { id: Number(id), status: status, excerpt: excerpt ?? '', summary: excerpt ?? '', published_at: publishedAt },
    '文章更新成功');
}

// ==============================
// 文章管理 - 删除（级联删除评论和点赞）
// ==============================
async function deleteArticle(env, path) {
  const id = path.match(/\/admin\/articles\/(\d+)/)[1];

  const article = await dbQueryFirst(env.FUXICUN_DB, 'SELECT title FROM articles WHERE id = ?', [id]);
  if (!article) {
    return errorResponse('文章不存在', 404);
  }

  await dbRun(env.FUXICUN_DB, 'DELETE FROM comments WHERE article_id = ?', [id]);
  await dbRun(env.FUXICUN_DB, 'DELETE FROM likes WHERE article_id = ?', [id]);
  await dbRun(env.FUXICUN_DB, 'DELETE FROM articles WHERE id = ?', [id]);

  await clearArticlesCache(env);

  await writeAuditLog(env, null, 'article_delete', 'article', id, '删除文章: ' + article.title);

  return successResponse(null, '文章删除成功');
}

// ==============================
// 文章管理 - 更新状态（审核）
// ==============================
async function updateArticleStatus(request, env, path, user) {
  const id = path.match(/\/admin\/articles\/(\d+)\/status/)[1];
  const { status } = await request.json();

  if (!['draft', 'pending', 'published', 'rejected'].includes(status)) {
    return errorResponse('无效的状态');
  }

  const article = await dbQueryFirst(env.FUXICUN_DB, 'SELECT * FROM articles WHERE id = ?', [id]);
  if (!article) {
    return errorResponse('文章不存在', 404);
  }
  // 转入 published 或 published_at 为空时刷新发布时间；已发布重复设 published 不刷新；下线保留原值
  const publishedAt = nextPublishedAt(article, status);

  await dbRun(
    env.FUXICUN_DB,
    "UPDATE articles SET status = ?, published_at = ?, updated_at = datetime('now') WHERE id = ?",
    [status, publishedAt, id]
  );

  await clearArticlesCache(env);

  await writeAuditLog(env, user.id, 'article_status_change', 'article', id, '状态变更为: ' + status);

  return successResponse(
    { id: Number(id), status: status, excerpt: article.excerpt ?? '', summary: article.excerpt ?? '', published_at: publishedAt },
    '状态更新成功');
}

// ==============================
// 评论管理 - 列表
// ==============================
async function getComments(request, env) {
  const url = new URL(request.url);
  const page = parseInt(url.searchParams.get('page')) || 1;
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize')) || 20));
  const status = url.searchParams.get('status') || '';
  const keyword = url.searchParams.get('keyword') || '';
  const offset = (page - 1) * pageSize;

  let where = '1=1';
  let params = [];

  if (status) {
    where += ' AND c.status = ?';
    params.push(status);
  }
  if (keyword) {
    where += ' AND (c.content LIKE ? OR u.username LIKE ? OR a.title LIKE ?)';
    params.push('%' + keyword + '%', '%' + keyword + '%', '%' + keyword + '%');
  }

  const countResult = await dbQueryFirst(
    env.FUXICUN_DB,
    'SELECT COUNT(*) as count FROM comments c LEFT JOIN users u ON c.user_id = u.id LEFT JOIN articles a ON c.article_id = a.id WHERE ' + where,
    params
  );

  const comments = await dbQuery(
    env.FUXICUN_DB,
    `SELECT c.id, c.content, c.status, c.created_at, c.parent_id,
            u.username, u.id as user_id,
            a.title as article_title, a.id as article_id
     FROM comments c
     LEFT JOIN users u ON c.user_id = u.id
     LEFT JOIN articles a ON c.article_id = a.id
     WHERE ${where}
     ORDER BY c.created_at DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, offset]
  );

  return listResponse(comments.results || [], countResult?.count || 0, page, pageSize);
}

// ==============================
// 评论管理 - 更新状态（审核通过/拒绝）
// ==============================
async function updateCommentStatus(request, env, path, user) {
  const id = path.match(/\/admin\/comments\/(\d+)\/status/)[1];
  const { status } = await request.json();

  if (!['pending', 'approved', 'rejected'].includes(status)) {
    return errorResponse('无效的状态');
  }

  // 获取评论所属文章 ID 以清除对应缓存
  const comment = await dbQueryFirst(env.FUXICUN_DB, 'SELECT article_id FROM comments WHERE id = ?', [id]);

  await dbRun(env.FUXICUN_DB, 'UPDATE comments SET status = ? WHERE id = ?', [status, id]);

  if (comment) await clearCommentsCache(env, comment.article_id);
  await writeAuditLog(env, user.id, 'comment_status_change', 'comment', id, '评论状态变更为: ' + status);

  return successResponse(null, '评论状态更新成功');
}

// ==============================
// 评论管理 - 删除（同时删除子评论）
// ==============================
async function deleteComment(env, path, user) {
  const id = path.match(/\/admin\/comments\/(\d+)/)[1];

  // 获取评论所属文章 ID 以清除对应缓存
  const comment = await dbQueryFirst(env.FUXICUN_DB, 'SELECT article_id FROM comments WHERE id = ?', [id]);

  await dbRun(env.FUXICUN_DB, 'DELETE FROM comments WHERE parent_id = ?', [id]);
  await dbRun(env.FUXICUN_DB, 'DELETE FROM comments WHERE id = ?', [id]);

  if (comment) await clearCommentsCache(env, comment.article_id);
  await writeAuditLog(env, user.id, 'comment_delete', 'comment', id, '删除评论');

  return successResponse(null, '评论删除成功');
}

// ==============================
// 媒体管理 - 列表
// ==============================
async function getMedia(request, env) {
  const url = new URL(request.url);
  const page = parseInt(url.searchParams.get('page')) || 1;
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize')) || 24));
  const type = url.searchParams.get('type') || '';
  const offset = (page - 1) * pageSize;

  let where = '1=1';
  let params = [];

  if (type) {
    where += ' AND m.type LIKE ?';
    params.push(type + '%');
  }

  const countResult = await dbQueryFirst(
    env.FUXICUN_DB,
    'SELECT COUNT(*) as count FROM media m WHERE ' + where,
    params
  );

  const media = await dbQuery(
    env.FUXICUN_DB,
    `SELECT m.*, u.username as uploader_name
     FROM media m
     LEFT JOIN users u ON m.uploaded_by = u.id
     WHERE ${where}
     ORDER BY m.created_at DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, offset]
  );

  return listResponse(media.results || [], countResult?.count || 0, page, pageSize);
}

// ==============================
// 媒体管理 - 删除（同时删除 R2 中的文件）
// ==============================
async function deleteMedia(env, path, user) {
  const id = path.match(/\/admin\/media\/(\d+)/)[1];

  const media = await dbQueryFirst(env.FUXICUN_DB, 'SELECT * FROM media WHERE id = ?', [id]);
  if (!media) {
    return errorResponse('媒体文件不存在', 404);
  }

  // 从 R2 删除文件
  if (env.FUXICUN_BUCKET && media.filename) {
    try {
      await env.FUXICUN_BUCKET.delete(media.filename);
    } catch (e) {
      console.error('R2 删除失败:', e.message);
    }
  }

  await dbRun(env.FUXICUN_DB, 'DELETE FROM media WHERE id = ?', [id]);

  await clearMediaCache(env);
  await writeAuditLog(env, user.id, 'media_delete', 'media', id, '删除媒体: ' + media.original_name);

  return successResponse(null, '媒体文件删除成功');
}

// ==============================
// 画廊设置 - 获取（固定图清单 + 可选媒体图，头像/logo 类已排除）
// ==============================
async function getGalleryConfig(env) {
  const cfg = await dbQueryFirst(env.FUXICUN_DB,
    "SELECT value FROM site_config WHERE key = 'gallery_pinned'");
  const pinned = parseGalleryPinned(cfg && cfg.value);
  const media = await dbQuery(env.FUXICUN_DB,
    `SELECT id, filename, original_name, url, type, created_at FROM media
     WHERE type LIKE 'image%' AND ${GALLERY_EXCLUDE_SQL}
     ORDER BY created_at DESC, id DESC LIMIT 200`);
  const list = media.results || [];
  const byId = {};
  list.forEach(function(m) { byId[m.id] = m; });
  return successResponse({
    pinned: pinned.filter(function(p) { return byId[p.id]; }).map(function(p) {
      return { id: p.id, title: p.title, url: byId[p.id].url, original_name: byId[p.id].original_name };
    }),
    media: list
  });
}

// ==============================
// 画廊设置 - 保存（固定图顺序即画廊前排顺序，其余图片自动排后面）
// ==============================
async function updateGalleryConfig(request, env, user) {
  try {
    const body = await request.json();
    const pinned = parseGalleryPinned(body && body.pinned);
    if (pinned.length > 0) {
      const ids = pinned.map(function(p) { return p.id; });
      const rows = await dbQuery(env.FUXICUN_DB,
        `SELECT id FROM media WHERE type LIKE 'image%' AND ${GALLERY_EXCLUDE_SQL}
         AND id IN (${ids.map(function() { return '?'; }).join(',')})`, ids);
      const valid = new Set((rows.results || []).map(function(r) { return r.id; }));
      const invalid = ids.filter(function(id) { return !valid.has(id); });
      if (invalid.length > 0) {
        return errorResponse('所选图片不存在或属于头像/logo 类，不能固定到画廊：' + invalid.join(','));
      }
    }
    await dbRun(env.FUXICUN_DB,
      "INSERT INTO site_config (key, value, updated_at) VALUES ('gallery_pinned', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      [JSON.stringify(pinned)]);
    await clearMediaCache(env);
    await writeAuditLog(env, user.id, 'gallery_config', 'gallery', null,
      '保存画廊固定图 ' + pinned.length + ' 张');
    return successResponse({ pinned: pinned }, '画廊设置已保存');
  } catch (e) {
    return errorResponse('保存失败: ' + e.message);
  }
}

// ==============================
// 操作日志 - 列表
// ==============================
async function getLogs(request, env) {
  const url = new URL(request.url);
  const page = parseInt(url.searchParams.get('page')) || 1;
  const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get('pageSize')) || 20));
  const action = url.searchParams.get('action') || '';
  const username = (url.searchParams.get('username') || '').trim();
  const dateFrom = url.searchParams.get('date_from') || '';
  const dateTo = url.searchParams.get('date_to') || '';
  const offset = (page - 1) * pageSize;

  let where = '1=1';
  let params = [];

  if (action) {
    where += ' AND al.action = ?';
    params.push(action);
  }
  if (username) {
    where += ' AND u.username LIKE ?';
    params.push('%' + username + '%');
  }
  // 日期按 Asia/Shanghai 自然日筛选（created_at 为 UTC）
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    where += " AND date(al.created_at, '+8 hours') >= ?";
    params.push(dateFrom);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    where += " AND date(al.created_at, '+8 hours') <= ?";
    params.push(dateTo);
  }

  const countResult = await dbQueryFirst(
    env.FUXICUN_DB,
    'SELECT COUNT(*) as count FROM audit_logs al LEFT JOIN users u ON al.user_id = u.id WHERE ' + where,
    params
  );

  const logs = await dbQuery(
    env.FUXICUN_DB,
    `SELECT al.*, u.username
     FROM audit_logs al
     LEFT JOIN users u ON al.user_id = u.id
     WHERE ${where}
     ORDER BY al.created_at DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, offset]
  );

  // 统计卡真实数据（今日/活跃按上海日期；系统操作=user_id 为空）
  const statsRow = await dbQueryFirst(env.FUXICUN_DB,
    `SELECT COUNT(*) as total,
       SUM(CASE WHEN date(created_at, '+8 hours') = date('now', '+8 hours') THEN 1 ELSE 0 END) as today,
       COUNT(DISTINCT CASE WHEN date(created_at, '+8 hours') = date('now', '+8 hours') THEN user_id END) as active_users,
       SUM(CASE WHEN user_id IS NULL THEN 1 ELSE 0 END) as system_ops
     FROM audit_logs`);

  const total = countResult?.count || 0;
  return successResponse({
    list: logs.results || [],
    total: total,
    page: page,
    pageSize: pageSize,
    totalPages: Math.ceil(total / pageSize),
    stats: {
      total: statsRow?.total || 0,
      today: statsRow?.today || 0,
      activeUsers: statsRow?.active_users || 0,
      system: statsRow?.system_ops || 0
    }
  });
}

// ==============================
// 导航管理 - 列表
// ==============================
async function getNavItems(env) {
  const items = await dbQuery(
    env.FUXICUN_DB,
    'SELECT * FROM nav_items ORDER BY sort_order'
  );
  return successResponse(items.results || []);
}

// ==============================
// 导航管理 - 创建
// ==============================
async function createNavItem(request, env, user) {
  try {
    const { name, url, sort_order, status, is_external } = await request.json();
    if (!name || !String(name).trim() || !url || !String(url).trim()) return errorResponse('名称和链接为必填项');
    if (!isValidLinkUrl(url)) return errorResponse('链接不合法，请填站内路径（如 /about.html）或 http(s) 链接');
    const sortOrder = (sort_order === undefined || sort_order === null || sort_order === '')
      ? await nextSortOrder(env, 'nav_items') : parseInt(sort_order, 10) || 0;

    await dbRun(
      env.FUXICUN_DB,
      'INSERT INTO nav_items (name, url, sort_order, status, is_external) VALUES (?, ?, ?, ?, ?)',
      [String(name).trim(), String(url).trim(), sortOrder, status === 'inactive' ? 'inactive' : 'active', is_external ? 1 : 0]
    );

    // 清除导航缓存
    await clearNavCache(env);

    await writeAuditLog(env, user.id, 'nav_create', 'nav', null, '创建导航: ' + name);

    return successResponse(null, '导航添加成功');
  } catch (e) {
    console.error('添加导航失败:', e);
    return errorResponse('添加失败');
  }
}

// ==============================
// 导航管理 - 更新
// ==============================
async function updateNavItem(request, env, path) {
  const id = path.match(/\/admin\/nav\/(\d+)/)[1];
  try {
    const { name, url, sort_order, status, is_external } = await request.json();
    if (!name || !String(name).trim() || !url || !String(url).trim()) return errorResponse('名称和链接为必填项，不能清空');
    if (!isValidLinkUrl(url)) return errorResponse('链接不合法，请填站内路径（如 /about.html）或 http(s) 链接');
    const existingNav = await dbQueryFirst(env.FUXICUN_DB, 'SELECT sort_order, status FROM nav_items WHERE id = ?', [id]);
    if (!existingNav) return errorResponse('导航项不存在', 404);
    const sortOrder = (sort_order === undefined || sort_order === null || sort_order === '')
      ? existingNav.sort_order : parseInt(sort_order, 10) || 0;

    await dbRun(
      env.FUXICUN_DB,
      'UPDATE nav_items SET name = ?, url = ?, sort_order = ?, status = ?, is_external = ? WHERE id = ?',
      [String(name).trim(), String(url).trim(), sortOrder,
       status === 'inactive' ? 'inactive' : (status === 'active' ? 'active' : existingNav.status), is_external ? 1 : 0, id]
    );

    await clearNavCache(env);

    return successResponse(null, '导航更新成功');
  } catch (e) {
    console.error('更新导航失败:', e);
    return errorResponse('更新失败');
  }
}

// 导航管理 - 整表排序（上移/下移按钮用，幂等：按 id 顺序重写 sort_order）
async function sortNavItems(request, env, user) {
  try {
    const { ids } = await request.json();
    if (!Array.isArray(ids) || ids.length === 0) return errorResponse('排序数据格式无效');
    for (let i = 0; i < ids.length; i++) {
      await dbRun(env.FUXICUN_DB, 'UPDATE nav_items SET sort_order = ? WHERE id = ?', [i, ids[i]]);
    }
    await clearNavCache(env);
    await writeAuditLog(env, user.id, 'nav_sort', 'nav', null, '更新导航排序');
    return successResponse(null, '排序更新成功');
  } catch (e) {
    return errorResponse('排序更新失败: ' + e.message);
  }
}

// ==============================
// 导航管理 - 删除
// ==============================
async function deleteNavItem(env, path) {
  const id = path.match(/\/admin\/nav\/(\d+)/)[1];
  try {
    await dbRun(env.FUXICUN_DB, 'DELETE FROM nav_items WHERE id = ?', [id]);
    await clearNavCache(env);
    return successResponse(null, '导航删除成功');
  } catch (e) {
    console.error('删除导航失败:', e);
    return errorResponse('删除失败');
  }
}

// ==============================
// 自定义页面管理 - 列表
// ==============================
async function getPages(env) {
  const pages = await dbQuery(
    env.FUXICUN_DB,
    'SELECT * FROM pages ORDER BY created_at DESC'
  );
  return successResponse(pages.results || []);
}

// ==============================
// 自定义页面管理 - 创建
// ==============================
async function createPage(request, env) {
  try {
    const { title, slug, content, cover_image, status } = await request.json();
    if (!title || !String(title).trim() || !slug || !String(slug).trim()) return errorResponse('标题和 slug 为必填项');
    if (!isValidSlug(String(slug).trim())) return errorResponse('slug 只能用小写字母、数字和连字符');

    // 检查 slug 唯一性
    const existing = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT id FROM pages WHERE slug = ?',
      [slug]
    );
    if (existing) return errorResponse('slug 已存在，请使用其他标识');

    await dbRun(
      env.FUXICUN_DB,
      'INSERT INTO pages (title, slug, content, cover_image, status) VALUES (?, ?, ?, ?, ?)',
      [title, slug, sanitizeHtml(content) || '', cover_image || '', status || 'published']
    );

    await writeAuditLog(env, null, 'page_create', 'page', null, '创建页面: ' + title);

    return successResponse(null, '页面创建成功');
  } catch (e) {
    console.error('创建页面失败:', e);
    return errorResponse('创建失败');
  }
}

// ==============================
// 自定义页面管理 - 更新
// ==============================
async function updatePage(request, env, path) {
  const id = path.match(/\/admin\/pages\/(\d+)/)[1];
  try {
    const { title, slug, content, cover_image, status } = await request.json();
    if (!title || !String(title).trim() || !slug || !String(slug).trim()) return errorResponse('标题和 slug 为必填项，不能清空');
    if (!isValidSlug(String(slug).trim())) return errorResponse('slug 只能用小写字母、数字和连字符');

    // 查询旧 slug，用于清除缓存
    const oldPage = await dbQueryFirst(env.FUXICUN_DB, 'SELECT slug FROM pages WHERE id = ?', [id]);

    // 检查 slug 唯一性（排除自身）
    if (slug) {
      const existing = await dbQueryFirst(
        env.FUXICUN_DB,
        'SELECT id FROM pages WHERE slug = ? AND id != ?',
        [slug, id]
      );
      if (existing) return errorResponse('slug 已存在');
    }

    await dbRun(
      env.FUXICUN_DB,
      "UPDATE pages SET title = ?, slug = ?, content = ?, cover_image = ?, status = ?, updated_at = datetime('now') WHERE id = ?",
      [title, slug, content ? sanitizeHtml(content) : '', cover_image || '', status || 'published', id]
    );

    // 清除新旧两个 slug 的 KV 缓存
    await clearPageCache(env, slug);
    if (oldPage && oldPage.slug && oldPage.slug !== slug) {
      await clearPageCache(env, oldPage.slug);
    }

    return successResponse(null, '页面更新成功');
  } catch (e) {
    console.error('更新页面失败:', e);
    return errorResponse('更新失败');
  }
}

// ==============================
// 自定义页面管理 - 删除
// ==============================
async function deletePage(env, path) {
  const id = path.match(/\/admin\/pages\/(\d+)/)[1];
  try {
    const page = await dbQueryFirst(env.FUXICUN_DB, 'SELECT slug FROM pages WHERE id = ?', [id]);
    await dbRun(env.FUXICUN_DB, 'DELETE FROM pages WHERE id = ?', [id]);

    // 清除页面缓存
    if (page) {
      await clearPageCache(env, page.slug);
    }

    return successResponse(null, '页面删除成功');
  } catch (e) {
    console.error('删除页面失败:', e);
    return errorResponse('删除失败');
  }
}

// ==============================
// 操作日志工具函数
// ==============================

/**
 * 写入操作日志到 audit_logs 表
 * @param {Object} env - Cloudflare 环境变量
 * @param {number|null} userId - 操作用户 ID
 * @param {string} action - 操作类型（如 article_create、user_delete）
 * @param {string} targetType - 目标类型（如 article、user、comment）
 * @param {number|null} targetId - 目标 ID
 * @param {string} detail - 操作详情
 */
async function writeAuditLog(env, userId, action, targetType, targetId, detail) {
  try {
    await dbRun(
      env.FUXICUN_DB,
      'INSERT INTO audit_logs (user_id, action, target_type, target_id, detail) VALUES (?, ?, ?, ?, ?)',
      [userId, action, targetType, targetId, detail]
    );
  } catch (e) {
    console.error('写入操作日志失败:', e.message);
  }
}

// ==============================
// 数据备份 - 导出所有表为 JSON
// ==============================
async function exportBackup(env) {
  try {
    const tables = [
      'users', 'password_resets', 'sessions', 'categories',
      'articles', 'comments', 'media', 'likes', 'banners',
      'site_config', 'audit_logs', 'nav_items', 'pages', 'home_modules',
      'page_articles', 'page_sections'
    ];

    const backup = {};

    for (const table of tables) {
      try {
        let query = 'SELECT * FROM ' + table;
        if (table === 'users') {
          query = 'SELECT id, username, display_name, phone, email, avatar, role, status, created_at, updated_at FROM users';
        } else if (table === 'password_resets') {
          query = 'SELECT id, user_id, expires_at, used, created_at FROM password_resets';
        }
        const result = await dbQuery(env.FUXICUN_DB, query);
        backup[table] = result.results || [];
      } catch (e) {
        backup[table] = [];
      }
    }

    await writeAuditLog(env, null, 'backup_export', 'system', null, '导出数据备份');

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return new Response(JSON.stringify(backup, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="fuxicun-backup-' + timestamp + '.json"'
      }
    });
  } catch (e) {
    return errorResponse('备份导出失败: ' + e.message);
  }
}

// 导入备份：管理员密码确认 + 结构校验 + 列白名单；
// 备份不含 password_hash/token（导出即如此），导入时保全现有同名用户密码哈希，
// 会话/重置令牌不恢复（导入后所有人需重新登录），避免导入把管理员锁在门外。
const BACKUP_TABLE_COLUMNS = {
  users: ['id','username','display_name','password_hash','phone','email','avatar','role','status','created_at','updated_at'],
  categories: ['id','name','slug','description','sort_order','created_at'],
  articles: ['id','title','slug','content','excerpt','cover_image','category_id','author_id','status','views','likes','is_top','comment_policy','published_at','created_at','updated_at'],
  page_articles: ['id','page_slug','article_id','mode','sort_order','created_at'],
  page_sections: ['id','page_slug','section_key','title','content','sort_order','created_at'],
  comments: ['id','content','article_id','user_id','guest_name','guest_ip','parent_id','status','created_at'],
  likes: ['id','article_id','user_id','guest_ip','created_at'],
  media: ['id','filename','original_name','url','type','size','uploaded_by','created_at'],
  banners: ['id','title','subtitle','image_url','link_url','sort_order','status','created_at'],
  site_config: ['key','value','updated_at'],
  audit_logs: ['id','user_id','action','target_type','target_id','detail','ip','created_at'],
  nav_items: ['id','name','url','sort_order','status','is_external','created_at'],
  pages: ['id','title','slug','content','cover_image','status','created_at','updated_at'],
  home_modules: ['id','type','title','subtitle','sort_order','status','protected','config','created_at']
};
const BACKUP_CORE_TABLES = ['users','categories','articles','site_config'];

function validateBackupData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return '无效的备份数据';
  for (const table of BACKUP_CORE_TABLES) {
    if (!Array.isArray(data[table])) return '备份缺少核心数据表「' + table + '」，不是完整的本站备份，已拒绝导入';
  }
  if (data.users.length === 0) return '备份中没有用户数据，导入会丢失管理员账号，已拒绝导入';
  if (!data.users.some(u => u && u.role === 'admin')) return '备份中没有管理员账号，导入后将无法管理网站，已拒绝导入';
  let known = 0;
  for (const key of Object.keys(data)) {
    if (BACKUP_TABLE_COLUMNS[key]) {
      if (!Array.isArray(data[key])) return '备份表「' + key + '」格式错误，已拒绝导入';
      known++;
    }
  }
  if (known === 0) return '备份中没有可识别的数据表，已拒绝导入';
  return null;
}

async function importBackup(request, env, currentUser) {
  try {
    const body = await request.json();
    const data = body && body.data;
    const invalid = validateBackupData(data);
    if (invalid) return errorResponse(invalid);
    const pwdError = await verifyCurrentAdminPassword(env, currentUser, body.password);
    if (pwdError) return errorResponse(pwdError, 403);

    const db = env.FUXICUN_DB;

    // 保全现有密码哈希（按 username 与 id 双索引），备份无哈希时回填
    const existingUsers = await dbQuery(db, 'SELECT id, username, password_hash FROM users');
    const hashByName = {};
    const hashById = {};
    (existingUsers.results || []).forEach(u => {
      if (u.password_hash) { hashByName[u.username] = u.password_hash; hashById[u.id] = u.password_hash; }
    });

    const tables = [
      'audit_logs', 'password_resets', 'sessions',
      'likes', 'comments', 'media',
      'articles', 'page_articles', 'page_sections', 'categories', 'users',
      'banners', 'site_config', 'nav_items', 'pages', 'home_modules'
    ];

    await db.prepare('PRAGMA foreign_keys = OFF').run();
    for (const table of tables) {
      try { await dbRun(db, `DELETE FROM ${table}`); } catch (e) { /* 表不存在则跳过 */ }
    }
    await db.prepare('PRAGMA foreign_keys = ON').run();

    const insertOrder = [
      'users', 'categories', 'articles', 'page_articles', 'page_sections', 'comments', 'likes',
      'media', 'banners', 'site_config',
      'audit_logs', 'nav_items', 'pages', 'home_modules'
    ];

    let importedCount = 0;
    let skippedUsers = 0;
    const tableCounts = {};
    for (const table of insertOrder) {
      const rows = data[table];
      tableCounts[table] = 0;
      if (!rows || !Array.isArray(rows) || rows.length === 0) continue;
      const allowed = BACKUP_TABLE_COLUMNS[table];
      try {
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const record = Object.assign({}, row);
          if (table === 'users' && !record.password_hash) {
            record.password_hash = hashByName[record.username] || hashById[record.id] || null;
            if (!record.password_hash) { skippedUsers++; continue; }
          }
          const columns = allowed.filter(c => record[c] !== undefined);
          if (columns.length === 0) continue;
          const sql = `INSERT OR IGNORE INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
          const res = await dbRun(db, sql, columns.map(c => record[c]));
          if (!res.meta || res.meta.changes !== 0) { importedCount++; tableCounts[table]++; }
        }
      } catch (e) {
        console.error(`Import table ${table} error:`, e.message);
      }
    }

    // 导入后必须仍有可用管理员，否则立即提示（数据已导入，需用保全的管理员登录核查）
    const adminLeft = await countActiveAdmins(env);

    if (env.FUXICUN_KV) {
      try {
        await env.FUXICUN_KV.delete('install:completed');
        await env.FUXICUN_KV.put('install:completed', 'true');
        await clearArticlesCache(env);
        await clearConfigCache(env);
        await clearNavCache(env);
        await clearCategoriesCache(env);
        await clearBannersCache(env);
        await clearAllCommentPolicyCache(env);
        await clearMediaCache(env);
        await clearHomeModulesCache(env);
      } catch (e) { /* 忽略 */ }
    }

    await writeAuditLog(env, currentUser.id, 'backup_import', 'system', null,
      `导入数据备份，共 ${importedCount} 条记录` + (skippedUsers ? `，跳过 ${skippedUsers} 个无密码哈希用户` : ''));

    return successResponse(
      { imported: importedCount, skippedUsers: skippedUsers, tableCounts: tableCounts, activeAdmins: adminLeft },
      '数据导入成功，共导入 ' + importedCount + ' 条记录' +
        (skippedUsers ? '；' + skippedUsers + ' 个用户因备份无密码且本站无对应账号被跳过' : '') +
        '。所有登录会话已失效，请重新登录。');
  } catch (e) {
    return errorResponse('导入失败: ' + e.message);
  }
}

// 重置数据（保留管理员和安装密码，恢复默认数据）
async function clearAllData(request, env, currentUser) {
  try {
    const body = await request.json().catch(() => ({}));
    if (!body || body.confirm_text !== '重置数据') {
      return errorResponse('请按提示输入确认文字「重置数据」');
    }
    const pwdError = await verifyCurrentAdminPassword(env, currentUser, body.password);
    if (pwdError) return errorResponse(pwdError, 403);
    const db = env.FUXICUN_DB;

    // 备份管理员用户和 install_password_hash
    const adminUser = await dbQueryFirst(
      db,
      "SELECT id, username, display_name, password_hash, phone, email, avatar, role, status FROM users WHERE role = 'admin' LIMIT 1"
    );
    const installPwdHash = await dbQueryFirst(
      db,
      "SELECT value FROM site_config WHERE key = 'install_password_hash'"
    );

    // DROP 所有表（彻底清除，避免外键约束问题）
    const tables = [
      'audit_logs', 'password_resets', 'sessions',
      'likes', 'comments', 'media',
      'articles', 'categories', 'users',
      'banners', 'site_config', 'nav_items', 'pages', 'home_modules', 'page_articles', 'page_sections'
    ];

    for (const table of tables) {
      try {
        await db.prepare(`DROP TABLE IF EXISTS ${table}`).run();
      } catch (e) { /* 忽略 */ }
    }

    // 重建表结构 + 索引 + 种子数据
    const { initDatabase, insertArticlesSeed } = await import('../utils/schema.js');
    await initDatabase(db);

    // 恢复管理员用户
    if (adminUser) {
      const result = await dbRun(
        db,
        'INSERT INTO users (username, display_name, password_hash, phone, email, avatar, role, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [adminUser.username, adminUser.display_name || adminUser.username, adminUser.password_hash, adminUser.phone, adminUser.email, adminUser.avatar, adminUser.role, adminUser.status]
      );
      const newAdminId = result.meta.last_row_id;

      // 恢复安装管理密码
      if (installPwdHash) {
        await dbRun(
          db,
          "INSERT INTO site_config (key, value, updated_at) VALUES ('install_password_hash', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
          [installPwdHash.value]
        );
      }

      // 插入默认文章
      await insertArticlesSeed(db, newAdminId);
    }

    // 清除所有 KV 缓存
    if (env.FUXICUN_KV) {
      try {
        await clearArticlesCache(env);
        await clearConfigCache(env);
        await clearNavCache(env);
        await clearCategoriesCache(env);
        await clearBannersCache(env);
        await clearAllCommentPolicyCache(env);
        await clearMediaCache(env);
        await clearHomeModulesCache(env);
      } catch (e) { /* 忽略 */ }
    }

    return successResponse(null, '数据已重置为默认状态');
  } catch (e) {
    return errorResponse('重置失败: ' + e.message);
  }
}

// 重装网站（验证密码 → DROP 所有表 → 清除安装标记 → 跳转安装页面）
async function reinstallSite(request, env, currentUser) {
  try {
    const { password, confirm_text } = await request.json();

    if (confirm_text !== '重新安装') {
      return errorResponse('请按提示输入确认文字「重新安装」');
    }
    const pwdError = await verifyCurrentAdminPassword(env, currentUser, password);
    if (pwdError) return errorResponse(pwdError, 403);

    const db = env.FUXICUN_DB;

    // DROP 所有表
    const tables = [
      'audit_logs', 'password_resets', 'sessions',
      'likes', 'comments', 'media',
      'articles', 'categories', 'users',
      'banners', 'site_config', 'nav_items', 'pages', 'home_modules', 'page_articles', 'page_sections'
    ];

    for (const table of tables) {
      try {
        await db.prepare(`DROP TABLE IF EXISTS ${table}`).run();
      } catch (e) { /* 忽略 */ }
    }

    // 清除所有 KV 缓存
    if (env.FUXICUN_KV) {
      try {
        await env.FUXICUN_KV.delete('install:completed');
        await clearArticlesCache(env);
        await clearConfigCache(env);
        await clearNavCache(env);
        await clearCategoriesCache(env);
        await clearBannersCache(env);
        await clearAllCommentPolicyCache(env);
        await clearMediaCache(env);
        await clearHomeModulesCache(env);
      } catch (e) { /* 忽略 */ }
    }

    return successResponse(null, '数据库已清空，请重新安装');
  } catch (e) {
    return errorResponse('重装失败: ' + e.message);
  }
}

// ==============================
// 首页配置 - 获取
// ==============================
async function getHomepageConfig(env) {
  // 读取配置
  const featured = await dbQueryFirst(env.FUXICUN_DB, "SELECT value FROM site_config WHERE key = 'home_featured'");
  const news = await dbQueryFirst(env.FUXICUN_DB, "SELECT value FROM site_config WHERE key = 'home_news'");

  // 查询所有已发布文章供下拉选择
  const articles = await dbQuery(
    env.FUXICUN_DB,
    'SELECT a.id, a.title, c.name as category_name FROM articles a LEFT JOIN categories c ON a.category_id = c.id WHERE a.status = ? ORDER BY a.published_at DESC',
    ['published']
  );

  return successResponse({
    home_featured: featured?.value || '{"1":null,"2":null,"3":null,"4":null,"5":null}',
    home_news: news?.value || '{"1":null,"2":null,"3":null,"4":null}',
    articles: articles.results || []
  });
}

// ==============================
// 首页配置 - 更新
// ==============================
async function updateHomepageConfig(request, env) {
  try {
    const { home_featured, home_news } = await request.json();

    // 校验 JSON 格式
    if (home_featured) {
      try { JSON.parse(home_featured); } catch (e) { return errorResponse('精选推荐配置格式错误'); }
    }
    if (home_news) {
      try { JSON.parse(home_news); } catch (e) { return errorResponse('新闻动态配置格式错误'); }
    }

    // 更新配置
    if (home_featured) {
      await dbRun(
        env.FUXICUN_DB,
        "INSERT INTO site_config (key, value, updated_at) VALUES ('home_featured', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        [home_featured]
      );
    }
    if (home_news) {
      await dbRun(
        env.FUXICUN_DB,
        "INSERT INTO site_config (key, value, updated_at) VALUES ('home_news', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        [home_news]
      );
    }

    // 清除配置缓存
    await clearConfigCache(env);

    return successResponse(null, '首页配置已保存');
  } catch (e) {
    return errorResponse('保存失败: ' + e.message);
  }
}

// 首页文案唯一数据源：site_config 三键。后台「首页配置」第二模块（intro#2）
// 的主标题/副标题/村庄简介只读写这里；home_modules#2 只保留介绍卡片等结构数据，
// 其 subtitle/config.description 为历史字段，不再作为文案来源；title 为卡片模块标题，保留可改
// （保留原值是为与正式站共用数据库时不影响正式站旧代码显示，正式合并后再清理）。
const HOME_COPY_DEFAULTS = {
  home_hero_title: '广西富川福溪村官网 · 千年古村',
  home_hero_subtitle: '百柱庙 · 潇贺古道 · 瑶族风情｜游览攻略与村庄故事',
  home_intro: '福溪村位于广西贺州市富川瑶族自治县朝东镇，地处湘、桂、粤三省交界，自古有「三省通衢」之称。村落始建于宋代，2012年列入首批中国传统村落名录，是宋代理学鼻祖周敦颐后裔聚居地。溪水穿村而过，百柱庙、千年风雨桥、青石板街与明清古建筑群沿溪展开，瑶汉文化在此交融。这里是福溪村官方网站，可查一日联游安排；正月十六火把节免费开放，不收门票、无需购票预约。'
};
async function getHomeCopy(env) {
  const rows = await dbQuery(env.FUXICUN_DB,
    "SELECT key, value FROM site_config WHERE key IN ('home_hero_title','home_hero_subtitle','home_intro')");
  const raw = {};
  (rows.results || []).forEach(function(r) { raw[r.key] = r.value; });
  const copy = {};
  for (const key of Object.keys(HOME_COPY_DEFAULTS)) {
    const v = raw[key];
    copy[key] = (!v || (key === 'home_hero_title' && v === '广西')) ? HOME_COPY_DEFAULTS[key] : v;
  }
  return copy;
}

// ==============================
// 首页模块管理 - 获取所有模块
// ==============================
async function getHomeModulesAdmin(env) {
  const modules = await dbQuery(
    env.FUXICUN_DB,
    'SELECT id, type, title, subtitle, sort_order, status, protected, config FROM home_modules ORDER BY sort_order'
  );

  const list = (modules.results || []).map(function(m) {
    if (m.config) {
      try { m.config = JSON.parse(m.config); } catch (e) { m.config = {}; }
    } else {
      m.config = {};
    }
    return m;
  });

  // 查询已发布文章供选择
  const articles = await dbQuery(
    env.FUXICUN_DB,
    'SELECT a.id, a.title, c.name as category_name FROM articles a LEFT JOIN categories c ON a.category_id = c.id WHERE a.status = ? ORDER BY a.published_at DESC',
    ['published']
  );

  return successResponse({
    modules: list,
    articles: articles.results || [],
    homeCopy: await getHomeCopy(env)
  });
}

// ==============================
// 首页模块管理 - 新增模块
// ==============================
async function createHomeModule(request, env) {
  try {
    const { type, title, subtitle, config } = await request.json();

    if (!type || !title) {
      return errorResponse('模块类型和标题为必填项');
    }

    const validTypes = ['banner', 'intro', 'articles', 'gallery', 'travel', 'custom'];
    if (!validTypes.includes(type)) {
      return errorResponse('无效的模块类型');
    }

    // 获取当前最大排序号
    const maxSort = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT MAX(sort_order) as max_sort FROM home_modules'
    );
    const nextSort = (maxSort?.max_sort || 0) + 1;

    const configJson = config ? JSON.stringify(config) : '{}';

    const result = await dbRun(
      env.FUXICUN_DB,
      'INSERT INTO home_modules (type, title, subtitle, sort_order, status, config) VALUES (?, ?, ?, ?, ?, ?)',
      [type, title, subtitle || null, nextSort, 'active', configJson]
    );

    // 清除首页模块缓存
    await clearHomeModulesCache(env);

    return successResponse({ id: result.meta.last_row_id }, '模块添加成功');
  } catch (e) {
    return errorResponse('添加失败: ' + e.message);
  }
}

// ==============================
// 首页模块管理 - 更新模块
// ==============================
async function updateHomeModule(request, env, path) {
  const idMatch = path.match(/\/admin\/home-modules\/(\d+)/);
  if (!idMatch) return errorResponse('无效的模块ID');
  const id = idMatch[1];

  try {
    const body = await request.json();
    const { title, subtitle, status, config, homeCopy } = body || {};

    const existing = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT id, type, title, subtitle, config FROM home_modules WHERE id = ?',
      [id]
    );
    if (!existing) return errorResponse('模块不存在', 404);
    const isHomeCopyModule = existing.type === 'intro' && Number(id) === 2;

    // 首页文案保存：三项写 site_config 唯一数据源；模块标题 title 可改（卡片模块标题），
    // 不改 home_modules#2 的 subtitle/config.description 历史文案字段。
    if (homeCopy !== undefined) {
      if (!isHomeCopyModule) return errorResponse('首页文案只能在首页配置第二模块修改');
      if (!homeCopy || typeof homeCopy !== 'object' || Array.isArray(homeCopy)) {
        return errorResponse('首页文案格式错误');
      }
      const limits = { home_hero_title: 200, home_hero_subtitle: 300, home_intro: 5000 };
      const labels = { home_hero_title: '首页主标题', home_hero_subtitle: '首页副标题', home_intro: '首页村庄简介' };
      const copy = {};
      for (const key of Object.keys(limits)) {
        const v = typeof homeCopy[key] === 'string' ? homeCopy[key].trim() : '';
        if (!v) return errorResponse('请输入' + labels[key]);
        if (v.length > limits[key]) return errorResponse(labels[key] + '过长');
        copy[key] = v;
      }
      let mergedConfig = {};
      try { mergedConfig = existing.config ? JSON.parse(existing.config) : {}; } catch (e) { mergedConfig = {}; }
      if (config !== undefined) {
        if (!config || typeof config !== 'object' || Array.isArray(config)) return errorResponse('模块配置格式错误');
        for (const [k, v] of Object.entries(config)) {
          if (k === 'description') continue; // 历史文案字段不由文案编辑改写
          mergedConfig[k] = v;
        }
      }
      if (mergedConfig.cards !== undefined &&
          (!Array.isArray(mergedConfig.cards) || mergedConfig.cards.length > 20 ||
           mergedConfig.cards.some(function(c) { return !c || typeof c !== 'object' || Array.isArray(c); }))) {
        return errorResponse('介绍卡片格式错误');
      }
      const nextModuleTitle = typeof title === 'string' && title.trim() ? title.trim().slice(0, 200) : null;
      await dbRun(
        env.FUXICUN_DB,
        'UPDATE home_modules SET title = COALESCE(?, title), status = COALESCE(?, status), config = ? WHERE id = ?',
        [nextModuleTitle, status || null, JSON.stringify(mergedConfig), id]
      );
      for (const key of Object.keys(copy)) {
        await dbRun(
          env.FUXICUN_DB,
          "INSERT INTO site_config (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
          [key, copy[key]]
        );
      }
      await clearHomeModulesCache(env);
      await clearConfigCache(env);
      return successResponse({ homeCopy: copy }, '首页文案已更新');
    }

    // 无 homeCopy 的旧调用（状态切换等）：第二模块的文案字段一律保留原值，
    // 防止旧客户端把标题/副标题/简介再写回 home_modules 形成第二数据源。
    let nextTitle = title || null;
    let nextSubtitle = subtitle !== undefined ? subtitle : null;
    let nextConfig = config;
    if (isHomeCopyModule) {
      // 模块标题保留可改；副标题历史文案字段锁定，文案只走 homeCopy/site_config
      nextSubtitle = null;
      if (config !== undefined) {
        let mergedConfig = {};
        try { mergedConfig = existing.config ? JSON.parse(existing.config) : {}; } catch (e) { mergedConfig = {}; }
        if (config && typeof config === 'object' && !Array.isArray(config)) {
          for (const [k, v] of Object.entries(config)) {
            if (k === 'description') continue;
            mergedConfig[k] = v;
          }
        }
        nextConfig = mergedConfig;
      }
    }
    const configJson = nextConfig !== undefined ? JSON.stringify(nextConfig) : undefined;

    if (configJson !== undefined) {
      await dbRun(
        env.FUXICUN_DB,
        "UPDATE home_modules SET title = COALESCE(?, title), subtitle = COALESCE(?, subtitle), status = COALESCE(?, status), config = ? WHERE id = ?",
        [nextTitle, nextSubtitle, status || null, configJson, id]
      );
    } else {
      await dbRun(
        env.FUXICUN_DB,
        "UPDATE home_modules SET title = COALESCE(?, title), subtitle = COALESCE(?, subtitle), status = COALESCE(?, status) WHERE id = ?",
        [nextTitle, nextSubtitle, status || null, id]
      );
    }

    await clearHomeModulesCache(env);
    return successResponse(null, '模块更新成功');
  } catch (e) {
    return errorResponse('更新失败: ' + e.message);
  }
}

// ==============================
// 首页模块管理 - 删除模块
// ==============================
async function deleteHomeModule(env, path) {
  const idMatch = path.match(/\/admin\/home-modules\/(\d+)/);
  if (!idMatch) return errorResponse('无效的模块ID');
  const id = idMatch[1];

  try {
    // 检查是否为受保护的默认模块
    const module = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT protected FROM home_modules WHERE id = ?',
      [id]
    );
    if (!module) return errorResponse('模块不存在', 404);
    if (module.protected) return errorResponse('默认模块不可删除，只能隐藏或编辑');

    await dbRun(env.FUXICUN_DB, 'DELETE FROM home_modules WHERE id = ?', [id]);
    await clearHomeModulesCache(env);
    return successResponse(null, '模块删除成功');
  } catch (e) {
    return errorResponse('删除失败: ' + e.message);
  }
}

// ==============================
// 首页模块管理 - 批量排序
// ==============================
async function sortHomeModules(request, env) {
  try {
    const { ids } = await request.json();

    if (!Array.isArray(ids)) {
      return errorResponse('排序数据格式错误');
    }

    for (var i = 0; i < ids.length; i++) {
      await dbRun(
        env.FUXICUN_DB,
        'UPDATE home_modules SET sort_order = ? WHERE id = ?',
        [i + 1, ids[i]]
      );
    }

    await clearHomeModulesCache(env);
    return successResponse(null, '排序已更新');
  } catch (e) {
    return errorResponse('排序失败: ' + e.message);
  }
}

// 清除首页模块 KV 缓存
async function clearHomeModulesCache(env) {
  if (env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.delete('cache:home-modules');
    } catch (e) { /* 忽略 */ }
  }
}

// ==============================
// 页面文章管理
// ==============================

// 页面与分类的对应关系
const PAGE_CATEGORY_MAP = {
  'about': 'village-news',
  'culture': 'lixue-culture',
  'scenery': 'architecture',
  'ethnic': 'folk-custom',
  'travel': 'travel-guide'
};

// 获取页面文章配置
async function getPageArticlesAdmin(request, env) {
  const url = new URL(request.url);
  const slug = url.searchParams.get('slug') || '';

  if (!slug || !PAGE_CATEGORY_MAP[slug]) {
    return errorResponse('无效的页面标识');
  }

  // 获取该页面所有文章槽位（每条有自己的 mode）
  const articles = await dbQuery(
    env.FUXICUN_DB,
    "SELECT pa.id, pa.article_id, pa.mode, pa.sort_order, a.title, a.slug, a.excerpt, a.cover_image FROM page_articles pa LEFT JOIN articles a ON pa.article_id = a.id WHERE pa.page_slug = ? ORDER BY pa.sort_order",
    [slug]
  );

  // 获取该页面对应分类的已发布文章（供手动选择用）
  const categorySlug = PAGE_CATEGORY_MAP[slug];
  const allArticles = await dbQuery(
    env.FUXICUN_DB,
    "SELECT a.id, a.title, c.name as category_name, c.slug as category_slug FROM articles a LEFT JOIN categories c ON a.category_id = c.id WHERE a.status = 'published' AND c.slug = ? ORDER BY a.published_at DESC",
    [categorySlug]
  );

  // 前台实际显示预览：配置条目解析结果 + 不足 3 条时自动补齐的最新文章，
  // 与公开接口 getPageArticles 的逻辑保持一致，让管理员看清页面上到底显示什么。
  const slotRows = articles.results || [];
  const effective = [];
  for (const slot of slotRows) {
    if (slot.mode === 'manual' && slot.article_id && slot.title) {
      effective.push({ id: slot.article_id, title: slot.title, source: 'manual' });
    } else if (slot.mode !== 'manual') {
      const sortField = slot.mode === 'likes' ? 'a.likes DESC' : slot.mode === 'views' ? 'a.views DESC' : 'a.published_at DESC';
      const usedIds = effective.map(a => a.id);
      const excludeClause = usedIds.length > 0 ? 'AND a.id NOT IN (' + usedIds.join(',') + ')' : '';
      const row = await dbQueryFirst(
        env.FUXICUN_DB,
        `SELECT a.id, a.title FROM articles a LEFT JOIN categories c ON a.category_id = c.id
         WHERE a.status = 'published' AND c.slug = ? ${excludeClause} ORDER BY ${sortField} LIMIT 1`,
        [categorySlug]
      );
      if (row) effective.push({ id: row.id, title: row.title, source: slot.mode });
    }
  }
  if (effective.length < 3) {
    const usedIds = effective.map(a => a.id);
    const excludeClause = usedIds.length > 0 ? 'AND a.id NOT IN (' + usedIds.join(',') + ')' : '';
    const fill = await dbQuery(
      env.FUXICUN_DB,
      `SELECT a.id, a.title FROM articles a LEFT JOIN categories c ON a.category_id = c.id
       WHERE a.status = 'published' AND c.slug = ? ${excludeClause}
       ORDER BY a.published_at DESC LIMIT ?`,
      [categorySlug, 3 - effective.length]
    );
    (fill.results || []).forEach(a => effective.push({ id: a.id, title: a.title, source: 'auto-fill' }));
  }

  return successResponse({
    articles: slotRows,
    allArticles: allArticles.results || [],
    effectiveArticles: effective,
    category: PAGE_CATEGORY_MAP[slug]
  });
}

// 添加页面文章槽位（mode: manual/latest/likes）
async function createPageArticle(request, env, user) {
  const { page_slug, mode, article_id } = await request.json();

  if (!page_slug || !PAGE_CATEGORY_MAP[page_slug]) {
    return errorResponse('无效的页面标识');
  }
  if (!['manual', 'latest', 'likes', 'views'].includes(mode)) {
    return errorResponse('无效的模式');
  }

  // 手动模式必须指定文章
  if (mode === 'manual' && !article_id) {
    return errorResponse('请选择文章');
  }
  if (mode === 'manual') {
    const article = await dbQueryFirst(env.FUXICUN_DB, 'SELECT id FROM articles WHERE id = ?', [article_id]);
    if (!article) return errorResponse('文章不存在');
  }

  // 获取当前最大排序
  const maxSort = await dbQueryFirst(
    env.FUXICUN_DB,
    "SELECT MAX(sort_order) as max_sort FROM page_articles WHERE page_slug = ?",
    [page_slug]
  );
  const newSort = (maxSort?.max_sort || 0) + 1;

  await dbRun(
    env.FUXICUN_DB,
    "INSERT INTO page_articles (page_slug, article_id, mode, sort_order) VALUES (?, ?, ?, ?)",
    [page_slug, mode === 'manual' ? article_id : null, mode, newSort]
  );

  await clearPageArticlesCache(env, page_slug);
  await writeAuditLog(env, user.id, 'page_article_add', 'page_articles', null, '添加页面文章: ' + page_slug + ' mode=' + mode);

  return successResponse(null, '添加成功');
}

// 删除页面文章
async function deletePageArticle(env, path) {
  const id = path.match(/\/admin\/page-articles\/(\d+)/)[1];

  const row = await dbQueryFirst(env.FUXICUN_DB, 'SELECT page_slug FROM page_articles WHERE id = ?', [id]);
  if (!row) return errorResponse('记录不存在');

  await dbRun(env.FUXICUN_DB, 'DELETE FROM page_articles WHERE id = ?', [id]);
  await clearPageArticlesCache(env, row.page_slug);

  return successResponse(null, '删除成功');
}

// 更新单篇文章的模式
async function updateSinglePageArticleMode(request, env, path, user) {
  const id = path.match(/\/admin\/page-articles\/(\d+)\/mode/)[1];
  const { mode, article_id } = await request.json();

  if (!['manual', 'latest', 'likes', 'views'].includes(mode)) {
    return errorResponse('无效的模式');
  }

  const row = await dbQueryFirst(env.FUXICUN_DB, 'SELECT page_slug FROM page_articles WHERE id = ?', [id]);
  if (!row) return errorResponse('记录不存在');

  if (mode === 'manual') {
    if (!article_id) return errorResponse('请选择文章');
    await dbRun(env.FUXICUN_DB, 'UPDATE page_articles SET mode = ?, article_id = ? WHERE id = ?', [mode, article_id, id]);
  } else {
    await dbRun(env.FUXICUN_DB, 'UPDATE page_articles SET mode = ?, article_id = NULL WHERE id = ?', [mode, id]);
  }

  await clearPageArticlesCache(env, row.page_slug);
  return successResponse(null, '模式更新成功');
}

// 排序页面文章
async function sortPageArticles(request, env, user) {
  const { page_slug, ids } = await request.json();

  if (!page_slug || !Array.isArray(ids)) {
    return errorResponse('参数无效');
  }

  for (let i = 0; i < ids.length; i++) {
    await dbRun(env.FUXICUN_DB, 'UPDATE page_articles SET sort_order = ? WHERE id = ?', [i + 1, ids[i]]);
  }

  await clearPageArticlesCache(env, page_slug);
  return successResponse(null, '排序更新成功');
}

// 清除页面文章缓存
async function clearPageArticlesCache(env, slug) {
  if (env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.delete('cache:page-articles:v2:' + slug);
      await env.FUXICUN_KV.delete('cache:page-articles:' + slug);
    } catch (e) { /* 忽略 */ }
  }
}

/**
 * 手动重置用户密码（权限收紧）：
 * - editor：只能处理普通用户，且重置链接只发该用户绑定邮箱（手填邮箱一律忽略）；
 *   普通用户无绑定邮箱时拒绝，请管理员处理。
 * - admin：可处理任意用户，可指定接收邮箱（敏感操作仅管理员）；未填则发绑定邮箱。
 * 邮件未配置/发送失败时明确报错并作废刚生成的令牌，不假报成功。
 */
async function adminResetPassword(request, env, currentUser) {
  try {
    const { user_id, username, email } = await request.json();

    if (!user_id && !username) {
      return errorResponse('请提供用户名（或用户ID）');
    }

    const targetUser = user_id
      ? await dbQueryFirst(env.FUXICUN_DB, 'SELECT id, username, email, role FROM users WHERE id = ?', [user_id])
      : await dbQueryFirst(env.FUXICUN_DB, 'SELECT id, username, email, role FROM users WHERE username = ?', [username]);

    if (!targetUser) {
      return errorResponse('用户不存在');
    }

    const isAdmin = currentUser && currentUser.role === 'admin';
    let recipient = '';
    if (!isAdmin) {
      // editor 不得重置同级/更高权限账号
      if (targetUser.role !== 'user') {
        return errorResponse('无权限：编辑者只能为普通用户重置密码，编辑者/管理员账号请由管理员处理', 403);
      }
      recipient = (targetUser.email || '').trim();
      if (!recipient) {
        return errorResponse('该普通用户未绑定邮箱，编辑者不能把重置链接发到手填邮箱，请联系管理员处理', 403);
      }
    } else {
      recipient = (email || targetUser.email || '').trim();
      if (!recipient) {
        return errorResponse('该用户未绑定邮箱，请填写接收重置链接的邮箱');
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
        return errorResponse('请输入有效的邮箱地址');
      }
    }

    const token = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await dbRun(
      env.FUXICUN_DB,
      'INSERT INTO password_resets (user_id, token, expires_at) VALUES (?, ?, ?)',
      [targetUser.id, token, expiresAt]
    );

    let sentMail;
    try {
      const resetUrl = request.headers.get('origin') || 'https://www.fuxicun.top';
      const mail = buildPasswordResetMail(targetUser.username, resetUrl + '/reset-password.html?token=' + token);
      sentMail = await sendMail(env, { to: recipient, subject: mail.subject, html: mail.html, text: mail.text });
    } catch (e) {
      console.error('Send email error:', e.message);
      try { await dbRun(env.FUXICUN_DB, 'DELETE FROM password_resets WHERE token = ?', [token]); } catch (e2) {}
      return errorResponse('重置邮件发送失败：' + e.message, 502);
    }

    await writeAuditLog(env, currentUser.id, 'user_password_reset', 'user', targetUser.id,
      '为「' + targetUser.username + '」（' + ROLE_LABEL[targetUser.role] + '）发送密码重置链接' +
      (isAdmin && email && email.trim() !== (targetUser.email || '') ? '（管理员指定邮箱）' : '（绑定邮箱）'));

    const masked = recipient.replace(/^(.).*(@.*)$/, '$1***$2');
    return successResponse({ email_hint: masked, mail_id: sentMail.id }, '重置链接已发送到 ' + masked);
  } catch (e) {
    console.error('Admin reset password error:', e);
    return errorResponse('操作失败');
  }
}

// ==============================
// 页面板块管理
// ==============================

// 获取页面板块
async function getPageSectionsAdmin(request, env) {
  const url = new URL(request.url);
  const slug = url.searchParams.get('slug') || '';

  if (!slug) return errorResponse('缺少页面标识');

  const sections = await dbQuery(
    env.FUXICUN_DB,
    "SELECT id, page_slug, section_key, title, content, sort_order FROM page_sections WHERE page_slug = ? ORDER BY sort_order",
    [slug]
  );

  return successResponse(sections.results || []);
}

// 创建页面板块
async function createPageSection(request, env, user) {
  const { page_slug, section_key, title, content } = await request.json();

  if (!page_slug || !section_key) {
    return errorResponse('页面标识和板块标识为必填');
  }

  // 检查是否已存在
  const existing = await dbQueryFirst(
    env.FUXICUN_DB,
    "SELECT id FROM page_sections WHERE page_slug = ? AND section_key = ?",
    [page_slug, section_key]
  );
  if (existing) return errorResponse('该板块标识已存在');

  const maxSort = await dbQueryFirst(
    env.FUXICUN_DB,
    "SELECT MAX(sort_order) as max_sort FROM page_sections WHERE page_slug = ?",
    [page_slug]
  );

  await dbRun(
    env.FUXICUN_DB,
    "INSERT INTO page_sections (page_slug, section_key, title, content, sort_order) VALUES (?, ?, ?, ?, ?)",
    [page_slug, section_key, title || '', content || '', (maxSort?.max_sort || 0) + 1]
  );

  await clearPageSectionsCache(env, page_slug);
  return successResponse(null, '板块创建成功');
}

// 更新页面板块
async function updatePageSection(request, env, path, user) {
  const id = path.match(/\/admin\/page-sections\/(\d+)/)[1];
  const { title, content, sort_order } = await request.json();

  const section = await dbQueryFirst(env.FUXICUN_DB, 'SELECT page_slug FROM page_sections WHERE id = ?', [id]);
  if (!section) return errorResponse('板块不存在');

  await dbRun(
    env.FUXICUN_DB,
    "UPDATE page_sections SET title = ?, content = ?, sort_order = ?, created_at = datetime('now') WHERE id = ?",
    [title || '', content || '', sort_order || 0, id]
  );

  await clearPageSectionsCache(env, section.page_slug);
  return successResponse(null, '板块更新成功');
}

// 删除页面板块
async function deletePageSection(env, path) {
  const id = path.match(/\/admin\/page-sections\/(\d+)/)[1];

  const section = await dbQueryFirst(env.FUXICUN_DB, 'SELECT page_slug FROM page_sections WHERE id = ?', [id]);
  if (!section) return errorResponse('板块不存在');

  await dbRun(env.FUXICUN_DB, 'DELETE FROM page_sections WHERE id = ?', [id]);
  await clearPageSectionsCache(env, section.page_slug);
  return successResponse(null, '板块删除成功');
}

// 清除页面板块缓存
async function clearPageSectionsCache(env, slug) {
  if (env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.delete('cache:page-sections:' + slug);
    } catch (e) { /* 忽略 */ }
  }
}
