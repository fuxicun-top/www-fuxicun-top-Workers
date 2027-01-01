// ========================================
// 文件说明：安装路由
// 文件路径：functions/api/routes/install.js
// ========================================

import { successResponse, errorResponse } from '../utils/response.js';
import { dbQueryFirst, dbRun } from '../utils/db.js';
import { hashPassword, verifyPassword } from '../utils/hash.js';
import { initDatabase, insertArticlesSeed } from '../utils/schema.js';

// 检查是否已安装（防止重复安装）
// 仅检查 D1 管理员是否存在，不依赖 KV 标记（避免 KV 缓存导致无法重装）
async function isInstalled(env) {
  try {
    const admin = await dbQueryFirst(
      env.FUXICUN_DB,
      "SELECT id FROM users WHERE role = 'admin' LIMIT 1"
    );
    return !!admin;
  } catch (e) {
    return false;
  }
}

// 标记安装已完成
async function markInstalled(env) {
  if (env.FUXICUN_KV) {
    try {
      await env.FUXICUN_KV.put('install:completed', 'true');
    } catch (e) { /* 忽略 */ }
  }
}

export async function handleInstall(request, env, path, method) {
  if (path === '/install/check' && method === 'GET') {
    return await checkInstalled(env);
  }
  // 安全收口（P0）：系统已安装后，安装向导全部接口一律 403，
  // 包括 clear-database / reset-data / verify-password / test-bindings /
  // init-db / create-admin。此前 clear-database 与 reset-data 无任何鉴权，
  // 未登录即可清空/重置整库（预览与正式共用库，风险等同正式站）。
  // 仅全新未安装（无管理员）时才允许走安装流程。
  if (await isInstalled(env)) {
    return errorResponse('系统已安装，安装接口已关闭', 403);
  }
  if (path === '/install/test-bindings' && method === 'POST') {
    return await testBindings(request, env);
  }
  if (path === '/install/init-db' && method === 'POST') {
    return await initDb(request, env);
  }
  if (path === '/install/create-admin' && method === 'POST') {
    return await createAdmin(request, env);
  }
  if (path === '/install/verify-password' && method === 'POST') {
    return await verifyInstallPassword(request, env);
  }
  if (path === '/install/clear-database' && method === 'POST') {
    return await clearDatabase(env);
  }
  if (path === '/install/reset-data' && method === 'POST') {
    return await resetData(env);
  }

  return errorResponse('接口不存在', 404);
}

// 检查是否已安装
async function checkInstalled(env) {
  try {
    const db = env.FUXICUN_DB;
    if (!db) return successResponse({ installed: false });

    const admin = await dbQueryFirst(
      db,
      "SELECT id FROM users WHERE role = 'admin' LIMIT 1"
    );
    return successResponse({ installed: !!admin });
  } catch (e) {
    return successResponse({ installed: false });
  }
}

// 测试绑定连接（添加安装锁保护，防止探测环境变量）
async function testBindings(request, env) {
  // 安全检查：已安装后禁止测试绑定
  const installed = await isInstalled(env);
  if (installed) {
    return errorResponse('系统已安装，禁止测试绑定', 403);
  }

  try {
    // 硬编码绑定名称，不接受用户输入（防止环境变量探测）
    const results = { d1: { success: false }, kv: { success: false }, r2: { success: false } };

    // 测试 D1
    try {
      const db = env.FUXICUN_DB;
      if (!db) {
        results.d1.error = '绑定 "FUXICUN_DB" 不存在，请检查 Pages 控制台配置';
      } else {
        await db.prepare('SELECT 1').first();
        results.d1.success = true;
      }
    } catch (e) {
      results.d1.error = '连接失败: ' + e.message;
    }

    // 测试 KV
    try {
      const kv = env.FUXICUN_KV;
      if (!kv) {
        results.kv.error = '绑定 "FUXICUN_KV" 不存在，请检查 Pages 控制台配置';
      } else {
        await kv.put('__test__', 'ok', { expirationTtl: 60 });
        const val = await kv.get('__test__');
        results.kv.success = val === 'ok';
        await kv.delete('__test__');
        if (!results.kv.success) results.kv.error = '读写验证失败';
      }
    } catch (e) {
      results.kv.error = '连接失败: ' + e.message;
    }

    // 测试 R2
    try {
      const r2 = env.FUXICUN_BUCKET;
      if (!r2) {
        results.r2.error = '绑定 "FUXICUN_BUCKET" 不存在，请检查 Pages 控制台配置';
      } else {
        await r2.put('__test__.txt', 'ok');
        await r2.delete('__test__.txt');
        results.r2.success = true;
      }
    } catch (e) {
      results.r2.error = '连接失败: ' + e.message;
    }

    return successResponse(results);
  } catch (e) {
    return errorResponse('绑定测试失败: ' + e.message);
  }
}

