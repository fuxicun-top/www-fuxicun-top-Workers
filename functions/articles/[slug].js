// ========================================
// 文件说明：文章友好 URL 处理（SEO 优化）
// 文件路径：functions/articles/[slug].js
// 功能：处理 /articles/xxx 友好 URL，服务端渲染文章页面
//       包含完整的 OG/Twitter Card meta 标签和 JSON-LD 结构化数据
// ========================================

/**
 * Cloudflare Pages Function - 处理 /articles/:slug 请求
 * 通过 slug 查找文章，返回带有完整 SEO meta 标签的 HTML 页面
 * 这样搜索引擎爬虫可以直接获取 meta 信息，无需执行 JavaScript
 */
import { imgAttrs, imgSrcset, withEtag } from '../_edge.js';

// 正文/封面实际显示宽：容器左右内边距 + 文章卡片左右内边距逐档扣除，
// 避免 sizes 写 100vw 时手机高清屏误选过大的 1200 档。
const ARTICLE_IMAGE_SIZES = '(max-width:480px) calc(100vw - 40px), (max-width:768px) calc(100vw - 88px), (max-width:1232px) calc(100vw - 96px), 1136px';
const RELATED_IMAGE_SIZES = '(max-width:520px) calc(100vw - 24px), (max-width:768px) 280px, 240px';

