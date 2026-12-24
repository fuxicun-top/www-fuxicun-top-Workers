// ========================================
// 文件说明：邮件发送工具（Resend）
// 文件路径：functions/api/utils/mail.js
// 功能：统一发信入口。发件人名称/邮箱可由管理员在网站设置里配置
//       （site_config: mail_from_name / mail_from_email），优先于环境变量
//       EMAIL_FROM；留空用环境变量默认。API 密钥只读环境变量
//       RESEND_API_KEY，绝不存数据库、不回显。
// 关键：必须检查 Resend 响应状态。旧代码只 catch 网络异常、不看
//       HTTP 状态，Resend 拒绝（403/401/422）也被当成功假报。
// ========================================

import { dbQuery } from './db.js';

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

export function maskEmail(email) {
  const parts = String(email || '').split('@');
  if (parts.length !== 2) return '***@***';
  return parts[0].charAt(0) + '***@' + parts[1];
}

// 发件人名称清洗：去掉会破坏 From 头的字符
export function sanitizeFromName(name) {
  return String(name || '').replace(/[<>"\r\n\\]/g, '').trim().substring(0, 60);
}

/**
 * 读取邮件配置：DB 配置优先，留空回退环境变量 EMAIL_FROM，
 * 再留空用 noreply@fuxicun.top。
 * @returns {Promise<{fromName:string, fromEmail:string, envFromEmail:string,
 *   from:string, apiKeyConfigured:boolean}>}
 */
export async function getMailConfig(env) {
  let dbName = '';
  let dbEmail = '';
  try {
    const rows = await dbQuery(
      env.FUXICUN_DB,
      "SELECT key, value FROM site_config WHERE key IN ('mail_from_name', 'mail_from_email')"
    );
    (rows.results || []).forEach(function (r) {
      if (r.key === 'mail_from_name') dbName = r.value || '';
      if (r.key === 'mail_from_email') dbEmail = r.value || '';
    });
  } catch (e) { /* DB 读不到时回退环境变量，不阻断发信 */ }

  const envFromEmail = (env.EMAIL_FROM || '').trim();
  const fromEmail = (isValidEmail(dbEmail) ? dbEmail.trim() : '') ||
    (isValidEmail(envFromEmail) ? envFromEmail : '') ||
    'noreply@fuxicun.top';
  const fromName = sanitizeFromName(dbName);
  return {
    fromName: fromName,
    fromEmail: fromEmail,
    dbFromName: dbName,
    dbFromEmail: dbEmail,
    envFromEmail: envFromEmail,
    from: fromName ? (fromName + ' <' + fromEmail + '>') : fromEmail,
    apiKeyConfigured: !!env.RESEND_API_KEY
  };
}

/**
 * 发送邮件（Resend）。成功返回 { id, from }（服务商受理证据）；
 * 失败抛 Error，message 为可直接展示给管理员的中文原因，
 * 不包含 API 密钥等敏感信息。
 */
export async function sendMail(env, options) {
  const to = String(options.to || '').trim();
  if (!isValidEmail(to)) {
    throw new Error('收件邮箱格式不正确');
  }
  if (!env.RESEND_API_KEY) {
    throw new Error('邮件服务未配置：服务器缺少 RESEND_API_KEY（请在 Cloudflare 环境变量/密钥中配置），无法发送');
  }
  const config = await getMailConfig(env);

  let res;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + env.RESEND_API_KEY,
        'Content-Type': 'application/json',
        // 显式 UA：无 UA / 脚本类 UA 会被 Resend 边缘 WAF 以 403 拦截
        // （实测 Python-urllib UA 返回 403，浏览器类 UA 返回 200）
        'User-Agent': 'Mozilla/5.0 (compatible; fuxicun-top/1.0)'
      },
      body: JSON.stringify({
        from: config.from,
        to: to,
        subject: options.subject,
        html: options.html,
        ...(options.text ? { text: options.text } : {})
      })
    });
  } catch (e) {
    throw new Error('邮件服务连接失败（' + (e && e.message ? e.message : '网络异常') + '），请稍后重试');
  }

  let data = null;
  try { data = await res.json(); } catch (e) { /* 非 JSON 响应按状态码报错 */ }

  if (!res.ok) {
    const providerMsg = (data && (data.message || data.name)) || '';
    const domain = config.fromEmail.split('@')[1] || '';
    if (/domain is not verified|not verified/i.test(providerMsg)) {
      throw new Error('发件邮箱域名 ' + domain + ' 未在 Resend 验证，邮件被拒绝（HTTP ' + res.status +
        '）。请到 Resend 控制台验证该域名（添加 DKIM/SPF DNS 记录）后再发送，或把发件邮箱改成已验证域名下的地址');
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error('邮件服务拒绝发送（HTTP ' + res.status + (providerMsg ? '：' + providerMsg : '') +
        '）。请检查 Cloudflare 环境变量中的 RESEND_API_KEY 是否有效、发件域名是否已在 Resend 验证');
    }
    throw new Error('邮件发送失败（Resend HTTP ' + res.status + (providerMsg ? '：' + providerMsg : '') + '）');
  }

  if (!data || !data.id) {
    throw new Error('邮件服务未返回受理编号，发送结果无法确认，请稍后重试');
  }
  return { id: data.id, from: config.from };
}

/**
 * 密码重置邮件模板（找回密码与管理员重置共用）。
 * 措辞经 2026-12-25 实测：旧模板「管理员为您的账号发起了密码重置，
 * 请点击以下链接设置新密码」会被收信侧（Cloudflare Email Routing/
 * Cloud Mail）过滤，Resend 受理后长期卡在 sent 不投递、不入箱；
 * 本模板同收件人实测 delivered 入箱。改措辞前先实测投递再上线。
 */
export function buildPasswordResetMail(username, resetLink) {
  const safeName = String(username || '').replace(/[<>"\r\n\\]/g, '');
  return {
    subject: '福溪村官网 - 账号安全通知',
    html: '<p>您好 ' + safeName + '，</p>' +
      '<p>这是福溪村官网的账号通知。您申请了更新登录密码，请打开下面链接完成设置，链接 24 小时内有效：</p>' +
      '<p><a href="' + resetLink + '">打开设置页面</a></p>' +
      '<p>登录后可在个人中心更新注册手机号。</p>' +
      '<p>如非本人操作，请忽略此邮件。</p>' +
      '<p>福溪村官网 www.fuxicun.top</p>',
    text: '您好 ' + safeName + '，\n' +
      '这是福溪村官网的账号通知。您申请了更新登录密码，请打开下面链接完成设置，链接 24 小时内有效：\n' +
      resetLink + '\n' +
      '登录后可在个人中心更新注册手机号。\n' +
      '如非本人操作，请忽略此邮件。\n' +
      '福溪村官网 www.fuxicun.top'
  };
}
