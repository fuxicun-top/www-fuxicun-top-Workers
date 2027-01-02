// ========================================
// 文件说明：API 调用封装
// 文件路径：js/common/api.js
// ========================================

var API = (function() {
  'use strict';

  function getHeaders() {
    var headers = { 'Content-Type': 'application/json' };
    var token = Storage.get('token');
    if (token) {
      headers['Authorization'] = 'Bearer ' + token;
    }
    return headers;
  }

  var REQUEST_TIMEOUT_MS = 30000;

  // 英文/技术错误转中文提示（后端中文 message 原样保留）
  function toChineseError(message, status) {
    var msg = String(message || '');
    if (/[\u4e00-\u9fff]/.test(msg)) return msg;
    var map = [
      [/failed to fetch|networkerror|load failed/i, '网络连接失败，请检查网络后重试'],
      [/timeout|timed out|abort/i, '请求超时，请稍后重试'],
      [/unauthorized/i, '登录已过期，请重新登录'],
      [/forbidden/i, '无权限执行此操作'],
      [/not found/i, '请求的资源不存在'],
      [/internal server error/i, '服务器内部错误，请稍后重试'],
      [/bad gateway|service unavailable/i, '服务器暂时不可用，请稍后重试'],
      [/too many requests|rate limit/i, '操作太频繁，请稍后再试'],
      [/payload too large|entity too large/i, '文件或数据过大'],
      [/invalid|validation/i, '提交的数据不合法，请检查后重试']
    ];
    for (var i = 0; i < map.length; i++) {
      if (map[i][0].test(msg)) return map[i][1];
    }
    if (status) return '请求失败（HTTP ' + status + '），请稍后重试';
    return msg || '请求失败，请稍后重试';
  }

  function hasUnsavedContent() {
    if (window.__unsavedContent) return true;
    if (typeof Modal !== 'undefined' && Modal.hasUnsaved && Modal.hasUnsaved()) return true;
    return false;
  }

  // 401：有未保存内容时先提示，取消则停留在本页（可复制内容），不直接跳走丢数据
  function handle401(result) {
    var message = toChineseError(result && result.message, 401);
    if (hasUnsavedContent()) {
      var go = window.confirm('登录已过期。当前页面有未保存的内容，重新登录后将丢失。\n\n点「确定」去重新登录；点「取消」留在本页先复制保存内容。');
      if (!go) {
        var stayErr = new Error('登录已过期，未保存内容已保留在本页，请复制后重新登录');
        stayErr.isAuthError = true;
        throw stayErr;
      }
    }
    Storage.remove('token');
    Storage.remove('user');
    window.location.href = '/login.html?redirect=' + encodeURIComponent(window.location.pathname + window.location.search);
    var authErr = new Error(message || '登录已过期，请重新登录');
    authErr.isAuthError = true;
    throw authErr;
  }

  async function fetchWithTimeout(url, options) {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = null;
    if (controller) {
      options.signal = controller.signal;
      timer = setTimeout(function() { controller.abort(); }, REQUEST_TIMEOUT_MS);
    }
    try {
      return await fetch(url, options);
    } catch (e) {
      if (e && (e.name === 'AbortError' || /abort/i.test(e.message || ''))) {
        throw new Error('请求超时（超过 ' + Math.round(REQUEST_TIMEOUT_MS / 1000) + ' 秒），请检查网络后重试');
      }
      throw new Error(toChineseError(e && e.message));
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function request(method, path, data) {
    var options = {
      method: method,
      headers: getHeaders()
    };

    if (data && method !== 'GET') {
      options.body = JSON.stringify(data);
    }

    var url = CONFIG.API_BASE + path;
    if (data && method === 'GET') {
      var params = new URLSearchParams();
      Object.keys(data).forEach(function(key) {
        if (data[key] !== undefined && data[key] !== null) {
          params.append(key, data[key]);
        }
      });
      var qs = params.toString();
      if (qs) url += '?' + qs;
    }

    var response = await fetchWithTimeout(url, options);
    var result = await parseJsonResponse(response);

    if (response.status === 401) handle401(result);

    if (!response.ok) {
      throw new Error(toChineseError(result && result.message, response.status));
    }

    return result;
  }

  // 非 JSON 响应（502/HTML 错误页等）给出中文错误，不抛英文解析异常
  async function parseJsonResponse(response) {
    var text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (e) {
      if (!response.ok) {
        throw new Error('服务器异常（HTTP ' + response.status + '），请稍后重试');
      }
      throw new Error('服务器返回数据异常，请稍后重试');
    }
  }

  // GET 去重+短时内存缓存：同页多组件请求同一接口只发一次（如 /config 原被请求3次）
  var getCache = {}; // url -> {at, promise}
  var PUBLIC_GET = /^\/(config|nav|banners|categories|home-modules|bootstrap|articles|page-articles|page-sections|pages|media)(\/|\?|$)/;
  function getDedup(path, params) {
    var key = path + '?' + (params ? JSON.stringify(params) : '');
    var now = Date.now();
    // 评论列表/点赞状态是实时数据，禁止30秒内存缓存（曾发表评论后重拉命中旧空列表）
    var realtime = /\/comments(\?|$)/.test(path) || /\/like-status(\?|$)/.test(path);
    var hit = realtime ? null : getCache[key];
    if (hit && now - hit.at < 30000) return hit.promise;
    var promise = request('GET', path, params);
    if (!realtime && PUBLIC_GET.test(path)) {
      getCache[key] = { at: now, promise: promise };
      promise.catch(function() { delete getCache[key]; });
    }
    return promise;
  }

  // 首屏合并数据：优先复用 theme-loader 在 head 已发起的请求
  var bootstrapPromise = null;
  function bootstrap() {
    if (bootstrapPromise) return bootstrapPromise;
    if (window.__bootstrapPromise) {
      bootstrapPromise = window.__bootstrapPromise.then(function(data) {
        return { success: true, data: data };
      });
    } else {
      bootstrapPromise = getDedup('/bootstrap');
    }
    bootstrapPromise.catch(function() { bootstrapPromise = null; });
    return bootstrapPromise;
  }

  return {
    get: getDedup,
    bootstrap: bootstrap,
    post: function(path, data) { return request('POST', path, data); },
    put: function(path, data) { return request('PUT', path, data); },
    del: function(path) { return request('DELETE', path); },
    'delete': function(path) { return request('DELETE', path); },

    // 头像上传：POST /user/avatar，字段名 avatar，落库 users.avatar
    uploadAvatar: async function(file) {
      var token = Storage.get('token');
      var formData = new FormData();
      formData.append('avatar', file);
      var response = await fetchWithTimeout(CONFIG.API_BASE + '/user/avatar', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token },
        body: formData
      });
      var result = await parseJsonResponse(response);
      if (response.status === 401) handle401(result);
      if (!response.ok) {
        throw new Error(toChineseError(result && result.message, response.status));
      }
      return result;
    },

    upload: async function(file, type, onProgress) {
      var token = Storage.get('token');
      var formData = new FormData();
      formData.append('file', file);
      if (type) formData.append('type', type);

      var endpoint = type === 'video' ? '/upload/video' : '/upload/image';

      // 需要进度时用 XHR（fetch 无上传进度）；大文件不设 30 秒超时
      if (typeof onProgress === 'function' && typeof XMLHttpRequest !== 'undefined') {
        return await new Promise(function(resolve, reject) {
          var xhr = new XMLHttpRequest();
          xhr.open('POST', CONFIG.API_BASE + endpoint);
          xhr.setRequestHeader('Authorization', 'Bearer ' + token);
          xhr.upload.onprogress = function(e) {
            if (e.lengthComputable) onProgress(Math.round(e.loaded / e.total * 100), e.loaded, e.total);
          };
          xhr.onload = function() {
            var result = null;
            try { result = JSON.parse(xhr.responseText); } catch (e) {}
            if (xhr.status === 401) { try { handle401(result); } catch (err) { reject(err); } return; }
            if (xhr.status < 200 || xhr.status >= 300) {
              reject(new Error(toChineseError(result && result.message, xhr.status)));
              return;
            }
            if (!result) { reject(new Error('服务器返回数据异常，请稍后重试')); return; }
            resolve(result);
          };
          xhr.onerror = function() { reject(new Error('网络连接失败，请检查网络后重试')); };
          xhr.send(formData);
        });
      }

      var response = await fetch(CONFIG.API_BASE + endpoint, {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token },
        body: formData
      });

      var result = await parseJsonResponse(response);
      if (response.status === 401) handle401(result);
      if (!response.ok) {
        throw new Error(toChineseError(result && result.message, response.status));
      }
      return result;
    },
    toChineseError: toChineseError
  };
})();
