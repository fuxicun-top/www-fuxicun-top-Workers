// ========================================
// 文件说明：Turnstile 人机验证统一组件（登录/注册/找回密码共用）
// 文件路径：js/components/turnstile.js
// 渲染链路与正式站一致：隐式渲染（.cf-turnstile + data-callback），
// api.js 在 head 提前 async 加载；组件只负责占位提示监听、
// 提交按钮门控、超时/失败重试，不参与首屏渲染，避免显式渲染竞态。
// ========================================

window.TurnstileBox = (function() {
  'use strict';

  var LOAD_TIMEOUT_MS = 15000;
  var VERIFY_TIMEOUT_MS = 30000;
  var container = null;
  var submitBtn = null;
  var token = '';
  var timer = null;
  var pollTimer = null;
  var autoRetried = false;

  function isLocalDev() {
    var h = window.location.hostname;
    return h === 'localhost' || h === '127.0.0.1' ||
      /^192\.168\.\d+\.\d+$/.test(h) ||
      /^10\.\d+\.\d+\.\d+$/.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h);
  }

  function siteKey() {
    var el = container ? container.querySelector('.cf-turnstile') : null;
    if (el && el.getAttribute('data-sitekey')) return el.getAttribute('data-sitekey');
    if (window.CONFIG && CONFIG.TURNSTILE_SITE_KEY) return CONFIG.TURNSTILE_SITE_KEY;
    return '';
  }

  // 提交按钮状态：验证未通过前禁用并说明原因，避免点了没反应/被后端拒绝
  function syncButton() {
    if (!submitBtn) return;
    if (isLocalDev() || token) {
      submitBtn.disabled = false;
      submitBtn.removeAttribute('title');
    } else {
      submitBtn.disabled = true;
      submitBtn.title = '请先完成人机验证';
    }
  }

  function setToken(t) {
    token = t || '';
    window._turnstileToken = token || null;
    syncButton();
  }

  function placeholder() {
    return container ? container.querySelector('.turnstile-loading') : null;
  }

  function hidePlaceholder() {
    var p = placeholder();
    if (p) p.style.display = 'none';
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  // CF 卡片一出现即算 shown（不等打钩）：widget 容器有任何子节点
  // （iframe/隐藏 input）或已有高度，都说明官方卡片已插入
  function widgetShown() {
    if (!container) return false;
    if (container.querySelector('iframe')) return true;
    var w = container.querySelector('.cf-turnstile');
    return !!(w && (w.children.length || w.offsetHeight > 0));
  }

  // 验证框 iframe 一出现就撤占位：先立即检查，再观察 + 轮询兜底，
  // 避免占位与验证框同屏转圈。
  function watchWidget() {
    if (widgetShown()) { hidePlaceholder(); return; }
    if (window.MutationObserver && container) {
      var obs = new MutationObserver(function() {
        if (widgetShown()) { hidePlaceholder(); obs.disconnect(); }
      });
      obs.observe(container, { childList: true, subtree: true });
    }
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(function() {
      if (widgetShown()) hidePlaceholder();
    }, 50);
  }

  function showError(message) {
    clearTimeout(timer);
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (!container) return;
    container.innerHTML =
      '<div class="turnstile-error">' +
        '<span class="turnstile-error__text">' + message + '</span>' +
        '<button type="button" class="turnstile-retry" id="turnstile-retry-btn">重新加载验证</button>' +
      '</div>';
    document.getElementById('turnstile-retry-btn').onclick = function() {
      autoRetried = false;
      retry();
    };
  }

  function startTimeout() {
    clearTimeout(timer);
    timer = setTimeout(function() {
      if (token) return;
      if (!widgetShown()) {
        showError('人机验证加载超时，请检查网络后重试');
      } else {
        // 验证框已出现但迟迟不出结果，再给一段时间，仍无 token 才提示重试
        timer = setTimeout(function() {
          if (!token) showError('人机验证超时，请重试');
        }, VERIFY_TIMEOUT_MS - LOAD_TIMEOUT_MS);
      }
    }, LOAD_TIMEOUT_MS);
  }

  // 重试/重置时重建 widget：api.js 已就绪则显式渲染新元素（动态元素
  // 不会被隐式扫描），未就绪则重新拉取 api.js，由其隐式扫描渲染。
  function rebuild() {
    var key = siteKey();
    setToken('');
    container.innerHTML =
      '<div class="turnstile-loading"><span class="turnstile-spinner"></span>人机验证加载中…</div>' +
      '<div class="cf-turnstile"></div>';
    startTimeout();
    watchWidget();
    var el = container.querySelector('.cf-turnstile');
    if (window.turnstile && turnstile.render) {
      try {
        turnstile.render(el, {
          sitekey: key,
          callback: onCallback,
          'error-callback': onErrorCallback,
          'expired-callback': onExpiredCallback
        });
        return;
      } catch (e) { /* 落到重新拉取 api.js */ }
    }
    el.setAttribute('data-sitekey', key);
    el.setAttribute('data-callback', 'turnstileCallback');
    el.setAttribute('data-error-callback', 'turnstileErrorCallback');
    el.setAttribute('data-expired-callback', 'turnstileExpiredCallback');
    var s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
    s.async = true;
    s.defer = true;
    s.onerror = function() { showError('人机验证加载失败，请检查网络后重试'); };
    document.head.appendChild(s);
  }

  function retry() {
    if (!container) return;
    rebuild();
  }

  function onCallback(t) {
    hidePlaceholder();
    clearTimeout(timer);
    setToken(t);
  }

  function onErrorCallback(code) {
    if (window.console) console.warn('[turnstile] error-callback', code);
    if (!autoRetried) {
      autoRetried = true;
      setTimeout(retry, 1000);
    } else {
      showError('人机验证加载失败，请重试');
    }
  }

  function onExpiredCallback() {
    setToken('');
    if (window.Toast) Toast.warning('验证已过期，请重新验证');
  }

  // api.js 脚本本身加载失败（网络/被拦截）：立即提示重试，不干等超时
  function apiError() {
    if (!container || token || widgetShown()) return;
    showError('人机验证加载失败，请检查网络后重试');
  }

  function init() {
    container = document.getElementById('turnstile-container');
    if (!container) return;
    var btnId = container.getAttribute('data-submit-btn');
    if (btnId) submitBtn = document.getElementById(btnId);

    if (isLocalDev()) {
      container.style.display = 'none';
      syncButton();
      return;
    }

    // 组件加载前验证已完成（head 内联回调暂存的 token）
    if (window.__turnstilePendingToken) {
      onCallback(window.__turnstilePendingToken);
      return;
    }
    syncButton();
    if (window.__turnstileApiError) { apiError(); return; }
    startTimeout();
    watchWidget();
  }

  // 脚本在 body 末尾、容器已解析：立即初始化监听占位，不等 DOMContentLoaded
  // （手机上其他脚本拖慢 DCL 时，占位会与验证框同屏）；CSS :has 为第一道保险
  if (document.readyState === 'loading' && !document.getElementById('turnstile-container')) {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return {
    getToken: function() { return token || ''; },
    syncButton: syncButton,
    reset: function() {
      if (!container || isLocalDev()) { setToken(''); syncButton(); return; }
      autoRetried = false;
      rebuild();
    },
    _callback: onCallback,
    _errorCallback: onErrorCallback,
    _expiredCallback: onExpiredCallback,
    _apiError: apiError
  };
})();
