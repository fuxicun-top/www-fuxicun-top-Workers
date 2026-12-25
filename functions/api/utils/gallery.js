// ========================================
// 文件说明：图片画廊共享工具（固定排序解析、头像排除、标题清洗）
// 文件路径：functions/api/utils/gallery.js
// ========================================

// 画廊排除条件：头像/站点标志类媒体不进画廊
// - 头像上传路径 avatars/（含 assets 域名 /avatars/）
// - 文件名/原名含 avatar、logo、favicon
// - 被任一用户设为头像的图片
// - 站点标志图 fuxicun.png（福溪村 logo 头像图）
export const GALLERY_EXCLUDE_SQL = `NOT (
  COALESCE(url, '') LIKE '%/avatars/%'
  OR COALESCE(filename, '') LIKE 'avatars/%'
  OR LOWER(COALESCE(original_name, '')) LIKE '%avatar%'
  OR LOWER(COALESCE(filename, '')) LIKE '%avatar%'
  OR LOWER(COALESCE(original_name, '')) LIKE '%logo%'
  OR LOWER(COALESCE(filename, '')) LIKE '%logo%'
  OR LOWER(COALESCE(original_name, '')) LIKE '%favicon%'
  OR LOWER(COALESCE(original_name, '')) = 'fuxicun.png'
  OR EXISTS (SELECT 1 FROM users u WHERE u.avatar IS NOT NULL AND u.avatar <> '' AND u.avatar = media.url)
)`;

// 解析 site_config.gallery_pinned：[{id, title}]，容错去重、限量
export function parseGalleryPinned(raw) {
  let list = [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
    if (Array.isArray(parsed)) list = parsed;
  } catch (e) { list = []; }
  const seen = new Set();
  const result = [];
  for (const item of list) {
    const id = parseInt(item && item.id, 10);
    if (!id || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    result.push({ id, title: String((item && item.title) || '').trim().slice(0, 60) });
    if (result.length >= 50) break;
  }
  return result;
}

// 标题清洗：原名是裸文件名（英文 slug+扩展名）时不显示，只保留有意义的中文标题
export function cleanGalleryTitle(originalName) {
  const name = String(originalName || '').trim();
  if (!name) return '';
  const base = name.replace(/\.[a-z0-9]{2,5}$/i, '');
  if (!/[\u4e00-\u9fff]/.test(base)) return '';
  return base.slice(0, 60);
}
