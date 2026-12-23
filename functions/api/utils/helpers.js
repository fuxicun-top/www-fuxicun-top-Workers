// ========================================
// 文件说明：公共工具函数模块
// 文件路径：functions/api/utils/helpers.js
// 功能：slug 生成、HTML 转义（防 XSS）、内容清理等公共函数
// ========================================

/**
 * 生成 URL 友好的 slug
 * 将中文标题转为 URL 安全的标识字符串
 * 中文标题会附加时间戳确保唯一性
 * @param {string} title - 原始标题
 * @returns {string} URL 友好的 slug
 */
export function generateSlug(title) {
  if (!title) return '';
  // 转小写，非字母数字中文替换为连字符，去首尾连字符，限制长度
  var slug = title.toLowerCase()
    .replace(/[^\w一-龥]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .substring(0, 60);
  // 全中文标题附加时间戳确保唯一性
  if (/^[一-龥-]+$/.test(slug)) {
    slug = slug.replace(/-+$/g, '') + '-' + Date.now().toString(36);
  }
  return slug || ('article-' + Date.now().toString(36));
}

/**
 * HTML 转义（防 XSS 攻击）
 * 将特殊字符转义为 HTML 实体，防止恶意脚本注入
 * @param {string} str - 原始字符串
 * @returns {string} 转义后的安全字符串
 */
export function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * 清理 HTML 内容（保留基本格式，移除危险标签）
 * 用于文章内容渲染前的安全处理
 * @param {string} html - 原始 HTML 内容
 * @returns {string} 清理后的安全 HTML
 */
export function sanitizeHtml(html) {
  if (!html) return '';
  // 注意：只清理危险 HTML/链接，不触碰 Markdown 语法（#、**、-、>、```、|表格|、![img](url) 原样保留可渲染）
  return String(html)
    // 移除 script/iframe/object/embed 标签及内容（含未闭合的开标签）
    .replace(/<(script|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(script|iframe|object|embed|link|meta|base)\b[^>]*\/?>/gi, '')
    // 移除事件处理属性（onclick, onload 等）- 支持有引号/无引号/反引号及 / 分隔形式
    .replace(/[\s/]+on\w+\s*=\s*(?:"[^"]*"|'[^']*'|`[^`]*`|[^\s>"'`]+)/gi, ' ')
    // 移除 href/src/action/formaction 中的 javascript:/vbscript:/data: 链接
    // （含无引号、实体编码 &#106;、控制字符/空格混淆形式）
    .replace(/\b(href|src|action|formaction|xlink:href)\s*=\s*("[^"]*"|'[^']*'|[^\s>"']+)/gi, function (match, attr, raw) {
      var val = raw.replace(/^["']|["']$/g, '')
        .replace(/&#[xX]([0-9a-fA-F]+);?/g, function (m, h) { return String.fromCharCode(parseInt(h, 16)); })
        .replace(/&#(\d+);?/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); })
        .replace(/&(Tab|NewLine|colon);/gi, function (m, n) { return n.toLowerCase() === 'colon' ? ':' : ''; })
        .replace(/[\u0000-\u0020]+/g, '');
      if (/^(javascript|vbscript|data):/i.test(val)) {
        return attr.toLowerCase() === 'src' ? attr + '=""' : attr + '="#"';
      }
      return match;
    })
    // 移除 Markdown 链接/图片目的地与自动链接中的 javascript:/vbscript:/data:text/html
    // （正常 Markdown 图片 ![img](https://...) 与 data:image 不受影响）
    .replace(/(\]\(\s*<?)(?:javascript|vbscript)\s*:(?:[^()]|\([^()]*\))*(>?)/gi, '$1#$2')
    .replace(/(\]\(\s*<?)data\s*:\s*text\/html[^)\s>]*(>?)/gi, '$1#$2')
    .replace(/<\s*(?:javascript|vbscript)\s*:[^>]*>/gi, '')
    // 仅移除 style 属性中的 expression()/javascript:（正文/Markdown 文本中的 expression(...) 不再误删）
    .replace(/\bstyle\s*=\s*("[^"]*"|'[^']*')/gi, function (match) {
      return /expression\s*\(|javascript\s*:|vbscript\s*:/i.test(match) ? '' : match;
    });
}
