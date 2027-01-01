// 个人中心开发者文档：在用户中心框架内嵌入普通用户版文档，用户权限接口，公开内容见公开API文档，不跳新页面
document.addEventListener('DOMContentLoaded', async function () {
  if (!UserPanel.init()) return;
  var box = document.getElementById('api-doc');
  try {
    var res = await fetch('/user/api-docs-content.html?v=20270102-docs11');
    if (!res.ok) throw new Error(res.status);
box.innerHTML = await res.text();
    bindApiDocs(box);
  } catch (e) {
    box.textContent = '加载失败，请刷新重试。';
  }
});

// 文档代码块复制按钮 + 语言标签切换（注入的正文脚本不执行，绑定逻辑放壳页 JS）
function bindApiDocs(root) {
  root.querySelectorAll('.copybtn').forEach(function (btn) {
    if (btn.dataset.bound) return; btn.dataset.bound = '1';
    btn.addEventListener('click', function () {
      var pre = btn.parentElement.querySelector('pre'); if (!pre) return;
      var text = pre.innerText;
      function done() { btn.textContent = '已复制'; setTimeout(function () { btn.textContent = '复制'; }, 1600); }
      function fallback() {
        var ta = document.createElement('textarea'); ta.value = text;
        document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); } catch (e) {}
        ta.remove(); done();
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(fallback);
      } else fallback();
    });
  });
  root.querySelectorAll('.langtabs').forEach(function (tabs) {
    if (tabs.dataset.bound) return; tabs.dataset.bound = '1';
    var wrap = tabs.parentElement;
    tabs.querySelectorAll('button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        tabs.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b === btn); });
        wrap.querySelectorAll('.langpane').forEach(function (p) { p.classList.toggle('on', p.dataset.lang === btn.dataset.lang); });
      });
    });
  });

  // 左侧目录互锁手风琴 + 单模块展示 + 手机抽屉
  root.querySelectorAll('.fxdoc').forEach(function (doc) {
    if (doc.dataset.navbound) return; doc.dataset.navbound = '1';
    var toc = doc.querySelector('.toc'), scrim = doc.querySelector('.scrim');
    function closeDrawer(){ if(toc)toc.classList.remove('open'); if(scrim)scrim.classList.remove('on'); }
    var db = doc.querySelector('.drawer-btn');
    if (db) db.addEventListener('click', function(){ toc.classList.add('open'); if(scrim)scrim.classList.add('on'); });
    if (scrim) scrim.addEventListener('click', closeDrawer);
    function show(id){
      var panel = doc.querySelector('.panel[data-panel="'+id+'"]'); if(!panel) return false;
      doc.querySelectorAll('.panel').forEach(function(p){ p.classList.toggle('on', p===panel); });
      doc.querySelectorAll('.toc-items a').forEach(function(a){ a.classList.toggle('on', a.dataset.panel===id); });
      doc.querySelectorAll('.toc-group').forEach(function(g){ g.classList.toggle('open', g.dataset.group===panel.dataset.group); });
      closeDrawer(); window.scrollTo({top:0});
      try{ history.replaceState(null,'','#'+id); }catch(e){}
      return true;
    }
    doc.querySelectorAll('.toc-group>button').forEach(function(btn){
      btn.addEventListener('click', function(){
        var g=btn.parentElement, was=g.classList.contains('open');
        doc.querySelectorAll('.toc-group').forEach(function(x){ x.classList.remove('open'); });
        if(!was) g.classList.add('open');
      });
    });
    doc.querySelectorAll('.toc-items a').forEach(function(a){
      a.addEventListener('click', function(ev){ ev.preventDefault(); show(a.dataset.panel); });
    });
    var h=(location.hash||'').slice(1);
    if(!h || !show(h)){ var first=doc.querySelector('.panel'); if(first) show(first.dataset.panel); }
  });
}
