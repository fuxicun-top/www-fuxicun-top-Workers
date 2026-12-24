// ========================================
// 文件说明：页面文章管理脚本（每条目独立模式）
// 文件路径：js/admin/page-articles.js
// ========================================

var PageArticles = (function() {
  'use strict';

  var currentSlug = 'about';
  var currentData = null;
  var loadSeq = 0;

  var MODE_OPTIONS = [
    { value: 'latest', label: '最新发布' },
    { value: 'likes', label: '最多点赞' },
    { value: 'views', label: '最多浏览' },
    { value: 'manual', label: '管理员自定义' }
  ];

  function init() {
    if (!Admin.init()) return;

    document.querySelectorAll('.page-tab').forEach(function(tab) {
      tab.onclick = function() {
        document.querySelectorAll('.page-tab').forEach(function(t) { t.classList.remove('active'); });
        this.classList.add('active');
        currentSlug = this.dataset.slug;
        loadPageArticles();
      };
    });

    loadPageArticles();
  }

  async function loadPageArticles() {
    var seq = ++loadSeq;
    var slug = currentSlug;
    var container = document.getElementById('article-list');
    container.innerHTML = Utils.skeletonList(4);
    try {
      var result = await API.get('/admin/page-articles?slug=' + slug);
      if (seq !== loadSeq || slug !== currentSlug) return;
      if (result.success) {
        currentData = result.data;
        renderArticleList(currentData.articles);
      } else {
        container.innerHTML = '<p style="color:var(--color-danger);text-align:center;padding:24px;">加载失败：' +
          Utils.escapeHtml(result.message || '') +
          ' <button class="btn btn-outline btn-sm" onclick="PageArticles.reload()">重新加载</button></p>';
      }
    } catch (e) {
      if (seq !== loadSeq) return;
      container.innerHTML = '<p style="color:var(--color-danger);text-align:center;padding:24px;">加载失败：' +
        Utils.escapeHtml(e.message || '') +
        ' <button class="btn btn-outline btn-sm" onclick="PageArticles.reload()">重新加载</button></p>';
    }
  }

  var SOURCE_LABELS = {
    'manual': '管理员自定义',
    'latest': '最新发布',
    'likes': '最多点赞',
    'views': '最多浏览',
    'auto-fill': '自动补齐'
  };

  function renderEffectivePreview() {
    var effective = (currentData && currentData.effectiveArticles) || [];
    var configured = (currentData && currentData.articles) || [];
    var html = '<div style="background:var(--color-primary-bg);border:1px solid var(--color-border);border-radius:var(--radius-base);padding:14px 16px;margin-bottom:16px;">';
    if (configured.length === 0) {
      html += '<p style="font-size:14px;margin-bottom:8px;">ℹ️ 这个页面还没有配置相关文章条目，前台底部会<strong>自动显示该分类最新已发布文章</strong>（最多 3 篇），不是没有数据。想固定显示某几篇，点「+ 添加文章」配置即可。</p>';
    } else if (effective.some(function(a) { return a.source === 'auto-fill'; })) {
      html += '<p style="font-size:14px;margin-bottom:8px;">ℹ️ 已配置 ' + configured.length + ' 条，不足 3 条的部分前台会用该分类最新文章自动补齐。</p>';
    } else {
      html += '<p style="font-size:14px;margin-bottom:8px;">ℹ️ 前台底部按下面配置显示。</p>';
    }
    if (effective.length === 0) {
      html += '<p style="font-size:13px;color:var(--color-text-secondary);">该分类暂无已发布文章，前台暂不显示相关文章板块；发布文章后会自动出现。</p>';
    } else {
      html += '<p style="font-size:13px;font-weight:600;margin-bottom:6px;">前台实际显示：</p><ol style="margin:0;padding-left:20px;font-size:13px;color:var(--color-text-secondary);line-height:1.9;">' +
        effective.map(function(a) {
          return '<li>' + Utils.escapeHtml(a.title) +
            ' <span style="font-size:11px;">（' + (SOURCE_LABELS[a.source] || a.source) + '）</span></li>';
        }).join('') + '</ol>';
    }
    html += '</div>';
    return html;
  }

  function renderArticleList(articles) {
    var container = document.getElementById('article-list');
    container.removeAttribute('aria-busy');
    if (!articles || articles.length === 0) {
      container.innerHTML = renderEffectivePreview() +
        Utils.emptyStateHtml('📄', '暂无配置条目', '点击「+ 添加文章」可固定显示指定文章');
      return;
    }

    container.innerHTML = renderEffectivePreview() + articles.map(function(article, index) {
      var modeSelect = '<select class="form-input mode-select" data-id="' + article.id + '" onchange="PageArticles.changeMode(' + article.id + ', this.value)" style="width:auto;min-width:120px;">';
      MODE_OPTIONS.forEach(function(opt) {
        modeSelect += '<option value="' + opt.value + '"' + (article.mode === opt.value ? ' selected' : '') + '>' + opt.label + '</option>';
      });
      modeSelect += '</select>';

      // 手动模式下显示文章选择下拉框
      var articleSelect = '';
      if (article.mode === 'manual') {
        articleSelect = buildArticleSelector(article.id, article.article_id);
      }

      // 显示当前文章信息
      var info = '';
      if (article.mode === 'manual' && article.title) {
        info = '<span class="article-info">' + Utils.escapeHtml(article.title) + '</span>';
      } else if (article.mode !== 'manual') {
        var modeLabel = MODE_OPTIONS.find(function(o) { return o.value === article.mode; });
        info = '<span class="article-info article-info--auto">' + Utils.escapeHtml(modeLabel ? modeLabel.label : article.mode) + '</span>';
      }

      return '<div class="article-slot" data-id="' + article.id + '">' +
        '<div class="article-slot__header">' +
          '<span class="article-slot__num">#' + (index + 1) + '</span>' +
          modeSelect +
          info +
          '<button class="article-slot__delete" data-title="' + Utils.escapeHtml(article.title || ('条目 #' + (index + 1))) + '" onclick="PageArticles.removeArticle(' + article.id + ', this.dataset.title)" title="删除">✕ 删除</button>' +
        '</div>' +
        '<div class="article-slot__detail" id="detail-' + article.id + '">' +
          articleSelect +
        '</div>' +
      '</div>';
    }).join('');
  }

  function buildArticleSelector(slotId, selectedId) {
    if (!currentData || !currentData.allArticles) return '';
    var html = '<select class="form-input article-select" data-slot="' + slotId + '" onchange="PageArticles.selectArticle(' + slotId + ', this.value)" style="margin-top:8px;">';
    html += '<option value="">-- 选择文章 --</option>';
    currentData.allArticles.forEach(function(a) {
      html += '<option value="' + a.id + '"' + (a.id === selectedId ? ' selected' : '') + '>' + Utils.escapeHtml(a.title) + ' [' + Utils.escapeHtml(a.category_name || '') + ']</option>';
    });
    html += '</select>';
    return html;
  }

  var addModalLoading = false;

  function showAddModal(btn) {
    if (addModalLoading) return;
    addModalLoading = true;
    Utils.setBtnLoading(btn, true, '加载中…');
    var loadingModal = Modal.showLoading('添加文章条目', '文章列表加载中…', 'page-articles-add');
    // 先获取该分类的文章列表
    API.get('/admin/page-articles?slug=' + currentSlug).then(function(result) {
      var cancelled = !document.body.contains(loadingModal);
      if (loadingModal._modalClose) loadingModal._modalClose();
      addModalLoading = false;
      Utils.setBtnLoading(btn, false);
      if (cancelled) return;
      var allArticles = result.success ? result.data.allArticles : [];

      var articleOptions = allArticles.map(function(a) {
        return '<option value="' + a.id + '">' + Utils.escapeHtml(a.title) + '</option>';
      }).join('');

      var html = '<p style="margin-bottom:16px;color:var(--color-text-secondary);font-size:14px;">选择新条目的默认显示方式：</p>' +
        '<div style="display:flex;flex-direction:column;gap:8px;">' +
          '<button class="btn btn-outline" onclick="PageArticles.addSlot(\'latest\')" style="text-align:left;">🕐 最新发布 — 自动显示该分类最新文章</button>' +
          '<button class="btn btn-outline" onclick="PageArticles.addSlot(\'likes\')" style="text-align:left;">👍 最多点赞 — 自动显示该分类最热文章</button>' +
          '<button class="btn btn-outline" onclick="PageArticles.addSlot(\'views\')" style="text-align:left;">👁️ 最多浏览 — 自动显示该分类最多浏览文章</button>' +
          '<div style="border:1px solid var(--color-border);border-radius:var(--radius-base);padding:12px;">' +
            '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">' +
              '<span style="font-weight:600;">📝 管理员自定义</span>' +
            '</div>' +
            '<select class="form-input" id="manual-article-select" style="width:100%;">' +
              '<option value="">-- 选择文章 --</option>' +
              articleOptions +
            '</select>' +
            '<button class="btn btn-primary btn-sm" style="margin-top:8px;width:100%;" onclick="PageArticles.addManualSlot()">添加自定义文章</button>' +
          '</div>' +
        '</div>';

      Modal.show({
        key: 'page-articles-add-form',
        title: '添加文章条目',
        content: html,
        showConfirm: false,
        cancelText: '取消'
      });
    }).catch(function(e) {
      if (loadingModal._modalClose) loadingModal._modalClose();
      addModalLoading = false;
      Utils.setBtnLoading(btn, false);
      Toast.error('加载失败: ' + e.message);
    });
  }

  var addingSlot = false;

  async function addSlot(mode) {
    if (addingSlot) return;
    addingSlot = true;
    Modal.close();
    try {
      var result = await API.post('/admin/page-articles', {
        page_slug: currentSlug,
        mode: mode || 'latest'
      });
      if (result.success) {
        Toast.success('添加成功');
        loadPageArticles();
      } else {
        Toast.error(result.message || '添加失败');
      }
    } catch (e) {
      Toast.error('添加失败');
    } finally {
      addingSlot = false;
    }
  }

  async function addManualSlot() {
    var select = document.getElementById('manual-article-select');
    var articleId = select ? select.value : '';
    if (!articleId) {
      Toast.warning('请先选择一篇文章');
      return;
    }
    if (addingSlot) return;
    addingSlot = true;
    Modal.close();
    try {
      var result = await API.post('/admin/page-articles', {
        page_slug: currentSlug,
        mode: 'manual',
        article_id: parseInt(articleId)
      });
      if (result.success) {
        Toast.success('添加成功');
        loadPageArticles();
      } else {
        Toast.error(result.message || '添加失败');
      }
    } catch (e) {
      Toast.error('添加失败');
    } finally {
      addingSlot = false;
    }
  }

  async function changeMode(slotId, mode) {
    var prevMode = null;
    if (currentData && currentData.articles) {
      var found = currentData.articles.find(function(a) { return a.id === slotId; });
      if (found) prevMode = found.mode;
    }
    function rollbackMode() {
      var sel = document.querySelector('.mode-select[data-id="' + slotId + '"]');
      if (sel && prevMode) sel.value = prevMode;
      var detailEl2 = document.getElementById('detail-' + slotId);
      if (detailEl2 && prevMode !== 'manual') detailEl2.innerHTML = '';
    }
    // 手动模式：显示文章选择器，不立即调用 API
    if (mode === 'manual') {
      var detailEl = document.getElementById('detail-' + slotId);
      if (detailEl) {
        detailEl.innerHTML = buildArticleSelector(slotId, null);
      }
      return;
    }
    // 自动模式：直接更新
    try {
      var result = await API.put('/admin/page-articles/' + slotId + '/mode', { mode: mode });
      if (result.success) {
        loadPageArticles();
      } else {
        Toast.error(result.message || '更新失败');
        rollbackMode();
      }
    } catch (e) {
      Toast.error('更新失败');
      rollbackMode();
    }
  }

  async function selectArticle(slotId, articleId) {
    if (!articleId) return;
    var prevArticleId = '';
    if (currentData && currentData.articles) {
      var found2 = currentData.articles.find(function(a) { return a.id === slotId; });
      if (found2 && found2.article_id) prevArticleId = String(found2.article_id);
    }
    function rollbackSelect() {
      var sel = document.querySelector('.article-select[data-slot="' + slotId + '"]');
      if (sel) sel.value = prevArticleId;
    }
    try {
      var result = await API.put('/admin/page-articles/' + slotId + '/mode', { mode: 'manual', article_id: parseInt(articleId) });
      if (result.success) {
        Toast.success('设置成功');
        loadPageArticles();
      } else {
        Toast.error(result.message || '设置失败');
        rollbackSelect();
      }
    } catch (e) {
      Toast.error('设置失败');
      rollbackSelect();
    }
  }

  function removeArticle(id, title) {
    Utils.confirmDelete({
      key: 'page-article-delete-' + id,
      title: '删除页面文章条目',
      message: '确定删除页面文章条目「' + (title || id) + '」吗？',
      detail: '删除后前台该位置将按自动补齐规则显示，此操作不可恢复。'
    }, async function() {
      try {
        var result = await API.delete('/admin/page-articles/' + id);
        if (!result.success) throw new Error(result.message || '删除失败');
      } catch (e) {
        Toast.error('删除失败，条目未删除：' + e.message);
        return false;
      }
      Toast.success('已删除条目「' + (title || id) + '」');
      // 局部移除该条目（淡出），本地更新配置与前台预览，不重新拉全量数据
      var slot = document.querySelector('.article-slot[data-id="' + id + '"]');
      var deletedSlot = null;
      if (currentData && currentData.articles) {
        deletedSlot = currentData.articles.find(function(a) { return a.id === id; }) || null;
        currentData.articles = currentData.articles.filter(function(a) { return a.id !== id; });
        recomputeEffectiveLocally(deletedSlot);
      }
      Utils.fadeRemove(slot, function() {
        renderArticleList(currentData ? currentData.articles : []);
      });
      return true;
    });
  }

  // 删除条目后本地重算「前台实际显示」预览：去掉被删条目对应的预览项，
  // 不足 3 条时用本地已有的分类文章列表按最新顺序补齐（与服务端规则一致）。
  function recomputeEffectiveLocally(deletedSlot) {
    if (!currentData || !currentData.effectiveArticles) return;
    var effective = currentData.effectiveArticles.slice();
    if (deletedSlot) {
      var idx = -1;
      if (deletedSlot.mode === 'manual' && deletedSlot.article_id) {
        idx = effective.findIndex(function(a) {
          return a.id === deletedSlot.article_id && a.source === 'manual';
        });
      } else {
        idx = effective.findIndex(function(a) { return a.source === deletedSlot.mode; });
      }
      if (idx !== -1) effective.splice(idx, 1);
    }
    var used = effective.map(function(a) { return a.id; });
    var pool = currentData.allArticles || [];
    for (var i = 0; i < pool.length && effective.length < 3; i++) {
      if (used.indexOf(pool[i].id) === -1) {
        effective.push({ id: pool[i].id, title: pool[i].title, source: 'auto-fill' });
        used.push(pool[i].id);
      }
    }
    currentData.effectiveArticles = effective;
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    reload: loadPageArticles,
    showAddModal: showAddModal,
    addSlot: addSlot,
    addManualSlot: addManualSlot,
    changeMode: changeMode,
    selectArticle: selectArticle,
    removeArticle: removeArticle
  };
})();
