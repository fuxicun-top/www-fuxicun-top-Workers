// ========================================
// 文件说明：用户中心面板布局组件
// 文件路径：js/components/user-panel.js
// ========================================

var UserPanel = (function() {
  'use strict';

  var menuItems = [
    { group: '个人中心', items: [
      { icon: '👤', text: '个人资料', href: '/user/profile.html' },
      { icon: '🔑', text: '修改密码', href: '/user/password.html' }
    ]},
    { group: '内容管理', items: [
      { icon: '📝', text: '我的文章', href: '/user/articles.html' },
      { icon: '✏️', text: '发表文章', href: '/user/publish.html' },
      { icon: '💬', text: '我的评论', href: '/user/comments.html' }
    ]}
  ];

  function init() {
    if (!Auth.isLoggedIn()) {
      window.location.href = '/login.html?redirect=' + encodeURIComponent(window.location.pathname);
      return false;
    }

    renderLayout();
    setActiveMenu();
    return true;
  }

  function renderLayout() {
    var user = Auth.getUser();
    var avatarSrc = user && user.avatar;

    var sidebar = document.getElementById('user-panel-sidebar');
    if (!sidebar) return;

    var html = '<div class="user-panel-logo">' +
      '<img src="/images/logo/logo-icon.svg" alt="" style="width:28px;height:28px;border-radius:50%;">' +
      '<span>用户中心</span>' +
    '</div>';
    html += '<nav class="user-panel-menu">';

    menuItems.forEach(function(group) {
      html += '<div class="user-panel-menu__title">' + group.group + '</div>';
      group.items.forEach(function(item) {
        html += '<a href="' + item.href + '" class="user-panel-menu__item" data-href="' + item.href + '">' +
          '<span class="user-panel-menu__icon">' + item.icon + '</span>' +
          '<span class="user-panel-menu__text">' + item.text + '</span>' +
        '</a>';
      });
    });

    html += '</nav>';
    html += '<a href="/" class="user-panel-front-link" title="打开前台首页">🌐<span>访问前台首页</span></a>';
    html += '<div class="user-panel-footer">福溪村用户中心</div>';
    sidebar.innerHTML = html;

    // 顶部栏
    var header = document.getElementById('user-panel-header');
    if (header) {
      header.innerHTML = '<div class="user-panel-header__left">' +
        '<button class="user-panel-header__toggle" onclick="UserPanel.toggleSidebar()">☰</button>' +
        '<span class="user-panel-header__breadcrumb" id="user-panel-breadcrumb"></span>' +
      '</div>' +
      '<div class="user-panel-header__right">' +
        '<a href="/" class="user-panel-header__front-link" title="打开前台首页"><span class="front-link__long">🌐 访问前台</span><span class="front-link__short">首页</span></a>' +
        '<div class="user-panel-user">' +
'<span class="panel-user-menu">' +          '<button type="button" class="panel-avatar-btn" title="账号菜单" aria-label="账号菜单" aria-haspopup="menu" onclick="event.stopPropagation();this.parentNode.classList.toggle(\'is-open\')">' + Utils.avatarHtml(avatarSrc, 'user-panel-user__avatar') + '</button>' +          '<span class="panel-user-dropdown" role="menu">' +            '<a href="/user/profile.html" role="menuitem">个人资料</a>' +            ((user && (user.role === 'admin' || user.role === 'editor')) ? '<a href="/admin/index.html" role="menuitem">后台管理</a>' : '') +            '<button type="button" role="menuitem" onclick="Auth.logout()">退出登录</button>' +          '</span>' +        '</span>' +
          '<span class="user-panel-user__name">' + Utils.escapeHtml(user ? (user.display_name || user.username) : '') + '</span>' +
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
    document.querySelectorAll('.user-panel-menu__item').forEach(function(item) {
      var href = item.getAttribute('data-href');
      item.classList.toggle('user-panel-menu__item--active', path === href || path.startsWith(href.replace('.html', '')));
    });

    var breadcrumb = document.getElementById('user-panel-breadcrumb');
    if (breadcrumb) {
      var activeItem = document.querySelector('.user-panel-menu__item--active .user-panel-menu__text');
      if (activeItem) {
        breadcrumb.textContent = activeItem.textContent;
      }
    }
  }

  function closeMobileSidebar() {
    var sidebar = document.getElementById('user-panel-sidebar');
    if (sidebar) sidebar.classList.remove('user-panel-sidebar--mobile-open');
    var overlay = document.querySelector('.user-panel-overlay');
    if (overlay) overlay.classList.remove('is-visible');
  }

  function toggleSidebar() {
    var sidebar = document.getElementById('user-panel-sidebar');
    if (!sidebar) return;
    if (window.innerWidth <= 768) {
      // 手机：抽屉 + 遮罩，不动桌面折叠状态
      sidebar.classList.remove('user-panel-sidebar--collapsed');
      var open = sidebar.classList.toggle('user-panel-sidebar--mobile-open');
      var overlay = document.querySelector('.user-panel-overlay');
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.className = 'admin-sidebar-overlay user-panel-overlay';
        overlay.addEventListener('click', closeMobileSidebar);
        document.body.appendChild(overlay);
      }
      overlay.classList.toggle('is-visible', open);
    } else {
      // 桌面：只折叠/展开，不开抽屉
      closeMobileSidebar();
      sidebar.classList.toggle('user-panel-sidebar--collapsed');
    }
  }

  // 点菜单关闭抽屉；跨断点清理另一套状态
  document.addEventListener('click', function(e) {
    if (e.target.closest && e.target.closest('.user-panel-menu__item')) closeMobileSidebar();
  });
  window.addEventListener('resize', function() {
    if (window.innerWidth > 768) closeMobileSidebar();
  });

  return {
    init: init,
    toggleSidebar: toggleSidebar
  };
})();
