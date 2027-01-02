// ========================================
// 文件说明：村民故事页脚本
// 文件路径：js/pages/stories.js
// ========================================

(function() {
  'use strict';

  var currentPage = 1;
  var pageSize = 12;
  var loadedOnce = false;

  function calcPageSize() {
    return (typeof Pagination !== 'undefined' && Pagination.adaptivePageSize) ? Pagination.adaptivePageSize('stories-list', { 1: 8, 2: 6, 3: 5, 4: 4 }) : 12;
  }

  function init() {
    pageSize = calcPageSize();
    loadStories();
    typeof Pagination !== 'undefined' && Pagination.onAdaptiveResize && Pagination.onAdaptiveResize(calcPageSize, function() { return { page: currentPage, size: pageSize, ready: loadedOnce }; }, function(newPage, newSize) { pageSize = newSize; if (newPage !== null) { currentPage = newPage; loadStories(); } });
  }

  async function loadStories() {
    var container = document.getElementById('stories-list');

    try {
      var result = await API.get('/articles', {
        page: currentPage,
        pageSize: pageSize,
        category: 'villager-stories'
      });

      if (result.success) {
        if ((result.data.list || []).length === 0 && (result.data.total || 0) > 0 && currentPage > 1) {
          currentPage = Math.max(1, Math.ceil(result.data.total / (result.data.pageSize || pageSize)));
          loadStories();
          return;
        }
        if (result.data.list.length > 0) {
          loadedOnce = true;
          renderStories(result.data.list);
          if (typeof Pagination !== 'undefined') {
            Pagination.render(
              document.getElementById('pagination'),
              result.data.total,
              result.data.page,
              result.data.pageSize,
              function(page) {
                currentPage = page;
                loadStories();
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            );
          }
        } else {
          renderStories([]);
          var pg = document.getElementById('pagination');
          if (pg) pg.innerHTML = '';
        }
      } else {
        container.innerHTML = '<div class="empty-state">加载失败，请稍后重试</div>';
      }
    } catch (e) {
      container.innerHTML = '<div class="empty-state">加载失败，请稍后重试</div>';
    }
  }

  function renderStories(stories) {
    var container = document.getElementById('stories-list');

    if (!stories || stories.length === 0) {
      container.innerHTML = '<div class="empty-state">暂无村民故事</div>';
      return;
    }

    container.innerHTML = stories.map(function(story) {
      var date = Utils.formatDate(story.published_at || story.created_at);
      var cover = Utils.safeUrl(story.cover_image, '/cdn/images/default/article.webp');
      var url = story.slug ? '/articles/' + encodeURIComponent(story.slug) : '/article-detail.html?id=' + encodeURIComponent(story.id);

      return '<div class="card article-card">' +
        '<a href="' + url + '" class="card__image-link">' +
          '<img src="' + Utils.escapeHtml(cover) + '"' + Utils.imgAttrs(cover, '(max-width:768px) 100vw, 400px') + ' alt="' + Utils.escapeHtml(story.title) + '" class="card__image" width="800" height="450">' +
        '</a>' +
        '<div class="card__body">' +
          '<h3 class="card__title"><a href="' + url + '">' + Utils.escapeHtml(story.title) + '</a></h3>' +
          '<p class="card__summary">' + Utils.escapeHtml(story.excerpt || '') + '</p>' +
          '<div class="card__meta">' +
            '<span class="card__author">' + Utils.escapeHtml(story.author_name || '匿名') + '</span>' +
            '<span class="card__date">' + date + '</span>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  document.addEventListener('DOMContentLoaded', init);
})();
