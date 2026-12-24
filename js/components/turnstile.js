// ========================================
// 文件说明：Turnstile 人机验证统一组件（登录/注册/找回密码共用）
// 文件路径：js/components/turnstile.js
// 页面需在 head 提前引入 api.js（render=explicit + onload 回调），
// 容器内预置 .turnstile-loading 占位，首屏即有「加载中」提示。
// ========================================

window.TurnstileBox = (function() {
  'use strict';

  var LOAD_TIMEOUT_MS = 15000;
  var VERIFY_TIMEOUT_MS = 30000;
  var autoRetried = false;
  var pollTimer = null;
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
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function widgetShown() {
    return !!(widgetEl && widgetEl.querySelector('iframe'));
  }

  // 验证框 iframe 一出现就撤占位：render() 可能同步插入 iframe，
  // 只靠 MutationObserver 会错过已发生的插入（占位与验证框同屏转圈的根因），
  // 因此先立即检查，再观察 + 轮询兜底。
  function watchWidget() {
    if (widgetShown()) { hidePlaceholder(); return; }
    if (window.MutationObserver && widgetEl) {
      var obs = new MutationObserver(function() {
        if (widgetShown()) { hidePlaceholder(); obs.disconnect(); }
      });
      obs.observe(widgetEl, { childList: true, subtree: true });
    }
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(function() {
      if (widgetShown()) hidePlaceholder();
    }, 150);
  }

  function showError(message) {
    clearTimeout(timer);
    if (!container) return;
    container.innerHTML =
      '<div class="turnstile-error">' +
        '<span class="turnstile-error__text">' + message + '</span>' +
        '<button type="button" class="turnstile-retry" id="turnstile-retry-btn">重新加载验证</button>' +
      '</div>';
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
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

  function render() {
    if (!container || !window.turnstile || rendered) return;
    // 保留占位提示，验证框 iframe 出现后再隐藏，避免空白等待
    widgetEl = document.createElement('div');
    widgetEl.className = 'turnstile-widget';
    container.appendChild(widgetEl);
    try {
      // 不指定 size/appearance，与改版前隐式渲染的默认参数保持一致
      widgetId = turnstile.render(widgetEl, {
        sitekey: siteKey(),
        callback: function(t) { hidePlaceholder(); clearTimeout(timer); setToken(t); },
        'before-interactive-callback': hidePlaceholder,
        'expired-callback': function() {
          setToken('');
          if (window.Toast) Toast.warning('验证已过期，请重新验证');
        },
        'error-callback': function() {
          rendered = false;
          if (!autoRetried) {
            autoRetried = true;
            setTimeout(retry, 1000);
          } else {
            showError('人机验证加载失败，请重试');
          }
        },
        'unsupported-callback': function() {
          rendered = false;
          showError('当前浏览器不支持人机验证，请更换浏览器后重试');
        }
      });
      rendered = true;
      watchWidget();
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
