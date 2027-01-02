// 接口字段白名单 + limit 分页（清单7）
// - fields=card 返回卡片所需最小字段；fields=id,title,slug 按白名单挑字段（白名单外字段永不返回）
// - 不带 fields 时返回与旧版完全一致，兼容旧调用
// - limit 与 pageSize 等价（limit 优先，两者都传以 limit 为准），修旧版 limit 被忽略的问题

export function parseLimit(url, defaultSize, maxSize) {
  const raw = url.searchParams.get('limit') || url.searchParams.get('pageSize');
  const n = parseInt(raw, 10);
  return Math.min(maxSize || 100, Math.max(1, Number.isFinite(n) && n > 0 ? n : (defaultSize || 10)));
}

export function pickFields(obj, fieldsParam, presets, allowed) {
  if (!obj || !fieldsParam) return obj;
  let wanted;
  if (presets && presets[fieldsParam]) {
    wanted = presets[fieldsParam];
  } else {
    wanted = String(fieldsParam).split(',').map(s => s.trim()).filter(Boolean);
  }
  const allow = new Set(allowed || wanted);
  const out = {};
  for (const key of wanted) {
    if (allow.has(key) && key in obj) out[key] = obj[key];
  }
  return out;
}