// 初始化数据库
async function initDb(request, env) {
  // 安装锁：已安装则拒绝
  const installed = await isInstalled(env);
  if (installed) {
    return errorResponse('系统已安装，禁止重复初始化', 403);
  }

  try {
    const db = env.FUXICUN_DB;

    if (!db) {
      return errorResponse('D1 绑定不存在');
    }

    await initDatabase(db);
    return successResponse(null, '数据库初始化成功');
  } catch (e) {
    console.error('Init DB error:', e);
    return errorResponse('数据库初始化失败');
  }
}

// 创建管理员
async function createAdmin(request, env) {
  // 安装锁：已安装则拒绝
  const installed = await isInstalled(env);
  if (installed) {
    return errorResponse('系统已安装，禁止重复创建管理员', 403);
  }

  try {
    const { adminUsername, adminPassword, adminPhone, adminEmail, installPassword } = await request.json();
    const db = env.FUXICUN_DB;

    if (!db) {
      return errorResponse('D1 绑定不存在');
    }

    if (!adminUsername || !adminPassword || !adminPhone) {
      return errorResponse('管理员用户名、密码、手机号为必填项');
    }

    if (adminPassword.length < 8) {
      return errorResponse('管理员密码长度不能少于8位');
    }

    if (!installPassword || installPassword.length < 6) {
      return errorResponse('安装管理密码长度不能少于6位');
    }

    // 检查是否已有管理员
    const existing = await dbQueryFirst(
      db,
      "SELECT id FROM users WHERE role = 'admin' LIMIT 1"
    );

    if (existing) {
      return errorResponse('已存在管理员账号，如需重新安装请先清空数据库');
    }

    // 创建管理员
    const passwordHash = await hashPassword(adminPassword);

    const adminResult = await dbRun(
      db,
      'INSERT INTO users (username, display_name, password_hash, phone, email, role) VALUES (?, ?, ?, ?, ?, ?)',
      [adminUsername, adminUsername, passwordHash, adminPhone, adminEmail || null, 'admin']
    );

    const adminId = adminResult.meta.last_row_id;
    console.log('Admin created, id:', adminId, 'meta:', JSON.stringify(adminResult.meta));

    // 保存安装管理密码哈希
    const installPasswordHash = await hashPassword(installPassword);
    await dbRun(
      db,
      "INSERT INTO site_config (key, value, updated_at) VALUES ('install_password_hash', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      [installPasswordHash]
    );

    // 更新联系邮箱配置
    if (adminEmail) {
      await dbRun(
        db,
        "UPDATE site_config SET value = ?, updated_at = datetime('now') WHERE key = 'contact_email'",
        [adminEmail]
      );
    }

    // 插入默认文章
    // 先测试单条 INSERT 是否受 FK 约束
    try {
      await db.prepare("INSERT INTO articles (title, slug, content, category_id, author_id, status) VALUES ('_test', '_test', 'test', 1, ?, 'draft')").bind(adminId).run();
      await db.prepare("DELETE FROM articles WHERE slug = '_test'").run();
      // 重置自增计数器，确保种子文章从 ID=1 开始
      try { await db.prepare("DELETE FROM sqlite_sequence WHERE name = 'articles'").run(); } catch (e) {}
      console.log('FK 测试通过，开始插入种子数据');
    } catch (fkErr) {
      console.error('FK 测试失败:', fkErr.message);
      const catSample = await dbQueryFirst(db, 'SELECT id, name FROM categories LIMIT 1');
      return errorResponse('FK 测试失败: ' + fkErr.message + ' | catSample=' + JSON.stringify(catSample));
    }

    try {
      await insertArticlesSeed(db, adminId);
    } catch (seedErr) {
      // 查询数据库详细状态用于调试
      const userCount = await dbQueryFirst(db, 'SELECT COUNT(*) as c FROM users');
      const catCount = await dbQueryFirst(db, 'SELECT COUNT(*) as c FROM categories');
      const adminCheck = await dbQueryFirst(db, 'SELECT id FROM users WHERE role = ?', ['admin']);
      const catSample = await dbQueryFirst(db, 'SELECT id, name FROM categories LIMIT 1');
      const fkCheck = await dbQueryFirst(db, 'PRAGMA foreign_key_list(articles)');
      return errorResponse('文章种子插入失败: ' + seedErr.message +
        ' | adminId=' + adminId +
        ' | users=' + (userCount?.c) +
        ' | categories=' + (catCount?.c) +
        ' | catSample=' + JSON.stringify(catSample) +
        ' | adminExists=' + !!adminCheck);
    }

    // 标记安装完成
    await markInstalled(env);

    return successResponse({
      adminUrl: '/admin/index.html',
      username: adminUsername
    }, '管理员创建成功！');
  } catch (e) {
    return errorResponse('创建失败: ' + e.message);
  }
}

