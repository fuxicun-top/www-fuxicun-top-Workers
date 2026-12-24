// ========================================
// 文件说明：后台仪表盘脚本
// 文件路径：js/admin/dashboard.js
// ========================================

(function() {
  'use strict';

  function init() {
    if (!Admin.init()) return;
    loadStats();
    loadRecentArticles();
  }

  async function loadStats() {
    try {
      var result = await API.get('/admin/stats');
      if (!result.success) throw new Error(result.message || '加载失败');
      var d = result.data;
      document.getElementById('stat-users').textContent = d.users || 0;
      document.getElementById('stat-articles').textContent = d.articles || 0;
      document.getElementById('stat-comments').textContent = d.comments || 0;
      document.getElementById('stat-views').textContent = d.totalViews || 0;
      var pa = document.getElementById('stat-pending-articles');
      if (pa) pa.textContent = d.pendingArticles || 0;
      var pc = document.getElementById('stat-pending-comments');
      if (pc) pc.textContent = d.pendingComments || 0;
      var paCard = document.getElementById('card-pending-articles');
      if (paCard) paCard.classList.toggle('stat-card--alert', (d.pendingArticles || 0) > 0);
      var pcCard = document.getElementById('card-pending-comments');
      if (pcCard) pcCard.classList.toggle('stat-card--alert', (d.pendingComments || 0) > 0);
    } catch (e) {
      ['stat-users', 'stat-articles', 'stat-comments', 'stat-views',
       'stat-pending-articles', 'stat-pending-comments'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.textContent = '加载失败';
      });
      Toast.error('统计数据加载失败：' + e.message);
    }
  }

  async function loadRecentArticles() {
    try {
      var result = await API.get('/admin/recent-articles');
      if (result.success && result.data.length > 0) {
        var html = '<table class="simple-table"><thead><tr>' +
          '<th>标题</th><th>状态</th><th>发布时间</th><th>操作</th></tr></thead><tbody>';

        result.data.forEach(function(article) {
          var statusClass = 'status-badge--' + String(article.status || '').replace(/[^a-z0-9_-]/gi, '');
          var statusText = { published: '已发布', pending: '待审核', draft: '草稿', rejected: '已拒绝' }[article.status] || article.status;

          html += '<tr>' +
            '<td><a href="/article-detail.html?id=' + article.id + '" style="color:var(--color-text-primary);">' +
              Utils.escapeHtml(Utils.truncate(article.title, 30)) + '</a></td>' +
            '<td><span class="status-badge ' + statusClass + '">' + Utils.escapeHtml(statusText) + '</span></td>' +
            '<td>' + Utils.timeAgo(article.created_at) + '</td>' +
            '<td><a href="/admin/article-edit.html?id=' + article.id + '">编辑</a></td>' +
          '</tr>';
        });

        html += '</tbody></table>';
        document.getElementById('recent-articles').innerHTML = html;
      } else if (result.success) {
        document.getElementById('recent-articles').innerHTML = '<p style="text-align:center;padding:20px;color:var(--color-text-placeholder);">暂无文章</p>';
      } else {
        throw new Error(result.message || '加载失败');
      }
    } catch (e) {
      document.getElementById('recent-articles').innerHTML =
        '<p style="text-align:center;padding:20px;color:var(--color-danger);">最新文章加载失败：' +
        Utils.escapeHtml(e.message || '') +
        ' <button class="btn btn-outline btn-sm" onclick="DashboardPage.reloadRecent()">重新加载</button></p>';
    }
  }

  document.addEventListener('DOMContentLoaded', init);

  window.DashboardPage = {
    reloadRecent: loadRecentArticles,
    reloadStats: loadStats
  };
})();
