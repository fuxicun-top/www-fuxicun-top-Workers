// ========================================
// 文件说明：底部组件
// 文件路径：js/components/footer.js
// ========================================

(function() {
  'use strict';

  // 默认底部信息
  var defaults = {
    site_name: '福溪村',
    site_description: '福溪村位于广西贺州市富川瑶族自治县，是一座历史悠久、文化底蕴深厚的古村落。这里保存着完好的明清古建筑群，是理学文化的重要传承地。',
    contact_email: 'www@fuxicun.top',
    contact_phone: '',
    contact_address: '广西贺州市富川瑶族自治县朝东镇福溪村',
    icp_number: '',
    copyright_text: '', footer_text:'', footer_links:''
  };

  function initFooter() {
    var footer = document.getElementById('site-footer');
    if (!footer) return;

    renderFooter(defaults);
    loadConfig();
  }

  function loadConfig() {
    API.bootstrap().then(function(result) {
      if (result.success && result.data && result.data.config) {
        result = { success: true, data: result.data.config };
        var config = {};
        for (var key in defaults) {
          config[key] = result.data[key] || defaults[key];
        }
        renderFooter(config);
      }
    }).catch(function() {
      // 加载失败，保持默认
    });
  }

  function footerLinksHtml(config){
    var lines=String(config.footer_links||'').split(/\n/).map(function(s){return s.trim();}).filter(Boolean);
    if(!lines.length) return '<a href="/about">走进福溪</a><a href="/culture">理学文化</a><a href="/scenery">古村风貌</a><a href="/travel">旅游指南</a>';
    return lines.slice(0,10).map(function(l){var p=l.split('|');return '<a href="'+Utils.escapeHtml(Utils.safeUrl((p[1]||'#').trim(),'#'))+'">'+Utils.escapeHtml(p[0].trim())+'</a>';}).join('');
  }
  function renderFooter(config) {
    var footer = document.getElementById('site-footer');
    if (!footer) return;

    var year = new Date().getFullYear();
    var copyright = '';
    if (config.copyright_text) {
      // 从数据库版权文本中提取起始年份，自动追加当前年份
      var match = config.copyright_text.match(/©\s*(\d{4})/);
      if (match) {
        var startYear = match[1];
        copyright = '© ' + startYear + ' - ' + year + ' ' + config.copyright_text.replace(/©\s*\d{4}\s*/, '');
      } else {
        copyright = config.copyright_text;
      }
    } else {
      copyright = '© 2026 - ' + year + ' ' + (config.site_name || '福溪村') + ' All Rights Reserved.';
    }

    footer.innerHTML = '<div class="footer-content">' +
      '<div class="footer-brand">' +
        '<div class="footer-brand__name">' + Utils.escapeHtml(config.site_name || '福溪村') + '</div>' +
        '<p class="footer-brand__desc">' + Utils.escapeHtml(config.site_description || '') + '</p>' +
      '</div>' +
      '<div class="footer-section">' +
        '<h4 class="footer-section__title">快速导航</h4>' +
        '<div class="footer-links">' +
          footerLinksHtml(config) +
        '</div>' +
      '</div>' +
      '<div class="footer-section">' +
        '<h4 class="footer-section__title">社区</h4>' +
        '<div class="footer-links">' +
          '<a href="/news">新闻动态</a>' +
          '<a href="/articles">全部文章</a>' +
          '<a href="/articles?category=villager-stories">村民故事</a>' +
          '<a href="/gallery">图片画廊</a>' +
        '</div>' +
      '</div>' +
      '<div class="footer-section">' +
        '<h4 class="footer-section__title">联系我们</h4>' +
        '<div class="footer-links">' +
          (config.contact_email ? '<a href="mailto:' + Utils.escapeHtml(encodeURIComponent(config.contact_email)) + '">' + Utils.escapeHtml(config.contact_email) + '</a>' : '') +
          (config.contact_phone ? '<a href="tel:' + Utils.escapeHtml(String(config.contact_phone).replace(/[^0-9+\-]/g, '')) + '">' + Utils.escapeHtml(config.contact_phone) + '</a>' : '') +
          (config.contact_address ? '<span class="footer-address">' + Utils.escapeHtml(config.contact_address) + '</span>' : '') +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="footer-bottom">' +
      '<span>' + Utils.escapeHtml(copyright) + '</span>' + (config.footer_text ? '<span>'+Utils.escapeHtml(config.footer_text)+'</span>' : '') +
      (config.icp_number ? '<span>' + Utils.escapeHtml(config.icp_number) + '</span>' : '') +
      '<span><a href="/api-docs.html" style="color:inherit;">公开API</a> | <a href="/terms.html" style="color:inherit;">用户协议</a> | <a href="/privacy.html" style="color:inherit;">隐私政策</a></span>' +
    '</div>';
  }

  document.addEventListener('DOMContentLoaded', initFooter);
})();
