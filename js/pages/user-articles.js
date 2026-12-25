// ========================================
// 文件说明：我的文章列表页脚本（卡片列表 + 状态筛选 + 标题搜索）
// 文件路径：js/pages/user-articles.js
// 接口：GET /api/user/articles?status=&keyword=&page=&pageSize=
//       DELETE /api/user/articles/:id
// 返回结构沿用现有列表接口：data.list / data.total / data.page / data.pageSize
// ========================================

(function() {
  'use strict';

  var PAGE_LIMIT = 12; // 自适应计算失败时的兜底

  function calcPageSize() {
    return (typeof Pagination !== 'undefined' && Pagination.adaptivePageSize) ? Pagination.adaptivePageSize('articles-list', { 1: 8, 2: 6, 3: 5, 4: 4 }) : PAGE_LIMIT;
  }
  var VALID_STATUS = ['', 'published', 'pending', 'draft', 'rejected'];

  var currentPage = 1;
  var currentStatus = '';
  var currentKeyword = '';
  var lastItemCount = 0;
  var currentTotal = 0;
  var currentPageSize = 12;
  var requestSeq = 0;
  var searchTimer = null;

  var STATUS_MAP = {
    draft: { text: '草稿', cls: 'draft' },
    pending: { text: '待审核', cls: 'pending' },
    published: { text: '已发布', cls: 'published' },
    rejected: { text: '未通过', cls: 'rejected' }
  };

  function init() {
    if (!UserPanel.init()) return;

    // 从 URL 恢复筛选状态（刷新/分享链接不丢）
    try {
      var params = new URLSearchParams(window.location.search);
      var status = params.get('status') || '';
      if (VALID_STATUS.indexOf(status) !== -1) currentStatus = status;
      currentKeyword = (params.get('keyword') || '').trim();
      var page = parseInt(params.get('page'), 10);
      if (page > 0) currentPage = page;
    } catch (e) { /* URLSearchParams 不可用时用默认值 */ }

    bindToolbar();
    syncToolbar();
    currentPageSize = calcPageSize();
    loadArticles();
    typeof Pagination !== 'undefined' && Pagination.onAdaptiveResize && Pagination.onAdaptiveResize(calcPageSize, function() { return { page: currentPage, size: currentPageSize, ready: currentTotal > 0 }; }, function(newPage, newSize) { currentPageSize = newSize; if (newPage !== null) { currentPage = newPage; loadArticles(); } });
  }

  function bindToolbar() {
    var tabs = document.getElementById('articles-tabs');
    if (tabs) {
      tabs.addEventListener('click', function(e) {
        var tab = e.target.closest ? e.target.closest('[data-status]') : null;
        if (!tab) return;
        var status = tab.getAttribute('data-status') || '';
        if (status === currentStatus) return;
        currentStatus = status;
        currentPage = 1;
        syncToolbar();
        loadArticles();
      });
    }

    var input = document.getElementById('articles-keyword');
    var searchBtn = document.getElementById('articles-search-btn');
    var clearBtn = document.getElementById('articles-clear-btn');

    function doSearch() {
      var keyword = input ? input.value.trim() : '';
      if (keyword === currentKeyword && currentPage === 1) return;
      currentKeyword = keyword;
      currentPage = 1;
      syncToolbar();
      loadArticles();
    }

    if (searchBtn) searchBtn.addEventListener('click', doSearch);
    if (clearBtn) {
      clearBtn.addEventListener('click', function() {
        if (input) input.value = '';
        currentKeyword = '';
        currentPage = 1;
        syncToolbar();
        loadArticles();
        if (input) input.focus();
      });
    }
    if (input) {
      input.addEventListener('keydown', function(e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (searchTimer) clearTimeout(searchTimer);
          doSearch();
        }
      });
      // 输入防抖自动搜索
      input.addEventListener('input', function() {
        if (clearBtn) clearBtn.hidden = !input.value;
        if (searchTimer) clearTimeout(searchTimer);
        searchTimer = setTimeout(doSearch, 400);
      });
    }

    // 列表内按钮（删除 / 重试 / 清除筛选）统一事件委托，避免内联 onclick
    var list = document.getElementById('articles-list');
    if (list) {
      list.addEventListener('click', function(e) {
        var target = e.target.closest ? e.target.closest('[data-action]') : null;
        if (!target) return;
        var action = target.getAttribute('data-action');
        if (action === 'delete') {
          deleteArticle(parseInt(target.getAttribute('data-id'), 10), target);
        } else if (action === 'retry') {
          loadArticles();
        } else if (action === 'clear-filter') {
          currentStatus = '';
          currentKeyword = '';
          currentPage = 1;
          if (input) input.value = '';
          syncToolbar();
          loadArticles();
        }
      });
    }
  }

  function syncToolbar() {
    var tabs = document.querySelectorAll('#articles-tabs .my-articles-tab');
    tabs.forEach(function(tab) {
      var active = (tab.getAttribute('data-status') || '') === currentStatus;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    var input = document.getElementById('articles-keyword');
    if (input && input.value.trim() !== currentKeyword) input.value = currentKeyword;
    var clearBtn = document.getElementById('articles-clear-btn');
    if (clearBtn) clearBtn.hidden = !currentKeyword;
    syncUrl();
  }

  function syncUrl() {
    if (!window.history || !window.history.replaceState) return;
    var params = new URLSearchParams();
    if (currentStatus) params.set('status', currentStatus);
    if (currentKeyword) params.set('keyword', currentKeyword);
    if (currentPage > 1) params.set('page', String(currentPage));
    var qs = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : ''));
  }

  function skeletonHtml() {
    var card = '<div class="my-article-card my-article-card--skeleton" aria-hidden="true">' +
      '<div class="my-article-card__cover panel-skeleton"></div>' +
      '<div class="panel-skeleton my-article-card__skeleton-line"></div>' +
      '<div class="panel-skeleton my-article-card__skeleton-line" style="width:60%;"></div>' +
    '</div>';
    return card + card + card;
  }

  async function loadArticles() {
    var container = document.getElementById('articles-list');
    if (!container) return;
    container.innerHTML = skeletonHtml();
    syncUrl();

    var seq = ++requestSeq;
    var params = { page: currentPage, pageSize: currentPageSize };
    if (currentStatus) params.status = currentStatus;
    if (currentKeyword) params.keyword = currentKeyword;

    try {
      var result = await API.get('/user/articles', params);
      if (seq !== requestSeq) return; // 已有更新的请求，丢弃旧结果
      if (!result || !result.success) {
        renderError((result && result.message) || '加载失败');
        return;
      }
      var data = result.data || {};
      var list = data.list || data.items || (Array.isArray(data) ? data : []);
      var total = typeof data.total === 'number' ? data.total : list.length;
      var page = data.page || currentPage;
      var pageSize = data.pageSize || currentPageSize;
      // 页码越界（?page=999 / 删光本页）自动回退到最后一页
      if (list.length === 0 && total > 0 && currentPage > 1) {
        currentPage = Math.max(1, Math.ceil(total / pageSize));
        loadArticles();
        return;
      }
      if (total === 0) currentPage = 1;
      else currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
      lastItemCount = list.length;
      currentTotal = total;
      currentPageSize = pageSize;
      renderArticles(list);
      if (typeof Pagination !== 'undefined') {
        Pagination.render(document.getElementById('pagination'), total, page, pageSize, function(p) {
          currentPage = p;
          loadArticles();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
      }
    } catch (e) {
      if (seq !== requestSeq) return;
      renderError(e.message || '加载失败');
    }
  }

  function renderError(message) {
    var container = document.getElementById('articles-list');
    lastItemCount = 0;
    container.innerHTML = '<div class="panel-empty my-articles-empty">' +
      '<div class="panel-empty__icon">⚠️</div>' +
      '<div class="panel-empty__title">加载失败</div>' +
      '<div>' + Utils.escapeHtml(message) + '</div>' +
      '<div class="panel-empty__action">' +
        '<button type="button" class="btn btn-primary" data-action="retry">重新加载</button>' +
      '</div>' +
    '</div>';
    var pagination = document.getElementById('pagination');
    if (pagination) pagination.innerHTML = '';
  }

  function escapeAttr(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderArticles(articles) {
    var container = document.getElementById('articles-list');

    if (!articles || articles.length === 0) {
      var filtering = !!(currentStatus || currentKeyword);
      container.innerHTML = '<div class="panel-empty my-articles-empty">' +
        '<div class="panel-empty__icon">📝</div>' +
        '<div class="panel-empty__title">' + (filtering ? '没有符合条件的文章' : '暂无文章') + '</div>' +
        '<div>' + (filtering ? '换个状态或关键词试试。' : '写下第一篇，分享福溪村的故事。') + '</div>' +
        '<div class="panel-empty__action">' +
          (filtering
            ? '<button type="button" class="btn btn-outline" data-action="clear-filter">清除筛选</button>'
            : '') +
          '<a href="/user/publish.html" class="btn btn-primary">发表文章</a>' +
        '</div>' +
      '</div>';
      return;
    }

    container.innerHTML = articles.map(function(article) {
      var id = parseInt(article.id, 10);
      var status = STATUS_MAP[article.status] || { text: article.status || '未知', cls: 'draft' };
      var title = article.title || '（无标题）';
      var excerpt = article.excerpt || article.summary || '';
      var category = article.category_name || article.category || '';
      var cover = Utils.safeUrl(article.cover_image || article.cover || '', '');
      var date = article.created_at ? Utils.formatDate(article.created_at) : '';
      var views = article.views || article.view_count || 0;

      var coverHtml = cover
        ? '<div class="my-article-card__cover"><img src="' + escapeAttr(cover) + '" alt="" loading="lazy" onerror="this.parentNode.classList.add(\'my-article-card__cover--empty\');this.parentNode.textContent=\'福溪村\';"></div>'
        : '<div class="my-article-card__cover my-article-card__cover--empty" aria-hidden="true">福溪村</div>';

      var viewHref = article.status === 'published'
        ? '/article-detail.html?id=' + id
        : '/user/edit-article.html?id=' + id; // 未发布文章前台不可见，查看=进编辑页预览
      var viewText = article.status === 'published' ? '查看' : '预览';
      return '<article class="my-article-card" data-id="' + id + '">' +
        coverHtml +
        '<div class="my-article-card__body">' +
          '<div class="my-article-card__head">' +
            '<h3 class="my-article-card__title"><a href="' + viewHref + '">' +
              Utils.escapeHtml(title) + '</a></h3>' +
            '<span class="status-badge status-badge--' + status.cls + '">' + Utils.escapeHtml(status.text) + '</span>' +
          '</div>' +
          (excerpt
            ? '<p class="my-article-card__excerpt" title="' + escapeAttr(excerpt) + '">' + Utils.escapeHtml(excerpt) + '</p>'
            : '') +
          '<div class="my-article-card__meta">' +
            (category ? '<span>📁 ' + Utils.escapeHtml(category) + '</span>' : '') +
            (date ? '<span>🗓 ' + Utils.escapeHtml(date) + '</span>' : '') +
            '<span>👁 ' + Utils.escapeHtml(views) + ' 浏览</span>' +
          '</div>' +
        '</div>' +
        '<div class="my-article-card__actions">' +
          '<a href="' + viewHref + '" class="btn btn-outline btn-sm">' + viewText + '</a>' +
          '<a href="/user/edit-article.html?id=' + id + '" class="btn btn-outline btn-sm">编辑</a>' +
          '<button type="button" class="btn btn-outline btn-sm btn-danger" data-action="delete" data-id="' + id + '" data-title="' + escapeAttr(title) + '">删除</button>' +
        '</div>' +
      '</article>';
    }).join('');
  }

  function deleteArticle(id, btn) {
    if (!id) return;
    var title = (btn && btn.dataset && btn.dataset.title) || '';
    Utils.confirmDelete({
      key: 'my-article-delete-' + id,
      title: '删除文章',
      message: '确定要删除文章' + (title ? '「' + title + '」' : '') + '吗？',
      detail: '删除后不可恢复。'
    }, async function() {
      if (btn) { btn.disabled = true; btn.textContent = '删除中…'; }
      try {
        var result = await API.del('/user/articles/' + id);
        if (!result || !result.success) throw new Error((result && result.message) || '删除失败');
      } catch (e) {
        Toast.error('删除失败，文章未删除：' + (e.message || '请稍后重试'));
        if (btn) { btn.disabled = false; btn.textContent = '删除'; }
        return false;
      }
      Toast.success('文章已删除');
      // 只局部移除该卡片（淡出）并更新分页计数，不整表刷新
      var card = document.querySelector('.my-article-card[data-id="' + id + '"]');
      lastItemCount = Math.max(0, lastItemCount - 1);
      currentTotal = Math.max(0, currentTotal - 1);
      Utils.fadeRemove(card, function() {
        var remaining = document.querySelectorAll('.my-article-card[data-id]:not(.list-item-removing)').length;
        if (typeof Pagination !== 'undefined') {
          Pagination.render(document.getElementById('pagination'), currentTotal, currentPage, currentPageSize, function(pg) {
            currentPage = pg;
            loadArticles();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          });
        }
        var nextPage = Utils.pageAfterLocalDelete(currentTotal, currentPage, currentPageSize, remaining);
        if (nextPage !== null) { currentPage = nextPage; loadArticles(); }
        else if (remaining === 0) renderArticles([]);
      });
      return true;
    });
  }

  // 兼容旧内联调用
  window.deleteArticle = function(id) { deleteArticle(parseInt(id, 10), null); };

  document.addEventListener('DOMContentLoaded', init);
})();
