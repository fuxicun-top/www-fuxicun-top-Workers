/* 福溪村官网性能增强（清单2/4/10/14/18）：
 * 2) Speculation Rules 限量预取：只取视口内前4条同站公开链接，eagerness=moderate（悬停意图才真取），
 *    省流量/2G 不预取；不支持的浏览器靠 fx-transitions.js 意图预取降级。
 * 10) 浏览量/点赞 sendBeacon 批量上报（队列合并，pagehide/切后台/5秒刷出，不阻塞页面）。
 * 14) bfcache 后退秒开后静默刷新：pageshow persisted 时刷新主题/公告并广播事件，不重载页面。
 * 18) Service Worker 只在 yl 预览域名注册（正式域名不注册、不受影响）；有新版弹提示由用户点刷新。
 */
(function () {
  'use strict';
  if (window.__fxPerf) return;
  window.__fxPerf = true;

  function connectionAllows() {
    var c = navigator.connection;
    if (!c) return true;
    if (c.saveData) return false;
    if (/(^|-)2g$/.test(c.effectiveType || '')) return false;
    return true;
  }

  // ---------- 2) Speculation Rules 限量预取 ----------
  var PUBLIC_RE = /^\/(about|culture|scenery|ethnic|travel|stories|videos|news|articles|gallery|privacy|terms|search|api-docs)?(\.html)?$/;
  var DETAIL_RE = /^\/(articles|p)\/[^/]+$/;
  function publicUrl(a) {
    if (!a || !a.href || (a.target && a.target !== '_self') || a.hasAttribute('download')) return null;
    var url;
    try { url = new URL(a.href, location.href); } catch (e) { return null; }
    if (url.origin !== location.origin) return null;
    if (!PUBLIC_RE.test(url.pathname) && !DETAIL_RE.test(url.pathname)) return null;
    if (url.pathname === location.pathname && url.search === location.search) return null;
    return url.pathname + url.search;
  }
  function installSpeculationRules() {
    if (!connectionAllows() || document.visibilityState !== 'visible') return;
    if (!('HTMLScriptElement' in window) || !HTMLScriptElement.supports ||
        !HTMLScriptElement.supports('speculationrules')) return; // 老浏览器降级：意图预取已覆盖
    var seen = {}, urls = [];
    var links = document.querySelectorAll('a[href]');
    var vh = window.innerHeight || 800;
    for (var i = 0; i < links.length && urls.length < 4; i++) {
      var r = links[i].getBoundingClientRect();
      if (r.bottom < 0 || r.top > vh || r.width === 0) continue; // 只取视口内前几条
      var u = publicUrl(links[i]);
      if (u && !seen[u]) { seen[u] = 1; urls.push(u); }
    }
    if (!urls.length) return;
    var s = document.createElement('script');
    s.type = 'speculationrules';
    s.textContent = JSON.stringify({
      prefetch: [{ source: 'list', urls: urls, eagerness: 'moderate' }]
    });
    document.head.appendChild(s);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(installSpeculationRules, 300); });
  } else {
    setTimeout(installSpeculationRules, 300);
  }

  // ---------- 10) sendBeacon 批量上报 ----------
  var queue = [], flushTimer = null;
  function flushBeacon() {
    if (!queue.length) return;
    var events = queue.splice(0, queue.length);
    var gid = null;
    try { gid = localStorage.getItem('fx_guest_id'); } catch (e) { /* 忽略 */ }
    var payload = JSON.stringify(gid ? { events: events, guest_id: gid } : { events: events });
    var sent = false;
    try {
      if (navigator.sendBeacon) {
        sent = navigator.sendBeacon('/api/articles/beacon',
          new Blob([payload], { type: 'application/json' }));
      }
    } catch (e) { sent = false; }
    if (!sent) {
      try {
        fetch('/api/articles/beacon', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: payload, keepalive: true
        }).catch(function () {});
      } catch (e) { /* 上报失败不影响阅读 */ }
    }
  }
  function enqueue(type, id) {
    var n = parseInt(id, 10);
    if (!n || n <= 0) return;
    // 同一页同文章浏览量只报一次，防重复渲染刷计数
    if (type === 'view' && queue.some(function (e) { return e.type === 'view' && e.id === n; })) return;
    queue.push({ type: type, id: n });
    if (queue.length >= 10) { flushBeacon(); return; }
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flushBeacon, 5000);
  }
  window.FxBeacon = {
    view: function (id) { enqueue('view', id); },
    like: function (id) { enqueue('like', id); },
    flush: flushBeacon
  };
  window.addEventListener('pagehide', flushBeacon);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flushBeacon();
  });

  // ---------- 14) bfcache 后退秒开 + 静默刷新 ----------
  window.addEventListener('pageshow', function (e) {
    document.body.classList.remove('fx-navigating');
    if (!e.persisted) return; // 普通加载不重复刷
    // 静默刷新主题/公告/导航数据（不重载、不打断阅读位置）
    try {
      sessionStorage.removeItem('fx-bootstrap');
      if (window.ThemeLoader && window.ThemeLoader.refresh) window.ThemeLoader.refresh();
    } catch (err) { /* 忽略 */ }
    try {
      window.dispatchEvent(new CustomEvent('fx:pageshow-refresh', { detail: { persisted: true } }));
    } catch (err) { /* 老浏览器无 CustomEvent 构造时忽略 */ }
    if (window.__fxSwReg && window.__fxSwReg.update) {
      window.__fxSwReg.update().catch(function () {});
    }
  });

  // ---------- 18) Service Worker（yl 预览 + www 正式） ----------
  function showUpdateToast(reg) {
    if (document.querySelector('.fx-sw-update')) return;
    var bar = document.createElement('div');
    bar.className = 'fx-sw-update';
    bar.setAttribute('role', 'status');
    bar.innerHTML = '<span>网站有新版本</span>' +
      '<button type="button" class="fx-sw-update__btn">立即刷新</button>' +
      '<button type="button" class="fx-sw-update__close" aria-label="关闭">×</button>';
    document.body.appendChild(bar);
    bar.querySelector('.fx-sw-update__btn').addEventListener('click', function () {
      var waiting = reg && reg.waiting;
      if (waiting) {
        var reloaded = false;
        navigator.serviceWorker.addEventListener('controllerchange', function () {
          if (!reloaded) { reloaded = true; location.reload(); }
        });
        waiting.postMessage({ type: 'FX_SKIP_WAITING' });
        setTimeout(function () { if (!reloaded) location.reload(); }, 1500);
      } else {
        location.reload();
      }
    });
    bar.querySelector('.fx-sw-update__close').addEventListener('click', function () { bar.remove(); });
  }
  function registerSW() {
    if (location.hostname !== 'yl.fuxicun.top' && location.hostname !== 'www.fuxicun.top') return;
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then(function (reg) {
        window.__fxSwReg = reg;
        if (reg.waiting && navigator.serviceWorker.controller) showUpdateToast(reg);
        reg.addEventListener('updatefound', function () {
          var worker = reg.installing;
          if (!worker) return;
          worker.addEventListener('statechange', function () {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              showUpdateToast(reg);
            }
          });
        });
      }).catch(function () { /* 注册失败不影响页面 */ });
  }
  if (document.readyState === 'complete') registerSW();
  else window.addEventListener('load', registerSW);
})();
