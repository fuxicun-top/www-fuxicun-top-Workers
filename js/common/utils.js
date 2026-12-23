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

  return {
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
