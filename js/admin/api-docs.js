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
    bindApiDocs(box);
  } catch (e) {
    box.textContent = '加载失败，请刷新重试。';
  }
});

// 文档代码块复制按钮 + 语言标签切换（注入的正文脚本不执行，绑定逻辑放壳页 JS）
function fxEnsureCopyBtns(root){
 root.querySelectorAll('.req').forEach(function(req){if(req.querySelector('.copybtn'))return;var b=document.createElement('button');b.type='button';b.className='copybtn';b.textContent='复制';b.setAttribute('aria-label','复制请求地址');req.appendChild(b);});
 root.querySelectorAll('pre').forEach(function(pre){var p=pre.parentElement;if(!p)return;if(p.classList.contains('codewrap')){if(!p.querySelector('.copybtn')){var b=document.createElement('button');b.type='button';b.className='copybtn';b.textContent='复制';p.insertBefore(b,pre);}return;}var wrap=document.createElement('div');wrap.className='codewrap';var btn=document.createElement('button');btn.type='button';btn.className='copybtn';btn.textContent='复制';p.insertBefore(wrap,pre);wrap.appendChild(btn);wrap.appendChild(pre);});
}
function fxCopyText(btn){
 var text=btn.dataset.copyText||'';
 if(text)return text;
 var req=btn.closest('.req');
 if(req){var u=req.querySelector('.req-url');return u?u.innerText.trim():Array.prototype.filter.call(req.querySelectorAll('span'),function(x){return !x.classList.contains('m');}).map(function(x){return x.innerText.trim();}).join(' ');}
 var pre=btn.parentElement.querySelector('pre');return pre?pre.innerText:'';
}
function fxDoCopy(btn){
 var text=fxCopyText(btn);if(!text)return;
 function done(ok){btn.textContent=ok?'已复制':'复制失败';setTimeout(function(){btn.textContent='复制';},1600);}
 function fallback(){var ta=document.createElement('textarea');ta.value=text;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();var ok=false;try{ok=document.execCommand('copy');}catch(e){}ta.remove();done(ok);}
 if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(text).then(function(){done(true);}).catch(fallback);else fallback();
}
function bindApiDocs(root) {
  fxEnsureCopyBtns(root);
  root.querySelectorAll('.copybtn').forEach(function (btn) {
    if (btn.dataset.bound) return; btn.dataset.bound = '1';
    btn.addEventListener('click', function () { fxDoCopy(btn); });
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
