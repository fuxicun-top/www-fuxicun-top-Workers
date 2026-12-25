// ========================================
// 文件说明：分页组件
// 文件路径：js/components/pagination.js
// ========================================

var Pagination = (function() {
  'use strict';

  /**
   * 渲染分页组件
   * 支持两种调用方式：
   * 后台：Pagination.render('pagination', page, totalPages, 'PageName.goToPage')
   * 前台：Pagination.render(container, total, page, pageSize, function(newPage) {...})
   */
  // 解析 'ArticlesPage.goToPage' 这类带点号的全局回调名
  function resolveCallback(name) {
    if (typeof name === 'function') return name;
    var parts = String(name || '').split('.');
    var ctx = typeof window !== 'undefined' ? window : globalThis;
    var fn = ctx;
    for (var i = 0; i < parts.length; i++) {
      if (fn == null) return function() {};
      ctx = fn;
      fn = fn[parts[i]];
    }
    return typeof fn === 'function' ? function(p) { fn.call(ctx, p); } : function() {};
  }

  function render(containerIdOrEl, pageOrTotal, totalPagesOrPage, onPageChangeOrPageSize, maybeCallback) {
    var container;
    var page;
    var totalPages;
    var onPageChange;

    // 判断调用方式：第5个参数存在说明是前台调用
    if (typeof maybeCallback === 'function') {
      // 前台调用：render(container, total, page, pageSize, callback)
      container = containerIdOrEl;
      var total = pageOrTotal;
      page = totalPagesOrPage;
      var pageSize = onPageChangeOrPageSize;
      onPageChange = maybeCallback;
      totalPages = Math.ceil(total / pageSize) || 1;
    } else if (typeof maybeCallback === 'string') {
      // 前台调用变体：render(container, total, page, pageSize, 'funcName')
      container = containerIdOrEl;
      var total = pageOrTotal;
      page = totalPagesOrPage;
      var pageSize = onPageChangeOrPageSize;
      totalPages = Math.ceil(total / pageSize) || 1;
      onPageChange = function(p) { resolveCallback(maybeCallback)(p); };
    } else {
      // 后台调用：render('pagination', page, totalPages, 'PageName.goToPage')
      var containerId = containerIdOrEl;
      container = document.getElementById(containerId);
      page = pageOrTotal;
      totalPages = totalPagesOrPage;
      var funcName = onPageChangeOrPageSize;
      onPageChange = function(p) { resolveCallback(funcName)(p); };
    }

    // 后台调用可传第 5 参 { total, pageSize } 显示区间
    var rangeInfo = '';
    if (maybeCallback && typeof maybeCallback === 'object' && maybeCallback.total !== undefined) {
      var t = parseInt(maybeCallback.total, 10) || 0;
      var ps = parseInt(maybeCallback.pageSize, 10) || 20;
      if (t > 0) {
        var from = (Math.max(1, parseInt(page, 10) || 1) - 1) * ps + 1;
        var to = Math.min(t, from + ps - 1);
        rangeInfo = '<span class="pagination__range">第 ' + from + '-' + to + ' 条 / 共 ' + t + ' 条</span>';
      }
    }

    totalPages = Math.max(0, parseInt(totalPages, 10) || 0);
    page = totalPages > 0
      ? Math.min(Math.max(1, parseInt(page, 10) || 1), totalPages)
      : 1;
    if (!container) return;
    container.classList.add('pagination');
    if (totalPages <= 1) {
      container.innerHTML = rangeInfo;
      container.style.display = rangeInfo ? '' : 'none';
      return;
    }
    container.style.display = '';

    var pages = Utils.generatePagination(page, totalPages);
    var html = rangeInfo;

    html += '<button type="button" class="pagination__item' + (page <= 1 ? ' pagination__item--disabled' : '') + '" aria-label="上一页"' +
      (page > 1 ? ' data-page="' + (page - 1) + '"' : ' disabled') + '>&laquo;</button>';

    pages.forEach(function(p) {
      if (p === '...') {
        html += '<span class="pagination__info">...</span>';
      } else {
        html += '<button type="button" class="pagination__item' + (p === page ? ' pagination__item--active' : '') + '"' +
          (p === page ? ' aria-current="page"' : '') +
          ' data-page="' + p + '">' + p + '</button>';
      }
    });

    html += '<button type="button" class="pagination__item' + (page >= totalPages ? ' pagination__item--disabled' : '') + '" aria-label="下一页"' +
      (page < totalPages ? ' data-page="' + (page + 1) + '"' : ' disabled') + '>&raquo;</button>';
    html += '<span class="pagination__jump">跳至 <input type="number" class="pagination__jump-input" min="1" max="' + totalPages +
      '" value="' + page + '" aria-label="跳转页码"> 页 <button type="button" class="pagination__item pagination__jump-btn">跳转</button></span>';

    container.innerHTML = html;

    function go(newPage) {
      newPage = Math.min(Math.max(1, parseInt(newPage, 10) || 1), totalPages);
      if (newPage !== page && onPageChange) {
        onPageChange(newPage);
        if (window.scrollTo && !(container.closest && container.closest('.table-pagination,.log-pagination,.panel-content,.admin-content'))) window.scrollTo({ top: 0, behavior: 'smooth' }); // 前台翻页回顶，后台不滚整页
      }
    }
    container.onclick = function(e) {
      if (e.target.classList && e.target.classList.contains('pagination__jump-btn')) {
        var input = container.querySelector('.pagination__jump-input');
        if (input) go(input.value);
        return;
      }
      var target = e.target.closest('[data-page]');
      if (target && !target.classList.contains('pagination__item--disabled')) {
        go(target.getAttribute('data-page'));
      }
    };
    var jumpInput = container.querySelector('.pagination__jump-input');
    if (jumpInput) {
      jumpInput.onkeydown = function(e) { if (e.key === 'Enter') go(jumpInput.value); };
    }
  }

  // 按屏幕自适应每页数量：列数(读网格实际列数) x 行数，保证整行填满不留空；
  // 高屏(>=1050)多一行填满下方，矮屏/横屏(<=620)少一行。rowsByCols 如 {2:6,3:5,4:4}
  function adaptivePageSize(container, rowsByCols) {
    var el = typeof container === 'string' ? document.getElementById(container) : container;
    var cols = 0;
    if (el && window.getComputedStyle) {
      var tpl = getComputedStyle(el).gridTemplateColumns || '';
      if (tpl && tpl !== 'none') cols = tpl.trim().split(/\s+/).length;
    }
    if (!cols) cols = window.innerWidth > 1024 ? 4 : window.innerWidth > 768 ? 3 : 2;
    var keys = Object.keys(rowsByCols).map(Number).sort(function(a,b){return a-b;});
    var useCols = keys[0];
    keys.forEach(function(k){ if (cols >= k) useCols = k; });
    var rows = rowsByCols[useCols];
    if (window.innerHeight >= 1050) rows += 1;
    else if (window.innerHeight <= 620) rows = Math.max(2, rows - 1);
    return useCols * rows;
  }

  // 每页数量变化时锚定当前页第一项所在的新页码，内容不跳乱
  function pageForAnchor(firstIndex, newPageSize) {
    return Math.floor(Math.max(0, firstIndex) / Math.max(1, newPageSize)) + 1;
  }

  // 表格/列表类自适应：sizes=[手机,平板,PC]，高屏+step、矮屏-step
  function adaptiveListSize(sizes, step) {
    var w = window.innerWidth;
    var size = w < 640 ? sizes[0] : w < 1024 ? sizes[1] : sizes[2];
    if (window.innerHeight >= 1050) size += step;
    else if (window.innerHeight <= 620) size = Math.max(step, size - step);
    return size;
  }

  // 窗口尺寸变化时每页数量自适应：锚定当前页第一项，内容不跳乱。
  // getInfo() 返回 {page,size,ready}；reload(newPage,newSize)，未就绪时 newPage=null 只更新数量
  function onAdaptiveResize(calc, getInfo, reload) {
    var timer = null;
    window.addEventListener('resize', function() {
      clearTimeout(timer);
      timer = setTimeout(function() {
        var next = calc();
        var info = getInfo();
        if (next === info.size) return;
        if (!info.ready) { reload(null, next); return; }
        reload(pageForAnchor((info.page - 1) * info.size, next), next);
      }, 300);
    });
  }

  return { render: render, resolveCallback: resolveCallback, adaptivePageSize: adaptivePageSize, adaptiveListSize: adaptiveListSize, pageForAnchor: pageForAnchor, onAdaptiveResize: onAdaptiveResize };
})();