// 验证安装管理密码
async function verifyInstallPassword(request, env) {
  try {
    const { password } = await request.json();
    const db = env.FUXICUN_DB;

    if (!db || !password) {
      return successResponse({ valid: false });
    }

    // 从 site_config 读取密码哈希
    const row = await dbQueryFirst(
      db,
      "SELECT value FROM site_config WHERE key = 'install_password_hash'"
    );

    if (!row || !row.value) {
      // 未设置安装密码（旧版本安装），拒绝访问
      return successResponse({ valid: false });
    }

    const valid = await verifyPassword(password, row.value);
    return successResponse({ valid: valid });
  } catch (e) {
    console.error('Verify install password error:', e);
    return successResponse({ valid: false });
  }
}

// 清空数据库（需要验证安装管理密码）
async function clearDatabase(env) {
  try {
    const db = env.FUXICUN_DB;
    if (!db) {
      return errorResponse('D1 绑定不存在');
    }

    // 删除所有数据表（按依赖关系倒序）
    const tables = [
      'audit_logs', 'password_resets', 'sessions',
      'likes', 'comments', 'media',
      'articles', 'categories', 'users',
      'banners', 'site_config', 'nav_items', 'pages',
      'home_modules', 'page_articles', 'page_sections',
      'api_idempotency', 'api_key_audit', 'api_keys'
    ];

    for (const table of tables) {
      try {
        await dbRun(db, `DROP TABLE IF EXISTS ${table}`);
      } catch (e) {
        console.error(`Drop table ${table} error:`, e);
      }
    }

    // 清除 KV 缓存
    if (env.FUXICUN_KV) {
      try {
        await env.FUXICUN_KV.delete('install:completed');
      } catch (e) { /* 忽略 */ }
    }

    return successResponse(null, '数据库已清空');
  } catch (e) {
    console.error('Clear database error:', e);
    return errorResponse('清空数据库失败');
  }
}

// 重置数据（保留管理员和安装管理密码，恢复默认数据）
async function resetData(env) {
  try {
    const db = env.FUXICUN_DB;
    if (!db) {
      return errorResponse('D1 绑定不存在');
    }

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
      'banners', 'site_config', 'nav_items', 'pages', 'home_modules',
      'page_articles', 'page_sections', 'api_idempotency', 'api_key_audit', 'api_keys'
    ];

    for (const table of tables) {
      try {
        await db.prepare(`DROP TABLE IF EXISTS ${table}`).run();
      } catch (e) { /* 忽略 */ }
    }

    // 重建表结构 + 索引 + 种子数据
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

    return successResponse(null, '数据已重置为默认状态');
  } catch (e) {
    console.error('Reset data error:', e.message);
    return errorResponse('重置数据失败: ' + e.message);
  }
}
