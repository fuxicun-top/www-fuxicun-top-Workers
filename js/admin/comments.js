// ========================================
// 文件说明：评论管理页面脚本（含批量操作）
// 文件路径：js/admin/comments.js
// 功能：评论列表查看、状态审核（通过/拒绝）、删除评论、批量操作
// ========================================

(function() {
  'use strict';

  /** @type {number} 当前页码 */
  var currentPage = 1;
  var loadSeq = 0;

  /** @type {string} 当前状态筛选 */
  var currentStatus = '';

  /** @type {string} 当前搜索关键词 */
  var currentKeyword = '';

  /** @type {number} 防抖定时器 */
  var searchTimer = null;

  /** @type {Set} 已选中的评论 ID 集合 */
  var selectedIds = new Set();
  var currentComments = [];
  var currentTotal = 0;
  var currentPageSize = 20;

  function calcPageSize() {
    return (typeof Pagination !== 'undefined' && Pagination.adaptiveListSize) ? Pagination.adaptiveListSize([10, 15, 20], 5) : 20;
  }
  function commentLabel(id) {
    var c = currentComments.find(function(x) { return x.id === id; });
    return c ? ('评论「' + Utils.truncate(c.content || '', 16) + '」') : ('评论 #' + id);
  }

  /**
   * 页面初始化入口
   */
  function init() {
    if (!Admin.init()) return;
    var presetStatus = new URLSearchParams(window.location.search).get('status');
    if (presetStatus) {
      currentStatus = presetStatus;
      var sel = document.getElementById('filter-status');
      if (sel) sel.value = presetStatus;
    }
    currentPageSize = calcPageSize();
    loadComments();
    bindEvents();
    typeof Pagination !== 'undefined' && Pagination.onAdaptiveResize && Pagination.onAdaptiveResize(calcPageSize, function() { return { page: currentPage, size: currentPageSize, ready: currentTotal > 0 }; }, function(newPage, newSize) { currentPageSize = newSize; if (newPage !== null) { currentPage = newPage; loadComments(); } });
  }

  /**
   * 绑定搜索、筛选和批量操作事件
   */
  function bindEvents() {
    // 搜索框输入防抖
    document.getElementById('search-keyword').addEventListener('input', function() {
      clearTimeout(searchTimer);
      var self = this;
      searchTimer = setTimeout(function() {
        currentKeyword = self.value.trim();
        currentPage = 1;
        loadComments();
      }, 300);
    });

    // 状态筛选
    document.getElementById('filter-status').addEventListener('change', function() {
      currentStatus = this.value;
      currentPage = 1;
      loadComments();
    });

    // 全选/取消全选
    var selectAll = document.getElementById('select-all');
    if (selectAll) {
      selectAll.onchange = function() {
        var checked = this.checked;
        document.querySelectorAll('.row-checkbox').forEach(function(cb) {
          cb.checked = checked;
          var id = parseInt(cb.dataset.id);
          if (checked) { selectedIds.add(id); } else { selectedIds.delete(id); }
        });
        updateBatchBar();
      };
    }

    // 批量操作按钮
    var batchApprove = document.getElementById('batch-approve');
    var batchReject = document.getElementById('batch-reject');
    var batchDelete = document.getElementById('batch-delete');

    if (batchApprove) batchApprove.onclick = function() { batchUpdateStatus('approved'); };
    if (batchReject) batchReject.onclick = function() { batchUpdateStatus('rejected'); };
    if (batchDelete) batchDelete.onclick = function() { batchDeleteComments(); };
  }

  /**
   * 加载评论列表
   */
  async function loadComments(keepSelection) {
    var seq = ++loadSeq;
    var tbody = document.getElementById('comments-tbody');
    if (!tbody.querySelector('tr[data-row-id]')) {
      tbody.innerHTML = Utils.skeletonRows(8, 6);
    }

    try {
      var params = { page: currentPage, pageSize: currentPageSize };
      if (currentStatus) params.status = currentStatus;
      if (currentKeyword) params.keyword = currentKeyword;

      var result = await API.get('/admin/comments', params);

      if (seq !== loadSeq) return;      if (result.success) {
        if (!keepSelection) selectedIds.clear();
        var selectAll = document.getElementById('select-all');
        if (selectAll) selectAll.checked = false;
        if ((result.data.list || []).length === 0 && (result.data.total || 0) > 0 && currentPage > 1) {
                  currentPage = Math.max(1, Math.ceil(result.data.total / (result.data.pageSize || currentPageSize)));
                  loadComments();
                  return;
                }
        currentComments = result.data.list || [];
        renderComments(result.data.list);
        renderPagination(result.data.total, result.data.page, result.data.pageSize);
        updateBatchBar();
      } else {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:40px;">加载失败</td></tr>';
      }
    } catch (e) {
      tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:40px;color:#c62828;">加载失败: ' + Utils.escapeHtml(e.message) + '</td></tr>';
    }
  }

  /**
   * 渲染评论表格（含复选框）
   */
  function renderComments(comments) {
    var tbody = document.getElementById('comments-tbody');
    tbody.removeAttribute('aria-busy');

    if (!comments || comments.length === 0) {
      tbody.innerHTML = Utils.tableEmptyRow(8, '💬',
        (currentStatus || currentKeyword) ? '没有符合搜索/筛选条件的评论' : '暂无评论',
        (currentStatus || currentKeyword) ? '请调整搜索关键词或状态筛选后重试' : '读者评论后会显示在这里');
      return;
    }

    tbody.innerHTML = comments.map(function(comment) {
      var statusClass = 'status-tag--' + String(comment.status || '').replace(/[^a-z0-9_-]/gi, '');
      var statusText = { approved: '已通过', pending: '待审核', rejected: '已拒绝' }[comment.status] || comment.status;

      var content = Utils.escapeHtml(comment.content || '');
      if (content.length > 60) content = content.substring(0, 60) + '...';

      return '<tr data-row-id="' + comment.id + '">' +
        '<td><input type="checkbox" class="row-checkbox" data-id="' + comment.id + '" ' + (selectedIds.has(comment.id) ? 'checked' : '') + ' onchange="CommentsPage.toggleSelect(' + comment.id + ',this.checked)"></td>' +
        '<td>' + comment.id + '</td>' +
        '<td class="comment-content-cell" title="' + Utils.escapeHtml(comment.content) + '">' + content + '</td>' +
        '<td>' + Utils.escapeHtml(comment.username || '匿名') + '</td>' +
        '<td><a href="/article-detail.html?id=' + comment.article_id + '" class="comment-article-link" target="_blank">' + Utils.escapeHtml(comment.article_title || '已删除') + '</a></td>' +
        '<td><span class="status-tag ' + statusClass + '">' + Utils.escapeHtml(statusText) + '</span></td>' +
        '<td>' + Utils.formatDate(comment.created_at) + '</td>' +
        '<td>' + renderActions(comment) + '</td>' +
      '</tr>';
    }).join('');
  }

  /**
   * 渲染操作按钮
   */
  function renderActions(comment) {
    var buttons = '';
    if (comment.status !== 'approved') {
      buttons += '<button class="btn btn-sm btn-success" onclick="CommentsPage.updateStatus(' + comment.id + ', \'approved\')">通过</button> ';
    }
    if (comment.status !== 'rejected') {
      buttons += '<button class="btn btn-sm btn-warning" onclick="CommentsPage.updateStatus(' + comment.id + ', \'rejected\')">拒绝</button> ';
    }
    buttons += '<button class="btn btn-sm btn-danger" data-content="' + Utils.escapeHtml(Utils.truncate(comment.content || '', 30)) + '" onclick="CommentsPage.deleteComment(' + comment.id + ', this.dataset.content)">删除</button>';
    return buttons;
  }

  /**
   * 切换单行复选框
   */
  function toggleSelect(id, checked) {
    if (checked) { selectedIds.add(id); } else { selectedIds.delete(id); }
    updateBatchBar();
  }

  /**
   * 更新批量操作栏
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
   * 批量更新评论状态
   */
  async function batchUpdateStatus(status) {
    var action = status === 'approved' ? '通过' : '拒绝';
    await Utils.runBatch({
      ids: Array.from(selectedIds), actionLabel: action, unit: '条评论',
      // 批量通过免确认提速；批量拒绝保留确认
      confirmMessage: status === 'approved' ? '' : '确定要批量拒绝选中的 ' + selectedIds.size + ' 条评论吗？',
      labelOf: commentLabel,
      run: function(id) { return API.put('/admin/comments/' + id + '/status', { status: status }); },
      onDone: function(failedIds) {
        selectedIds = new Set(failedIds);
        loadComments(failedIds.length > 0);
      }
    });
  }

  async function batchDeleteComments() {
    await Utils.runBatch({
      ids: Array.from(selectedIds), actionLabel: '删除', unit: '条评论',
      confirmMessage: '确定要删除选中的 ' + selectedIds.size + ' 条评论吗？子评论也会一并删除。',
      labelOf: commentLabel,
      run: function(id) { return API.delete('/admin/comments/' + id); },
      onItemSuccess: function(id) { removeCommentRow(id); },
      onDone: function(failedIds) {
        selectedIds = new Set(failedIds);
        updateBatchBar();
      }
    });
  }

  async function updateStatus(id, status) {
    var statusText = { approved: '通过', rejected: '拒绝' }[status];
    // 通过免确认提速；拒绝保留确认并写明评论内容
    if (status !== 'approved') {
      var okReject = await Utils.confirmActionPromise({
        title: '拒绝评论',
        message: '确定要拒绝' + commentLabel(id) + '吗？',
        confirmText: '拒绝',
        danger: true,
        key: 'comment-reject-' + id
      });
      if (!okReject) return;
    }
    await Utils.inFlight('comment-status-' + id, async function() {
      try {
        var result = await API.put('/admin/comments/' + id + '/status', { status: status });
        if (result.success) {
          Toast.success('评论已' + statusText);
          loadComments();
        } else {
          Toast.error(result.message || '操作失败');
        }
      } catch (e) {
        Toast.error('操作失败: ' + e.message);
      }
    });
  }

  function deleteComment(id, content) {
    Utils.confirmDelete({
      key: 'comment-delete-' + id,
      title: '删除评论',
      message: '确定要删除评论「' + (content || ('#' + id)) + '」吗？',
      detail: '子评论也会一并删除，此操作不可恢复。'
    }, async function() {
      try {
        var result = await API.delete('/admin/comments/' + id);
        if (!result.success) throw new Error(result.message || '删除失败');
      } catch (e) {
        Toast.error('删除失败，评论未删除：' + e.message);
        return false;
      }
      Toast.success('评论已删除');
      removeCommentRow(id);
      return true;
    });
  }

  // 删除成功后只局部移除该行（淡出）并更新计数/分页，不整表刷新
  function removeCommentRow(id) {
    var row = document.querySelector('#comments-tbody tr[data-row-id="' + id + '"]');
    currentComments = currentComments.filter(function(c) { return c.id !== id; });
    selectedIds.delete(id);
    currentTotal = Math.max(0, currentTotal - 1);
    Utils.fadeRemove(row, function() {
      renderPagination(currentTotal, currentPage, currentPageSize);
      updateBatchBar();
      var remaining = document.querySelectorAll('#comments-tbody tr[data-row-id]:not(.list-item-removing)').length;
      var nextPage = Utils.pageAfterLocalDelete(currentTotal, currentPage, currentPageSize, remaining);
      if (nextPage !== null) { currentPage = nextPage; loadComments(); }
      else if (remaining === 0) renderComments([]);
    });
  }

  /**
   * 渲染分页
   */
  function renderPagination(total, page, pageSize) {
    currentTotal = total || 0;
    if (pageSize) currentPageSize = pageSize;
    var totalPages = Math.max(1, Math.ceil(total / pageSize));
    document.getElementById('pagination-info').textContent = '共 ' + total + ' 条评论';
    Pagination.render('pagination', page, totalPages, 'CommentsPage.goToPage', { total: total, pageSize: pageSize });
  }

  function goToPage(page) {
    currentPage = page;
    loadComments();
  }

  // 暴露全局方法
  window.CommentsPage = {
    goToPage: goToPage,
    toggleSelect: toggleSelect,
    updateStatus: updateStatus,
    deleteComment: deleteComment
  };

  document.addEventListener('DOMContentLoaded', init);
})();
