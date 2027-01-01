// 文件说明：个人中心 API 密钥页（新建/列表/查看/编辑/轮换/吊销/删除）
(function () {
  'use strict';
  var scopeLabels = {};

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  async function req(method, path, data) {
    var token = Storage.get('token');
    var resp = await fetch('/api' + path, {
      method: method,
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: data ? JSON.stringify(data) : undefined
    });
    var result = await resp.json().catch(function () { return null; });
    if (!result || !result.success) throw new Error((result && result.message) || ('请求失败（HTTP ' + resp.status + '）'));
    return result;
  }
  function askPassword(actionLabel) {
    var pwd = window.prompt(actionLabel + '\n请输入你的登录密码确认：');
    return pwd;
  }
  function plainBox(plain, notice) {
    return '<div class="key-plain" id="plain-box">' + esc(plain) + '</div>' +
      '<button type="button" class="btn btn-outline" id="btn-copy-plain">复制 Key</button>' +
      (notice ? '<p class="panel-hint">' + esc(notice) + '</p>' : '');
  }
  function bindCopy(container) {
    var btn = container.querySelector('#btn-copy-plain');
    if (!btn) return;
    btn.addEventListener('click', async function () {
      var text = container.querySelector('#plain-box').textContent;
      try { await navigator.clipboard.writeText(text); Toast.success('已复制'); }
      catch (e) { Toast.error('复制失败，请手动选中复制'); }
    });
  }



  function bindScopeButtons() {
    var btn = document.getElementById('btn-scope-toggle');
    if (!btn) return;
    function boxes() { return Array.from(document.querySelectorAll('input[name="scope"]:not(:disabled)')); }
    function sync() {
      var b = boxes();
      btn.textContent = (b.length && b.every(function (i) { return i.checked; })) ? '取消全选' : '全选';
    }
    // 单按钮循环：点一次全选（只勾未禁用权限，普通用户不越权），再点取消全选
    btn.addEventListener('click', function () {
      var b = boxes();
      var target = !(b.length && b.every(function (i) { return i.checked; }));
      b.forEach(function (i) { i.checked = target; });
      sync();
    });
    boxes().forEach(function (i) { i.addEventListener('change', sync); });
    sync();
  }

  async function loadScopes() {
    var result = await req('GET', '/user/api-keys/scopes');
    var grid = document.getElementById('scope-grid');
    grid.innerHTML = result.data.scopes.map(function (s) {
      scopeLabels[s.scope] = s.label;
      var disabled = !s.grantable;
      var checked = result.data.default_scopes.indexOf(s.scope) !== -1;
      var note = !s.allowed_for_role ? '（当前角色不可开通）' : (s.privileged && !s.grantable ? '（仅管理员可开通）' : '');
      return '<label class="scope-check"><input type="checkbox" name="scope" value="' + esc(s.scope) + '"' +
        (checked ? ' checked' : '') + (disabled ? ' disabled' : '') + '><span><strong>' + esc(s.label) + '</strong><br><small>' +
        esc(s.scope) + esc(note) + '</small></span></label>';
    }).join('');
    bindScopeButtons();
  }

  async function loadList() {
    var box = document.getElementById('key-list');
    var result = await req('GET', '/user/api-keys?pageSize=50');
    var list = result.data.list || [];
    if (!list.length) { box.innerHTML = '<p>还没有 API Key，先在上方新建一个。</p>'; return; }
    box.innerHTML = list.map(function (k) {
      var tags = (k.scopes || []).map(function (s) {
        return '<span class="scope-tag">' + esc(scopeLabels[s] || s) + '</span>';
      }).join('');
      return '<div class="key-row" data-id="' + k.id + '">' +
        '<div class="key-row__head"><strong>' + esc(k.name) + '</strong>' +
        '<span class="status-' + esc(k.status) + '">' + (k.status === 'active' ? '有效（永久）' : '已吊销') + '</span></div>' +
        '<div class="key-masked">' + esc(k.masked_key) + '</div>' +
        '<div>' + tags + '</div>' +
        '<p class="panel-hint">创建：' + esc(k.created_at || '') + ' · 最近使用：' + esc(k.last_used_at || '从未使用') +
        (k.expires_at ? ' · 过期：' + esc(k.expires_at) : ' · 不过期') + '</p>' +
        '<div class="key-result"></div>' +
        '<div class="key-actions">' +
        (k.status === 'active' ? '<button type="button" class="btn btn-outline btn-sm" data-act="view">查看明文</button>' : '') +
        '<button type="button" class="btn btn-outline btn-sm" data-act="rename">改名</button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-act="rotate">轮换</button>' +
        (k.status === 'active' ? '<button type="button" class="btn btn-outline btn-sm" data-act="revoke">吊销</button>' : '') +
        '<button type="button" class="btn btn-outline btn-sm" data-act="delete">删除</button>' +
        '</div></div>';
    }).join('');
    box.querySelectorAll('button[data-act]').forEach(function (btn) {
      btn.addEventListener('click', function () { onAction(btn); });
    });
  }

  async function onAction(btn) {
    var row = btn.closest('.key-row');
    var id = row.getAttribute('data-id');
    var act = btn.getAttribute('data-act');
    var resultBox = row.querySelector('.key-result');
    try {
      if (act === 'rename') {
        var name = window.prompt('新的 Key 名称：');
        if (!name) return;
        await req('PUT', '/user/api-keys/' + id, { name: name });
        Toast.success('已改名');
      } else if (act === 'view') {
        var pwd1 = askPassword('查看 API Key 明文需重新验证登录密码（查看会记审计日志）。');
        if (!pwd1) return;
        var r1 = await req('POST', '/user/api-keys/' + id + '/view', { password: pwd1 });
        resultBox.innerHTML = plainBox(r1.data.api_key, '请勿把明文发到聊天或公开页面；调用时放请求头 X-API-Key。');
        bindCopy(resultBox);
        return;
      } else if (act === 'rotate') {
        if (!window.confirm('轮换后旧 Key 立即失效，调用方需换新 Key。确定轮换？')) return;
        var pwd2 = askPassword('轮换 API Key');
        if (!pwd2) return;
        var r2 = await req('POST', '/user/api-keys/' + id + '/rotate', { password: pwd2 });
        resultBox.innerHTML = plainBox(r2.data.api_key, r2.data.notice);
        bindCopy(resultBox);
        Toast.success('轮换成功，旧 Key 已失效');
        await loadList();
        return;
      } else if (act === 'revoke') {
        if (!window.confirm('吊销后该 Key 立即失效。确定吊销？')) return;
        var pwd3 = askPassword('吊销 API Key');
        if (!pwd3) return;
        await req('POST', '/user/api-keys/' + id + '/revoke', { password: pwd3 });
        Toast.success('已吊销，立即失效');
      } else if (act === 'delete') {
        if (!window.confirm('删除后记录不可恢复（审计日志保留）。确定删除？')) return;
        var pwd4 = askPassword('删除 API Key');
        if (!pwd4) return;
        await req('DELETE', '/user/api-keys/' + id, { password: pwd4 });
        Toast.success('已删除');
      }
      await loadList();
    } catch (e) { Toast.error(e.message); }
  }

  document.addEventListener('DOMContentLoaded', async function () {
    if (!UserPanel.init()) return;
    try { await loadScopes(); await loadList(); }
    catch (e) { Toast.error(e.message); }
    document.getElementById('create-form').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var name = document.getElementById('key-name').value.trim();
      var scopes = Array.from(document.querySelectorAll('input[name="scope"]:checked')).map(function (i) { return i.value; });
      var btn = document.getElementById('btn-create');
      btn.disabled = true;
      try {
        var result = await req('POST', '/user/api-keys', { name: name, scopes: scopes });
        var box = document.getElementById('create-result');
        box.innerHTML = plainBox(result.data.api_key, result.data.notice);
        bindCopy(box);
        Toast.success('创建成功');
        await loadList();
      } catch (e) { Toast.error(e.message); }
      btn.disabled = false;
    });
  });
})();
