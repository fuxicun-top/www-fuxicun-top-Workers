// ========================================
// 文件说明：网站设置脚本
// 文件路径：js/admin/settings.js
// ========================================

(function() {
  'use strict';

  var DEFAULT_COLORS = {
    theme_primary_color: '#2d6a4f',
    theme_primary_light: '#40916c',
    theme_primary_bg: '#f0f7f4',
    theme_secondary_color: '#d4a373'
  };

  var memorialDates = [];
  var configLoaded = false;
  var settingsDirty = false;

  function markDirty() {
    if (!configLoaded) return;
    settingsDirty = true;
    window.__unsavedContent = true;
    var btn = document.getElementById('btn-save');
    if (btn && !btn.dataset.dirtyLabel) {
      btn.dataset.dirtyLabel = '1';
      btn.textContent = '保存设置（有未保存修改）';
    }
    var hint = document.getElementById('settings-unsaved-hint');
    if (hint) hint.style.display = 'block';
  }
  function clearDirty() {
    settingsDirty = false;
    window.__unsavedContent = false;
    var btn = document.getElementById('btn-save');
    if (btn) { delete btn.dataset.dirtyLabel; btn.textContent = '保存设置'; }
    var hint = document.getElementById('settings-unsaved-hint');
    if (hint) hint.style.display = 'none';
  }

  // 中国大陆默认纪念日清单（与后端 schema.js 种子保持一致）
  // 克制原则：仅国家公祭日默认启用，其余可选默认关，避免过度变灰；
  // 中元/寒衣为农历节日，系统按农历自动换算（type:'lunar' + lunarMonth/lunarDay）
  var DEFAULT_MEMORIALS = [
    {"name": "二七纪念日", "type": "annual", "month": 2, "day": 7, "enabled": false, "builtin": true, "note": "《全国年节及纪念日放假办法》列明，纪念1923年京汉铁路工人大罢工死难者；纪念可选"},
    {"name": "清明节", "type": "qingming", "enabled": false, "builtin": true, "note": "节气当日（4月4日或5日逐年浮动），传统祭祖扫墓，非法定哀悼日；民俗可选"},
    {"name": "汶川地震纪念日（全国防灾减灾日）", "type": "annual", "month": 5, "day": 12, "enabled": false, "builtin": true, "note": "2009年起国务院批准5月12日为全国防灾减灾日，悼念2008年汶川地震遇难者；较适合黑白，可选"},
    {"name": "五卅纪念日", "type": "annual", "month": 5, "day": 30, "enabled": false, "builtin": true, "note": "《全国年节及纪念日放假办法》列明，纪念1925年五卅惨案死难者；纪念可选"},
    {"name": "七七抗战纪念日", "type": "annual", "month": 7, "day": 7, "enabled": false, "builtin": true, "note": "《全国年节及纪念日放假办法》列明，纪念1937年卢沟桥事变、全民族抗战爆发；纪念可选"},
    {"name": "唐山大地震纪念日", "type": "annual", "month": 7, "day": 28, "enabled": false, "builtin": true, "note": "纪念1976年唐山大地震24万余遇难者，非国家设立纪念日；较适合黑白，可选"},
    {"name": "中元节", "type": "lunar", "lunar": "七月十五", "lunarMonth": 7, "lunarDay": 15, "enabled": false, "builtin": true, "note": "农历七月十五传统祭祖节（部分地区七月十四），系统按农历自动换算公历日期；民俗可选"},
    {"name": "九一八事变纪念日", "type": "annual", "month": 9, "day": 18, "enabled": false, "builtin": true, "note": "多地鸣警报纪念，非立法国家纪念日；较适合黑白，可选"},
    {"name": "烈士纪念日", "type": "annual", "month": 9, "day": 30, "enabled": false, "builtin": true, "note": "2014年立法设立、《英雄烈士保护法》明确，国家举行纪念烈士活动；较适合黑白，可选"},
    {"name": "寒衣节", "type": "lunar", "lunar": "十月初一", "lunarMonth": 10, "lunarDay": 1, "enabled": false, "builtin": true, "note": "农历十月初一传统祭祖节，为逝者送寒衣，系统按农历自动换算公历日期；民俗可选"},
    {"name": "南京大屠杀死难者国家公祭日", "type": "annual", "month": 12, "day": 13, "enabled": true, "builtin": true, "note": "2014年全国人大常委会立法设立，全国网站变灰惯例；唯一默认启用"}
  ];

  function normalizeMemorials(list) {
    if (!Array.isArray(list)) return [];
    return list.map(function(item) {
      if (typeof item === 'string') {
        return { name: '纪念日', type: 'date', date: item, enabled: true };
      }
      if (item && item.type === 'lunar' && !(item.lunarMonth && item.lunarDay) &&
          window.ThemeLoader && window.ThemeLoader.parseLunarLabel) {
        var md = window.ThemeLoader.parseLunarLabel(item.lunar);
        if (md) { item.lunarMonth = md.month; item.lunarDay = md.day; }
        delete item.dates;
      }
      return item;
    }).filter(function(item) { return item && item.name; });
  }

  function memorialDateLabel(item) {
    if (item.type === 'qingming') {
      var year = new Date().getFullYear();
      var day = window.ThemeLoader && window.ThemeLoader.qingmingDay
        ? window.ThemeLoader.qingmingDay(year) : 5;
      return '清明节气当日（' + year + '年4月' + day + '日）';
    }
    if (item.type === 'lunar') {
      var md = (item.lunarMonth && item.lunarDay)
        ? { month: item.lunarMonth, day: item.lunarDay }
        : (window.ThemeLoader && window.ThemeLoader.parseLunarLabel
            ? window.ThemeLoader.parseLunarLabel(item.lunar) : null);
      var label = '农历' + (item.lunar || (md ? md.month + '月' + md.day + '日' : ''));
      if (md && window.ThemeLoader && window.ThemeLoader.lunarToSolar) {
        var year = new Date().getFullYear();
        var solar = window.ThemeLoader.lunarToSolar(year, md.month, md.day);
        if (solar) label += '（' + year + '年公历' + solar.slice(5).replace('-', '月') + '日，自动换算）';
      }
      return label;
    }
    if (item.type === 'date') return item.date + '（一次性）';
    return '每年' + item.month + '月' + item.day + '日';
  }

  function init() {
    if (!Admin.init()) return;
    // 加载成功前禁用保存，防止加载失败时整表覆盖现有配置
    document.getElementById('btn-save').disabled = true;
    loadConfig();
    setupColorPickers();
    setupMemorialDates();

    document.getElementById('btn-save').onclick = function() {
      saveConfig();
    };

    document.getElementById('btn-reset-colors').onclick = function() {
      resetColors();
    };

    loadMailConfig();
    document.getElementById('btn-mail-save').onclick = function() { saveMailConfig(); };
    document.getElementById('btn-mail-test').onclick = function() { sendMailTest(); };

    var form = document.getElementById('config-form');
    if (form) {
      form.addEventListener('input', markDirty);
      form.addEventListener('change', markDirty);
    }
    window.addEventListener('beforeunload', function(e) {
      if (settingsDirty) {
        e.preventDefault();
        e.returnValue = '网站设置有未保存的修改，确定离开吗？';
      }
    });
  }

  function setupColorPickers() {
    var colorInputs = document.querySelectorAll('.color-picker-input');
    colorInputs.forEach(function(input) {
      var textInput = document.querySelector('.color-picker-text[data-for="' + input.name + '"]');

      input.addEventListener('input', function() {
        if (textInput) textInput.value = input.value;
        previewTheme();
      });

      if (textInput) {
        textInput.addEventListener('input', function() {
          var val = textInput.value;
          if (/^#[0-9a-fA-F]{6}$/.test(val)) {
            input.value = val;
            previewTheme();
          }
        });
      }
    });
  }

  // 实时预览主题颜色
  function previewTheme() {
    if (!window.ThemeLoader) return;
    var config = {};
    Object.keys(DEFAULT_COLORS).forEach(function(key) {
      var input = document.querySelector('[name="' + key + '"]');
      if (input) config[key] = input.value;
    });
    config.theme_memorial_dates = JSON.stringify(memorialDates);
    var memorialMode = document.getElementById('theme_memorial_mode');
    config.theme_memorial_mode = memorialMode && memorialMode.checked ? 'true' : 'false';
    var bannerEnabled = document.getElementById('theme_memorial_banner_enabled');
    config.theme_memorial_banner_enabled = bannerEnabled && !bannerEnabled.checked ? 'false' : 'true';
    window.ThemeLoader.applyTheme(config);
  }

  function setupMemorialDates() {
    var calSel = document.getElementById('memorial-calendar-input');
    if (calSel) {
      calSel.onchange = function() {
        var lunar = calSel.value === 'lunar';
        document.getElementById('memorial-date-input').style.display = lunar ? 'none' : '';
        document.getElementById('memorial-lunar-inputs').style.display = lunar ? 'flex' : 'none';
        document.getElementById('memorial-annual-label').style.display = lunar ? 'none' : 'flex';
      };
    }
    document.getElementById('btn-add-memorial').onclick = function() {
      var nameInput = document.getElementById('memorial-name-input');
      var dateInput = document.getElementById('memorial-date-input');
      var annualInput = document.getElementById('memorial-annual-input');
      var name = nameInput.value.trim();
      var date = dateInput.value;
      if (!name) { Toast.warning('请填写纪念日名称'); return; }
      var calInput = document.getElementById('memorial-calendar-input');
      var item;
      if (calInput && calInput.value === 'lunar') {
        var lm = parseInt(document.getElementById('memorial-lunar-month').value, 10);
        var ld = parseInt(document.getElementById('memorial-lunar-day').value, 10);
        if (!(lm >= 1 && lm <= 12 && ld >= 1 && ld <= 30)) {
          Toast.warning('请填写农历月（1-12）和日（1-30）'); return;
        }
        var cn = ['正','二','三','四','五','六','七','八','九','十','冬','腊'];
        item = { name: name, type: 'lunar', lunarMonth: lm, lunarDay: ld,
                 lunar: cn[lm - 1] + '月' + ld + '日', enabled: true };
      } else {
        if (!date) { Toast.warning('请选择日期'); return; }
        var parts = date.split('-');
        item = annualInput.checked
          ? { name: name, type: 'annual', month: parseInt(parts[1], 10), day: parseInt(parts[2], 10), enabled: true }
          : { name: name, type: 'date', date: date, enabled: true };
      }
      var exists = memorialDates.some(function(m) {
        return m.name === item.name && m.type === item.type &&
          m.month === item.month && m.day === item.day && m.date === item.date &&
          m.lunarMonth === item.lunarMonth && m.lunarDay === item.lunarDay;
      });
      if (exists) { Toast.warning('该纪念日已存在'); return; }
      memorialDates.push(item);
      renderMemorialTags();
      previewTheme();
      nameInput.value = '';
      dateInput.value = '';
      Toast.success('已添加，保存设置后生效');
    };

    document.getElementById('btn-restore-memorial').onclick = function() {
      var added = 0;
      DEFAULT_MEMORIALS.forEach(function(def) {
        var exists = memorialDates.some(function(m) { return m.name === def.name; });
        if (!exists) {
          memorialDates.push(JSON.parse(JSON.stringify(def)));
          added++;
        }
      });
      renderMemorialTags();
      previewTheme();
      Toast.success(added > 0 ? '已补回 ' + added + ' 条默认纪念日，保存设置后生效' : '默认清单已齐全');
    };

    var memorialCheckbox = document.getElementById('theme_memorial_mode');
    if (memorialCheckbox) {
      memorialCheckbox.addEventListener('change', function() {
        previewTheme();
        renderMemorialStatus();
      });
    }
  }

  function renderMemorialStatus() {
    var el = document.getElementById('memorial-status');
    if (!el) return;
    var manual = document.getElementById('theme_memorial_mode');
    if (manual && manual.checked) {
      el.innerHTML = '当前状态：<strong>手动黑白模式已开启</strong>（保存后前台立即黑白，记得事后关闭）';
      return;
    }
    var today = window.ThemeLoader && window.ThemeLoader.isMemorialToday
      ? window.ThemeLoader.isMemorialToday(JSON.stringify(memorialDates)) : false;
    el.innerHTML = today
      ? '当前状态：<strong>今天是已启用的纪念日，前台黑白模式生效中</strong>'
      : '当前状态：今天不是已启用的纪念日，前台正常彩色';
  }

  function renderMemorialTags() {
    if (configLoaded && !window.__settingsLoading) markDirty();
    var container = document.getElementById('memorial-dates-list');
    document.getElementById('theme_memorial_dates').value = JSON.stringify(memorialDates);
    renderMemorialStatus();

    if (memorialDates.length === 0) {
      container.innerHTML = '<span style="font-size:13px;color:var(--color-text-placeholder);">暂无纪念日，点「恢复默认清单」可补回官方默认清单</span>';
      return;
    }

    container.innerHTML = memorialDates.map(function(item, index) {
      return '<div class="memorial-row' + (item.enabled === false ? ' memorial-row--off' : '') + '">' +
        '<label style="display:flex;align-items:center;gap:6px;white-space:nowrap;">' +
          '<input type="checkbox" class="memorial-toggle" data-index="' + index + '"' +
            (item.enabled === false ? '' : ' checked') + ' style="width:auto;">启用' +
        '</label>' +
        '<span class="memorial-row__date">' + Utils.escapeHtml(memorialDateLabel(item)) + '</span>' +
        '<strong>' + Utils.escapeHtml(item.name) + '</strong>' +
        (item.note ? '<span class="memorial-row__note">' + Utils.escapeHtml(item.note) + '</span>' : '') +
        '<span class="memorial-tag__remove" data-index="' + index + '" title="删除">&times;</span>' +
      '</div>';
    }).join('');

    container.querySelectorAll('.memorial-toggle').forEach(function(box) {
      box.onchange = function() {
        memorialDates[parseInt(box.dataset.index, 10)].enabled = box.checked;
        renderMemorialTags();
        previewTheme();
      };
    });
    container.querySelectorAll('.memorial-tag__remove').forEach(function(btn) {
      btn.onclick = function() {
        memorialDates.splice(parseInt(btn.dataset.index, 10), 1);
        renderMemorialTags();
        previewTheme();
      };
    });
  }

  function resetColors() {
    Object.keys(DEFAULT_COLORS).forEach(function(key) {
      var colorInput = document.querySelector('[name="' + key + '"]');
      var textInput = document.querySelector('.color-picker-text[data-for="' + key + '"]');
      if (colorInput) colorInput.value = DEFAULT_COLORS[key];
      if (textInput) textInput.value = DEFAULT_COLORS[key];
    });
    previewTheme();
    Toast.success('已填入默认颜色，保存设置后生效');
  }

  async function loadConfig() {
    Utils.showLoading('#settings-card', '网站设置加载中…');
    try {
      var result = await API.get('/admin/config');
      if (result.success) {
        window.__settingsLoading = true;
        configLoaded = true;
        document.getElementById('btn-save').disabled = false;
        var form = document.getElementById('config-form');
        var data = result.data;

        // 填充普通表单字段
        Object.keys(data).forEach(function(key) {
          var input = form.querySelector('[name="' + key + '"]');
          if (input && input.type !== 'color' && input.type !== 'hidden' && input.type !== 'checkbox') {
            input.value = data[key] || '';
          }
        });

        // 填充颜色选择器
        Object.keys(DEFAULT_COLORS).forEach(function(key) {
          var colorInput = document.querySelector('[name="' + key + '"]');
          var textInput = document.querySelector('.color-picker-text[data-for="' + key + '"]');
          var val = data[key] || DEFAULT_COLORS[key];
          if (colorInput) colorInput.value = val;
          if (textInput) textInput.value = val;
        });

        // 填充纪念日
        try {
          memorialDates = normalizeMemorials(JSON.parse(data.theme_memorial_dates || '[]'));
        } catch (e) {
          memorialDates = [];
        }
        renderMemorialTags();

        // 填充黑白模式开关
        var memorialMode = document.getElementById('theme_memorial_mode');
        if (memorialMode) {
          memorialMode.checked = data.theme_memorial_mode === 'true';
        }
        renderMemorialStatus();

        // 填充公告头条开关（默认显示）
        var bannerEnabled = document.getElementById('theme_memorial_banner_enabled');
        if (bannerEnabled) {
          bannerEnabled.checked = data.theme_memorial_banner_enabled !== 'false';
        }

        // 填充评论审核开关
        var commentReview = document.getElementById('comment_review');
        if (commentReview) {
          commentReview.checked = data.comment_review === 'true';
        }

        // 填充缓存开关
        var cacheEnabled = document.getElementById('cache_enabled');
        if (cacheEnabled) {
          if (location.hostname === 'yl.fuxicun.top') {
            cacheEnabled.checked = false; cacheEnabled.disabled = true;
            cacheEnabled.title = 'yl预览开发版强制不启用KV缓存';
          } else {
            cacheEnabled.checked = data.cache_enabled !== 'false'; // 正式默认启用
          }
        }
        Utils.hideLoading('#settings-card');
        window.__settingsLoading = false;
        clearDirty();
      } else {
        Utils.showLoadError('#settings-card', '网站设置加载失败，表单已锁定，不会覆盖现有配置，请重试。', loadConfig);
      }
    } catch (e) {
      Utils.showLoadError('#settings-card', '网站设置加载失败：' + e.message + '。表单已锁定，不会覆盖现有配置，请重试。', loadConfig);
    }
  }

  async function saveConfig() {
    if (!configLoaded) { Toast.error('配置尚未加载成功，不能保存'); return; }
    var form = document.getElementById('config-form');
    var data = Form.getData(form);
    var btn = document.getElementById('btn-save');

    // 收集颜色值
    Object.keys(DEFAULT_COLORS).forEach(function(key) {
      var input = document.querySelector('[name="' + key + '"]');
      if (input) data[key] = input.value;
    });

    // 收集纪念日
    data.theme_memorial_dates = JSON.stringify(memorialDates);

    // 收集黑白模式开关
    var memorialMode = document.getElementById('theme_memorial_mode');
    data.theme_memorial_mode = memorialMode.checked ? 'true' : 'false';

    // 收集公告头条开关
    var bannerEnabled = document.getElementById('theme_memorial_banner_enabled');
    data.theme_memorial_banner_enabled = bannerEnabled && !bannerEnabled.checked ? 'false' : 'true';

    // 收集评论审核开关
    var commentReview = document.getElementById('comment_review');
    data.comment_review = commentReview.checked ? 'true' : 'false';

    // 收集缓存开关
    var cacheEnabled = document.getElementById('cache_enabled');
    data.cache_enabled = cacheEnabled.checked ? 'true' : 'false';

    Form.setLoading(btn, true);

    try {
      var result = await API.put('/admin/config', data);
      if (result.success) {
        clearDirty();
        Toast.success('设置保存成功');

        // 立即应用主题并更新缓存
        var themeConfig = {};
        themeConfig.theme_primary_color = data.theme_primary_color;
        themeConfig.theme_primary_light = data.theme_primary_light;
        themeConfig.theme_primary_bg = data.theme_primary_bg;
        themeConfig.theme_secondary_color = data.theme_secondary_color;
        themeConfig.theme_memorial_dates = data.theme_memorial_dates;
        themeConfig.theme_memorial_mode = data.theme_memorial_mode;
        themeConfig.theme_memorial_banner_enabled = data.theme_memorial_banner_enabled;

        try {
          localStorage.setItem('theme_config', JSON.stringify(themeConfig));
        } catch (e) {}

        if (window.ThemeLoader) {
          window.ThemeLoader.applyTheme(themeConfig);
        }
      } else {
        Toast.error(result.message || '保存失败');
      }
    } catch (e) {
      Toast.error(e.message);
    } finally {
      Form.setLoading(btn, false);
      btn.disabled = !configLoaded;
    }
  }

  /* ---------- 邮件发送配置 ---------- */
  function showMailResult(ok, text) {
    var el = document.getElementById('mail-result');
    if (!el) return;
    el.style.display = '';
    el.style.background = ok ? '#e8f5e9' : '#fce4ec';
    el.style.color = ok ? '#2e7d32' : '#c62828';
    el.textContent = text;
  }

  function renderMailConfig(data) {
    document.getElementById('mail-from-name').value = data.from_name || '';
    document.getElementById('mail-from-email').value = data.from_email || '';
    document.getElementById('mail-effective-from').textContent =
      (data.effective_from || '-') + (data.env_from_email ? '（环境变量 EMAIL_FROM：' + data.env_from_email + '）' : '');
    document.getElementById('mail-key-status').textContent = data.api_key_configured
      ? '已配置（Cloudflare 环境变量 RESEND_API_KEY，不回显）'
      : '未配置（请在 Cloudflare 环境变量/密钥中设置 RESEND_API_KEY，否则无法发信）';
    if (data.admin_email_hint) {
      document.getElementById('mail-test-email').placeholder =
        '留空则发送到管理员绑定邮箱 ' + data.admin_email_hint;
    }
  }

  async function loadMailConfig() {
    try {
      var result = await API.get('/admin/mail-config');
      if (result.success) renderMailConfig(result.data);
      else showMailResult(false, '邮件配置加载失败：' + (result.message || ''));
    } catch (e) {
      showMailResult(false, '邮件配置加载失败：' + e.message);
    }
  }

  async function saveMailConfig() {
    var btn = document.getElementById('btn-mail-save');
    var fromEmail = (document.getElementById('mail-from-email').value || '').trim();
    if (fromEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEmail)) {
      Toast.error('发件邮箱格式不正确（留空则使用环境变量默认值）');
      return;
    }
    btn.disabled = true;
    try {
      var result = await API.put('/admin/mail-config', {
        from_name: (document.getElementById('mail-from-name').value || '').trim(),
        from_email: fromEmail
      });
      if (result.success) {
        Toast.success('邮件发送配置保存成功');
        showMailResult(true, '已保存。当前生效发件人：' + result.data.effective_from);
        loadMailConfig();
      } else {
        showMailResult(false, '保存失败：' + (result.message || ''));
      }
    } catch (e) {
      showMailResult(false, '保存失败：' + e.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function sendMailTest() {
    var btn = document.getElementById('btn-mail-test');
    var email = (document.getElementById('mail-test-email').value || '').trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      Toast.error('测试收件邮箱格式不正确');
      return;
    }
    btn.disabled = true;
    btn.textContent = '发送中...';
    try {
      var result = await API.post('/admin/mail-test', { email: email });
      if (result.success) {
        showMailResult(true, result.message);
        Toast.success('测试邮件已发送');
      } else {
        showMailResult(false, result.message || '发送失败');
      }
    } catch (e) {
      showMailResult(false, '发送失败：' + e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '发送测试邮件';
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