export async function onRequest(context) {
  const { params, env } = context;
  // 解码 URL 编码的中文字符
  var slug;
  try {
    slug = decodeURIComponent(params.slug);
  } catch (e) {
    slug = params.slug;
  }

  // 如果 slug 是纯数字，先按 ID 查找并重定向到友好 URL
  if (/^\d+$/.test(slug)) {
    try {
      var articleById = await env.FUXICUN_DB.prepare(
        "SELECT id, slug FROM articles WHERE id = ? AND status = 'published'"
      ).bind(parseInt(slug)).first();

      if (articleById && articleById.slug) {
        return Response.redirect('/articles/' + articleById.slug, 301);
      } else if (articleById) {
        return Response.redirect('/article-detail.html?id=' + articleById.id, 301);
      }
    } catch (e) {
      console.error('文章查询失败:', e.message);
    }
    // ID 未找到，继续按 slug 查找（可能是数字 slug）
  }

  // 通过 slug 查询文章详情（包含作者和分类信息）
  try {
    var article = await env.FUXICUN_DB.prepare(
      `SELECT a.id, a.title, a.slug, a.content, a.excerpt, a.cover_image,
              a.published_at, a.updated_at, a.views, a.likes, a.category_id,
              COALESCE(u.display_name, u.username) AS author_name,
              c.name AS category_name, c.slug AS category_slug
       FROM articles a
       LEFT JOIN users u ON a.author_id = u.id
       LEFT JOIN categories c ON a.category_id = c.id
       WHERE a.slug = ? AND a.status = 'published'`
    ).bind(slug).first();

    if (!article) {
      // slug 未找到，尝试按标题模糊匹配
      article = await env.FUXICUN_DB.prepare(
        `SELECT a.id, a.title, a.slug, a.content, a.excerpt, a.cover_image,
                a.published_at, a.updated_at, a.views, a.likes, a.category_id,
                COALESCE(u.display_name, u.username) AS author_name,
                c.name AS category_name, c.slug AS category_slug
         FROM articles a
         LEFT JOIN users u ON a.author_id = u.id
         LEFT JOIN categories c ON a.category_id = c.id
         WHERE a.id = ? AND a.status = 'published'`
      ).bind(parseInt(slug) || 0).first();

      if (!article) {
        return new Response(generate404Page(), {
          status: 404,
          headers: { 'Content-Type': 'text/html; charset=utf-8' }
        });
      }
    }

    // 相关阅读：同分类与标题关键词优先，排除自身，服务端直出内链
    var relatedArticles = [];
    try {
      var relatedResult = await env.FUXICUN_DB.prepare(
        `SELECT a.id, a.title, a.slug, a.excerpt, a.cover_image,
                a.published_at, a.category_id, c.name AS category_name
         FROM articles a
         LEFT JOIN categories c ON a.category_id = c.id
         WHERE a.status = 'published' AND a.id != ? AND a.slug IS NOT NULL AND a.slug != ''
         ORDER BY a.published_at DESC
         LIMIT 50`
      ).bind(article.id).all();
      relatedArticles = pickRelatedArticles(article, (relatedResult && relatedResult.results) || [], 4);
    } catch (e) {
      console.error('相关文章查询失败:', e.message);
    }

    // 正文图真实尺寸（CLS 修复）：声明比例与实际不符是布局偏移主因，
    // 从 R2 读图片头部解析真实宽高；页面有边缘缓存，成本摊薄
    var imgDims = await collectImageDims(env, article);
    // 生成带 SEO 标签的 HTML 页面
    var html = generateArticlePage(article, relatedArticles, imgDims);
    return withEtag(context.request, new Response(html, {
      status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' }
    }), 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
  } catch (e) {
    console.error('文章页面生成失败:', e.message);
    return new Response('服务器错误', { status: 500 });
  }
}

// 简易 Markdown 渲染器
function upgradeHttpLinks(html) {
  // 正文旧外链 http->https（已知支持 https 的来源站），避免混合内容/降级跳转
  return String(html || '').replace(/http:\/\/(mt\.sohu\.com|m\.sohu\.com|www\.bilibili\.com|touch\.travel\.qunar\.com|quanmin\.baidu\.com|mzt\.gxzf\.gov\.cn)/g, 'https://$1');
}
function renderMarkdown(md, imgDims) {
  md = upgradeHttpLinks(md);
  renderMarkdown._imgSeen = false;
  if (!md) return '';
  // 旧 HTML 内容（以标签开头）入库时已 sanitize；输出前仍须给正文图补真实宽高与多档 srcset，
  // 否则浏览器只能下载原图且无法预留比例（CLS）。
  if (/^\s*</.test(md)) return enhanceHtmlImages(sanitizeHtml(md), imgDims);
  var esc = function (s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var inline = function (s) {
    return esc(s)
      .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, url) {
        if (!/^(https?:\/\/|\/)/.test(url)) return alt;
        var eager = !renderMarkdown._imgSeen; renderMarkdown._imgSeen = true;
        var dim = (imgDims && imgDims[url]) || { w: 1200, h: 800 };
        return '<img src="' + url + '"' + imgAttrs(url, ARTICLE_IMAGE_SIZES, eager) + ' alt="' + alt + '" width="' + dim.w + '" height="' + dim.h + '" style="max-width:100%;height:auto;border-radius:4px;">';
      })
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, text, url) {
        return /^(https?:\/\/|\/|#)/.test(url) ? '<a href="' + url + '" target="_blank" rel="noopener noreferrer" style="color:var(--color-primary);">' + text + '</a>' : text;
      })
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/~~(.+?)~~/g, '<del>$1</del>')
      .replace(/\*([^*\n]+?)\*/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  };
  var lines = String(md).replace(/\r\n/g, '\n').split('\n');
  var out = [], i = 0;
  var isTableSep = function (l) { return /^\s*\|?[\s:|-]+\|?\s*$/.test(l) && l.indexOf('-') > -1; };
  var cells = function (l) { return l.trim().replace(/^\||\|$/g, '').split('|').map(function (c) { return c.trim(); }); };
  while (i < lines.length) {
    var line = lines[i];
    if (/^```/.test(line)) {
      var buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++; }
      i++;
      out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>');
    } else if (/^\s*$/.test(line)) { i++; }
    else if (/^#{1,3}\s/.test(line)) {
      var lvl = line.match(/^#+/)[0].length;
      out.push('<h' + lvl + '>' + inline(line.replace(/^#+\s/, '')) + '</h' + lvl + '>'); i++;
    } else if (/^---+$/.test(line.trim())) { out.push('<hr style="border:none;border-top:1px solid #ddd;margin:16px 0;">'); i++; }
    else if (/^>\s?/.test(line)) {
      var q = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { q.push(lines[i].replace(/^>\s?/, '')); i++; }
      out.push('<blockquote>' + inline(q.join(' ')) + '</blockquote>');
    } else if (line.indexOf('|') > -1 && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      var head = cells(line); i += 2; var rows = [];
      while (i < lines.length && lines[i].indexOf('|') > -1 && lines[i].trim()) { rows.push(cells(lines[i])); i++; }
      var t = '<div style="overflow-x:auto;"><table style="border-collapse:collapse;width:100%;"><thead><tr>' +
        head.map(function (c) { return '<th style="border:1px solid #ddd;padding:8px;text-align:left;">' + inline(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td style="border:1px solid #ddd;padding:8px;">' + inline(c) + '</td>'; }).join('') + '</tr>'; }).join('') +
        '</tbody></table></div>';
      out.push(t);
    } else if (/^\s*[-*]\s/.test(line)) {
      var items = [];
      while (i < lines.length && /^\s*[-*]\s/.test(lines[i])) { items.push(lines[i].replace(/^\s*[-*]\s/, '')); i++; }
      out.push('<ul>' + items.map(function (x) { return '<li>' + inline(x) + '</li>'; }).join('') + '</ul>');
    } else if (/^\s*\d+\.\s/.test(line)) {
      var oitems = [];
      while (i < lines.length && /^\s*\d+\.\s/.test(lines[i])) { oitems.push(lines[i].replace(/^\s*\d+\.\s/, '')); i++; }
      out.push('<ol>' + oitems.map(function (x) { return '<li>' + inline(x) + '</li>'; }).join('') + '</ol>');
    } else {
      var p = [line]; i++;
      while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|>|```|\s*[-*]\s|\s*\d+\.\s)/.test(lines[i]) && !(lines[i].indexOf('|') > -1 && i + 1 < lines.length && isTableSep(lines[i + 1]))) { p.push(lines[i]); i++; }
      out.push('<p>' + p.map(inline).join('<br>') + '</p>');
    }
  }
  return out.join('\n');
}

