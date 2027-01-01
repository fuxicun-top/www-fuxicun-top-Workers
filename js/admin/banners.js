// ========================================
// 文件说明：轮播图管理脚本（含拖拽排序）
// 文件路径：js/admin/banners.js
// 功能：轮播图 CRUD + HTML5 Drag & Drop 排序
// ========================================

(function() {
  'use strict';

  /** 拖拽状态变量 */
  var dragSrcRow = null;
  var currentBanners = [];

  function init() {
    if (!Admin.init()) return;
    loadBanners();
  }

  // ==============================
  // 加载轮播图列表
  // ==============================
  async function loadBanners() {
    var tbody = document.getElementById('banners-tbody');
    if (!tbody.querySelector('tr[data-id]')) {
      tbody.innerHTML = Utils.skeletonRows(7, 4);
    }
    try {
      var result = await API.get('/admin/banners');
      if (result.success) {
        currentBanners = result.data || [];
        renderBanners(result.data);
      } else {
        showBannersError('轮播图数据加载失败，请重试。');
      }
    } catch (e) {
      showBannersError('轮播图数据加载失败：' + e.message + '，请重试。');
    }
  }

  function showBannersError(message) {
    var tbody = document.getElementById('banners-tbody');
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:40px;">' +
      '<p style="color:var(--color-danger);margin-bottom:14px;"></p>' +
      '<button type="button" class="btn btn-primary" id="banners-retry" style="min-height:44px;padding:10px 26px;">重新加载</button>' +
      '</td></tr>';
    tbody.querySelector('p').textContent = message;
    document.getElementById('banners-retry').onclick = loadBanners;
  }

  // ==============================
  // 渲染轮播图表格（含拖拽属性）
  // ==============================
  function renderBanners(banners) {
    var tbody = document.getElementById('banners-tbody');
    tbody.removeAttribute('aria-busy');

    if (!banners || banners.length === 0) {
      tbody.innerHTML = Utils.tableEmptyRow(7, '🎠', '暂无轮播图', '点击右上角「添加轮播图」创建第一张轮播图');
      return;
    }

    tbody.innerHTML = banners.map(function(b, index) {
      return '<tr draggable="true" data-id="' + b.id + '" data-sort="' + b.sort_order + '">' +
        '<td class="drag-handle" title="拖拽排序" style="cursor:grab;white-space:nowrap;">⠿ ' + b.sort_order +
          ' <button type="button" onclick="moveBanner(' + b.id + ',-1)" ' + (index === 0 ? 'disabled' : '') + ' title="上移">↑ 上移</button>' +
          ' <button type="button" onclick="moveBanner(' + b.id + ',1)" ' + (index === banners.length - 1 ? 'disabled' : '') + ' title="下移">↓ 下移</button></td>' +
        '<td><img src="' + Utils.escapeHtml(Utils.safeUrl(b.image_url, '/cdn/images/default/article.webp')) + '" style="width:120px;height:60px;object-fit:cover;border-radius:4px;" onerror="this.src=\'/cdn/images/default/article.webp\'"></td>' +
        '<td>' + Utils.escapeHtml(b.title) + '</td>' +
        '<td>' + Utils.escapeHtml(Utils.truncate(b.subtitle || '-', 20)) + '</td>' +
        '<td>' + (b.link_url && Utils.safeUrl(b.link_url) ? '<a href="' + Utils.escapeHtml(Utils.safeUrl(b.link_url)) + '" target="_blank" rel="noopener noreferrer" style="color:var(--color-primary);">查看</a>' : '-') + '</td>' +
        '<td><span class="status-badge status-badge--' + (b.status === 'active' ? 'published' : 'draft') + '">' + (b.status === 'active' ? '启用' : '禁用') + '</span></td>' +
        '<td class="actions">' +
          '<button onclick="showEditModal(' + JSON.stringify(b).replace(/"/g, '&quot;') + ')">编辑</button>' +
          '<button class="btn-danger-text" data-title="' + Utils.escapeHtml(b.title) + '" onclick="deleteBanner(' + b.id + ', this.dataset.title)">删除</button>' +
        '</td>' +
      '</tr>';
    }).join('');

    // 绑定拖拽事件
    bindDragEvents(tbody);
  }

  // ==============================
  // HTML5 拖拽排序逻辑
  // ==============================
  function bindDragEvents(tbody) {
    var rows = tbody.querySelectorAll('tr[draggable]');

    rows.forEach(function(row) {
      // 拖拽开始：记录源行
      row.addEventListener('dragstart', function(e) {
        dragSrcRow = row;
        row.style.opacity = '0.4';
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', row.getAttribute('data-id'));
      });

      // 拖拽结束：恢复透明度
      row.addEventListener('dragend', function() {
        row.style.opacity = '';
        // 移除所有拖拽指示样式
        tbody.querySelectorAll('tr').forEach(function(r) {
          r.style.borderTop = '';
        });
      });

      // 拖拽经过：添加视觉指示
      row.addEventListener('dragover', function(e) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        // 在目标行上方显示蓝色线条
        tbody.querySelectorAll('tr').forEach(function(r) {
          r.style.borderTop = '';
        });
        row.style.borderTop = '2px solid var(--color-primary)';
      });

      // 拖拽离开：移除视觉指示
      row.addEventListener('dragleave', function() {
        row.style.borderTop = '';
      });

      // 放下：执行排序
      row.addEventListener('drop', function(e) {
        e.preventDefault();
        row.style.borderTop = '';

        if (!dragSrcRow || dragSrcRow === row) return;

        // 在 DOM 中移动行
        tbody.insertBefore(dragSrcRow, row);

        // 收集新排序数据并提交
        saveSortOrder(tbody);
      });
    });
  }

  // ==============================
  // 保存排序到后端
  // ==============================
  async function saveSortOrder(tbody) {
    var rows = tbody.querySelectorAll('tr[data-id]');
    var items = [];

    rows.forEach(function(row, index) {
      items.push({
        id: parseInt(row.getAttribute('data-id')),
        sort_order: index
      });
      // 更新前端显示的排序号
      var handle = row.querySelector('.drag-handle');
      if (handle) handle.textContent = '⠿ ' + index;
      row.setAttribute('data-sort', index);
    });

    try {
      var result = await API.put('/admin/banners/sort', { items: items });
      if (result.success) {
        Toast.success('排序已保存');
        currentBanners = items.map(function(it) {
          var found = currentBanners.find(function(b) { return b.id === it.id; });
          if (found) found.sort_order = it.sort_order;
          return found;
        }).filter(Boolean);
      } else {
        Toast.error('排序保存失败，已恢复原顺序：' + (result.message || ''));
        loadBanners();
      }
    } catch (e) {
      Toast.error('排序保存失败，已恢复原顺序：' + e.message);
      loadBanners();
    }
  }

  window.moveBanner = function(id, delta) {
    var tbody = document.getElementById('banners-tbody');
    var row = tbody.querySelector('tr[data-id="' + id + '"]');
    if (!row) return;
    if (delta < 0 && row.previousElementSibling) tbody.insertBefore(row, row.previousElementSibling);
    else if (delta > 0 && row.nextElementSibling) tbody.insertBefore(row.nextElementSibling, row);
    else return;
    saveSortOrder(tbody).then(function() { renderBanners(currentBanners); });
  };

  // ==============================
  // 添加轮播图弹窗
  // ==============================
  function getFormHtml(banner) {
    var b = banner || {};
    return '<form id="banner-form">' +
      '<div class="form-group"><label class="form-label form-label--required">标题</label><input type="text" name="title" class="form-input" value="' + Utils.escapeHtml(b.title || '') + '"></div>' +
      '<div class="form-group"><label class="form-label">副标题</label><input type="text" name="subtitle" class="form-input" value="' + Utils.escapeHtml(b.subtitle || '') + '"></div>' +
      '<div class="form-group"><label class="form-label form-label--required">图片URL</label><input type="text" name="image_url" id="banner-image-url" class="form-input" value="' + Utils.escapeHtml(b.image_url || '') + '" placeholder="/images/banners/xxx.jpg 或 https://...">' +
      '<img id="banner-image-preview" alt="轮播图预览" style="display:none;max-width:320px;width:100%;height:120px;object-fit:cover;border-radius:6px;margin-top:8px;"></div>' +
      '<div class="form-group"><label class="form-label">跳转链接</label><input type="text" name="link_url" class="form-input" value="' + Utils.escapeHtml(b.link_url || '') + '" placeholder="可选"></div>' +
      '<div class="form-group"><label class="form-label">排序</label><input type="number" name="sort_order" class="form-input" value="' +
        (b.id ? (b.sort_order || 0) : (currentBanners.length ? Math.max.apply(null, currentBanners.map(function(x) { return x.sort_order || 0; })) + 1 : 0)) +
        '" placeholder="数字越小越靠前，新建默认排最后"></div>' +
      '<div class="form-group"><label class="form-label">状态</label><select name="status" class="form-input"><option value="active"' + (b.status !== 'inactive' ? ' selected' : '') + '>启用</option><option value="inactive"' + (b.status === 'inactive' ? ' selected' : '') + '>禁用</option></select></div>' +
    '</form>';
  }

  function validateBannerData(data) {
    data.title = (data.title || '').trim();
    data.image_url = (data.image_url || '').trim();
    data.link_url = (data.link_url || '').trim();
    if (!data.title || !data.image_url) { Toast.error('标题和图片为必填项，不能清空'); return false; }
    if (data.link_url && !Utils.isValidLinkUrl(data.link_url)) {
      Toast.error('跳转链接不合法，请填站内路径或 http(s) 链接');
      return false;
    }
    return true;
  }
  function bindBannerPreview() {
    Utils.bindImagePreview(document.getElementById('banner-image-url'), document.getElementById('banner-image-preview'));
  }

  window.showAddModal = function() {
    Modal.show({
      title: '添加轮播图',
      content: getFormHtml(),
      confirmText: '添加',
      onConfirm: async function() {
        var data = Form.getData(document.getElementById('banner-form'));
        if (!validateBannerData(data)) return false;
        try {
          var result = await API.post('/admin/banners', data);
          if (result.success) {
            Toast.success('轮播图添加成功');
            loadBanners();
          } else {
            Toast.error(result.message || '添加失败');
            return false;
          }
        } catch (e) {
          Toast.error(e.message);
          return false;
        }
      }
    });
    bindBannerPreview();
  };

  // ==============================
  // 编辑轮播图弹窗
  // ==============================
  window.showEditModal = function(banner) {
    Modal.show({
      title: '编辑轮播图',
      content: getFormHtml(banner),
      confirmText: '保存',
      onConfirm: async function() {
        var data = Form.getData(document.getElementById('banner-form'));
        if (!validateBannerData(data)) return false;
        try {
          var result = await API.put('/admin/banners/' + banner.id, data);
          if (result.success) {
            Toast.success('轮播图更新成功');
            loadBanners();
          } else {
            Toast.error(result.message || '更新失败');
            return false;
          }
        } catch (e) {
          Toast.error(e.message);
          return false;
        }
      }
    });
    bindBannerPreview();
  };

  // ==============================
  // 删除轮播图
  // ==============================
  window.deleteBanner = function(id, title) {
    var banner = currentBanners.find(function(b) { return b.id === id; }) || {};
    Utils.confirmDelete({
      key: 'banner-delete-' + id,
      title: '删除轮播图',
      message: '确定要删除轮播图「' + (title || id) + '」吗？',
      detail: '删除后首页将不再显示这张轮播图，此操作不可恢复。',
      thumbnailUrl: banner.image_url || '',
      thumbnailAlt: title || ''
    }, async function() {
      try {
        var result = await API.del('/admin/banners/' + id);
        if (!result.success) throw new Error(result.message || '删除失败');
      } catch (e) {
        Toast.error('删除失败，轮播图未删除：' + e.message);
        return false;
      }
      Toast.success('轮播图「' + (title || id) + '」已删除');
      var row = document.querySelector('#banners-tbody tr[data-id="' + id + '"]');
      currentBanners = currentBanners.filter(function(b) { return b.id !== id; });
      Utils.fadeRemove(row, function() { renderBanners(currentBanners); });
      return true;
    });
  };

  document.addEventListener('DOMContentLoaded', init);
})();
