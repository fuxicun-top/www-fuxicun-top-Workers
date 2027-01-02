// ========================================
// 文件说明：首页配置页面脚本（模块化管理）
// 文件路径：js/admin/homepage.js
// ========================================

(function() {
  'use strict';

  var modulesList = [];
  // 首页文案唯一数据源：site_config 三键（由 /admin/home-modules 一并返回），
  // 第二模块（intro#2）的主标题/副标题/村庄简介只读写这里，不再写 home_modules 文案字段。
  var homeCopy = {};
  var HOME_COPY_DEFAULTS = {
    home_hero_title: '广西富川福溪村官网 · 千年古村',
    home_hero_subtitle: '百柱庙 · 潇贺古道 · 瑶族风情｜游览攻略与村庄故事',
    home_intro: '福溪村位于广西贺州市富川瑶族自治县朝东镇，地处湘、桂、粤三省交界，自古有「三省通衢」之称。村落始建于宋代，2012年列入首批中国传统村落名录，是宋代理学鼻祖周敦颐后裔聚居地。溪水穿村而过，百柱庙、千年风雨桥、青石板街与明清古建筑群沿溪展开，瑶汉文化在此交融。这里是福溪村官方网站，可查一日联游安排；正月十六火把节免费开放，不收门票、无需购票预约。'
  };
  function isHomeCopyModule(m) { return !!m && m.type === 'intro' && m.id === 2; }
  function homeCopyValue(key) {
    var v = homeCopy && homeCopy[key];
    if (!v || (key === 'home_hero_title' && v === '广西')) return HOME_COPY_DEFAULTS[key];
    return v;
  }
  var articlesList = [];
  var bannersList = [];
  var dragState = { dragging: null };

  var TYPE_META = {
    banner:   { icon: '🖼️', label: '轮播图' },
    intro:    { icon: '📖', label: '走进福溪村' },
    articles: { icon: '📰', label: '文章列表' },
    gallery:  { icon: '🖼️', label: '图片画廊' },
    travel:   { icon: '🗺️', label: '旅游指南' },
    custom:   { icon: '✏️', label: '自定义内容' }
  };

  function init() {
    if (!Admin.init()) return;
    loadModules();
  }

  async function loadModules() {
    var container = document.getElementById('module-list');
    if (container) {
      if (!container.querySelector('.module-item')) {
        container.innerHTML = Utils.skeletonList(5);
      }
    }
    try {
      var result = await API.get('/admin/home-modules');
      if (!result.success) {
        showModulesError('首页配置加载失败，请重试。');
        return;
      }
      modulesList = result.data.modules || [];
      homeCopy = result.data.homeCopy || {};
      articlesList = result.data.articles || [];

      // 同时加载轮播图列表
      try {
        var bannerRes = await API.get('/admin/banners');
        if (bannerRes.success) bannersList = bannerRes.data || [];
        else Toast.error('轮播图列表加载失败，编辑轮播前请刷新重试');
      } catch (e) {
        Toast.error('轮播图列表加载失败：' + e.message + '，编辑轮播前请刷新重试');
      }

      renderModuleList();
    } catch (e) {
      showModulesError('首页配置加载失败：' + e.message + '，请重试。');
    }
  }

  function showModulesError(message) {
    var container = document.getElementById('module-list');
    if (!container) return;
    container.innerHTML = '<div style="text-align:center;padding:40px;">' +
      '<p style="color:var(--color-danger);margin-bottom:14px;"></p>' +
      '<button type="button" class="btn btn-primary" id="modules-retry" style="min-height:44px;padding:10px 26px;">重新加载</button>' +
      '</div>';
    container.querySelector('p').textContent = message;
    document.getElementById('modules-retry').onclick = loadModules;
  }

  function renderModuleList() {
    var container = document.getElementById('module-list');
    if (!container) return;
    container.removeAttribute('aria-busy');

    if (modulesList.length === 0) {
      container.innerHTML = Utils.emptyStateHtml('🏠', '暂无模块', '点击「添加模块」开始配置首页');
      return;
    }

    container.innerHTML = modulesList.map(function(m, idx) {
      var meta = TYPE_META[m.type] || { icon: '📦', label: m.type };
      var isActive = m.status === 'active';
      var desc = getModuleDesc(m);
      var isBanner = m.type === 'banner';
      return '<div class="module-item' + (isBanner ? ' module-item--fixed' : '') + '" ' + (isBanner ? '' : 'draggable="true"') + ' data-id="' + m.id + '">' +
        '<span class="module-item__drag">' + (isBanner ? '📌' : '⠿') + '</span>' +
        '<span class="module-item__icon">' + meta.icon + '</span>' +
        '<div class="module-item__info">' +
          '<div class="module-item__title">' + Utils.escapeHtml(m.title) + '</div>' +
          '<div class="module-item__subtitle">' + Utils.escapeHtml(meta.label) + (desc ? ' · ' + Utils.escapeHtml(desc) : '') + (isBanner ? ' · 固定首位' : '') + '</div>' +
        '</div>' +
        '<span class="module-item__badge' + (isActive ? '' : ' module-item__badge--inactive') + '">' +
          (isActive ? '显示' : '隐藏') +
        '</span>' +
        '<div class="module-item__actions">' +
          (isBanner ? '' :
            '<button class="module-item__btn" onclick="HomepageConfig.moveModule(' + m.id + ',-1)" title="上移" aria-label="上移模块「' + Utils.escapeHtml(m.title) + '"' + (idx <= 1 ? ' disabled' : '') + '>↑ 上移</button>' +
            '<button class="module-item__btn" onclick="HomepageConfig.moveModule(' + m.id + ',1)" title="下移" aria-label="下移模块「' + Utils.escapeHtml(m.title) + '"' + (idx >= modulesList.length - 1 ? ' disabled' : '') + '>↓ 下移</button>') +
          '<button class="module-item__btn" onclick="HomepageConfig.toggleStatus(' + m.id + ',' + !isActive + ')" title="' + (isActive ? '隐藏' : '显示') + '">' +
            (isActive ? '👁️ 隐藏' : '👁️ 显示') +
          '</button>' +
          '<button class="module-item__btn" onclick="HomepageConfig.editModule(' + m.id + ')" title="编辑">✏️ 编辑</button>' +
          (m.protected ? '' : '<button class="module-item__btn module-item__btn--danger" data-title="' + Utils.escapeHtml(m.title) + '" onclick="HomepageConfig.deleteModule(' + m.id + ', this.dataset.title)" title="删除">🗑️ 删除</button>') +
        '</div>' +
      '</div>';
    }).join('');

    initDragSort();
  }

  function getModuleDesc(m) {
    var config = m.config || {};
    switch (m.type) {
      case 'articles':
        var count = config.count || 5;
        var modeLabel = config.mode === 'auto_likes' ? '按点赞' : config.mode === 'auto_latest' ? '按最新' : '手动';
        return count + '篇 · ' + modeLabel;
      case 'banner':
        return bannersList.length + '张轮播图';
      case 'gallery':
        return '媒体库图片';
      case 'travel':
        return (config.cards || []).length + '张卡片';
      case 'intro':
        return isHomeCopyModule(m)
          ? '首页主标题/副标题/村庄简介 · ' + (config.cards || []).length + '张介绍卡片'
          : (config.cards || []).length + '张卡片';
      case 'custom':
        return 'HTML内容';
      default:
        return '';
    }
  }

  // ==============================
  // 拖拽排序
  // ==============================
  function initDragSort() {
    var items = document.querySelectorAll('.module-item[draggable="true"]');
    items.forEach(function(item) {
      item.addEventListener('dragstart', function(e) {
        dragState.dragging = item;
        dragState.previousOrder = modulesList.slice();
        item.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
      });
      item.addEventListener('dragend', function() {
        item.classList.remove('dragging');
        dragState.dragging = null;
        saveSortOrder(dragState.previousOrder);
      });
      item.addEventListener('dragover', function(e) {
        e.preventDefault();
        if (dragState.dragging && dragState.dragging !== item) {
          var container = document.getElementById('module-list');
          var draggingIdx = Array.from(container.children).indexOf(dragState.dragging);
          var overIdx = Array.from(container.children).indexOf(item);
          // 禁止拖到固定模块（轮播图）前面
          var fixedItems = container.querySelectorAll('.module-item--fixed');
          var firstDraggableIdx = fixedItems.length;
          if (draggingIdx < overIdx) {
            container.insertBefore(dragState.dragging, item.nextSibling);
          } else if (overIdx >= firstDraggableIdx) {
            container.insertBefore(dragState.dragging, item);
          }
        }
      });
    });
  }

  var sortSaving = false;
  async function saveSortOrder(previousOrder) {
    if (sortSaving) return false;
    var items = document.querySelectorAll('.module-item');
    var ids = Array.from(items).map(function(el) { return parseInt(el.dataset.id); });
    sortSaving = true;
    try {
      var result = await API.put('/admin/home-modules/sort', { ids: ids });
      if (!result.success) throw new Error(result.message || '排序保存失败');
      var sorted = [];
      ids.forEach(function(id) {
        var found = modulesList.find(function(m) { return m.id === id; });
        if (found) sorted.push(found);
      });
      modulesList = sorted;
      Toast.success('模块排序已保存');
      return true;
    } catch (e) {
      // 失败回滚到拖拽/移动前顺序
      if (previousOrder) modulesList = previousOrder;
      renderModuleList();
      Toast.error('排序保存失败，已恢复原顺序：' + e.message);
      return false;
    } finally {
      sortSaving = false;
    }
  }

  // 手机端上移/下移（轮播固定首位不可移动，也不能移到它前面）
  async function moveModule(id, delta) {
    var idx = modulesList.findIndex(function(m) { return m.id === id; });
    var target = idx + delta;
    if (idx < 0 || target < 1 || target >= modulesList.length) return;
    var previousOrder = modulesList.slice();
    var tmp = modulesList[idx];
    modulesList[idx] = modulesList[target];
    modulesList[target] = tmp;
    renderModuleList();
    await saveSortOrder(previousOrder);
  }

  // ==============================
  // 状态切换 / 删除
  // ==============================
  async function toggleStatus(id, newStatus) {
    await Utils.inFlight('module-toggle-' + id, async function() {
      try {
        var result = await API.put('/admin/home-modules/' + id, { status: newStatus ? 'active' : 'inactive' });
        if (result.success) {
          var module = modulesList.find(function(m) { return m.id === id; });
          if (module) module.status = newStatus ? 'active' : 'inactive';
          renderModuleList();
          Toast.success(newStatus ? '模块已显示' : '模块已隐藏');
        } else {
          Toast.error(result.message || '操作失败');
        }
      } catch (e) {
        Toast.error('操作失败：' + e.message);
      }
    });
  }

  function deleteModule(id, title) {
    Utils.confirmDelete({
      key: 'module-delete-' + id,
      title: '删除首页模块',
      message: '确定删除模块「' + (title || id) + '」吗？',
      detail: '删除后首页将不再显示该模块，此操作不可恢复。'
    }, async function() {
      try {
        var result = await API.delete('/admin/home-modules/' + id);
        if (!result.success) throw new Error(result.message || '删除失败');
      } catch (e) {
        Toast.error('删除失败，模块未删除：' + e.message);
        return false;
      }
      Toast.success('模块「' + (title || id) + '」已删除');
      // 局部移除该模块（淡出），再用本地数据重渲染修正上下移状态，不重新拉列表
      var item = document.querySelector('.module-item[data-id="' + id + '"]');
      modulesList = modulesList.filter(function(m) { return m.id !== id; });
      Utils.fadeRemove(item, function() { renderModuleList(); });
      return true;
    });
  }

  // ==============================
  // 添加模块
  // ==============================
  function showAddModal() {
    Modal.show({
      key: 'homepage-add-module',
      title: '添加模块',
      contentWidth: '640px',
      content:
        '<div class="type-grid">' +
          Object.keys(TYPE_META).map(function(type) {
            var meta = TYPE_META[type];
            return '<div class="type-option" data-type="' + type + '" onclick="HomepageConfig.selectType(this)">' +
              '<div class="type-option__icon">' + meta.icon + '</div>' +
              '<div class="type-option__label">' + meta.label + '</div>' +
            '</div>';
          }).join('') +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label">模块标题</label>' +
          '<input type="text" class="form-input" id="add-title" placeholder="如：精选推荐">' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label">副标题（可选）</label>' +
          '<input type="text" class="form-input" id="add-subtitle" placeholder="如：按点赞量排行">' +
        '</div>',
      confirmText: '添加',
      onConfirm: function() { return confirmAdd(); }
    });
  }

  function selectType(el) {
    document.querySelectorAll('.type-option').forEach(function(opt) { opt.classList.remove('selected'); });
    el.classList.add('selected');
  }

  function closeModal() {
    Modal.close();
  }

  async function confirmAdd() {
    var selected = document.querySelector('.type-option.selected');
    if (!selected) { Toast.warning('请选择模块类型'); return false; }
    var type = selected.dataset.type;
    var title = document.getElementById('add-title').value.trim();
    var subtitle = document.getElementById('add-subtitle').value.trim();
    if (!title) { Toast.warning('请输入模块标题'); return false; }

    var defaultConfig = {};
    if (type === 'articles') {
      defaultConfig = { mode: 'auto_likes', count: 4, articles: [{ sort: 'likes' }, { sort: 'likes' }, { sort: 'likes' }, { sort: 'likes' }] };
    } else if (type === 'intro') {
      defaultConfig = { cards: [] };
    } else if (type === 'travel') {
      defaultConfig = { cards: [] };
    } else if (type === 'custom') {
      defaultConfig = { content: '' };
    }

    try {
      var result = await API.post('/admin/home-modules', {
        type: type, title: title, subtitle: subtitle || null, config: defaultConfig
      });
      if (result.success) {
        Toast.success('模块已添加');
        await loadModules();
      } else {
        Toast.error(result.message || '添加失败');
        return false;
      }
    } catch (e) {
      Toast.error('添加失败：' + e.message);
      return false;
    }
  }

  // ==============================
  // 编辑模块
  // ==============================
  function editModule(id) {
    var module = modulesList.find(function(m) { return m.id === id; });
    if (!module) return;
    var config = module.config || {};
    var homeCopyModule = isHomeCopyModule(module);
    var formHtml = homeCopyModule ? buildHomeCopyForm(config, module) : buildEditForm(module.type, config);
    Modal.show({
      key: 'homepage-edit-module-' + id,
      title: '编辑模块：' + module.title,
      contentWidth: '640px',
      content: homeCopyModule ? formHtml :
        '<div class="form-group">' +
          '<label class="form-label">模块标题</label>' +
          '<input type="text" class="form-input" id="edit-title" value="' + Utils.escapeHtml(module.title) + '">' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label">副标题</label>' +
          '<input type="text" class="form-input" id="edit-subtitle" value="' + Utils.escapeHtml(module.subtitle || '') + '">' +
        '</div>' +
        formHtml,
      confirmText: '保存',
      onConfirm: function() { return confirmEdit(id, module.type); }
    });
    bindBannerPreviews();
    if(window.HtmlPreview){var c=document.getElementById('edit-custom-content');if(c)HtmlPreview.attach(c,{variant:'custom'});var d=document.getElementById('edit-intro-desc');if(d)HtmlPreview.attach(d,{variant:'text'});var hi=document.getElementById('edit-home-intro');if(hi)HtmlPreview.attach(hi,{variant:'text'});}
  }

  function bindBannerPreviews() {
    document.querySelectorAll('#banner-manage-list .banner-manage-row').forEach(function(row) {
      var input = row.querySelector('.banner-field[data-field="image_url"]');
      var img = row.querySelector('.banner-row-preview');
      if (input && img && !input.dataset.previewBound) {
        input.dataset.previewBound = '1';
        Utils.bindImagePreview(input, img);
      }
    });
  }

  function buildEditForm(type, config) {
    switch (type) {
      case 'banner':
        return buildBannerForm();
      case 'intro':
        return buildIntroForm(config);
      case 'articles':
        return buildArticlesForm(config);
      case 'gallery':
        return buildGalleryForm(config);
      case 'travel':
        return buildTravelForm(config);
      case 'custom':
        return '<div class="form-group">' +
          '<label class="form-label">自定义 HTML 内容</label>' +
          '<textarea class="form-input form-textarea" id="edit-custom-content" rows="8">' + Utils.escapeHtml(config.content || '') + '</textarea>' +
        '</div>';
      default:
        return '';
    }
  }

  // ==============================
  // 轮播图编辑表单（完整管理界面）
  // ==============================
  function buildBannerForm() {
    var html = '<div class="form-group">' +
      '<label class="form-label">轮播图列表</label>' +
      '<div id="banner-manage-list">' +
        bannersList.map(function(b, i) { return buildBannerItemRow(b, i); }).join('') +
      '</div>' +
      '<button class="btn" style="margin-top:8px;" onclick="HomepageConfig.addBannerItem()">+ 添加轮播图</button>' +
    '</div>';
    return html;
  }

  function buildBannerItemRow(banner, index) {
    var b = banner || {};
    return '<div class="banner-manage-row" style="display:flex;flex-direction:column;gap:6px;padding:12px;background:var(--color-bg-hover);border-radius:8px;margin-bottom:8px;">' +
      '<div style="display:flex;gap:8px;align-items:flex-start;">' +
        '<div style="flex:1;display:flex;flex-direction:column;gap:6px;">' +
          '<input type="text" class="form-input banner-field" data-field="title" placeholder="标题" value="' + Utils.escapeHtml(b.title || '') + '">' +
          '<input type="text" class="form-input banner-field" data-field="subtitle" placeholder="副标题" value="' + Utils.escapeHtml(b.subtitle || '') + '">' +
          '<input type="text" class="form-input banner-field" data-field="image_url" placeholder="图片URL" value="' + Utils.escapeHtml(b.image_url || '') + '">' +
          '<div style="display:flex;gap:8px;">' +
            '<input type="text" class="form-input banner-field" data-field="link_url" placeholder="链接URL（可选）" value="' + Utils.escapeHtml(b.link_url || '') + '" style="flex:1;">' +
            '<input type="number" class="form-input banner-field" data-field="sort_order" placeholder="排序" value="' + (b.sort_order !== undefined && b.sort_order !== null ? b.sort_order : index) + '" style="width:80px;">' +
          '</div>' +
        '</div>' +
        '<img class="banner-row-preview" src="' + Utils.escapeHtml(Utils.safeUrl(b.image_url || '', '')) + '" style="width:120px;max-width:100%;height:75px;object-fit:cover;border-radius:4px;flex-shrink:0;' + (b.image_url ? '' : 'display:none;') + '" alt="轮播图预览">' +
        '<span style="display:flex;flex-direction:column;gap:4px;">' +
          '<button type="button" class="btn btn-outline btn-sm" onclick="HomepageConfig.moveBannerRow(this,-1)">↑ 上移</button>' +
          '<button type="button" class="btn btn-outline btn-sm" onclick="HomepageConfig.moveBannerRow(this,1)">↓ 下移</button>' +
          '<button type="button" class="article-row__remove" onclick="this.closest(\'.banner-manage-row\').remove()" title="删除此轮播">✕ 删除</button>' +
        '</span>' +
      '</div>' +
      (b.id ? '<input type="hidden" class="banner-field" data-field="id" value="' + b.id + '">' : '') +
      (b.id ? '<input type="hidden" class="banner-field" data-field="status" value="' + Utils.escapeHtml(b.status || 'active') + '">' : '') +
    '</div>';
  }

  function addBannerItem() {
    var container = document.getElementById('banner-manage-list');
    container.insertAdjacentHTML('beforeend', buildBannerItemRow(null, container.children.length));
    bindBannerPreviews();
  }

  function moveBannerRow(btn, delta) {
    var row = btn.closest('.banner-manage-row');
    if (!row) return;
    if (delta < 0 && row.previousElementSibling) row.parentNode.insertBefore(row, row.previousElementSibling);
    if (delta > 0 && row.nextElementSibling) row.parentNode.insertBefore(row.nextElementSibling, row);
  }

  // 幂等保存：已有 id 按 id 更新；新建成功立即把 id 写回该行，
  // 部分失败后重试不会重复创建；排序统一按行顺序从 0 递增（与轮播图管理页一致）。
  async function saveBannerConfig() {
    var rows = Array.from(document.querySelectorAll('#banner-manage-list .banner-manage-row'));
    var banners = rows.map(function(row, index) {
      var item = { sort_order: index, _row: row };
      row.querySelectorAll('.banner-field').forEach(function(f) {
        var field = f.dataset.field;
        if (field === 'sort_order') return; // 以行顺序为准
        item[field] = field === 'id' ? parseInt(f.value, 10) : f.value.trim();
      });
      return item;
    });

    for (var vi = 0; vi < banners.length; vi++) {
      if (!banners[vi].title || !banners[vi].image_url) {
        Toast.warning('第 ' + (vi + 1) + ' 张轮播图标题和图片URL不能为空；如需删除请点该行「删除」');
        return false;
      }
      if (banners[vi].link_url && !Utils.isValidLinkUrl(banners[vi].link_url)) {
        Toast.warning('第 ' + (vi + 1) + ' 张轮播图跳转链接不合法，请填站内路径或 http(s) 链接');
        return false;
      }
    }

    var existingIds = bannersList.map(function(b) { return b.id; });
    var savedIds = [];
    try {
      for (var i = 0; i < banners.length; i++) {
        var b = banners[i];
        if (b.id) {
          var up = await API.put('/admin/banners/' + b.id, {
            title: b.title, subtitle: b.subtitle, image_url: b.image_url,
            link_url: b.link_url, sort_order: b.sort_order, status: b.status || 'active'
          });
          if (!up.success) throw new Error('第 ' + (i + 1) + ' 张「' + b.title + '」保存失败：' + (up.message || ''));
          savedIds.push(b.id);
        } else {
          var res = await API.post('/admin/banners', {
            title: b.title, subtitle: b.subtitle, image_url: b.image_url,
            link_url: b.link_url, sort_order: b.sort_order
          });
          if (!res.success || !res.data || !res.data.id) {
            throw new Error('第 ' + (i + 1) + ' 张「' + b.title + '」创建失败：' + (res.message || ''));
          }
          // 写回 id：重试时走更新，不重复创建
          b.id = res.data.id;
          var hidden = document.createElement('input');
          hidden.type = 'hidden';
          hidden.className = 'banner-field';
          hidden.dataset.field = 'id';
          hidden.value = b.id;
          b._row.appendChild(hidden);
          savedIds.push(b.id);
        }
      }
      for (var j = 0; j < existingIds.length; j++) {
        if (savedIds.indexOf(existingIds[j]) === -1) {
          var del = await API.delete('/admin/banners/' + existingIds[j]);
          if (!del.success) throw new Error('删除已移除的轮播图 #' + existingIds[j] + ' 失败：' + (del.message || ''));
        }
      }
    } catch (e) {
      // 刷新本地列表与已保存部分对齐，弹窗保留可直接重试
      try {
        var cur = await API.get('/admin/banners');
        if (cur.success) bannersList = cur.data || [];
      } catch (e2) {}
      Toast.error('轮播图保存未完成：' + e.message + '。已保存的部分不会重复创建，可修正后重试。');
      return false;
    }
    try {
      var bannerRes = await API.get('/admin/banners');
      if (bannerRes.success) bannersList = bannerRes.data || [];
    } catch (e) {
      Toast.warning('轮播图已保存，但列表刷新失败，请刷新页面确认');
    }
    return true;
  }

  // ==============================
  // 首页文案编辑表单（第二模块 intro#2）
  // 三项读写 site_config 唯一数据源；介绍卡片仍存模块 config.cards，可增删改。
  // ==============================
  function buildHomeCopyForm(config, module) {
    var cards = config.cards || [];
    return '<p style="font-size:13px;color:var(--color-text-secondary);line-height:1.7;margin-bottom:16px;">' +
        '首页主标题、副标题、村庄简介统一在这里修改，保存后前台首页直接显示（网站内容管理不再重复设置）。模块标题与下方介绍卡片可继续编辑。</p>' +
      '<div class="form-group">' +
        '<label class="form-label">模块标题</label>' +
        '<input type="text" class="form-input" id="edit-module-title" value="' + Utils.escapeHtml((module && module.title) || '首页文案') + '">' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">首页主标题</label>' +
        '<input type="text" class="form-input" id="edit-home-title" value="' + Utils.escapeHtml(homeCopyValue('home_hero_title')) + '">' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">首页副标题</label>' +
        '<input type="text" class="form-input" id="edit-home-subtitle" value="' + Utils.escapeHtml(homeCopyValue('home_hero_subtitle')) + '">' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">首页村庄简介</label>' +
        '<textarea class="form-input form-textarea" id="edit-home-intro" rows="4">' + Utils.escapeHtml(homeCopyValue('home_intro')) + '</textarea>' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">介绍卡片</label>' +
        '<div id="intro-cards">' +
          cards.map(function(c, i) { return buildIntroCardRow(i, c); }).join('') +
        '</div>' +
        '<button type="button" class="btn" style="margin-top:8px;" onclick="HomepageConfig.addIntroCard()">+ 添加卡片</button>' +
      '</div>';
  }

  function collectIntroCards() {
    var cards = [];
    document.querySelectorAll('#intro-cards .intro-card-row').forEach(function(row) {
      var inputs = row.querySelectorAll('input');
      cards.push({
        icon: inputs[0].value.trim(),
        title: inputs[1].value.trim(),
        desc: inputs[2].value.trim(),
        link: inputs[3].value.trim()
      });
    });
    return cards;
  }

  // ==============================
  // 走进福溪村编辑表单
  // ==============================
  function buildIntroForm(config) {
    var desc = config.description || '';
    var cards = config.cards || [];
    var html = '<div class="form-group">' +
      '<label class="form-label">介绍文字</label>' +
      '<textarea class="form-input form-textarea" id="edit-intro-desc" rows="3">' + Utils.escapeHtml(desc) + '</textarea>' +
    '</div>' +
    '<div class="form-group">' +
      '<label class="form-label">介绍卡片</label>' +
      '<div id="intro-cards">' +
        cards.map(function(c, i) { return buildIntroCardRow(i, c); }).join('') +
      '</div>' +
      '<button class="btn" style="margin-top:8px;" onclick="HomepageConfig.addIntroCard()">+ 添加卡片</button>' +
    '</div>';
    return html;
  }

  function buildIntroCardRow(index, card) {
    return '<div class="intro-card-row">' +
      '<input type="text" class="form-input" placeholder="图标" value="' + Utils.escapeHtml(card.icon || '') + '" style="max-width:60px;">' +
      '<input type="text" class="form-input" placeholder="标题" value="' + Utils.escapeHtml(card.title || '') + '">' +
      '<input type="text" class="form-input" placeholder="描述" value="' + Utils.escapeHtml(card.desc || '') + '">' +
      '<input type="text" class="form-input" placeholder="链接" value="' + Utils.escapeHtml(card.link || '') + '" style="max-width:120px;">' +
      '<button class="article-row__remove" onclick="this.parentElement.remove()">✕</button>' +
    '</div>';
  }

  function addIntroCard() {
    var container = document.getElementById('intro-cards');
    container.insertAdjacentHTML('beforeend', buildIntroCardRow(container.children.length, {}));
  }

  // ==============================
  // 文章列表编辑表单
  // ==============================
  function buildArticlesForm(config) {
    var articles = config.articles || [];

    var html = '<div class="form-group">' +
      '<label class="form-label">文章列表 <span style="font-weight:400;color:var(--color-text-secondary);font-size:12px;">（每条可独立设置显示方式，添加多少显示多少）</span></label>' +
      '<div id="edit-articles-list">' +
        articles.map(function(a, i) { return buildArticleSlotRow(i, a); }).join('') +
      '</div>' +
      '<button class="btn" style="margin-top:8px;" onclick="HomepageConfig.addArticleSlot()">+ 添加文章条目</button>' +
    '</div>';
    return html;
  }

  function buildArticleSlotRow(index, slot) {
    var currentMode = slot.sort || (slot.article_id ? 'manual' : 'latest');

    var modeSelect = '<select class="form-input article-slot-mode" data-index="' + index + '" onchange="HomepageConfig.onSlotModeChange(this)" style="width:auto;min-width:110px;">' +
      '<option value="latest"' + (currentMode === 'latest' ? ' selected' : '') + '>最新发布</option>' +
      '<option value="likes"' + (currentMode === 'likes' ? ' selected' : '') + '>最多点赞</option>' +
      '<option value="views"' + (currentMode === 'views' ? ' selected' : '') + '>最多浏览</option>' +
      '<option value="manual"' + (currentMode === 'manual' ? ' selected' : '') + '>自定义文章</option>' +
    '</select>';

    var articleSelect = '';
    if (currentMode === 'manual') {
      articleSelect = '<select class="form-input article-slot-article" data-index="' + index + '" style="flex:1;">' +
        '<option value="">-- 选择文章 --</option>' +
        articlesList.map(function(a) {
          var label = (a.category_name ? '[' + a.category_name + '] ' : '') + a.title;
          var sel = a.id === slot.article_id ? ' selected' : '';
          return '<option value="' + a.id + '"' + sel + '>' + Utils.escapeHtml(Utils.truncate(label, 50)) + '</option>';
        }).join('') +
      '</select>';
    }

    return '<div class="article-row" data-index="' + index + '" style="display:flex;align-items:center;gap:8px;padding:8px;background:var(--color-bg-hover);border-radius:6px;margin-bottom:8px;">' +
      '<span style="font-size:12px;color:var(--color-text-secondary);min-width:20px;">#' + (index + 1) + '</span>' +
      modeSelect +
      articleSelect +
      '<button class="article-row__remove" onclick="this.parentElement.remove()" title="删除">✕</button>' +
    '</div>';
  }

  function onSlotModeChange(select) {
    var row = select.closest('.article-row');
    var index = select.dataset.index;
    var mode = select.value;

    // 移除旧的文章选择器
    var oldSelect = row.querySelector('.article-slot-article');
    if (oldSelect) oldSelect.remove();

    // 手动模式显示文章选择器
    if (mode === 'manual') {
      var articleSelect = document.createElement('select');
      articleSelect.className = 'form-input article-slot-article';
      articleSelect.dataset.index = index;
      articleSelect.style.cssText = 'flex:1;';
      articleSelect.innerHTML = '<option value="">-- 选择文章 --</option>' +
        articlesList.map(function(a) {
          var label = (a.category_name ? '[' + a.category_name + '] ' : '') + a.title;
          return '<option value="' + a.id + '">' + Utils.escapeHtml(Utils.truncate(label, 50)) + '</option>';
        }).join('');
      select.after(articleSelect);
    }
  }

  function addArticleSlot(type) {
    var container = document.getElementById('edit-articles-list');
    var index = container.children.length;
    if (type === 'custom' || type === 'manual') {
      container.insertAdjacentHTML('beforeend', buildArticleSlotRow(index, { sort: 'manual' }));
    } else {
      container.insertAdjacentHTML('beforeend', buildArticleSlotRow(index, { sort: type || 'latest' }));
    }
  }

  // ==============================
  // 画廊编辑表单
  // ==============================
  function buildGalleryForm(config) {
    var images = config.images || [];

    var html = '<div class="form-group">' +
      '<label class="form-label">图片列表 <span style="font-weight:400;color:var(--color-text-secondary);font-size:12px;">（添加多少张前端就显示多少张）</span></label>' +
      '<div id="gallery-images-list">' +
        images.map(function(img, i) { return buildGalleryImageRow(i, img); }).join('') +
      '</div>' +
      '<button class="btn" style="margin-top:8px;" onclick="HomepageConfig.addGalleryImage()">+ 添加图片</button>' +
    '</div>';
    return html;
  }

  function buildGalleryImageRow(index, img) {
    img = img || {};
    return '<div class="gallery-image-row" style="display:flex;align-items:center;gap:8px;padding:8px;background:var(--color-bg-hover);border-radius:6px;margin-bottom:8px;">' +
      '<span style="font-size:12px;color:var(--color-text-secondary);min-width:20px;">#' + (index + 1) + '</span>' +
      '<input type="text" class="form-input gallery-field" data-field="url" placeholder="图片地址（URL/R2路径/静态路径）" value="' + Utils.escapeHtml(img.url || '') + '" style="flex:1;">' +
      '<input type="text" class="form-input gallery-field" data-field="alt" placeholder="图片描述" value="' + Utils.escapeHtml(img.alt || '') + '" style="width:150px;">' +
      (img.url ? '<img src="' + Utils.escapeHtml(Utils.safeUrl(img.url, '/cdn/images/default/article.webp')) + '" style="width:48px;height:48px;object-fit:cover;border-radius:4px;flex-shrink:0;" alt="" onerror="this.style.display=\'none\'">' : '') +
      '<button class="article-row__remove" onclick="this.parentElement.remove()" title="删除">✕</button>' +
    '</div>';
  }

  function addGalleryImage() {
    var container = document.getElementById('gallery-images-list');
    container.insertAdjacentHTML('beforeend', buildGalleryImageRow(container.children.length, null));
  }

  // ==============================
  // 旅游指南编辑表单
  // ==============================
  function buildTravelForm(config) {
    var cards = config.cards || [];
    var html = '<div class="form-group">' +
      '<label class="form-label">旅游信息卡片</label>' +
      '<div id="travel-cards">' +
        cards.map(function(c, i) { return buildTravelCardRow(i, c); }).join('') +
      '</div>' +
      '<button class="btn" style="margin-top:8px;" onclick="HomepageConfig.addTravelCard()">+ 添加卡片</button>' +
    '</div>';
    return html;
  }

  function buildTravelCardRow(index, card) {
    return '<div class="travel-card-row">' +
      '<input type="text" class="form-input" placeholder="图标" value="' + Utils.escapeHtml(card.icon || '') + '" style="max-width:60px;">' +
      '<input type="text" class="form-input" placeholder="标题" value="' + Utils.escapeHtml(card.title || '') + '">' +
      '<input type="text" class="form-input" placeholder="描述" value="' + Utils.escapeHtml(card.desc || '') + '">' +
      '<button class="article-row__remove" onclick="this.parentElement.remove()">✕</button>' +
    '</div>';
  }

  function addTravelCard() {
    var container = document.getElementById('travel-cards');
    container.insertAdjacentHTML('beforeend', buildTravelCardRow(container.children.length, {}));
  }

  // ==============================
  // 保存编辑
  // ==============================
  async function confirmEdit(id, type) {
    var editingModule = modulesList.find(function(m) { return m.id === id; });
    if (isHomeCopyModule(editingModule)) {
      var copy = {
        home_hero_title: document.getElementById('edit-home-title').value.trim(),
        home_hero_subtitle: document.getElementById('edit-home-subtitle').value.trim(),
        home_intro: document.getElementById('edit-home-intro').value.trim()
      };
      if (!copy.home_hero_title) { Toast.warning('请输入首页主标题'); return false; }
      if (!copy.home_hero_subtitle) { Toast.warning('请输入首页副标题'); return false; }
      if (!copy.home_intro) { Toast.warning('请输入首页村庄简介'); return false; }
      var moduleTitle = document.getElementById('edit-module-title').value.trim();
      if (!moduleTitle) { Toast.warning('请输入模块标题'); return false; }
      try {
        // homeCopy 三项写 site_config；模块标题写 home_modules#2.title（卡片模块标题可改）；
        // 不传模块副标题/介绍文字，服务端也不会改历史文案字段。
        var copyResult = await API.put('/admin/home-modules/' + id, {
          title: moduleTitle,
          homeCopy: copy,
          config: { cards: collectIntroCards() }
        });
        if (copyResult.success) {
          homeCopy = copy;
          Toast.success('首页文案已更新，前台刷新即生效');
          await loadModules();
        } else {
          Toast.error(copyResult.message || '保存失败');
          return false;
        }
      } catch (e) {
        Toast.error('保存失败：' + e.message);
        return false;
      }
      return;
    }
    var title = document.getElementById('edit-title').value.trim();
    var subtitle = document.getElementById('edit-subtitle').value.trim();
    if (!title) { Toast.warning('请输入模块标题'); return false; }

    var existingModule = modulesList.find(function(m) { return m.id === id; });
    // 保留未识别的 config 键，只覆盖本表单管理的键
    var config = {};
    if (existingModule && existingModule.config) {
      Object.keys(existingModule.config).forEach(function(k) { config[k] = existingModule.config[k]; });
    }

    switch (type) {
      case 'banner':
        // 轮播图需要先保存轮播图的增删改，再保存模块标题
        var bannerSaved = await saveBannerConfig();
        if (!bannerSaved) return false;
        /* config 已保留原模块配置 */
        break;

      case 'intro':
        config.description = document.getElementById('edit-intro-desc').value;
        config.cards = collectIntroCards();
        break;

      case 'articles': {
        var slotRows = document.querySelectorAll('#edit-articles-list .article-row');
        var manualMissing = false;
        slotRows.forEach(function(row) {
          var ms = row.querySelector('.article-slot-mode');
          var as = row.querySelector('.article-slot-article');
          if (ms && ms.value === 'manual' && !(as && as.value)) manualMissing = true;
        });
        if (manualMissing) { Toast.warning('手动文章条目必须选择一篇文章'); return false; }
        config.articles = [];
        slotRows.forEach(function(row) {
          var modeSelect = row.querySelector('.article-slot-mode');
          var articleSelect = row.querySelector('.article-slot-article');
          var mode = modeSelect ? modeSelect.value : 'latest';
          if (mode === 'manual' && articleSelect && articleSelect.value) {
            config.articles.push({ sort: 'manual', article_id: parseInt(articleSelect.value) });
          } else {
            config.articles.push({ sort: mode });
          }
        });
        // 兼容旧格式：设置 mode 和 count
        config.mode = 'auto_latest';
        config.count = config.articles.length;
        break;
      }

      case 'gallery':
        config.images = [];
        document.querySelectorAll('#gallery-images-list .gallery-image-row').forEach(function(row) {
          var urlInput = row.querySelector('.gallery-field[data-field="url"]');
          var altInput = row.querySelector('.gallery-field[data-field="alt"]');
          var url = urlInput ? urlInput.value.trim() : '';
          var alt = altInput ? altInput.value.trim() : '';
          if (url) {
            config.images.push({ url: url, alt: alt });
          }
        });
        break;

      case 'travel':
        config.cards = [];
        document.querySelectorAll('#travel-cards .travel-card-row').forEach(function(row) {
          var inputs = row.querySelectorAll('input');
          config.cards.push({
            icon: inputs[0].value.trim(),
            title: inputs[1].value.trim(),
            desc: inputs[2].value.trim()
          });
        });
        break;

      case 'custom':
        config.content = document.getElementById('edit-custom-content').value;
        break;
    }

    try {
      var result = await API.put('/admin/home-modules/' + id, {
        title: title, subtitle: subtitle || null, config: config
      });
      if (result.success) {
        Toast.success('模块已更新');
        await loadModules();
      } else {
        Toast.error(result.message || '保存失败');
        return false;
      }
    } catch (e) {
      Toast.error('保存失败：' + e.message);
      return false;
    }
  }

  window.HomepageConfig = {
    showAddModal: showAddModal,
    selectType: selectType,
    closeModal: closeModal,
    confirmAdd: confirmAdd,
    editModule: editModule,
    toggleStatus: toggleStatus,
    deleteModule: deleteModule,
    addIntroCard: addIntroCard,
    addArticleSlot: addArticleSlot,
    onSlotModeChange: onSlotModeChange,
    addGalleryImage: addGalleryImage,
    addTravelCard: addTravelCard,
    addBannerItem: addBannerItem,
    moveBannerRow: moveBannerRow,
    moveModule: moveModule,
    confirmEdit: confirmEdit
  };

  document.addEventListener('DOMContentLoaded', init);
})();
