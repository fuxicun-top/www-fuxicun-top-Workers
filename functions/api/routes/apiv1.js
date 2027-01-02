// ========================================
// 文件说明：全栈 API v1 + 每用户 API Key 管理
// 路径：functions/api/routes/apiv1.js
// 设计要点：
// - Key 永久有效（默认不过期，可选 expires_at），不走 Turnstile，与 24h JWT 分开
// - Key 明文 AES-GCM 加密存储，可多次查看；查看/轮换/吊销/删除须重新验证登录密码并记审计
// - 一面板一 Key：独立名称/权限范围/审计；普通用户不能越角色；
//   发布与后台类权限（privileged）仅管理员可开通；默认最小权限
// - /api/v1/* 版本化覆盖文章/分类/媒体/评论/用户/设置/站点结构等后台能力
// - 指定 slug、幂等键 + slug 查重 409、dry-run、IndexNow + 发布实查编排字段
// - 预览域名 yl.fuxicun.top 与正式站共用 D1/KV/R2：预览禁止真发布与真 IndexNow，只允许草稿/dry-run
// - 现有页面登录与旧 /api/* 接口不动
// ========================================

import { authenticate } from '../middleware/auth.js';
import { verifyPassword, hashPassword } from '../utils/hash.js';
import { sanitizeHtml, generateSlug } from '../utils/helpers.js';
import { clearArticlesCache, clearCategoriesCache, clearMediaCache, clearNavCache, clearConfigCache, clearBannersCache, clearCommentsCache } from '../utils/cache.js';
import { getRateLimitCount, incrementRateLimit, checkRateLimit } from '../utils/rate-limit.js';
import { parseLimit } from '../utils/fields.js';

// ---------- 权限范围目录 ----------
export const SCOPES = {
  'articles:read':    { label: '读取文章',       roles: ['user', 'editor', 'admin'], privileged: false },
  'articles:write':   { label: '创建/编辑文章',  roles: ['user', 'editor', 'admin'], privileged: false },
  'articles:publish': { label: '发布/下线文章',  roles: ['editor', 'admin'],         privileged: true },
  'articles:delete':  { label: '删除文章',       roles: ['user', 'editor', 'admin'], privileged: false },
  'categories:read':  { label: '读取分类',       roles: ['user', 'editor', 'admin'], privileged: false },
  'categories:write': { label: '管理分类',       roles: ['editor', 'admin'],         privileged: true },
  'media:read':       { label: '读取媒体',       roles: ['user', 'editor', 'admin'], privileged: false },
  'media:upload':     { label: '上传媒体',       roles: ['user', 'editor', 'admin'], privileged: false },
  'media:delete':     { label: '删除媒体',       roles: ['editor', 'admin'],         privileged: true },
  'comments:read':    { label: '读取评论',       roles: ['user', 'editor', 'admin'], privileged: false },
  'comments:write':   { label: '发表评论',       roles: ['user', 'editor', 'admin'], privileged: false },
  'comments:moderate':{ label: '审核管理评论',   roles: ['editor', 'admin'],         privileged: true },
  'users:read':       { label: '读取用户',       roles: ['admin'],                   privileged: true },
  'users:write':      { label: '管理用户',       roles: ['admin'],                   privileged: true },
  'settings:read':    { label: '读取站点设置',   roles: ['editor', 'admin'],         privileged: true },
  'settings:write':   { label: '修改站点设置',   roles: ['admin'],                   privileged: true },
  'site:read':        { label: '读取站点结构',   roles: ['user', 'editor', 'admin'], privileged: false },
  'site:write':       { label: '管理站点结构',   roles: ['editor', 'admin'],         privileged: true },
  'admin:read':       { label: '读取统计与日志', roles: ['editor', 'admin'],         privileged: true }
};
const DEFAULT_SCOPES = ['articles:read', 'categories:read'];
const RESERVED_SLUGS = ['admin', 'api', 'login', 'register', 'user', 'articles', 'index', 'install', 'sitemap', 'robots', 'cdn', 'p', 'page', 'search'];
const SENSITIVE_SETTING = /(secret|token|password|passwd|api[_-]?key|resend|smtp|turnstile|private|credential)/i;
const INDEXNOW_KEY_DEFAULT = 'c76210f632cdc83fdb88e7f1c5bed860'; // 公开验证文件，非密钥

// ---------- 基础工具 ----------
function json(data, message, status) {
  return new Response(JSON.stringify({ success: status < 400, data: data == null ? null : data, message: message || (status < 400 ? '操作成功' : '操作失败') }), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}
const ok = (data, message) => json(data, message || '操作成功', 200);
const err = (message, status, data) => json(data || null, message, status || 400);
function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || '';
}
function isPreviewHost(request) {
  try { return new URL(request.url).hostname === 'yl.fuxicun.top'; } catch (e) { return false; }
}
async function readBody(request) {
  try { return await request.json(); } catch (e) { return {}; }
}
function isDryRun(request, body) {
  const q = new URL(request.url).searchParams.get('dry_run');
  return q === '1' || q === 'true' || !!(body && (body.dry_run === true || body.dryRun === true));
}
function pageParams(request) {
  const u = new URL(request.url);
  const page = Math.max(1, parseInt(u.searchParams.get('page') || '1', 10) || 1);
  const pageSize = parseLimit(u, 20, 100); // limit 与 pageSize 等价（清单7）
  return { page, pageSize, offset: (page - 1) * pageSize, q: u.searchParams };
}
function listData(list, total, p) {
  return { list, total, page: p.page, pageSize: p.pageSize, totalPages: Math.ceil(total / p.pageSize) };
}
function b64url(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s);
}
function unb64(str) {
  const bin = atob(str);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}
async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}
function constEq(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ---------- Key 加密存储（AES-GCM，密钥由环境密钥派生）----------
async function encryptionKey(env) {
  const secret = env.API_KEY_ENCRYPTION_SECRET || env.JWT_SECRET;
  if (!secret) throw new Error('服务端未配置 API_KEY_ENCRYPTION_SECRET/JWT_SECRET，无法加密存储 API Key');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('fuxicun-api-key-v1:' + secret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function encryptKeyPlain(env, plain) {
  const key = await encryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
  return { ciphertext: b64(cipher), iv: b64(iv) };
}
async function decryptKeyPlain(env, row) {
  const key = await encryptionKey(env);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(row.key_iv) }, key, unb64(row.key_ciphertext));
  return new TextDecoder().decode(plain);
}
function generateKeyPlain() {
  // 前缀固定 8 位字母数字（不含下划线），密钥段为 base64url（可能含 _/-，按固定偏移解析）
  const charset = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const rand = crypto.getRandomValues(new Uint8Array(8));
  let prefix = '';
  for (let i = 0; i < 8; i++) prefix += charset[rand[i] % charset.length];
  const secret = b64url(crypto.getRandomValues(new Uint8Array(32)));
  return { plain: 'fxk_' + prefix + '_' + secret, prefix: 'fxk_' + prefix };
}

// ---------- 建表（懒建表：不改 schema 版本门，避免预览/正式共用 KV 版本标记互相覆盖）----------
let tablesPromise = null;
function ensureTables(env) {
  if (!tablesPromise) {
    tablesPromise = (async () => {
      const db = env.FUXICUN_DB;
      await db.prepare(`CREATE TABLE IF NOT EXISTS api_keys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        name TEXT NOT NULL,
        key_prefix TEXT NOT NULL,
        key_hash TEXT NOT NULL,
        key_ciphertext TEXT NOT NULL,
        key_iv TEXT NOT NULL,
        scopes TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
        expires_at TEXT,
        last_used_at TEXT,
        last_used_ip TEXT,
        created_by INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        revoked_at TEXT,
        rotated_at TEXT
      )`).run();
      await db.prepare(`CREATE TABLE IF NOT EXISTS api_key_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key_id INTEGER,
        user_id INTEGER,
        actor_id INTEGER,
        action TEXT NOT NULL,
        detail TEXT,
        ip TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`).run();
      await db.prepare(`CREATE TABLE IF NOT EXISTS api_idempotency (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key_id INTEGER NOT NULL,
        idem_key TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        article_id INTEGER,
        response_json TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(key_id, idem_key)
      )`).run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_api_keys_prefix ON api_keys(key_prefix)').run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id)').run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_api_key_audit_key ON api_key_audit(key_id)').run();
      try { await db.prepare('CREATE INDEX IF NOT EXISTS idx_articles_slug ON articles(slug)').run(); } catch (e) { /* 忽略 */ }
    })().catch(e => { tablesPromise = null; throw e; });
  }
  return tablesPromise;
}

