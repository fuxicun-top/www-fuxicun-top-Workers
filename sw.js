/* 福溪村官网 Service Worker（清单18）
 * 只在 yl.fuxicun.top 由 js/fx-perf.js 注册，正式域名不注册。
 * 策略：
 * - 静态资源（/assets/perf/ 哈希产物、/css/、/js/、/images/、/cdn/images/）：缓存优先（内容哈希/版本号防旧版）
 * - HTML 页面与已看文章：网络优先，成功存一份，离线/弱网回退已看副本
 * - 公开只读 API（无 Authorization 的 GET）：stale-while-revalidate 短缓存
 * - 登录/后台/用户/API 写操作：一律直连网络，绝不缓存
 * 更新：改版本号即换缓存名，旧缓存激活时清理；新版先 waiting，由页面提示用户点刷新后 skipWaiting，
 *       防「改了不更新」也防阅读中途被换版。
 */
'use strict';
var SW_VERSION = 'fx-sw-v3-20270102-comments';
var STATIC_CACHE = SW_VERSION + '-static';
var PAGE_CACHE = SW_VERSION + '-pages';
var API_CACHE = SW_VERSION + '-api';
var PAGE_LIMIT = 40;

self.addEventListener('install', function () {
  // 不自动 skipWaiting：等页面提示用户确认（首次安装无 controller 时浏览器会自动激活）
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) {
        return k.indexOf(SW_VERSION) !== 0;
      }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'FX_SKIP_WAITING') self.skipWaiting();
});

function isStatic(url) {
  return /^\/(assets\/perf|css|js|images)\//.test(url.pathname) ||
    /^\/cdn\/images\//.test(url.pathname) ||
    /\.(?:css|js|webp|avif|png|jpe?g|gif|svg|ico|woff2?)$/i.test(url.pathname);
}
function isPublicApi(url, request) {
  if (request.headers.get('Authorization')) return false;
  return /^\/api\/(bootstrap|categories|banners|nav|config|home-modules|articles|media|page-articles|page-sections|public\/v1\/)/.test(url.pathname) &&
    !/\/like-status$/.test(url.pathname) && !/\/comments$/.test(url.pathname); // 评论列表实时，SW不缓存（曾发表成功列表仍空）
}
function trimCache(cacheName, limit) {
  return caches.open(cacheName).then(function (cache) {
    return cache.keys().then(function (keys) {
      if (keys.length <= limit) return;
      return Promise.all(keys.slice(0, keys.length - limit).map(function (k) {
        return cache.delete(k);
      }));
    });
  }).catch(function () {});
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return; // 写操作直连
  var url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return; // 跨域（封面绝对地址等）不拦截
  if (/^\/(api\/(auth|admin|user|install|upload|v1)|admin\/|user\/|login|register|forgot-password|reset-password|install)/.test(url.pathname)) return; // 找回/重置页带 token 参数，绝不进页面缓存

  // 静态资源：缓存优先
  if (isStatic(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(function (cache) {
        return cache.match(request).then(function (hit) {
          if (hit) return hit;
          return fetch(request).then(function (res) {
            if (res && res.status === 200) cache.put(request, res.clone());
            return res;
          });
        });
      })
    );
    return;
  }

  // 公开 API：stale-while-revalidate
  if (isPublicApi(url, request)) {
    event.respondWith(
      caches.open(API_CACHE).then(function (cache) {
        return cache.match(request).then(function (hit) {
          var network = fetch(request).then(function (res) {
            if (res && res.status === 200) cache.put(request, res.clone());
            return res;
          }).catch(function () { return hit; });
          return hit || network;
        });
      })
    );
    return;
  }

  // HTML 页面（含已看文章）：网络优先，离线回退
  var accept = request.headers.get('Accept') || '';
  if (request.mode === 'navigate' || accept.indexOf('text/html') !== -1) {
    event.respondWith(
      fetch(request).then(function (res) {
        if (res && res.status === 200) {
          var copy = res.clone();
          caches.open(PAGE_CACHE).then(function (cache) {
            cache.put(request, copy).then(function () { trimCache(PAGE_CACHE, PAGE_LIMIT); });
          });
        }
        return res;
      }).catch(function () {
        return caches.open(PAGE_CACHE).then(function (cache) {
          return cache.match(request).then(function (hit) {
            return hit || cache.match('/');
          });
        });
      })
    );
  }
});
