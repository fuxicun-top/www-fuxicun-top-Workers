// ========================================
// 文件说明：导航管理页脚本
// 文件路径：js/admin/nav.js
// ========================================

(function() {
  'use strict';

  var currentNavItems = [];

  function init() {
    if (!Admin.init()) return;
    loadNav();
  }

  async function loadNav() {
    var tbody = document.getElementById('nav-tbody');
    if (tbody && !tbody.querySelector('tr[data-id]')) {
      tbody.innerHTML = Utils.skeletonRows(6, 5);
    }
    try {
      var result = await API.get('/admin/nav');
      if (result.success) {
        currentNavItems = result.data || [];
        renderNav(result.data);
      } else {
        throw new Error(result.message || '加载失败');
      }
    } catch (e) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:40px;color:var(--color-danger);">加载失败：' +
        Utils.escapeHtml(e.message || '') +
        ' <button class="btn btn-outline btn-sm" onclick="NavPage.reload()">重新加载</button></td></tr>';
    }
  }

  function renderNav(items) {
    var tbody = document.getElementById('nav-tbody');
    tbody.removeAttribute('aria-busy');
    if (!items || items.length === 0) {
      tbody.innerHTML = Utils.tableEmptyRow(6, '🧭', '暂无导航项', '点击右上角「添加导航」创建第一个导航项');
      return;
    }

    tbody.innerHTML = items.map(function(item, idx) {
      return '<tr data-id="' + item.id + '">' +
        '<td style="white-space:nowrap;">' + item.sort_order +
          ' <button type="button" class="btn btn-sm btn-outline" onclick="NavPage.moveNav(' + item.id + ',-1)" ' + (idx === 0 ? 'disabled' : '') + '>↑ 上移</button>' +
          ' <button type="button" class="btn btn-sm btn-outline" onclick="NavPage.moveNav(' + item.id + ',1)" ' + (idx === items.length - 1 ? 'disabled' : '') + '>↓ 下移</button></td>' +
        '<td><strong>' + Utils.escapeHtml(item.name) + '</strong></td>' +
        '<td><code>' + Utils.escapeHtml(item.url) + '</code></td>' +
        '<td>' + (item.is_external ? '外部链接' : '内部页面') + '</td>' +
        '<td>' + (item.status === 'active' ? '<span style="color:var(--color-success);">启用</span>' : '<span style="color:var(--color-text-secondary);">禁用</span>') + '</td>' +
        '<td>' +
          '<button class="btn btn-sm btn-outline" onclick="NavPage.editNav(' + item.id + ', this)">编辑</button> ' +
          '<button class="btn btn-sm btn-danger" data-name="' + Utils.escapeHtml(item.name) + '" onclick="NavPage.deleteNav(' + item.id + ', this.dataset.name)">删除</button>' +
        '</td>' +
      '</tr>';
    }).join('');
  }

  function showAddModal() {
    showNavModal(null);
  }

  var editingNavId = null;

  function editNav(id, btn) {
    if (editingNavId !== null) return;
    editingNavId = id;
    Utils.setBtnLoading(btn, true, '加载中…');
    var loadingModal = Modal.showLoading('编辑导航', '导航数据加载中…', 'nav-edit');
    function finish() {
      editingNavId = null;
      Utils.setBtnLoading(btn, false);
    }
    API.get('/admin/nav').then(function(result) {
      var cancelled = !document.body.contains(loadingModal);
      if (loadingModal._modalClose) loadingModal._modalClose();
      finish();
      if (cancelled) return;
      if (result.success) {
        var item = result.data.find(function(n) { return n.id === id; });
        if (item) showNavModal(item);
        else Toast.error('导航项不存在');
      } else {
        Toast.error(result.message || '加载失败');
      }
    }).catch(function(e) {
      if (loadingModal._modalClose) loadingModal._modalClose();
      finish();
      Toast.error('加载失败: ' + e.message);
    });
  }

  function showNavModal(item) {
    var isEdit = !!item;
    var html = '<div style="display:flex;flex-direction:column;gap:16px;">' +
      '<div class="form-group"><label class="form-label">导航名称 *</label><input type="text" class="form-input" id="nav-name" value="' + (item ? Utils.escapeHtml(item.name) : '') + '" placeholder="如：走进福溪"></div>' +
      '<div class="form-group"><label class="form-label">链接地址 *</label><input type="text" class="form-input" id="nav-url" value="' + (item ? Utils.escapeHtml(item.url) : '') + '" placeholder="如：/about.html 或 https://example.com"></div>' +
      '<div class="form-group"><label class="form-label">排序（数字越小越靠前，新建默认排最后）</label><input type="number" class="form-input" id="nav-sort" value="' +
        (item ? item.sort_order : (currentNavItems.length ? Math.max.apply(null, currentNavItems.map(function(x) { return x.sort_order || 0; })) + 1 : 0)) + '"></div>' +
      '<div class="form-group"><label class="form-label" style="display:flex;align-items:center;gap:8px;"><input type="checkbox" id="nav-external" ' + (item && item.is_external ? 'checked' : '') + ' style="width:auto;"> 外部链接（新窗口打开）</label></div>' +
      '<div class="form-group"><label class="form-label">状态</label><select class="form-input" id="nav-status"><option value="active" ' + (!item || item.status === 'active' ? 'selected' : '') + '>启用</option><option value="inactive" ' + (item && item.status === 'inactive' ? 'selected' : '') + '>禁用</option></select></div>' +
    '</div>';

    Modal.show({
      key: 'nav-edit-form',
      title: isEdit ? '编辑导航' : '添加导航',
      content: html,
      confirmText: isEdit ? '保存' : '添加',
      showCancel: true,
      onConfirm: function() {
        var name = document.getElementById('nav-name').value.trim();
        var url = document.getElementById('nav-url').value.trim();
        var sort_order = parseInt(document.getElementById('nav-sort').value) || 0;
        var is_external = document.getElementById('nav-external').checked ? 1 : 0;
        var status = document.getElementById('nav-status').value;

        if (!name || !url) {
          Toast.warning('请填写名称和链接，不能清空');
          return false;
        }
        if (!Utils.isValidLinkUrl(url)) {
          Toast.warning('链接不合法，请填站内路径（如 /about.html）或 http(s) 链接');
          return false;
        }

        var data = { name: name, url: url, sort_order: sort_order, is_external: is_external, status: status };

        var promise = isEdit
          ? API.put('/admin/nav/' + item.id, data)
          : API.post('/admin/nav', data);

        return promise.then(function(result) {
          if (result.success) {
            Toast.success(isEdit ? '更新成功' : '添加成功');
            loadNav();
          } else {
            Toast.error(result.message || '操作失败');
            return false;
          }
        }).catch(function(e) {
          Toast.error('操作失败: ' + e.message);
          return false;
        });
      }
    });
  }

  function deleteNav(id, name) {
    Utils.confirmDelete({
      key: 'nav-delete-' + id,
      title: '删除导航',
      message: '确定要删除导航「' + (name || id) + '」吗？',
      detail: '删除后前台导航将不再显示此项，此操作不可恢复。'
    }, async function() {
      try {
        var result = await API.delete('/admin/nav/' + id);
        if (!result.success) throw new Error(result.message || '删除失败');
      } catch (e) {
        Toast.error('删除失败，导航未删除：' + e.message);
        return false;
      }
      Toast.success('导航「' + (name || id) + '」已删除');
      var row = document.querySelector('#nav-tbody tr[data-id="' + id + '"]');
      currentNavItems = currentNavItems.filter(function(x) { return x.id !== id; });
      Utils.fadeRemove(row, function() { renderNav(currentNavItems); });
      return true;
    });
  }

  // 手机端上移/下移：整表排序接口，失败回滚
  async function moveNav(id, delta) {
    var idx = currentNavItems.findIndex(function(x) { return x.id === id; });
    var target = idx + delta;
    if (idx < 0 || target < 0 || target >= currentNavItems.length) return;
    var previous = currentNavItems.slice();
    var tmp = currentNavItems[idx];
    currentNavItems[idx] = currentNavItems[target];
    currentNavItems[target] = tmp;
    renderNav(currentNavItems);
    try {
      var result = await API.put('/admin/nav/sort', { ids: currentNavItems.map(function(x) { return x.id; }) });
      if (!result.success) throw new Error(result.message || '排序保存失败');
      currentNavItems.forEach(function(x, i) { x.sort_order = i; });
      renderNav(currentNavItems);
      Toast.success('导航排序已保存');
    } catch (e) {
      currentNavItems = previous;
      renderNav(currentNavItems);
      Toast.error('排序保存失败，已恢复原顺序：' + e.message);
    }
  }

  window.NavPage = {
    reload: loadNav,
    showAddModal: showAddModal,
    editNav: editNav,
    deleteNav: deleteNav,
    moveNav: moveNav
  };

  document.addEventListener('DOMContentLoaded', init);
})();
