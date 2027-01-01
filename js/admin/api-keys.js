// 文件说明：后台全站 API 密钥管理（列表/开通/轮换/吊销/删除/审计）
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
  function plainBox(plain, notice) {
    return '<div class="key-plain" id="plain-box">' + esc(plain) + '</div>' +
      '<button type="button" class="btn btn-outline" id="btn-copy-plain">复制 Key</button>' +
      (notice ? '<p class="panel-hint">' + esc(notice) + '</p>' : '');
  }
  function bindCopy(container) {
    var btn = container.querySelector('#btn-copy-plain');
    if (!btn) return;
    btn.addEventListener('click', async function () {
      try { await navigator.clipboard.writeText(container.querySelector('#plain-box').textContent); Toast.success('已复制'); }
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
    var result = await req('GET', '/admin/api-keys/scopes');
    document.getElementById('scope-grid').innerHTML = result.data.scopes.map(function (s) {
      scopeLabels[s.scope] = s.label;
      var checked = result.data.default_scopes.indexOf(s.scope) !== -1;
      return '<label class="scope-check"><input type="checkbox" name="scope" value="' + esc(s.scope) + '"' +
        (checked ? ' checked' : '') + '><span><strong>' + esc(s.label) + '</strong><br><small>' + esc(s.scope) +
        (s.privileged ? '（发布/后台权限）' : '') + '</small></span></label>';
    }).join('');
    bindScopeButtons();
  }

  async function loadList() {
    var kw = document.getElementById('filter-keyword').value.trim();
    var status = document.getElementById('filter-status').value;
    var qs = '?pageSize=50' + (kw ? '&keyword=' + encodeURIComponent(kw) : '') + (status ? '&status=' + status : '');
    var result = await req('GET', '/admin/api-keys' + qs);
    var list = result.data.list || [];
    var box = document.getElementById('key-list');
    if (!list.length) { box.innerHTML = '<p>暂无 API Key。</p>'; return; }
    box.innerHTML = list.map(function (k) {
      var tags = (k.scopes || []).map(function (s) { return '<span class="scope-tag">' + esc(scopeLabels[s] || s) + '</span>'; }).join('');
      return '<div class="key-row" data-id="' + k.id + '">' +
        '<div class="key-row__head"><strong>' + esc(k.name) + '</strong>' +
        '<span class="status-' + esc(k.status) + '">' + (k.status === 'active' ? '有效（永久）' : '已吊销') + '</span></div>' +
        '<div>所属：' + esc(k.username || '') + '（' + esc(k.role || '') + '，用户ID ' + k.user_id + '）</div>' +
        '<div class="key-masked">' + esc(k.masked_key) + '</div><div>' + tags + '</div>' +
        '<p class="panel-hint">创建：' + esc(k.created_at || '') + ' · 最近使用：' + esc(k.last_used_at || '从未使用') + '</p>' +
        '<div class="key-result"></div><div class="key-actions">' +
        '<button type="button" class="btn btn-outline btn-sm" data-act="rotate">轮换</button>' +
        (k.status === 'active' ? '<button type="button" class="btn btn-outline btn-sm" data-act="revoke">吊销</button>' : '') +
        '<button type="button" class="btn btn-outline btn-sm" data-act="delete">删除</button>' +
        '</div></div>';
    }).join('');
    box.querySelectorAll('button[data-act]').forEach(function (btn) {
      btn.addEventListener('click', function () { onAction(btn); });
    });
  }

  async function loadAudit() {
    var result = await req('GET', '/admin/api-keys/audit?pageSize=20');
    var list = result.data.list || [];
    document.getElementById('audit-list').innerHTML = list.length ? list.map(function (a) {
      return '<div style="padding:6px 0;border-bottom:1px solid #eee"><small>' + esc(a.created_at) + '</small> ' +
        esc(a.detail || a.action) + ' <small>操作人：' + esc(a.actor_username || '-') + '</small></div>';
    }).join('') : '<p>暂无审计记录。</p>';
  }

  async function onAction(btn) {
    var row = btn.closest('.key-row');
    var id = row.getAttribute('data-id');
    var act = btn.getAttribute('data-act');
    var labels = { rotate: '轮换', revoke: '吊销', delete: '删除' };
    if (!window.confirm(labels[act] + '后旧 Key 立即失效。确定' + labels[act] + '？')) return;
    var pwd = window.prompt(labels[act] + ' API Key\n请输入你的管理员登录密码确认：');
    if (!pwd) return;
    try {
      var result;
      if (act === 'delete') result = await req('DELETE', '/admin/api-keys/' + id, { password: pwd });
      else result = await req('POST', '/admin/api-keys/' + id + '/' + act, { password: pwd });
      if (act === 'rotate' && result.data && result.data.api_key) {
        var box = row.querySelector('.key-result');
        box.innerHTML = plainBox(result.data.api_key, result.data.notice);
        bindCopy(box);
      }
      Toast.success(labels[act] + '成功');
      await loadList(); await loadAudit();
    } catch (e) { Toast.error(e.message); }
  }

  document.addEventListener('DOMContentLoaded', async function () {
    if (!Admin.init()) return;
    try { await loadScopes(); await loadList(); await loadAudit(); }
    catch (e) { Toast.error(e.message); }
    document.getElementById('btn-filter').addEventListener('click', function () {
      loadList().catch(function (e) { Toast.error(e.message); });
    });
    document.getElementById('create-form').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var scopes = Array.from(document.querySelectorAll('input[name="scope"]:checked')).map(function (i) { return i.value; });
      var targetId = document.getElementById('target-user-id').value;
      var btn = document.getElementById('btn-create');
      btn.disabled = true;
      try {
        var result = await req('POST', '/admin/api-keys', {
          name: document.getElementById('key-name').value.trim(),
          scopes: scopes,
          user_id: targetId ? Number(targetId) : undefined
        });
        var box = document.getElementById('create-result');
        if (result.data.api_key) { box.innerHTML = plainBox(result.data.api_key, result.data.notice); bindCopy(box); }
        else box.innerHTML = '<p class="panel-hint">' + esc(result.data.notice || '已创建') + '</p>';
        Toast.success('创建成功');
        await loadList(); await loadAudit();
      } catch (e) { Toast.error(e.message); }
      btn.disabled = false;
    });
  });
})();