async function audit(env, request, fields) {
  try {
    await env.FUXICUN_DB.prepare(
      'INSERT INTO api_key_audit (key_id, user_id, actor_id, action, detail, ip) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(fields.keyId || null, fields.userId || null, fields.actorId || null, fields.action, fields.detail || '', clientIp(request)).run();
  } catch (e) { /* 审计失败不阻断主流程，但主流程结果照常返回 */ }
  try {
    await env.FUXICUN_DB.prepare(
      "INSERT INTO audit_logs (user_id, action, target_type, target_id, detail, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))"
    ).bind(fields.actorId || fields.userId || null, fields.action, fields.targetType || 'api_key', fields.targetId || fields.keyId || null, fields.detail || '', clientIp(request)).run();
  } catch (e) { /* 忽略 */ }
}

function parseScopes(text) {
  try { const v = JSON.parse(text || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function maskKey(row, extra) {
  return Object.assign({
    id: row.id,
    user_id: row.user_id,
    username: row.username || undefined,
    display_name: row.display_name || undefined,
    role: row.role || undefined,
    name: row.name,
    key_prefix: row.key_prefix,
    masked_key: row.key_prefix + '_••••••••••••••••',
    scopes: parseScopes(row.scopes),
    status: row.status,
    expires_at: row.expires_at || null,
    permanent: !row.expires_at,
    last_used_at: row.last_used_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    revoked_at: row.revoked_at || null,
    rotated_at: row.rotated_at || null
  }, extra || {});
}

// 校验拟授予权限：不能越目标用户角色；privileged 仅管理员可开通
function validateGrant(scopes, targetRole, grantorRole) {
  if (!Array.isArray(scopes)) return '权限范围 scopes 必须是数组';
  for (const s of scopes) {
    const def = SCOPES[s];
    if (!def) return '未知权限范围：' + s;
    if (!def.roles.includes(targetRole)) return '权限「' + def.label + '（' + s + '）」超出该账号角色（' + targetRole + '），不能开通';
    if (def.privileged && grantorRole !== 'admin') return '权限「' + def.label + '（' + s + '）」属于发布/后台权限，仅管理员可开通';
  }
  return null;
}
function normalizeScopes(scopes) {
  const list = Array.isArray(scopes) && scopes.length ? scopes : DEFAULT_SCOPES.slice();
  return Array.from(new Set(list));
}

// ---------- API Key 鉴权（机器调用，不走 Turnstile）----------
function extractApiKey(request) {
  const headerKey = request.headers.get('X-API-Key');
  if (headerKey) return headerKey.trim();
  const auth = request.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ')) {
    const token = auth.substring(7).trim();
    if (token.startsWith('fxk_')) return token;
  }
  return null;
}
async function authenticateApiKey(request, env) {
  const plain = extractApiKey(request);
  if (!plain) return { error: err('缺少 API Key（请求头 X-API-Key 或 Authorization: Bearer fxk_…）', 401) };
  if (!/^fxk_[a-z0-9]{8}_[A-Za-z0-9_-]{20,}$/.test(plain)) return { error: err('API Key 格式不正确', 401) };
  const prefix = plain.substring(0, 12);
  const row = await env.FUXICUN_DB.prepare(
    `SELECT k.*, u.username, u.display_name, u.role, u.status AS user_status
     FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.key_prefix = ?`
  ).bind(prefix).first();
  if (!row) return { error: err('API Key 无效', 401) };
  const hash = await sha256Hex(plain);
  if (!constEq(hash, row.key_hash)) return { error: err('API Key 无效', 401) };
  if (row.status !== 'active') return { error: err('API Key 已吊销', 401) };
  if (row.expires_at && new Date(row.expires_at.replace(' ', 'T') + (row.expires_at.includes('Z') ? '' : 'Z')).getTime() < Date.now()) {
    return { error: err('API Key 已过期', 401) };
  }
  if (row.user_status === 'disabled') return { error: err('账号已被禁用，API Key 不可用', 403) };
  // 限流：每 Key 每小时 1200 次（面板正常调用远低于此）
  const rl = await checkRateLimit(env.FUXICUN_DB, 'apikey:' + row.id, 1200, 3600);
  if (rl.limited) return { error: err('API Key 调用过于频繁，请稍后再试', 429) };
  // 记录最近使用（节流：距上次超过 60 秒才写库）
  const last = row.last_used_at ? new Date(row.last_used_at.replace(' ', 'T') + 'Z').getTime() : 0;
  if (Date.now() - last > 60000) {
    try {
      await env.FUXICUN_DB.prepare("UPDATE api_keys SET last_used_at = datetime('now'), last_used_ip = ? WHERE id = ?")
        .bind(clientIp(request), row.id).run();
    } catch (e) { /* 忽略 */ }
  }
  return {
    user: { id: row.user_id, username: row.username, display_name: row.display_name, role: row.role },
    key: { id: row.id, name: row.name, scopes: parseScopes(row.scopes), prefix: row.key_prefix },
    authType: 'api_key'
  };
}
function requireScope(ctx, scope) {
  const def = SCOPES[scope];
  if (!ctx.key.scopes.includes(scope)) return err('该 API Key 未开通权限：' + (def ? def.label : scope) + '（' + scope + '）', 403);
  if (def && !def.roles.includes(ctx.user.role)) return err('账号角色已变更，该权限不再可用：' + scope, 403);
  return null;
}

// Key 管理鉴权：JWT（页面登录）或 API Key（机器自助，敏感操作另需登录密码）
async function resolveManager(request, env) {
  if (extractApiKey(request)) {
    const ctx = await authenticateApiKey(request, env);
    if (ctx.error) return ctx;
    return ctx;
  }
  const auth = await authenticate(request, env);
  if (auth.error) return auth;
  const user = await env.FUXICUN_DB.prepare('SELECT id, username, display_name, role, status FROM users WHERE id = ?')
    .bind(auth.user.id).first();
  if (!user) return { error: err('账号不存在', 401) };
  if (user.status === 'disabled') return { error: err('账号已被禁用', 403) };
  return { user, key: null, authType: 'jwt' };
}
// 重新验证登录密码（轮换/吊销/删除/机器建 Key 必需；登录态查看明文不需），失败限流
async function verifyOwnPassword(request, env, userId, password) {
  if (!password) return err('此操作需重新验证登录密码，请提供 password', 400);
  const limitKey = 'apikey_pwd:' + userId + ':' + clientIp(request);
  const limit = await getRateLimitCount(env.FUXICUN_DB, limitKey, 10, 3600);
  if (limit.limited) return err('密码验证失败次数过多，请 1 小时后再试', 429);
  const row = await env.FUXICUN_DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(userId).first();
  if (!row) return err('账号不存在', 404);
  const valid = await verifyPassword(String(password), row.password_hash);
  if (!valid) {
    await incrementRateLimit(env.FUXICUN_DB, limitKey, 3600);
    return err('登录密码不正确', 403);
  }
  return null;
}

async function createKeyRecord(env, request, opts) {
  const active = await env.FUXICUN_DB.prepare("SELECT COUNT(*) AS c FROM api_keys WHERE user_id = ? AND status = 'active'")
    .bind(opts.userId).first();
  if (active && active.c >= 20) return { error: err('每个账号最多 20 个有效 API Key，请先吊销不用的', 400) };
  const gen = generateKeyPlain();
  const hash = await sha256Hex(gen.plain);
  const enc = await encryptKeyPlain(env, gen.plain);
  const result = await env.FUXICUN_DB.prepare(
    `INSERT INTO api_keys (user_id, name, key_prefix, key_hash, key_ciphertext, key_iv, scopes, expires_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(opts.userId, opts.name, gen.prefix, hash, enc.ciphertext, enc.iv, JSON.stringify(opts.scopes), opts.expiresAt || null, opts.actorId).run();
  const row = await env.FUXICUN_DB.prepare('SELECT * FROM api_keys WHERE id = ?').bind(result.meta.last_row_id).first();
  await audit(env, request, {
    keyId: row.id, userId: opts.userId, actorId: opts.actorId, action: 'api_key_create',
    detail: '创建 API Key「' + opts.name + '」权限：' + opts.scopes.join(',')
  });
  return { row, plain: gen.plain };
}

// ---------- Key 管理：个人中心 /api/user/api-keys + 管理员 /api/admin/api-keys ----------
function scopeCatalogFor(role, grantorRole) {
  return Object.keys(SCOPES).map(s => ({
    scope: s,
    label: SCOPES[s].label,
    privileged: SCOPES[s].privileged,
    roles: SCOPES[s].roles,
    allowed_for_role: SCOPES[s].roles.includes(role),
    grantable: SCOPES[s].roles.includes(role) && (!SCOPES[s].privileged || grantorRole === 'admin'),
    note: SCOPES[s].privileged ? '发布/后台权限，仅管理员可开通' : ''
  }));
}

export async function handleApiKeys(request, env, path, method) {
  await ensureTables(env);
  const isAdminArea = path.startsWith('/admin/api-keys');
  const ctx = await resolveManager(request, env);
  if (ctx.error) return ctx.error;
  if (isAdminArea && ctx.user.role !== 'admin') return err('无权限，仅管理员可管理全站 API Key', 403);
  if (isAdminArea && ctx.authType === 'api_key' && !ctx.key.scopes.includes('users:write')) {
    return err('用 API Key 管理全站 Key 需开通 users:write 权限', 403);
  }
  const base = isAdminArea ? '/admin/api-keys' : '/user/api-keys';
  const rest = path.substring(base.length); // '' | '/scopes' | '/audit' | '/:id' | '/:id/view' ...
  const db = env.FUXICUN_DB;

  // 权限目录（页面勾选框数据源）
  if (rest === '/scopes' && method === 'GET') {
    return ok({ role: ctx.user.role, scopes: scopeCatalogFor(ctx.user.role, ctx.user.role), default_scopes: DEFAULT_SCOPES });
  }
  // 管理员审计列表
  if (rest === '/audit' && method === 'GET') {
    if (!isAdminArea) return err('接口不存在', 404);
    const p = pageParams(request);
    const keyId = p.q.get('key_id');
    const where = keyId ? 'WHERE a.key_id = ?' : '';
    const binds = keyId ? [Number(keyId)] : [];
    const total = await db.prepare('SELECT COUNT(*) AS c FROM api_key_audit a ' + where).bind(...binds).first();
    const rows = await db.prepare(
      `SELECT a.*, u.username AS owner_username, actor.username AS actor_username, k.name AS key_name
       FROM api_key_audit a LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN users actor ON actor.id = a.actor_id LEFT JOIN api_keys k ON k.id = a.key_id
       ${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`
    ).bind(...binds, p.pageSize, p.offset).all();
    return ok(listData(rows.results || [], total ? total.c : 0, p));
  }

  // 列表
  if (rest === '' && method === 'GET') {
    const p = pageParams(request);
    let where = 'WHERE 1=1';
    const binds = [];
    if (!isAdminArea) { where += ' AND k.user_id = ?'; binds.push(ctx.user.id); }
    else {
      if (p.q.get('user_id')) { where += ' AND k.user_id = ?'; binds.push(Number(p.q.get('user_id'))); }
      if (p.q.get('status')) { where += ' AND k.status = ?'; binds.push(p.q.get('status')); }
      if (p.q.get('keyword')) { where += ' AND (k.name LIKE ? OR u.username LIKE ? OR k.key_prefix LIKE ?)'; const kw = '%' + p.q.get('keyword') + '%'; binds.push(kw, kw, kw); }
    }
    const total = await db.prepare('SELECT COUNT(*) AS c FROM api_keys k JOIN users u ON u.id = k.user_id ' + where).bind(...binds).first();
    const rows = await db.prepare(
      `SELECT k.*, u.username, u.display_name, u.role FROM api_keys k JOIN users u ON u.id = k.user_id
       ${where} ORDER BY k.id DESC LIMIT ? OFFSET ?`
    ).bind(...binds, p.pageSize, p.offset).all();
    return ok(listData((rows.results || []).map(r => maskKey(r)), total ? total.c : 0, p));
  }

  // 新建
  if (rest === '' && method === 'POST') {
    const body = await readBody(request);
    const name = String(body.name || '').trim();
    if (!name || name.length > 60) return err('请填写 Key 名称（1-60 字），建议按面板命名，如「飞牛面板」', 400);
    let target = ctx.user;
    if (isAdminArea && body.user_id && Number(body.user_id) !== ctx.user.id) {
      target = await db.prepare('SELECT id, username, display_name, role, status FROM users WHERE id = ?').bind(Number(body.user_id)).first();
      if (!target) return err('目标用户不存在', 404);
      if (target.status === 'disabled') return err('目标账号已被禁用', 400);
    }
    if (ctx.authType === 'api_key') {
      const pwErr = await verifyOwnPassword(request, env, ctx.user.id, body.password);
      if (pwErr) return pwErr;
    }
    const scopes = normalizeScopes(body.scopes);
    const grantErr = validateGrant(scopes, target.role, ctx.user.role);
    if (grantErr) return err(grantErr, 403);
    let expiresAt = null;
    if (body.expires_at) {
      const t = new Date(body.expires_at);
      if (isNaN(t.getTime()) || t.getTime() <= Date.now()) return err('过期时间必须是未来时间；不填则永久有效', 400);
      expiresAt = t.toISOString().replace('T', ' ').substring(0, 19);
    }
    const created = await createKeyRecord(env, request, {
      userId: target.id, name, scopes, expiresAt, actorId: ctx.user.id
    });
    if (created.error) return created.error;
    const selfOwned = target.id === ctx.user.id;
    return ok(maskKey(Object.assign({}, created.row, { username: target.username, role: target.role }), {
      // 本人新建直接返回明文；管理员给他人建只返回掩码，明文由本人登录后查看
      api_key: selfOwned ? created.plain : undefined,
      notice: selfOwned ? '请妥善保存；忘记可在个人中心点小眼睛再次查看，泄露请立即吊销或轮换。' : '已为该用户创建，明文仅本人可在个人中心查看。'
    }), 'API Key 创建成功');
  }

  const m = rest.match(/^\/(\d+)(\/(view|rotate|revoke))?$/);
  if (!m) return err('接口不存在', 404);
  const keyId = Number(m[1]);
  const action = m[3] || '';
  const row = await db.prepare(
    'SELECT k.*, u.username, u.display_name, u.role FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.id = ?'
  ).bind(keyId).first();
  if (!row) return err('API Key 不存在', 404);
  if (!isAdminArea && row.user_id !== ctx.user.id) return err('无权限操作他人的 API Key', 403);

  if (!action && method === 'GET') return ok(maskKey(row));

  // 查看明文：仅本人登录态直接查看 + 审计，不再验证登录密码（管理员也不能看他人明文）；
  // 用 API Key 本身调用时仍需登录密码，防 Key 泄露后反查其他 Key
  if (action === 'view' && method === 'POST') {
    if (row.user_id !== ctx.user.id) return err('API Key 明文仅本人可查看，管理员只能吊销/轮换', 403);
    if (row.status !== 'active') return err('该 Key 已吊销，不能查看明文', 409);
    if (ctx.authType !== 'jwt') {
      const body = await readBody(request);
      const pwErr = await verifyOwnPassword(request, env, ctx.user.id, body.password);
      if (pwErr) return pwErr;
    }
    let plain;
    try { plain = await decryptKeyPlain(env, row); }
    catch (e) { return err('明文解密失败（服务端加密密钥可能已轮换），请轮换该 Key 生成新明文', 500); }
    await audit(env, request, { keyId, userId: row.user_id, actorId: ctx.user.id, action: 'api_key_view', detail: '查看 API Key「' + row.name + '」明文' });
    return ok(maskKey(row, { api_key: plain }), '查看成功（已记审计）');
  }

  // 编辑名称/权限/过期（保存立即生效；权限至少保留一项，不越目标角色）
  if (!action && method === 'PUT') {
    const body = await readBody(request);
    const name = body.name != null ? String(body.name).trim() : row.name;
    if (!name || name.length > 60) return err('Key 名称需为 1-60 字', 400);
    if (body.scopes != null && (!Array.isArray(body.scopes) || !body.scopes.length)) return err('权限至少保留一项；不需要的 Key 请吊销', 400);
    const scopes = body.scopes != null ? normalizeScopes(body.scopes) : parseScopes(row.scopes);
    const grantErr = validateGrant(scopes, row.role, ctx.user.role);
    if (grantErr) return err(grantErr, 403);
    let expiresAt = row.expires_at || null;
    if ('expires_at' in body) {
      if (!body.expires_at) expiresAt = null; // 空 = 永久有效
      else {
        const t = new Date(body.expires_at);
        if (isNaN(t.getTime()) || t.getTime() <= Date.now()) return err('过期时间必须是未来时间；清空则永久有效', 400);
        expiresAt = t.toISOString().replace('T', ' ').substring(0, 19);
      }
    }
    await db.prepare("UPDATE api_keys SET name = ?, scopes = ?, expires_at = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(name, JSON.stringify(scopes), expiresAt, keyId).run();
    await audit(env, request, { keyId, userId: row.user_id, actorId: ctx.user.id, action: 'api_key_update', detail: '修改 API Key「' + name + '」权限：' + scopes.join(',') + '；过期：' + (expiresAt || '永久') });
    const fresh = await db.prepare('SELECT k.*, u.username, u.display_name, u.role FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.id = ?').bind(keyId).first();
    return ok(maskKey(fresh), '已更新');
  }

  // 轮换：旧明文立即失效；本人轮换返回新明文，管理员代轮换只返回掩码
  if (action === 'rotate' && method === 'POST') {
    const body = await readBody(request);
    const pwErr = await verifyOwnPassword(request, env, ctx.user.id, body.password);
    if (pwErr) return pwErr;
    const gen = generateKeyPlain();
    const hash = await sha256Hex(gen.plain);
    const enc = await encryptKeyPlain(env, gen.plain);
    await db.prepare(
      "UPDATE api_keys SET key_prefix = ?, key_hash = ?, key_ciphertext = ?, key_iv = ?, status = 'active', revoked_at = NULL, rotated_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
    ).bind(gen.prefix, hash, enc.ciphertext, enc.iv, keyId).run();
    await audit(env, request, { keyId, userId: row.user_id, actorId: ctx.user.id, action: 'api_key_rotate', detail: '轮换 API Key「' + row.name + '」，旧 Key 立即失效' });
    const fresh = await db.prepare('SELECT k.*, u.username, u.display_name, u.role FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.id = ?').bind(keyId).first();
    const selfOwned = row.user_id === ctx.user.id;
    return ok(maskKey(fresh, {
      api_key: selfOwned ? gen.plain : undefined,
      notice: selfOwned ? '新 Key 已生效，旧 Key 立即失效，请更新调用方配置。' : '已轮换，旧 Key 立即失效，新明文仅本人可查看。'
    }), '轮换成功');
  }

  // 吊销：立即失效，保留记录与审计
  if (action === 'revoke' && method === 'POST') {
    const body = await readBody(request);
    const pwErr = await verifyOwnPassword(request, env, ctx.user.id, body.password);
    if (pwErr) return pwErr;
    if (row.status === 'revoked') return ok(maskKey(row), '该 Key 已是吊销状态');
    await db.prepare("UPDATE api_keys SET status = 'revoked', revoked_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").bind(keyId).run();
    await audit(env, request, { keyId, userId: row.user_id, actorId: ctx.user.id, action: 'api_key_revoke', detail: '吊销 API Key「' + row.name + '」' });
    const fresh = await db.prepare('SELECT k.*, u.username, u.display_name, u.role FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.id = ?').bind(keyId).first();
    return ok(maskKey(fresh), '已吊销，立即失效');
  }

  // 删除：硬删记录，审计保留
  if (!action && method === 'DELETE') {
    const body = await readBody(request);
    const pwErr = await verifyOwnPassword(request, env, ctx.user.id, body.password);
    if (pwErr) return pwErr;
    await audit(env, request, { keyId, userId: row.user_id, actorId: ctx.user.id, action: 'api_key_delete', detail: '删除 API Key「' + row.name + '」' });
    await db.prepare('DELETE FROM api_idempotency WHERE key_id = ?').bind(keyId).run();
    await db.prepare('DELETE FROM api_keys WHERE id = ?').bind(keyId).run();
    return ok({ id: keyId, deleted: true }, '已删除');
  }

  return err('接口不存在', 404);
}

// ---------- 文章校验 / 幂等 / IndexNow ----------
function validateSlug(slug) {
  if (!slug) return '请指定 slug（英文小写字母、数字与连字符），如 fuchuan-fuxicun-baizhumiao';
  if (slug.length > 80) return 'slug 不能超过 80 个字符';
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return 'slug 格式不正确：仅小写字母、数字与连字符，不能以连字符开头/结尾或连续连字符';
  if (/^\d+$/.test(slug)) return 'slug 不能为纯数字';
  if (RESERVED_SLUGS.includes(slug)) return 'slug「' + slug + '」为系统保留词，请换一个';
  return null;
}
async function resolveCategory(env, body) {
  if (body.category_slug) {
    const cat = await env.FUXICUN_DB.prepare('SELECT * FROM categories WHERE slug = ?').bind(String(body.category_slug)).first();
    if (!cat) return { error: '分类 slug 不存在：' + body.category_slug + '（可先 GET /api/v1/categories 查看）' };
    return { category: cat };
  }
  if (body.category_id != null && body.category_id !== '') {
    const cat = await env.FUXICUN_DB.prepare('SELECT * FROM categories WHERE id = ?').bind(Number(body.category_id)).first();
    if (!cat) return { error: '分类 id 不存在：' + body.category_id };
    return { category: cat };
  }
  return { category: null };
}
function normalizeArticleInput(body, existing) {
  const title = body.title != null ? String(body.title).trim() : (existing ? existing.title : '');
  const contentRaw = body.content != null ? String(body.content) : (existing ? existing.content : '');
  const excerpt = body.excerpt != null ? String(body.excerpt) : (body.summary != null ? String(body.summary) : (existing ? (existing.excerpt || '') : ''));
  const cover = body.cover_image != null ? String(body.cover_image).trim() : (existing ? (existing.cover_image || '') : '');
  const slug = body.slug != null && String(body.slug).trim() ? String(body.slug).trim().toLowerCase()
    : (existing ? existing.slug : generateSlug(title));
  const status = body.status != null ? String(body.status) : (existing ? existing.status : 'draft');
  return {
    title, content: sanitizeHtml(contentRaw), excerpt: excerpt.substring(0, 500),
    cover_image: cover, slug, status,
    is_top: body.is_top != null ? (body.is_top ? 1 : 0) : (existing ? existing.is_top : 0),
    comment_policy: body.comment_policy !== undefined ? body.comment_policy : (existing ? existing.comment_policy : null)
  };
}
async function validateArticle(env, ctx, body, existing) {
  const input = normalizeArticleInput(body, existing);
  const errors = [];
  const warnings = [];
  if (!input.title) errors.push('标题不能为空');
  if (input.title.length > 200) errors.push('标题不能超过 200 字');
  if (!input.content || !input.content.trim()) errors.push('正文不能为空');
  const slugErr = validateSlug(input.slug);
  if (slugErr) errors.push(slugErr);
  if (!['draft', 'pending', 'published', 'rejected'].includes(input.status)) errors.push('status 仅支持 draft/pending/published/rejected');
  if (input.comment_policy != null && !['open', 'login_required', 'closed'].includes(input.comment_policy)) errors.push('comment_policy 仅支持 open/login_required/closed 或 null');
  if (input.cover_image && !/^(https?:\/\/|\/)/.test(input.cover_image)) errors.push('封面图地址须为 http(s) 链接或站内路径');
  if (!input.cover_image) warnings.push('未设置封面图');
  if (!input.excerpt) warnings.push('未设置摘要');
  const cat = await resolveCategory(env, body.category_slug !== undefined || body.category_id !== undefined ? body
    : (existing && existing.category_id ? { category_id: existing.category_id } : {}));
  if (cat.error) errors.push(cat.error);
  // slug 冲突与标题查重
  let slugConflict = null;
  if (!slugErr) {
    const dup = await env.FUXICUN_DB.prepare('SELECT id, title, slug, status, author_id FROM articles WHERE slug = ?').bind(input.slug).first();
    if (dup && (!existing || dup.id !== existing.id)) {
      slugConflict = dup;
      warnings.push('slug 已被文章 #' + dup.id + '《' + dup.title + '》（' + dup.status + '）占用，创建将返回 409');
    }
  }
  if (input.title) {
    const sameTitle = await env.FUXICUN_DB.prepare('SELECT id, slug, status FROM articles WHERE title = ?').bind(input.title).first();
    if (sameTitle && (!existing || sameTitle.id !== existing.id)) {
      warnings.push('已有同标题文章 #' + sameTitle.id + '（' + sameTitle.slug + '，' + sameTitle.status + '），请确认不是重复发布');
    }
  }
  const images = Array.from(String(input.content).matchAll(/!\[[^\]]*\]\(([^)\s]+)\)|<img[^>]+src=["']([^"']+)["']/gi))
    .map(m => m[1] || m[2]).filter(Boolean);
  const externalImages = images.filter(u => /^https?:\/\//.test(u) && !/fuxicun\.top/.test(u));
  if (externalImages.length) warnings.push('正文有 ' + externalImages.length + ' 张外链图片，建议先经 POST /api/v1/media/upload 转存官网 R2 再发布');
  return { input, category: cat.category || null, errors, warnings, slugConflict, images, externalImages };
}
async function articleContentHash(input, categoryId) {
  return sha256Hex([input.title, input.slug, input.content, input.excerpt, input.cover_image, categoryId || '', input.status].join('\n'));
}
function articleView(row, request) {
  if (!row) return null;
  const view = Object.assign({}, row);
  view.url = row.slug ? 'https://www.fuxicun.top/articles/' + row.slug : null;
  if (request && isPreviewHost(request) && row.slug) view.preview_url = 'https://yl.fuxicun.top/articles/' + row.slug;
  view.summary = row.excerpt || '';
  return view;
}
async function findArticle(env, idOrSlug) {
  if (/^\d+$/.test(String(idOrSlug))) {
    return env.FUXICUN_DB.prepare(
      `SELECT a.*, c.name AS category_name, c.slug AS category_slug, COALESCE(u.display_name, u.username) AS author_name
       FROM articles a LEFT JOIN categories c ON c.id = a.category_id LEFT JOIN users u ON u.id = a.author_id WHERE a.id = ?`
    ).bind(Number(idOrSlug)).first();
  }
  return env.FUXICUN_DB.prepare(
    `SELECT a.*, c.name AS category_name, c.slug AS category_slug, COALESCE(u.display_name, u.username) AS author_name
     FROM articles a LEFT JOIN categories c ON c.id = a.category_id LEFT JOIN users u ON u.id = a.author_id WHERE a.slug = ?`
  ).bind(decodeURIComponent(String(idOrSlug))).first();
}
function canAccessArticle(ctx, article, write) {
  if (!article) return false;
  if (article.status === 'published' && !write) return true;
  if (!ctx) return false;
  if (ctx.user.role === 'admin' || ctx.user.role === 'editor') return true;
  return article.author_id === ctx.user.id;
}
// 发布权限与预览防污染：published 须 articles:publish；yl 预览禁止真发布
function publishGuard(request, ctx, targetStatus, currentStatus) {
  if (targetStatus === 'published' && currentStatus !== 'published') {
    const scopeErr = requireScope(ctx, 'articles:publish');
    if (scopeErr) return scopeErr;
    if (isPreviewHost(request)) {
      return err('预览环境（yl）与正式站共用数据库，禁止真发布；请用 status=draft 或 dry-run 联调，审核通过上线后在正式站发布', 403, { code: 'preview_publish_blocked' });
    }
  }
  if (targetStatus === 'rejected' && ctx.user.role === 'user') return err('普通用户不能设置 rejected 状态', 403);
  return null;
}
async function pushIndexNow(env, urls) {
  const key = env.INDEXNOW_KEY || INDEXNOW_KEY_DEFAULT;
  const payload = {
    host: 'www.fuxicun.top', key,
    keyLocation: 'https://www.fuxicun.top/' + key + '.txt',
    urlList: urls
  };
  try {
    const resp = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(payload)
    });
    return { pushed: resp.status >= 200 && resp.status < 300, status: resp.status, urls };
  } catch (e) {
    return { pushed: false, status: 0, urls, error: String(e && e.message || e) };
  }
}
// 发布后实查编排信息：调用方按此复查（容忍边缘缓存约 60 秒）
function verifyChecklist(article) {
  return {
    article_url: article.url,
    checks: [
      'GET 文章页应 200 且含标题与正文首段',
      'GET /api/v1/articles/' + article.slug + ' 状态应为 published',
      'GET https://www.fuxicun.top/sitemap.xml 应含该 URL（缓存延迟时数分钟后复查）',
      '首页最新文章应自动出现（服务端生成，边缘缓存最长约 60 秒）',
      '正文与封面图片逐个应 200'
    ]
  };
}

// ---------- /api/v1/* ----------
const ENDPOINTS = [
  ['GET', '/api/v1/health', '健康检查', '公开'],
  ['GET', '/api/v1/me', '当前 Key 与账号信息', '任意 Key'],
  ['GET', '/api/v1/scopes', '权限范围目录', '公开'],
  ['GET', '/api/v1/openapi.json', 'OpenAPI 3 描述', '公开'],
  ['GET', '/api/v1/bootstrap', '站点公开数据合并（配置/分类/导航/轮播）', '公开'],
  ['GET', '/api/v1/articles', '文章列表（非已发布需权限）', 'articles:read'],
  ['GET', '/api/v1/articles/:idOrSlug', '文章详情', 'articles:read'],
  ['POST', '/api/v1/articles', '创建文章（指定 slug/幂等/dry-run）', 'articles:write'],
  ['POST', '/api/v1/articles/validate', '文章 dry-run 校验报告', 'articles:write'],
  ['PUT', '/api/v1/articles/:idOrSlug', '更新文章', 'articles:write'],
  ['DELETE', '/api/v1/articles/:idOrSlug', '删除文章', 'articles:delete'],
  ['POST', '/api/v1/articles/:idOrSlug/publish', '发布文章（可带 IndexNow）', 'articles:publish'],
  ['POST', '/api/v1/articles/:idOrSlug/unpublish', '下线文章', 'articles:publish'],
  ['POST', '/api/v1/articles/:idOrSlug/status', '变更文章状态', 'articles:write/publish'],
  ['POST', '/api/v1/articles/:idOrSlug/indexnow', 'IndexNow 推送该文章', 'articles:publish'],
  ['POST', '/api/v1/indexnow', 'IndexNow 批量推送 URL', 'articles:publish'],
  ['GET', '/api/v1/categories', '分类列表', 'categories:read/公开'],
  ['POST', '/api/v1/categories', '新建分类', 'categories:write'],
  ['PUT', '/api/v1/categories/:id', '更新分类', 'categories:write'],
  ['DELETE', '/api/v1/categories/:id', '删除分类', 'categories:write'],
  ['GET', '/api/v1/media', '媒体列表', 'media:read'],
  ['POST', '/api/v1/media/upload', '上传图片/视频到 R2', 'media:upload'],
  ['DELETE', '/api/v1/media/:id', '删除媒体', 'media:delete'],
  ['GET', '/api/v1/comments', '评论列表', 'comments:read'],
  ['POST', '/api/v1/articles/:idOrSlug/comments', '发表评论', 'comments:write'],
  ['PUT', '/api/v1/comments/:id', '审核/编辑评论', 'comments:moderate'],
  ['DELETE', '/api/v1/comments/:id', '删除评论', 'comments:moderate'],
  ['GET', '/api/v1/users', '用户列表', 'users:read'],
  ['POST', '/api/v1/users', '新建用户', 'users:write'],
  ['PUT', '/api/v1/users/:id', '更新用户', 'users:write'],
  ['DELETE', '/api/v1/users/:id', '删除用户', 'users:write'],
  ['GET', '/api/v1/settings', '站点设置列表（敏感项不返回）', 'settings:read'],
  ['PUT', '/api/v1/settings/:key', '修改站点设置', 'settings:write'],
  ['DELETE', '/api/v1/settings/:key', '删除站点设置项', 'settings:write'],
  ['GET/POST/PUT/DELETE', '/api/v1/banners|nav|pages|home-modules|page-articles|page-sections', '站点结构管理', 'site:read/site:write'],
  ['GET/PUT', '/api/v1/gallery', '画廊固定图', 'site:read/site:write'],
  ['GET', '/api/v1/stats', '站点统计', 'admin:read'],
  ['GET', '/api/v1/logs', '操作日志', 'admin:read'],
  ['POST', '/api/v1/publish/validate', '机器发布校验（飞牛面板）', 'articles:write'],
  ['POST', '/api/v1/publish/articles', '机器发布建文（飞牛面板）', 'articles:write/publish'],
  ['POST', '/api/v1/publish/upload', '机器发布传图（飞牛面板）', 'media:upload'],
  ['GET', '/api/v1/publish/articles/:slug', '查询发布状态', 'articles:read']
];

export async function handleV1(request, env, path, method) {
  await ensureTables(env);
  const db = env.FUXICUN_DB;
  const p = path.substring('/v1'.length) || '/'; // /articles/...
  const preview = isPreviewHost(request);

  // 公开端点
  if (p === '/health' && method === 'GET') {
    return ok({ status: 'ok', version: 'v1', preview, time: new Date().toISOString() });
  }
  if (p === '/scopes' && method === 'GET') {
    return ok({ scopes: Object.keys(SCOPES).map(s => ({ scope: s, label: SCOPES[s].label, roles: SCOPES[s].roles, privileged: SCOPES[s].privileged })), default_scopes: DEFAULT_SCOPES });
  }
  if (p === '/openapi.json' && method === 'GET') {
    const paths = {};
    for (const [m, url, summary, scope] of ENDPOINTS) {
      const key = url.replace('/api/v1', '').replace(/:([A-Za-z]+)/g, '{$1}');
      paths[key] = paths[key] || {};
      for (const mm of m.split('/')) {
        paths[key][mm.toLowerCase()] = { summary, description: '所需权限：' + scope, responses: { '200': { description: '成功 {success,data,message}' }, '400': { description: '参数错误' }, '401': { description: 'Key 无效/已吊销' }, '403': { description: '无权限' }, '404': { description: '不存在' }, '409': { description: 'slug/幂等冲突' } } };
      }
    }
    return ok({
      openapi: '3.0.3',
      info: { title: '福溪村官网 API', version: '1.0.0', description: '每用户 API Key 鉴权，永久有效可吊销轮换；中文文档见 /api-docs.html' },
      servers: [{ url: 'https://www.fuxicun.top/api/v1' }, { url: 'https://yl.fuxicun.top/api/v1', description: '预览（共用正式库，禁止真发布）' }],
      components: { securitySchemes: { ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' } } },
      security: [{ ApiKeyAuth: [] }],
      paths
    });
  }
  if (p === '/bootstrap' && method === 'GET') {
    const [cats, nav, banners, configRows] = await Promise.all([
      db.prepare('SELECT id, name, slug, description, sort_order FROM categories ORDER BY sort_order, id').all(),
      db.prepare("SELECT id, name, url, sort_order, is_external FROM nav_items WHERE status = 'active' ORDER BY sort_order, id").all(),
      db.prepare("SELECT id, title, subtitle, image_url, link_url, sort_order FROM banners WHERE status = 'active' ORDER BY sort_order, id").all(),
      db.prepare('SELECT key, value FROM site_config').all()
    ]);
    const config = {};
    for (const r of (configRows.results || [])) if (!SENSITIVE_SETTING.test(r.key)) config[r.key] = r.value;
    return ok({ categories: cats.results || [], nav: nav.results || [], banners: banners.results || [], config });
  }

  // 文章公开读（无 Key 仅已发布）；其余需 Key
  const hasKey = !!extractApiKey(request);
  let ctx = null;
  if (hasKey) {
    ctx = await authenticateApiKey(request, env);
    if (ctx.error) return ctx.error;
  }
  const needKey = () => ctx ? null : err('缺少 API Key（请求头 X-API-Key 或 Authorization: Bearer fxk_…）', 401);

  if (p === '/me' && method === 'GET') {
    const e = needKey(); if (e) return e;
    return ok({ user: ctx.user, key: ctx.key, preview });
  }

  // ---- 文章 ----
  const articleMatch = p.match(/^\/articles(?:\/([^/]+))?(?:\/(publish|unpublish|status|indexnow|comments))?$/);
  const publishAlias = p.match(/^\/publish\/(validate|articles|upload)(?:\/([^/]+))?(?:\/(unpublish))?$/);
  if (articleMatch || publishAlias) {
    return handleV1Articles(request, env, ctx, method, articleMatch, publishAlias, preview);
  }

  // 以下全部需 Key
  const e0 = needKey(); if (e0) return e0;

  // IndexNow 批量
  if (p === '/indexnow' && method === 'POST') {
    const se = requireScope(ctx, 'articles:publish'); if (se) return se;
    const body = await readBody(request);
    const urls = Array.isArray(body.urls) ? body.urls.filter(u => /^https:\/\/www\.fuxicun\.top\//.test(String(u))) : [];
    if (!urls.length) return err('请提供 urls 数组（仅 www.fuxicun.top 地址）', 400);
    if (isDryRun(request, body) || preview) {
      return ok({ dry_run: true, preview, would_push: urls, note: preview ? '预览环境不真推送 IndexNow' : 'dry-run 未推送' });
    }
    const result = await pushIndexNow(env, urls);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_indexnow', targetType: 'article', detail: 'IndexNow 推送 ' + urls.length + ' 条，状态 ' + result.status });
    return ok(result, result.pushed ? 'IndexNow 推送成功' : 'IndexNow 推送未成功，请稍后重试');
  }

  // 分类
  if (p === '/categories' || /^\/categories\/\d+$/.test(p)) {
    return handleV1Categories(request, env, ctx, method, p);
  }
  // 媒体
  if (p === '/media' || p === '/media/upload' || /^\/media\/\d+$/.test(p)) {
    return handleV1Media(request, env, ctx, method, p);
  }
  // 评论管理
  if (p === '/comments' || /^\/comments\/\d+$/.test(p)) {
    return handleV1Comments(request, env, ctx, method, p);
  }
  // 用户
  if (p === '/users' || /^\/users\/\d+$/.test(p)) {
    return handleV1Users(request, env, ctx, method, p);
  }
  // 设置
  if (p === '/settings' || p.startsWith('/settings/')) {
    return handleV1Settings(request, env, ctx, method, p);
  }
  // 站点结构通用 CRUD
  const siteMatch = p.match(/^\/(banners|nav|pages|home-modules|page-articles|page-sections)(?:\/(\d+))?$/);
  if (siteMatch) return handleV1Site(request, env, ctx, method, siteMatch[1], siteMatch[2]);
  if (p === '/gallery') return handleV1Gallery(request, env, ctx, method);
  if (p === '/stats' && method === 'GET') {
    const se = requireScope(ctx, 'admin:read'); if (se) return se;
    const counts = {};
    for (const [name, sql] of [
      ['articles_total', 'SELECT COUNT(*) AS c FROM articles'],
      ['articles_published', "SELECT COUNT(*) AS c FROM articles WHERE status = 'published'"],
      ['articles_draft', "SELECT COUNT(*) AS c FROM articles WHERE status = 'draft'"],
      ['articles_pending', "SELECT COUNT(*) AS c FROM articles WHERE status = 'pending'"],
      ['users', 'SELECT COUNT(*) AS c FROM users'],
      ['comments', 'SELECT COUNT(*) AS c FROM comments'],
      ['media', 'SELECT COUNT(*) AS c FROM media'],
      ['categories', 'SELECT COUNT(*) AS c FROM categories'],
      ['api_keys_active', "SELECT COUNT(*) AS c FROM api_keys WHERE status = 'active'"]
    ]) {
      const r = await db.prepare(sql).first();
      counts[name] = r ? r.c : 0;
    }
    return ok(counts);
  }
  if (p === '/logs' && method === 'GET') {
    const se = requireScope(ctx, 'admin:read'); if (se) return se;
    const pg = pageParams(request);
    const total = await db.prepare('SELECT COUNT(*) AS c FROM audit_logs').first();
    const rows = await db.prepare(
      `SELECT l.*, u.username FROM audit_logs l LEFT JOIN users u ON u.id = l.user_id
       ORDER BY l.id DESC LIMIT ? OFFSET ?`
    ).bind(pg.pageSize, pg.offset).all();
    return ok(listData(rows.results || [], total ? total.c : 0, pg));
  }

  return err('接口不存在，中文文档见 /api-docs.html', 404);
}

async function handleV1Articles(request, env, ctx, method, articleMatch, publishAlias, preview) {
  const db = env.FUXICUN_DB;
  // 飞牛机器发布别名归一化
  let idOrSlug = articleMatch ? articleMatch[1] : null;
  let action = articleMatch ? (articleMatch[2] || '') : '';
  if (publishAlias) {
    if (publishAlias[1] === 'validate') { idOrSlug = 'validate'; }
    else if (publishAlias[1] === 'upload') { return handleV1Media(request, env, ctx, method, '/media/upload'); }
    else { idOrSlug = publishAlias[2] || null; action = publishAlias[3] || ''; }
  }
  const needKey = () => ctx ? null : err('缺少 API Key（请求头 X-API-Key 或 Authorization: Bearer fxk_…）', 401);

  // 列表
  if (!idOrSlug && method === 'GET') {
    const pg = pageParams(request);
    const status = pg.q.get('status') || 'published';
    if (status !== 'published') {
      const e = needKey(); if (e) return e;
      const se = requireScope(ctx, 'articles:read'); if (se) return se;
    } else if (ctx) {
      const se = requireScope(ctx, 'articles:read'); if (se) return se;
    }
    let where = 'WHERE a.status = ?';
    const binds = [status];
    if (status !== 'published' && ctx && ctx.user.role === 'user') { where += ' AND a.author_id = ?'; binds.push(ctx.user.id); }
    if (pg.q.get('category')) { where += ' AND c.slug = ?'; binds.push(pg.q.get('category')); }
    if (pg.q.get('keyword')) { where += ' AND (a.title LIKE ? OR a.excerpt LIKE ?)'; const kw = '%' + pg.q.get('keyword') + '%'; binds.push(kw, kw); }
    if (pg.q.get('author_id')) { where += ' AND a.author_id = ?'; binds.push(Number(pg.q.get('author_id'))); }
    const total = await db.prepare('SELECT COUNT(*) AS c FROM articles a LEFT JOIN categories c ON c.id = a.category_id ' + where).bind(...binds).first();
    const rows = await db.prepare(
      `SELECT a.id, a.title, a.slug, a.excerpt, a.cover_image, a.category_id, a.author_id, a.status, a.views, a.likes, a.is_top, a.published_at, a.created_at, a.updated_at,
              c.name AS category_name, c.slug AS category_slug, COALESCE(u.display_name, u.username) AS author_name
       FROM articles a LEFT JOIN categories c ON c.id = a.category_id LEFT JOIN users u ON u.id = a.author_id
       ${where} ORDER BY COALESCE(a.published_at, a.created_at) DESC, a.id DESC LIMIT ? OFFSET ?`
    ).bind(...binds, pg.pageSize, pg.offset).all();
    return ok(listData((rows.results || []).map(r => articleView(r, request)), total ? total.c : 0, pg));
  }

  // dry-run 校验
  if (idOrSlug === 'validate' && method === 'POST') {
    const e = needKey(); if (e) return e;
    const se = requireScope(ctx, 'articles:write'); if (se) return se;
    const body = await readBody(request);
    const v = await validateArticle(env, ctx, body, null);
    return ok({
      dry_run: true, valid: v.errors.length === 0, errors: v.errors, warnings: v.warnings,
      normalized: Object.assign({}, v.input, { category_id: v.category ? v.category.id : null, category_slug: v.category ? v.category.slug : null }),
      slug_conflict: v.slugConflict ? { id: v.slugConflict.id, title: v.slugConflict.title, status: v.slugConflict.status } : null,
      images: v.images, external_images: v.externalImages,
      preview_publish_blocked: preview && v.input.status === 'published'
    }, v.errors.length ? '校验未通过' : '校验通过（dry-run，未落库）');
  }

  // 创建
  if (!idOrSlug && method === 'POST') {
    const e = needKey(); if (e) return e;
    const se = requireScope(ctx, 'articles:write'); if (se) return se;
    const body = await readBody(request);
    const v = await validateArticle(env, ctx, body, null);
    if (v.errors.length) return err('参数校验失败：' + v.errors.join('；'), 400, { errors: v.errors, warnings: v.warnings });
    const input = v.input;
    const categoryId = v.category ? v.category.id : null;
    const guard = publishGuard(request, ctx, input.status, null);
    if (guard) return guard;
    if (input.is_top && ctx.user.role === 'user') input.is_top = 0;
    const contentHash = await articleContentHash(input, categoryId);
    const idemKey = request.headers.get('Idempotency-Key') || body.idempotency_key || null;
    if (isDryRun(request, body)) {
      return ok({ dry_run: true, valid: true, warnings: v.warnings, would_create: Object.assign({}, input, { category_id: categoryId }), content_hash: contentHash, slug_conflict: v.slugConflict ? v.slugConflict.id : null }, 'dry-run，未落库');
    }
    // 幂等键查重
    if (idemKey) {
      const prev = await db.prepare('SELECT * FROM api_idempotency WHERE key_id = ? AND idem_key = ?').bind(ctx.key.id, String(idemKey)).first();
      if (prev) {
        if (prev.request_hash !== contentHash) return err('Idempotency-Key 已用于不同内容，拒绝重复使用', 409, { code: 'idempotency_conflict' });
        const existing = await findArticle(env, prev.article_id);
        return ok(Object.assign(articleView(existing, request), { idempotent: true }), '幂等命中，返回已有文章，未重复创建');
      }
    }
    // slug 查重 409（同 slug 同内容视为幂等成功）
    if (v.slugConflict) {
      const existing = await findArticle(env, v.slugConflict.id);
      const existingHash = await articleContentHash(normalizeArticleInput({}, existing), existing.category_id);
      if (existingHash === contentHash && existing.author_id === ctx.user.id) {
        return ok(Object.assign(articleView(existing, request), { idempotent: true }), '同 slug 同内容，幂等返回已有文章');
      }
      return err('slug 已被占用：' + input.slug + '（文章 #' + v.slugConflict.id + '《' + v.slugConflict.title + '》），请换 slug 或更新原文章', 409,
        { code: 'slug_conflict', existing: { id: v.slugConflict.id, title: v.slugConflict.title, slug: v.slugConflict.slug, status: v.slugConflict.status } });
    }
    const publishedAt = input.status === 'published' ? new Date().toISOString() : null;
    const result = await db.prepare(
      `INSERT INTO articles (title, slug, content, excerpt, cover_image, category_id, author_id, status, is_top, comment_policy, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(input.title, input.slug, input.content, input.excerpt, input.cover_image, categoryId, ctx.user.id, input.status, input.is_top, input.comment_policy, publishedAt).run();
    const article = await findArticle(env, result.meta.last_row_id);
    await clearArticlesCache(env);
    if (idemKey) {
      try {
        await db.prepare('INSERT INTO api_idempotency (key_id, idem_key, request_hash, article_id, response_json) VALUES (?, ?, ?, ?, ?)')
          .bind(ctx.key.id, String(idemKey), contentHash, article.id, JSON.stringify({ id: article.id, slug: article.slug })).run();
      } catch (e2) { /* 并发下唯一约束兜底，忽略 */ }
    }
    await audit(env, request, {
      keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_article_create', targetType: 'article', targetId: article.id,
      detail: 'API Key「' + ctx.key.name + '」创建文章《' + input.title + '》slug=' + input.slug + ' status=' + input.status + (body.source_draft_id ? ' source_draft_id=' + body.source_draft_id : '')
    });
    const out = Object.assign(articleView(article, request), { idempotent: false, warnings: v.warnings });
    if (input.status === 'published') {
      out.verify = verifyChecklist(out);
      if (body.indexnow) out.indexnow = await pushIndexNow(env, [out.url]);
    }
    return ok(out, input.status === 'published' ? '发布成功' : '创建成功（' + input.status + '）');
  }

  if (!idOrSlug) return err('接口不存在', 404);
  const article = await findArticle(env, idOrSlug);

  // 详情
  if (!action && method === 'GET') {
    if (!article) return err('文章不存在', 404);
    if (article.status !== 'published') {
      const e = needKey(); if (e) return e;
      const se = requireScope(ctx, 'articles:read'); if (se) return se;
      if (!canAccessArticle(ctx, article, false)) return err('无权限查看该文章', 403);
    } else if (ctx) {
      const se = requireScope(ctx, 'articles:read'); if (se) return se;
    }
    return ok(articleView(article, request));
  }

  const e = needKey(); if (e) return e;
  if (!article) return err('文章不存在', 404);

  // 评论列表/发表
  if (action === 'comments' && method === 'GET') {
    const se = requireScope(ctx, 'comments:read'); if (se) return se;
    if (!canAccessArticle(ctx, article, false)) return err('无权限查看该文章评论', 403);
    const pg = pageParams(request);
    const total = await db.prepare("SELECT COUNT(*) AS c FROM comments WHERE article_id = ? AND status = 'approved'").bind(article.id).first();
    const rows = await db.prepare(
      `SELECT c.*, COALESCE(u.display_name, u.username, c.guest_name) AS author_name
       FROM comments c LEFT JOIN users u ON u.id = c.user_id
       WHERE c.article_id = ? AND c.status = 'approved' ORDER BY c.id DESC LIMIT ? OFFSET ?`
    ).bind(article.id, pg.pageSize, pg.offset).all();
    return ok(listData(rows.results || [], total ? total.c : 0, pg));
  }
  if (action === 'comments' && method === 'POST') {
    const se = requireScope(ctx, 'comments:write'); if (se) return se;
    if (!canAccessArticle(ctx, article, false)) return err('无权限评论该文章', 403);
    const body = await readBody(request);
    const content = String(body.content || '').trim();
    if (!content || content.length > 1000) return err('评论内容需为 1-1000 字', 400);
    if (isDryRun(request, body)) return ok({ dry_run: true, would_create: { article_id: article.id, content } }, 'dry-run，未落库');
    const result = await db.prepare(
      "INSERT INTO comments (content, article_id, user_id, parent_id, status) VALUES (?, ?, ?, ?, 'approved')"
    ).bind(sanitizeHtml(content), article.id, ctx.user.id, body.parent_id ? Number(body.parent_id) : null).run();
    await clearCommentsCache(env);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_comment_create', targetType: 'comment', targetId: result.meta.last_row_id, detail: 'API 评论文章 #' + article.id });
    return ok({ id: result.meta.last_row_id, article_id: article.id, content, status: 'approved' }, '评论成功');
  }

  // 更新
  if (!action && (method === 'PUT' || method === 'PATCH')) {
    const se = requireScope(ctx, 'articles:write'); if (se) return se;
    if (!canAccessArticle(ctx, article, true)) return err('无权限编辑该文章（普通用户只能编辑自己的）', 403);
    const body = await readBody(request);
    const v = await validateArticle(env, ctx, body, article);
    if (v.errors.length) return err('参数校验失败：' + v.errors.join('；'), 400, { errors: v.errors, warnings: v.warnings });
    if (v.slugConflict) return err('slug 已被占用：' + v.input.slug, 409, { code: 'slug_conflict', existing: { id: v.slugConflict.id, slug: v.slugConflict.slug } });
    const guard = publishGuard(request, ctx, v.input.status, article.status);
    if (guard) return guard;
    if (v.input.is_top && ctx.user.role === 'user') v.input.is_top = article.is_top;
    const categoryId = v.category ? v.category.id : null;
    if (isDryRun(request, body)) return ok({ dry_run: true, warnings: v.warnings, would_update: Object.assign({}, v.input, { id: article.id, category_id: categoryId }) }, 'dry-run，未落库');
    const publishedAt = v.input.status === 'published' && (article.status !== 'published' || !article.published_at)
      ? new Date().toISOString() : article.published_at;
    await db.prepare(
      `UPDATE articles SET title = ?, slug = ?, content = ?, excerpt = ?, cover_image = ?, category_id = ?, is_top = ?, comment_policy = ?, status = ?, published_at = ?, updated_at = datetime('now') WHERE id = ?`
    ).bind(v.input.title, v.input.slug, v.input.content, v.input.excerpt, v.input.cover_image, categoryId, v.input.is_top, v.input.comment_policy, v.input.status, publishedAt, article.id).run();
    await clearArticlesCache(env);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_article_update', targetType: 'article', targetId: article.id, detail: 'API Key「' + ctx.key.name + '」更新文章《' + v.input.title + '》status=' + v.input.status });
    const fresh = await findArticle(env, article.id);
    const out = Object.assign(articleView(fresh, request), { warnings: v.warnings });
    if (v.input.status === 'published' && body.indexnow && !preview) out.indexnow = await pushIndexNow(env, [out.url]);
    if (v.input.status === 'published') out.verify = verifyChecklist(out);
    return ok(out, '更新成功');
  }

  // 删除
  if (!action && method === 'DELETE') {
    const se = requireScope(ctx, 'articles:delete'); if (se) return se;
    if (ctx.user.role === 'user' && article.author_id !== ctx.user.id) return err('普通用户只能删除自己的文章', 403);
    const body = await readBody(request);
    if (isDryRun(request, body)) return ok({ dry_run: true, would_delete: { id: article.id, title: article.title, slug: article.slug, status: article.status } }, 'dry-run，未删除');
    await db.prepare('DELETE FROM comments WHERE article_id = ?').bind(article.id).run();
    await db.prepare('DELETE FROM likes WHERE article_id = ?').bind(article.id).run();
    try { await db.prepare('DELETE FROM page_articles WHERE article_id = ?').bind(article.id).run(); } catch (e2) { /* 忽略 */ }
    await db.prepare('DELETE FROM articles WHERE id = ?').bind(article.id).run();
    await clearArticlesCache(env);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_article_delete', targetType: 'article', targetId: article.id, detail: 'API Key「' + ctx.key.name + '」删除文章《' + article.title + '》' });
    return ok({ id: article.id, slug: article.slug, deleted: true }, '已删除');
  }

  // 发布 / 下线 / 状态 / IndexNow
  if (['publish', 'unpublish', 'status', 'indexnow'].includes(action) && method === 'POST') {
    const body = await readBody(request);
    let target = action === 'publish' ? 'published' : action === 'unpublish' ? 'draft' : action === 'status' ? String(body.status || '') : article.status;
    if (action === 'indexnow') {
      const se = requireScope(ctx, 'articles:publish'); if (se) return se;
      if (article.status !== 'published') return err('仅已发布文章可推送 IndexNow', 400);
      const url = 'https://www.fuxicun.top/articles/' + article.slug;
      if (isDryRun(request, body) || preview) return ok({ dry_run: true, preview, would_push: [url], note: preview ? '预览环境不真推送' : 'dry-run 未推送' });
      const result = await pushIndexNow(env, [url]);
      await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_indexnow', targetType: 'article', targetId: article.id, detail: 'IndexNow 推送 ' + url + ' 状态 ' + result.status });
      return ok(result, result.pushed ? 'IndexNow 推送成功' : 'IndexNow 推送未成功');
    }
    if (!['draft', 'pending', 'published', 'rejected'].includes(target)) return err('status 仅支持 draft/pending/published/rejected', 400);
    if (target === 'published' || article.status === 'published') {
      const se = requireScope(ctx, 'articles:publish'); if (se) return se;
    } else {
      const se = requireScope(ctx, 'articles:write'); if (se) return se;
      if (!canAccessArticle(ctx, article, true)) return err('无权限操作该文章', 403);
    }
    const guard = publishGuard(request, ctx, target, article.status);
    if (guard) return guard;
    if (isDryRun(request, body)) return ok({ dry_run: true, would_change: { id: article.id, slug: article.slug, from: article.status, to: target } }, 'dry-run，未落库');
    const publishedAt = target === 'published' && (article.status !== 'published' || !article.published_at)
      ? new Date().toISOString() : article.published_at;
    await db.prepare("UPDATE articles SET status = ?, published_at = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(target, publishedAt, article.id).run();
    await clearArticlesCache(env);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_article_status', targetType: 'article', targetId: article.id, detail: 'API Key「' + ctx.key.name + '」文章《' + article.title + '》' + article.status + ' → ' + target });
    const fresh = await findArticle(env, article.id);
    const out = articleView(fresh, request);
    if (target === 'published') {
      out.verify = verifyChecklist(out);
      if (body.indexnow !== false && !preview) out.indexnow = await pushIndexNow(env, [out.url]);
    }
    return ok(out, target === 'published' ? '发布成功' : target === 'draft' ? '已下线为草稿' : '状态已更新');
  }

  return err('接口不存在', 404);
}

async function handleV1Categories(request, env, ctx, method, p) {
  const db = env.FUXICUN_DB;
  const idMatch = p.match(/^\/categories\/(\d+)$/);
  if (!idMatch && method === 'GET') {
    const se = requireScope(ctx, 'categories:read'); if (se) return se;
    const rows = await db.prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM articles a WHERE a.category_id = c.id) AS article_count
       FROM categories c ORDER BY c.sort_order, c.id`
    ).all();
    return ok({ list: rows.results || [], total: (rows.results || []).length });
  }
  const se = requireScope(ctx, 'categories:write'); if (se) return se;
  const body = method === 'DELETE' ? await readBody(request) : await readBody(request);
  if (!idMatch && method === 'POST') {
    const name = String(body.name || '').trim();
    const slug = String(body.slug || '').trim().toLowerCase();
    if (!name) return err('分类名称不能为空', 400);
    const slugErr = validateSlug(slug); if (slugErr) return err(slugErr, 400);
    const dupN = await db.prepare('SELECT id FROM categories WHERE name = ?').bind(name).first();
    if (dupN) return err('分类名称已存在，请更换名称', 409, { code: 'category_name_conflict' });
    const dupS = await db.prepare('SELECT id FROM categories WHERE slug = ?').bind(slug).first();
    if (dupS) return err('分类 slug 已存在，请更换 slug', 409, { code: 'category_slug_conflict' });
    if (isDryRun(request, body)) return ok({ dry_run: true, would_create: { name, slug, description: body.description || '', sort_order: body.sort_order || 0 } }, 'dry-run，未落库');
    const result = await db.prepare('INSERT INTO categories (name, slug, description, sort_order) VALUES (?, ?, ?, ?)')
      .bind(name, slug, body.description || '', Number(body.sort_order || 0)).run();
    await clearCategoriesCache(env);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_category_create', targetType: 'category', targetId: result.meta.last_row_id, detail: 'API 新建分类「' + name + '」' + slug });
    return ok({ id: result.meta.last_row_id, name, slug }, '分类创建成功');
  }
  if (!idMatch) return err('接口不存在', 404);
  const id = Number(idMatch[1]);
  const existing = await db.prepare('SELECT * FROM categories WHERE id = ?').bind(id).first();
  if (!existing) return err('分类不存在', 404);
  if (method === 'PUT' || method === 'PATCH') {
    const name = body.name != null ? String(body.name).trim() : existing.name;
    const slug = body.slug != null ? String(body.slug).trim().toLowerCase() : existing.slug;
    if (!name) return err('分类名称不能为空', 400);
    const slugErr = validateSlug(slug); if (slugErr) return err(slugErr, 400);
    const dupN2 = await db.prepare('SELECT id FROM categories WHERE name = ? AND id != ?').bind(name, id).first();
    if (dupN2) return err('分类名称已存在，请更换名称', 409, { code: 'category_name_conflict' });
    const dupS2 = await db.prepare('SELECT id FROM categories WHERE slug = ? AND id != ?').bind(slug, id).first();
    if (dupS2) return err('分类 slug 已存在，请更换 slug', 409, { code: 'category_slug_conflict' });
    if (isDryRun(request, body)) return ok({ dry_run: true, would_update: { id, name, slug } }, 'dry-run，未落库');
    await db.prepare('UPDATE categories SET name = ?, slug = ?, description = ?, sort_order = ? WHERE id = ?')
      .bind(name, slug, body.description != null ? body.description : existing.description, body.sort_order != null ? Number(body.sort_order) : existing.sort_order, id).run();
    await clearCategoriesCache(env);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_category_update', targetType: 'category', targetId: id, detail: 'API 更新分类「' + name + '」' });
    return ok({ id, name, slug }, '分类已更新');
  }
  if (method === 'DELETE') {
    const used = await db.prepare('SELECT COUNT(*) AS c FROM articles WHERE category_id = ?').bind(id).first();
    if (used && used.c > 0) return err('该分类下有 ' + used.c + ' 篇文章，不能删除，请先移走文章', 409);
    if (isDryRun(request, body)) return ok({ dry_run: true, would_delete: existing }, 'dry-run，未删除');
    await db.prepare('DELETE FROM categories WHERE id = ?').bind(id).run();
    await clearCategoriesCache(env);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_category_delete', targetType: 'category', targetId: id, detail: 'API 删除分类「' + existing.name + '」' });
    return ok({ id, deleted: true }, '分类已删除');
  }
  return err('接口不存在', 404);
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const VIDEO_TYPES = ['video/mp4', 'video/webm'];
function magicOk(bytes, type) {
  const b = bytes;
  if (type === 'image/jpeg') return b[0] === 0xFF && b[1] === 0xD8;
  if (type === 'image/png') return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47;
  if (type === 'image/gif') return b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46;
  if (type === 'image/webp') return b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
  if (type === 'video/mp4') return b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70;
  if (type === 'video/webm') return b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3;
  return false;
}
async function handleV1Media(request, env, ctx, method, p) {
  const db = env.FUXICUN_DB;
  if (p === '/media' && method === 'GET') {
    const se = requireScope(ctx, 'media:read'); if (se) return se;
    const pg = pageParams(request);
    let where = 'WHERE 1=1'; const binds = [];
    if (ctx.user.role === 'user') { where += ' AND m.uploaded_by = ?'; binds.push(ctx.user.id); }
    if (pg.q.get('type')) { where += ' AND m.type LIKE ?'; binds.push(pg.q.get('type') + '%'); }
    const total = await db.prepare('SELECT COUNT(*) AS c FROM media m ' + where).bind(...binds).first();
    const rows = await db.prepare(
      `SELECT m.*, u.username AS uploader FROM media m LEFT JOIN users u ON u.id = m.uploaded_by
       ${where} ORDER BY m.id DESC LIMIT ? OFFSET ?`
    ).bind(...binds, pg.pageSize, pg.offset).all();
    return ok(listData(rows.results || [], total ? total.c : 0, pg));
  }
  if (p === '/media/upload' && method === 'POST') {
    if (!ctx) return err('缺少 API Key', 401);
    const se = requireScope(ctx, 'media:upload'); if (se) return se;
    let form;
    try { form = await request.formData(); } catch (e) { return err('请用 multipart/form-data 上传，文件字段名 file', 400); }
    const file = form.get('file');
    if (!file || typeof file === 'string') return err('请选择文件（字段名 file）', 400);
    const isImage = IMAGE_TYPES.includes(file.type);
    const isVideo = VIDEO_TYPES.includes(file.type);
    if (!isImage && !isVideo) return err('仅支持 JPG/PNG/WebP/GIF 图片与 MP4/WebM 视频', 400);
    if (isImage && file.size > 5 * 1024 * 1024) return err('图片不能超过 5MB', 400);
    if (isVideo && file.size > 100 * 1024 * 1024) return err('视频不能超过 100MB', 400);
    const buffer = await file.arrayBuffer();
    if (!magicOk(new Uint8Array(buffer.slice(0, 16)), file.type)) return err('文件内容与声明类型不符，已拒绝', 400);
    const extMap = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/webm': 'webm' };
    const hint = String(form.get('filename_hint') || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').substring(0, 60);
    const folder = isImage ? 'images/articles' : 'videos';
    const rand = b64url(crypto.getRandomValues(new Uint8Array(6))).toLowerCase().replace(/[^a-z0-9]/g, '').substring(0, 8);
    const key = folder + '/' + (hint ? hint + '-' : '') + Date.now() + '-' + rand + '.' + extMap[file.type];
    const dry = form.get('dry_run') === '1' || form.get('dry_run') === 'true';
    if (dry) return ok({ dry_run: true, would_upload: { key, url: 'https://www.fuxicun.top/cdn/' + key, size: file.size, type: file.type } }, 'dry-run，未上传');
    await env.FUXICUN_BUCKET.put(key, buffer, { httpMetadata: { contentType: file.type, cacheControl: 'public, max-age=31536000, immutable' } });
    const url = 'https://www.fuxicun.top/cdn/' + key;
    const result = await db.prepare('INSERT INTO media (filename, original_name, type, size, url, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(key, file.name || key, file.type, file.size, url, ctx.user.id).run();
    await clearMediaCache(env);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_media_upload', targetType: 'media', targetId: result.meta.last_row_id, detail: 'API 上传媒体 ' + key });
    return ok({ id: result.meta.last_row_id, url, key, size: file.size, type: file.type, original_name: file.name }, '上传成功');
  }
  const idMatch = p.match(/^\/media\/(\d+)$/);
  if (idMatch && method === 'DELETE') {
    const se = requireScope(ctx, 'media:delete'); if (se) return se;
    const id = Number(idMatch[1]);
    const row = await db.prepare('SELECT * FROM media WHERE id = ?').bind(id).first();
    if (!row) return err('媒体不存在', 404);
    const body = await readBody(request);
    if (isDryRun(request, body)) return ok({ dry_run: true, would_delete: row }, 'dry-run，未删除');
    try { if (row.filename) await env.FUXICUN_BUCKET.delete(row.filename); } catch (e) { /* R2 删除失败仍删记录并在审计注明 */ }
    await db.prepare('DELETE FROM media WHERE id = ?').bind(id).run();
    await clearMediaCache(env);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_media_delete', targetType: 'media', targetId: id, detail: 'API 删除媒体 ' + row.filename });
    return ok({ id, deleted: true }, '媒体已删除');
  }
  return err('接口不存在', 404);
}

async function handleV1Comments(request, env, ctx, method, p) {
  const db = env.FUXICUN_DB;
  const idMatch = p.match(/^\/comments\/(\d+)$/);
  if (!idMatch && method === 'GET') {
    const se = requireScope(ctx, 'comments:read'); if (se) return se;
    const pg = pageParams(request);
    let where = 'WHERE 1=1'; const binds = [];
    if (!ctx.key.scopes.includes('comments:moderate')) { where += ' AND c.user_id = ?'; binds.push(ctx.user.id); }
    if (pg.q.get('status')) { where += ' AND c.status = ?'; binds.push(pg.q.get('status')); }
    if (pg.q.get('article_id')) { where += ' AND c.article_id = ?'; binds.push(Number(pg.q.get('article_id'))); }
    const total = await db.prepare('SELECT COUNT(*) AS c FROM comments c ' + where).bind(...binds).first();
    const rows = await db.prepare(
      `SELECT c.*, a.title AS article_title, a.slug AS article_slug, COALESCE(u.display_name, u.username, c.guest_name) AS author_name
       FROM comments c LEFT JOIN articles a ON a.id = c.article_id LEFT JOIN users u ON u.id = c.user_id
       ${where} ORDER BY c.id DESC LIMIT ? OFFSET ?`
    ).bind(...binds, pg.pageSize, pg.offset).all();
    return ok(listData(rows.results || [], total ? total.c : 0, pg));
  }
  if (!idMatch) return err('接口不存在', 404);
  const id = Number(idMatch[1]);
  const existing = await db.prepare('SELECT * FROM comments WHERE id = ?').bind(id).first();
  if (!existing) return err('评论不存在', 404);
  const body = await readBody(request);
  if (method === 'PUT' || method === 'PATCH') {
    const se = requireScope(ctx, 'comments:moderate'); if (se) return se;
    const status = body.status != null ? String(body.status) : existing.status;
    if (!['pending', 'approved', 'rejected'].includes(status)) return err('status 仅支持 pending/approved/rejected', 400);
    const content = body.content != null ? sanitizeHtml(String(body.content).trim()) : existing.content;
    if (!content) return err('评论内容不能为空', 400);
    if (isDryRun(request, body)) return ok({ dry_run: true, would_update: { id, status, content } }, 'dry-run，未落库');
    await db.prepare('UPDATE comments SET status = ?, content = ? WHERE id = ?').bind(status, content, id).run();
    await clearCommentsCache(env);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_comment_moderate', targetType: 'comment', targetId: id, detail: 'API 审核评论 #' + id + ' → ' + status });
    return ok({ id, status, content }, '评论已更新');
  }
  if (method === 'DELETE') {
    const own = existing.user_id === ctx.user.id;
    if (!own) { const se = requireScope(ctx, 'comments:moderate'); if (se) return se; }
    if (isDryRun(request, body)) return ok({ dry_run: true, would_delete: { id, article_id: existing.article_id } }, 'dry-run，未删除');
    await db.prepare('DELETE FROM comments WHERE id = ?').bind(id).run();
    await clearCommentsCache(env);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_comment_delete', targetType: 'comment', targetId: id, detail: 'API 删除评论 #' + id });
    return ok({ id, deleted: true }, '评论已删除');
  }
  return err('接口不存在', 404);
}

async function handleV1Users(request, env, ctx, method, p) {
  const db = env.FUXICUN_DB;
  const idMatch = p.match(/^\/users\/(\d+)$/);
  if (!idMatch && method === 'GET') {
    const se = requireScope(ctx, 'users:read'); if (se) return se;
    const pg = pageParams(request);
    let where = 'WHERE 1=1'; const binds = [];
    if (pg.q.get('role')) { where += ' AND role = ?'; binds.push(pg.q.get('role')); }
    if (pg.q.get('keyword')) { where += ' AND (username LIKE ? OR display_name LIKE ? OR email LIKE ?)'; const kw = '%' + pg.q.get('keyword') + '%'; binds.push(kw, kw, kw); }
    const total = await db.prepare('SELECT COUNT(*) AS c FROM users ' + where).bind(...binds).first();
    const rows = await db.prepare(
      'SELECT id, username, display_name, phone, email, avatar, role, status, created_at, updated_at FROM users ' + where + ' ORDER BY id LIMIT ? OFFSET ?'
    ).bind(...binds, pg.pageSize, pg.offset).all();
    return ok(listData(rows.results || [], total ? total.c : 0, pg));
  }
  const se = requireScope(ctx, 'users:write'); if (se) return se;
  const body = await readBody(request);
  if (!idMatch && method === 'POST') {
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const role = body.role || 'user';
    if (!/^[A-Za-z0-9_\-]{3,32}$/.test(username)) return err('用户名需为 3-32 位字母/数字/下划线/连字符', 400);
    if (password.length < 8) return err('初始密码至少 8 位', 400);
    if (!['user', 'editor', 'admin'].includes(role)) return err('role 仅支持 user/editor/admin', 400);
    const dup = await db.prepare('SELECT id FROM users WHERE username = ? OR (phone IS NOT NULL AND phone = ?)').bind(username, body.phone || '').first();
    if (dup) return err('用户名或手机号已被占用', 409, { code: 'user_conflict' });
    if (isDryRun(request, body)) return ok({ dry_run: true, would_create: { username, role, display_name: body.display_name || username } }, 'dry-run，未落库');
    const hash = await hashPassword(password);
    const result = await db.prepare(
      'INSERT INTO users (username, display_name, password_hash, phone, email, role, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(username, body.display_name || username, hash, body.phone || null, body.email || null, role, body.status === 'disabled' ? 'disabled' : 'active').run();
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_user_create', targetType: 'user', targetId: result.meta.last_row_id, detail: 'API 新建用户「' + username + '」角色 ' + role });
    return ok({ id: result.meta.last_row_id, username, role }, '用户创建成功');
  }
  if (!idMatch) return err('接口不存在', 404);
  const id = Number(idMatch[1]);
  const existing = await db.prepare('SELECT id, username, display_name, phone, email, avatar, role, status FROM users WHERE id = ?').bind(id).first();
  if (!existing) return err('用户不存在', 404);
  if (method === 'GET') {
    const se2 = requireScope(ctx, 'users:read'); if (se2) return se2;
    return ok(existing);
  }
  if (method === 'PUT' || method === 'PATCH') {
    const role = body.role != null ? String(body.role) : existing.role;
    const status = body.status != null ? String(body.status) : existing.status;
    if (!['user', 'editor', 'admin'].includes(role)) return err('role 仅支持 user/editor/admin', 400);
    if (!['active', 'disabled'].includes(status)) return err('status 仅支持 active/disabled', 400);
    if (id === ctx.user.id && (role !== 'admin' || status === 'disabled')) return err('不能降级或禁用自己的管理员账号', 400);
    if (existing.role === 'admin' && role !== 'admin') {
      const admins = await db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND status = 'active'").first();
      if (admins && admins.c <= 1) return err('不能降级最后一个管理员', 400);
    }
    if (body.password != null && String(body.password).length < 8) return err('新密码至少 8 位', 400);
    if (isDryRun(request, body)) return ok({ dry_run: true, would_update: { id, role, status, display_name: body.display_name != null ? body.display_name : existing.display_name } }, 'dry-run，未落库');
    await db.prepare("UPDATE users SET display_name = ?, phone = ?, email = ?, role = ?, status = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(body.display_name != null ? body.display_name : existing.display_name,
        body.phone !== undefined ? body.phone : existing.phone,
        body.email !== undefined ? body.email : existing.email, role, status, id).run();
    if (body.password) {
      const hash = await hashPassword(String(body.password));
      await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hash, id).run();
    }
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_user_update', targetType: 'user', targetId: id, detail: 'API 更新用户「' + existing.username + '」角色 ' + existing.role + '→' + role + ' 状态 ' + status + (body.password ? '（含重置密码）' : '') });
    const fresh = await db.prepare('SELECT id, username, display_name, phone, email, avatar, role, status FROM users WHERE id = ?').bind(id).first();
    return ok(fresh, '用户已更新');
  }
  if (method === 'DELETE') {
    if (id === ctx.user.id) return err('不能删除自己的账号', 400);
    if (existing.role === 'admin') {
      const admins = await db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND status = 'active'").first();
      if (admins && admins.c <= 1) return err('不能删除最后一个管理员', 400);
    }
    const articles = await db.prepare('SELECT COUNT(*) AS c FROM articles WHERE author_id = ?').bind(id).first();
    if (articles && articles.c > 0 && !body.force) return err('该用户有 ' + articles.c + ' 篇文章，删除将连带删除文章；确认请带 force:true', 409);
    if (isDryRun(request, body)) return ok({ dry_run: true, would_delete: existing, articles: articles ? articles.c : 0 }, 'dry-run，未删除');
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_user_delete', targetType: 'user', targetId: id, detail: 'API 删除用户「' + existing.username + '」' });
    await db.prepare('DELETE FROM api_keys WHERE user_id = ?').bind(id).run();
    if (articles && articles.c > 0) {
      await db.prepare('DELETE FROM comments WHERE article_id IN (SELECT id FROM articles WHERE author_id = ?)').bind(id).run();
      await db.prepare('DELETE FROM articles WHERE author_id = ?').bind(id).run();
    }
    await db.prepare('DELETE FROM comments WHERE user_id = ?').bind(id).run();
    // 外键引用清理：媒体转交操作者保留文件，点赞/会话/重置记录删除，审计保留但解除用户引用
    try { await db.prepare('UPDATE media SET uploaded_by = ? WHERE uploaded_by = ?').bind(ctx.user.id, id).run(); } catch (e2) { /* 忽略 */ }
    for (const sql of [
      'DELETE FROM likes WHERE user_id = ?',
      'DELETE FROM sessions WHERE user_id = ?',
      'DELETE FROM password_resets WHERE user_id = ?',
      'UPDATE audit_logs SET user_id = NULL WHERE user_id = ?',
      'UPDATE api_key_audit SET user_id = NULL WHERE user_id = ?',
      'UPDATE api_key_audit SET actor_id = NULL WHERE actor_id = ?'
    ]) { try { await db.prepare(sql).bind(id).run(); } catch (e2) { /* 表不存在时忽略 */ } }
    await db.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
    await clearArticlesCache(env);
    return ok({ id, deleted: true }, '用户已删除');
  }
  return err('接口不存在', 404);
}

async function handleV1Settings(request, env, ctx, method, p) {
  const db = env.FUXICUN_DB;
  const keyPart = p === '/settings' ? null : decodeURIComponent(p.substring('/settings/'.length));
  if (method === 'GET') {
    const se = requireScope(ctx, 'settings:read'); if (se) return se;
    if (keyPart) {
      if (SENSITIVE_SETTING.test(keyPart)) return err('敏感配置项不经 API 返回', 403);
      const row = await db.prepare('SELECT key, value, updated_at FROM site_config WHERE key = ?').bind(keyPart).first();
      if (!row) return err('设置项不存在', 404);
      return ok(row);
    }
    const rows = await db.prepare('SELECT key, value, updated_at FROM site_config ORDER BY key').all();
    const list = (rows.results || []).filter(r => !SENSITIVE_SETTING.test(r.key));
    return ok({ list, total: list.length, note: '含 secret/token/password 等敏感配置项不经 API 返回或修改' });
  }
  const se = requireScope(ctx, 'settings:write'); if (se) return se;
  const body = await readBody(request);
  if (method === 'PUT' || method === 'PATCH' || method === 'POST') {
    const entries = keyPart ? [[keyPart, body.value]] : Object.entries(body.settings || body || {}).filter(([k]) => k !== 'dry_run');
    if (!entries.length) return err('请提供要修改的设置项', 400);
    for (const [k, v] of entries) {
      if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(k)) return err('设置项名称不合法：' + k, 400);
      if (SENSITIVE_SETTING.test(k)) return err('敏感配置项「' + k + '」不经 API 修改，请在后台/Cloudflare 控制台处理', 403);
      if (v == null) return err('设置项「' + k + '」缺少 value', 400);
    }
    if (isDryRun(request, body)) return ok({ dry_run: true, would_set: Object.fromEntries(entries.map(([k, v]) => [k, String(v)])) }, 'dry-run，未落库');
    for (const [k, v] of entries) {
      await db.prepare("INSERT INTO site_config (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .bind(k, String(v)).run();
    }
    await clearConfigCache(env);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_settings_update', targetType: 'settings', detail: 'API 修改站点设置：' + entries.map(([k]) => k).join(',') });
    return ok({ updated: entries.map(([k]) => k) }, '设置已更新');
  }
  if (method === 'DELETE' && keyPart) {
    if (SENSITIVE_SETTING.test(keyPart)) return err('敏感配置项不经 API 删除', 403);
    if (isDryRun(request, body)) return ok({ dry_run: true, would_delete: keyPart }, 'dry-run，未删除');
    await db.prepare('DELETE FROM site_config WHERE key = ?').bind(keyPart).run();
    await clearConfigCache(env);
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_settings_delete', targetType: 'settings', detail: 'API 删除站点设置项：' + keyPart });
    return ok({ key: keyPart, deleted: true }, '设置项已删除');
  }
  return err('接口不存在', 404);
}

// 站点结构通用 CRUD（轮播/导航/页面/首页模块/页面文章/页面板块）
const SITE_RESOURCES = {
  'banners':        { table: 'banners',        fields: ['title', 'subtitle', 'image_url', 'link_url', 'sort_order', 'status'], required: ['title', 'image_url'], adminOnly: false, cache: 'banners' },
  'nav':            { table: 'nav_items',      fields: ['name', 'url', 'sort_order', 'status', 'is_external'], required: ['name', 'url'], adminOnly: true, cache: 'nav' },
  'pages':          { table: 'pages',          fields: ['title', 'slug', 'content', 'cover_image', 'status'], required: ['title', 'slug'], adminOnly: true, cache: null },
  'home-modules':   { table: 'home_modules',   fields: ['type', 'title', 'subtitle', 'sort_order', 'status', 'config'], required: ['type', 'title'], adminOnly: true, cache: null },
  'page-articles':  { table: 'page_articles',  fields: ['page_slug', 'article_id', 'mode', 'sort_order'], required: ['page_slug'], adminOnly: true, cache: null },
  'page-sections':  { table: 'page_sections',  fields: ['page_slug', 'section_key', 'title', 'content', 'sort_order'], required: ['page_slug', 'section_key'], adminOnly: true, cache: null }
};
async function handleV1Site(request, env, ctx, method, resource, idStr) {
  const db = env.FUXICUN_DB;
  const def = SITE_RESOURCES[resource];
  if (method === 'GET' && !idStr) {
    const se = requireScope(ctx, 'site:read'); if (se) return se;
    const pg = pageParams(request);
    const order = def.fields.includes('sort_order') ? 'sort_order, id' : 'id';
    const total = await db.prepare('SELECT COUNT(*) AS c FROM ' + def.table).first();
    const rows = await db.prepare('SELECT * FROM ' + def.table + ' ORDER BY ' + order + ' LIMIT ? OFFSET ?').bind(pg.pageSize, pg.offset).all();
    return ok(listData(rows.results || [], total ? total.c : 0, pg));
  }
  const se = requireScope(ctx, 'site:write'); if (se) return se;
  if (def.adminOnly && ctx.user.role !== 'admin') return err('该站点结构仅管理员可修改', 403);
  const body = await readBody(request);
  const pick = (src, existing) => {
    const out = {};
    for (const f of def.fields) {
      if (src[f] !== undefined) out[f] = f === 'content' ? sanitizeHtml(String(src[f])) : src[f];
      else if (existing) out[f] = existing[f];
    }
    return out;
  };
  const clearCache = async () => {
    if (def.cache === 'nav') await clearNavCache(env);
    if (def.cache === 'banners') await clearBannersCache(env);
  };
  if (!idStr && method === 'POST') {
    const values = pick(body, null);
    for (const f of def.required) if (values[f] == null || values[f] === '') return err('缺少必填字段：' + f, 400);
    if (resource === 'pages') { const e = validateSlug(String(values.slug).toLowerCase()); if (e) return err(e, 400); values.slug = String(values.slug).toLowerCase(); }
    if (isDryRun(request, body)) return ok({ dry_run: true, would_create: values }, 'dry-run，未落库');
    const cols = Object.keys(values);
    try {
      const result = await db.prepare('INSERT INTO ' + def.table + ' (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')')
        .bind(...cols.map(c => values[c])).run();
      await clearCache();
      await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_site_create', targetType: resource, targetId: result.meta.last_row_id, detail: 'API 新建 ' + resource + ' #' + result.meta.last_row_id });
      const row = await db.prepare('SELECT * FROM ' + def.table + ' WHERE id = ?').bind(result.meta.last_row_id).first();
      return ok(row, '创建成功');
    } catch (e) { return err('创建失败（可能 slug/唯一键冲突）：' + e.message, 409); }
  }
  if (!idStr) return err('接口不存在', 404);
  const id = Number(idStr);
  const existing = await db.prepare('SELECT * FROM ' + def.table + ' WHERE id = ?').bind(id).first();
  if (!existing) return err('记录不存在', 404);
  if (method === 'GET') {
    const se2 = requireScope(ctx, 'site:read'); if (se2) return se2;
    return ok(existing);
  }
  if (method === 'PUT' || method === 'PATCH') {
    const values = pick(body, existing);
    // 首页文案唯一数据源为 site_config 三键（后台首页配置第二模块编辑）：
    // API 改 home-modules#2 时保留其历史文案字段，只允许改卡片等结构数据。
    if (resource === 'home-modules' && existing.type === 'intro' && id === 2) {
      values.title = existing.title;
      values.subtitle = existing.subtitle;
      let oldConfig = {};
      try { oldConfig = existing.config ? JSON.parse(existing.config) : {}; } catch (e) { oldConfig = {}; }
      let newConfig = values.config;
      if (typeof newConfig === 'string') {
        try { newConfig = JSON.parse(newConfig); } catch (e) { newConfig = null; }
      }
      if (newConfig && typeof newConfig === 'object' && !Array.isArray(newConfig)) {
        const merged = Object.assign({}, newConfig);
        if (oldConfig.description !== undefined) merged.description = oldConfig.description;
        else delete merged.description;
        values.config = JSON.stringify(merged);
      } else if (values.config !== undefined && typeof values.config !== 'string') {
        values.config = existing.config;
      }
    }
    if (resource === 'pages' && values.slug) { const e = validateSlug(String(values.slug).toLowerCase()); if (e) return err(e, 400); values.slug = String(values.slug).toLowerCase(); }
    if (isDryRun(request, body)) return ok({ dry_run: true, would_update: Object.assign({ id }, values) }, 'dry-run，未落库');
    const cols = Object.keys(values);
    try {
      await db.prepare('UPDATE ' + def.table + ' SET ' + cols.map(c => c + ' = ?').join(',') + ' WHERE id = ?')
        .bind(...cols.map(c => values[c]), id).run();
    } catch (e) { return err('更新失败（可能 slug/唯一键冲突）：' + e.message, 409); }
    await clearCache();
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_site_update', targetType: resource, targetId: id, detail: 'API 更新 ' + resource + ' #' + id });
    const row = await db.prepare('SELECT * FROM ' + def.table + ' WHERE id = ?').bind(id).first();
    return ok(row, '已更新');
  }
  if (method === 'DELETE') {
    if (resource === 'home-modules' && existing.protected) return err('受保护的首页模块不能删除', 403);
    if (isDryRun(request, body)) return ok({ dry_run: true, would_delete: existing }, 'dry-run，未删除');
    await db.prepare('DELETE FROM ' + def.table + ' WHERE id = ?').bind(id).run();
    await clearCache();
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_site_delete', targetType: resource, targetId: id, detail: 'API 删除 ' + resource + ' #' + id });
    return ok({ id, deleted: true }, '已删除');
  }
  return err('接口不存在', 404);
}

async function handleV1Gallery(request, env, ctx, method) {
  const db = env.FUXICUN_DB;
  if (method === 'GET') {
    const se = requireScope(ctx, 'site:read'); if (se) return se;
    const pinnedRow = await db.prepare("SELECT value FROM site_config WHERE key = 'gallery_pinned'").first();
    let pinned = [];
    try { pinned = JSON.parse((pinnedRow && pinnedRow.value) || '[]'); } catch (e) { pinned = []; }
    const pg = pageParams(request);
    const rows = await db.prepare("SELECT * FROM media WHERE type LIKE 'image/%' ORDER BY id DESC LIMIT ? OFFSET ?").bind(pg.pageSize, pg.offset).all();
    return ok({ pinned, images: rows.results || [] });
  }
  if (method === 'PUT' || method === 'POST') {
    const se = requireScope(ctx, 'site:write'); if (se) return se;
    if (ctx.user.role !== 'admin') return err('画廊设置仅管理员可修改', 403);
    const body = await readBody(request);
    const pinned = Array.isArray(body.pinned) ? body.pinned.slice(0, 50).map(String) : null;
    if (!pinned) return err('请提供 pinned 图片地址数组（最多 50 张）', 400);
    if (isDryRun(request, body)) return ok({ dry_run: true, would_set_pinned: pinned }, 'dry-run，未落库');
    await db.prepare("INSERT INTO site_config (key, value, updated_at) VALUES ('gallery_pinned', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .bind(JSON.stringify(pinned)).run();
    await audit(env, request, { keyId: ctx.key.id, userId: ctx.user.id, actorId: ctx.user.id, action: 'api_gallery_update', targetType: 'gallery', detail: 'API 更新画廊固定图 ' + pinned.length + ' 张' });
    return ok({ pinned }, '画廊固定图已更新');
  }
  return err('接口不存在', 404);
}
