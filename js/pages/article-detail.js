// ========================================
// 文件说明：文章详情页脚本（含 SEO 优化）
// 文件路径：js/pages/article-detail.js
// 功能：加载文章详情、点赞、评论
//       支持三种访问方式：
//       1. /articles/slug - 友好 URL（服务端已渲染内容和 meta 标签）
//       2. /article-detail.html?id=123 - 传统 URL（客户端渲染）
//       3. 服务端渲染页面通过 window.__ARTICLE_ID__ 传递文章 ID
// ========================================

(function() {
  'use strict';

  /** @type {number|null} 文章 ID */
  var articleId = null;

  /** @type {Object|null} 文章数据缓存 */
  var articleData = null;

  /**
   * 页面初始化入口
   * 判断文章加载方式并初始化各模块
   */
  function init() {
    // 优先使用服务端注入的文章 ID（友好 URL 服务端渲染模式）
    if (window.__ARTICLE_ID__) {
      articleId = window.__ARTICLE_ID__;
      // 服务端已渲染内容，只需加载评论和绑定事件
      loadComments();
      setupCommentForm();
      bindLikeButton();
      return;
    }

    // 检查 URL 路径是否为 /articles/slug 格式
    var pathMatch = window.location.pathname.match(/^\/articles\/(.+)$/);
    if (pathMatch) {
      var slug = pathMatch[1];
      // 如果是纯数字，视为 ID
      if (/^\d+$/.test(slug)) {
        articleId = parseInt(slug);
      } else {
        // 通过 slug 加载文章（客户端渲染模式）
        loadArticleBySlug(slug);
        return;
      }
    }

    // 传统 URL 模式：从查询参数获取文章 ID
    var params = new URLSearchParams(window.location.search);
    var rawId = params.get('id');

    if (!rawId || !/^\d+$/.test(rawId)) {
      showNotFound();
      return;
    }

    articleId = parseInt(rawId, 10);

    loadArticle();
    loadComments();
    setupCommentForm();
  }

  /**
   * 通过 slug 加载文章（客户端渲染模式）
   * 当用户直接访问 /articles/slug 但页面非服务端渲染时调用
   * @param {string} slug - 文章的 URL 友好标识
   */
  async function loadArticleBySlug(slug) {
    try {
      // slug 直查详情接口（后端按 slug 优先匹配），不 keyword 猜、不提取数字猜 id
      var result = await API.get('/articles/' + encodeURIComponent(slug));
      if (result.success && result.data) {
        articleId = result.data.id;
        articleData = result.data;
        renderArticle(result.data);
        setSEOTags(result.data);
        loadComments();
        setupCommentForm();
        return;
      }
    } catch (e) {
      // 落到不存在提示
    }
    showNotFound();
  }

  function showNotFound() {
    articleId = null;
    document.title = '文章不存在 - 福溪村';
    var bc = document.getElementById('breadcrumb-title');
    if (bc) bc.textContent = '文章不存在';
    var el = document.getElementById('article-detail');
    if (el) {
      el.innerHTML = '<div class="empty-state" style="padding:60px 20px;text-align:center;">' +
        '<h1 style="font-size:22px;margin-bottom:12px;">文章不存在或已下线</h1>' +
        '<p style="color:var(--color-text-secondary);margin-bottom:20px;">您访问的文章可能已被删除或链接有误。</p>' +
        '<a class="btn btn-primary" href="/articles.html">返回文章列表</a></div>';
    }
    var form = document.getElementById('comment-form');
    if (form) form.style.display = 'none';
    var comments = document.getElementById('comments-list');
    if (comments) comments.innerHTML = '';
  }

  /**
   * 通过 ID 加载文章详情（传统 URL 模式）
   * 同时设置 SEO meta 标签和 JSON-LD 结构化数据
   */
  async function loadArticle() {
    try {
      var result = await API.get('/articles/' + articleId);
      if (result.success && result.data) {
        articleData = result.data;
        renderArticle(result.data);
        setSEOTags(result.data);
        return;
      }
    } catch (e) {
      // 落到不存在提示
    }
    showNotFound();
  }

  /**
   * 动态设置 SEO meta 标签（客户端渲染模式）
   * 包含 Open Graph、Twitter Card、JSON-LD 结构化数据
   * @param {Object} article - 文章数据对象
   */
  function setSEOTags(article) {
    var baseUrl = window.location.origin;
    var articleUrl = article.slug
      ? baseUrl + '/articles/' + encodeURIComponent(article.slug)
      : baseUrl + '/article-detail.html?id=' + article.id;
    var safeCoverForSeo = Utils.safeUrl(article.cover_image, '');
    var coverImage = safeCoverForSeo
      ? (/^https?:\/\//i.test(safeCoverForSeo) ? safeCoverForSeo : baseUrl + (safeCoverForSeo.charAt(0) === '/' ? safeCoverForSeo : '/' + safeCoverForSeo))
      : baseUrl + '/images/logo/logo.svg';
    var description = article.excerpt || article.title;
    var plainContent = article.content ? article.content.replace(/<[^>]*>/g, '').substring(0, 200) : '';
    var desc = description || plainContent;

    // 设置页面标题
    document.title = article.title + ' - 福溪村';

    // 设置 Open Graph 标签
    setMetaTag('og:type', 'article', true);
    setMetaTag('og:title', article.title, true);
    setMetaTag('og:description', desc, true);
    setMetaTag('og:image', coverImage, true);
    setMetaTag('og:url', articleUrl, true);
    setMetaTag('og:site_name', '福溪村', true);
    setMetaTag('og:locale', 'zh_CN', true);

    // 设置 Twitter Card 标签
    setMetaTag('twitter:card', 'summary_large_image', false);
    setMetaTag('twitter:title', article.title, false);
    setMetaTag('twitter:description', desc, false);
    setMetaTag('twitter:image', coverImage, false);

    // 设置 canonical 链接
    var canonical = document.querySelector('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = articleUrl;

    // 设置 description meta
    var metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.content = desc;
    }

    // 设置 JSON-LD 结构化数据
    var jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      'headline': article.title,
      'description': desc,
      'image': coverImage,
      'datePublished': article.published_at || '',
      'dateModified': article.updated_at || article.published_at || '',
      'author': {
        '@type': 'Person',
        'name': article.author_name || '福溪村'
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
      'articleSection': article.category_name || '新闻动态',
      'inLanguage': 'zh-CN'
    };

    var script = document.querySelector('script[type="application/ld+json"]');
    if (!script) {
      script = document.createElement('script');
      script.type = 'application/ld+json';
      document.head.appendChild(script);
    }
    script.textContent = JSON.stringify(jsonLd, null, 2);
  }

  // 简易 Markdown 渲染器
  function renderMarkdown(md) {
    if (!md) return '';
    // 旧 HTML 内容（以标签开头）直接返回，入库时已 sanitize
    if (/^\s*</.test(md)) return md;
    var esc = function (s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
    var inline = function (s) {
      return esc(s)
        .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, url) {
          return /^(https?:\/\/|\/(?!\/))/.test(url) ? '<img src="' + url + '" alt="' + alt + '" loading="lazy">' : alt;
        })
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, text, url) {
          return /^(https?:\/\/|\/(?!\/)|#)/.test(url) ? '<a href="' + url + '" target="_blank" rel="noopener noreferrer" style="color:var(--color-primary);">' + text + '</a>' : text;
        })
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/~~(.+?)~~/g, '<del>$1</del>')
        .replace(/\*([^*\n]+?)\*/g, '<em>$1</em>')
        .replace(/`([^`]+)`/g, '<code>$1</code>');
    };
    var lines = String(md).replace(/\r\n/g, '\n').split('\n');
    var out = [], i = 0;
    var isTableSep = function (l) { return /^\s*\|?[\s:|-]+\|?\s*$/.test(l) && l.indexOf('-') > -1; };
    var cells = function (l) { return l.trim().replace(/^\||\|$/g, '').replace(/\\\|/g, '\u0001').split('|').map(function (c) { return c.trim().replace(/\u0001/g, '|'); }); };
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

  /**
   * 设置或更新 meta 标签
   * @param {string} property - 属性名（property 或 name）
   * @param {string} content - 属性值
   * @param {boolean} isProperty - 是否使用 property 属性（OG 标签用 property，Twitter 用 name）
   */
  function setMetaTag(property, content, isProperty) {
    var selector = isProperty
      ? 'meta[property="' + property + '"]'
      : 'meta[name="' + property + '"]';
    var meta = document.querySelector(selector);
    if (!meta) {
      meta = document.createElement('meta');
      if (isProperty) {
        meta.setAttribute('property', property);
      } else {
        meta.setAttribute('name', property);
      }
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', content);
  }


  // 图片排版口径：全部原比例居中，手机电脑一样。原宽不到文章内容宽50%才放大到80%，达到50%保持原样不放大；竖屏同理
  function layoutArticleImages(root) {
    var scope = root || document;
    var imgs = scope.querySelectorAll('.article-detail__content img, .article-detail__cover');
    imgs.forEach(function (img) {
      var apply = function () {
        var w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) return;
        var content = document.querySelector('.article-detail__content');
        var cw = content ? content.clientWidth : (img.parentElement ? img.parentElement.clientWidth : 0);
        img.classList.remove('img-landscape', 'img-portrait', 'img-small');
        img.style.setProperty('--img-natural-width', w + 'px');
        if (cw && w < cw * 0.5) { img.style.width = '80%'; img.classList.add('img-small'); }
        else { img.style.width = 'auto'; img.classList.add(h > w ? 'img-portrait' : 'img-landscape'); }
        var p = img.closest('p');
        var next = p ? p.nextElementSibling : img.nextElementSibling;
        if (next && next.tagName === 'P' && /图片版权|来源链接|图片说明|图注/.test(next.textContent)) {
          next.classList.add('img-caption');
        }
      };
      if (img.complete && img.naturalWidth) apply();
      else img.addEventListener('load', apply);
      img._layoutApply = apply;
    });
    if (!layoutArticleImages._resizeBound) { layoutArticleImages._resizeBound = true;
      var t; window.addEventListener('resize', function () { clearTimeout(t); t = setTimeout(function () {
        document.querySelectorAll('.article-detail__content img, .article-detail__cover').forEach(function (i) { if (i._layoutApply) i._layoutApply(); });
      }, 150); }); }
  }

  /**
   * 渲染文章内容到页面
   * @param {Object} article - 文章数据对象
   */
  function renderArticle(article) {
    document.title = article.title + ' - 福溪村';
    document.getElementById('breadcrumb-title').textContent = article.title;

    // 动态更新面包屑分类
    var breadcrumbCategory = document.querySelector('.breadcrumb__category');
    if (breadcrumbCategory && article.category_name) {
      breadcrumbCategory.textContent = article.category_name;
    }

    var date = Utils.formatDate(article.published_at || article.created_at);
    var safeCover = Utils.safeUrl(article.cover_image, '');
    var cover = safeCover && (!article.content || article.content.indexOf(article.cover_image) === -1)
      ? '<img src="' + Utils.escapeHtml(safeCover) + '" alt="' + Utils.escapeHtml(article.title) + '" class="article-detail__cover" loading="lazy">'
      : '';

    var html = '<div class="article-detail__header">' +
      '<h1 class="article-detail__title">' + Utils.escapeHtml(article.title) + '</h1>' +
      '<div class="article-detail__meta">' +
        '<span>作者：' + Utils.escapeHtml(article.author_name || '匿名') + '</span>' +
        (article.category_name ? '<span>分类：' + Utils.escapeHtml(article.category_name) + '</span>' : '') +
        '<span>发布时间：' + date + '</span>' +
        '<span>' + Utils.escapeHtml(article.views || 0) + ' 浏览</span>' +
      '</div>' +
    '</div>' +
    cover +
    '<div class="article-detail__content">' + renderMarkdown(article.content) + '</div>' +
    '<div class="article-detail__actions">' +
      '<button class="btn-like" id="btn-like">' +
        '<span>&#9829;</span> <span id="like-count">' + Utils.escapeHtml(article.likes || 0) + '</span>' +
      '</button>' +
    '</div>';

    document.getElementById('article-detail').innerHTML = html;
    layoutArticleImages(document.getElementById('article-detail'));

    // 绑定点赞按钮事件并检查点赞状态
    bindLikeButton();
  }

  /**
   * 从 localStorage 读取当前浏览器已点赞的文章 ID 列表
   * @returns {number[]}
   */
  function getLikedArticles() {
    try {
      return JSON.parse(localStorage.getItem('liked_articles') || '[]');
    } catch (e) {
      return [];
    }
  }

  /**
   * 保存点赞文章 ID 到 localStorage
   * @param {number} id
   */
  function addLikedArticle(id) {
    var list = getLikedArticles();
    if (list.indexOf(id) === -1) {
      list.push(id);
      localStorage.setItem('liked_articles', JSON.stringify(list));
    }
  }

  /**
   * 从 localStorage 移除点赞文章 ID
   * @param {number} id
   */
  function removeLikedArticle(id) {
    var list = getLikedArticles().filter(function(i) { return i !== id; });
    localStorage.setItem('liked_articles', JSON.stringify(list));
  }

  /**
   * 绑定点赞按钮事件
   * 查找页面上已渲染的点赞按钮并绑定点击事件，同时检查点赞状态
   * 游客：同时检查 localStorage（本地）和 API（后端），取"已赞"的那个
   *        localStorage 防止共享 IP 串台，API 防止清缓存丢状态
   * 登录用户：仅用 API（跨设备同步）
   */
  function bindLikeButton() {
    var btn = document.getElementById('btn-like');
    if (!btn || !articleId) return;

    btn.onclick = function() {
      likeArticle();
    };

    // 先用 localStorage 立即恢复状态（无需网络，无闪烁）
    var localLiked = getLikedArticles().indexOf(articleId) !== -1;
    if (localLiked) btn.classList.add('liked');

    // 再调 API 获取后端真实状态
    API.get('/articles/' + articleId + '/like-status').then(function(result) {
      if (!result.success) return;
      var apiLiked = result.data.liked;

      if (apiLiked && !localLiked) {
        // API 说已赞但本地没有 → 恢复（清缓存/换浏览器场景）
        btn.classList.add('liked');
        addLikedArticle(articleId);
      } else if (!apiLiked && localLiked) {
        // 本地说已赞但 API 没有 → 以 API 为准（数据库重置/IP 变化场景）
        btn.classList.remove('liked');
        removeLikedArticle(articleId);
      }
      // 两者一致则无需操作
    }).catch(function() {
      // API 失败，保留 localStorage 的状态（已有 localLiked 判断）
    });
  }

  /**
   * 点赞/取消点赞文章
   * 游客：只能点赞，取消需登录（保留点赞数据，引导注册）
   */
  var likeInFlight = false;
  async function likeArticle() {
    if (likeInFlight || !articleId) return;
    // 游客已赞 → 直接引导登录，不调 API
    if (!Auth.isLoggedIn() && getLikedArticles().indexOf(articleId) !== -1) {
      Toast.warning('请先登录后再取消点赞');
      setTimeout(function() {
        window.location.href = '/login.html?redirect=' + encodeURIComponent(window.location.href);
      }, 1000);
      return;
    }

    likeInFlight = true;
    var likeBtn = document.getElementById('btn-like');
    if (likeBtn) likeBtn.disabled = true;
    try {
      // 使用 fetch 直接调用，自定义处理 401（不走 API 客户端的自动跳转）
      var headers = { 'Content-Type': 'application/json' };
      var token = Storage.get('token');
      if (token) headers['Authorization'] = 'Bearer ' + token;

      var response = await fetch(CONFIG.API_BASE + '/articles/' + articleId + '/like', {
        method: 'POST',
        headers: headers
      });
      var result = await response.json();

      if (response.status === 401) {
        Toast.warning(result.message || '请先登录后再取消点赞');
        setTimeout(function() {
          window.location.href = '/login.html?redirect=' + encodeURIComponent(window.location.href);
        }, 1000);
        return;
      }

      if (result.success) {
        var btn = document.getElementById('btn-like');
        var count = document.getElementById('like-count');
        var currentCount = parseInt(count.textContent) || 0;
        // 计数以接口返回为准，接口未给计数时才本地 ±1
        var serverCount = result.data && (result.data.likes != null ? result.data.likes : result.data.like_count);

        if (result.data.liked) {
          btn.classList.add('liked');
          count.textContent = serverCount != null ? serverCount : currentCount + 1;
          addLikedArticle(articleId);
        } else {
          btn.classList.remove('liked');
          count.textContent = serverCount != null ? serverCount : Math.max(0, currentCount - 1);
          removeLikedArticle(articleId);
        }
      } else {
        Toast.error(result.message || '操作失败');
      }
    } catch (e) {
      Toast.error('操作失败');
    } finally {
      likeInFlight = false;
      var btn2 = document.getElementById('btn-like');
      if (btn2) btn2.disabled = false;
    }
  }

  /**
   * 初始化评论表单显示状态
   * 根据评论策略（open/login_required/closed）控制表单可见性
   * 已登录用户隐藏昵称输入框，未登录用户显示昵称输入框
   */
  async function setupCommentForm() {
    var form = document.getElementById('comment-form');
    var guestFields = document.getElementById('comment-guest-fields');
    var loginTip = document.getElementById('comment-login-tip');
    var isLoggedIn = Auth.isLoggedIn();

    // 根据登录状态设置游客昵称框
    if (guestFields) {
      guestFields.style.display = isLoggedIn ? 'none' : 'block';
    }

    if (!articleId) {
      if (form) form.style.display = 'none';
      return;
    }
    // 获取评论策略，决定是否显示表单
    try {
      var policyResult = await API.get('/articles/' + articleId + '/comment-policy');
      if (policyResult.success) {
        var policy = policyResult.data.policy;
        if (policy === 'closed') {
          // 关闭评论：隐藏整个表单
          if (form) form.style.display = 'none';
          return;
        }
        if (policy === 'login_required' && !isLoggedIn) {
          // 需要登录但未登录：隐藏表单，显示登录提示
          if (form) form.style.display = 'none';
          if (loginTip) loginTip.style.display = 'block';
          return;
        }
      }
    } catch (e) {
      // 策略获取失败，默认显示表单（后端会校验）
    }

    // open 策略或已登录用户：显示表单
    if (form) form.style.display = 'block';
    if (loginTip) loginTip.style.display = 'none';

    document.getElementById('btn-submit-comment').onclick = function() {
      submitComment();
    };
  }

  /**
   * 加载文章评论列表
   */
  async function loadComments() {
    if (!articleId) {
      renderComments([]);
      return;
    }
    try {
      var result = await API.get('/articles/' + articleId + '/comments');
      if (result.success) {
        renderComments(result.data);
      } else {
        renderComments([]);
      }
    } catch (e) {
      renderComments([]);
    }
  }

  /**
   * 渲染评论列表
   * @param {Array} comments - 评论数据数组
   */
  function renderComments(comments) {
    var container = document.getElementById('comments-list');

    if (!comments || comments.length === 0) {
      container.innerHTML = '<div class="empty-state">暂无评论，快来发表第一条评论吧</div>';
      return;
    }

    container.innerHTML = comments.map(function(comment) {
      return renderCommentItem(comment);
    }).join('');
  }

  /**
   * 渲染单条评论（支持嵌套回复）
   * @param {Object} comment - 评论对象
   * @returns {string} 评论 HTML 字符串
   */
  function renderCommentItem(comment) {
    var displayName = comment.username || comment.guest_name || '匿名';
    var time = Utils.formatDate(comment.created_at);

    var repliesHtml = '';
    if (comment.replies && comment.replies.length > 0) {
      repliesHtml = '<div class="comment-replies">' +
        comment.replies.map(function(reply) {
          return renderCommentItem(reply);
        }).join('') +
      '</div>';
    }

    var replyBtnText = Auth.isLoggedIn() ? '回复' : '登录后回复';

    return '<div class="comment-item">' +
      Utils.avatarHtml(comment.avatar, 'comment-avatar') +
      '<div class="comment-body">' +
        '<div class="comment-header">' +
          '<span class="comment-username">' + Utils.escapeHtml(displayName) + '</span>' +
          '<span class="comment-time">' + time + '</span>' +
        '</div>' +
        '<div class="comment-content">' + Utils.escapeHtml(comment.content) + '</div>' +
        '<div class="comment-actions">' +
          '<button class="comment-reply-btn" onclick="showReplyForm(' + comment.id + ')">' + replyBtnText + '</button>' +
        '</div>' +
      '</div>' +
    '</div>' + repliesHtml;
  }

  /**
   * 提交评论
   * @param {number} [parentId] - 父评论 ID（回复时使用）
   */
  var commentInFlight = false;
  async function submitComment(parentId) {
    if (commentInFlight || !articleId) return;
    var contentEl = document.getElementById('comment-content');
    var content = contentEl.value.trim();

    if (!content) {
      Toast.warning('请输入评论内容');
      return;
    }

    // 游客需要填写昵称
    var guestName = null;
    if (!Auth.isLoggedIn()) {
      var guestNameEl = document.getElementById('comment-guest-name');
      guestName = guestNameEl.value.trim();
      if (!guestName) {
        Toast.warning('请输入昵称');
        guestNameEl.focus();
        return;
      }
    }

    commentInFlight = true;
    var submitBtn = document.getElementById('btn-submit-comment');
    if (submitBtn) submitBtn.disabled = true;
    try {
      var data = { content: content };
      if (parentId) data.parent_id = parentId;
      if (guestName) data.guest_name = guestName;

      var result = await API.post('/articles/' + articleId + '/comments', data);
      if (result.success) {
        Toast.success('评论成功');
        contentEl.value = '';
        loadComments();
      } else {
        Toast.error(result.message || '评论失败');
      }
    } catch (e) {
      Toast.error(e.message);
    } finally {
      commentInFlight = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  /**
   * 全局回复表单显示函数
   * 游客点击回复时引导登录，已登录用户弹出回复输入框
   * @param {number} parentId - 父评论 ID
   */
  window.showReplyForm = function(parentId) {
    if (!Auth.isLoggedIn()) {
      Toast.warning('请先登录后再回复');
      setTimeout(function() {
        window.location.href = '/login.html?redirect=' + encodeURIComponent(window.location.href);
      }, 1000);
      return;
    }
    var content = prompt('请输入回复内容：');
    if (content && content.trim()) {
      submitCommentWithContent(parentId, content.trim(), null);
    }
  };

  /**
   * 带内容提交回复
   * @param {number} parentId - 父评论 ID
   * @param {string} content - 回复内容
   * @param {string} [guestName] - 游客昵称
   */
  async function submitCommentWithContent(parentId, content, guestName) {
    if (commentInFlight || !articleId) return;
    commentInFlight = true;
    try {
      var data = {
        content: content,
        parent_id: parentId
      };
      if (guestName) data.guest_name = guestName;
      var result = await API.post('/articles/' + articleId + '/comments', data);
      if (result.success) {
        Toast.success('回复成功');
        loadComments();
      } else {
        Toast.error(result.message || '回复失败');
      }
    } catch (e) {
      Toast.error(e.message);
    } finally {
      commentInFlight = false;
    }
  }

  // DOM 加载完成后初始化
  document.addEventListener('DOMContentLoaded', function () { layoutArticleImages(document); });
  document.addEventListener('DOMContentLoaded', init);
})();
