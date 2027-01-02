// ========================================
// 文件说明：新闻动态页脚本
// 文件路径：js/pages/news.js
// ========================================

(function() {
  'use strict';

  var currentPage = 1;
  var currentSort = 'latest';
  var pageSize = 12;
  var loadedOnce = false;

  function calcPageSize() {
    return (typeof Pagination !== 'undefined' && Pagination.adaptiveListSize) ? Pagination.adaptiveListSize([8, 10, 12], 2) : 12;
  }

  function init() {
    var params = new URLSearchParams(window.location.search);
    currentPage = parseInt(params.get('page')) || 1;
    currentSort = params.get('sort') || 'latest';

    // 高亮当前排序按钮
    document.querySelectorAll('.news-sort-btn').forEach(function(btn) {
      btn.classList.toggle('active', btn.dataset.sort === currentSort);
    });

    pageSize = calcPageSize();
    loadNews();
    typeof Pagination !== 'undefined' && Pagination.onAdaptiveResize && Pagination.onAdaptiveResize(calcPageSize, function() { return { page: currentPage, size: pageSize, ready: loadedOnce }; }, function(newPage, newSize) { pageSize = newSize; if (newPage !== null) { currentPage = newPage; loadNews(); } });
  }

  function changeSort(sort) {
    currentSort = sort;
    currentPage = 1;
    document.querySelectorAll('.news-sort-btn').forEach(function(btn) {
      btn.classList.toggle('active', btn.dataset.sort === sort);
    });
    loadNews();
  }

  async function loadNews() {
    var container = document.getElementById('news-list');
    if (container.dataset && container.dataset.ssr && currentPage === 1 && currentSort === 'latest') {
      delete container.dataset.ssr;
      loadedOnce = true;
      renderPagination(parseInt(container.dataset.total, 10) || 12, 1, 12);
      return;
    }
    container.innerHTML = '<div class="skeleton" style="height:170px;border-radius:var(--radius-lg);"></div>'.repeat(3);

    try {
      // 分别获取通知公告和村内新闻，合并后按时间排序
      var allArticles = [];
      var categories = ['announcements', 'village-news'];

      for (var i = 0; i < categories.length; i++) {
        var params = {
          page: 1,
          pageSize: 50,
          category: categories[i]
        };
        if (currentSort === 'views') params.order = 'views';

        var result = await API.get('/articles', params);
        if (result.success && result.data.list) {
          allArticles = allArticles.concat(result.data.list);
        }
      }

      // 按发布时间倒序排列
      allArticles.sort(function(a, b) {
        return new Date(b.published_at || b.created_at) - new Date(a.published_at || a.created_at);
      });

      // 分页处理
      var total = allArticles.length;
      var start = (currentPage - 1) * pageSize;
      var pageArticles = allArticles.slice(start, start + pageSize);

      if (pageArticles.length === 0 && total > 0 && currentPage > 1) {
        currentPage = Math.max(1, Math.ceil(total / pageSize));
        loadNews();
        return;
      }
      if (pageArticles.length > 0) {
        loadedOnce = true;
        renderNews(pageArticles);
        renderPagination(total, currentPage, pageSize);
      } else {
        renderNews([]);
        var pg = document.getElementById('pagination');
        if (pg) pg.innerHTML = '';
      }
    } catch (e) {
      container.innerHTML = '<div class="empty-state">加载失败，请稍后重试</div>';
      var pg2 = document.getElementById('pagination');
      if (pg2) pg2.innerHTML = '';
    }
  }

  function renderNews(articles) {
    var container = document.getElementById('news-list');
    if (!articles || articles.length === 0) {
      container.innerHTML = '<div class="empty-state">暂无新闻</div>';
      return;
    }

    var display = articles;

    container.innerHTML = display.map(function(article) {
      var date = Utils.formatDate(article.published_at || article.created_at);
      var cover = Utils.safeUrl(article.cover_image, '/images/default-cover.svg');
      var url = article.slug ? '/articles/' + encodeURIComponent(article.slug) : '/article-detail.html?id=' + encodeURIComponent(article.id);

      return '<a href="' + url + '" class="news-item">' +
        '<img src="' + Utils.escapeHtml(cover) + '"' + Utils.imgAttrs(cover, '(max-width:768px) 100vw, 400px') + ' alt="' + Utils.escapeHtml(article.title) + '" class="news-item__image" width="800" height="450">' +
        '<div class="news-item__content">' +
          (article.category_name ? '<span class="news-item__category">' + Utils.escapeHtml(article.category_name) + '</span>' : '') +
          '<h3 class="news-item__title">' + Utils.escapeHtml(article.title) + '</h3>' +
          '<p class="news-item__excerpt">' + Utils.escapeHtml(article.excerpt || '') + '</p>' +
          '<div class="news-item__meta">' +
            '<span>' + Utils.escapeHtml(article.author_name || '匿名') + '</span>' +
            '<span>' + date + '</span>' +
            '<span>' + Utils.escapeHtml(article.views || 0) + ' 浏览</span>' +
          '</div>' +
        '</div>' +
      '</a>';
    }).join('');

  }

  function renderPagination(total, page, pageSize) {
    var container = document.getElementById('pagination');
    if (typeof Pagination !== 'undefined') {
      Pagination.render(container, total, page, pageSize, function(newPage) {
        currentPage = newPage;
        loadNews();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
  }

  window.NewsPage = { changeSort: changeSort };
  document.addEventListener('DOMContentLoaded', init);
})();
