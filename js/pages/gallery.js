// ========================================
// 文件说明：图片画廊页脚本
// 文件路径：js/pages/gallery.js
// ========================================

(function() {
  'use strict';

  var currentPage = 1;
  var images = [];
  var currentIndex = 0;

  function init() {
    loadGallery();
    bindKeyboard();
  }

  // 默认图片画廊（API 不可用时显示，与首页一致）
  var defaultGalleryImages = [
    { url: '/cdn/images/scenery/ancient-architecture.webp', name: '古建筑群' },
    { url: '/cdn/images/culture/ai-lian-tang.webp', name: '爱莲堂' },
    { url: '/cdn/images/culture/lecture.webp', name: '讲学堂' },
    { url: '/cdn/images/ethnic/dance.webp', name: '民俗活动' },
    { url: '/cdn/images/ethnic/yao-people.webp', name: '瑶族风情' },
    { url: '/cdn/images/about/village-overview.webp', name: '福溪全景' }
  ];

  async function loadGallery() {
    var container = document.getElementById('gallery-list');
    container.innerHTML = '<div class="skeleton" style="height:220px;border-radius:var(--radius-lg);"></div>'.repeat(4);

    try {
      var result = await API.get('/media', { type: 'image', page: currentPage, pageSize: 12 });
      if (result.success) {
        images = result.data.list || [];
        if (images.length === 0 && (result.data.total || 0) > 0 && currentPage > 1) {
          currentPage = Math.max(1, Math.ceil(result.data.total / (result.data.pageSize || 12)));
          loadGallery();
          return;
        }
        if (images.length > 0) {
          renderGallery(images);
          renderPagination(result.data.total, result.data.page, result.data.pageSize);
        } else {
          // 无上传图片，显示默认画廊
          images = defaultGalleryImages;
          renderGallery(images);
        }
      } else {
        images = defaultGalleryImages;
        renderGallery(images);
      }
    } catch (e) {
      // API 失败，显示默认画廊
      images = defaultGalleryImages;
      renderGallery(images);
    }
  }

  function renderGallery(items) {
    var container = document.getElementById('gallery-list');
    if (!items || items.length === 0) {
      container.innerHTML = '<div class="empty-state">暂无图片</div>';
      return;
    }

    container.innerHTML = items.map(function(item, index) {
      var url = Utils.safeUrl(item.url || ('https://assets.fuxicun.top/' + encodeURIComponent(item.filename || '')), '/cdn/images/default/gallery.webp');
      // 只显示管理员设置的标题/有意义的中文标题，裸文件名不显示
      var name = item.title || item.name || '';

      return '<div class="gallery-masonry__item" onclick="GalleryPage.openLightbox(' + index + ')">' +
        '<img src="' + Utils.escapeHtml(url) + '" alt="' + Utils.escapeHtml(name || '福溪村图片') + '" loading="lazy" decoding="async">' +
        (name ? '<div class="gallery-masonry__overlay">' +
          '<div class="gallery-masonry__name">' + Utils.escapeHtml(name) + '</div>' +
        '</div>' : '') +
      '</div>';
    }).join('');
  }

  function renderPagination(total, page, pageSize) {
    var container = document.getElementById('pagination');
    if (container && !(total > pageSize)) container.innerHTML = '';
    if (typeof Pagination !== 'undefined' && total > pageSize) {
      Pagination.render(container, total, page, pageSize, function(newPage) {
        currentPage = newPage;
        loadGallery();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
  }

  function openLightbox(index) {
    currentIndex = index;
    updateLightbox();
    document.getElementById('lightbox').classList.add('active');
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    document.getElementById('lightbox').classList.remove('active');
    document.body.style.overflow = '';
  }

  function prevImage() {
    currentIndex = (currentIndex - 1 + images.length) % images.length;
    updateLightbox();
  }

  function nextImage() {
    currentIndex = (currentIndex + 1) % images.length;
    updateLightbox();
  }

  function updateLightbox() {
    var item = images[currentIndex];
    if (!item) return;
    var url = Utils.safeUrl(item.url || ('https://assets.fuxicun.top/' + encodeURIComponent(item.filename || '')), '/cdn/images/default/gallery.webp');
    document.getElementById('lightbox-image').src = url;
    document.getElementById('lightbox-image').alt = item.title || item.name || '福溪村图片';
    var caption = item.title || item.name || '';
    document.getElementById('lightbox-info').textContent = (caption ? caption + ' · ' : '') + (currentIndex + 1) + ' / ' + images.length;
  }

  function bindKeyboard() {
    document.addEventListener('keydown', function(e) {
      if (!document.getElementById('lightbox').classList.contains('active')) return;
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowLeft') prevImage();
      if (e.key === 'ArrowRight') nextImage();
    });
  }

  window.GalleryPage = {
    openLightbox: openLightbox,
    closeLightbox: closeLightbox,
    prevImage: prevImage,
    nextImage: nextImage
  };

  document.addEventListener('DOMContentLoaded', init);
})();
