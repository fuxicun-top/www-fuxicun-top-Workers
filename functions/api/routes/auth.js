// ========================================
// 文件说明：认证路由
// 文件路径：functions/api/routes/auth.js
// ========================================

import { successResponse, errorResponse } from '../utils/response.js';
import { dbQueryFirst, dbRun } from '../utils/db.js';
import { hashPassword, verifyPassword } from '../utils/hash.js';
import { signJWT } from '../utils/jwt.js';
import { authenticate } from '../middleware/auth.js';
import { escapeHtml } from '../utils/helpers.js';
import { verifyTurnstile } from '../utils/turnstile.js';
import { checkRateLimit, getRateLimitCount, incrementRateLimit, clearRateLimit } from '../utils/rate-limit.js';
import { dbQuery } from '../utils/db.js';
import { sendMail, buildPasswordResetMail } from '../utils/mail.js';

/**
 * 获取客户端真实 IP
 * 优先级：cf-connecting-ip > x-forwarded-for > x-real-ip
 */
function getClientIp(request) {
  return request.headers.get('cf-connecting-ip')
    || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim()
    || request.headers.get('x-real-ip')
    || 'unknown';
}

/**
 * 检查 IP 是否在限流豁免白名单中
 * 从 site_config 读取 rate_limit_exempt_ips（逗号分隔）
 */
async function isIpExempt(env, ip) {
  try {
    const row = await dbQueryFirst(
      env.FUXICUN_DB,
      "SELECT value FROM site_config WHERE key = 'rate_limit_exempt_ips'"
    );
    if (!row || !row.value) return false;
    const ips = row.value.split(',').map(function(s) { return s.trim(); });
    // 本地开发环境：unknown 也视为 localhost
    if (ip === 'unknown' && (ips.indexOf('127.0.0.1') !== -1 || ips.indexOf('localhost') !== -1)) {
      return true;
    }
    return ips.indexOf(ip) !== -1;
  } catch (e) {
    return false;
  }
}

export async function handleAuth(request, env, path, method) {
  if (path === '/auth/register' && method === 'POST') {
    return await register(request, env);
  }
  if (path === '/auth/login' && method === 'POST') {
    return await login(request, env);
  }
  if (path === '/auth/logout' && method === 'POST') {
    return await logout(request, env);
  }
  if (path === '/auth/me' && method === 'GET') {
    return await getMe(request, env);
  }
  if (path === '/auth/profile' && method === 'PUT') {
    return await updateProfile(request, env);
  }
  if (path === '/auth/password' && method === 'PUT') {
    return await changePassword(request, env);
  }
  if (path === '/auth/forgot-password' && method === 'POST') {
    return await forgotPassword(request, env);
  }
  if (path === '/auth/reset-password' && method === 'POST') {
    return await resetPassword(request, env);
  }
  if (path === '/auth/verify-password' && method === 'POST') {
    return await verifyCurrentUserPassword(request, env);
  }

  return errorResponse('接口不存在', 404);
}

