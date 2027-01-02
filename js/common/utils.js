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


  // 图片多档 WebP srcset（变体缺失时 /cdn 回退原图，onerror 再兜底原图，防破图）
  function imgAttrs(url, sizes, eager) {
    var u = String(url || '').trim();
    var m = u.match(/^(https?:\/\/[^/]+)?(\/(?:cdn\/)?images\/.+?)\.(jpe?g|png|webp)(\?.*)?$/i);
    var out = '';
    if (m && !/-\d+w$/.test(m[2])) {
      // 自家域名变体走本站 /cdn（immutable+AVIF 协商），assets 直达旧变体缓存仅 1 秒
      var ownHost = !m[1] || /^https?:\/\/(assets\.|www\.|yl\.)?fuxicun\.top$/i.test(m[1]);
      var path = m[2].indexOf('/cdn/') === 0 ? m[2] : '/cdn' + m[2];
      var base = ownHost ? path : (m[1] || '') + m[2];
      out += ' srcset="' + [480, 640, 800, 1200].map(function (w) { return base + '-' + w + 'w.webp ' + w + 'w'; }).join(', ') +
        '" sizes="' + (sizes || '(max-width:480px) calc(100vw - 40px), (max-width:768px) calc(100vw - 88px), 800px') + '"';
    }
    out += eager ? ' loading="eager" fetchpriority="high"' : ' loading="lazy"';
    out += ' decoding="async" onerror="this.onerror=null;this.removeAttribute(\'srcset\');this.src=\'' +
      u.replace(/'/g, '%27') + '\'"';
    return out;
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
  // opts: {ids, actionLabel, unit, confirmMessage(空=免确认), confirmTitle, labelOf(id),
  //        run(id)->Promise, onItemSuccess(id), onDone(failedIds, successCount)}
  // 确认统一走站内弹窗（Modal），无 Modal 的页面才回退原生 confirm；
  // onItemSuccess 在每项成功后立即回调，调用方据此局部移除该行，不整表刷新。
  async function runBatch(opts) {
    if (batchRunning) { Toast.warning('批量操作进行中，请等待完成'); return null; }
    var ids = (opts.ids || []).slice();
    if (ids.length === 0) { Toast.warning('请先选择要操作的项目'); return null; }
    batchRunning = true;
    if (opts.confirmMessage) {
      var confirmed = await confirmActionPromise({
        title: opts.confirmTitle || ('批量' + (opts.actionLabel || '操作') + '确认'),
        message: opts.confirmMessage,
        confirmText: opts.actionLabel || '确定',
        danger: opts.actionLabel === '删除',
        key: 'batch-confirm'
      });
      if (!confirmed) { batchRunning = false; return null; }
    }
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
          if (opts.onItemSuccess) {
            try { opts.onItemSuccess(ids[i]); } catch (e2) { /* 局部移除失败不影响批量结果 */ }
          }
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

  // ---------- 确认弹窗（统一替代原生 confirm） ----------
  // 原生 confirm 在部分浏览器/自动化环境会被直接取消、样式也不可控，
  // 删除等危险操作统一走站内 Modal：写明对象名，可带缩略图预览。
  // opts: {title, message, detail, thumbnailUrl, thumbnailAlt, confirmText,
  //        cancelText, danger, key}
  // onConfirm 可为 async：返回 false 或抛错时弹窗保留（可重试），
  // 成功后弹窗自动关闭；调用方在 onConfirm 内做请求与局部移除。
  function confirmDialogHtml(opts) {
    var html = '<div class="confirm-dialog">';
    var thumb = safeUrl(opts.thumbnailUrl, '');
    if (thumb) {
      html += '<div class="confirm-dialog__thumb"><img src="' + escapeHtml(thumb) +
        '" alt="' + escapeHtml(opts.thumbnailAlt || '') + '"></div>';
    } else if (opts.danger) {
      html += '<div class="confirm-dialog__icon" aria-hidden="true">⚠️</div>';
    }
    html += '<p class="confirm-dialog__message">' +
      escapeHtml(opts.message || '').replace(/\n/g, '<br>') + '</p>';
    if (opts.detail) {
      html += '<p class="confirm-dialog__detail">' +
        escapeHtml(opts.detail).replace(/\n/g, '<br>') + '</p>';
    }
    html += '</div>';
    return html;
  }

  function confirmAction(opts, onConfirm) {
    opts = opts || {};
    if (typeof Modal !== 'undefined' && Modal && Modal.show) {
      var confirmed = false;
      var backdrop = Modal.show({
        key: opts.key || ('confirm:' + (opts.title || '') + ':' + (opts.message || '')),
        title: opts.title || '确认操作',
        content: confirmDialogHtml(opts),
        confirmText: opts.confirmText || '确定',
        cancelText: opts.cancelText || '取消',
        danger: !!opts.danger,
        guardDirty: false,
        onConfirm: async function() {
          confirmed = true;
          if (typeof onConfirm !== 'function') return true;
          var r = await onConfirm();
          return r !== false;
        }
      });
      if (typeof opts.onCancel === 'function' && typeof setInterval === 'function') {
        var timer = setInterval(function() {
          var gone = !backdrop || !document.body ||
            (typeof document.body.contains === 'function' && !document.body.contains(backdrop));
          if (gone) {
            clearInterval(timer);
            if (!confirmed) opts.onCancel();
          }
        }, 120);
      }
      return backdrop;
    }
    // 无 Modal 组件的页面（如个别前台页）回退原生确认
    var text = (opts.message || '') + (opts.detail ? '\n\n' + opts.detail : '');
    if (window.confirm(text)) {
      if (typeof onConfirm === 'function') return onConfirm();
      return true;
    }
    if (typeof opts.onCancel === 'function') opts.onCancel();
    return null;
  }

  // Promise 版确认（供批量操作等流程式代码 await 用户选择）
  function confirmActionPromise(opts) {
    return new Promise(function(resolve) {
      var settled = false;
      function done(v) { if (!settled) { settled = true; resolve(v); } }
      if (typeof Modal !== 'undefined' && Modal && Modal.show) {
        var backdrop = Modal.show({
          key: (opts && opts.key) || 'confirm-promise',
          title: (opts && opts.title) || '确认操作',
          content: confirmDialogHtml(opts || {}),
          confirmText: (opts && opts.confirmText) || '确定',
          cancelText: (opts && opts.cancelText) || '取消',
          danger: !!(opts && opts.danger),
          guardDirty: false,
          onConfirm: function() { done(true); return true; }
        });
        // 用户点取消/Esc/背景关闭时弹窗被移除，轮询兜底判定为取消
        var timer = typeof setInterval === 'function' ? setInterval(function() {
          if (settled) { clearInterval(timer); return; }
          var gone = !backdrop || !document.body ||
            (typeof document.body.contains === 'function' && !document.body.contains(backdrop));
          if (gone) { clearInterval(timer); done(false); }
        }, 120) : null;
      } else {
        var text = ((opts && opts.message) || '') +
          (opts && opts.detail ? '\n\n' + opts.detail : '');
        done(!!window.confirm(text));
      }
    });
  }

  // 删除确认：默认危险样式 +「删除」按钮文案
  function confirmDelete(opts, onConfirm) {
    opts = opts || {};
    if (!opts.title) opts.title = '删除确认';
    if (!opts.confirmText) opts.confirmText = '删除';
    opts.danger = true;
    return confirmAction(opts, onConfirm);
  }

  // ---------- 列表条目局部移除（淡出动画，不整页/整表刷新） ----------
  function fadeRemove(el, onRemoved) {
    if (!el) { if (onRemoved) onRemoved(); return; }
    if (el.dataset && el.dataset.removing === '1') return;
    if (el.dataset) el.dataset.removing = '1';
    el.classList.add('list-item-removing');
    el.setAttribute('aria-hidden', 'true');
    if (el.querySelectorAll) {
      el.querySelectorAll('button, a, input, select').forEach(function(b) {
        b.disabled = true;
        if (b.tagName === 'A') b.removeAttribute('href');
      });
    }
    setTimeout(function() {
      el.remove();
      if (onRemoved) onRemoved();
    }, 280);
  }

  // 本地删除后分页决策：本页还有条目或已删空全部数据时不重新拉列表（返回 null）；
  // 本页删空但仍有数据时返回应加载的页码（上一页或本页补齐）。
  function pageAfterLocalDelete(totalAfter, currentPage, pageSize, remainingOnPage) {
    totalAfter = Math.max(0, parseInt(totalAfter, 10) || 0);
    currentPage = Math.max(1, parseInt(currentPage, 10) || 1);
    pageSize = Math.max(1, parseInt(pageSize, 10) || 20);
    remainingOnPage = Math.max(0, parseInt(remainingOnPage, 10) || 0);
    if (remainingOnPage > 0 || totalAfter === 0) return null;
    return Math.min(currentPage, Math.max(1, Math.ceil(totalAfter / pageSize)));
  }

  // ---------- 骨架屏 / 空状态（先骨架后内容，避免空白跳动） ----------
  function skeletonRows(cols, rows) {
    cols = Math.max(1, cols || 1);
    rows = Math.max(1, rows || 5);
    var html = '';
    for (var r = 0; r < rows; r++) {
      html += '<tr class="skeleton-row" aria-hidden="true">';
      for (var c = 0; c < cols; c++) {
        html += '<td><span class="panel-skeleton skeleton-line' +
          (c === 0 ? ' skeleton-line--short' : '') + '"></span></td>';
      }
      html += '</tr>';
    }
    return html;
  }

  function skeletonCards(count, cardClass) {
    count = Math.max(1, count || 8);
    var html = '';
    for (var i = 0; i < count; i++) {
      html += '<div class="' + escapeHtml(cardClass || 'skeleton-card') +
        ' panel-skeleton" aria-hidden="true"></div>';
    }
    return html;
  }

  function skeletonList(count) {
    count = Math.max(1, count || 5);
    var html = '<div class="skeleton-list" role="status" aria-label="加载中">';
    for (var i = 0; i < count; i++) {
      html += '<div class="skeleton-list__item" aria-hidden="true">' +
        '<span class="panel-skeleton skeleton-avatar"></span>' +
        '<span class="skeleton-list__lines">' +
        '<span class="panel-skeleton skeleton-line"></span>' +
        '<span class="panel-skeleton skeleton-line skeleton-line--short"></span>' +
        '</span></div>';
    }
    return html + '</div>';
  }

  function emptyStateHtml(icon, title, desc) {
    return '<div class="panel-empty panel-empty--inline">' +
      '<div class="panel-empty__icon" aria-hidden="true">' + escapeHtml(icon || '📭') + '</div>' +
      '<div class="panel-empty__title">' + escapeHtml(title || '暂无数据') + '</div>' +
      (desc ? '<div class="panel-empty__desc">' + escapeHtml(desc) + '</div>' : '') +
      '</div>';
  }

  function tableEmptyRow(cols, icon, title, desc) {
    return '<tr><td colspan="' + Math.max(1, cols || 1) + '">' +
      emptyStateHtml(icon, title, desc) + '</td></tr>';
  }

  // ---------- 操作日志动作中文名（日志页与仪表盘共用一份映射） ----------
  var LOG_ACTION_MAP = {
    'article_create': { text: '创建文章', class: 'create', icon: '📝' },
    'article_update': { text: '更新文章', class: 'update', icon: '✏️' },
    'article_delete': { text: '删除文章', class: 'delete', icon: '🗑️' },
    'article_status_change': { text: '文章状态变更', class: 'status', icon: '🔄' },
    'comment_status_change': { text: '评论审核', class: 'status', icon: '💬' },
    'comment_delete': { text: '删除评论', class: 'delete', icon: '🗑️' },
    'media_delete': { text: '删除媒体', class: 'delete', icon: '🗑️' },
    'media_upload': { text: '上传媒体', class: 'create', icon: '📤' },
    'user_delete': { text: '删除用户', class: 'delete', icon: '🗑️' },
    'user_create': { text: '创建用户', class: 'create', icon: '👤' },
    'user_update': { text: '更新用户', class: 'update', icon: '✏️' },
    'config_update': { text: '更新设置', class: 'update', icon: '⚙️' },
    'mail_config_update': { text: '更新邮件配置', class: 'update', icon: '✉️' },
    'mail_test_send': { text: '发送测试邮件', class: 'status', icon: '✉️' },
    'banner_create': { text: '创建轮播图', class: 'create', icon: '🖼️' },
    'banner_update': { text: '更新轮播图', class: 'update', icon: '✏️' },
    'banner_delete': { text: '删除轮播图', class: 'delete', icon: '🗑️' },
    'category_create': { text: '创建分类', class: 'create', icon: '📁' },
    'category_update': { text: '更新分类', class: 'update', icon: '✏️' },
    'category_delete': { text: '删除分类', class: 'delete', icon: '🗑️' },
    'nav_create': { text: '创建导航', class: 'create', icon: '🧭' },
    'nav_update': { text: '更新导航', class: 'update', icon: '✏️' },
    'nav_delete': { text: '删除导航', class: 'delete', icon: '🗑️' },
    'page_create': { text: '创建页面', class: 'create', icon: '📄' },
    'page_update': { text: '更新页面', class: 'update', icon: '✏️' },
    'page_delete': { text: '删除页面', class: 'delete', icon: '🗑️' },
    'database_reset': { text: '重置数据库', class: 'delete', icon: '⚠️' },
    'user_role_change': { text: '修改用户角色', class: 'status', icon: '🔑' },
    'user_status_change': { text: '用户状态变更', class: 'status', icon: '🔄' },
    'banner_sort': { text: '轮播图排序', class: 'update', icon: '↕️' },
    'category_sort': { text: '分类排序', class: 'update', icon: '↕️' },
    'page_article_add': { text: '添加页面文章', class: 'create', icon: '📄' },
    'page_article_delete': { text: '删除页面文章', class: 'delete', icon: '🗑️' },
    'home_module_delete': { text: '删除首页模块', class: 'delete', icon: '🗑️' },
    'backup_export': { text: '导出备份', class: 'status', icon: '💾' },
    'backup_import': { text: '导入备份', class: 'status', icon: '📥' },
    'database_clear': { text: '清空数据库', class: 'delete', icon: '⚠️' },
    'user_password_reset': { text: '重置用户密码', class: 'status', icon: '🔑' },
    'nav_sort': { text: '导航排序', class: 'update', icon: '↕️' }
  };
  var LOG_TARGET_MAP = {
    'article': '文章', 'comment': '评论', 'media': '媒体', 'user': '用户',
    'config': '设置', 'banner': '轮播图', 'category': '分类', 'nav': '导航',
    'page': '页面', 'database': '数据库'
  };
  function logActionInfo(action) {
    return LOG_ACTION_MAP[action] || { text: action || '未知操作', class: 'status', icon: '📝' };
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
    imgAttrs: imgAttrs,
    escapeAttr: escapeHtml,
    safeUrl: safeUrl,
    parseDate: parseDate,
    debounce: debounce,
    generatePagination: generatePagination,
    confirmAction: confirmAction,
    confirmActionPromise: confirmActionPromise,
    confirmDelete: confirmDelete,
    confirmDialogHtml: confirmDialogHtml,
    fadeRemove: fadeRemove,
    pageAfterLocalDelete: pageAfterLocalDelete,
    skeletonRows: skeletonRows,
    skeletonCards: skeletonCards,
    skeletonList: skeletonList,
    emptyStateHtml: emptyStateHtml,
    tableEmptyRow: tableEmptyRow,
    LOG_ACTION_MAP: LOG_ACTION_MAP,
    LOG_TARGET_MAP: LOG_TARGET_MAP,
    logActionInfo: logActionInfo
  };
})();
