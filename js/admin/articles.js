// ========================================
// 文件说明：文章管理脚本（完整版）
// 文件路径：js/admin/articles.js
// 功能：文章列表、搜索、筛选、状态变更、编辑、删除、批量操作
// ========================================

(function() {
  'use strict';

  /** @type {number} 当前页码 */
  var currentPage = 1;
  var loadSeq = 0;

  /** @type {Set} 已选中的文章 ID 集合 */
  var selectedIds = new Set();
  var currentArticles = [];
  var currentTotal = 0;
  var currentPageSize = 20;

  function calcPageSize() {
    return (typeof Pagination !== 'undefined' && Pagination.adaptiveListSize) ? Pagination.adaptiveListSize([10, 15, 20], 5) : 20;
  }
  function articleLabel(id) {
    var a = currentArticles.find(function(x) { return x.id === id; });
    return a ? ('「' + Utils.truncate(a.title, 20) + '」') : ('文章 #' + id);
  }

  /**
   * 页面初始化入口
   */
  function init() {
    if (!Admin.init()) return;
    var presetStatus = new URLSearchParams(window.location.search).get('status');
    if (presetStatus) {
      var sel = document.getElementById('filter-status');
      if (sel) sel.value = presetStatus;
    }
    currentPageSize = calcPageSize();
    loadArticles();
    bindEvents();
    typeof Pagination !== 'undefined' && Pagination.onAdaptiveResize && Pagination.onAdaptiveResize(calcPageSize, function() { return { page: currentPage, size: currentPageSize, ready: currentTotal > 0 }; }, function(newPage, newSize) { currentPageSize = newSize; if (newPage !== null) { currentPage = newPage; loadArticles(); } });
  }

  /**
   * 绑定搜索、筛选和批量操作事件
   */
  function bindEvents() {
    // 搜索框防抖
    document.getElementById('search-keyword').oninput = Utils.debounce(function() {
      currentPage = 1;
      loadArticles();
    }, 300);

    // 状态筛选
    document.getElementById('filter-status').onchange = function() {
      currentPage = 1;
      loadArticles();
    };

    // 全选/取消全选复选框
    var selectAll = document.getElementById('select-all');
    if (selectAll) {
      selectAll.onchange = function() {
        var checked = this.checked;
        document.querySelectorAll('.row-checkbox').forEach(function(cb) {
          cb.checked = checked;
          var id = parseInt(cb.dataset.id);
          if (checked) {
            selectedIds.add(id);
          } else {
            selectedIds.delete(id);
          }
        });
        updateBatchBar();
      };
    }

    // 批量操作按钮
    bindBatchActions();
  }

  /**
   * 绑定批量操作按钮事件
   */
  function bindBatchActions() {
    var batchPublish = document.getElementById('batch-publish');
    var batchDraft = document.getElementById('batch-draft');
    var batchDelete = document.getElementById('batch-delete');

    if (batchPublish) {
      batchPublish.onclick = function() { batchUpdateStatus('published'); };
    }
    if (batchDraft) {
      batchDraft.onclick = function() { batchUpdateStatus('draft'); };
    }
    if (batchDelete) {
      batchDelete.onclick = function() { batchDeleteArticles(); };
    }
  }

  /**
   * 加载文章列表
   * 调用 GET /admin/articles 接口
   */
  async function loadArticles(keepSelection) {
    var seq = ++loadSeq;
    var tbody = document.getElementById('articles-tbody');
    if (tbody && !tbody.querySelector('tr[data-row-id]')) {
      tbody.innerHTML = Utils.skeletonRows(10, 6);
    }
    var keyword = document.getElementById('search-keyword').value;
    var status = document.getElementById('filter-status').value;

    try {
      var result = await API.get('/admin/articles', {
        page: currentPage,
        pageSize: currentPageSize,
        keyword: keyword,
        status: status
      });

      if (seq !== loadSeq) return;
      if (result.success) {
        if (!keepSelection) selectedIds.clear();
        var selectAll = document.getElementById('select-all');
        if (selectAll) selectAll.checked = false;
        if ((result.data.list || []).length === 0 && (result.data.total || 0) > 0 && currentPage > 1) {
                  currentPage = Math.max(1, Math.ceil(result.data.total / (result.data.pageSize || currentPageSize)));
                  loadArticles();
                  return;
                }
        currentArticles = result.data.list || [];
        renderArticles(result.data.list);
        renderPagination(result.data.total, result.data.page, result.data.pageSize);
        updateBatchBar();
      }
    } catch (e) {
      Toast.error('加载文章失败');
    }
  }

  /**
   * 渲染文章表格（含复选框、状态按钮、编辑、删除）
   * @param {Array} articles - 文章数据数组
   */
  function renderArticles(articles) {
    var tbody = document.getElementById('articles-tbody');
    tbody.removeAttribute('aria-busy');

    if (!articles || articles.length === 0) {
      var hasFilter = !!(document.getElementById('search-keyword').value.trim() || document.getElementById('filter-status').value);
      tbody.innerHTML = Utils.tableEmptyRow(10, '📝',
        hasFilter ? '没有符合搜索/筛选条件的文章' : '暂无文章',
        hasFilter ? '请调整搜索关键词或状态筛选后重试' : '点击右上角「写文章」发布第一篇文章');
      return;
    }

    var statusMap = {
      published: { text: '已发布', class: 'status-badge--published' },
      pending: { text: '待审核', class: 'status-badge--pending' },
      draft: { text: '草稿', class: 'status-badge--draft' },
      rejected: { text: '已拒绝', class: 'status-badge--draft' }
    };

    tbody.innerHTML = articles.map(function(a) {
      var s = statusMap[a.status] || { text: a.status, class: '' };
      var topBadge = a.is_top ? '<span class="status-badge status-badge--published" style="cursor:pointer;" onclick="ArticlesPage.toggleTop(' + a.id + ',0)">精选</span>' : '<span class="status-badge status-badge--draft" style="cursor:pointer;opacity:0.6;" onclick="ArticlesPage.toggleTop(' + a.id + ',1)">-</span>';
      return '<tr data-row-id="' + a.id + '">' +
        '<td><input type="checkbox" class="row-checkbox" data-id="' + a.id + '" ' + (selectedIds.has(a.id) ? 'checked' : '') + ' onchange="ArticlesPage.toggleSelect(' + a.id + ',this.checked)"></td>' +
        '<td>' + a.id + '</td>' +
        '<td>' + Utils.escapeHtml(Utils.truncate(a.title, 40)) + '</td>' +
        '<td>' + Utils.escapeHtml(a.category_name || '-') + '</td>' +
        '<td>' + topBadge + '</td>' +
        '<td>' + Utils.escapeHtml(a.author_name || '-') + '</td>' +
        '<td><span class="status-badge ' + s.class + '">' + Utils.escapeHtml(s.text) + '</span></td>' +
        '<td>' + Utils.escapeHtml(a.views || 0) + '</td>' +
        '<td>' + Utils.formatDate(a.created_at) + '</td>' +
        '<td class="actions">' +
          renderStatusButtons(a) +
          '<button onclick="ArticlesPage.editArticle(' + a.id + ')">编辑</button>' +
          '<button class="btn-danger-text" data-title="' + Utils.escapeHtml(a.title) + '" onclick="ArticlesPage.deleteArticle(' + a.id + ', this.dataset.title)">删除</button>' +
        '</td>' +
      '</tr>';
    }).join('');
  }

  /**
   * 渲染状态操作按钮
   * 待审核: 通过 + 拒绝
   * 已发布: 下架
   * 草稿: 发布
   * 已拒绝: 通过
   * @param {Object} article - 文章对象
   * @returns {string} 按钮 HTML
   */
  function renderStatusButtons(article) {
    var buttons = '';
    switch (article.status) {
      case 'pending':
        buttons += '<button data-title="' + Utils.escapeHtml(article.title) + '" onclick="ArticlesPage.updateStatus(' + article.id + ',\'published\', this.dataset.title)">通过</button>';
        buttons += '<button class="btn-danger-text" data-title="' + Utils.escapeHtml(article.title) + '" onclick="ArticlesPage.updateStatus(' + article.id + ',\'rejected\', this.dataset.title)">拒绝</button>';
        break;
      case 'published':
        buttons += '<button data-title="' + Utils.escapeHtml(article.title) + '" onclick="ArticlesPage.updateStatus(' + article.id + ',\'draft\', this.dataset.title)">下架</button>';
        break;
      case 'draft':
        buttons += '<button data-title="' + Utils.escapeHtml(article.title) + '" onclick="ArticlesPage.updateStatus(' + article.id + ',\'published\', this.dataset.title)">发布</button>';
        break;
      case 'rejected':
        buttons += '<button data-title="' + Utils.escapeHtml(article.title) + '" onclick="ArticlesPage.updateStatus(' + article.id + ',\'published\', this.dataset.title)">通过</button>';
        break;
    }
    return buttons;
  }

  /**
   * 渲染分页
   * @param {number} total - 总记录数
   * @param {number} page - 当前页码
   * @param {number} pageSize - 每页数量
   */
  function renderPagination(total, page, pageSize) {
    currentTotal = total || 0;
    if (pageSize) currentPageSize = pageSize;
    var totalPages = Math.max(1, Math.ceil(total / pageSize));
    document.getElementById('pagination-info').textContent = '共 ' + total + ' 条记录';
    Pagination.render('pagination', page, totalPages, 'ArticlesPage.goToPage', { total: total, pageSize: pageSize });
  }

  // 删除成功后只局部移除该行（淡出）并更新计数/分页，不整表刷新；
  // 本页删空但仍有数据时才加载相邻页补齐。
  function removeArticleRow(id) {
    var row = document.querySelector('#articles-tbody tr[data-row-id="' + id + '"]');
    currentArticles = currentArticles.filter(function(a) { return a.id !== id; });
    selectedIds.delete(id);
    currentTotal = Math.max(0, currentTotal - 1);
    Utils.fadeRemove(row, function() {
      renderPagination(currentTotal, currentPage, currentPageSize);
      updateBatchBar();
      var remaining = document.querySelectorAll('#articles-tbody tr[data-row-id]:not(.list-item-removing)').length;
      var nextPage = Utils.pageAfterLocalDelete(currentTotal, currentPage, currentPageSize, remaining);
      if (nextPage !== null) { currentPage = nextPage; loadArticles(); }
      else if (remaining === 0) renderArticles([]);
    });
  }

  /**
   * 跳转到指定页
   * @param {number} page - 页码
   */
  function goToPage(page) {
    currentPage = page;
    loadArticles();
  }

  /**
   * 切换单行复选框选中状态
   * @param {number} id - 文章 ID
   * @param {boolean} checked - 是否选中
   */
  function toggleSelect(id, checked) {
    if (checked) {
      selectedIds.add(id);
    } else {
      selectedIds.delete(id);
    }
    updateBatchBar();
  }

  /**
   * 更新批量操作栏显示状态
   * 有选中项时显示批量操作按钮
   */
  function updateBatchBar() {
    var batchBar = document.getElementById('batch-bar');
    var batchCount = document.getElementById('batch-count');
    if (batchBar && batchCount) {
      batchCount.textContent = selectedIds.size;
      batchBar.style.display = selectedIds.size > 0 ? 'flex' : 'none';
    }
  }

  /**
   * 批量更新文章状态
   * @param {string} status - 目标状态
   */
  async function batchUpdateStatus(status) {
    var actionMap = { published: '发布', draft: '下架', rejected: '拒绝' };
    var action = actionMap[status] || status;
    await Utils.runBatch({
      ids: Array.from(selectedIds), actionLabel: action, unit: '篇文章',
      confirmMessage: '确定要批量' + action + '选中的 ' + selectedIds.size + ' 篇文章吗？',
      labelOf: articleLabel,
      run: function(id) { return API.put('/admin/articles/' + id + '/status', { status: status }); },
      onDone: function(failedIds) {
        selectedIds = new Set(failedIds);
        loadArticles(failedIds.length > 0);
      }
    });
  }

  async function batchDeleteArticles() {
    await Utils.runBatch({
      ids: Array.from(selectedIds), actionLabel: '删除', unit: '篇文章',
      confirmMessage: '确定要删除选中的 ' + selectedIds.size + ' 篇文章吗？\n\n文章的评论和点赞也会被删除，此操作不可恢复。',
      labelOf: articleLabel,
      run: function(id) { return API.delete('/admin/articles/' + id); },
      onItemSuccess: function(id) { removeArticleRow(id); },
      onDone: function(failedIds) {
        selectedIds = new Set(failedIds);
        updateBatchBar();
      }
    });
  }

  /**
   * 切换文章精选状态
   * @param {number} id - 文章 ID
   * @param {number} isTop - 1=设为精选，0=取消精选
   */
  async function toggleTop(id, isTop) {
    await Utils.inFlight('article-top-' + id, async function() {
      try {
        var result = await API.put('/admin/articles/' + id, { is_top: isTop });
        if (result.success) {
          Toast.success(isTop ? '已设为精选' : '已取消精选');
          loadArticles();
        } else {
          Toast.error(result.message || '操作失败');
        }
      } catch (e) {
        Toast.error(e.message);
      }
    });
  }

  async function updateStatus(id, status, title) {
    var actionMap = { published: '发布', draft: '下架', rejected: '拒绝' };
    var action = actionMap[status] || status;
    // 下架/拒绝先确认并写明文章名；发布/通过免确认提速
    if (status === 'draft' || status === 'rejected') {
      var okAction = await Utils.confirmActionPromise({
        title: action + '文章',
        message: '确定要' + action + '文章「' + (title || ('#' + id)) + '」吗？',
        detail: status === 'draft' ? '下架后前台将不再显示这篇文章。' : '',
        confirmText: action,
        danger: status === 'rejected',
        key: 'article-status-' + id
      });
      if (!okAction) return;
    }
    await Utils.inFlight('article-status-' + id, async function() {
      try {
        var result = await API.put('/admin/articles/' + id + '/status', { status: status });
        if (result.success) {
          Toast.success('文章「' + Utils.truncate(title || ('#' + id), 20) + '」已' + action);
          loadArticles();
        } else {
          Toast.error(result.message || '操作失败');
        }
      } catch (e) {
        Toast.error(e.message);
      }
    });
  }

  function editArticle(id) {
    window.location.href = '/admin/article-edit.html?id=' + id;
  }

  function deleteArticle(id, title) {
    Utils.confirmDelete({
      key: 'article-delete-' + id,
      title: '删除文章',
      message: '确定要删除文章「' + (title || ('#' + id)) + '」吗？',
      detail: '该文章的所有评论和点赞也会被删除，此操作不可恢复。'
    }, async function() {
      try {
        var result = await API.delete('/admin/articles/' + id);
        if (!result.success) throw new Error(result.message || '删除失败');
      } catch (e) {
        Toast.error('删除失败，文章未删除：' + e.message);
        return false;
      }
      Toast.success('文章「' + Utils.truncate(title || ('#' + id), 20) + '」已删除');
      removeArticleRow(id);
      return true;
    });
  }

  // 暴露全局方法
  window.ArticlesPage = {
    goToPage: goToPage,
    toggleSelect: toggleSelect,
    toggleTop: toggleTop,
    updateStatus: updateStatus,
    editArticle: editArticle,
    deleteArticle: deleteArticle
  };

  document.addEventListener('DOMContentLoaded', init);
})();