async function register(request, env) {
  try {
    const { username, password, phone, email, turnstile_token } = await request.json();

    // 限流：同 IP 每小时最多 5 次注册（yl 预览站放宽关闭，方便测试；正式站不变）
    const clientIp = getClientIp(request);
    const isPreviewHost = new URL(request.url).hostname === 'yl.fuxicun.top';
    if (!isPreviewHost && !(await isIpExempt(env, clientIp))) {
      const rateLimit = await checkRateLimit(env.FUXICUN_DB, 'register:' + clientIp, 5, 3600);
      if (rateLimit.limited) {
        return errorResponse('注册操作过于频繁，请稍后再试', 429);
      }
    }

    // Turnstile 验证（如果配置了 secret key）
    if (env.TURNSTILE_SECRET) {
      const verified = await verifyTurnstile(turnstile_token, env.TURNSTILE_SECRET, clientIp);
      if (!verified) {
        return errorResponse('人机验证失败，请重试');
      }
    }

    if (!username) return errorResponse('请输入用户名');
    if (!phone) return errorResponse('请输入手机号');
    if (!password) return errorResponse('请输入密码');
    if (!/^1[3-9]\d{9}$/.test(String(phone).trim())) {
      return errorResponse('请输入正确的11位手机号');
    }
    if (email && String(email).trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
      return errorResponse('请输入有效的邮箱地址');
    }

    if (username.length < 3 || username.length > 20) {
      return errorResponse('用户名长度为3-20个字符');
    }

    if (!/^[a-zA-Z0-9_-]+$/.test(username)) {
      return errorResponse('用户名只能包含字母、数字、连字符和下划线');
    }

    if (/^\d{11}$/.test(username)) {
      return errorResponse('用户名不能为11位纯数字');
    }

    // 统一密码最小长度为 8 位
    if (password.length < 8) {
      return errorResponse('密码长度不能少于8位');
    }

    // 分别查重，明确提示是哪一项重复（都重复时一并说清）
    const conflicts = [];
    const dupUsername = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT id FROM users WHERE username = ?',
      [username]
    );
    if (dupUsername) conflicts.push('用户名');
    const dupPhone = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT id FROM users WHERE phone = ?',
      [phone]
    );
    if (dupPhone) conflicts.push('手机号');
    const emailTrim = typeof email === 'string' ? email.trim() : '';
    if (emailTrim) {
      const dupEmail = await dbQueryFirst(
        env.FUXICUN_DB,
        'SELECT id FROM users WHERE email IS NOT NULL AND LOWER(email) = LOWER(?)',
        [emailTrim]
      );
      if (dupEmail) conflicts.push('邮箱');
    }
    if (conflicts.length > 0) {
      return errorResponse(conflicts.join('、') + '已存在，请更换后重试', 409);
    }

    const passwordHash = await hashPassword(password);
    const result = await dbRun(
      env.FUXICUN_DB,
      'INSERT INTO users (username, display_name, password_hash, phone, email) VALUES (?, ?, ?, ?, ?)',
      [username, username, passwordHash, phone, emailTrim || null]
    );

    const token = await signJWT(
      { id: result.meta.last_row_id, username, role: 'user' },
      env.JWT_SECRET
    );

    return successResponse({
      token,
      user: { id: result.meta.last_row_id, username, display_name: username, role: 'user' }
    }, '注册成功');
  } catch (e) {
    console.error('Register error:', e);
    return errorResponse('注册失败');
  }
}

async function login(request, env) {
  try {
    const { username, password, turnstile_token } = await request.json();

    if (!username) return errorResponse('请输入用户名或手机号');
    if (!password) return errorResponse('请输入密码');

    const clientIp = getClientIp(request);

    // 限流：按账号失败次数限制（每小时最多 10 次失败）
    // 成功登录不计入限制，共享 IP 的不同用户各自独立计数
    const failLimit = await getRateLimitCount(env.FUXICUN_DB, 'login_fail:' + username.toLowerCase(), 10, 3600);
    if (failLimit.limited) {
      return errorResponse('该账号登录失败次数过多，请 ' + Math.ceil(failLimit.retryAfter / 60) + ' 分钟后再试', 429);
    }
    // 同 IP 跨账号失败限流（防撞库喷洒）：30 次/小时，白名单 IP 豁免
    const ipExempt = await isIpExempt(env, clientIp);
    if (!ipExempt) {
      const ipFail = await getRateLimitCount(env.FUXICUN_DB, 'login_fail_ip:' + clientIp, 30, 3600);
      if (ipFail.limited) {
        return errorResponse('登录失败次数过多，请 ' + Math.ceil(ipFail.retryAfter / 60) + ' 分钟后再试', 429);
      }
    }

    // Turnstile 验证（如果配置了 secret key）
    if (env.TURNSTILE_SECRET) {
      const verified = await verifyTurnstile(turnstile_token, env.TURNSTILE_SECRET, clientIp);
      if (!verified) {
        return errorResponse('人机验证失败，请重试');
      }
    }

    const user = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT * FROM users WHERE username = ? OR phone = ?',
      [username, username]
    );

    if (!user) {
      await incrementRateLimit(env.FUXICUN_DB, 'login_fail:' + username.toLowerCase(), 3600);
      if (!ipExempt) await incrementRateLimit(env.FUXICUN_DB, 'login_fail_ip:' + clientIp, 3600);
      return errorResponse('用户名或密码错误');
    }

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      await incrementRateLimit(env.FUXICUN_DB, 'login_fail:' + username.toLowerCase(), 3600);
      if (!ipExempt) await incrementRateLimit(env.FUXICUN_DB, 'login_fail_ip:' + clientIp, 3600);
      return errorResponse('用户名或密码错误');
    }
    if (user.status === 'disabled') {
      return errorResponse('账号已被禁用，请联系站长处理', 403);
    }

    const role = user.role;

    // 登录成功，清除该账号的失败计数
    await clearRateLimit(env.FUXICUN_DB, 'login_fail:' + username.toLowerCase());

    const token = await signJWT(
      { id: user.id, username: user.username, role: role },
      env.JWT_SECRET
    );

    await dbRun(
      env.FUXICUN_DB,
      "UPDATE users SET updated_at = datetime('now') WHERE id = ?",
      [user.id]
    );

    return successResponse({
      token,
      user: { id: user.id, username: user.username, display_name: user.display_name || user.username, role: role, avatar: user.avatar }
    }, '登录成功');
  } catch (e) {
    console.error('Login error:', e);
    return errorResponse('登录失败');
  }
}

