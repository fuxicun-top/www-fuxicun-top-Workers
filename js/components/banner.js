// ========================================
// 文件说明：轮播图组件
// 文件路径：js/components/banner.js
// ========================================

var Banner = (function() {
  'use strict';

  var current = 0;
  var total = 0;
  var timer = null;
  var container = null;

  function init(elementId) {
    container = document.getElementById(elementId);
    if (!container) return;
    loadBanners();
  }

  // 默认轮播图（API 加载失败或未安装时的降级方案）
  var defaultBanners = [
    { title: '千年古村 · 山水人和', subtitle: '宋代理学鼻祖周敦颐后裔聚居地', image_url: '/cdn/images/banners/banner1.webp' },
    { title: '120 根木柱 · 24 座古戏台', subtitle: '明清古建筑群与岭南瑶族建筑融合的典范', image_url: '/cdn/images/banners/banner2.webp' },
    { title: '潇贺古道 · 三省通衢', subtitle: '湘桂粤三省交界处的中国传统村落', image_url: '/cdn/images/banners/banner3.webp' }
  ];

  function loadBanners() {
    // 服务端已直出轮播：直接接管自动播放，不推倒重渲染（防闪烁/图片重载）
    if (container.dataset && container.dataset.ssr) {
      total = container.querySelectorAll('.banner__slide').length;
      startAutoPlay();
      return;
    }
    render(defaultBanners);
    // 异步加载动态数据
    API.bootstrap().then(function(result) {
      if (result.success && result.data && result.data.banners && result.data.banners.length > 0) {
        var same = result.data.banners.length === defaultBanners.length && result.data.banners.every(function(b,i){ return b.image_url===defaultBanners[i].image_url && b.title===defaultBanners[i].title; });
        if (!same) render(result.data.banners); // 与默认相同不重渲染，避免图片重载闪烁
      }
    }).catch(function() {
      // 加载失败，保持默认轮播图
    });
  }

  function render(banners) {
    total = banners.length;

    var html = '<div class="banner__slides" id="banner-slides">';
    banners.forEach(function(b, i) {
      html += '<div class="banner__slide">' +
        '<img src="' + Utils.escapeHtml(Utils.safeUrl(b.image_url, '/cdn/images/banners/banner1.webp')) + '"' + Utils.imgAttrs(Utils.safeUrl(b.image_url, '/cdn/images/banners/banner1.webp'), '100vw', i===0) + ' alt="' + Utils.escapeHtml(b.title) + '" width="1600" height="500">' +
        '<div class="banner__overlay">' +
          '<h2 class="banner__title">' + Utils.escapeHtml(b.title) + '</h2>' +
          (b.subtitle ? '<p class="banner__subtitle">' + Utils.escapeHtml(b.subtitle) + '</p>' : '') +
        '</div>' +
      '</div>';
    });
    html += '</div>';

    if (total > 1) {
      html += '<div class="banner__dots" id="banner-dots">';
      banners.forEach(function(_, i) {
        html += '<div class="banner__dot' + (i === 0 ? ' active' : '') + '" onclick="Banner.goTo(' + i + ')"></div>';
      });
      html += '</div>';
      html += '<div class="banner__arrow banner__arrow--prev" onclick="Banner.prev()">&#8249;</div>';
      html += '<div class="banner__arrow banner__arrow--next" onclick="Banner.next()">&#8250;</div>';
    }

    container.innerHTML = html;
    startAutoPlay();
  }

  function goTo(index) {
    current = index;
    var slides = document.getElementById('banner-slides');
    if (slides) {
      slides.style.transform = 'translateX(-' + (current * 100) + '%)';
    }
    updateDots();
  }

  function next() {
    goTo((current + 1) % total);
  }

  function prev() {
    goTo((current - 1 + total) % total);
  }

  function updateDots() {
    var dots = document.querySelectorAll('.banner__dot');
    dots.forEach(function(dot, i) {
      dot.classList.toggle('active', i === current);
    });
  }

  function startAutoPlay() {
    stopAutoPlay();
    timer = setInterval(next, 5000);
  }

  function stopAutoPlay() {
    if (timer) clearInterval(timer);
  }

  return {
    init: init,
    goTo: goTo,
    next: next,
    prev: prev
  };
})();
