// 个人中心开发者文档：在用户中心框架内嵌入普通用户版文档，与公开直达页同一份内容，不跳新页面
document.addEventListener('DOMContentLoaded', async function () {
  if (!UserPanel.init()) return;
  var box = document.getElementById('api-doc');
  try {
    var res = await fetch('/api-docs.html');
    if (!res.ok) throw new Error(res.status);
    var doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    // 嵌入视图的顶部链接只保留个人中心内入口与机器可读入口，去掉返回前台首页
    var top = doc.querySelector('.top');
    if (top) {
      top.querySelectorAll('a').forEach(function (a) {
        if (a.getAttribute('href') === '/') a.remove();
      });
    }
    box.innerHTML = doc.body.innerHTML;
  } catch (e) {
    box.textContent = '加载失败，请刷新重试。';
  }
});