async function logout(request, env) {
  return successResponse(null, '退出成功');
}

async function getMe(request, env) {
  try {
    const auth = await authenticate(request, env);
    if (auth.error) return auth.error;

    const user = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT id, username, display_name, phone, email, avatar, role, created_at FROM users WHERE id = ?',
      [auth.user.id]
    );

    if (!user) {
      return errorResponse('用户不存在');
    }

    return successResponse(user);
  } catch (e) {
    console.error('获取用户信息失败:', e);
    return errorResponse('获取用户信息失败');
  }
}

async function updateProfile(request, env) {
  const auth = await authenticate(request, env);
  if (auth.error) return auth.error;

  try {
    const body = await request.json();
    const { email, display_name, phone } = body;

    // 手机号：登录后可直接修改（免费方案无短信验证），格式校验+查重
    let newPhone;
    if (phone !== undefined) {
      newPhone = String(phone || '').trim();
      if (!/^1[3-9]\d{9}$/.test(newPhone)) {
        return errorResponse('请输入正确的11位手机号');
      }
      const dupPhone = await dbQueryFirst(
        env.FUXICUN_DB,
        'SELECT id FROM users WHERE phone = ? AND id != ?',
        [newPhone, auth.user.id]
      );
      if (dupPhone) {
        return errorResponse('该手机号已被其他账号占用');
      }
    }

    // 邮箱：可改可清空，填了则格式校验+查重（大小写不敏感）
    let newEmail;
    if (email !== undefined) {
      newEmail = String(email || '').trim();
      if (newEmail) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
          return errorResponse('请输入有效的邮箱地址');
        }
        const dupEmail = await dbQueryFirst(
          env.FUXICUN_DB,
          'SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?',
          [newEmail, auth.user.id]
        );
        if (dupEmail) {
          return errorResponse('该邮箱已被其他账号占用');
        }
      }
    }

    let dn;
    if (display_name !== undefined) {
      dn = (display_name || '').trim();
      if (dn && (dn.length < 2 || dn.length > 20)) {
        return errorResponse('显示名称长度为2-20个字符');
      }
    }

    // 只更新传入字段，用户名不可改（传入也忽略）
    const sets = [];
    const params = [];
    if (display_name !== undefined) { sets.push('display_name = ?'); params.push(dn || ''); }
    if (email !== undefined) { sets.push('email = ?'); params.push(newEmail || null); }
    if (phone !== undefined) { sets.push('phone = ?'); params.push(newPhone); }
    if (sets.length) {
      sets.push("updated_at = datetime('now')");
      params.push(auth.user.id);
      await dbRun(
        env.FUXICUN_DB,
        'UPDATE users SET ' + sets.join(', ') + ' WHERE id = ?',
        params
      );
    }

    return successResponse(null, '保存成功');
  } catch (e) {
    console.error('Update profile error:', e);
    return errorResponse('更新失败');
  }
}

