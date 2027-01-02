/* 福溪村官网页面切换优化：链接意图预取 + 即时反馈（View Transitions 样式在中间件注入的 <style> 里）
 * - hover(70ms 意图延迟)/touchstart/focus 时预取同站公开页，浏览器点开即用预取缓存，切换近乎即时
 * - 限量防浪费额度：每页最多预取 8 个、去重、省流量/2G 不预取、只预取公开页白名单
 *   （不碰登录/注册/后台/用户中心/API/CDN，避免无意义请求与状态页污染）
 * - 点击内部链接立刻出顶部进度条给即时反馈，不拦截导航；不支持 View Transitions 的浏览器自动降级无动画
 */
(function () {
  'use strict';
  if (window.__fxTransitions) return;
  window.__fxTransitions = true;

  var MAX_PREFETCH = 8;
  var prefetched = new Set();
  var PUBLIC_RE = /^\/(about|culture|scenery|ethnic|travel|stories|videos|news|articles|gallery|privacy|terms|search|api-docs)?(\.html)?$/;
  var DETAIL_RE = /^\/(articles|p)\/[^/]+$/;

  function isPublicPath(pathname) {
    return PUBLIC_RE.test(pathname) || DETAIL_RE.test(pathname);
  }
  function eligibleLink(a) {
    if (!a || !a.href) return null;
    if (a.target && a.target !== '_self') return null;
    if (a.hasAttribute('download')) return null;
    var url;
    try { url = new URL(a.href, location.href); } catch (e) { return null; }
    if (url.origin !== location.origin) return null;
    if (!isPublicPath(url.pathname)) return null;
    if (url.pathname === location.pathname && url.search === location.search) return null;
    return url;
  }
  function connectionAllows() {
    var c = navigator.connection;
    if (!c) return true;
    if (c.saveData) return false;
    if (/(^|-)2g$/.test(c.effectiveType || '')) return false;
    return true;
  }
  function prefetch(url) {
    var href = url.pathname + url.search;
    if (prefetched.has(href) || prefetched.size >= MAX_PREFETCH) return;
    if (document.visibilityState !== 'visible' || !connectionAllows()) return;
    prefetched.add(href);
    var link = document.createElement('link');
    link.rel = 'prefetch';
    link.as = 'document';
    link.href = href;
    document.head.appendChild(link);
  }
  function linkFromEvent(e) {
    var t = e.target;
    return t && t.closest ? t.closest('a[href]') : null;
  }

  var hoverTimer = null, hoverHref = '';
  document.addEventListener('pointerover', function (e) {
    if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    var url = eligibleLink(linkFromEvent(e));
    if (!url) return;
    var href = url.pathname + url.search;
    if (href === hoverHref) return;
    hoverHref = href;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(function () { prefetch(url); }, 70);
  }, { passive: true });
  document.addEventListener('pointerout', function () {
    clearTimeout(hoverTimer);
    hoverHref = '';
  }, { passive: true });
  document.addEventListener('touchstart', function (e) {
    var url = eligibleLink(linkFromEvent(e));
    if (url) prefetch(url);
  }, { passive: true });
  document.addEventListener('focusin', function (e) {
    var url = eligibleLink(linkFromEvent(e));
    if (url) prefetch(url);
  });

  // 点击即时反馈：顶部进度条（不拦截、不延迟导航）
  function showProgress() {
    var bar = document.querySelector('.fx-nav-progress');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'fx-nav-progress';
      bar.setAttribute('aria-hidden', 'true');
      document.body.appendChild(bar);
    }
    requestAnimationFrame(function () {
      document.body.classList.add('fx-navigating');
    });
  }
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = linkFromEvent(e);
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    var url;
    try { url = new URL(a.href, location.href); } catch (err) { return; }
    if (url.origin !== location.origin) return;
    if (url.pathname === location.pathname && url.search === location.search) return; // 页内锚点不触发
    showProgress();
  });
  // bfcache 返回时清掉进度状态
  window.addEventListener('pageshow', function () {
    document.body.classList.remove('fx-navigating');
  });
})();
