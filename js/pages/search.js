// 全站搜索结果页：分组展示文章/图片/视频/分类/页面，关键词高亮
(function () {
  'use strict';
  var HOT = ['百柱庙', '火把节', '潇贺古道', '耍春牛', '春节路线', '理学文化'];

  function esc(s) { return Utils.escapeHtml(String(s == null ? '' : s)); }
  function hl(text, terms) {
    var out = esc(text);
    terms.forEach(function (t) {
      if (!t) return;
      var re = new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      out = out.replace(re, '<mark class="search-hl">$&</mark>');
    });
    return out;
  }
  function localUrl(u) {
    try { var x = new URL(u); return x.pathname + x.search; } catch (e) { return u || '#'; }
  }

  function renderHot() {
    if(!renderHot._loaded){renderHot._loaded=true;fetch('/api/bootstrap').then(function(r){return r.json();}).then(function(r){var w=r&&r.data&&r.data.config&&r.data.config.search_hot_words;if(w){HOT=w.split(/[,，]/).map(function(x){return x.trim();}).filter(Boolean).slice(0,8);renderHot();}}).catch(function(){});}
    var hist = [];
    try { hist = JSON.parse(localStorage.getItem('fx-search-history') || '[]'); } catch (e) {}
    function row(label, words) {
      return '<div class="search-hot__row"><span class="search-hot__label">' + label + '</span>' +
        words.map(function (w) {
          return '<a href="/search.html?q=' + encodeURIComponent(w) + '">' + esc(w) + '</a>';
        }).join('') + '</div>';
    }
    var html = row('热门搜索：', HOT);
    if (hist.length) html += row('最近搜索：', hist);
    document.getElementById('search-hot').innerHTML = html;
  }

  function group(title, count, inner) {
    if (!inner) return '';
    return '<section class="search-group"><h2 class="search-group__title">' + title +
      '<span class="search-group__count">' + count + '</span></h2>' + inner + '</section>';
  }

  function render(data, q) {
    var terms = q.split(/\s+/).filter(Boolean);
    var g = data.groups || {};
    var html = '';

    html += group('文章', (g.articles || []).length, (g.articles || []).length ? '<div class="search-list">' + (g.articles || []).map(function (a) {
      return '<a class="search-item" href="' + esc(localUrl(a.url)) + '">' +
        (a.cover_image ? '<img class="search-item__cover" src="' + esc(a.cover_image) + '"' + Utils.imgAttrs(a.cover_image, '200px') + ' alt="" width="400" height="225">' : '') +
        '<span class="search-item__body">' +
          '<span class="search-item__title">' + hl(a.title, terms) + '</span>' +
          '<span class="search-item__snippet">' + hl(a.snippet || a.excerpt || '', terms) + '</span>' +
          '<span class="search-item__meta">' +
            (a.category && a.category.name ? '<span class="search-item__cat">' + esc(a.category.name) + '</span>' : '') +
            (a.published_at ? '<span>' + esc(String(a.published_at).slice(0, 10)) + '</span>' : '') +
          '</span>' +
        '</span></a>';
    }).join('') + '</div>' : '');

    html += group('图片', (g.images || []).length,
      (g.images || []).length ? '<div class="search-images">' + g.images.map(function (im) {
        return '<a class="search-image" href="' + esc(localUrl(im.url)) + '">' +
          '<img src="' + esc(im.image_url) + '"' + Utils.imgAttrs(im.image_url, '(max-width:768px) 50vw, 400px') + ' alt="' + esc(im.caption || '') + '" width="800" height="600">' +
          '<span class="search-image__cap">' + hl(im.caption || im.article_title || '', terms) + '</span></a>';
      }).join('') + '</div>' : '');

    html += group('视频', (g.videos || []).length, (g.videos || []).length ? '<div class="search-list">' + (g.videos || []).map(function (v) {
      return '<a class="search-item" href="' + esc(localUrl(v.url)) + '">' +
        '<span class="search-item__body">' +
          '<span class="search-item__title">' + hl(v.title || v.article_title || '视频', terms) + '</span>' +
          '<span class="search-item__meta"><span class="search-item__cat">视频</span>' +
            (v.article_title ? ' · 来自文章《' + esc(v.article_title) + '》' : '') + '</span>' +
        '</span></a>';
    }).join('') + '</div>' : '');

    html += group('分类', (g.categories || []).length,
      (g.categories || []).length ? '<div class="search-chips">' + g.categories.map(function (c) {
        return '<a href="' + esc(localUrl(c.url)) + '">' + hl(c.name, terms) + '（' + c.article_count + '篇）</a>';
      }).join('') + '</div>' : '');

    html += group('页面', (g.pages || []).length, (g.pages || []).length ? '<div class="search-list">' + (g.pages || []).map(function (p) {
      return '<a class="search-item" href="' + esc(localUrl(p.url)) + '">' +
        '<span class="search-item__body">' +
          '<span class="search-item__title">' + hl(p.title, terms) + '</span>' +
          '<span class="search-item__snippet">' + hl(p.snippet || '', terms) + '</span>' +
        '</span></a>';
    }).join('') + '</div>' : '');

    var status = document.getElementById('search-status');
    if (!data.total) {
      status.textContent = '';
      document.getElementById('search-results').innerHTML =
        '<div class="search-empty">没有找到与「' + esc(q) + '」相关的内容，换个关键词试试，如：百柱庙、火把节、潇贺古道。</div>';
      return;
    }
    status.textContent = '「' + q + '」共找到 ' + data.total + ' 条结果';
    document.getElementById('search-results').innerHTML = html;
  }

  var searchSeq = 0;
  function doSearch(q) {
    var status = document.getElementById('search-status');
    if (!q) { status.textContent = '输入关键词搜索全站文章、图片、视频与分类。'; return; }
    var seq = ++searchSeq;
    status.textContent = '正在搜索…';
    // 骨架屏同尺寸占位（与结果卡同高），结果到达不跳版
    document.getElementById('search-results').innerHTML =
      '<div class="fx-skel fx-skel-search-item"></div>'.repeat(4);
    fetch('/api/public/v1/search/all?q=' + encodeURIComponent(q) + '&limit=20')
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (seq !== searchSeq) return; // 过期结果丢弃
        if (!res.success) throw new Error(res.message || '搜索失败');
        render(res.data, q);
      })
      .catch(function () {
        if (seq !== searchSeq) return;
        status.textContent = '';
        document.getElementById('search-results').innerHTML =
          '<div class="search-empty">搜索失败，请稍后重试。</div>';
      });
  }

  function syncHeroHeight() {
    var hero = document.querySelector('.search-hero');
    if (hero) document.documentElement.style.setProperty('--search-hero-height', hero.offsetHeight + 'px');
  }

  document.addEventListener('DOMContentLoaded', function () {
    renderHot();
    syncHeroHeight();
    window.addEventListener('resize', syncHeroHeight);
    if (window.ResizeObserver) {
      var heroEl = document.querySelector('.search-hero');
      if (heroEl) new ResizeObserver(syncHeroHeight).observe(heroEl);
    }
    var q = (new URLSearchParams(window.location.search).get('q') || '').trim();
    var input = document.getElementById('search-input');
    input.value = q;
    if (q) document.title = '搜索「' + q + '」 - 福溪村';
    doSearch(q);
    document.getElementById('search-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var v = input.value.trim();
      if (!v) return;
      window.history.replaceState(null, '', '/search.html?q=' + encodeURIComponent(v));
      doSearch(v);
    });
    // 输入防抖 300ms 实时搜索（清单17），不整页跳转
    var debounceTimer = null;
    input.addEventListener('input', function () {
      clearTimeout(debounceTimer);
      var v = input.value.trim();
      debounceTimer = setTimeout(function () {
        if (!v) return;
        window.history.replaceState(null, '', '/search.html?q=' + encodeURIComponent(v));
        doSearch(v);
      }, 300);
    });
  });
})();
