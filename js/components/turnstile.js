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
  var VERIFY_TIMEOUT_MS = 60000;
  var MAX_AUTO_RETRY = 2;
  var container = null;
  var submitBtn = null;
  var token = '';
  var timer = null;
  var pollTimer = null;
  var autoRetryCount = 0;
  var lastErrorCode = '';
  var cachedSiteKey = '';

  // QQ浏览器（QQBrowser/MQQBrowser，含X5内核）：内核版本偏旧、自带广告拦截与
  // 第三方Cookie/iframe存储限制，Turnstile挑战更易失败（300/600/200500）。
  // 只做提示与重试策略，不绕过验证。
  function isQQBrowser() {
    return /QQBrowser|MQQBrowser/i.test(navigator.userAgent || '');
  }

  // 错误码前三位定性（Cloudflare官方错误码表）：给用户看得懂的指引+错误码，
  // 方便反馈排查；配置类错误重试无用，直接说明。
  function describeError(code) {
    var c = String(code || '');
    var fam = c.slice(0, 3);
    var base;
    if (c === '110200') base = '当前域名未在验证服务白名单，请联系网站管理员';
    else if (fam === '110' && c !== '110600' && c !== '110620') base = '验证配置异常，请联系网站管理员';
    else if (c === '110600' || c === '110620') base = '验证超时，请确认设备时间自动同步后重试';
    else if (c === '200100') base = '设备时间或缓存异常，请开启自动校时、清缓存后重试';
    else if (c === '200500') base = '验证框加载被拦截，请关闭广告拦截/隐私防护后重试';
    else if (fam === '300' || fam === '600') base = '验证未通过（浏览器环境被判异常），请关闭广告拦截与代理/VPN后重试';
    else if (fam === '400') base = '验证配置异常，请联系网站管理员';
    else base = '人机验证加载失败，请重试';
    if (isQQBrowser()) base += '；QQ浏览器兼容性较弱，反复失败建议换Chrome/Edge/火狐打开本站';
    return base + (c ? '（错误码 ' + c + '）' : '');
  }

  function isRetryable(code) {
    var c = String(code || ''), fam = c.slice(0, 3);
    return fam === '300' || fam === '600' || c === '110600' || c === '110620' || c === '200500' || !c;
  }

  // 非破坏性提示：不销毁验证框（用户可能正在交互），只在框下加一行说明
  function showHint(message) {
    if (!container) return;
    var old = container.querySelector('.turnstile-hint');
    if (old) old.remove();
    var d = document.createElement('div');
    d.className = 'turnstile-hint';
    d.textContent = message;
    container.appendChild(d);
  }

  function isLocalDev() {
    var h = window.location.hostname;
    return h === 'localhost' || h === '127.0.0.1' ||
      /^192\.168\.\d+\.\d+$/.test(h) ||
      /^10\.\d+\.\d+\.\d+$/.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h);
  }

  function siteKey() {
    var el = container ? container.querySelector('.cf-turnstile') : null;
    if (el && el.getAttribute('data-sitekey')) cachedSiteKey = el.getAttribute('data-sitekey');
    // showError/rebuild 会销毁原 .cf-turnstile 元素，必须用 init 时缓存的
    // data-sitekey，绝不能回退到 bundle-common 里可能过期的 CONFIG 值，
    // 否则重试生成的 token 与服务端 secret 不配对、登录必失败。
    if (cachedSiteKey) return cachedSiteKey;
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
      autoRetryCount = 0;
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
        // 验证框已出现但迟迟不出结果：不销毁验证框（可能正在交互/慢网络），
        // 只加一行提示，用户仍可继续点验证或手动刷新页面
        timer = setTimeout(function() {
          if (!token) showHint(describeError(lastErrorCode || '110600'));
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
          language: 'zh-CN',
          size: 'flexible',
          appearance: 'always',
          retry: 'auto',
          'retry-interval': 8000,
          'refresh-expired': 'auto',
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
    el.setAttribute('data-language', 'zh-CN');
    el.setAttribute('data-size', 'flexible');
    el.setAttribute('data-retry', 'auto');
    el.setAttribute('data-refresh-expired', 'auto');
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
    lastErrorCode = code || '';
    if (isRetryable(code) && autoRetryCount < MAX_AUTO_RETRY) {
      autoRetryCount++;
      showHint('验证未通过，正在自动重试（第' + autoRetryCount + '次）…');
      setTimeout(retry, 1000 * autoRetryCount);
    } else {
      showError(describeError(code));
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
    siteKey(); // 缓存 data-sitekey，防重试重建后丢失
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
    if (isQQBrowser()) {
      showHint('检测到QQ浏览器：若人机验证反复失败，请关闭广告拦截后重试，或换Chrome/Edge/火狐打开本站。');
    }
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
      autoRetryCount = 0;
      rebuild();
    },
    _callback: onCallback,
    _errorCallback: onErrorCallback,
    _expiredCallback: onExpiredCallback,
    _apiError: apiError
  };
})();
