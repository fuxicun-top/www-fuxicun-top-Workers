// ========================================
// 文件说明：Turnstile 人机验证统一组件（登录/注册/找回密码共用）
// 文件路径：js/components/turnstile.js
// 页面需在 head 提前引入 api.js（render=explicit + onload 回调），
// 容器内预置 .turnstile-loading 占位，首屏即有「加载中」提示。
// ========================================

window.TurnstileBox = (function() {
  'use strict';

  var LOAD_TIMEOUT_MS = 10000;
  var container = null;
  var widgetEl = null;
  var widgetId = null;
  var submitBtn = null;
  var token = '';
  var timer = null;
  var rendered = false;

  function isLocalDev() {
    var h = window.location.hostname;
    return h === 'localhost' || h === '127.0.0.1' ||
      /^192\.168\.\d+\.\d+$/.test(h) ||
      /^10\.\d+\.\d+\.\d+$/.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h);
  }

  function siteKey() {
    if (window.CONFIG && CONFIG.TURNSTILE_SITE_KEY) return CONFIG.TURNSTILE_SITE_KEY;
    return container ? container.getAttribute('data-sitekey') : '';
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
    clearTimeout(timer);
  }

  function showError(message) {
    clearTimeout(timer);
    if (!container) return;
    container.innerHTML =
      '<div class="turnstile-error">' +
        '<span class="turnstile-error__text">' + message + '</span>' +
        '<button type="button" class="turnstile-retry" id="turnstile-retry-btn">重新加载验证</button>' +
      '</div>';
    document.getElementById('turnstile-retry-btn').onclick = retry;
  }

  function startTimeout() {
    clearTimeout(timer);
    timer = setTimeout(function() {
      if (!rendered) {
        showError('人机验证加载超时，请检查网络后重试');
      }
    }, LOAD_TIMEOUT_MS);
  }

  function render() {
    if (!container || !window.turnstile || rendered) return;
    // 保留占位提示，验证框 iframe 出现后再隐藏，避免空白等待
    widgetEl = document.createElement('div');
    widgetEl.className = 'turnstile-widget';
    container.appendChild(widgetEl);
    try {
      widgetId = turnstile.render(widgetEl, {
        sitekey: siteKey(),
        size: 'flexible',
        callback: function(t) { hidePlaceholder(); setToken(t); },
        'before-interactive-callback': hidePlaceholder,
        'expired-callback': function() {
          setToken('');
          if (window.Toast) Toast.warning('验证已过期，请重新验证');
        },
        'error-callback': function() {
          rendered = false;
          showError('人机验证加载失败，请重试');
        }
      });
      rendered = true;
      // iframe 插入即认为验证框已显示，撤掉占位提示
      if (window.MutationObserver) {
        var obs = new MutationObserver(function() {
          if (widgetEl.querySelector('iframe')) { hidePlaceholder(); obs.disconnect(); }
        });
        obs.observe(widgetEl, { childList: true, subtree: true });
      }
    } catch (e) {
      rendered = false;
      showError('人机验证加载失败，请重试');
    }
  }

  function retry() {
    if (!container) return;
    rendered = false;
    setToken('');
    container.innerHTML =
      '<div class="turnstile-loading"><span class="turnstile-spinner"></span>人机验证加载中…</div>';
    startTimeout();
    if (window.turnstile) {
      render();
    } else {
      // api.js 没加载成功，重新拉取
      var s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileApiLoad&render=explicit';
      s.async = true;
      s.onerror = function() { showError('人机验证加载失败，请检查网络后重试'); };
      document.head.appendChild(s);
    }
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

    syncButton();
    startTimeout();
    if (window.__turnstileApiReady || window.turnstile) render();
    // 否则等 head 中 api.js 的 onload 回调触发 _apiLoaded
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    getToken: function() { return token || ''; },
    syncButton: syncButton,
    reset: function() {
      setToken('');
      if (window.turnstile && widgetId !== null) {
        try { turnstile.reset(widgetId); } catch (e) { /* 重置失败等用户重试 */ }
      }
      syncButton();
    },
    _apiLoaded: function() {
      if (container) render();
    }
  };
})();
