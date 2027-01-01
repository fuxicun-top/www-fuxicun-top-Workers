// ========================================
// 文件说明：用户管理脚本（含批量操作）
// 文件路径：js/admin/users.js
// 功能：用户列表、搜索、角色变更、启用/禁用、删除用户、批量操作
// ========================================

(function() {
  'use strict';

  /** @type {number} 当前页码 */
  var currentPage = 1;
  var loadSeq = 0;

  /** @type {Set} 已选中的用户 ID 集合 */
  var selectedIds = new Set();
  var currentUsers = [];
  var currentTotal = 0;
  var currentPageSize = 20;

  function calcPageSize() {
    return (typeof Pagination !== 'undefined' && Pagination.adaptiveListSize) ? Pagination.adaptiveListSize([10, 15, 20], 5) : 20;
  }
  var ROLE_LABEL = { user: '普通用户', editor: '编辑者', admin: '管理员' };
  function userLabel(id) {
    var u = currentUsers.find(function(x) { return x.id === id; });
    return u ? ('「' + u.username + '」') : ('用户 #' + id);
  }

  /**
   * 页面初始化入口
   */
  function init() {
    if (!Admin.init()) return;
    currentPageSize = calcPageSize();
    loadUsers();
    bindEvents();
    typeof Pagination !== 'undefined' && Pagination.onAdaptiveResize && Pagination.onAdaptiveResize(calcPageSize, function() { return { page: currentPage, size: currentPageSize, ready: currentTotal > 0 }; }, function(newPage, newSize) { currentPageSize = newSize; if (newPage !== null) { currentPage = newPage; loadUsers(); } });
  }

  /**
   * 绑定搜索、筛选和批量操作事件
   */
  function bindEvents() {
    // 搜索框防抖
    document.getElementById('search-keyword').oninput = Utils.debounce(function() {
      currentPage = 1;
      loadUsers();
    }, 300);

    // 角色筛选
    document.getElementById('filter-role').onchange = function() {
      currentPage = 1;
      loadUsers();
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

    // 编辑者：可查用户列表+为普通用户重置密码；批量启禁用/删除仅管理员，全部隐藏
    var user = Auth.getUser();
    var isAdmin = user && user.role === 'admin';
    if (!isAdmin) {
      ['batch-enable', 'batch-disable', 'batch-delete'].forEach(function(id) {
        var btn = document.getElementById(id);
        if (btn) btn.style.display = 'none';
      });
      var selectAll = document.getElementById('select-all');
      if (selectAll) selectAll.style.display = 'none';
    }

    // 批量操作按钮
    bindBatchActions();
  }

  /**
   * 绑定批量操作按钮事件
   */
  function bindBatchActions() {
    var batchEnable = document.getElementById('batch-enable');
    var batchDisable = document.getElementById('batch-disable');
    var batchDelete = document.getElementById('batch-delete');

    if (batchEnable) {
      batchEnable.onclick = function() { batchToggleStatus('active'); };
    }
    if (batchDisable) {
      batchDisable.onclick = function() { batchToggleStatus('disabled'); };
    }
    if (batchDelete) {
      batchDelete.onclick = function() { batchDeleteUsers(); };
    }
  }

  /**
   * 加载用户列表
   * 调用 GET /admin/users 接口
   */
  async function loadUsers(keepSelection) {
    var seq = ++loadSeq;
    var tbody = document.getElementById('users-tbody');
    if (tbody && !tbody.querySelector('tr[data-row-id]')) {
      tbody.innerHTML = Utils.skeletonRows(9, 6);
    }
    var keyword = document.getElementById('search-keyword').value;
    var role = document.getElementById('filter-role').value;

    try {
      var result = await API.get('/admin/users', {
        page: currentPage,
        pageSize: currentPageSize,
        keyword: keyword,
        role: role
      });

      if (seq !== loadSeq) return;
      if (result.success) {
        if (!keepSelection) selectedIds.clear();
        var selectAll = document.getElementById('select-all');
        if (selectAll) selectAll.checked = false;
        if ((result.data.list || []).length === 0 && (result.data.total || 0) > 0 && currentPage > 1) {
                  currentPage = Math.max(1, Math.ceil(result.data.total / (result.data.pageSize || currentPageSize)));
                  loadUsers();
                  return;
                }
        currentUsers = result.data.list || [];
        renderUsers(result.data.list);
        renderPagination(result.data.total, result.data.page, result.data.pageSize);
        updateBatchBar();
      }
    } catch (e) {
      Toast.error('加载用户失败');
    }
  }

  /**
   * 渲染用户表格（含复选框、角色切换、启禁用、删除按钮）
   * @param {Array} users - 用户数据数组
   */
  function renderUsers(users) {
    var tbody = document.getElementById('users-tbody');
    tbody.removeAttribute('aria-busy');

    if (!users || users.length === 0) {
      var hasFilter = !!(document.getElementById('search-keyword').value.trim() || document.getElementById('filter-role').value);
      tbody.innerHTML = Utils.tableEmptyRow(9, '👥',
        hasFilter ? '没有符合搜索/筛选条件的用户' : '暂无用户',
        hasFilter ? '请调整搜索关键词或角色筛选后重试' : '新用户注册后会显示在这里');
      return;
    }

    var statusMap = { active: '正常', disabled: '已禁用' };
    var user = Auth.getUser();
    var isAdmin = user && user.role === 'admin';

    var me = Auth.getUser();
    var activeAdmins = users.filter(function(x) { return x.role === 'admin' && x.status === 'active'; }).length;
    tbody.innerHTML = users.map(function(u) {
      var isSelf = me && u.id === me.id;
      var isLastAdmin = u.role === 'admin' && u.status === 'active' && activeAdmins <= 1;
      var disableBlocked = isSelf || isLastAdmin;
      var actionsHtml = (isAdmin
        ? '<button data-status="' + Utils.escapeHtml(u.status) + '" data-username="' + Utils.escapeHtml(u.username) + '"' +
          (u.status === 'active' && disableBlocked ? ' disabled title="' + (isSelf ? '不能禁用自己' : '不能禁用最后一个管理员') + '"' : '') +
          ' onclick="UsersPage.toggleStatus(' + u.id + ', this.dataset.status, this.dataset.username)">' + (u.status === 'active' ? '禁用' : '启用') + '</button>'
        : '') +
        '<button data-username="' + Utils.escapeHtml(u.username) + '" data-email="' + Utils.escapeHtml(u.email || '') + '" data-role="' + Utils.escapeHtml(u.role) + '" onclick="UsersPage.showResetPassword(' + u.id + ', this.dataset.username, this.dataset.email, this.dataset.role)">重置密码</button>';

      if (isAdmin && !isSelf && !isLastAdmin) {
        actionsHtml += '<button class="btn-danger-text" data-username="' + Utils.escapeHtml(u.username) + '" onclick="UsersPage.deleteUser(' + u.id + ', this.dataset.username)">删除</button>';
      }
      if (isSelf) actionsHtml += '<span style="font-size:12px;color:var(--color-text-secondary);">（我）</span>';

      return '<tr data-row-id="' + u.id + '">' +
        '<td>' + (isAdmin ? '<input type="checkbox" class="row-checkbox" data-id="' + u.id + '" ' + (selectedIds.has(u.id) ? 'checked' : '') + (isSelf ? ' disabled title="不能批量操作自己"' : '') + ' onchange="UsersPage.toggleSelect(' + u.id + ',this.checked)">' : '') + '</td>' +
        '<td>' + u.id + '</td>' +
        '<td>' + Utils.escapeHtml(u.username) + '</td>' +
        '<td>' + Utils.escapeHtml(u.display_name || u.username) + '</td>' +
        '<td>' + Utils.escapeHtml(u.phone || '-') + '</td>' +
        '<td>' + (isAdmin
          ? '<select class="filter-select" data-current="' + u.role + '" data-username="' + Utils.escapeHtml(u.username) + '" onchange="UsersPage.changeRole(' + u.id + ', this.value, this)" style="padding:4px 8px;font-size:12px;">' +
            '<option value="user"' + (u.role === 'user' ? ' selected' : '') + '>普通用户</option>' +
            '<option value="editor"' + (u.role === 'editor' ? ' selected' : '') + '>编辑者</option>' +
            '<option value="admin"' + (u.role === 'admin' ? ' selected' : '') + '>管理员</option>' +
            '</select>'
          : Utils.escapeHtml({ user: '普通用户', editor: '编辑者', admin: '管理员' }[u.role] || u.role)) + '</td>' +
        '<td><span class="status-badge status-badge--' + (u.status === 'active' ? 'published' : 'draft') + '">' + Utils.escapeHtml(statusMap[u.status] || u.status || '-') + '</span></td>' +
        '<td>' + Utils.formatDate(u.created_at) + '</td>' +
        '<td class="actions">' + actionsHtml + '</td>' +
      '</tr>';
    }).join('');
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
    Pagination.render('pagination', page, totalPages, 'UsersPage.goToPage', { total: total, pageSize: pageSize });
  }

  // 删除成功后只局部移除该行（淡出）并更新计数/分页，不整表刷新
  function removeUserRow(id) {
    var row = document.querySelector('#users-tbody tr[data-row-id="' + id + '"]');
    currentUsers = currentUsers.filter(function(u) { return u.id !== id; });
    selectedIds.delete(id);
    currentTotal = Math.max(0, currentTotal - 1);
    Utils.fadeRemove(row, function() {
      renderPagination(currentTotal, currentPage, currentPageSize);
      updateBatchBar();
      var remaining = document.querySelectorAll('#users-tbody tr[data-row-id]:not(.list-item-removing)').length;
      var nextPage = Utils.pageAfterLocalDelete(currentTotal, currentPage, currentPageSize, remaining);
      if (nextPage !== null) { currentPage = nextPage; loadUsers(); }
      else if (remaining === 0) renderUsers([]);
    });
  }

  /**
   * 跳转到指定页
   * @param {number} page - 页码
   */
  function goToPage(page) {
    currentPage = page;
    loadUsers();
  }

  /**
   * 切换单行复选框选中状态
   * @param {number} id - 用户 ID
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
   * 批量切换用户状态
   * @param {string} status - 目标状态（active 或 disabled）
   */
  function batchIdsExcludingSelf(actionLabel) {
    var me = Auth.getUser();
    var ids = Array.from(selectedIds);
    if (me && ids.indexOf(me.id) !== -1) {
      ids = ids.filter(function(id) { return id !== me.id; });
      Toast.warning('已自动排除你自己的账号，不会' + actionLabel + '自己');
    }
    return ids;
  }

  async function batchToggleStatus(status) {
    var action = status === 'active' ? '启用' : '禁用';
    var ids = batchIdsExcludingSelf(action);
    if (ids.length === 0) { Toast.warning('请先选择用户（自己不能被批量' + action + '）'); return; }
    await Utils.runBatch({
      ids: ids, actionLabel: action, unit: '个用户',
      confirmMessage: '确定要批量' + action + '选中的 ' + ids.length + ' 个用户吗？',
      labelOf: userLabel,
      run: function(id) { return API.put('/admin/users/' + id + '/status', { status: status }); },
      onDone: function(failedIds) {
        selectedIds = new Set(failedIds);
        loadUsers(failedIds.length > 0);
      }
    });
  }

  async function batchDeleteUsers() {
    var ids = batchIdsExcludingSelf('删除');
    if (ids.length === 0) { Toast.warning('请先选择用户（自己不能被批量删除）'); return; }
    await Utils.runBatch({
      ids: ids, actionLabel: '删除', unit: '个用户',
      confirmMessage: '确定要删除选中的 ' + ids.length + ' 个用户吗？\n\n用户的文章、评论和点赞也会被删除，此操作不可恢复。',
      labelOf: userLabel,
      run: function(id) { return API.delete('/admin/users/' + id); },
      onItemSuccess: function(id) { removeUserRow(id); },
      onDone: function(failedIds) {
        selectedIds = new Set(failedIds);
        updateBatchBar();
      }
    });
  }

  /**
   * 修改用户角色
   * @param {number} id - 用户 ID
   * @param {string} role - 目标角色
   */
  async function changeRole(id, role, selectEl) {
    var current = selectEl ? selectEl.dataset.current : '';
    var username = selectEl ? selectEl.dataset.username : userLabel(id);
    if (role === current) return;
    var me = Auth.getUser();
    if (me && id === me.id && ROLE_LABEL[role] && role !== 'admin') {
      Toast.error('不能降级自己的账号，如需变更请由另一位管理员操作');
      if (selectEl) selectEl.value = current;
      return;
    }
    Utils.confirmAction({
      key: 'user-role-' + id,
      title: '修改用户角色',
      message: '确定把用户「' + username + '」的角色由「' + (ROLE_LABEL[current] || current) + '」改为「' + ROLE_LABEL[role] + '」吗？',
      detail: '变更立即生效。',
      confirmText: '确认修改',
      onCancel: function() { if (selectEl) selectEl.value = current; }
    }, async function() {
      if (selectEl) selectEl.disabled = true;
      try {
        var result = await API.put('/admin/users/' + id + '/role', { role: role });
        Toast.success(result.message || ('已将「' + username + '」改为' + ROLE_LABEL[role]));
        loadUsers();
        return true;
      } catch (e) {
        Toast.error(e.message);
        if (selectEl) { selectEl.value = current; selectEl.disabled = false; }
        return false;
      }
    });
  }

  async function toggleStatus(id, currentStatus, username) {
    var newStatus = currentStatus === 'active' ? 'disabled' : 'active';
    var action = newStatus === 'disabled' ? '禁用' : '启用';
    var okToggle = await Utils.confirmActionPromise({
      title: action + '用户',
      message: '确定要' + action + '用户「' + (username || id) + '」吗？',
      detail: newStatus === 'disabled' ? '禁用后该用户将无法登录。' : '',
      confirmText: action,
      danger: newStatus === 'disabled',
      key: 'user-status-' + id
    });
    if (!okToggle) return;
    await Utils.inFlight('user-status-' + id, async function() {
      try {
        var result = await API.put('/admin/users/' + id + '/status', { status: newStatus });
        Toast.success(result.message || (action + '成功'));
        loadUsers();
      } catch (e) {
        Toast.error(e.message);
      }
    });
  }

  function deleteUser(id, username) {
    Utils.confirmDelete({
      key: 'user-delete-' + id,
      title: '删除用户',
      message: '确定要删除用户「' + (username || id) + '」吗？',
      detail: '该用户的文章、评论和点赞也会被删除，此操作不可恢复。'
    }, async function() {
      try {
        var result = await API.delete('/admin/users/' + id);
        if (result && result.success === false) throw new Error(result.message || '删除失败');
        Toast.success((result && result.message) || '用户已删除');
      } catch (e) {
        Toast.error('删除失败，用户未删除：' + e.message);
        return false;
      }
      removeUserRow(id);
      return true;
    });
  }

  // 暴露全局方法
  window.UsersPage = {
    goToPage: goToPage,
    toggleSelect: toggleSelect,
    changeRole: changeRole,
    toggleStatus: toggleStatus,
    deleteUser: deleteUser,
    showResetPassword: showResetPassword,
    doResetPassword: doResetPassword
  };

  /**
   * 显示重置密码弹窗
   * @param {number} userId - 用户 ID
   * @param {string} username - 用户名
   */
  function showResetPassword(userId, username, boundEmail, targetRole) {
    var me = Auth.getUser();
    var isAdmin = me && me.role === 'admin';
    if (!isAdmin && targetRole && targetRole !== 'user') {
      Toast.error('无权限：编辑者只能为普通用户重置密码，编辑者/管理员账号请由管理员处理');
      return;
    }
    var emailField = isAdmin
      ? '<div class="form-group">' +
          '<label class="form-label">接收重置链接的邮箱</label>' +
          '<input type="email" id="reset-email" class="form-input" placeholder="输入接收邮箱地址" value="' + Utils.escapeHtml(boundEmail || '') + '">' +
          '<p style="font-size:12px;color:var(--color-text-secondary);margin-top:4px;">管理员可指定邮箱；已预填该用户绑定邮箱（如有）。</p>' +
        '</div>'
      : '<p style="font-size:13px;color:var(--color-text-secondary);margin-bottom:12px;">' +
          (boundEmail
            ? '重置链接将发送到该用户绑定邮箱：<strong>' + Utils.escapeHtml(boundEmail.replace(/^(.).*(@.*)$/, '$1***$2')) + '</strong>（编辑者不能改发其他邮箱）'
            : '该普通用户未绑定邮箱，编辑者不能把重置链接发到手填邮箱，请联系管理员处理。') +
        '</p><input type="hidden" id="reset-email" value="">';
    Modal.show({
      key: 'reset-password-' + userId,
      title: '重置密码 - ' + username,
      content:
        '<p style="margin-bottom:16px;color:var(--color-text-secondary);font-size:14px;">' +
          '向指定邮箱发送密码重置链接，邮件中将包含修改手机号的指引。' +
        '</p>' + emailField +
        '<input type="hidden" id="reset-user-id" value="' + userId + '">' +
        '<input type="hidden" id="reset-username" value="' + Utils.escapeHtml(username) + '">',
      confirmText: '发送重置邮件',
      onConfirm: function() { return doResetPassword(); }
    });
  }

  async function doResetPassword() {
    var userId = document.getElementById('reset-user-id').value;
    var emailEl = document.getElementById('reset-email');
    var email = emailEl ? (emailEl.value || '').trim() : '';
    var me = Auth.getUser();
    var isAdmin = me && me.role === 'admin';
    if (isAdmin && email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      Toast.error('请输入有效的邮箱地址');
      return false;
    }
    try {
      var result = await API.post('/admin/reset-user-password', {
        user_id: parseInt(userId),
        email: isAdmin ? email : ''
      });
      Toast.success(result.message || '重置链接已发送');
    } catch (e) {
      Toast.error(e.message || '发送失败');
      return false;
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
