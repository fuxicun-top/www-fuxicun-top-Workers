// ========================================
// 文件说明：操作日志页面脚本
// 文件路径：js/admin/logs.js
// 功能：查看系统操作日志、按操作类型筛选
// ========================================

(function() {
  'use strict';

  /** @type {number} 当前页码 */
  var currentPage = 1;
  var loadSeq = 0;

  /** @type {string} 当前操作类型筛选 */
  var currentAction = '';

  // 操作类型/目标类型中文映射与仪表盘共用 Utils 中的一份，避免两处不一致
  var ACTION_MAP = Utils.LOG_ACTION_MAP;
  var TARGET_MAP = Utils.LOG_TARGET_MAP;

  /**
   * 页面初始化入口
   */
  var currentPageSize = 20;
  var currentTotal = 0;

  function calcPageSize() {
    return (typeof Pagination !== 'undefined' && Pagination.adaptiveListSize) ? Pagination.adaptiveListSize([10, 15, 20], 5) : 20;
  }

  function init() {
    if (!Admin.init()) return;
    currentPageSize = calcPageSize();
    loadLogs();
    typeof Pagination !== 'undefined' && Pagination.onAdaptiveResize && Pagination.onAdaptiveResize(calcPageSize, function() { return { page: currentPage, size: currentPageSize, ready: currentTotal > 0 }; }, function(newPage, newSize) { currentPageSize = newSize; if (newPage !== null) { currentPage = newPage; loadLogs(); } });
    bindEvents();
    loadStats();
  }

  /**
   * 绑定筛选事件
   */
  function bindEvents() {
    var userInput = document.getElementById('filter-username');
    if (userInput) {
      userInput.addEventListener('input', Utils.debounce(function() {
        currentPage = 1;
        loadLogs();
      }, 300));
    }
    ['filter-date-from', 'filter-date-to'].forEach(function(id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('change', function() { currentPage = 1; loadLogs(); });
    });
    var clearBtn = document.getElementById('filter-clear');
    if (clearBtn) {
      clearBtn.onclick = function() {
        if (userInput) userInput.value = '';
        ['filter-date-from', 'filter-date-to'].forEach(function(id) {
          var el = document.getElementById(id);
          if (el) el.value = '';
        });
        currentAction = '';
        document.querySelectorAll('.log-chip').forEach(function(c) {
          c.classList.toggle('active', !c.dataset.action);
        });
        currentPage = 1;
        loadLogs();
      };
    }
    // 筛选标签点击
    document.getElementById('filter-chips').addEventListener('click', function(e) {
      var chip = e.target.closest('.log-chip');
      if (!chip) return;

      // 更新选中状态
      document.querySelectorAll('.log-chip').forEach(function(c) {
        c.classList.remove('active');
      });
      chip.classList.add('active');

      currentAction = chip.dataset.action || '';
      currentPage = 1;
      loadLogs();
    });
  }

  /**
   * 加载统计数据
   */
  function renderStats(stats) {
    if (!stats) return;
    document.getElementById('stat-total').textContent = stats.total || 0;
    document.getElementById('stat-today').textContent = stats.today || 0;
    document.getElementById('stat-users').textContent = stats.activeUsers || 0;
    document.getElementById('stat-system').textContent = stats.system || 0;
  }

  async function loadStats() {
    try {
      var result = await API.get('/admin/logs', { pageSize: 1 });
      if (result.success) renderStats(result.data.stats);
    } catch (e) {
      ['stat-total', 'stat-today', 'stat-users', 'stat-system'].forEach(function(id) {
        document.getElementById(id).textContent = '加载失败';
      });
    }
  }

  /**
   * 加载操作日志列表
   */
  async function loadLogs() {
    var seq = ++loadSeq;
    var list = document.getElementById('log-list');
    list.setAttribute('aria-busy', 'true');
    list.innerHTML = Utils.skeletonList(6);

    try {
      var params = { page: currentPage, pageSize: currentPageSize };
      if (currentAction) params.action = currentAction;
      var usernameEl = document.getElementById('filter-username');
      if (usernameEl && usernameEl.value.trim()) params.username = usernameEl.value.trim();
      var fromEl = document.getElementById('filter-date-from');
      if (fromEl && fromEl.value) params.date_from = fromEl.value;
      var toEl = document.getElementById('filter-date-to');
      if (toEl && toEl.value) params.date_to = toEl.value;

      var result = await API.get('/admin/logs', params);
      if (seq !== loadSeq) return;
      if (result.success) {
        if ((result.data.list || []).length === 0 && (result.data.total || 0) > 0 && currentPage > 1) {
                  currentPage = Math.max(1, Math.ceil(result.data.total / (result.data.pageSize || currentPageSize)));
                  loadLogs();
                  return;
                }
        renderStats(result.data.stats);
        renderLogs(result.data.list);
        currentTotal = result.data.total || 0;
        renderPagination(result.data.total, result.data.page, result.data.pageSize);
        document.getElementById('timeline-count').textContent = '共 ' + result.data.total + ' 条';
      } else {
        list.removeAttribute('aria-busy');
        list.innerHTML = Utils.emptyStateHtml('⚠️', '操作日志加载失败', result.message || '请稍后重试');
      }
    } catch (e) {
      list.removeAttribute('aria-busy');
      list.innerHTML = Utils.emptyStateHtml('⚠️', '操作日志加载失败', e.message || '请稍后重试');
    }
  }

  /**
   * 渲染日志时间线
   */
  function renderLogs(logs) {
    var list = document.getElementById('log-list');
    list.removeAttribute('aria-busy');

    if (!logs || logs.length === 0) {
      var hasFilter = !!currentAction ||
        (document.getElementById('filter-username') || {}).value ||
        (document.getElementById('filter-date-from') || {}).value ||
        (document.getElementById('filter-date-to') || {}).value;
      list.innerHTML = Utils.emptyStateHtml('📋',
        hasFilter ? '没有符合筛选条件的操作日志' : '暂无操作日志',
        hasFilter ? '请调整上方筛选条件后重试' : '后台操作记录会显示在这里');
      return;
    }

    list.innerHTML = logs.map(function(log, index) {
      var actionInfo = ACTION_MAP[log.action] || { text: log.action, class: 'status', icon: '📝' };
      var targetType = TARGET_MAP[log.target_type] || log.target_type || '';
      var isLast = index === logs.length - 1;

      // 格式化时间
      var time = Utils.formatDateTime(log.created_at);
      var timeAgo = Utils.timeAgo(log.created_at);

      return '<div class="log-item">' +
        '<div class="log-item__timeline">' +
          '<div class="log-item__dot log-item__dot--' + actionInfo.class + '"></div>' +
          (isLast ? '' : '<div class="log-item__line"></div>') +
        '</div>' +
        '<div class="log-item__content">' +
          '<div class="log-item__header">' +
            '<span class="log-item__action log-item__action--' + actionInfo.class + '">' +
              actionInfo.icon + ' ' + Utils.escapeHtml(actionInfo.text) +
            '</span>' +
            '<span class="log-item__user">' + Utils.escapeHtml(log.username || '系统') + '</span>' +
            (targetType ? '<span class="log-item__target">操作了' + Utils.escapeHtml(targetType) + '</span>' : '') +
          '</div>' +
          (log.detail ? '<div class="log-item__detail log-item__detail--' + actionInfo.class + '">' + Utils.escapeHtml(log.detail) + '</div>' : '') +
          '<div class="log-item__meta">' +
            '<span class="log-item__meta-item"><span class="log-item__id">#' + log.id + '</span></span>' +
            '<span class="log-item__meta-item">🕐 ' + time + '</span>' +
            '<span class="log-item__meta-item">' + timeAgo + '</span>' +
            (log.target_id ? '<span class="log-item__meta-item">ID: ' + log.target_id + '</span>' : '') +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  /**
   * 渲染分页
   */
  function renderPagination(total, page, pageSize) {
    var totalPages = Math.max(1, Math.ceil(total / pageSize));
    document.getElementById('pagination-info').textContent = '第 ' + page + ' / ' + totalPages + ' 页';
    Pagination.render('pagination', page, totalPages, 'LogsPage.goToPage', { total: total, pageSize: pageSize });
  }

  /**
   * 跳转到指定页
   */
  function goToPage(page) {
    currentPage = page;
    loadLogs();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // 暴露全局方法
  window.LogsPage = {
    goToPage: goToPage
  };

  document.addEventListener('DOMContentLoaded', init);
})();
