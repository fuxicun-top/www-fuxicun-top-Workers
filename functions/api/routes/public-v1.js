// ========================================
// 福溪村官网公开只读 API v1（无需密钥，面向任意智能体/搜索/宣传抓取）
// 路径：/api/public/v1/*
// 铁律：只读、只返回已发布公开内容；草稿/待审/用户/后台/密钥永不返回。
// 字段白名单显式列举，禁止 SELECT *。
// ========================================

import { dbQuery, dbQueryFirst } from '../utils/db.js';
import { sanitizeHtml } from '../utils/helpers.js';
import { parseLimit, pickFields } from '../utils/fields.js';

// 清单7：公开 API 卡片字段白名单
const CARD_FIELDS = ['id', 'title', 'slug', 'excerpt', 'cover_image', 'category', 'author', 'published_at', 'url'];
const SUMMARY_ALLOWED = [...CARD_FIELDS, 'views', 'likes', 'is_top', 'updated_at', 'api_url', 'markdown_url'];

const CANONICAL = 'https://www.fuxicun.top';
const RATE_LIMIT = 600;          // 每 IP 每小时
const RATE_WINDOW = 3600;
const MAX_PAGE_SIZE = 50;
const buckets = new Map();       // isolate 内固定窗口限流（边缘缓存挡大头）

function corsHeaders(extra) {
  return Object.assign({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
    'X-Content-Type-Options': 'nosniff'
  }, extra || {});
}

function json(data, status, message, extraHeaders) {
  return new Response(JSON.stringify({
    success: status < 400,
    data: status < 400 ? data : null,
    message: message || (status < 400 ? '查询成功' : '请求失败')
  }), {
    status: status || 200,
    headers: corsHeaders(Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extraHeaders || {}))
  });
}

function checkRate(request) {
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';
  const now = Math.floor(Date.now() / 1000);
  const win = Math.floor(now / RATE_WINDOW);
  const key = ip + ':' + win;
  const count = (buckets.get(key) || 0) + 1;
  buckets.set(key, count);
  if (buckets.size > 5000) { // 防内存膨胀：清旧窗口
    for (const k of buckets.keys()) { if (!k.endsWith(':' + win)) buckets.delete(k); }
  }
  const reset = (win + 1) * RATE_WINDOW;
  return {
    limited: count > RATE_LIMIT,
    headers: {
      'X-RateLimit-Limit': String(RATE_LIMIT),
      'X-RateLimit-Remaining': String(Math.max(0, RATE_LIMIT - count)),
      'X-RateLimit-Reset': String(reset)
    },
    retryAfter: reset - now
  };
}

function absUrl(origin, u) {
  if (!u) return null;
  const s = String(u).trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('/')) return origin + s;
  return origin + '/' + s;
}

function articleSummary(origin, a) {
  return {
    id: a.id,
    title: a.title,
    slug: a.slug,
    excerpt: a.excerpt || '',
    cover_image: absUrl(origin, a.cover_image),
    category: a.category_slug ? { name: a.category_name, slug: a.category_slug } : null,
    author: a.author_name && a.author_name !== '管理员' ? a.author_name : '福溪村',
    views: a.views || 0,
    likes: a.likes || 0,
    is_top: !!a.is_top,
    published_at: a.published_at,
    updated_at: a.updated_at,
    url: CANONICAL + '/articles/' + encodeURIComponent(a.slug || a.id),
    api_url: origin + '/api/public/v1/articles/' + encodeURIComponent(a.slug || a.id),
    markdown_url: origin + '/api/public/v1/articles/' + encodeURIComponent(a.slug || a.id) + '.md'
  };
}

const SUMMARY_COLS = `a.id, a.title, a.slug, a.excerpt, a.cover_image, a.views, a.likes, a.is_top,
  a.published_at, a.updated_at, COALESCE(u.display_name, u.username) AS author_name,
  c.name AS category_name, c.slug AS category_slug`;
const JOINS = `FROM articles a LEFT JOIN users u ON a.author_id = u.id LEFT JOIN categories c ON a.category_id = c.id`;

