// 管理员 API 文档：正文经管理员鉴权接口下发，未登录/非管理员拿不到内容
document.addEventListener('DOMContentLoaded', async function () {
  if (!Admin.init()) return;
  var box = document.getElementById('api-doc');
  try {
    var res = await fetch('/api/admin/api-docs', {
      headers: { 'Authorization': 'Bearer ' + Auth.getToken() }
    });
    if (res.status === 401) { window.location.href = '/login.html?redirect=' + encodeURIComponent(location.pathname); return; }
    if (!res.ok) { box.textContent = '无权限或加载失败（' + res.status + '），此文档仅管理员可见。'; return; }
    box.innerHTML = await res.text();
  } catch (e) {
    box.textContent = '加载失败，请刷新重试。';
  }
});
