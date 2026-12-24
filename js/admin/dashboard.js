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
    loadRecentLogs();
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
    var box = document.getElementById('recent-articles');
    if (box) {
      box.setAttribute('aria-busy', 'true');
      box.innerHTML = Utils.skeletonList(3);
    }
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
        document.getElementById('recent-articles').innerHTML =
          Utils.emptyStateHtml('📝', '暂无文章', '发布第一篇文章后会显示在这里');
      } else {
        throw new Error(result.message || '加载失败');
      }
    } catch (e) {
      document.getElementById('recent-articles').innerHTML =
        Utils.emptyStateHtml('⚠️', '最新文章加载失败', e.message || '请稍后重试') +
        '<p style="text-align:center;margin-top:-24px;padding-bottom:28px;">' +
        '<button class="btn btn-outline btn-sm" onclick="DashboardPage.reloadRecent()">重新加载</button></p>';
    } finally {
      if (box) box.removeAttribute('aria-busy');
    }
  }

  // 最新操作日志：最近 8 条，复用现有 logs 接口与 Utils 动作中文名映射。
  // 无日志权限（如角色被收紧）时整板块隐藏，不报错、不弹 toast。
  async function loadRecentLogs() {
    var panel = document.getElementById('dashboard-logs-panel');
    var box = document.getElementById('recent-logs');
    if (!panel || !box) return;
    var user = (typeof Auth !== 'undefined' && Auth.getUser) ? Auth.getUser() : null;
    if (user && user.role !== 'admin' && user.role !== 'editor') {
      panel.style.display = 'none';
      return;
    }
    box.setAttribute('aria-busy', 'true');
    box.innerHTML = Utils.skeletonList(4);
    try {
      var result = await API.get('/admin/logs', { page: 1, pageSize: 8 });
      if (!result.success) throw new Error(result.message || '加载失败');
      var logs = (result.data && result.data.list) || [];
      if (logs.length === 0) {
        box.innerHTML = Utils.emptyStateHtml('📋', '暂无操作日志', '后台操作记录会显示在这里');
        return;
      }
      box.innerHTML = '<div class="dashboard-logs-list">' + logs.map(function(log) {
        var info = Utils.logActionInfo(log.action);
        var targetType = Utils.LOG_TARGET_MAP[log.target_type] || log.target_type || '';
        var detail = log.detail || (targetType
          ? ('操作了' + targetType + (log.target_id ? ' #' + log.target_id : ''))
          : '');
        return '<div class="dashboard-log-item">' +
          '<span class="dashboard-log-item__icon dashboard-log-item__icon--' + info.class +
            '" aria-hidden="true">' + info.icon + '</span>' +
          '<div class="dashboard-log-item__main">' +
            '<div class="dashboard-log-item__head">' +
              '<span class="dashboard-log-item__action">' + Utils.escapeHtml(info.text) + '</span>' +
              '<span class="dashboard-log-item__user">' + Utils.escapeHtml(log.username || '系统') + '</span>' +
              '<span class="dashboard-log-item__time" title="' + Utils.escapeHtml(Utils.formatDateTime(log.created_at)) + '">' +
                Utils.escapeHtml(Utils.timeAgo(log.created_at)) + '</span>' +
            '</div>' +
            (detail
              ? '<div class="dashboard-log-item__detail" title="' + Utils.escapeHtml(detail) + '">' +
                Utils.escapeHtml(Utils.truncate(detail, 60)) + '</div>'
              : '') +
          '</div></div>';
      }).join('') + '</div>';
    } catch (e) {
      var msg = (e && e.message) || '';
      if (/无权限|权限不足|403|forbidden/i.test(msg)) {
        panel.style.display = 'none'; // 无日志权限：隐藏板块，不报错
        return;
      }
      box.innerHTML = '<div class="dashboard-logs-state">' +
        Utils.emptyStateHtml('⚠️', '操作日志加载失败', msg || '请稍后重试') +
        '<p style="text-align:center;margin-top:-24px;">' +
        '<button type="button" class="btn btn-outline btn-sm" onclick="DashboardPage.reloadLogs()">重新加载</button></p></div>';
    } finally {
      box.removeAttribute('aria-busy');
    }
  }

  document.addEventListener('DOMContentLoaded', init);

  window.DashboardPage = {
    reloadRecent: loadRecentArticles,
    reloadStats: loadStats,
    reloadLogs: loadRecentLogs
  };
})();
