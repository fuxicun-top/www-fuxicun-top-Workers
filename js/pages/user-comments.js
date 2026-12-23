// ========================================
// 文件说明：我的评论页脚本
// 文件路径：js/pages/user-comments.js
// ========================================

(function() {
  'use strict';

  var currentPage = 1;
  var lastItemCount = 0;
  var loadSeq = 0;

  function init() {
    if (!UserPanel.init()) return;

    loadComments(1);
  }

  async function loadComments(page) {
    currentPage = Math.max(1, page || 1);
    var seq = ++loadSeq;
    var container = document.getElementById('comments-list');
    container.innerHTML = '<div class="panel-skeleton panel-skeleton-line"></div><div class="panel-skeleton panel-skeleton-line"></div><div class="panel-skeleton panel-skeleton-line"></div>';

    try {
      var result = await API.get('/user/comments', { page: currentPage, pageSize: 10 });
      if (seq !== loadSeq) return;
      if (result.success) {
        var list = result.data.list || [];
        if (list.length === 0 && (result.data.total || 0) > 0 && currentPage > 1) {
          loadComments(Math.max(1, Math.ceil(result.data.total / (result.data.pageSize || 10))));
          return;
        }
        lastItemCount = list.length;
        renderComments(list);
        if (typeof Pagination !== 'undefined') {
          Pagination.render(document.getElementById('comments-pagination'), result.data.total, result.data.page, result.data.pageSize, function(p) {
            loadComments(p);
          });
        }
      } else {
        container.innerHTML = '<div class="panel-empty"><div class="panel-empty__icon">⚠️</div><div class="panel-empty__title">加载失败</div><div class="panel-empty__action"><button type="button" class="btn btn-primary" onclick="location.reload()">重新加载</button></div></div>';
      }
    } catch (e) {
      container.innerHTML = '<div class="panel-empty"><div class="panel-empty__icon">⚠️</div><div class="panel-empty__title">加载失败</div><div class="panel-empty__action"><button type="button" class="btn btn-primary" onclick="location.reload()">重新加载</button></div></div>';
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

  // 全局删除函数
  window.deleteComment = async function(id, btn) {
    if (!confirm('确定要删除这条评论吗？')) return;
    if (btn) { btn.disabled = true; btn.textContent = '删除中…'; }

    try {
      var result = await API.del('/comments/' + id);
      if (result.success) {
        Toast.success('删除成功');
        // 删光本页回退一页
        loadComments(lastItemCount <= 1 && currentPage > 1 ? currentPage - 1 : currentPage);
      } else {
        Toast.error(result.message || '删除失败');
        if (btn) { btn.disabled = false; btn.textContent = '删除'; }
      }
    } catch (e) {
      Toast.error(e.message || '删除失败');
      if (btn) { btn.disabled = false; btn.textContent = '删除'; }
    }
  };

  document.addEventListener('DOMContentLoaded', init);
})();
