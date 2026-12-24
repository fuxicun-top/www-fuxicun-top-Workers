// ========================================
// 文件说明：弹窗组件
// 文件路径：js/components/modal.js
// onConfirm 返回 false 或 Promise resolve(false)/reject 时不关闭，保留输入
// ========================================

var Modal = (function() {
  'use strict';

  var stack = [];

  function show(options) {
    options = options || {};
    // 单例：同一 key 的弹窗已打开时直接返回已有的，不再叠加
    // （防止连点编辑/删除按钮弹出多个窗口）
    if (options.key) {
      for (var i = 0; i < stack.length; i++) {
        if (stack[i].dataset.modalKey === options.key) return stack[i];
      }
    }
    var backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    if (options.key) backdrop.dataset.modalKey = options.key;

    var modal = document.createElement('div');
    modal.className = 'modal' + (options.danger ? ' modal--danger' : '') +
      (options.className ? ' ' + options.className : '');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    if (options.contentWidth) {
      modal.style.width = options.contentWidth;
      modal.style.maxWidth = 'calc(100vw - 32px)';
    }

    var showConfirm = options.showConfirm !== false && !!options.onConfirm;
    var html = '<div class="modal-header">' +
      '<h3 class="modal-title">' + Utils.escapeHtml(options.title || '提示') + '</h3>' +
      '<button type="button" class="modal-close" data-modal-close aria-label="关闭">&times;</button>' +
    '</div>';

    html += '<div class="modal-body">' + (options.content || '') + '</div>';

    if (options.showFooter !== false) {
      html += '<div class="modal-footer">';
      if (options.showCancel !== false) {
        html += '<button type="button" class="btn btn-outline" data-modal-close>' + Utils.escapeHtml(options.cancelText || '取消') + '</button>';
      }
      if (showConfirm) {
        html += '<button type="button" class="btn ' + (options.danger ? 'btn-danger' : 'btn-primary') +
          ' modal-confirm-btn">' + Utils.escapeHtml(options.confirmText || '确定') + '</button>';
      }
      html += '</div>';
    }

    modal.innerHTML = html;
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
    stack.push(backdrop);

    var submitting = false;
    // 未保存守卫：表单字段与打开时快照不一致时，关闭前先确认丢弃
    var dirtySnapshot = null;
    function fieldValues() {
      var vals = [];
      backdrop.querySelectorAll('input, textarea, select').forEach(function(el) {
        if (el.type === 'hidden' || el.type === 'file') return;
        vals.push((el.id || el.name || '') + '=' + (el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value));
      });
      return vals.join('\n');
    }
    // 延迟快照：容忍打开后程序回填（如编辑弹窗异步填充）
    setTimeout(function() { if (dirtySnapshot === null) dirtySnapshot = fieldValues(); }, 400);
    backdrop._modalIsDirty = function() {
      if (options.guardDirty === false) return false;
      if (typeof options.isDirty === 'function') return !!options.isDirty();
      return dirtySnapshot !== null && fieldValues() !== dirtySnapshot;
    };
    function closeThis(force) {
      if (submitting) return; // 提交中禁止关闭，避免以为取消其实已提交
      if (!force && backdrop._modalIsDirty()) {
        if (!window.confirm('弹窗里有未保存的修改，确定要关闭并丢弃吗？')) return;
      }
      var idx = stack.indexOf(backdrop);
      if (idx !== -1) stack.splice(idx, 1);
      backdrop.remove();
      document.removeEventListener('keydown', onKeydown, true);
    }
    backdrop._modalClose = closeThis;

    function onKeydown(e) {
      if (e.key === 'Escape' && stack[stack.length - 1] === backdrop) {
        e.preventDefault();
        closeThis();
      }
    }
    document.addEventListener('keydown', onKeydown, true);

    backdrop.querySelectorAll('[data-modal-close]').forEach(function(btn) {
      btn.onclick = closeThis;
    });

    if (showConfirm) {
      var confirmBtn = backdrop.querySelector('.modal-confirm-btn');
      // 兼容旧代码按 id 取确认按钮（仅最上层弹窗保留该 id）
      stack.forEach(function(b) {
        var old = b.querySelector('.modal-confirm-btn');
        if (old) old.removeAttribute('id');
      });
      confirmBtn.id = 'modal-confirm-btn';
      confirmBtn.onclick = function() {
        if (confirmBtn.disabled) return;
        var result;
        try {
          result = options.onConfirm();
        } catch (e) {
          return; // 同步异常不关闭
        }
        if (result && typeof result.then === 'function') {
          submitting = true;
          confirmBtn.disabled = true;
          var originalText = confirmBtn.textContent;
          confirmBtn.textContent = '处理中…';
          backdrop.querySelectorAll('[data-modal-close]').forEach(function(b) { b.disabled = true; });
          result.then(function(v) {
            submitting = false;
            confirmBtn.disabled = false;
            confirmBtn.textContent = originalText;
            backdrop.querySelectorAll('[data-modal-close]').forEach(function(b) { b.disabled = false; });
            if (v !== false && options.closeOnConfirm !== false) closeThis(true); // 保存成功关闭，跳过未保存守卫
          }, function() {
            submitting = false;
            confirmBtn.disabled = false;
            confirmBtn.textContent = originalText;
            backdrop.querySelectorAll('[data-modal-close]').forEach(function(b) { b.disabled = false; });
            // Promise reject 不关闭，保留输入可重试
          });
        } else if (result !== false && options.closeOnConfirm !== false) {
          closeThis(true);
        }
      };
    }

    backdrop.onclick = function(e) {
      if (e.target === backdrop) closeThis();
    };

    // 焦点落点：危险操作默认聚焦「取消」防误触回车；
    // 普通弹窗不抢焦点，避免打断调用方对输入框的聚焦
    if (options.danger) {
      setTimeout(function() {
        var target = backdrop.querySelector('[data-modal-close].btn');
        if (target && target.focus) target.focus();
      }, 30);
    }

    return backdrop;
  }

  // 立即打开的加载弹窗：点击后先给反馈，数据回来再关掉换正式弹窗。
  // 返回 backdrop；调用方在打开正式弹窗前应检查它是否仍在文档中
  // （用户已手动关闭则不要再弹出）。
  function showLoading(title, text, key) {
    return show({
      title: title || '加载中',
      key: key || 'modal-loading',
      content: '<div class="modal-loading" role="status" aria-live="polite">' +
        '<span class="modal-loading__spinner" aria-hidden="true"></span>' +
        '<span class="modal-loading__text">' + Utils.escapeHtml(text || '数据加载中…') + '</span></div>',
      showConfirm: false,
      cancelText: '取消'
    });
  }

  function confirm(message, onConfirm, options) {
    options = options || {};
    return show({
      key: options.key || ('confirm:' + message),
      title: options.title || '确认操作',
      content: '<div class="modal-confirm"><div class="modal-icon">&#9888;</div><p class="modal-message">' +
        Utils.escapeHtml(message).replace(/\n/g, '<br>') + '</p></div>',
      onConfirm: onConfirm,
      confirmText: options.confirmText || '确定',
      cancelText: options.cancelText || '取消',
      danger: !!options.danger,
      className: 'modal-confirm'
    });
  }

  // 是否有弹窗带未保存修改（供 401 跳登录前提示）
  function hasUnsaved() {
    return stack.some(function(b) { return b._modalIsDirty && b._modalIsDirty(); });
  }

  // 关闭最上层弹窗（程序主动关闭，如保存成功后，跳过未保存守卫）
  function close() {
    var backdrop = stack[stack.length - 1] || document.querySelector('.modal-backdrop');
    if (!backdrop) return;
    if (backdrop._modalClose) backdrop._modalClose(true);
    else backdrop.remove();
  }

  // 按 key 关闭指定弹窗（如下层详情弹窗上叠了确认弹窗时，只关详情）
  function closeByKey(key) {
    for (var i = stack.length - 1; i >= 0; i--) {
      if (stack[i].dataset.modalKey === key) {
        if (stack[i]._modalClose) stack[i]._modalClose(true);
        else stack[i].remove();
        return true;
      }
    }
    return false;
  }

  return {
    show: show,
    showLoading: showLoading,
    confirm: confirm,
    close: close,
    closeByKey: closeByKey,
    hasUnsaved: hasUnsaved
  };
})();
