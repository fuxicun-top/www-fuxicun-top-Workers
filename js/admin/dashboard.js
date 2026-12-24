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
      if (result.success) {
        var d = result.data;
        document.getElementById('stat-users').textContent = d.users || 0;
        document.getElementById('stat-articles').textContent = d.articles || 0;
        document.getElementById('stat-comments').textContent = d.comments || 0;
        document.getElementById('stat-views').textContent = d.totalViews || 0;
      }
    } catch (e) {
      ['stat-users', 'stat-articles', 'stat-comments', 'stat-views'].forEach(function(id) {
        document.getElementById(id).textContent = '加载失败';
      });
      Toast.error('统计数据加载失败，请刷新重试');
    }
  }

  async function loadRecentArticles() {
    try {
      var result = await API.get('/admin/recent-articles');
      if (result.success && result.data.length > 0) {
        var html = '<table class="simple-table"><thead><tr>' +
          '<th>标题</th><th>状态</th><th>发布时间</th></tr></thead><tbody>';

        result.data.forEach(function(article) {
          var statusClass = 'status-badge--' + String(article.status || '').replace(/[^a-z0-9_-]/gi, '');
          var statusText = { published: '已发布', pending: '待审核', draft: '草稿' }[article.status] || article.status;

          html += '<tr>' +
            '<td><a href="/article-detail.html?id=' + article.id + '" style="color:var(--color-text-primary);">' +
              Utils.escapeHtml(Utils.truncate(article.title, 30)) + '</a></td>' +
            '<td><span class="status-badge ' + statusClass + '">' + Utils.escapeHtml(statusText) + '</span></td>' +
            '<td>' + Utils.timeAgo(article.created_at) + '</td>' +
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

  // ==============================
  // 数据备份 - 导出为 JSON 文件下载
  // ==============================
  window.DashboardPage = {
    reloadRecent: loadRecentArticles,
    exportBackup: async function() {
      if (!confirm('确定要导出数据备份吗？文件将以 JSON 格式下载。')) return;

      try {
        Toast.info('正在生成备份文件...');
        var token = Auth.getToken();
        var response = await fetch(CONFIG.API_BASE + '/admin/database/export', {
          method: 'GET',
          headers: {
            'Authorization': 'Bearer ' + token
          }
        });

        if (!response.ok) {
          Toast.error('备份导出失败');
          return;
        }

        // 从响应头获取文件名
        var disposition = response.headers.get('Content-Disposition') || '';
        var filename = 'fuxicun-backup.json';
        var match = disposition.match(/filename="?([^"]+)"?/);
        if (match) filename = match[1];

        // 触发浏览器下载
        var blob = await response.blob();
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        Toast.success('备份文件已下载');
      } catch (e) {
        Toast.error('备份导出失败: ' + e.message);
      }
    }
  };
})();
