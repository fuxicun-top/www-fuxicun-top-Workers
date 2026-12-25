// ========================================
// 文件说明：我的评论页脚本
// 文件路径：js/pages/user-comments.js
// ========================================

(function() {
  'use strict';

  var currentPage = 1;
  var lastItemCount = 0;
  var currentTotal = 0;
  var currentPageSize = 10;
  var loadSeq = 0;

  function calcPageSize() {
    return (typeof Pagination !== 'undefined' && Pagination.adaptiveListSize) ? Pagination.adaptiveListSize([8, 10, 12], 2) : 10;
  }

  function init() {
    if (!UserPanel.init()) return;

    currentPageSize = calcPageSize();
    loadComments(1);
    typeof Pagination !== 'undefined' && Pagination.onAdaptiveResize && Pagination.onAdaptiveResize(calcPageSize, function() { return { page: currentPage, size: currentPageSize, ready: currentTotal > 0 }; }, function(newPage, newSize) { currentPageSize = newSize; if (newPage !== null) loadComments(newPage); });
  }

  async function loadComments(page) {
    currentPage = Math.max(1, page || 1);
    var seq = ++loadSeq;
    var container = document.getElementById('comments-list');
    if (!container.querySelector('.article-list-item')) {
      container.innerHTML = Utils.skeletonList(4);
    }

    try {
      var result = await API.get('/user/comments', { page: currentPage, pageSize: currentPageSize });
      if (seq !== loadSeq) return;
      if (result.success) {
        var list = result.data.list || [];
        if (list.length === 0 && (result.data.total || 0) > 0 && currentPage > 1) {
          loadComments(Math.max(1, Math.ceil(result.data.total / (result.data.pageSize || currentPageSize))));
          return;
        }
        lastItemCount = list.length;
        currentTotal = result.data.total || 0;
        currentPageSize = result.data.pageSize || currentPageSize;
        renderComments(list);
        if (typeof Pagination !== 'undefined') {
          Pagination.render(document.getElementById('comments-pagination'), result.data.total, result.data.page, result.data.pageSize, function(p) {
            loadComments(p);
          });
        }
      } else {
        container.innerHTML = '<div class="panel-empty"><div class="panel-empty__icon">⚠️</div><div class="panel-empty__title">加载失败</div><div class="panel-empty__action"><button type="button" class="btn btn-primary" onclick="reloadMyComments()">重新加载</button></div></div>';
      }
    } catch (e) {
      container.innerHTML = '<div class="panel-empty"><div class="panel-empty__icon">⚠️</div><div class="panel-empty__title">加载失败</div><div class="panel-empty__action"><button type="button" class="btn btn-primary" onclick="reloadMyComments()">重新加载</button></div></div>';
    }
  }

  function renderComments(list) {
    var container = document.getElementById('comments-list');

    if (!list || list.length === 0) {
      container.innerHTML = '<div class="panel-empty"><div class="panel-empty__icon">💬</div><div class="panel-empty__title">暂无评论</div><div>去文章下留下你的看法吧。</div></div>';
      return;
    }

    var statusMap = {
      pending: { text: '待审核', class: 'pending' },
      approved: { text: '已通过', class: 'published' },
      rejected: { text: '未通过', class: 'rejected' }
    };

    container.innerHTML = list.map(function(comment) {
      var status = statusMap[comment.status] || { text: comment.status, class: '' };
      var date = Utils.formatDate(comment.created_at);

      return '<div class="article-list-item" data-id="' + comment.id + '">' +
        '<div class="article-list-item__info">' +
          '<div class="article-list-item__title" style="font-size:14px;font-weight:400;">' +
            Utils.escapeHtml(comment.content) +
          '</div>' +
          '<div class="article-list-item__meta">' +
            '<span class="status-badge status-badge--' + status.class + '">' + Utils.escapeHtml(status.text) + '</span>' +
            (comment.article_title ? '<a href="/article-detail.html?id=' + comment.article_id + '" style="color:var(--color-primary);">' + Utils.escapeHtml(comment.article_title) + '</a>' : '') +
            '<span>' + date + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="article-list-item__actions">' +
          '<button class="btn btn-outline btn-sm btn-danger" onclick="deleteComment(' + comment.id + ', this)">删除</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  window.reloadMyComments = function() { loadComments(currentPage); };

  // 全局删除函数：确认弹窗 + 局部移除，不整页/整表刷新
  window.deleteComment = function(id, btn) {
    var item = document.querySelector('.article-list-item[data-id="' + id + '"]');
    var titleEl = item ? item.querySelector('.article-list-item__title') : null;
    var preview = titleEl ? Utils.truncate(titleEl.textContent.trim(), 30) : '';
    Utils.confirmDelete({
      key: 'my-comment-delete-' + id,
      title: '删除评论',
      message: '确定要删除这条评论' + (preview ? '「' + preview + '」' : '') + '吗？',
      detail: '删除后不可恢复。'
    }, async function() {
      if (btn) { btn.disabled = true; btn.textContent = '删除中…'; }
      try {
        var result = await API.del('/comments/' + id);
        if (!result.success) throw new Error(result.message || '删除失败');
      } catch (e) {
        Toast.error('删除失败，评论未删除：' + e.message);
        if (btn) { btn.disabled = false; btn.textContent = '删除'; }
        return false;
      }
      Toast.success('评论已删除');
      lastItemCount = Math.max(0, lastItemCount - 1);
      currentTotal = Math.max(0, currentTotal - 1);
      Utils.fadeRemove(item, function() {
        var remaining = document.querySelectorAll('.article-list-item[data-id]:not(.list-item-removing)').length;
        if (typeof Pagination !== 'undefined') {
          Pagination.render(document.getElementById('comments-pagination'), currentTotal, currentPage, currentPageSize, function(pg) {
            loadComments(pg);
          });
        }
        var nextPage = Utils.pageAfterLocalDelete(currentTotal, currentPage, currentPageSize, remaining);
        if (nextPage !== null) loadComments(nextPage);
        else if (remaining === 0) renderComments([]);
      });
      return true;
    });
  };

  document.addEventListener('DOMContentLoaded', init);
})();
