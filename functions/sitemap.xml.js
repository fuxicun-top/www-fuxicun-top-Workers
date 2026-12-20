// ========================================
// 文件说明：动态生成 sitemap.xml（SEO 站点地图）
// 文件路径：functions/sitemap.xml.js
// 功能：从数据库读取已发布文章，生成包含所有页面的 XML 站点地图
// ========================================

/**
 * Cloudflare Pages Function - 处理 /sitemap.xml 请求
 * 动态生成包含所有已发布文章的 XML 站点地图
 * 静态页面使用无后缀规范 URL；文章 lastmod 使用 ISO 8601 格式
 */
export async function onRequest(context) {
  const { env } = context;
  const baseUrl = 'https://www.fuxicun.top';

  // 静态页面配置（规范 URL 与页面 canonical 保持一致，不带 .html 后缀）
  const staticPages = [
    { path: '/', changefreq: 'daily', priority: '1.0' },
    { path: '/about', changefreq: 'monthly', priority: '0.8' },
    { path: '/culture', changefreq: 'monthly', priority: '0.8' },
    { path: '/scenery', changefreq: 'monthly', priority: '0.7' },
    { path: '/ethnic', changefreq: 'monthly', priority: '0.7' },
    { path: '/travel', changefreq: 'monthly', priority: '0.7' },
    { path: '/news', changefreq: 'daily', priority: '0.8' },
    { path: '/stories', changefreq: 'weekly', priority: '0.7' },
    { path: '/gallery', changefreq: 'monthly', priority: '0.6' },
    { path: '/videos', changefreq: 'weekly', priority: '0.6' },
    { path: '/articles', changefreq: 'daily', priority: '0.9' }
  ];

  // 构建 XML 头部（不使用 Google News 命名空间：本站文章非 2 天内新闻）
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n';
  xml += '        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n';

  // 添加静态页面（无真实更新时间时省略 lastmod，避免恒为当天误导搜索引擎）
  for (const page of staticPages) {
    xml += '  <url>\n';
    xml += '    <loc>' + baseUrl + page.path + '</loc>\n';
    xml += '    <changefreq>' + page.changefreq + '</changefreq>\n';
    xml += '    <priority>' + page.priority + '</priority>\n';
    xml += '  </url>\n';
  }

  // 从数据库获取已发布文章
  try {
    const articles = await env.FUXICUN_DB.prepare(
      "SELECT id, title, slug, excerpt, cover_image, published_at, updated_at FROM articles WHERE status = 'published' ORDER BY published_at DESC"
    ).all();

    if (articles.results && articles.results.length > 0) {
      for (const article of articles.results) {
        // 优先使用 slug 作为友好 URL，否则使用 id（旧详情页是唯一地址时保留）
        var articlePath = article.slug
          ? '/articles/' + encodeURIComponent(article.slug)
          : '/article-detail.html?id=' + article.id;

        var lastmod = formatLastmod(article.updated_at || article.published_at);

        xml += '  <url>\n';
        xml += '    <loc>' + escapeXml(baseUrl + articlePath) + '</loc>\n';
        if (lastmod) {
          xml += '    <lastmod>' + lastmod + '</lastmod>\n';
        }
        xml += '    <changefreq>monthly</changefreq>\n';
        xml += '    <priority>0.6</priority>\n';

        // 图片扩展标签（有助于图片搜索索引），image:loc 必须是绝对 URL
        if (article.cover_image) {
          xml += '    <image:image>\n';
          xml += '      <image:loc>' + escapeXml(absoluteUrl(article.cover_image, baseUrl)) + '</image:loc>\n';
          xml += '      <image:title>' + escapeXml(article.title) + '</image:title>\n';
          if (article.excerpt) {
            xml += '      <image:caption>' + escapeXml(article.excerpt) + '</image:caption>\n';
          }
          xml += '    </image:image>\n';
        }

        xml += '  </url>\n';
      }
    }
  } catch (e) {
    // 数据库查询失败时不添加文章链接，但静态页面仍然可用
    console.error('Sitemap: 读取文章列表失败:', e.message);
  }

  xml += '</urlset>';

  // 返回 XML 响应，设置缓存头（1小时浏览器缓存）
  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600'
    }
  });
}

/**
 * 把数据库时间格式化为 sitemap 要求的 ISO 8601
 * 数据库存的是本地时间 "YYYY-MM-DD HH:MM:SS"，按东八区补时区
 * @param {string} value
 * @returns {string} ISO 8601 字符串，无法识别时返回空字符串
 */
function formatLastmod(value) {
  if (!value) return '';
  var str = String(value).trim();
  var m = str.match(/^(\d{4}-\d{2}-\d{2})[ ](\d{2}:\d{2}:\d{2})$/);
  if (m) return m[1] + 'T' + m[2] + '+08:00';
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) return str;
  return '';
}

/**
 * 把相对路径补成绝对 URL
 * @param {string} url
 * @param {string} baseUrl
 * @returns {string}
 */
function absoluteUrl(url, baseUrl) {
  var str = String(url).trim();
  if (/^https?:\/\//i.test(str)) return str;
  if (str.startsWith('//')) return 'https:' + str;
  if (str.startsWith('/')) return baseUrl + str;
  return baseUrl + '/' + str;
}

/**
 * 转义 XML 特殊字符
 * @param {string} str - 需要转义的字符串
 * @returns {string} 转义后的字符串
 */
function escapeXml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
