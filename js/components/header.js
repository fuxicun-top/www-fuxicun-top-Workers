// ========================================
// 文件说明：头部导航组件
// 文件路径：js/components/header.js
// ========================================

(function() {
  'use strict';

  // 默认导航（API 加载失败时的降级方案）
  var defaultNavItems = [
    { name: '首页', url: '/', is_external: 0 },
    { name: '走进福溪', url: '/about', is_external: 0 },
    { name: '理学文化', url: '/culture', is_external: 0 },
    { name: '古村风貌', url: '/scenery', is_external: 0 },
    { name: '民族文化', url: '/ethnic', is_external: 0 },
    { name: '旅游指南', url: '/travel', is_external: 0 },
    { name: '新闻动态', url: '/news', is_external: 0 },
    { name: '全部文章', url: '/articles', is_external: 0 }
  ];

  function initHeader() {
    var header = document.getElementById('site-header');
    if (!header) return;

    // 先用默认导航渲染，再异步加载动态导航
    renderNav(defaultNavItems);
    loadDynamicNav();
  }

  function loadDynamicNav() {
    API.bootstrap().then(function(result) {
      if (result.success && result.data) {
        if (result.data.nav && result.data.nav.length > 0) renderNav(result.data.nav);
        applySiteContent(result.data.config || {});
      }
    }).catch(function() {
      // 加载失败，保持默认导航
    });
  }

  function applySiteContent(c) {
    if (c.logo_text) { var el=document.querySelector('.header-logo__text'); if(el) el.textContent=c.logo_text; }
    if (c.search_hot_words) { var hot=document.querySelector('.mobile-search__hot'); if(hot){ hot.innerHTML='热门：'+c.search_hot_words.split(/[,，]/).map(function(w){return w.trim();}).filter(Boolean).slice(0,8).map(function(w){return '<a href="/search.html?q='+encodeURIComponent(w)+'">'+Utils.escapeHtml(w)+'</a>';}).join(''); } }
    // yl预览专属欢迎公告（与正式共用数据库，直接写配置会同步正式站，故按域名隔离；合并正式时改走后台配置）
    if (window.location.hostname==='yl.fuxicun.top' && !(c.announcement_enabled==='true' && c.announcement_text)) { c=Object.assign({},c,{announcement_enabled:'true',announcement_text:'欢迎来到福溪村官网｜千年古村 · 百柱庙 · 潇贺古道 · 火把节，免费开放游览',announcement_link:(c.announcement_link||'https://yl.fuxicun.top/about')}); }
    if (c.announcement_enabled==='true' && c.announcement_text && !document.getElementById('site-announcement')) {
      // 延迟弹出：先让标题/首屏完成绘制，公告不遮标题（PageSpeed 复测指出遮标题）
      if (!window.__fxAnnDelayed) { window.__fxAnnDelayed=true; setTimeout(function(){ applySiteContent(c); }, 1800); return; }
      // 公告浮动卡片（用户定版）：先在右上角显示，再在全屏范围内缓慢浮动，
      // 右上角❌或「我知道了」关闭，关闭后当天不再弹（localStorage 按日期+文案）。
      // 无全屏遮罩不挡操作；悬停/触摸/聚焦暂停浮动；减少动态偏好时静止右上角。
      var today=new Date(); var day=today.getFullYear()+'-'+(today.getMonth()+1)+'-'+today.getDate();
      var storeKey='fuxicun-announcement-closed';
      try{ if(localStorage.getItem(storeKey)===day+'|'+c.announcement_text+'|'+(c.announcement_link||'')) return; }catch(e){}
      var card=document.createElement('div'); card.id='site-announcement'; card.setAttribute('role','dialog'); card.setAttribute('aria-label','公告');
      card.style.cssText='position:fixed;top:calc(var(--header-height,64px) + 12px);bottom:auto;right:16px;height:fit-content;max-height:calc(100dvh - var(--header-height,64px) - 24px);overflow-y:auto;z-index:1000;background:#fff;color:#1f2937;border-radius:16px;width:min(320px,calc(100vw - 32px));padding:24px 22px 20px;box-shadow:0 16px 48px rgba(0,0,0,.28);text-align:center;box-sizing:border-box;will-change:left,top;';
      var closeBtn=document.createElement('button'); closeBtn.type='button'; closeBtn.textContent='\u274c'; closeBtn.setAttribute('aria-label','关闭公告');
      closeBtn.style.cssText='position:absolute;top:8px;right:10px;border:none;background:none;font-size:15px;cursor:pointer;padding:6px;line-height:1;';
      var title=document.createElement('div'); title.textContent='公告';
      title.style.cssText='font-size:17px;font-weight:700;color:#2d6a4f;margin-bottom:10px;';
      var body=document.createElement('div'); body.textContent=c.announcement_text;
      body.style.cssText='font-size:15px;line-height:1.7;margin-bottom:18px;word-break:break-word;';
      var raf=0;
      var closeAnnouncement=function(){ try{localStorage.setItem(storeKey,day+'|'+c.announcement_text+'|'+(c.announcement_link||''));}catch(e){} if(raf)cancelAnimationFrame(raf); if(card.parentNode)card.parentNode.removeChild(card); };
      closeBtn.onclick=closeAnnouncement;
      card.appendChild(closeBtn); card.appendChild(title); card.appendChild(body);
      if(c.announcement_link){
        var linkBtn=document.createElement('a'); linkBtn.href=c.announcement_link; linkBtn.textContent='查看详情';
        linkBtn.style.cssText='display:inline-block;margin:0 6px 0 0;padding:9px 20px;border:1px solid #2d6a4f;border-radius:999px;color:#2d6a4f;text-decoration:none;font-size:15px;';
        linkBtn.onclick=function(){ try{localStorage.setItem(storeKey,day+'|'+c.announcement_text+'|'+(c.announcement_link||''));}catch(e){} };
        card.appendChild(linkBtn);
      }
      var okBtn=document.createElement('button'); okBtn.type='button'; okBtn.textContent='我知道了';
      okBtn.style.cssText='display:inline-block;padding:9px 26px;border:none;border-radius:999px;background:#2d6a4f;color:#fff;font-size:15px;cursor:pointer;';
      okBtn.onclick=closeAnnouncement;
      card.appendChild(okBtn);
      document.body.appendChild(card);
      // 缓慢浮动：右上角起步，斜向匀速漂移，碰边反弹，全屏范围活动
      var reduced=false; try{ reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches; }catch(e){}
      if(!reduced){
        var paused=false, x=0, y=0, vx=-34, vy=26, last=0, started=false; // px/秒，缓慢
        var pause=function(){paused=true;}, resume=function(){paused=false;};
        card.addEventListener('mouseenter',pause); card.addEventListener('mouseleave',resume);
        card.addEventListener('touchstart',pause,{passive:true}); card.addEventListener('touchend',resume);
        card.addEventListener('focusin',pause); card.addEventListener('focusout',resume);
        var step=function(ts){
          if(!card.parentNode) return;
          if(!started){ var r=card.getBoundingClientRect(); x=r.left; y=r.top; card.style.right='auto'; card.style.bottom='auto'; card.style.height='fit-content'; card.style.left=x+'px'; card.style.top=y+'px'; started=true; last=ts; }
          var dt=Math.min((ts-last)/1000,0.05); last=ts;
          if(!paused && dt>0){
            var w=card.offsetWidth, h=card.offsetHeight;
            var maxX=Math.max(window.innerWidth-w-8,8), maxY=Math.max(window.innerHeight-h-8,8);
            // 右上角（导航栏下方）起步向下漂移；上界始终在导航栏下方，不压导航，
            // 延迟1.8秒弹出避开首屏标题绘制；碰四边反弹，高度fit-content不拉长
            var headerH=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-height'))||64;
            var minY=Math.min(headerH+12,maxY);
            x+=vx*dt; y+=vy*dt;
            if(x<=8){x=8;vx=Math.abs(vx);} if(x>=maxX){x=maxX;vx=-Math.abs(vx);}
            if(y<=minY){y=minY;vy=Math.abs(vy);} if(y>=maxY){y=maxY;vy=-Math.abs(vy);}
            card.style.left=x+'px'; card.style.top=y+'px';
          }
          raf=requestAnimationFrame(step);
        };
        raf=requestAnimationFrame(step);
      }
    }
  }
  function renderNav(items) {
    var header = document.getElementById('site-header');
    if (!header) return;

    var navHtml = items.map(function(item) {
      var target = item.is_external ? ' target="_blank" rel="noopener noreferrer"' : '';
      return '<a href="' + Utils.escapeHtml(Utils.safeUrl(item.url, '#')) + '" class="header-nav__link"' + target + '>' + Utils.escapeHtml(item.name) + '</a>';
    }).join('');
    navHtml += '<div class="header-nav__more" style="display:none;"><button class="header-nav__more-btn" onclick="toggleNavMore(event)">更多 ▾</button><div class="header-nav__dropdown"></div></div>';

    var mobileHtml = items.map(function(item) {
      var target = item.is_external ? ' target="_blank" rel="noopener noreferrer"' : '';
      return '<a href="' + Utils.escapeHtml(Utils.safeUrl(item.url, '#')) + '" class="mobile-nav__link"' + target + '>' + Utils.escapeHtml(item.name) + '</a>';
    }).join('');

    var isSearchPage = /^\/search(\.html)?$/.test(window.location.pathname);
    var headerSearchHtml = isSearchPage ? '' :
        '<form class="header-search" role="search" onsubmit="return submitSiteSearch(event)">' +
          '<input type="search" class="header-search__input" id="header-search-input" placeholder="搜索全站" aria-label="搜索全站" autocomplete="off">' +
          '<button type="submit" class="header-search__btn" aria-label="搜索">搜索</button>' +
          '<div class="header-search__drop" id="header-search-drop" style="display:none"></div>' +
        '</form>' +
        '<button class="header-search-icon" onclick="toggleMobileSearch()" aria-label="搜索">' +
          '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.5" y2="16.5"/></svg>' +
        '</button>';
    var mobileSearchHtml = isSearchPage ? '' :
    '<div class="mobile-search" id="mobile-search" style="display:none">' +
      '<form role="search" onsubmit="return submitSiteSearch(event)">' +
        '<input type="search" id="mobile-search-input" placeholder="搜索文章、图片、视频、分类" aria-label="搜索全站" autocomplete="off">' +
        '<button type="submit">搜索</button>' +
      '</form>' +
      '<div class="mobile-search__hot">热门：' +
        ['百柱庙', '火把节', '潇贺古道', '耍春牛', '春节路线'].map(function(w) {
          return '<a href="/search.html?q=' + encodeURIComponent(w) + '">' + w + '</a>';
        }).join('') +
      '</div>' +
    '</div>';

    header.innerHTML = '<div class="header-inner">' +
      '<a href="/" class="header-logo">' +
        '<img src="/images/logo/logo-icon.svg" alt="福溪村" class="header-logo__img">' +
        '<span class="header-logo__text">福溪村</span>' +
      '</a>' +
      '<nav class="header-nav">' + navHtml + '</nav>' +
      '<div class="header-actions">' + headerSearchHtml +
        '<div data-auth="logged-out"><a href="/login.html" class="btn btn-outline btn-sm">登录</a></div>' +
        '<div data-auth="logged-in" style="display:none" class="header-user">' +
          '<button class="header-user__toggle" onclick="toggleUserDropdown(this)" aria-label="用户菜单">' +
            Utils.avatarHtml('', 'header-user__avatar', '', true) +
          '</button>' +
          '<div class="header-user__dropdown" id="user-dropdown">' +
            '<a href="/user/profile.html" class="header-user__dropdown-item">个人中心</a>' +
            '<a href="/admin/index.html" data-auth="admin" style="display:none" class="header-user__dropdown-item">后台管理</a>' +
            '<div class="header-user__dropdown-divider"></div>' +
            '<button class="header-user__dropdown-item header-user__dropdown-item--danger" onclick="Auth.logout()">退出登录</button>' +
          '</div>' +
        '</div>' +
        '<button class="header-menu-btn" onclick="toggleMobileMenu(this)">' +
          '<span></span><span></span><span></span>' +
        '</button>' +
      '</div>' +
    '</div>' +
    mobileSearchHtml +
    '<div class="mobile-nav" id="mobile-nav">' +
      mobileHtml +
      '<div data-auth="logged-out" style="margin-top:16px;padding-top:16px;border-top:1px solid var(--color-border-light);">' +
        '<a href="/login.html" class="mobile-nav__link">登录</a>' +
        '<a href="/register.html" class="mobile-nav__link">注册</a>' +
      '</div>' +
      '<div data-auth="logged-in" style="display:none;margin-top:16px;padding-top:16px;border-top:1px solid var(--color-border-light);">' +
        '<div style="display:flex;align-items:center;gap:8px;padding:0 16px 12px;">' +
          Utils.avatarHtml('', 'header-user__avatar', 'width:32px;height:32px;', true) +
        '</div>' +
        '<a href="/user/profile.html" class="mobile-nav__link">个人中心</a>' +
        '<a href="/admin/index.html" data-auth="admin" style="display:none" class="mobile-nav__link">后台管理</a>' +
        '<a href="#" onclick="Auth.logout();return false;" class="mobile-nav__link">退出登录</a>' +
      '</div>' +
    '</div>';

    setActiveNav();
    initScrollEffect(header);
    Auth.updateUI();
    setTimeout(checkNavOverflow, 100);
    if (!window.__navResizeBound) { window.__navResizeBound = true; window.addEventListener('resize', checkNavOverflow); }
  }

  function checkNavOverflow() {
    var nav = document.querySelector('.header-nav');
    if (!nav) return;
    var links = Array.from(nav.querySelectorAll('.header-nav__link'));
    var moreWrap = nav.querySelector('.header-nav__more');
    var dropdown = nav.querySelector('.header-nav__dropdown');
    if (!moreWrap || !dropdown) return;

    // 先显示所有链接，隐藏更多按钮
    links.forEach(function(l) { l.style.display = ''; });
    moreWrap.style.display = 'none';

    var navWidth = nav.offsetWidth;
    var moreWidth = 70;
    var usedWidth = 0;
    var hiddenLinks = [];

    for (var i = 0; i < links.length; i++) {
      var linkWidth = links[i].offsetWidth + 24; // gap --spacing-xl
      if (usedWidth + linkWidth + (i < links.length - 1 ? moreWidth : 0) > navWidth) {
        hiddenLinks.push(links[i]);
        links[i].style.display = 'none';
      }
      usedWidth += linkWidth;
    }

    if (hiddenLinks.length > 0) {
      moreWrap.style.display = 'inline-block';
      dropdown.innerHTML = hiddenLinks.map(function(l) {
        return '<a href="' + Utils.escapeHtml(Utils.safeUrl(l.getAttribute('href'), '#')) + '" class="header-nav__dropdown-link">' + Utils.escapeHtml(l.textContent) + '</a>';
      }).join('');
    }
  }

  // 导航更多按钮下拉（全局函数供 onclick 调用）
  window.toggleNavMore = function(e) {
    e.stopPropagation();
    var dropdown = e.target.nextElementSibling;
    dropdown.style.display = getComputedStyle(dropdown).display === 'none' ? 'block' : 'none';
  };

  function setActiveNav() {
    var path = window.location.pathname;
    var links = document.querySelectorAll('.header-nav__link');
    links.forEach(function(link) {
      var href = link.getAttribute('href');
      if (href === path || (href !== '/' && path.startsWith(href.replace('.html', '')))) {
        link.classList.add('header-nav__link--active');
      }
    });
  }

  function initScrollEffect(header) {
    if (window.__headerScrollBound) return; window.__headerScrollBound = true;
    window.addEventListener('scroll', function() {
      if (window.scrollY > 10) {
        header.classList.add('site-header--scrolled');
      } else {
        header.classList.remove('site-header--scrolled');
      }
    });
  }

  window.toggleMobileMenu = function(btn) {
    btn.classList.toggle('active');
    document.getElementById('mobile-nav').classList.toggle('active');
  };

  window.toggleUserDropdown = function(btn) {
    var dropdown = document.getElementById('user-dropdown');
    if (!dropdown) return;
    var isOpen = dropdown.classList.toggle('header-user__dropdown--open');
    btn.classList.toggle('header-user__toggle--active', isOpen);
  };

  // 点击下拉菜单外部关闭
  document.addEventListener('click', function(e) {
    // 关闭用户下拉
    var dropdown = document.getElementById('user-dropdown');
    if (dropdown && dropdown.classList.contains('header-user__dropdown--open')) {
      if (!e.target.closest('.header-user')) {
        dropdown.classList.remove('header-user__dropdown--open');
        var toggle = dropdown.parentElement.querySelector('.header-user__toggle');
        if (toggle) toggle.classList.remove('header-user__toggle--active');
      }
    }
    // 关闭导航更多下拉
    var navDropdown = document.querySelector('.header-nav__dropdown');
    if (navDropdown && navDropdown.style.display === 'block') {
      if (!e.target.closest('.header-nav__more')) {
        navDropdown.style.display = 'none';
      }
    }
  });

  // 全站搜索：提交跳结果页；桌面输入时下拉快速结果
  window.submitSiteSearch = function(e) {
    e.preventDefault();
    var input = e.target.querySelector('input[type="search"]');
    var q = input ? input.value.trim() : '';
    if (!q) return false;
    try {
      var hist = JSON.parse(localStorage.getItem('fx-search-history') || '[]');
      hist = [q].concat(hist.filter(function(h) { return h !== q; })).slice(0, 8);
      localStorage.setItem('fx-search-history', JSON.stringify(hist));
    } catch (err) {}
    window.location.href = '/search.html?q=' + encodeURIComponent(q);
    return false;
  };

  window.toggleMobileSearch = function() {
    var box = document.getElementById('mobile-search');
    if (!box) return;
    var show = box.style.display === 'none';
    box.style.display = show ? 'block' : 'none';
    if (show) { var i = document.getElementById('mobile-search-input'); if (i) i.focus(); }
  };

  var searchTimer = null;
  document.addEventListener('input', function(e) {
    if (!e.target || e.target.id !== 'header-search-input') return;
    var drop = document.getElementById('header-search-drop');
    if (!drop) return;
    var q = e.target.value.trim();
    clearTimeout(searchTimer);
    if (q.length < 1) { drop.style.display = 'none'; return; }
    drop.innerHTML = '<div class="fx-skel" style="height:36px;margin:8px"></div>' +
      '<div class="fx-skel" style="height:36px;margin:8px"></div>';
    drop.style.display = 'block';
    searchTimer = setTimeout(function() {
      fetch('/api/public/v1/search/all?q=' + encodeURIComponent(q) + '&limit=5')
        .then(function(r) { return r.json(); })
        .then(function(res) {
          var cur = document.getElementById('header-search-input');
          if (!cur || cur.value.trim() !== q) return; // 过期结果丢弃（清单17）
          if (!res.success || !res.data) { drop.style.display = 'none'; return; }
          var g = res.data.groups || {};
          var html = '';
          (g.articles || []).slice(0, 5).forEach(function(a) {
            html += '<a class="header-search__item" href="/articles/' + encodeURIComponent(a.slug || a.id) + '">' +
              '<span class="header-search__tag">文章</span>' + Utils.escapeHtml(a.title) + '</a>';
          });
          (g.categories || []).slice(0, 3).forEach(function(c) {
            html += '<a class="header-search__item" href="/articles?category=' + encodeURIComponent(c.slug) + '">' +
              '<span class="header-search__tag">分类</span>' + Utils.escapeHtml(c.name) + '</a>';
          });
          if (!html) html = '<div class="header-search__empty">没有找到相关内容</div>';
          else html += '<a class="header-search__all" href="/search.html?q=' + encodeURIComponent(q) + '">查看全部结果</a>';
          drop.innerHTML = html;
          drop.style.display = 'block';
        }).catch(function() { drop.style.display = 'none'; });
    }, 300);
  });

  document.addEventListener('click', function(e) {
    var drop = document.getElementById('header-search-drop');
    if (drop && drop.style.display === 'block' && !e.target.closest('.header-search')) {
      drop.style.display = 'none';
    }
  });

  document.addEventListener('DOMContentLoaded', initHeader);
})();