async function changePassword(request, env) {
  const auth = await authenticate(request, env);
  if (auth.error) return auth.error;

  try {
    const { old_password, new_password } = await request.json();

    if (!old_password || !new_password) {
      return errorResponse('请输入当前密码和新密码');
    }

    // 统一密码最小长度为 8 位
    if (new_password.length < 8) {
      return errorResponse('新密码长度不能少于8位');
    }

    const user = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT password_hash FROM users WHERE id = ?',
      [auth.user.id]
    );

    if (!user) return errorResponse('用户不存在', 404);
    const valid = await verifyPassword(old_password, user.password_hash);
    if (!valid) {
      return errorResponse('当前密码错误');
    }
    if (old_password === new_password) {
      return errorResponse('新密码不能与当前密码相同');
    }

    const newHash = await hashPassword(new_password);
    await dbRun(
      env.FUXICUN_DB,
      "UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?",
      [newHash, auth.user.id]
    );

    return successResponse(null, '密码修改成功');
  } catch (e) {
    console.error('Change password error:', e);
    return errorResponse('修改失败');
  }
}

// 找回密码（双路径，纯邮箱方案）
// 阶段1：输入用户名/手机号 → 有绑定邮箱直接发绑定邮箱；无邮箱进手机号验证
// 阶段2：验证手机号；阶段3：普通用户可发代收邮箱，admin/editor 禁止代收、只发绑定邮箱
// Turnstile 仅在真正发邮件时验证（env 配置了 secret 才验，与注册/登录一致）
async function verifyForgotTurnstile(env, token, clientIp) {
  if (!env.TURNSTILE_SECRET) return true;
  return await verifyTurnstile(token, env.TURNSTILE_SECRET, clientIp);
}

// 发送重置邮件：服务商受理才算成功（返回 mail_id）；
// 未配置密钥 / Resend 拒绝 / 网络异常一律抛错并作废刚生成的令牌，
// 绝不假报成功（旧实现不查 Resend 响应状态，拒绝也显示发送成功）。
async function sendResetEmail(env, request, user, toEmail) {
  const token = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  await dbRun(
    env.FUXICUN_DB,
    'INSERT INTO password_resets (user_id, token, expires_at) VALUES (?, ?, ?)',
    [user.id, token, expiresAt]
  );
  try {
    const resetUrl = request.headers.get('origin') || 'https://www.fuxicun.top';
    const mail = buildPasswordResetMail(user.username, resetUrl + '/reset-password.html?token=' + token);
    const sent = await sendMail(env, { to: toEmail, subject: mail.subject, html: mail.html, text: mail.text });
    return sent;
  } catch (e) {
    console.error('Send email error:', e.message);
    try { await dbRun(env.FUXICUN_DB, 'DELETE FROM password_resets WHERE token = ?', [token]); } catch (e2) {}
    throw e;
  }
}

