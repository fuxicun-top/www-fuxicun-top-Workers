// ========================================
// 文件说明：用户认证
// 文件路径：js/common/auth.js
// ========================================

var Auth = (function() {
  'use strict';

  function getUser() {
    try {
      var user = Storage.get('user');
      return user ? JSON.parse(user) : null;
    } catch (e) {
      return null;
    }
  }

  function isLoggedIn() {
    return !!Storage.get('token');
  }

  function isAdmin() {
    var user = getUser();
    return user && user.role === 'admin';
  }

  function isEditor() {
    var user = getUser();
    return user && (user.role === 'editor' || user.role === 'admin');
  }

  function logout() {
    API.post('/auth/logout').catch(function() {});
    Storage.remove('token');
    Storage.remove('user');
    window.location.href = '/login.html';
  }

  function requireAuth() {
    if (!isLoggedIn()) {
      window.location.href = '/login.html?redirect=' + encodeURIComponent(window.location.pathname);
      return false;
    }
    return true;
  }

  function requireAdmin() {
    if (!isAdmin()) {
      window.location.href = '/';
      return false;
    }
    return true;
  }

  function updateUI() {
    var user = getUser();
    var loggedIn = isLoggedIn();
    var authElements = document.querySelectorAll('[data-auth]');
    authElements.forEach(function(el) {
      var auth = el.getAttribute('data-auth');
      if (auth === 'logged-in') {
        el.style.display = loggedIn ? '' : 'none';
      } else if (auth === 'logged-out') {
        el.style.display = loggedIn ? 'none' : '';
      } else if (auth === 'admin') {
        el.style.display = isAdmin() ? '' : 'none';
      }
    });

    if (user) {
      var displayName = user.display_name || user.username;
      var usernameEls = document.querySelectorAll('[data-username]');
      usernameEls.forEach(function(el) { el.textContent = displayName; });

      var avatarEls = document.querySelectorAll('[data-avatar]');
      avatarEls.forEach(function(el) {
        if (user.avatar) {
          el.onload = function() { el.classList.add('is-loaded'); };
          el.onerror = function() { el.remove(); };
          el.src = user.avatar;
          if (el.complete && el.naturalWidth > 0) el.classList.add('is-loaded');
        }
      });
    }
  }

  /**
   * 获取当前登录 token
   * @returns {string|null}
   */
  function getToken() {
    return Storage.get('token');
  }

  return {
    getUser: getUser,
    isLoggedIn: isLoggedIn,
    isAdmin: isAdmin,
    isEditor: isEditor,
    getToken: getToken,
    logout: logout,
    requireAuth: requireAuth,
    requireAdmin: requireAdmin,
    updateUI: updateUI
  };
})();
