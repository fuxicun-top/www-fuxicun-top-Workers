// ========================================
// 文件说明：页面管理页脚本
// 文件路径：js/admin/pages.js
// ========================================

(function() {
  'use strict';

  var currentPages = [];

  function init() {
    if (!Admin.init()) return;
    loadPages();
  }

  async function loadPages() {
    var tbody = document.getElementById('pages-tbody');
    if (tbody && !tbody.querySelector('tr[data-row-id]')) {
      tbody.innerHTML = Utils.skeletonRows(7, 5);
    }
    try {
      var result = await API.get('/admin/pages');
      if (result.success) {
        currentPages = result.data || [];
        renderPages(result.data);
      } else {
        throw new Error(result.message || '加载失败');
      }
    } catch (e) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:40px;color:var(--color-danger);">加载失败：' +
        Utils.escapeHtml(e.message || '') +
        ' <button class="btn btn-outline btn-sm" onclick="PagesPage.reload()">重新加载</button></td></tr>';
    }
  }

  // 系统页面 slug 列表
  var SYSTEM_SLUGS = ['about', 'culture', 'scenery', 'ethnic', 'travel', 'news', 'articles'];

  function renderPages(pages) {
    var tbody = document.getElementById('pages-tbody');
    tbody.removeAttribute('aria-busy');
    if (!pages || pages.length === 0) {
      tbody.innerHTML = Utils.tableEmptyRow(7, '📄', '暂无页面', '点击右上角「添加页面」创建自定义页面');
      return;
    }

    tbody.innerHTML = pages.map(function(page) {
      var isSystem = SYSTEM_SLUGS.indexOf(page.slug) !== -1;
      var date = Utils.formatDate(page.updated_at);
      var pageUrl = isSystem ? '/' + encodeURIComponent(page.slug) + '.html' : '/p/' + encodeURIComponent(page.slug);
      var typeTag = isSystem
        ? '<span style="background:var(--color-primary-bg);color:var(--color-primary);padding:2px 8px;border-radius:4px;font-size:11px;">系统</span>'
        : '<span style="background:var(--color-bg-hover);color:var(--color-text-secondary);padding:2px 8px;border-radius:4px;font-size:11px;">自定义</span>';
      var actions = isSystem
        ? '<button class="btn btn-sm btn-outline" onclick="PagesPage.editPage(' + page.id + ', this)">编辑</button>'
        : '<button class="btn btn-sm btn-outline" onclick="PagesPage.editPage(' + page.id + ', this)">编辑</button> <button class="btn btn-sm btn-danger" data-title="' + Utils.escapeHtml(page.title) + '" onclick="PagesPage.deletePage(' + page.id + ', this.dataset.title)">删除</button>';

      return '<tr data-row-id="' + page.id + '">' +
        '<td>' + typeTag + '</td>' +
        '<td><strong>' + Utils.escapeHtml(page.title) + '</strong></td>' +
        '<td><code>' + Utils.escapeHtml(page.slug) + '</code></td>' +
        '<td>' + (page.status === 'published' ? '<span style="color:var(--color-success);">已发布</span>' : '<span style="color:var(--color-text-secondary);">草稿</span>') + '</td>' +
        '<td><a href="' + Utils.escapeHtml(pageUrl) + '" target="_blank" rel="noopener noreferrer" style="color:var(--color-primary);">' + Utils.escapeHtml(pageUrl) + '</a></td>' +
        '<td>' + date + '</td>' +
        '<td>' + actions + '</td>' +
      '</tr>';
    }).join('');
  }

  function showAddModal() {
    showPageModal(null);
  }

  var editingPageId = null;

  // 点击编辑立即反馈：按钮转圈禁用 + 加载弹窗，防重复点击叠出多个窗口
  function editPage(id, btn) {
    if (editingPageId !== null) return;
    editingPageId = id;
    Utils.setBtnLoading(btn, true, '加载中…');
    var loadingModal = Modal.showLoading('编辑页面', '页面数据加载中…', 'page-edit');
    function finish() {
      editingPageId = null;
      Utils.setBtnLoading(btn, false);
    }
    API.get('/admin/pages').then(function(result) {
      var cancelled = !document.body.contains(loadingModal);
      if (loadingModal._modalClose) loadingModal._modalClose();
      if (cancelled) { finish(); return; }
      if (result.success) {
        var page = result.data.find(function(p) { return p.id === id; });
        if (page) {
          if (SYSTEM_SLUGS.indexOf(page.slug) !== -1) {
            // 板块编辑器还要再请求一次，加载弹窗由它接管，按钮状态随之恢复
            finish();
            showSectionEditor(page);
          } else {
            finish();
            showPageModal(page);
          }
        } else {
          finish();
          Toast.error('页面不存在');
        }
      } else {
        finish();
        Toast.error(result.message || '加载失败');
      }
    }).catch(function(e) {
      if (loadingModal._modalClose) loadingModal._modalClose();
      finish();
      Toast.error('加载失败: ' + e.message);
    });
  }

  function showPageModal(page) {
    var isEdit = !!page;
    var html = '<div style="display:flex;flex-direction:column;gap:16px;">' +
      '<div class="form-group"><label class="form-label">页面标题 *</label><input type="text" class="form-input" id="page-title" value="' + (page ? Utils.escapeHtml(page.title) : '') + '" placeholder="如：村规民约"></div>' +
      '<div class="form-group"><label class="form-label">Slug（URL 标识）*</label><input type="text" class="form-input" id="page-slug" value="' + (page ? Utils.escapeHtml(page.slug) : '') + '" placeholder="如：village-rules（仅英文、数字、连字符）"' + (isEdit ? ' readonly' : '') + '></div>' +
      '<div class="form-group"><label class="form-label">页面内容（Markdown）</label><textarea class="form-input form-textarea" id="page-content" rows="10" placeholder="支持 Markdown 格式">' + (page ? Utils.escapeHtml(page.content || '') : '') + '</textarea></div>' +
      '<div class="form-group"><label class="form-label">封面图 URL</label><input type="text" class="form-input" id="page-cover" value="' + (page ? Utils.escapeHtml(page.cover_image || '') : '') + '">' +
      '<img id="page-cover-preview" alt="封面预览" style="display:none;max-width:320px;width:100%;height:140px;object-fit:cover;border-radius:6px;margin-top:8px;"></div>' +
      '<div class="form-group"><label class="form-label">状态</label><select class="form-input" id="page-status"><option value="published" ' + (!page || page.status === 'published' ? 'selected' : '') + '>已发布</option><option value="draft" ' + (page && page.status === 'draft' ? 'selected' : '') + '>草稿</option></select></div>' +
    '</div>';

    Modal.show({
      key: 'page-edit-form',
      title: isEdit ? '编辑页面' : '新建页面',
      content: html,
      confirmText: isEdit ? '保存' : '创建',
      showCancel: true,
      contentWidth: '600px',
      onConfirm: function() {
        var title = document.getElementById('page-title').value.trim();
        var slug = document.getElementById('page-slug').value.trim();
        var content = document.getElementById('page-content').value;
        var cover_image = document.getElementById('page-cover').value.trim();
        var status = document.getElementById('page-status').value;

        if (!title || !slug) {
          Toast.warning('请填写标题和 slug');
          return false;
        }

        if (!/^[a-z0-9\-]+$/.test(slug)) {
          Toast.warning('slug 只能包含小写字母、数字和连字符');
          return false;
        }

        var data = { title: title, slug: slug, content: content, cover_image: cover_image, status: status };

        var promise = isEdit
          ? API.put('/admin/pages/' + page.id, data)
          : API.post('/admin/pages', data);

        return promise.then(function(result) {
          if (result.success) {
            Toast.success(isEdit ? '更新成功' : '创建成功');
            loadPages();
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
    Utils.bindImagePreview(document.getElementById('page-cover'), document.getElementById('page-cover-preview'));
    if(window.HtmlPreview)HtmlPreview.attach(document.getElementById('page-content'),{variant:'markdown'});
  }

  function deletePage(id, title) {
    Utils.confirmDelete({
      key: 'page-delete-' + id,
      title: '删除页面',
      message: '确定要删除页面「' + (title || id) + '」吗？',
      detail: '此操作不可恢复。'
    }, async function() {
      try {
        var result = await API.delete('/admin/pages/' + id);
        if (!result.success) throw new Error(result.message || '删除失败');
      } catch (e) {
        Toast.error('删除失败，页面未删除：' + e.message);
        return false;
      }
      Toast.success('页面「' + (title || id) + '」已删除');
      var row = document.querySelector('#pages-tbody tr[data-row-id="' + id + '"]');
      currentPages = currentPages.filter(function(pg) { return pg.id !== id; });
      Utils.fadeRemove(row, function() {
        if (!document.querySelector('#pages-tbody tr[data-row-id]')) renderPages(currentPages);
      });
      return true;
    });
  }

  // 系统页面板块编辑器
  async function showSectionEditor(page) {
    var loadingModal = Modal.showLoading('编辑：' + page.title, '页面板块加载中…', 'page-edit');
    try {
      var result = await API.get('/admin/page-sections?slug=' + page.slug);
      var cancelled = !document.body.contains(loadingModal);
      if (loadingModal._modalClose) loadingModal._modalClose();
      if (cancelled) return;
      var sections = result.success ? result.data : [];

      if (sections.length === 0) {
        Modal.show({
          key: 'page-edit-form',
          title: '编辑：' + page.title,
          content: '<p style="text-align:center;padding:24px;color:var(--color-text-secondary);">该页面暂无可编辑板块</p>',
          showConfirm: false,
          cancelText: '关闭'
        });
        return;
      }

      // 构建表单：每个板块一个区块
      var html = '<div style="max-height:65vh;overflow-y:auto;padding-right:4px;">';
      html += '<p style="margin-bottom:20px;color:var(--color-text-secondary);font-size:14px;">编辑「' + Utils.escapeHtml(page.title) + '」页面的各板块内容，修改后前端页面实时生效。</p>';

      sections.forEach(function(section, index) {
        var isFirst = index === 0;
        html += '<div class="section-block" data-id="' + section.id + '" style="' + (isFirst ? '' : 'margin-top:24px;padding-top:24px;border-top:1px solid var(--color-border);') + '">' +
          '<div class="form-group">' +
            '<label class="form-label">板块标题</label>' +
            '<input type="text" class="form-input section-title" data-id="' + section.id + '" value="' + Utils.escapeHtml(section.title || '') + '">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label">板块内容 <span style="font-weight:normal;color:var(--color-text-secondary);">（支持 HTML 格式）</span></label>' +
            '<textarea class="form-input form-textarea section-content" data-id="' + section.id + '" rows="8" style="font-family:var(--font-family-mono);font-size:13px;line-height:1.6;">' + Utils.escapeHtml(section.content || '') + '</textarea>' +
          '</div>' +
          '<div style="font-size:12px;color:var(--color-text-secondary);">板块标识：<code>' + Utils.escapeHtml(section.section_key) + '</code></div>' +
        '</div>';
      });

      html += '</div>';

      Modal.show({
        key: 'page-edit-form',
        title: '编辑：' + page.title,
        content: html,
        confirmText: '保存全部',
        showCancel: true,
        contentWidth: '720px',
        onConfirm: function() { return saveSections(page.slug); }
      });
      if(window.HtmlPreview)document.querySelectorAll('.section-content').forEach(function(t){HtmlPreview.attach(t,{variant:'section'});});
    } catch (e) {
      if (loadingModal._modalClose) loadingModal._modalClose();
      Toast.error('加载板块失败: ' + e.message);
    }
  }

  async function saveSections(slug) {
    var blocks = document.querySelectorAll('.section-block');
    var hasError = false;
    var savedCount = 0;

    for (var i = 0; i < blocks.length; i++) {
      var block = blocks[i];
      var id = block.dataset.id;
      var titleInput = block.querySelector('.section-title');
      var contentTextarea = block.querySelector('.section-content');
      var title = titleInput ? titleInput.value : '';
      var content = contentTextarea ? contentTextarea.value : '';

      try {
        var result = await API.put('/admin/page-sections/' + id, { title: title, content: content });
        if (!result.success) {
          Toast.error('保存失败: ' + result.message);
          hasError = true;
          break;
        }
        savedCount++;
      } catch (e) {
        Toast.error('保存失败: ' + e.message);
        hasError = true;
        break;
      }
    }

    if (!hasError) {
      Toast.success('已保存 ' + savedCount + ' 个板块');
    }
    return !hasError; // 失败返回 false，弹窗不关闭、输入保留可重试
  }

  window.PagesPage = {
    reload: loadPages,
    showAddModal: showAddModal,
    editPage: editPage,
    deletePage: deletePage
  };

  document.addEventListener('DOMContentLoaded', init);
})();