function paging(url) {
  const page = Math.min(1000, Math.max(1, parseInt(url.searchParams.get('page')) || 1));
  const pageSize = parseLimit(url, 10, MAX_PAGE_SIZE); // limit 与 pageSize 等价（清单7）
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function escapeLike(s) { return s.replace(/[\\%_]/g, '\\$&'); }

async function listArticles(request, env, url, origin, forcedKeyword) {
  const { page, pageSize, offset } = paging(url);
  const category = (url.searchParams.get('category') || '').slice(0, 80);
  const keyword = (forcedKeyword != null ? forcedKeyword : (url.searchParams.get('keyword') || url.searchParams.get('q') || '')).slice(0, 100);
  const sort = url.searchParams.get('sort') || 'latest';
  const orderBy = sort === 'views' ? 'a.views DESC, a.id DESC'
    : sort === 'likes' ? 'a.likes DESC, a.id DESC'
    : 'a.is_top DESC, COALESCE(a.published_at, a.created_at) DESC, a.id DESC';

  let where = "a.status = 'published'";
  const params = [];
  if (category) { where += ' AND c.slug = ?'; params.push(category); }
  if (keyword) {
    where += " AND (a.title LIKE ? ESCAPE '\\' OR a.excerpt LIKE ? ESCAPE '\\' OR a.content LIKE ? ESCAPE '\\')";
    const like = '%' + escapeLike(keyword) + '%';
    params.push(like, like, like);
  }
  const [countRow, rows] = await Promise.all([
    dbQueryFirst(env.FUXICUN_DB, `SELECT COUNT(*) AS count ${JOINS} WHERE ${where}`, params),
    dbQuery(env.FUXICUN_DB,
      `SELECT ${SUMMARY_COLS} ${JOINS} WHERE ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      params.concat([pageSize, offset]))
  ]);
  const total = (countRow && countRow.count) || 0;
  const fields = url.searchParams.get('fields') || '';
  return {
    list: (rows.results || []).map(a =>
      pickFields(articleSummary(origin, a), fields, { card: CARD_FIELDS }, SUMMARY_ALLOWED)),
    total, page, pageSize, totalPages: Math.ceil(total / pageSize)
  };
}

// HTML/Markdown 混排正文 → 纯 Markdown（智能体友好）
export function htmlToMarkdown(html, origin) {
  let s = sanitizeHtml(String(html || ''));
  s = s.replace(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi, (m, src) => {
    const alt = (m.match(/\balt\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
    return '\n\n![' + alt + '](' + absUrl(origin, src) + ')\n\n';
  });
  s = s.replace(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
    (m, href, text) => '[' + text.replace(/<[^>]+>/g, '').trim() + '](' + absUrl(origin, href) + ')');
  for (let i = 6; i >= 1; i--) {
    s = s.replace(new RegExp('<h' + i + '\\b[^>]*>([\\s\\S]*?)</h' + i + '>', 'gi'),
      (m, t) => '\n\n' + '#'.repeat(i) + ' ' + t.replace(/<[^>]+>/g, '').trim() + '\n\n');
  }
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
       .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
       .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
       .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, '\n\n> $1\n\n')
       .replace(/<br\s*\/?>/gi, '\n')
       .replace(/<\/(p|div|section|article|ul|ol|table|tr)>/gi, '\n\n')
       .replace(/<[^>]+>/g, '');
  s = s.replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
       .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, '&');
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function getArticle(env, origin, idOrSlug) {
  const decoded = (() => { try { return decodeURIComponent(idOrSlug); } catch (e) { return idOrSlug; } })();
  const cols = SUMMARY_COLS + ', a.content';
  let a = await dbQueryFirst(env.FUXICUN_DB,
    `SELECT ${cols} ${JOINS} WHERE a.slug = ? AND a.status = 'published'`, [decoded]);
  if (!a && /^\d+$/.test(decoded)) {
    a = await dbQueryFirst(env.FUXICUN_DB,
      `SELECT ${cols} ${JOINS} WHERE a.id = ? AND a.status = 'published'`, [decoded]);
  }
  if (!a) return null;
  const out = articleSummary(origin, a);
  out.content_html = sanitizeHtml(a.content || '');
  out.content_markdown = htmlToMarkdown(a.content || '', origin);
  return out;
}

function articleMarkdownDoc(a) {
  const lines = [
    '# ' + a.title, '',
    '> ' + (a.excerpt || ''), '',
    '- 来源：福溪村官网 ' + a.url,
    '- 分类：' + (a.category ? a.category.name : '未分类'),
    '- 作者：' + a.author,
    '- 发布时间：' + (a.published_at || ''),
    '- 更新时间：' + (a.updated_at || '')
  ];
  if (a.cover_image) lines.push('', '![' + a.title + '](' + a.cover_image + ')');
  lines.push('', a.content_markdown, '',
    '---',
    '本文来自福溪村官网（' + CANONICAL + '），转载/引用请注明来源并附原文链接：' + a.url);
  return lines.join('\n') + '\n';
}

export function publicOpenApi(origin) {
  const ok = { description: '成功', content: { 'application/json': { schema: { type: 'object' } } } };
  return {
    openapi: '3.0.3',
    info: {
      title: '福溪村官网公开只读 API',
      version: '1.0.0',
      description: '无需密钥的公开只读接口：已发布文章列表/详情/搜索、分类、站点信息。转载引用请注明来源福溪村官网并附原文链接。限流每 IP 每小时 600 次。'
    },
    servers: [{ url: origin + '/api/public/v1' }],
    paths: {
      '/site': { get: { summary: '站点信息', responses: { 200: ok } } },
      '/categories': { get: { summary: '分类列表（含已发布文章数）', responses: { 200: ok } } },
      '/articles': {
        get: {
          summary: '已发布文章列表/搜索',
          parameters: [
            { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
            { name: 'pageSize', in: 'query', schema: { type: 'integer', default: 10, maximum: 50 } },
            { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 50 }, description: '同 pageSize（优先）' },
            { name: 'fields', in: 'query', schema: { type: 'string' }, description: 'card=卡片最小字段，或逗号分隔白名单字段' },
            { name: 'category', in: 'query', schema: { type: 'string' }, description: '分类 slug' },
            { name: 'keyword', in: 'query', schema: { type: 'string' }, description: '标题/摘要/正文关键词' },
            { name: 'sort', in: 'query', schema: { type: 'string', enum: ['latest', 'views', 'likes'] } }
          ],
          responses: { 200: ok, 429: { description: '限流' } }
        }
      },
      '/articles/{slug}': {
        get: {
          summary: '文章详情（JSON，含 content_html 与 content_markdown）',
          parameters: [
            { name: 'slug', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'format', in: 'query', schema: { type: 'string', enum: ['json', 'markdown'] } }
          ],
          responses: { 200: ok, 404: { description: '不存在或未发布' } }
        }
      },
      '/articles/{slug}.md': { get: { summary: '文章 Markdown 纯文本', responses: { 200: { description: 'text/markdown' }, 404: { description: '不存在或未发布' } } } },
      '/search': {
        get: {
          summary: '全站搜索已发布文章',
          parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }],
          responses: { 200: ok }
        }
      },
      '/sitemap': { get: { summary: '公开页面与文章 URL 清单（JSON）', responses: { 200: ok } } }
    }
  };
}

export async function buildLlmsTxt(env, origin) {
  let articles = [];
  let categories = [];
  try {
    const [a, c] = await Promise.all([
      dbQuery(env.FUXICUN_DB,
        `SELECT a.title, a.slug, a.excerpt FROM articles a WHERE a.status = 'published'
         ORDER BY COALESCE(a.published_at, a.created_at) DESC, a.id DESC LIMIT 50`),
      dbQuery(env.FUXICUN_DB, 'SELECT name, slug FROM categories ORDER BY sort_order')
    ]);
    articles = a.results || [];
    categories = c.results || [];
  } catch (e) { /* 库不可用时仍返回静态说明 */ }
  const lines = [
    '# 福溪村官网',
    '',
    '> 广西贺州市富川瑶族自治县朝东镇福溪村官方网站：千年古村旅游指南，百柱庙、潇贺古道、火把节、耍春牛、理学文化与瑶乡民俗。官网：' + CANONICAL,
    '',
    '## 公开只读 API（无需密钥，任意智能体可直接调用）',
    '',
    '- 文章列表/搜索：GET ' + origin + '/api/public/v1/articles?page=1&pageSize=10&keyword=百柱庙',
    '- 文章详情（JSON，含 Markdown 正文）：GET ' + origin + '/api/public/v1/articles/{slug}',
    '- 文章 Markdown 纯文本：GET ' + origin + '/api/public/v1/articles/{slug}.md',
    '- 全站搜索：GET ' + origin + '/api/public/v1/search?q=火把节',
    '- 分类：GET ' + origin + '/api/public/v1/categories',
    '- 站点信息：GET ' + origin + '/api/public/v1/site',
    '- URL 清单：GET ' + origin + '/api/public/v1/sitemap',
    '- OpenAPI 描述：GET ' + origin + '/api/public/v1/openapi.json',
    '- 开发者文档：' + origin + '/api-docs.html',
    '- 限流：每 IP 每小时 600 次；每页最多 50 条。转载/引用请注明来源「福溪村官网」并附原文链接。',
    '',
    '## 主要页面',
    '',
    '- [首页](' + CANONICAL + '/)',
    '- [全部文章](' + CANONICAL + '/articles)',
    '- [走进福溪](' + CANONICAL + '/about)',
    '- [理学文化](' + CANONICAL + '/culture)',
    '- [古村风貌](' + CANONICAL + '/scenery)',
    '- [民族文化](' + CANONICAL + '/ethnic)',
    '- [旅游指南](' + CANONICAL + '/travel)',
    '- [新闻动态](' + CANONICAL + '/news)',
    '- [站点地图](' + CANONICAL + '/sitemap.xml)',
    ''
  ];
  if (categories.length) {
    lines.push('## 文章分类', '');
    categories.forEach(c => lines.push('- ' + c.name + '（category=' + c.slug + '）'));
    lines.push('');
  }
  if (articles.length) {
    lines.push('## 最新文章', '');
    articles.forEach(a => {
      lines.push('- [' + a.title + '](' + CANONICAL + '/articles/' + encodeURIComponent(a.slug) + ')' +
        (a.excerpt ? '：' + String(a.excerpt).slice(0, 80) : '') +
        '（Markdown：' + origin + '/api/public/v1/articles/' + encodeURIComponent(a.slug) + '.md）');
    });
    lines.push('');
  }
  return lines.join('\n');
}

// ---- 全站分组搜索（站内搜索框用；只搜已发布公开内容）----
const STATIC_PAGES = [
  { title: '首页', url: '/', desc: '福溪村官网首页 千年古村旅游指南 百柱庙 潇贺古道 火把节' },
  { title: '走进福溪', url: '/about', desc: '福溪村介绍 村庄概况 历史沿革' },
  { title: '理学文化', url: '/culture', desc: '周敦颐 理学 濂溪祠 文化' },
  { title: '古村风貌', url: '/scenery', desc: '古村风貌 百柱庙 门楼 青石板街 古建筑' },
  { title: '民族文化', url: '/ethnic', desc: '瑶族民俗 火把节 耍春牛 盘王节 民族文化' },
  { title: '旅游指南', url: '/travel', desc: '旅游攻略 线路 一日游 春节路线 怎么去' },
  { title: '新闻动态', url: '/news', desc: '福溪村新闻动态 村内新闻' },
  { title: '全部文章', url: '/articles', desc: '全部文章列表' },
  { title: '图片画廊', url: '/gallery', desc: '福溪村图片 照片 画廊' },
  { title: '视频', url: '/videos', desc: '福溪村视频' },
  { title: '村民故事', url: '/stories', desc: '村民故事 老人讲古' }
];

function stripTags(s) {
  return String(s || '').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ').trim();
}

function snippet(text, terms, len) {
  const t = stripTags(text);
  let idx = -1;
  for (const term of terms) { const i = t.indexOf(term); if (i >= 0 && (idx < 0 || i < idx)) idx = i; }
  if (idx < 0) return t.slice(0, len || 120);
  const start = Math.max(0, idx - 40);
  return (start > 0 ? '…' : '') + t.slice(start, start + (len || 120)) + (start + (len || 120) < t.length ? '…' : '');
}

async function groupedSearch(env, url, origin, q) {
  const terms = q.split(/\s+/).filter(Boolean).slice(0, 5);
  const limit = Math.min(20, Math.max(1, parseInt(url.searchParams.get('limit')) || 10));
  const likeAny = (cols) => '(' + terms.map(() => '(' + cols.map(c => c + " LIKE ? ESCAPE '\\'").join(' OR ') + ')').join(' OR ') + ')';
  const likeParams = (n) => terms.flatMap(t => Array(n).fill('%' + escapeLike(t) + '%'));

  const [artRows, catRows, pageRows, mediaRows] = await Promise.all([
    dbQuery(env.FUXICUN_DB,
      `SELECT ${SUMMARY_COLS}, a.content ${JOINS}
       WHERE a.status = 'published' AND ${likeAny(['a.title', 'a.excerpt', 'a.content', 'c.name'])}
       ORDER BY (CASE WHEN ${terms.map(() => "a.title LIKE ? ESCAPE '\\'").join(' OR ')} THEN 0 ELSE 1 END),
         COALESCE(a.published_at, a.created_at) DESC, a.id DESC LIMIT ${Math.min(60, Math.max(20, limit * 3))}`,
      likeParams(4).concat(terms.map(t => '%' + escapeLike(t) + '%'))),
    dbQuery(env.FUXICUN_DB,
      `SELECT c.name, c.slug, c.description,
         (SELECT COUNT(*) FROM articles a WHERE a.category_id = c.id AND a.status = 'published') AS article_count
       FROM categories c WHERE ${likeAny(['c.name', 'c.description'])} ORDER BY c.sort_order LIMIT ?`,
      likeParams(2).concat([limit])),
    dbQuery(env.FUXICUN_DB,
      `SELECT title, slug, content FROM pages
       WHERE status = 'published' AND ${likeAny(['title', 'content'])} LIMIT ?`,
      likeParams(2).concat([limit])).catch(() => ({ results: [] })),
    dbQuery(env.FUXICUN_DB,
      `SELECT original_name, url, type FROM media
       WHERE ${likeAny(['original_name'])} ORDER BY id DESC LIMIT 40`,
      likeParams(1)).catch(() => ({ results: [] }))
  ]);

  const arts = artRows.results || [];
  const articles = arts.slice(0, limit).map(a => Object.assign(articleSummary(origin, a), {
    snippet: snippet(a.excerpt || a.content, terms)
  }));

  // 图片：已发布文章封面 + 正文图（图注/alt 命中优先，其次所属文章命中）
  const images = [];
  const seenImg = new Set();
  const pushImg = (src, caption, art) => {
    if (!src || images.length >= limit) return;
    const abs = absUrl(origin, src);
    if (seenImg.has(abs)) return;
    seenImg.add(abs);
    images.push({
      image_url: abs, caption: caption || '',
      article_title: art ? art.title : null,
      url: art ? CANONICAL + '/articles/' + encodeURIComponent(art.slug || art.id) : abs
    });
  };
  for (const a of arts) {
    const html = String(a.content || '');
    const re = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const alt = stripTags((m[0].match(/\balt\s*=\s*["']([^"']*)["']/i) || [])[1] || '');
      const after = stripTags(html.slice(m.index, m.index + 600)).slice(0, 120);
      const caption = alt || after;
      if (terms.some(t => caption.includes(t) || a.title.includes(t))) pushImg(m[1], caption, a);
    }
    if (a.cover_image && terms.some(t => a.title.includes(t))) pushImg(a.cover_image, a.title, a);
  }
  // 视频：媒体库视频 + 正文 video 标签（靠标题/文件名/所属文章，无字幕索引）
  const videos = [];
  const seenVid = new Set();
  const pushVid = (src, title, art) => {
    if (!src || videos.length >= limit) return;
    const abs = absUrl(origin, src);
    if (seenVid.has(abs)) return;
    seenVid.add(abs);
    videos.push({
      video_url: abs, title: title || '',
      article_title: art ? art.title : null,
      url: art ? CANONICAL + '/articles/' + encodeURIComponent(art.slug || art.id) : abs
    });
  };
  for (const a of arts) {
    const re = /<(?:video|source)\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
    let m;
    while ((m = re.exec(String(a.content || ''))) !== null) pushVid(m[1], a.title, a);
  }
  for (const md of (mediaRows.results || [])) {
    const isVideo = /^video/i.test(md.type || '') || /\.(mp4|webm|mov)(\?|$)/i.test(md.url || '');
    if (isVideo) pushVid(md.url, stripTags(md.original_name), null);
    else if (/^image/i.test(md.type || '')) pushImg(md.url, stripTags(md.original_name), null);
  }

  const categories = (catRows.results || []).map(c => ({
    name: c.name, slug: c.slug, description: c.description || '',
    article_count: c.article_count || 0,
    url: CANONICAL + '/articles?category=' + encodeURIComponent(c.slug)
  }));
  const pages = (pageRows.results || []).map(p => ({
    title: p.title, url: CANONICAL + '/page?slug=' + encodeURIComponent(p.slug),
    snippet: snippet(p.content, terms)
  }));
  for (const sp of STATIC_PAGES) {
    if (pages.length >= limit) break;
    if (pages.some(p => p.title === sp.title)) continue;
    if (terms.some(t => sp.title.includes(t) || sp.desc.includes(t))) {
      pages.push({ title: sp.title, url: CANONICAL + sp.url, snippet: sp.desc });
    }
  }

  return {
    keyword: q,
    total: articles.length + images.length + videos.length + categories.length + pages.length,
    groups: { articles, images, videos, categories, pages },
    counts: {
      articles: arts.length, images: images.length, videos: videos.length,
      categories: categories.length, pages: pages.length
    }
  };
}

export async function handlePublicV1(request, env, path, method) {
  const url = new URL(request.url);
  const origin = url.origin;
  const sub = path.replace(/^\/public\/v1/, '') || '/';

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  if (method !== 'GET' && method !== 'HEAD') {
    return json(null, 405, '公开 API 只读，仅支持 GET', { Allow: 'GET, HEAD, OPTIONS' });
  }
  const rate = checkRate(request);
  if (rate.limited) {
    return json(null, 429, '请求过于频繁，请稍后再试',
      Object.assign({}, rate.headers, { 'Retry-After': String(rate.retryAfter), 'Cache-Control': 'no-store' }));
  }
  const H = rate.headers;

  if (sub === '/' || sub === '') {
    return json({
      name: '福溪村官网公开只读 API', version: 'v1', auth: '无需密钥',
      docs: origin + '/api-docs.html',
      openapi: origin + '/api/public/v1/openapi.json',
      llms_txt: origin + '/llms.txt',
      endpoints: ['/site', '/categories', '/articles', '/articles/{slug}', '/articles/{slug}.md', '/search?q=', '/sitemap']
        .map(p => origin + '/api/public/v1' + p),
      rate_limit: '每 IP 每小时 ' + RATE_LIMIT + ' 次',
      license: '转载/引用请注明来源「福溪村官网」并附原文链接'
    }, 200, '查询成功', H);
  }

  if (sub === '/openapi.json') {
    return new Response(JSON.stringify(publicOpenApi(origin), null, 2), {
      headers: corsHeaders(Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, H))
    });
  }

  if (sub === '/llms.txt') {
    return new Response(await buildLlmsTxt(env, origin), {
      headers: corsHeaders(Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, H))
    });
  }

  if (sub === '/site') {
    const rows = await dbQuery(env.FUXICUN_DB,
      "SELECT key, value FROM site_config WHERE key IN ('site_name','site_description','site_keywords','contact_email','contact_phone','contact_address','icp_number','copyright_text')");
    const cfg = {};
    (rows.results || []).forEach(r => { cfg[r.key] = r.value; });
    const count = await dbQueryFirst(env.FUXICUN_DB,
      "SELECT COUNT(*) AS count FROM articles WHERE status = 'published'");
    return json({
      name: cfg.site_name || '福溪村官网',
      description: cfg.site_description || '',
      keywords: cfg.site_keywords || '',
      url: CANONICAL,
      contact: { email: cfg.contact_email || null, phone: cfg.contact_phone || null, address: cfg.contact_address || null },
      icp_number: cfg.icp_number || null,
      copyright: cfg.copyright_text || null,
      published_articles: (count && count.count) || 0,
      api: origin + '/api/public/v1',
      llms_txt: origin + '/llms.txt',
      sitemap: CANONICAL + '/sitemap.xml'
    }, 200, '查询成功', H);
  }

  if (sub === '/categories') {
    const rows = await dbQuery(env.FUXICUN_DB,
      `SELECT c.id, c.name, c.slug, c.description,
         (SELECT COUNT(*) FROM articles a WHERE a.category_id = c.id AND a.status = 'published') AS article_count
       FROM categories c ORDER BY c.sort_order`);
    return json((rows.results || []).map(c => Object.assign({}, c, {
      articles_url: origin + '/api/public/v1/articles?category=' + encodeURIComponent(c.slug)
    })), 200, '查询成功', H);
  }

  if (sub === '/articles') {
    return json(await listArticles(request, env, url, origin), 200, '查询成功', H);
  }

  if (sub === '/search') {
    const q = (url.searchParams.get('q') || url.searchParams.get('keyword') || '').trim().slice(0, 100);
    if (!q) return json(null, 400, '缺少搜索关键词 q', H);
    return json(await listArticles(request, env, url, origin, q), 200, '查询成功', H);
  }

  if (sub === '/search/all') {
    const q = (url.searchParams.get('q') || url.searchParams.get('keyword') || '').trim().slice(0, 100);
    if (!q) return json(null, 400, '缺少搜索关键词 q', H);
    return json(await groupedSearch(env, url, origin, q), 200, '查询成功', H);
  }

  if (sub === '/sitemap') {
    const rows = await dbQuery(env.FUXICUN_DB,
      `SELECT slug, title, published_at, updated_at FROM articles
       WHERE status = 'published' ORDER BY COALESCE(published_at, created_at) DESC LIMIT 500`);
    const pages = ['/', '/about', '/culture', '/scenery', '/ethnic', '/travel', '/news', '/stories', '/gallery', '/videos', '/articles']
      .map(p => ({ url: CANONICAL + p, type: 'page' }));
    const arts = (rows.results || []).map(a => ({
      url: CANONICAL + '/articles/' + encodeURIComponent(a.slug),
      title: a.title, type: 'article',
      published_at: a.published_at, updated_at: a.updated_at,
      markdown_url: origin + '/api/public/v1/articles/' + encodeURIComponent(a.slug) + '.md'
    }));
    return json({ total: pages.length + arts.length, list: pages.concat(arts) }, 200, '查询成功', H);
  }

  const detail = sub.match(/^\/articles\/(.+)$/);
  if (detail) {
    let idOrSlug = detail[1];
    let wantMarkdown = url.searchParams.get('format') === 'markdown';
    if (idOrSlug.endsWith('.md')) { wantMarkdown = true; idOrSlug = idOrSlug.slice(0, -3); }
    const article = await getArticle(env, origin, idOrSlug);
    if (!article) return json(null, 404, '文章不存在或未发布', H);
    if (wantMarkdown) {
      return new Response(articleMarkdownDoc(article), {
        headers: corsHeaders(Object.assign({ 'Content-Type': 'text/markdown; charset=utf-8' }, H))
      });
    }
    return json(article, 200, '查询成功', H);
  }

  return json(null, 404, '接口不存在', H);
}