// 给旧 HTML 正文中的 <img> 注入真实宽高与 480/640/800/1200 多档 srcset。
// 已有属性一律保留、不重复添加；尺寸解析失败时用 3:2 占位比例，至少预留布局空间。
function enhanceHtmlImages(html, imgDims) {
  var seen = 0;
  return String(html || '').replace(/<img\b([^>]*)>/gi, function (tag, attrs) {
    var srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`>]+))/i);
    if (!srcMatch) return tag;
    var src = (srcMatch[1] || srcMatch[2] || srcMatch[3] || '').replace(/&amp;/gi, '&');
    if (!src || /^(?:data|javascript):/i.test(src)) return tag;
    seen++;
    var add = '';
    var dim = (imgDims && imgDims[src]) || { w: 1200, h: 800 };
    if (!/\bwidth\s*=/i.test(attrs)) add += ' width="' + dim.w + '"';
    if (!/\bheight\s*=/i.test(attrs)) add += ' height="' + dim.h + '"';
    var srcset = imgSrcset(src);
    if (srcset && !/\bsrcset\s*=/i.test(attrs)) {
      add += ' srcset="' + escapeHtml(srcset) + '"';
      if (!/\bsizes\s*=/i.test(attrs)) add += ' sizes="' + ARTICLE_IMAGE_SIZES + '"';
    } else if (srcset && !/\bsizes\s*=/i.test(attrs)) {
      add += ' sizes="' + ARTICLE_IMAGE_SIZES + '"';
    }
    if (!/\bloading\s*=/i.test(attrs)) {
      add += seen === 1 ? ' loading="eager" fetchpriority="high"' : ' loading="lazy"';
    }
    if (!/\bdecoding\s*=/i.test(attrs)) add += ' decoding="async"';
    if (srcset && !/\bonerror\s*=/i.test(attrs)) {
      add += ' onerror="this.onerror=null;this.removeAttribute(\'srcset\');this.src=\'' +
        src.replace(/\\/g, '\\\\').replace(/'/g, '%27').replace(/"/g, '%22') + '\'"';
    }
    return '<img' + attrs + add + '>';
  });
}

/**
 * 生成文章详情页完整 HTML
 * 包含 OG 标签、Twitter Card、JSON-LD 结构化数据
 * @param {Object} article - 文章数据对象
 * @returns {string} 完整的 HTML 页面字符串
 */
function generateArticlePage(article, relatedArticles, imgDims) {
  var baseUrl = 'https://www.fuxicun.top';
  var articleUrl = baseUrl + '/articles/' + (article.slug || article.id);
  var title = escapeHtml(article.title) + ' - 福溪村';
  var description = escapeHtml(article.excerpt || article.title);
  var publishedTime = article.published_at || '';
  var modifiedTime = article.updated_at || publishedTime;
  var authorName = escapeHtml(article.author_name || '福溪村');
  var categoryName = escapeHtml(article.category_name || '新闻动态');
  var coverImage = article.cover_image ? (article.cover_image.startsWith('http') ? article.cover_image : baseUrl + article.cover_image) : baseUrl + '/images/logo/logo.svg';
  var coverDim = (article.cover_image && imgDims && imgDims[article.cover_image]) || { w: 1200, h: 675 };

  // 截取正文前 200 字作为摘要（去除 HTML 标签）
  var plainContent = article.content ? article.content.replace(/<[^>]*>/g, '').substring(0, 200) : '';
  var excerpt = escapeHtml(article.excerpt || plainContent);

  // JSON-LD 结构化数据（NewsArticle 类型）
  var jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    'headline': article.title,
    'description': excerpt,
    'image': coverImage,
    'datePublished': publishedTime,
    'dateModified': modifiedTime,
    'author': {
      '@type': 'Person',
      'name': authorName
    },
    'publisher': {
      '@type': 'Organization',
      'name': '福溪村',
      'logo': {
        '@type': 'ImageObject',
        'url': baseUrl + '/images/logo/logo.svg'
      }
    },
    'mainEntityOfPage': {
      '@type': 'WebPage',
      '@id': articleUrl
    },
    'articleSection': categoryName,
    'inLanguage': 'zh-CN'
  };

  return '<!DOCTYPE html>\n' +
    '<html lang="zh-CN">\n' +
    '<head>\n' +
    '  <meta charset="UTF-8">\n' +
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n' +
    // SEO 基础 meta 标签
    '  <title>' + title + '</title>\n' +
    '  <meta name="description" content="' + description + '">\n' +
    '  <meta name="author" content="' + authorName + '">\n' +
    '  <meta name="keywords" content="' + categoryName + ',福溪村,' + escapeHtml(article.title) + '">\n' +
    '  <link rel="canonical" href="' + articleUrl + '">\n' +
    // Open Graph 标签（Facebook/微信等社交平台分享）
    '  <meta property="og:type" content="article">\n' +
    '  <meta property="og:title" content="' + escapeHtml(article.title) + '">\n' +
    '  <meta property="og:description" content="' + description + '">\n' +
    '  <meta property="og:image" content="' + coverImage + '">\n' +
    '  <meta property="og:url" content="' + articleUrl + '">\n' +
    '  <meta property="og:site_name" content="福溪村">\n' +
    '  <meta property="og:locale" content="zh_CN">\n' +
    (publishedTime ? '  <meta property="article:published_time" content="' + publishedTime + '">\n' : '') +
    (modifiedTime ? '  <meta property="article:modified_time" content="' + modifiedTime + '">\n' : '') +
    '  <meta property="article:author" content="' + authorName + '">\n' +
    '  <meta property="article:section" content="' + categoryName + '">\n' +
    // Twitter Card 标签
    '  <meta name="twitter:card" content="summary_large_image">\n' +
    '  <meta name="twitter:title" content="' + escapeHtml(article.title) + '">\n' +
    '  <meta name="twitter:description" content="' + description + '">\n' +
    '  <meta name="twitter:image" content="' + coverImage + '">\n' +
    // JSON-LD 结构化数据
    '  <script type="application/ld+json">\n' +
    JSON.stringify(jsonLd, null, 2) + '\n' +
    '  </script>\n' +
    // 页面资源
    '  <link rel="icon" href="/images/favicon.ico">\n' +
    (article.cover_image ? '  <link rel="preload" as="image" imagesrcset="' + escapeHtml(imgSrcset(article.cover_image)) + '" imagesizes="' + ARTICLE_IMAGE_SIZES + '" fetchpriority="high">\n' : '') +
    '  <link rel="stylesheet" href="/assets/perf/fx-article-detail-ssr.10d7f1f8aa.css">\n' +
    '  <link rel="stylesheet" href="/assets/perf/fx-common.6f44f6d66e.css">\n' +
    '  <link rel="stylesheet" href="/assets/perf/fx-article-detail.1a69523b4d.css">\n' +
    '  <script src="/assets/perf/fx-theme.6d08b8371b.js"></script>\n' +
    '</head>\n' +
    '<body>\n' +
    '  <header class="site-header" id="site-header"></header>\n' +
    '  <main class="main-content">\n' +
    '    <div class="container">\n' +
    '      <nav class="breadcrumb">\n' +
    '        <a href="/">首页</a>\n' +
    '        <span class="breadcrumb__sep">/</span>\n' +
    '        <a href="/articles">全部文章</a>\n' +
    '        <span class="breadcrumb__sep">/</span>\n' +
    '        <span class="breadcrumb__current">' + escapeHtml(article.title) + '</span>\n' +
    '      </nav>\n' +
    '      <article class="article-detail" id="article-detail">\n' +
    // 服务端预渲染文章内容（同时给 JS 客户端提供数据）
    '        <div class="article-detail__header">\n' +
    '          <h1 class="article-detail__title">' + escapeHtml(article.title) + '</h1>\n' +
    '          <div class="article-detail__meta">\n' +
    '            <span>作者：' + authorName + '</span>\n' +
    (categoryName ? '            <span>分类：' + categoryName + '</span>\n' : '') +
    '            <span>发布时间：' + (publishedTime || '未知') + '</span>\n' +
    '            <span>' + (article.views || 0) + ' 浏览</span>\n' +
    '          </div>\n' +
    '        </div>\n' +
    (article.cover_image && (article.content || '').indexOf(article.cover_image) === -1 ? '        <img src="' + escapeHtml(article.cover_image) + '"' + imgAttrs(article.cover_image, ARTICLE_IMAGE_SIZES, true) + ' alt="' + escapeHtml(article.title) + '" class="article-detail__cover" width="' + coverDim.w + '" height="' + coverDim.h + '">\n' : '') +
    '        <div class="article-detail__content">' + renderMarkdown(article.content || '', imgDims) + '</div>\n' +
    '        <div class="article-detail__actions">\n' +
    '          <button class="btn-like" id="btn-like">\n' +
    '            <span>&#9829;</span> <span id="like-count">' + (article.likes || 0) + '</span>\n' +
    '          </button>\n' +
    '        </div>\n' +
    '      </article>\n' +
    renderRelatedSection(relatedArticles) +
    // 评论区
    '      <section class="comments-section" id="comments-section">\n' +
    '        <h3 class="comments-title">评论</h3>\n' +
    '        <div class="comment-form" id="comment-form">\n' +
    '          <div class="comment-guest-fields" id="comment-guest-fields">\n' +
    '            <input type="text" class="form-input" id="comment-guest-name" placeholder="昵称（必填）" maxlength="20">\n' +
    '          </div>\n' +
    '          <textarea class="form-input form-textarea" id="comment-content" placeholder="写下你的评论..." rows="3"></textarea>\n' +
    '          <button class="btn btn-primary" id="btn-submit-comment">发表评论</button>\n' +
    '        </div>\n' +
    '        <div class="comment-login-tip" id="comment-login-tip" style="display:none;">\n' +
    '          <a href="/login.html">登录</a>后可以发表评论\n' +
    '        </div>\n' +
    '        <div class="comments-list" id="comments-list"></div>\n' +
    '      </section>\n' +
    '    </div>\n' +
    '  </main>\n' +
    '  <footer class="site-footer" id="site-footer"></footer>\n' +
    // 注入文章 ID 给客户端脚本使用
    '  <script>window.__ARTICLE_ID__ = ' + article.id + ';</script>\n' +
    '  <script defer src="/assets/perf/fx-common.557c3bccdf.js"></script>\n' +
    '  <script defer src="/assets/perf/fx-article-detail.974e2f795e.js"></script>\n' +
    '</body>\n' +
    '</html>';
}

/**
 * 挑选相关文章：同分类加权，标题共享关键词加权，其次按发布时间新近排序
 */
function pickRelatedArticles(article, candidates, limit) {
  var keywords = ['潇贺古道', '百柱庙', '火把节', '周敦颐', '风雨桥', '古建筑', '旅游攻略', '理学', '瑶族', '岔山', '秀水'];
  var title = article.title || '';
  var scored = candidates.map(function (item, index) {
    var score = 0;
    if (article.category_id && item.category_id === article.category_id) score += 3;
    keywords.forEach(function (kw) {
      if (title.indexOf(kw) !== -1 && (item.title || '').indexOf(kw) !== -1) score += 2;
    });
    return { item: item, score: score, index: index };
  });
  scored.sort(function (a, b) {
    return b.score - a.score || a.index - b.index;
  });
  return scored.slice(0, limit).map(function (entry) { return entry.item; });
}

/**
 * 相关阅读区块（服务端直出，爬虫无需 JS 即可看到内链）
 */
function renderRelatedSection(relatedArticles) {
  var cards = (relatedArticles || []).map(function (item) {
    var date = (item.published_at || '').substring(0, 10);
    var cover = item.cover_image
      ? '          <a href="/articles/' + escapeHtml(item.slug) + '"><img src="' + escapeHtml(item.cover_image) + '"' + imgAttrs(item.cover_image, RELATED_IMAGE_SIZES, false) + ' alt="' + escapeHtml(item.title) + '" width="800" height="450" style="width:100%;height:140px;object-fit:cover;border-radius:8px 8px 0 0;display:block;"></a>\n'
      : '';
    return '        <article style="border:1px solid var(--color-border,#e5e5e5);border-radius:8px;overflow:hidden;background:var(--color-bg,#fff);">\n' +
      cover +
      '          <div style="padding:14px 16px;">\n' +
      '            <p style="margin:0 0 6px;font-size:13px;color:var(--color-text-secondary,#666);">' + escapeHtml(item.category_name || '福溪村') + (date ? ' · ' + date : '') + '</p>\n' +
      '            <h3 style="margin:0 0 8px;font-size:16px;line-height:1.5;"><a href="/articles/' + escapeHtml(item.slug) + '">' + escapeHtml(item.title) + '</a></h3>\n' +
      (item.excerpt ? '            <p style="margin:0;font-size:14px;line-height:1.6;color:var(--color-text-secondary,#666);">' + escapeHtml(item.excerpt.substring(0, 80)) + '</p>\n' : '') +
      '          </div>\n' +
      '        </article>\n';
  }).join('');

  return '      <section class="related-articles" style="margin:40px 0;">\n' +
    '        <h2 style="font-size:22px;margin:0 0 18px;">相关阅读 · 继续了解福溪村</h2>\n' +
    (cards
      ? '        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px;">\n' + cards + '        </div>\n'
      : '') +
    '        <p style="margin:18px 0 0;"><a href="/articles">← 返回全部文章</a> · <a href="/news">新闻动态</a> · <a href="/">福溪村官网首页</a></p>\n' +
    '      </section>\n';
}

/**
 * 生成 404 页面
 * @returns {string} 404 页面 HTML
 */
function generate404Page() {
  return '<!DOCTYPE html>\n' +
    '<html lang="zh-CN">\n' +
    '<head>\n' +
    '  <meta charset="UTF-8">\n' +
    '  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n' +
    '  <title>页面不存在 - 福溪村</title>\n' +
    '  <link rel="stylesheet" href="/assets/perf/fx-article-detail-ssr.10d7f1f8aa.css">\n' +
    '  <link rel="stylesheet" href="/assets/perf/fx-common.6f44f6d66e.css">\n' +
    '  <link rel="stylesheet" href="/assets/perf/fx-article-detail.1a69523b4d.css">\n' +
    '  <style>\n' +
    '    .error-page { display:flex; flex-direction:column; align-items:center; justify-content:center; min-height:80vh; text-align:center; }\n' +
    '    .error-code { font-size:6rem; font-weight:700; color:var(--color-primary,#2d6a4f); margin-bottom:1rem; }\n' +
    '    .error-msg { font-size:1.25rem; color:#666; margin-bottom:2rem; }\n' +
    '    .error-link { padding:0.75rem 2rem; background:var(--color-primary,#2d6a4f); color:#fff; border-radius:8px; text-decoration:none; }\n' +
    '  </style>\n' +
    '</head>\n' +
    '<body>\n' +
    '  <div class="error-page">\n' +
    '    <div class="error-code">404</div>\n' +
    '    <p class="error-msg">抱歉，您访问的文章不存在</p>\n' +
    '    <a href="/" class="error-link">返回首页</a>\n' +
    '  </div>\n' +
    '</body>\n' +
    '</html>';
}

/**
 * 转义 HTML 特殊字符（防止 XSS）
 * @param {string} str - 需要转义的字符串
 * @returns {string} 转义后的字符串
 */
function escapeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 清理 HTML 内容（保留基本格式，移除危险标签）
 */
function sanitizeHtml(html) {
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


// ---- 正文图真实尺寸（CLS 修复）----
// 自家图片从 R2 读头部 64KB 解析 JPEG/PNG/WebP 宽高；失败回退默认比例，不阻塞页面
function ownImageKey(url) {
  var m = String(url || '').match(/^(?:https?:\/\/(?:assets\.|www\.|yl\.)?fuxicun\.top)?\/(?:cdn\/)?(images\/.+?\.(?:jpe?g|png|webp))(?:\?.*)?$/i);
  return m ? m[1] : null;
}
function parseImageSize(buf) {
  var b = new Uint8Array(buf);
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) { // PNG IHDR
    var dv = new DataView(buf);
    return { w: dv.getUint32(16), h: dv.getUint32(20) };
  }
  if (b.length > 30 && b[0] === 0x52 && b[8] === 0x57) { // WebP
    var kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (kind === 'VP8X') return { w: 1 + (b[24] | b[25] << 8 | b[26] << 16), h: 1 + (b[27] | b[28] << 8 | b[29] << 16) };
    if (kind === 'VP8L') return { w: 1 + ((b[21] | b[22] << 8) & 0x3fff), h: 1 + (((b[22] >> 6) | b[23] << 2 | b[24] << 10) & 0x3fff) };
    if (kind === 'VP8 ') return { w: (b[26] | b[27] << 8) & 0x3fff, h: (b[28] | b[29] << 8) & 0x3fff };
    return null;
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) { // JPEG 扫 SOF
    var i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      var marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
      }
      var len = (b[i + 2] << 8) | b[i + 3];
      if (len < 2) break;
      i += 2 + len;
    }
  }
  return null;
}
async function collectImageDims(env, article) {
  var dims = {};
  try {
    var urls = new Set();
    if (article.cover_image) urls.add(article.cover_image);
    var content = article.content || '';
    var re = /!\[[^\]]*\]\(([^)\s]+)\)/g, m;
    while ((m = re.exec(content)) && urls.size < 40) urls.add(m[1].replace(/&amp;/gi, '&'));
    // 旧 HTML 正文图同样收集（此前只收 Markdown 图，43 张 HTML 图无宽高）
    var htmlRe = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`>]+))/gi;
    while ((m = htmlRe.exec(content)) && urls.size < 40) {
      var src = (m[1] || m[2] || m[3] || '').replace(/&amp;/gi, '&');
      if (src) urls.add(src);
    }
    await Promise.all([...urls].map(async function (url) {
      var key = ownImageKey(url);
      if (!key || !env.FUXICUN_BUCKET) return;
      try {
        var obj = await env.FUXICUN_BUCKET.get(key, { range: { offset: 0, length: 65536 } });
        if (!obj) return;
        var dim = parseImageSize(await obj.arrayBuffer());
        if (dim && dim.w > 0 && dim.h > 0) dims[url] = dim;
      } catch (e) { /* 单图失败回退默认比例 */ }
    }));
  } catch (e) { /* 不阻塞页面 */ }
  return dims;
}
