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
      { icon: '🎠', text: '轮播图管理', href: '/admin/banners.html' }
    ]},
    { group: '网站设置', items: [
      { icon: '🏠', text: '首页配置', href: '/admin/homepage.html' },
      { icon: '📝', text: '页面文章', href: '/admin/page-articles.html' },
      { icon: '🧭', text: '导航管理', href: '/admin/nav.html' },
      { icon: '📄', text: '页面管理', href: '/admin/pages.html' },
      { icon: '⚙️', text: '网站设置', href: '/admin/settings.html' }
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
    return true;
  }

  function renderLayout() {
    var user = Auth.getUser();
    var initial = Utils.escapeHtml(user ? (user.display_name || user.username || 'A').charAt(0).toUpperCase() : 'A');
    var isAdmin = user && user.role === 'admin';

    var sidebar = document.getElementById('admin-sidebar');
    if (!sidebar) return;

    // editor 角色隐藏管理员专属菜单项
    var menuItemsFiltered = menuItems.map(function(group) {
      var filteredItems = group.items.filter(function(item) {
        if (!isAdmin) {
          // editor 无法访问的菜单
          var adminOnly = ['/admin/settings.html', '/admin/homepage.html', '/admin/nav.html', '/admin/pages.html', '/admin/database.html', '/admin/page-articles.html', '/admin/users.html'];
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
        '<a href="/" target="_blank" class="admin-header__front-link">访问前台</a>' +
        '<div class="admin-user">' +
          '<div class="admin-user__avatar">' + initial + '</div>' +
          '<span class="admin-user__name">' + Utils.escapeHtml(user ? (user.display_name || user.username) : '') + '</span>' +
        '</div>' +
        '<button type="button" class="admin-header__logout" onclick="Auth.logout()">退出</button>' +
      '</div>';
    }
  }

  function setActiveMenu() {
    var path = window.location.pathname;
    document.querySelectorAll('.menu-item').forEach(function(item) {
      var href = item.getAttribute('data-href');
      item.classList.toggle('menu-item--active', path === href || path.startsWith(href.replace('.html', '')));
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

  return {
    init: init,
    toggleSidebar: toggleSidebar,
    closeMobileSidebar: closeMobileSidebar
  };
})();
