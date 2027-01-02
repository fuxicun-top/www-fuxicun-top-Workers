// ========================================
// 文件说明：文章列表页脚本
// 文件路径：js/pages/articles.js
// ========================================

(function() {
  'use strict';

  var currentPage = 1;
  var currentCategory = '';
  var pageSize = 12;
  var loadedOnce = false;

  function init() {
    // 从 URL 获取分类参数
    var params = new URLSearchParams(window.location.search);
    currentCategory = params.get('category') || '';
    currentPage = Math.max(1, parseInt(params.get('page'), 10) || 1);

    if (currentCategory) {
      // 指定分类：隐藏筛选栏，更新页面标题
      var filterEl = document.getElementById('category-filter');
      if (filterEl) filterEl.style.display = 'none';
      updateCategoryTitle(currentCategory);
    } else {
      // 全部文章：显示分类筛选
      loadCategories();
    }

    pageSize = calcPageSize();
    loadArticles();
    var resizeTimer = null;
    window.addEventListener('resize', function() {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function() {
        var next = calcPageSize();
        if (next === pageSize || !loadedOnce) { pageSize = next; return; }
        var firstIndex = (currentPage - 1) * pageSize;
        pageSize = next;
        currentPage = Pagination.pageForAnchor(firstIndex, pageSize);
        loadArticles();
      }, 300);
    });
  }

  function calcPageSize() {
    // 1列x8行=8 / 2列x6行=12 / 3列x5行=15，高屏多一行、矮屏少一行，整行填满
    return (typeof Pagination !== 'undefined' && Pagination.adaptivePageSize)
      ? Pagination.adaptivePageSize('articles-list', { 1: 8, 2: 6, 3: 5, 4: 4 }) : CONFIG.PAGE_SIZE;
  }

  // 根据分类 slug 更新页面标题和面包屑
  function updateCategoryTitle(slug) {
    var categoryInfo = {
      'village-news': { name: '新闻动态', subtitle: '福溪村最新动态和新闻' },
      'lixue-culture': { name: '理学文化', subtitle: '周敦颐理学思想与福溪村理学传承' },
      'architecture': { name: '古建筑', subtitle: '福溪村明清古建筑群介绍' },
      'folk-custom': { name: '民俗风情', subtitle: '瑶族民俗文化与传统节庆' },
      'travel-guide': { name: '旅游攻略', subtitle: '福溪村旅游指南与推荐路线' },
      'villager-stories': { name: '村民故事', subtitle: '福溪村村民的故事与生活' },
      'announcements': { name: '通知公告', subtitle: '村委会通知与重要公告' },
      'villager-share': { name: '村民分享', subtitle: '村民生活分享与交流' },
      'visitor-share': { name: '游客分享', subtitle: '游客游记与体验分享' }
    };
    var info = categoryInfo[slug] || { name: '文章列表', subtitle: '' };
    document.title = info.name + ' - 福溪村';

    // 显示面包屑并更新文字
    var breadcrumbNav = document.querySelector('.main-content .breadcrumb');
    if (breadcrumbNav) breadcrumbNav.classList.add('is-visible');
    var breadcrumb = document.querySelector('.breadcrumb__current');
    if (breadcrumb) breadcrumb.textContent = info.name;

    // 显示分类页面标题
    var header = document.getElementById('articles-page-header');
    var title = document.getElementById('articles-page-title');
    var subtitle = document.getElementById('articles-page-subtitle');
    if (header && title) {
      title.textContent = info.name;
      if (subtitle && info.subtitle) subtitle.textContent = info.subtitle;
      header.classList.add('is-visible');
    }
  }

  // 默认分类（API 不可用时显示，按 sort_order 排列）
  var defaultCategories = [
    { name: '通知公告', slug: 'announcements' },
    { name: '村内新闻', slug: 'village-news' },
    { name: '理学文化', slug: 'lixue-culture' },
    { name: '古建筑', slug: 'architecture' },
    { name: '民俗风情', slug: 'folk-custom' },
    { name: '旅游攻略', slug: 'travel-guide' },
    { name: '村民故事', slug: 'villager-stories' },
    { name: '村民分享', slug: 'villager-share' },
    { name: '游客分享', slug: 'visitor-share' }
  ];

  async function loadCategories() {
    try {
      var result = await API.get('/categories');
      if (result.success && result.data.length > 0) {
        renderCategories(result.data);
        return;
      }
    } catch (e) {
      // API 失败
    }
    // API 不可用时使用默认分类
    renderCategories(defaultCategories);
  }

  function renderCategories(categories) {
    var container = document.getElementById('category-filter');
    container.classList.add('articles-filter--responsive');

    var html = '<div class="filter-btns"><button class="filter-btn active" data-category="">全部</button>';
    categories.forEach(function(cat) {
      html += '<button class="filter-btn" data-category="' + Utils.escapeHtml(cat.slug) + '">' + Utils.escapeHtml(cat.name) + '</button>';
    });
    html += '</div>';
    html += '<div class="filter-more" style="display:none;"><button class="filter-btn filter-more__btn">更多 ▾</button><div class="filter-more__dropdown"></div></div>';

    container.innerHTML = html;

    // 绑定筛选事件
    bindFilterEvents(container);

    // 检测溢出并折叠
    setTimeout(function() { checkOverflow(container); }, 50);
    window.addEventListener('resize', function() { checkOverflow(container); });
  }

  function bindFilterEvents(container) {
    container.querySelectorAll('.filter-btn').forEach(function(btn) {
      if (btn.classList.contains('filter-more__btn')) return;
      btn.onclick = function() {
        currentCategory = this.dataset.category;
        currentPage = 1;
        container.querySelectorAll('.filter-btn').forEach(function(b) { b.classList.remove('active'); });
        this.classList.add('active');
        document.title = currentCategory ? this.textContent + ' - 福溪村' : '全部文章 - 福溪村';
        var breadcrumb = document.querySelector('.breadcrumb__current');
        if (breadcrumb) breadcrumb.textContent = currentCategory ? this.textContent : '全部文章';
        // 关闭下拉
        var dropdown = container.querySelector('.filter-more__dropdown');
        if (dropdown) dropdown.style.display = 'none';
        loadArticles();
      };
    });

    // 更多按钮点击
    var moreBtn = container.querySelector('.filter-more__btn');
    if (moreBtn) {
      moreBtn.onclick = function(e) {
        e.stopPropagation();
        var dropdown = container.querySelector('.filter-more__dropdown');
        dropdown.style.display = getComputedStyle(dropdown).display === 'none' ? 'block' : 'none';
      };
    }

    // 点击外部关闭下拉
    document.addEventListener('click', function() {
      var dropdown = container.querySelector('.filter-more__dropdown');
      if (dropdown) dropdown.style.display = 'none';
    });
  }

  function checkOverflow(container) {
    var btnsWrap = container.querySelector('.filter-btns');
    var moreWrap = container.querySelector('.filter-more');
    var dropdown = container.querySelector('.filter-more__dropdown');
    if (!btnsWrap || !moreWrap) return;

    var btns = Array.from(btnsWrap.querySelectorAll('.filter-btn'));
    var containerWidth = container.offsetWidth;
    var moreWidth = 80; // "更多"按钮预估宽度
    var usedWidth = 0;
    var hiddenBtns = [];

    // 先显示所有按钮测量
    btns.forEach(function(b) { b.style.display = ''; });
    moreWrap.style.display = 'none';

    for (var i = 0; i < btns.length; i++) {
      var btnWidth = btns[i].offsetWidth + 8; // gap
      if (usedWidth + btnWidth + (i < btns.length - 1 ? moreWidth : 0) > containerWidth) {
        hiddenBtns.push(btns[i]);
        btns[i].style.display = 'none';
      }
      usedWidth += btnWidth;
    }

    if (hiddenBtns.length > 0) {
      moreWrap.style.display = 'inline-block';
      dropdown.innerHTML = hiddenBtns.map(function(b) {
        var isActive = b.dataset.category === currentCategory;
        return '<button class="filter-btn filter-dropdown__btn' + (isActive ? ' active' : '') + '" data-category="' + Utils.escapeHtml(b.dataset.category) + '">' + Utils.escapeHtml(b.textContent) + '</button>';
      }).join('');
      var moreBtn = moreWrap.querySelector('.filter-more__btn');
      if (moreBtn) moreBtn.classList.toggle('active', hiddenBtns.some(function(b) { return b.dataset.category === currentCategory; }));

      // 绑定下拉按钮事件
      dropdown.querySelectorAll('.filter-dropdown__btn').forEach(function(btn) {
        btn.onclick = function(e) {
          e.stopPropagation();
          currentCategory = this.dataset.category;
          currentPage = 1;
          container.querySelectorAll('.filter-btn').forEach(function(b) { b.classList.remove('active'); });
          this.classList.add('active');
          document.title = currentCategory ? this.textContent + ' - 福溪村' : '全部文章 - 福溪村';
          var breadcrumb = document.querySelector('.breadcrumb__current');
          if (breadcrumb) breadcrumb.textContent = currentCategory ? this.textContent : '全部文章';
          dropdown.style.display = 'none';
          loadArticles();
        };
      });
    }
  }

  async function loadArticles() {
    var container = document.getElementById('articles-list');
    // 服务端直出首屏：第一页无筛选直接接管，不重复请求/不闪骨架屏
    if (container.dataset && container.dataset.ssr && currentPage === 1 && !currentCategory) {
      delete container.dataset.ssr;
      loadedOnce = true;
      renderPagination(parseInt(container.dataset.total, 10) || 12, 1, 12);
      return;
    }
    // 显示加载状态
    container.innerHTML = '<div class="skeleton" style="height:300px;"></div><div class="skeleton" style="height:300px;"></div><div class="skeleton" style="height:300px;"></div>';

    try {
      var params = { page: currentPage, pageSize: pageSize };
      if (currentCategory) params.category = currentCategory;

      var result = await API.get('/articles', params);
      if (result.success) {
        var list = result.data.list || [];
        var total = result.data.total || 0;
        var respPageSize = result.data.pageSize || pageSize;
        // 页码越界自动回退到最后一页
        if (list.length === 0 && total > 0 && currentPage > 1) {
          currentPage = Math.max(1, Math.ceil(total / respPageSize));
          loadArticles();
          return;
        }
        if (list.length > 0) {
          renderArticles(list);
          loadedOnce = true;
          renderPagination(total, result.data.page, respPageSize);
        } else {
          container.innerHTML = '<div class="empty-state">暂无文章</div>';
          clearPagination();
        }
      } else {
        container.innerHTML = '<div class="empty-state">加载失败，请稍后重试</div>';
        clearPagination();
      }
    } catch (e) {
      container.innerHTML = '<div class="empty-state">加载失败，请稍后重试</div>';
      clearPagination();
    }
  }

  function renderArticles(articles) {
    var container = document.getElementById('articles-list');

    if (!articles || articles.length === 0) {
      container.innerHTML = '<div class="empty-state">暂无文章</div>';
      return;
    }

    var html = articles.map(function(article) {
      var date = Utils.formatDate(article.published_at || article.created_at);
      var cover = Utils.safeUrl(article.cover_image, '/images/default-cover.svg');
      // 优先使用 slug 友好 URL，否则使用传统 ID URL
      var articleUrl = article.slug ? '/articles/' + encodeURIComponent(article.slug) : '/article-detail.html?id=' + encodeURIComponent(article.id);

      return '<div class="card article-card">' +
        '<a href="' + articleUrl + '" class="card__image-link">' +
          '<img src="' + Utils.escapeHtml(cover) + '"' + Utils.imgAttrs(cover, '(max-width:768px) 100vw, 400px') + ' alt="' + Utils.escapeHtml(article.title) + '" class="card__image" width="800" height="450">' +
        '</a>' +
        '<div class="card__body">' +
          (article.category_name ? '<span class="card__category">' + Utils.escapeHtml(article.category_name) + '</span>' : '') +
          '<h3 class="card__title"><a href="' + articleUrl + '">' + Utils.escapeHtml(article.title) + '</a></h3>' +
          '<p class="card__summary">' + Utils.escapeHtml(article.summary || '') + '</p>' +
          '<div class="card__meta">' +
            '<span class="card__author">' + Utils.escapeHtml(article.author_name || '匿名') + '</span>' +
            '<span class="card__date">' + date + '</span>' +
            '<span class="card__views">' + Utils.escapeHtml(article.views || 0) + ' 浏览</span>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    container.innerHTML = html;
  }

  function clearPagination() {
    var el = document.getElementById('pagination');
    if (el) el.innerHTML = '';
  }

  function renderPagination(total, page, pageSize) {
    var container = document.getElementById('pagination');
    if (typeof Pagination !== 'undefined') {
      Pagination.render(container, total, page, pageSize, function(newPage) {
        currentPage = newPage;
        loadArticles();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
