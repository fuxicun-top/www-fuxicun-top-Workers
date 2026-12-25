// ========================================
// 文件说明：画廊设置页面脚本（固定图选图、排序、标题、保存）
// 文件路径：js/admin/gallery.js
// ========================================

(function() {
  'use strict';

  var pinned = [];   // [{id, title, url, original_name}] 顺序即画廊前排顺序
  var media = [];    // 可选图片（头像/logo 类已由接口排除）
  var saving = false;

  function init() {
    if (!Admin.init()) return;
    document.getElementById('btn-save').addEventListener('click', save);
    load();
  }

  async function load() {
    var pinnedEl = document.getElementById('pinned-list');
    var pickerEl = document.getElementById('picker-grid');
    pinnedEl.innerHTML = '<div class="gallery-admin__empty">加载中…</div>';
    pickerEl.innerHTML = '';
    try {
      var result = await API.get('/admin/gallery');
      if (!result.success) throw new Error(result.message || '加载失败');
      pinned = result.data.pinned || [];
      media = result.data.media || [];
      render();
    } catch (e) {
      pinnedEl.innerHTML = '<div class="gallery-admin__empty">加载失败：' +
        Utils.escapeHtml(e.message || '') + '，请刷新重试</div>';
    }
  }

  function pinnedIndex(id) {
    for (var i = 0; i < pinned.length; i++) if (pinned[i].id === id) return i;
    return -1;
  }

  function render() {
    renderPinned();
    renderPicker();
  }

  function renderPinned() {
    var el = document.getElementById('pinned-list');
    if (pinned.length === 0) {
      el.innerHTML = '<div class="gallery-admin__empty">尚未固定任何图片，画廊将按上传时间显示全部图片。从下方点击图片添加。</div>';
      return;
    }
    el.innerHTML = pinned.map(function(p, i) {
      return '<div class="pinned-item">' +
        '<span class="pinned-item__no">' + (i + 1) + '</span>' +
        '<img class="pinned-item__img" src="' + Utils.escapeHtml(Utils.safeUrl(p.url, '')) + '" alt="">' +
        '<input class="pinned-item__title" data-title-id="' + p.id + '" maxlength="60" ' +
          'placeholder="标题（可留空，不显示文件名）" value="' + Utils.escapeHtml(p.title || '') + '">' +
        '<span class="pinned-item__actions">' +
          '<button class="btn" data-move="-1" data-id="' + p.id + '"' + (i === 0 ? ' disabled' : '') + '>上移</button>' +
          '<button class="btn" data-move="1" data-id="' + p.id + '"' + (i === pinned.length - 1 ? ' disabled' : '') + '>下移</button>' +
          '<button class="btn" data-remove="' + p.id + '">移除</button>' +
        '</span></div>';
    }).join('');

    el.querySelectorAll('[data-title-id]').forEach(function(input) {
      input.addEventListener('input', function() {
        var idx = pinnedIndex(parseInt(input.getAttribute('data-title-id'), 10));
        if (idx >= 0) pinned[idx].title = input.value.trim();
      });
    });
    el.querySelectorAll('[data-move]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var idx = pinnedIndex(parseInt(btn.getAttribute('data-id'), 10));
        var target = idx + parseInt(btn.getAttribute('data-move'), 10);
        if (idx < 0 || target < 0 || target >= pinned.length) return;
        var tmp = pinned[idx]; pinned[idx] = pinned[target]; pinned[target] = tmp;
        render();
      });
    });
    el.querySelectorAll('[data-remove]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var idx = pinnedIndex(parseInt(btn.getAttribute('data-remove'), 10));
        if (idx >= 0) pinned.splice(idx, 1);
        render();
      });
    });
  }

  function renderPicker() {
    var el = document.getElementById('picker-grid');
    if (media.length === 0) {
      el.innerHTML = '<div class="gallery-admin__empty">媒体库暂无可选图片</div>';
      return;
    }
    el.innerHTML = media.map(function(m) {
      var idx = pinnedIndex(m.id);
      return '<div class="picker-item' + (idx >= 0 ? ' is-pinned' : '') + '" data-pick="' + m.id + '" ' +
        'title="' + Utils.escapeHtml(m.original_name || '') + '">' +
        '<img class="picker-item__img" src="' + Utils.escapeHtml(Utils.safeUrl(m.url, '')) + '" alt="" loading="lazy">' +
        (idx >= 0
          ? '<span class="picker-item__badge">固定第 ' + (idx + 1) + ' 张</span>'
          : '<span class="picker-item__add">点击固定</span>') +
      '</div>';
    }).join('');

    el.querySelectorAll('[data-pick]').forEach(function(item) {
      item.addEventListener('click', function() {
        var id = parseInt(item.getAttribute('data-pick'), 10);
        if (pinnedIndex(id) >= 0) return;
        var found = null;
        media.forEach(function(m) { if (m.id === id) found = m; });
        if (!found) return;
        pinned.push({ id: found.id, title: '', url: found.url, original_name: found.original_name });
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  }

  async function save() {
    if (saving) return;
    saving = true;
    var btn = document.getElementById('btn-save');
    btn.disabled = true;
    btn.textContent = '保存中…';
    try {
      var payload = pinned.map(function(p) { return { id: p.id, title: (p.title || '').trim() }; });
      var result = await API.put('/admin/gallery', { pinned: payload });
      if (!result.success) throw new Error(result.message || '保存失败');
      Toast.success('画廊设置已保存，前台画廊已按新顺序显示');
    } catch (e) {
      Toast.error(e.message || '保存失败，请重试');
    } finally {
      saving = false;
      btn.disabled = false;
      btn.textContent = '保存设置';
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