async function forgotPassword(request, env) {
  try {
    const body = await request.json();
    const username = String(body.username || '').trim();
    const phone = String(body.phone || '').trim();
    const recipient_email = String(body.recipient_email || '').trim();
    const turnstile_token = body.turnstile_token;

    if (!username) {
      return errorResponse('请输入用户名或手机号');
    }

    const clientIp = getClientIp(request);
    // 限流只对真正发送重置邮件计数（查账号/验手机号/参数或人机验证
    // 失败都不计）：账号 10 封/小时、同 IP 20 封/小时，正常多试几次不锁。
    const ipExempt = await isIpExempt(env, clientIp);
    const accountKey = 'forgot_send_account:' + String(username).toLowerCase();
    const ipKey = 'forgot_send_ip:' + clientIp;
    async function checkSendLimit() {
      const a = await getRateLimitCount(env.FUXICUN_DB, accountKey, 10, 3600);
      if (a.limited) return '该账号找回邮件发送过于频繁，请约 ' + Math.max(1, Math.ceil(a.retryAfter / 60)) + ' 分钟后再试';
      if (!ipExempt) {
        const i = await getRateLimitCount(env.FUXICUN_DB, ipKey, 20, 3600);
        if (i.limited) return '操作过于频繁，请约 ' + Math.max(1, Math.ceil(i.retryAfter / 60)) + ' 分钟后再试';
      }
      return null;
    }
    async function recordSend() {
      await incrementRateLimit(env.FUXICUN_DB, accountKey, 3600);
      if (!ipExempt) await incrementRateLimit(env.FUXICUN_DB, ipKey, 3600);
    }

    // ===== 阶段 2：仅验证手机号（无 recipient_email，不发邮件、不验 Turnstile） =====
    if (phone && !recipient_email) {
      if (!/^1[3-9]\d{9}$/.test(phone)) {
        return errorResponse('请输入正确的11位手机号');
      }
      const account = await dbQueryFirst(
        env.FUXICUN_DB,
        'SELECT id, phone FROM users WHERE username = ? OR phone = ?',
        [username, username]
      );
      if (!account) {
        return errorResponse(/^1[3-9]\d{9}$/.test(username) ? '该手机号未注册，账号不存在，请检查后重试' : '该用户名不存在，请检查后重试', 404);
      }
      const user = account.phone === phone ? account : null;

      if (!user) {
        // 只对验证失败计数防猜手机号，30 次/小时才锁，正常输错不影响
        if (!ipExempt) {
          const fail = await checkRateLimit(env.FUXICUN_DB, 'forgot_verify_fail:' + clientIp, 30, 3600);
          if (fail.limited) {
            return errorResponse('验证失败次数过多，请约 ' + Math.max(1, Math.ceil(fail.retryAfter / 60)) + ' 分钟后再试', 429);
          }
        }
        return errorResponse('手机号与该账号不匹配，请填写注册时的手机号');
      }

      return successResponse({ verified: true }, '手机号验证通过');
    }

    // ===== 阶段 3：验证手机号 + 发送重置邮件 =====
    if (phone && recipient_email) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient_email)) {
        return errorResponse('请输入有效的邮箱地址');
      }

      // username 可能是用户名也可能是手机号本身
      const user = await dbQueryFirst(
        env.FUXICUN_DB,
        'SELECT id, username, email, role FROM users WHERE (username = ? OR phone = ?) AND phone = ?',
        [username, username, phone]
      );

      if (!user) {
        const account3 = await dbQueryFirst(
          env.FUXICUN_DB,
          'SELECT id FROM users WHERE username = ? OR phone = ?',
          [username, username]
        );
        if (!account3) {
          return errorResponse(/^1[3-9]\d{9}$/.test(username) ? '该手机号未注册，账号不存在，请检查后重试' : '该用户名不存在，请检查后重试', 404);
        }
        return errorResponse('手机号与该账号不匹配，请填写注册时的手机号');
      }

      // 管理员/编辑禁止代收邮箱：只发绑定邮箱；无绑定邮箱则拒绝
      const isPrivileged = user.role === 'admin' || user.role === 'editor';
      let toEmail = recipient_email;
      if (isPrivileged) {
        if (!user.email) {
          return errorResponse('管理员/编辑账号未绑定邮箱，无法通过代收邮箱找回，请联系站长处理', 403);
        }
        toEmail = user.email;
      }

      // 真正发邮件阶段才验 Turnstile
      if (!(await verifyForgotTurnstile(env, turnstile_token, clientIp))) {
        return errorResponse('人机验证失败，请重试');
      }

      const limitMsg3 = await checkSendLimit();
      if (limitMsg3) return errorResponse(limitMsg3, 429);
      let sentMail;
      try {
        sentMail = await sendResetEmail(env, request, user, toEmail);
      } catch (e) {
        return errorResponse('重置邮件发送失败：' + e.message, 502);
      }
      await recordSend();

      if (isPrivileged) {
        const emailHint = maskEmail(user.email);
        return successResponse({ sent: true, email_hint: emailHint, mail_id: sentMail.id }, '管理员/编辑账号重置链接已发送到绑定邮箱 ' + emailHint);
      }
      return successResponse({ sent: true, email_hint: recipient_email, mail_id: sentMail.id }, '重置链接已发送到 ' + recipient_email);
    }

    // ===== 阶段 1：输入用户名/手机号，自动判断有无绑定邮箱 =====
    const user = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT id, username, email, phone, role FROM users WHERE username = ? OR phone = ?',
      [username, username]
    );

    // 按用户要求具体提示：不存在直接说清，不进入下一步（限流防批量枚举见发送/验证计数）
    if (!user) {
      if (/^\d+$/.test(username) && !/^1[3-9]\d{9}$/.test(username)) {
        return errorResponse('请输入正确的11位手机号，或改用用户名找回');
      }
      return errorResponse(/^1[3-9]\d{9}$/.test(username) ? '该手机号未注册，账号不存在，请检查后重试' : '该用户名不存在，请检查后重试', 404);
    }
    if (!user.email) {
      const phoneVerified = /^1[3-9]\d{9}$/.test(username) && user.phone === username;
      return successResponse({ has_email: false, phone_verified: phoneVerified }, '该账号未绑定邮箱，请验证手机号后输入接收邮箱');
    }

    // 有绑定邮箱：真正发邮件前验 Turnstile
    if (!(await verifyForgotTurnstile(env, turnstile_token, clientIp))) {
      return errorResponse('人机验证失败，请重试');
    }

    const limitMsg1 = await checkSendLimit();
    if (limitMsg1) return errorResponse(limitMsg1, 429);
    let sentMail;
    try {
      sentMail = await sendResetEmail(env, request, user, user.email);
    } catch (e) {
      return errorResponse('重置邮件发送失败：' + e.message, 502);
    }
    await recordSend();
    const emailHint = maskEmail(user.email);
    return successResponse({ has_email: true, sent: true, email_hint: emailHint, mail_id: sentMail.id }, '重置链接已发送到 ' + emailHint);
  } catch (e) {
    console.error('Forgot password error:', e);
    return errorResponse('操作失败');
  }
}

