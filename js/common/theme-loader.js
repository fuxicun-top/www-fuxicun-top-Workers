// ========================================
// 文件说明：主题加载器 - 从配置动态应用主题颜色和纪念日黑白模式
// 文件路径：js/common/theme-loader.js
// ========================================

(function() {
  'use strict';

  // 默认颜色值（与 variables.css 一致）
  var DEFAULTS = {
    theme_primary_color: '#2d6a4f',
    theme_primary_light: '#40916c',
    theme_primary_bg: '#f0f7f4',
    theme_secondary_color: '#d4a373'
  };

  // 判断当前页面是否为后台管理页面
  var isAdminPage = window.location.pathname.indexOf('/admin/') === 0 ||
    window.location.pathname.indexOf('/user/') === 0;

  // 从 localStorage 快速读取缓存的主题配置（避免闪烁）
  function applyCachedTheme() {
    try {
      var cached = localStorage.getItem('theme_config');
      if (cached) {
        var config = JSON.parse(cached);
        applyTheme(config);
      }
    } catch (e) {
      // 忽略缓存错误
    }
  }

  // 将十六进制颜色转换为 RGB 分量
  function hexToRgb(hex) {
    hex = hex.replace('#', '');
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    var r = parseInt(hex.substring(0, 2), 16);
    var g = parseInt(hex.substring(2, 4), 16);
    var b = parseInt(hex.substring(4, 6), 16);
    return { r: r, g: g, b: b };
  }

  // 基于主色调生成派生颜色
  function deriveColors(primary) {
    var rgb = hexToRgb(primary);
    // 生成 darker 版本（降低亮度 30%）
    var darkR = Math.max(0, Math.round(rgb.r * 0.7));
    var darkG = Math.max(0, Math.round(rgb.g * 0.7));
    var darkB = Math.max(0, Math.round(rgb.b * 0.7));
    // 生成 lighter 版本（提高亮度 20%）
    var lightR = Math.min(255, Math.round(rgb.r + (255 - rgb.r) * 0.2));
    var lightG = Math.min(255, Math.round(rgb.g + (255 - rgb.g) * 0.2));
    var lightB = Math.min(255, Math.round(rgb.b + (255 - rgb.b) * 0.2));

    return {
      dark: '#' + [darkR, darkG, darkB].map(function(c) { return c.toString(16).padStart(2, '0'); }).join(''),
      light: '#' + [lightR, lightG, lightB].map(function(c) { return c.toString(16).padStart(2, '0'); }).join('')
    };
  }

  // 清明节公历日期（4月几日）：节气算法，21世纪 C=4.81，
  // 日期 = int(年份后两位*0.2422 + C) - int(年份后两位/4)
  // 农历自动换算：用系统内置中国历法（Intl zh-u-ca-chinese）判断某公历日
  // 对应的农历月/日，覆盖远期年份，不再预置公历对照表。
  var LUNAR_MONTHS = { '正月':1,'二月':2,'三月':3,'四月':4,'五月':5,'六月':6,
    '七月':7,'八月':8,'九月':9,'十月':10,'冬月':11,'十一月':11,'腊月':12,'十二月':12 };
  var lunarFmt = null;
  function lunarOf(year, month, day) {
    try {
      if (!lunarFmt) lunarFmt = new Intl.DateTimeFormat('zh-u-ca-chinese', {
        timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric' });
      var parts = {};
      // 正午 UTC 对应上海当日，避免时区跨日
      lunarFmt.formatToParts(new Date(Date.UTC(year, month - 1, day, 4)))
        .forEach(function(part) { parts[part.type] = part.value; });
      var m = String(parts.month || '').replace(/^闰/, '');
      return { month: LUNAR_MONTHS[m] || 0, day: parseInt(parts.day, 10) || 0,
               leap: String(parts.month || '').indexOf('闰') === 0 };
    } catch (e) { return { month: 0, day: 0, leap: false }; }
  }
  // 旧条目只有 lunar:'七月十五' 文案时解析出月/日（兼容迁移）
  function parseLunarLabel(label) {
    var map = { '正':1,'一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10,'冬':11,'腊':12 };
    var mm = String(label || '').match(/^(闰)?(.+?)月(初?[一二三四五六七八九十]+|\d+)$/);
    if (!mm) return null;
    var mon = mm[2] === '十一' ? 11 : mm[2] === '十二' ? 12 : map[mm[2]];
    var dstr = mm[3].replace(/^初/, '');
    var dmap = { '一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10,
      '十一':11,'十二':12,'十三':13,'十四':14,'十五':15,'十六':16,'十七':17,'十八':18,'十九':19,
      '二十':20,'廿一':21,'二十一':21,'廿二':22,'二十二':22,'廿三':23,'二十三':23,'廿四':24,'二十四':24,
      '廿五':25,'二十五':25,'廿六':26,'二十六':26,'廿七':27,'二十七':27,'廿八':28,'二十八':28,'廿九':29,'二十九':29,'三十':30 };
    var day = /^\d+$/.test(dstr) ? parseInt(dstr, 10) : dmap[dstr];
    return mon && day ? { month: mon, day: day } : null;
  }
  function lunarItemMonthDay(item) {
    var m = parseInt(item.lunarMonth, 10), d = parseInt(item.lunarDay, 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 30) return { month: m, day: d };
    return parseLunarLabel(item.lunar);
  }
  // 某年农历月/日对应的公历日期（设置页显示当年日期用），逐日扫描
  function lunarToSolar(year, lunarMonth, lunarDay) {
    for (var t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1); t += 86400000) {
      var dt = new Date(t);
      var l = lunarOf(year, dt.getUTCMonth() + 1, dt.getUTCDate());
      if (!l.leap && l.month === lunarMonth && l.day === lunarDay) {
        return year + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' +
          String(dt.getUTCDate()).padStart(2, '0');
      }
    }
    return null;
  }

  function qingmingDay(year) {
    var y = year % 100;
    return Math.floor(y * 0.2422 + 4.81) - Math.floor(y / 4);
  }

  // 按 Asia/Shanghai 日期判断今天是否为已启用的纪念日
  // 条目格式：{name,type:'annual',month,day,enabled} 每年固定月日；
  // {type:'qingming'} 清明节气当日；{type:'date',date:'YYYY-MM-DD'} 一次性；
  // 兼容旧格式字符串数组 ['YYYY-MM-DD']。
  // 返回今天命中的已启用纪念日条目 {name, note}（无命中返回 null），
  // 黑白判断与公告头条内容共用同一套 Asia/Shanghai 日期逻辑
  function memorialTodayEntry(raw) {
    try {
      var list = JSON.parse(raw || '[]');
      if (!Array.isArray(list)) return null;
      var parts = {};
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(new Date()).forEach(function(part) {
        parts[part.type] = parseInt(part.value, 10);
      });
      var todayStr = parts.year + '-' + String(parts.month).padStart(2, '0') +
        '-' + String(parts.day).padStart(2, '0');
      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        if (typeof item === 'string') {
          if (item === todayStr) return { name: '纪念日', note: '' };
          continue;
        }
        if (!item || item.enabled === false) continue;
        var hit = false;
        if (item.type === 'qingming') {
          hit = parts.month === 4 && parts.day === qingmingDay(parts.year);
        } else if (item.type === 'lunar') {
          // 农历自动换算：今天（上海日期）的农历月/日与条目一致即命中；
          // 闰月不重复命中。旧预置 dates 仅作 Intl 不可用时兜底。
          var md = lunarItemMonthDay(item);
          if (md) {
            var todayLunar = lunarOf(parts.year, parts.month, parts.day);
            hit = !todayLunar.leap && todayLunar.month === md.month && todayLunar.day === md.day;
          }
          if (!hit && item.dates && item.dates[parts.year] === todayStr) hit = true;
        } else if (item.type === 'date') {
          hit = item.date === todayStr;
        } else {
          hit = parseInt(item.month, 10) === parts.month &&
            parseInt(item.day, 10) === parts.day;
        }
        if (hit) {
          return {
            name: String(item.name || '').trim(),
            note: String(item.note || '').trim()
          };
        }
      }
      return null;
    } catch (e) {
      return null;
    }
  }

  function memorialTodayName(raw) {
    var entry = memorialTodayEntry(raw);
    return entry ? entry.name : null;
  }

  function isMemorialToday(raw) {
    return memorialTodayEntry(raw) !== null;
  }

  // 公告头条：仅当天命中已启用纪念日条目（有名称）且后台未关闭显示时渲染，
  // 内容取条目本身「名称 · 说明」；手动开黑白但无对应条目时不显示、不占位，
  // 非黑白日元素直接移除（防顶部空白复发）。单行高度，文字过长横向轮播。
  var pendingBannerText = null; // null=不显示；字符串=待渲染文案（body 未就绪时暂存）

  function syncBannerHeight() {
    var bar = document.getElementById('memorial-banner');
    if (bar && bar.offsetHeight && document.documentElement.style.setProperty) {
      document.documentElement.style.setProperty(
        '--memorial-banner-height', bar.offsetHeight + 'px');
    }
    syncBannerMarquee();
  }

  // 文字宽于头条才轮播：双份文案无缝循环，速度按宽度折算；不溢出则静态居中
  function syncBannerMarquee() {
    var bar = document.getElementById('memorial-banner');
    if (!bar || !bar.querySelector) return;
    var text = bar.querySelector('.memorial-banner__text');
    if (!text || !bar.clientWidth) return;
    var overflow = text.scrollWidth > bar.clientWidth - 32;
    bar.classList.toggle('memorial-banner--marquee', overflow);
    if (overflow && bar.style.setProperty) {
      var seconds = Math.max(8, Math.round((text.scrollWidth + 48) / 60));
      bar.style.setProperty('--memorial-marquee-duration', seconds + 's');
    }
  }

  function renderMemorialBanner() {
    var root = document.documentElement;
    var existing = document.getElementById('memorial-banner');
    if (pendingBannerText === null) {
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      else if (existing && existing.remove) existing.remove();
      root.classList.remove('memorial-banner-on');
      if (root.style.removeProperty) root.style.removeProperty('--memorial-banner-height');
      return;
    }
    root.classList.add('memorial-banner-on');
    if (!document.body) return; // head 阶段先加 class 防跳动，DOMContentLoaded 再插入元素
    var bar = existing;
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'memorial-banner';
      bar.className = 'memorial-banner';
      bar.setAttribute('role', 'note');
      var track = document.createElement('div');
      track.className = 'memorial-banner__track';
      var text = document.createElement('span');
      text.className = 'memorial-banner__text';
      var copy = document.createElement('span');
      copy.className = 'memorial-banner__text memorial-banner__text--copy';
      copy.setAttribute('aria-hidden', 'true');
      track.appendChild(text);
      track.appendChild(copy);
      bar.appendChild(track);
      document.body.insertBefore(bar, document.body.firstChild);
    }
    // textContent 赋值，条目名称/说明不注入 HTML；双份供轮播无缝衔接
    var spans = bar.querySelectorAll('.memorial-banner__text');
    for (var i = 0; i < spans.length; i++) {
      if (spans[i].textContent !== pendingBannerText) spans[i].textContent = pendingBannerText;
    }
    syncBannerHeight();
  }

  function updateMemorialBanner(config, entry) {
    var bannerEnabled = config.theme_memorial_banner_enabled !== 'false';
    if (!entry || !entry.name || !bannerEnabled) {
      pendingBannerText = null;
    } else {
      pendingBannerText = '\uD83D\uDD6F ' + (entry.note
        ? entry.name + ' \u00B7 ' + entry.note
        : entry.name);
    }
    renderMemorialBanner();
  }

  // 应用主题颜色到 CSS 变量
  function applyTheme(config) {
    var root = document.documentElement;
    var primary = config.theme_primary_color || DEFAULTS.theme_primary_color;
    var primaryLight = config.theme_primary_light || DEFAULTS.theme_primary_light;
    var primaryBg = config.theme_primary_bg || DEFAULTS.theme_primary_bg;
    var secondary = config.theme_secondary_color || DEFAULTS.theme_secondary_color;

    var derived = deriveColors(primary);

    root.style.setProperty('--color-primary', primary);
    root.style.setProperty('--color-primary-light', primaryLight);
    root.style.setProperty('--color-primary-lighter', derived.light);
    root.style.setProperty('--color-primary-dark', derived.dark);
    root.style.setProperty('--color-primary-bg', primaryBg);
    root.style.setProperty('--color-secondary', secondary);

    // 纪念日黑白模式仅对前台公开页面生效
    if (isAdminPage) {
      root.classList.remove('memorial-mode');
      root.style.removeProperty('--memorial-filter');
      pendingBannerText = null;
      renderMemorialBanner();
      return;
    }

    var memorialMode = config.theme_memorial_mode === 'true';
    var memorialEntry = memorialTodayEntry(config.theme_memorial_dates);

    if (memorialMode || memorialEntry) {
      root.classList.add('memorial-mode');
    } else {
      root.classList.remove('memorial-mode');
    }
    // 头条只认当天命中的纪念日条目；手动开黑白无条目时不显示头条
    updateMemorialBanner(config, memorialEntry);
  }

  // 立即应用缓存的主题（同步，无闪烁）
  applyCachedTheme();

  // 异步获取最新配置并更新
  function fetchAndApplyTheme() {
    // 清单6：bootstrap 会话内短缓存 60s，站内切换页面不再重复请求；bfcache 返回时由 fx-perf 清除后静默刷新
    if (!isAdminPage) {
      try {
        var cachedBoot = JSON.parse(sessionStorage.getItem('fx-bootstrap') || 'null');
        if (cachedBoot && cachedBoot.at && Date.now() - cachedBoot.at < 60000 && cachedBoot.data) {
          window.__bootstrapData = cachedBoot.data.config ? cachedBoot.data : null;
          applyTheme(cachedBoot.data.config || cachedBoot.data);
          window.__bootstrapPromise = Promise.resolve(cachedBoot.data);
          return;
        }
      } catch (e) { /* 缓存损坏走网络 */ }
    }
    // 首屏只发一次合并请求，数据共享给 header/footer/banner/home 组件
    window.__bootstrapPromise = fetch(isAdminPage ? '/api/config' : '/api/bootstrap')
      .then(function(response) { return response.json(); })
      .then(function(result) {
        if (result.success && result.data) {
          window.__bootstrapData = result.data.config ? result.data : null;
          var config = result.data.config || result.data;
          applyTheme(config);
          // 缓存到 localStorage
          try {
            localStorage.setItem('theme_config', JSON.stringify(config));
            if (!isAdminPage) {
              sessionStorage.setItem('fx-bootstrap',
                JSON.stringify({ at: Date.now(), data: result.data }));
            }
          } catch (e) {
            // 忽略存储错误
          }
          return result.data;
        }
        throw new Error('bootstrap failed');
      });
    window.__bootstrapPromise.catch(function() {
      // 网络错误时使用缓存的配置
    });
  }

  // 页面加载后获取最新配置；公告栏元素等 body 就绪后插入
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
      renderMemorialBanner();
      fetchAndApplyTheme();
    });
  } else {
    renderMemorialBanner();
    fetchAndApplyTheme();
  }
  // 手机端文案换行后高度变化，同步导航下移量
  window.addEventListener('resize', syncBannerHeight);

  // 暴露接口供其他脚本调用（如后台设置页面保存后立即应用主题）
  window.ThemeLoader = {
    applyTheme: applyTheme,
    refresh: fetchAndApplyTheme,
    isMemorialToday: isMemorialToday,
    memorialTodayName: memorialTodayName,
    memorialTodayEntry: memorialTodayEntry,
    qingmingDay: qingmingDay,
    lunarOf: lunarOf,
    lunarToSolar: lunarToSolar,
    parseLunarLabel: parseLunarLabel
  };
})();
