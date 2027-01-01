// 文件说明：后台全站 API 密钥管理（列表/开通/轮换/吊销/删除/审计）
(function () {
  'use strict';
  var scopeLabels = {};

  var scopeCatalog = [];
  var keyById = {};
  function statusText(k) {
    if (k.status !== 'active') return '已吊销';
    if (k.expires_at) return (new Date(String(k.expires_at).replace(' ', 'T') + 'Z').getTime() < Date.now() ? '已过期' : '有效（至 ' + k.expires_at + '）');
    return '有效（永久）';
  }
  function editPanelHtml(k) {
    var exp = k.expires_at ? String(k.expires_at).replace(' ', 'T').substring(0, 16) : '';
    var checks = scopeCatalog.map(function (sc) {
      var dis = (sc.roles && k.role && sc.roles.indexOf(k.role) === -1) || sc.grantable === false;
      var on = (k.scopes || []).indexOf(sc.scope) !== -1;
      return '<label class="scope-check"><input type="checkbox" name="edit-scope" value="' + esc(sc.scope) + '"' + (on ? ' checked' : '') + (dis ? ' disabled' : '') + '><span><strong>' + esc(sc.label) + '</strong><br><small>' + esc(sc.scope) + (dis ? '（当前角色不可开通）' : '') + '</small></span></label>';
    }).join('');
    return '<div class="key-edit" hidden style="border-top:1px dashed #ddd;margin-top:12px;padding-top:12px">' +
      '<label class="form-label">名称</label><input type="text" class="form-input edit-name" maxlength="60" value="' + esc(k.name) + '">' +
      '<label class="form-label" style="margin-top:10px">过期时间（清空 = 永久有效）</label>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input type="datetime-local" class="form-input edit-expires" value="' + exp + '" style="max-width:260px">' +
      '<label><input type="checkbox" class="edit-permanent"' + (!k.expires_at ? ' checked' : '') + '> 永久有效</label></div>' +
      '<label class="form-label" style="margin-top:10px">权限范围（保存立即生效，至少保留一项）</label>' +
      '<div style="margin:6px 0"><button type="button" class="btn btn-outline btn-sm edit-scope-toggle">全选</button></div>' +
      '<div class="scope-grid">' + checks + '</div>' +
      '<div class="key-actions"><button type="button" class="btn btn-primary btn-sm" data-act="save-edit">保存修改</button>' +
      '<button type="button" class="btn btn-outline btn-sm" data-act="cancel-edit">取消</button></div></div>';
  }
  async function saveEdit(row, id) {
    var panel = row.querySelector('.key-edit');
    var scopes = Array.from(panel.querySelectorAll('input[name="edit-scope"]:checked')).map(function (i) { return i.value; });
    if (!scopes.length) { Toast.error('权限至少保留一项；不需要的 Key 请吊销'); return; }
    var permanent = panel.querySelector('.edit-permanent').checked;
    var expVal = panel.querySelector('.edit-expires').value;
    if (!permanent && !expVal) { Toast.error('请选择过期时间，或勾选永久有效'); return; }
    await req('PUT', '/admin/api-keys/' + id, {
      name: panel.querySelector('.edit-name').value.trim(),
      scopes: scopes,
      expires_at: permanent ? null : new Date(expVal).toISOString()
    });
    Toast.success('已保存，权限立即生效');
  }
  async function viewPlain(row, id) {
    var val = row.querySelector('.key-value');
    var eye = row.querySelector('[data-act="view"]');
    if (val.getAttribute('data-shown') === '1') {
      val.textContent = (keyById[id] && keyById[id].masked_key) || '';
      val.removeAttribute('data-shown'); val.removeAttribute('data-plain');
      val.style.cursor = ''; val.title = '';
      eye.classList.remove('eye-on'); eye.style.background = ''; eye.style.color = ''; eye.style.borderColor = '';
      eye.setAttribute('aria-pressed', 'false'); eye.title = '查看明文（记审计，再点隐藏）';
      // 自动释放选中/焦点与触屏粘滞 hover 绿色反馈，不必再点页面其他处
      eye.classList.add('eye-released');
      if (eye.blur) eye.blur();
      var releaseEye = function () { eye.classList.remove('eye-released'); };
      eye.addEventListener('pointerleave', releaseEye, { once: true });
      eye.addEventListener('mouseleave', releaseEye, { once: true });
      return;
    }
    var r = await req('POST', '/admin/api-keys/' + id + '/view', {});
    val.textContent = r.data.api_key;
    val.setAttribute('data-shown', '1'); val.setAttribute('data-plain', r.data.api_key);
    val.style.cursor = 'pointer'; val.title = '点击复制';
    eye.classList.remove('eye-released'); eye.classList.add('eye-on'); eye.style.background = '#2d6a4f'; eye.style.color = '#fff'; eye.style.borderColor = '#2d6a4f';
    eye.setAttribute('aria-pressed', 'true'); eye.title = '隐藏明文';
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); Toast.success('已复制'); }
    catch (e) { Toast.error('复制失败，请手动选中复制'); }
  }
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
    return '<div class="key-plain" id="plain-box" title="点击复制" style="cursor:pointer">' + esc(plain) + '</div>' +
      (notice ? '<p class="panel-hint">' + esc(notice) + '</p>' : '');
  }
  function bindCopy(container) {
    var box = container.querySelector('#plain-box');
    if (!box) return;
    box.addEventListener('click', function () { copyText(box.textContent); });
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
    scopeCatalog = result.data.scopes;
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
    keyById = {}; list.forEach(function (k) { keyById[k.id] = k; });
    box.innerHTML = list.map(function (k) {
      var tags = (k.scopes || []).map(function (s) { return '<span class="scope-tag">' + esc(scopeLabels[s] || s) + '</span>'; }).join('');
      return '<div class="key-row" data-id="' + k.id + '">' +
        '<div class="key-row__head"><strong>' + esc(k.name) + '</strong>' +
        '<span class="status-' + esc(k.status) + '">' + statusText(k) + '</span></div>' +
        '<div>所属：' + esc(k.username || '') + '（' + esc(k.role || '') + '，用户ID ' + k.user_id + '）</div>' +
        '<div class="key-masked"><span class="key-value" style="word-break:break-all">' + esc(k.masked_key) + '</span> <button type="button" class="btn btn-outline btn-sm eye-toggle" data-act="view" title="查看明文（记审计，再点隐藏）" aria-label="查看明文" aria-pressed="false">👁</button></div><div>' + tags + '</div>' +
        '<p class="panel-hint">创建：' + esc(k.created_at || '') + ' · 最近使用：' + esc(k.last_used_at || '从未使用') + (k.expires_at ? ' · 过期：' + esc(k.expires_at) : ' · 不过期') + '</p>' +
        '<div class="key-result"></div>' + editPanelHtml(k) + '<div class="key-actions">' +
        '<button type="button" class="btn btn-outline btn-sm" data-act="edit">编辑权限</button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-act="rotate">轮换</button>' +
        (k.status === 'active' ? '<button type="button" class="btn btn-outline btn-sm" data-act="revoke">吊销</button>' : '') +
        '<button type="button" class="btn btn-outline btn-sm" data-act="delete">删除</button>' +
        '</div></div>';
    }).join('');
    box.querySelectorAll('.edit-permanent').forEach(function (cb) {
      var dt = cb.closest('.key-edit').querySelector('.edit-expires');
      dt.disabled = cb.checked;
      cb.addEventListener('change', function () { dt.disabled = cb.checked; if (!cb.checked) dt.focus(); });
    });
    box.querySelectorAll('.key-edit').forEach(function (panel) {
      var toggle = panel.querySelector('.edit-scope-toggle');
      if (!toggle) return;
      function editBoxes() { return Array.from(panel.querySelectorAll('input[name="edit-scope"]:not(:disabled)')); }
      function syncToggle() {
        var b = editBoxes();
        toggle.textContent = (b.length && b.every(function (i) { return i.checked; })) ? '取消全选' : '全选';
      }
      toggle.addEventListener('click', function () {
        var b = editBoxes();
        var target = !(b.length && b.every(function (i) { return i.checked; }));
        b.forEach(function (i) { i.checked = target; });
        syncToggle();
      });
      editBoxes().forEach(function (i) { i.addEventListener('change', syncToggle); });
      syncToggle();
    });
    box.querySelectorAll('button[data-act]').forEach(function (btn) {
      btn.addEventListener('click', function () { onAction(btn); });
    });
    box.querySelectorAll('.key-value').forEach(function (val) {
      val.addEventListener('click', function () {
        if (val.getAttribute('data-shown') === '1' && val.getAttribute('data-plain')) copyText(val.getAttribute('data-plain'));
      });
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
    if (act === 'view') { try { await viewPlain(row, id); } catch (e) { Toast.error(e.message); } return; }
    if (act === 'edit') { var ep = row.querySelector('.key-edit'); ep.hidden = !ep.hidden; return; }
    if (act === 'cancel-edit') { row.querySelector('.key-edit').hidden = true; return; }
    if (act === 'save-edit') { try { await saveEdit(row, id); await loadList(); await loadAudit(); } catch (e) { Toast.error(e.message); } return; }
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
