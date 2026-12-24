// ========================================
// 文件说明：数据库管理页面脚本
// 文件路径：js/admin/database.js
// 防护：导入先预览（表/条数/文件时间）+ 管理员密码确认；
//       导入/重置/重装前自动下载当前备份留底，下载失败则中止；
//       重置/重装还需输入确认文字（后端同样强制校验）。
// ========================================

var Database = (function() {
  'use strict';

  var pendingFile = null;
  var pendingData = null;
  var busy = false;

  var TABLE_LABEL = {
    users: '用户', categories: '分类', articles: '文章', comments: '评论',
    media: '媒体', likes: '点赞', banners: '轮播图', site_config: '网站设置',
    nav_items: '导航', pages: '自定义页面', home_modules: '首页模块',
    page_articles: '页面文章', page_sections: '页面板块', audit_logs: '操作日志',
    sessions: '登录会话（不恢复）', password_resets: '重置令牌（不恢复）'
  };
  var CORE_TABLES = ['users', 'categories', 'articles', 'site_config'];

  function init() {
    if (!Admin.init()) return;
  }

  // 解析并预览备份：返回 {rows:[{table,label,count}], total, warnings[]} 或抛错
  function parseBackupPreview(text) {
    var data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('文件不是有效的 JSON 备份'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('备份格式不正确（应为本站导出的 JSON 对象）');
    }
    var rows = [];
    var total = 0;
    Object.keys(TABLE_LABEL).forEach(function(table) {
      if (Array.isArray(data[table])) {
        rows.push({ table: table, label: TABLE_LABEL[table], count: data[table].length });
        total += data[table].length;
      }
    });
    var warnings = [];
    CORE_TABLES.forEach(function(table) {
      if (!Array.isArray(data[table])) warnings.push('缺少核心表「' + TABLE_LABEL[table] + '」，后端将拒绝导入');
    });
    if (Array.isArray(data.users)) {
      if (data.users.length === 0) warnings.push('备份中没有用户，后端将拒绝导入');
      else if (!data.users.some(function(u) { return u && u.role === 'admin'; })) {
        warnings.push('备份中没有管理员账号，后端将拒绝导入');
      }
      if (data.users.some(function(u) { return u && !u.password_hash; })) {
        warnings.push('备份不含密码哈希：同名现有用户将保全原密码，无对应账号的用户会被跳过');
      }
    }
    var unknown = Object.keys(data).filter(function(k) { return !TABLE_LABEL[k]; });
    if (unknown.length) warnings.push('含未知数据表（将忽略）：' + unknown.join('、'));
    return { data: data, rows: rows, total: total, warnings: warnings };
  }

  async function downloadCurrentBackup(reasonLabel) {
    var token = Auth.getToken();
    var response = await fetch(CONFIG.API_BASE + '/admin/database/export', {
      headers: { 'Authorization': 'Bearer ' + token }
    });
    if (!response.ok) {
      var msg = '当前备份导出失败，已中止操作';
      try { var err = await response.json(); if (err.message) msg = err.message + '，已中止操作'; } catch (e) {}
      throw new Error(msg);
    }
    var blob = await response.blob();
    var disposition = response.headers.get('Content-Disposition') || '';
    var match = disposition.match(/filename="(.+)"/);
    var filename = match ? match[1] : 'fuxicun-backup.json';
    filename = filename.replace(/\.json$/, '') + '-before-' + reasonLabel + '.json';
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function() { URL.revokeObjectURL(a.href); }, 2000);
    Toast.success('已自动下载当前数据备份留底：' + filename);
    return filename;
  }

  async function exportBackup() {
    if (busy) return;
    busy = true;
    var btn = document.getElementById('btn-export');
    Utils.setBtnLoading(btn, true, '导出中…');
    try {
      await downloadCurrentBackup('export');
    } catch (e) {
      Toast.error(e.message || '导出失败');
    } finally {
      busy = false;
      Utils.setBtnLoading(btn, false);
    }
  }

  async function handleFileSelect(input) {
    if (!input.files || !input.files[0]) return;
    pendingFile = input.files[0];
    document.getElementById('import-filename').textContent = pendingFile.name;
    var preview;
    try {
      preview = parseBackupPreview(await pendingFile.text());
    } catch (e) {
      Toast.error(e.message);
      pendingFile = null;
      input.value = '';
      document.getElementById('import-filename').textContent = '';
      return;
    }
    pendingData = preview.data;
    var modified = pendingFile.lastModified
      ? Utils.formatDateTime(new Date(pendingFile.lastModified).toISOString()) : '未知';
    var rowsHtml = preview.rows.map(function(r) {
      return '<tr><td style="padding:4px 8px;">' + Utils.escapeHtml(r.label) + '</td>' +
        '<td style="padding:4px 8px;text-align:right;">' + r.count + ' 条</td></tr>';
    }).join('');
    var warnHtml = preview.warnings.map(function(w) {
      return '<p style="color:#e65100;font-size:13px;margin-top:6px;">⚠️ ' + Utils.escapeHtml(w) + '</p>';
    }).join('');
    Modal.show({
      key: 'database-import',
      title: '确认导入恢复（请先核对预览）',
      content:
        '<p style="font-size:14px;">备份文件：<strong>' + Utils.escapeHtml(pendingFile.name) + '</strong></p>' +
        '<p style="font-size:13px;color:var(--color-text-secondary);margin-top:4px;">文件大小 ' +
          Math.max(1, Math.round(pendingFile.size / 1024)) + ' KB · 修改时间 ' + modified +
          ' · 共 ' + preview.total + ' 条记录</p>' +
        '<table style="width:100%;margin-top:10px;border-collapse:collapse;font-size:13px;">' + rowsHtml + '</table>' +
        warnHtml +
        '<p style="color:#e74c3c;font-size:14px;margin-top:12px;">当前所有数据将被此备份覆盖。导入前会自动下载当前数据备份留底，导入后所有人需重新登录。</p>' +
        '<div class="form-group" style="margin-top:14px;">' +
          '<label class="form-label">请输入管理员密码确认</label>' +
          '<input type="password" id="import-password" class="form-input" placeholder="输入当前管理员密码" autocomplete="current-password">' +
        '</div>',
      confirmText: '确认导入',
      onConfirm: function() { return doImport(); }
    });
  }

  async function doImport() {
    if (busy) return false;
    var password = (document.getElementById('import-password').value || '');
    if (!password) { Toast.error('请输入管理员密码确认'); return false; }
    if (!pendingData) { Toast.error('请重新选择备份文件'); return false; }
    busy = true;
    try {
      await downloadCurrentBackup('import');
      var result = await API.post('/admin/database/import', { data: pendingData, password: password });
      Toast.success(result.message || '数据导入成功');
      pendingFile = null;
      pendingData = null;
      document.getElementById('import-file').value = '';
      document.getElementById('import-filename').textContent = '';
    } catch (e) {
      Toast.error('导入失败：' + e.message);
      return false;
    } finally {
      busy = false;
    }
  }

  function clearData() {
    Modal.show({
      key: 'database-clear',
      title: '确认重置数据',
      content: '<p style="color:var(--color-text-secondary);font-size:14px;">将清除所有内容数据并恢复为网站默认数据，管理员账号和安装管理密码保留。</p>' +
        '<p style="color:#e74c3c;font-size:14px;margin-top:8px;">重置前会自动下载当前数据备份留底。</p>' +
        '<div class="form-group" style="margin-top:14px;">' +
          '<label class="form-label">输入确认文字：重置数据</label>' +
          '<input type="text" id="clear-confirm-text" class="form-input" placeholder="重置数据">' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label">请输入管理员密码确认</label>' +
          '<input type="password" id="clear-password" class="form-input" placeholder="输入当前管理员密码" autocomplete="current-password">' +
        '</div>',
      confirmText: '确认重置',
      onConfirm: function() { return doClearData(); }
    });
  }

  async function doClearData() {
    if (busy) return false;
    var confirmText = (document.getElementById('clear-confirm-text').value || '').trim();
    var password = document.getElementById('clear-password').value || '';
    if (confirmText !== '重置数据') { Toast.error('请按提示输入确认文字「重置数据」'); return false; }
    if (!password) { Toast.error('请输入管理员密码确认'); return false; }
    busy = true;
    try {
      await downloadCurrentBackup('reset');
      var result = await API.post('/admin/database/clear', { confirm_text: confirmText, password: password });
      Toast.success(result.message || '数据已重置为默认状态');
    } catch (e) {
      Toast.error(e.message || '重置失败');
      return false;
    } finally {
      busy = false;
    }
  }

  function reinstall() {
    Modal.show({
      key: 'database-reinstall',
      title: '重新安装网站',
      content: '<p style="color:var(--color-text-secondary);font-size:14px;margin-bottom:12px;">将清空所有数据并进入重新安装流程（当前管理员账号不保留，需重新创建）。</p>' +
        '<p style="color:#e74c3c;font-size:14px;margin-bottom:12px;">此操作不可恢复！重装前会自动下载当前数据备份留底。</p>' +
        '<div class="form-group">' +
          '<label class="form-label">输入确认文字：重新安装</label>' +
          '<input type="text" id="reinstall-confirm-text" class="form-input" placeholder="重新安装">' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label">请输入管理员密码确认</label>' +
          '<input type="password" id="reinstall-password" class="form-input" placeholder="输入当前管理员密码" autocomplete="current-password">' +
        '</div>',
      confirmText: '确认重装',
      onConfirm: function() { return doReinstall(); }
    });
  }

  async function doReinstall() {
    if (busy) return false;
    var confirmText = (document.getElementById('reinstall-confirm-text').value || '').trim();
    var password = document.getElementById('reinstall-password').value || '';
    if (confirmText !== '重新安装') { Toast.error('请按提示输入确认文字「重新安装」'); return false; }
    if (!password) { Toast.error('请输入管理员密码确认'); return false; }
    busy = true;
    try {
      await downloadCurrentBackup('reinstall');
      var result = await API.post('/admin/database/reinstall', { confirm_text: confirmText, password: password });
      Toast.success(result.message || '数据库已清空，即将进入安装流程...');
      setTimeout(function() { window.location.href = '/install.html'; }, 1500);
    } catch (e) {
      Toast.error(e.message || '重装失败');
      return false;
    } finally {
      busy = false;
    }
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    exportBackup: exportBackup,
    handleFileSelect: handleFileSelect,
    clearData: clearData,
    reinstall: reinstall,
    parseBackupPreview: parseBackupPreview
  };
})();
