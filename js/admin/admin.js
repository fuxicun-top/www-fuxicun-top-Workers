// ========================================
// 文件说明：后台公共脚本
// 文件路径：js/admin/admin.js
// ========================================

var Admin = (function() {
  'use strict';

  var menuItems = [
    { group: '概览', items: [
      { icon: '📊', text: '仪表盘', href: '/admin/index.html' }
    ]},
    { group: '内容管理', items: [
      { icon: '📝', text: '文章管理', href: '/admin/articles.html' },
      { icon: '📁', text: '分类管理', href: '/admin/categories.html' },
      { icon: '💬', text: '评论管理', href: '/admin/comments.html' },
      { icon: '🖼️', text: '媒体库', href: '/admin/media.html' },
      { icon: '🎠', text: '轮播图管理', href: '/admin/banners.html' },
      { icon: '🌄', text: '画廊设置', href: '/admin/gallery.html' }
    ]},
    { group: '网站设置', items: [
      { icon: '🏠', text: '首页配置', href: '/admin/homepage.html' },
      { icon: '📝', text: '页面文章', href: '/admin/page-articles.html' },
      { icon: '🧭', text: '导航管理', href: '/admin/nav.html' },
      { icon: '📄', text: '页面管理', href: '/admin/pages.html' },
      { icon: '⚙️', text: '网站设置', href: '/admin/settings.html' },
      { icon: '🧩', text: '网站内容管理', href: '/admin/site-content.html' }
    ]},
    { group: 'API文档', items: [
      { icon: '🧾', text: 'API文档内容管理', href: '/admin/api-docs-manage.html' },
      { icon: '📖', text: 'API 管理员文档', href: '/admin/api-docs.html' },
      { icon: '🗝️', text: 'API 密钥管理', href: '/admin/api-keys.html' }
    ]},
    { group: '系统', items: [
      { icon: '👥', text: '用户管理', href: '/admin/users.html' },
      { icon: '🔑', text: '重置用户密码', href: '/admin/reset-password.html' },
      { icon: '💾', text: '数据库管理', href: '/admin/database.html' },
      { icon: '📋', text: '操作日志', href: '/admin/logs.html' }
    ]}
  ];

  function init() {
    // 权限校验：editor 和 admin 均可访问后台
    if (!Auth.isLoggedIn()) {
      window.location.href = '/login.html?redirect=' + encodeURIComponent(window.location.pathname);
      return false;
    }

    if (!Auth.isEditor()) {
      Toast.error('无权访问后台');
      setTimeout(function() { window.location.href = '/'; }, 1000);
      return false;
    }

    renderLayout();
    setActiveMenu();
    initSidebar();
    Auth.updateUI();
    enhanceToolbar();
    initTableCardLabels();

    // editor 直达管理员专属页面：明确「无权限」提示，而不是加载失败
    var user = Auth.getUser();
    var adminOnlyPages = ['/admin/settings.html', '/admin/homepage.html', '/admin/nav.html',
      '/admin/pages.html', '/admin/database.html', '/admin/page-articles.html', '/admin/gallery.html', '/admin/api-keys.html', '/admin/api-docs.html', '/admin/api-docs-manage.html', '/admin/site-content.html'];
    if ((!user || user.role !== 'admin') && adminOnlyPages.indexOf(window.location.pathname) !== -1) {
      var main = document.querySelector('.admin-content');
      if (main) {
        main.innerHTML = '<div style="max-width:560px;margin:60px auto;text-align:center;padding:40px 24px;' +
          'background:var(--color-bg-card,#fff);border-radius:12px;box-shadow:var(--shadow-sm);">' +
          '<div style="font-size:44px;margin-bottom:12px;">🔒</div>' +
          '<h2 style="font-size:20px;font-weight:600;margin-bottom:10px;">无权限访问此页面</h2>' +
          '<p style="color:var(--color-text-secondary);font-size:14px;line-height:1.7;">' +
          '当前账号是「编辑者」，此页面仅管理员可访问。如需处理此页事务，请联系管理员。</p>' +
          '<p style="margin-top:20px;"><a href="/admin/index.html" class="btn btn-primary">返回仪表盘</a></p></div>';
      }
      return false;
    }
    return true;
  }

  // 列表页工具栏：刷新按钮 + 本页加载时间；全选注明仅本页；admin-only 元素按角色隐藏
  function enhanceToolbar() {
    var user = Auth.getUser();
    var isAdmin = user && user.role === 'admin';
    if (!isAdmin) {
      document.querySelectorAll('[data-admin-only]').forEach(function(el) { el.style.display = 'none'; });
    }
    var selectAll = document.getElementById('select-all');
    if (selectAll) {
      selectAll.title = '全选本页（仅当前页）';
      selectAll.setAttribute('aria-label', '全选本页');
      var th = selectAll.closest ? selectAll.closest('th') : null;
      if (th && !th.querySelector('.select-all-note')) {
        var note = document.createElement('span');
        note.className = 'select-all-note';
        note.style.cssText = 'font-size:11px;color:var(--color-text-secondary);margin-left:2px;white-space:nowrap;';
        note.textContent = '本页';
        th.appendChild(note);
      }
    }
    var right = document.querySelector('.admin-toolbar__right');
    if (right && !document.getElementById('admin-refresh-btn')) {
      var now = new Date();
      var hh = String(now.getHours()).padStart(2, '0');
      var mm = String(now.getMinutes()).padStart(2, '0');
      var ss = String(now.getSeconds()).padStart(2, '0');
      var wrap = document.createElement('span');
      wrap.style.cssText = 'display:inline-flex;align-items:center;gap:8px;margin-right:8px;';
      wrap.innerHTML = '<span style="font-size:12px;color:var(--color-text-secondary);white-space:nowrap;">更新于 ' +
        hh + ':' + mm + ':' + ss + '</span>' +
        '<button type="button" class="btn btn-outline btn-sm" id="admin-refresh-btn" title="重新加载本页数据">↻ 刷新</button>';
      right.insertBefore(wrap, right.firstChild);
      document.getElementById('admin-refresh-btn').onclick = async function() {
        if (window.__unsavedContent) {
          var okRefresh = await Utils.confirmActionPromise({
            title: '刷新页面',
            message: '当前页面有未保存的内容，刷新将丢失，确定刷新吗？',
            confirmText: '确定刷新',
            danger: true,
            key: 'admin-refresh-confirm'
          });
          if (!okRefresh) return;
        }
        window.location.reload();
      };
    }
  }

  function renderLayout() {
    var user = Auth.getUser();
    var avatarSrc = user && user.avatar;
    var isAdmin = user && user.role === 'admin';

    var sidebar = document.getElementById('admin-sidebar');
    if (!sidebar) return;

    // editor 角色隐藏管理员专属菜单项
    var menuItemsFiltered = menuItems.map(function(group) {
      var filteredItems = group.items.filter(function(item) {
        if (!isAdmin) {
          // editor 无法访问的菜单
          var adminOnly = ['/admin/settings.html', '/admin/homepage.html', '/admin/nav.html', '/admin/pages.html', '/admin/database.html', '/admin/page-articles.html','/admin/gallery.html','/admin/api-keys.html','/admin/api-docs.html','/admin/api-docs-manage.html','/admin/site-content.html'];
          return adminOnly.indexOf(item.href) === -1;
        }
        return true;
      });
      if (filteredItems.length === 0) return null;
      return { group: group.group, items: filteredItems };
    }).filter(Boolean);

    var html = '<div class="sidebar-logo"><a href="/admin/index.html" style="color:#fff;text-decoration:none;">福溪村后台</a></div>';
    html += '<nav class="sidebar-menu">';

    menuItemsFiltered.forEach(function(group) {
      html += '<div class="menu-group__title">' + group.group + '</div>';
      group.items.forEach(function(item) {
        html += '<a href="' + item.href + '" class="menu-item" data-href="' + item.href + '">' +
          '<span class="menu-item__icon">' + item.icon + '</span>' +
          '<span class="menu-item__text">' + item.text + '</span>' +
        '</a>';
      });
    });

    html += '</nav>';
    html += '<a href="/" target="_blank" rel="noopener noreferrer" class="sidebar-front-link" title="打开前台首页">🌐<span>访问前台</span></a>';
    html += '<div class="sidebar-footer">福溪村管理系统 v1.0</div>';
    sidebar.innerHTML = html;

    // 顶部栏
    var header = document.getElementById('admin-header');
    if (header) {
      header.innerHTML = '<div class="admin-header__left">' +
        '<button type="button" class="admin-header__toggle" id="admin-sidebar-toggle" aria-label="打开或收起菜单" aria-expanded="false" onclick="Admin.toggleSidebar()">☰</button>' +
        '<span class="admin-header__breadcrumb" id="admin-breadcrumb"></span>' +
      '</div>' +
      '<div class="admin-header__right">' +
        '<div class="admin-user">' +
'<span class="panel-user-menu">' +          '<button type="button" class="panel-avatar-btn" title="账号菜单" aria-label="账号菜单" aria-haspopup="menu" onclick="event.stopPropagation();this.parentNode.classList.toggle(\'is-open\')">' + Utils.avatarHtml(avatarSrc, 'admin-user__avatar') + '</button>' +          '<span class="panel-user-dropdown" role="menu">' +            '<a href="/user/profile.html" role="menuitem">个人中心</a>' +            '<a href="/admin/index.html" role="menuitem">后台管理</a>' +            '<button type="button" role="menuitem" onclick="Auth.logout()">退出登录</button>' +          '</span>' +        '</span>' +
          '<span class="admin-role-badge" title="当前账号角色" style="font-size:11px;padding:2px 8px;border-radius:10px;white-space:nowrap;' +
            (isAdmin ? 'background:#fff3e0;color:#e65100;' : 'background:#e3f2fd;color:#1565c0;') + '">' +
            (isAdmin ? '管理员' : '编辑者') + '</span>' +
        '</div>' +
      '</div>';
    }
  }

  document.addEventListener('click', function(e) {
    if (!e.target.closest || !e.target.closest('.panel-user-menu')) {
      document.querySelectorAll('.panel-user-menu.is-open').forEach(function(m) { m.classList.remove('is-open'); });
    }
  });

  function setActiveMenu() {
    var path = window.location.pathname;
    if (path.slice(-5) !== '.html') path = path.replace(/\/$/, '') + '.html';
    // 子页面归属父菜单；其余精确匹配，避免 /admin/api-docs-manage.html 同时点亮 api-docs
    var aliases = { '/admin/article-edit.html': '/admin/articles.html' };
    var activePath = aliases[path] || path;
    document.querySelectorAll('.menu-item').forEach(function(item) {
      var href = item.getAttribute('data-href');
      item.classList.toggle('menu-item--active', activePath === href);
    });

    // 设置面包屑
    var breadcrumb = document.getElementById('admin-breadcrumb');
    if (breadcrumb) {
      var activeItem = document.querySelector('.menu-item--active .menu-item__text');
      if (activeItem) {
        breadcrumb.textContent = activeItem.textContent;
      }
    }
  }

  // ---- 侧边栏：桌面折叠 / 移动抽屉，两套状态互不混用 ----
  var MOBILE_MAX = 768;
  var overlay = null;

  function isMobile() {
    return window.innerWidth <= MOBILE_MAX;
  }

  function ensureOverlay() {
    if (overlay && document.body.contains(overlay)) return overlay;
    overlay = document.createElement('div');
    overlay.className = 'admin-sidebar-overlay panel-sidebar-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.addEventListener('click', closeMobileSidebar);
    document.body.appendChild(overlay);
    return overlay;
  }

  function syncToggleAria(expanded) {
    var toggle = document.getElementById('admin-sidebar-toggle');
    if (toggle) toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  }

  function openMobileSidebar() {
    var sidebar = document.getElementById('admin-sidebar');
    if (!sidebar) return;
    sidebar.classList.remove('admin-sidebar--collapsed');
    sidebar.classList.add('admin-sidebar--mobile-open');
    ensureOverlay().classList.add('is-visible');
    document.body.classList.add('panel-sidebar-open');
    syncToggleAria(true);
  }

  function closeMobileSidebar() {
    var sidebar = document.getElementById('admin-sidebar');
    if (sidebar) sidebar.classList.remove('admin-sidebar--mobile-open');
    if (overlay) overlay.classList.remove('is-visible');
    document.body.classList.remove('panel-sidebar-open');
    syncToggleAria(false);
  }

  function initSidebar() {
    var sidebar = document.getElementById('admin-sidebar');
    if (!sidebar) return;
    ensureOverlay();

    // 桌面端恢复上次折叠状态
    if (!isMobile()) {
      try {
        if (window.localStorage.getItem('admin-sidebar-collapsed') === '1') {
          sidebar.classList.add('admin-sidebar--collapsed');
          syncToggleAria(true);
        }
      } catch (e) { /* localStorage 不可用时忽略 */ }
    }

    // 点菜单链接关闭移动抽屉
    sidebar.addEventListener('click', function(e) {
      var link = e.target.closest ? e.target.closest('a.menu-item, .sidebar-logo a') : null;
      if (link && isMobile()) closeMobileSidebar();
    });

    // Esc 关闭抽屉
    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') closeMobileSidebar();
    });

    // 跨断点时清理另一套状态，避免残留遮罩/折叠
    var wasMobile = isMobile();
    window.addEventListener('resize', function() {
      var nowMobile = isMobile();
      if (nowMobile === wasMobile) return;
      wasMobile = nowMobile;
      if (nowMobile) {
        sidebar.classList.remove('admin-sidebar--collapsed');
      } else {
        closeMobileSidebar();
      }
    });
  }

  function toggleSidebar() {
    var sidebar = document.getElementById('admin-sidebar');
    if (!sidebar) return;
    if (isMobile()) {
      // 移动端：只切抽屉，不碰桌面折叠类
      if (sidebar.classList.contains('admin-sidebar--mobile-open')) {
        closeMobileSidebar();
      } else {
        openMobileSidebar();
      }
    } else {
      // 桌面端：只切折叠，不碰移动抽屉类
      closeMobileSidebar();
      var collapsed = sidebar.classList.toggle('admin-sidebar--collapsed');
      syncToggleAria(collapsed);
      try {
        window.localStorage.setItem('admin-sidebar-collapsed', collapsed ? '1' : '0');
      } catch (e) { /* localStorage 不可用时忽略 */ }
    }
  }

  // 窄屏表格卡片化：按表头给每个单元格补 data-label，CSS 据此排「字段名：内容」。
  // 只写属性不改结构；MutationObserver 监听行渲染（分页/筛选/删除后重渲染自动补）。
  function labelTableCards(root) {
    var tables = (root || document).querySelectorAll('.data-table, .simple-table');
    tables.forEach(function(table) {
      var heads = table.querySelectorAll('thead th');
      if (!heads.length) return;
      var labels = [];
      heads.forEach(function(th) {
        // 表头含全选框时 textContent 带「本页」注记，归一为空标签（CSS 另显「选择」）
        var text = (th.textContent || '').replace(/\s+/g, ' ').trim();
        labels.push(th.querySelector('input[type="checkbox"]') ? '' : text);
      });
      table.querySelectorAll('tbody tr').forEach(function(tr) {
        var cells = tr.children;
        for (var i = 0; i < cells.length; i++) {
          var td = cells[i];
          if (td.tagName !== 'TD' || td.hasAttribute('colspan')) continue;
          var label = labels[i] || '';
          if (td.getAttribute('data-label') !== label) td.setAttribute('data-label', label);
        }
      });
    });
  }

  function initTableCardLabels() {
    labelTableCards(document);
    if (typeof MutationObserver === 'undefined') return;
    var scheduled = false;
    var observer = new MutationObserver(function() {
      if (scheduled) return;
      scheduled = true;
      var run = function() { scheduled = false; labelTableCards(document); };
      if (window.requestAnimationFrame) window.requestAnimationFrame(run);
      else setTimeout(run, 16);
    });
    // 只看子节点增删（行渲染），属性变化不触发，避免自循环
    observer.observe(document.body, { childList: true, subtree: true });
  }

  return {
    init: init,
    toggleSidebar: toggleSidebar,
    closeMobileSidebar: closeMobileSidebar,
    labelTableCards: labelTableCards
  };
})();
