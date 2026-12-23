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

    var response = await fetch(url, options);
    var result = await parseJsonResponse(response);

    if (response.status === 401) {
      Storage.remove('token');
      Storage.remove('user');
      window.location.href = '/login.html?redirect=' + encodeURIComponent(window.location.pathname + window.location.search);
      // 中断调用链，避免跳转竞态下继续走失败分支
      var authErr = new Error((result && result.message) || '登录已过期，请重新登录');
      authErr.isAuthError = true;
      throw authErr;
    }

    if (!response.ok) {
      throw new Error((result && result.message) || ('请求失败（HTTP ' + response.status + '）'));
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

  return {
    get: function(path, params) { return request('GET', path, params); },
    post: function(path, data) { return request('POST', path, data); },
    put: function(path, data) { return request('PUT', path, data); },
    del: function(path) { return request('DELETE', path); },
    'delete': function(path) { return request('DELETE', path); },

    // 头像上传：POST /user/avatar，字段名 avatar，落库 users.avatar
    uploadAvatar: async function(file) {
      var token = Storage.get('token');
      var formData = new FormData();
      formData.append('avatar', file);
      var response = await fetch(CONFIG.API_BASE + '/user/avatar', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token },
        body: formData
      });
      var result = await parseJsonResponse(response);
      if (response.status === 401) {
        Storage.remove('token');
        Storage.remove('user');
        window.location.href = '/login.html?redirect=' + encodeURIComponent(window.location.pathname + window.location.search);
        var authErr = new Error((result && result.message) || '登录已过期，请重新登录');
        authErr.isAuthError = true;
        throw authErr;
      }
      if (!response.ok) {
        throw new Error((result && result.message) || ('上传失败（HTTP ' + response.status + '）'));
      }
      return result;
    },

    upload: async function(file, type) {
      var token = Storage.get('token');
      var formData = new FormData();
      formData.append('file', file);
      if (type) formData.append('type', type);

      var endpoint = type === 'video' ? '/upload/video' : '/upload/image';
      var response = await fetch(CONFIG.API_BASE + endpoint, {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token },
        body: formData
      });

      var result = await parseJsonResponse(response);
      if (response.status === 401) {
        Storage.remove('token');
        Storage.remove('user');
        window.location.href = '/login.html?redirect=' + encodeURIComponent(window.location.pathname + window.location.search);
        var authErr = new Error((result && result.message) || '登录已过期，请重新登录');
        authErr.isAuthError = true;
        throw authErr;
      }
      if (!response.ok) {
        throw new Error((result && result.message) || ('上传失败（HTTP ' + response.status + '）'));
      }
      return result;
    }
  };
})();
