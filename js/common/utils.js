// ========================================
// 文件说明：工具函数
// 文件路径：js/common/utils.js
// ========================================

var Utils = (function() {
  'use strict';

  // DB 时间为 UTC 无时区字符串，补 Z 按 UTC 解析；带时区/纯日期不处理
  function parseDate(dateStr) {
    if (dateStr == null || dateStr === '') return null;
    if (dateStr instanceof Date) return isNaN(dateStr.getTime()) ? null : dateStr;
    var s = String(dateStr).trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) {
      s = s.replace(' ', 'T') + 'Z';
    }
    var d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }

  function formatDate(dateStr) {
    var d = parseDate(dateStr);
    if (!d) return '-';
    var year = d.getFullYear();
    var month = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return year + '-' + month + '-' + day;
  }

  function formatDateTime(dateStr) {
    var d = parseDate(dateStr);
    if (!d) return '-';
    var year = d.getFullYear();
    var month = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    var hours = String(d.getHours()).padStart(2, '0');
    var minutes = String(d.getMinutes()).padStart(2, '0');
    var seconds = String(d.getSeconds()).padStart(2, '0');
    return year + '-' + month + '-' + day + ' ' + hours + ':' + minutes + ':' + seconds;
  }

  function timeAgo(dateStr) {
    var now = new Date();
    var d = parseDate(dateStr);
    if (!d) return '-';
    var diff = Math.floor((now - d) / 1000);
    if (diff < 0) return '刚刚';

    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + '分钟前';
    if (diff < 86400) return Math.floor(diff / 3600) + '小时前';
    if (diff < 2592000) return Math.floor(diff / 86400) + '天前';
    return formatDate(dateStr);
  }

  function getUrlParam(name) {
    var params = new URLSearchParams(window.location.search);
    return params.get(name);
  }

  function truncate(str, len) {
    if (!str) return '';
    return str.length > len ? str.substring(0, len) + '...' : str;
  }

  // 同时转义引号，可安全用于文本与双/单引号属性值
  function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // URL 协议白名单：http/https/mailto/tel 与站内相对路径；其余返回 fallback
  function safeUrl(url, fallback) {
    var fb = fallback == null ? '' : fallback;
    if (url == null) return fb;
    var u = String(url).trim();
    if (!u || /[\s<>"'`\\]/.test(u)) return fb;
    if (/^\/\//.test(u)) return fb;
    if (/^(https?:\/\/|mailto:|tel:)/i.test(u)) return u;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return fb;
    return u;
  }

  function debounce(fn, delay) {
    var timer;
    return function() {
      var args = arguments;
      var ctx = this;
      clearTimeout(timer);
      timer = setTimeout(function() { fn.apply(ctx, args); }, delay);
    };
  }

  function generatePagination(page, totalPages) {
    totalPages = Math.max(0, parseInt(totalPages, 10) || 0);
    if (totalPages === 0) return [];
    page = Math.min(Math.max(1, parseInt(page, 10) || 1), totalPages);
    var pages = [];
    var start = Math.max(1, page - 2);
    var end = Math.min(totalPages, page + 2);

    if (start > 1) {
      pages.push(1);
      if (start > 2) pages.push('...');
    }

    for (var i = start; i <= end; i++) {
      pages.push(i);
    }

    if (end < totalPages) {
      if (end < totalPages - 1) pages.push('...');
      pages.push(totalPages);
    }

    return pages;
  }


  // ---------- 数据加载提示 ----------
  // 容器内需有 .panel-loading 遮罩（HTML 里预置，首屏即显示）；
  // 没有则自动创建。host 可传元素或选择器。
  function loadingHost(host) {
    return typeof host === 'string' ? document.querySelector(host) : host;
  }

  function loadingOverlay(hostEl) {
    if (!hostEl) return null;
    var overlay = hostEl.querySelector('[data-panel-loading]');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.className = 'panel-loading';
      overlay.setAttribute('data-panel-loading', '');
      overlay.setAttribute('role', 'status');
      overlay.setAttribute('aria-live', 'polite');
      overlay.innerHTML = '<span class="panel-loading__spinner" aria-hidden="true"></span>' +
        '<span class="panel-loading__text"></span>';
      hostEl.appendChild(overlay);
    }
    return overlay;
  }

  function setFormInert(hostEl, inert) {
    if (!hostEl) return;
    // 遮罩挡指针，inert 挡键盘 Tab，避免加载中误填表单
    hostEl.querySelectorAll('form, .editor-form, .panel-form, [data-loading-inert]').forEach(function(el) {
      if ('inert' in el) el.inert = inert;
    });
  }

  function showLoading(host, text) {
    var hostEl = loadingHost(host);
    var overlay = loadingOverlay(hostEl);
    if (!overlay) return;
    hostEl.classList.add('panel-loading-host');
    hostEl.setAttribute('aria-busy', 'true');
    overlay.classList.remove('panel-loading--error');
    overlay.hidden = false;
    overlay.innerHTML = '<span class="panel-loading__spinner" aria-hidden="true"></span>' +
      '<span class="panel-loading__text"></span>';
    overlay.querySelector('.panel-loading__text').textContent = text || '数据加载中…';
    setFormInert(hostEl, true);
  }

  function hideLoading(host) {
    var hostEl = loadingHost(host);
    if (!hostEl) return;
    var overlay = hostEl.querySelector('[data-panel-loading]');
    if (overlay) overlay.hidden = true;
    hostEl.removeAttribute('aria-busy');
    setFormInert(hostEl, false);
  }

  function showLoadError(host, message, onRetry, retryLabel) {
    var hostEl = loadingHost(host);
    var overlay = loadingOverlay(hostEl);
    if (!overlay) return;
    hostEl.classList.add('panel-loading-host');
    hostEl.removeAttribute('aria-busy');
    overlay.classList.add('panel-loading--error');
    overlay.hidden = false;
    overlay.innerHTML = '<span class="panel-loading__icon" aria-hidden="true">⚠️</span>' +
      '<span class="panel-loading__text"></span>' +
      '<button type="button" class="btn btn-primary panel-loading__retry"></button>';
    overlay.querySelector('.panel-loading__text').textContent = message || '数据加载失败，请重试';
    setFormInert(hostEl, true);
    var btn = overlay.querySelector('.panel-loading__retry');
    btn.textContent = retryLabel || '重新加载';
    btn.onclick = function() {
      if (typeof onRetry === 'function') onRetry();
      else window.location.reload();
    };
    btn.focus();
  }


  // 头像占位 HTML：「福」字打底，自定义头像加载完成后淡入覆盖；
  // 无头像/加载失败时一直显示「福」字。className 控制尺寸，style 可选。
  function avatarHtml(url, className, style, dataAvatar) {
    var safe = safeUrl(url, '');
    var img = safe
      ? '<img class="avatar-fu__img" src="' + escapeHtml(safe) + '" alt=""' +
        (dataAvatar ? ' data-avatar' : '') +
        ' onload="this.classList.add(\'is-loaded\')" onerror="this.remove()">'
      : (dataAvatar
        ? '<img class="avatar-fu__img" alt="" data-avatar' +
          ' onload="this.classList.add(\'is-loaded\')" onerror="this.remove()">'
        : '');
    return '<span class="avatar-fu ' + escapeHtml(className || '') + '"' +
      (style ? ' style="' + escapeHtml(style) + '"' : '') + ' aria-hidden="true">' +
      '<span class="avatar-fu__text">福</span>' + img + '</span>';
  }

  // 按钮加载反馈：禁用 + 转圈 + 改文案，防重复点击；恢复时还原原文案
  function setBtnLoading(btn, loading, loadingText) {
    if (!btn) return;
    if (loading) {
      if (btn.dataset.btnLoading === '1') return;
      btn.dataset.btnLoading = '1';
      btn.dataset.btnOriginalText = btn.textContent;
      btn.disabled = true;
      btn.classList.add('btn--loading');
      btn.setAttribute('aria-busy', 'true');
      btn.innerHTML = '<span class="btn__spinner" aria-hidden="true"></span>' +
        escapeHtml(loadingText || '加载中…');
    } else {
      if (btn.dataset.btnLoading !== '1') return;
      delete btn.dataset.btnLoading;
      btn.disabled = false;
      btn.classList.remove('btn--loading');
      btn.removeAttribute('aria-busy');
      btn.textContent = btn.dataset.btnOriginalText || btn.textContent;
      delete btn.dataset.btnOriginalText;
    }
  }

  // ---------- 批量操作助手：防重复、进度、失败明细、失败保留选中 ----------
  var batchRunning = false;
  function isBatchRunning() { return batchRunning; }
  // opts: {ids, actionLabel, unit, confirmMessage(空=免确认), labelOf(id), run(id)->Promise, onDone(failedIds)}
  async function runBatch(opts) {
    if (batchRunning) { Toast.warning('批量操作进行中，请等待完成'); return null; }
    var ids = (opts.ids || []).slice();
    if (ids.length === 0) { Toast.warning('请先选择要操作的项目'); return null; }
    if (opts.confirmMessage && !window.confirm(opts.confirmMessage)) return null;
    batchRunning = true;
    var bar = document.getElementById('batch-bar');
    var btns = bar ? bar.querySelectorAll('button') : [];
    btns.forEach(function(b) { b.disabled = true; });
    var progress = null;
    if (bar) {
      progress = bar.querySelector('.batch-progress');
      if (!progress) {
        progress = document.createElement('span');
        progress.className = 'batch-progress';
        progress.setAttribute('role', 'status');
        bar.appendChild(progress);
      }
    }
    var failures = [];
    var success = 0;
    try {
      for (var i = 0; i < ids.length; i++) {
        if (progress) progress.textContent = '处理中 ' + (i + 1) + '/' + ids.length + '…';
        try {
          var result = await opts.run(ids[i]);
          if (result && result.success === false) throw new Error(result.message || '操作失败');
          success++;
        } catch (e) {
          failures.push({ id: ids[i], label: opts.labelOf ? opts.labelOf(ids[i]) : ('#' + ids[i]), message: e.message || '操作失败' });
        }
      }
    } finally {
      batchRunning = false;
      btns.forEach(function(b) { b.disabled = false; });
      if (progress) progress.textContent = '';
    }
    var unit = opts.unit || '项';
    if (success > 0) Toast.success('成功' + opts.actionLabel + ' ' + success + ' ' + unit);
    if (failures.length > 0) {
      var detail = failures.map(function(f) { return f.label + '：' + f.message; }).join('；');
      Toast.error(failures.length + ' ' + unit + opts.actionLabel + '失败（已保留选中，可重试）— ' + detail, 10000);
    }
    if (opts.onDone) opts.onDone(failures.map(function(f) { return f.id; }), success);
    return { success: success, failures: failures };
  }

  // 单项操作防重复点击：同一 key 进行中直接忽略
  var inFlightKeys = {};
  async function inFlight(key, fn) {
    if (inFlightKeys[key]) return null;
    inFlightKeys[key] = true;
    try { return await fn(); } finally { delete inFlightKeys[key]; }
  }

  // 空状态文案：区分筛选无结果与真没数据
  function emptyText(hasFilter, noun) {
    return hasFilter
      ? '没有符合当前搜索/筛选条件的' + noun + '，请调整条件后重试'
      : '暂无' + noun;
  }

  function isValidSlug(slug) {
    return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(slug || '').trim());
  }
  function isValidLinkUrl(url) {
    var u = String(url || '').trim();
    if (!u || /[\s<>"'`\\]/.test(u)) return false;
    if (/^\/\//.test(u)) return false;
    if (/^(https?:\/\/|mailto:|tel:|#)/i.test(u)) return true;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return false;
    return true;
  }

  // 图片字段预览：input 变化时在指定 img 上预览（非法 URL 隐藏）
  function bindImagePreview(input, img) {
    if (!input || !img) return;
    function update() {
      var url = safeUrl(input.value.trim(), '');
      if (url) { img.src = url; img.style.display = 'block'; }
      else { img.removeAttribute('src'); img.style.display = 'none'; }
    }
    input.addEventListener('input', update);
    img.onerror = function() { img.style.display = 'none'; };
    update();
  }

  return {
    runBatch: runBatch,
    isBatchRunning: isBatchRunning,
    inFlight: inFlight,
    emptyText: emptyText,
    isValidSlug: isValidSlug,
    isValidLinkUrl: isValidLinkUrl,
    bindImagePreview: bindImagePreview,
    setBtnLoading: setBtnLoading,
    avatarHtml: avatarHtml,
    showLoading: showLoading,
    hideLoading: hideLoading,
    showLoadError: showLoadError,
    formatDate: formatDate,
    formatDateTime: formatDateTime,
    timeAgo: timeAgo,
    getUrlParam: getUrlParam,
    truncate: truncate,
    escapeHtml: escapeHtml,
    escapeAttr: escapeHtml,
    safeUrl: safeUrl,
    parseDate: parseDate,
    debounce: debounce,
    generatePagination: generatePagination
  };
})();