/**
 * 邮箱掩码：zhangsan@163.com → z***@163.com
 */
function maskEmail(email) {
  const parts = email.split('@');
  if (parts.length !== 2) return '***@***';
  const name = parts[0];
  const domain = parts[1];
  return (name.charAt(0) + '***@' + domain);
}

// 重置密码
async function resetPassword(request, env) {
  try {
    const { token, password } = await request.json();

    if (!token) return errorResponse('重置链接无效，请重新申请找回密码');
    if (!password) return errorResponse('请输入新密码');

    // 统一密码最小长度为 8 位
    if (password.length < 8) {
      return errorResponse('密码长度不能少于8位');
    }

    const reset = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT * FROM password_resets WHERE token = ? AND used = 0',
      [token]
    );

    if (!reset) {
      return errorResponse('重置链接无效或已过期');
    }

    // 检查是否过期
    if (new Date(reset.expires_at) < new Date()) {
      return errorResponse('重置链接已过期，请重新申请');
    }

    const passwordHash = await hashPassword(password);

    // 更新密码
    await dbRun(
      env.FUXICUN_DB,
      "UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?",
      [passwordHash, reset.user_id]
    );

    // 标记 token 已使用
    await dbRun(
      env.FUXICUN_DB,
      'UPDATE password_resets SET used = 1 WHERE id = ?',
      [reset.id]
    );

    return successResponse(null, '密码重置成功，请登录');
  } catch (e) {
    console.error('Reset password error:', e);
    return errorResponse('操作失败');
  }
}

// 验证当前登录用户的密码（用于敏感操作前的二次确认）
async function verifyCurrentUserPassword(request, env) {
  const auth = await authenticate(request, env);
  if (auth.error) return auth.error;

  try {
    const { password } = await request.json();

    if (!password) {
      return errorResponse('请输入密码');
    }

    const user = await dbQueryFirst(
      env.FUXICUN_DB,
      'SELECT password_hash FROM users WHERE id = ?',
      [auth.user.id]
    );

    if (!user) {
      return errorResponse('用户不存在');
    }

    const valid = await verifyPassword(password, user.password_hash);
    return successResponse({ valid: valid }, valid ? '密码正确' : '密码错误');
  } catch (e) {
    console.error('Verify password error:', e);
    return errorResponse('验证失败');
  }
}
