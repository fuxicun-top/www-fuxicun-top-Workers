// 后台「网站内容管理」文案前台生效：协议/隐私全文、API文档介绍与快速上手补充
(function(){'use strict';
var script=document.currentScript;var kind=script&&script.dataset?script.dataset.kind:'';
fetch('/api/bootstrap').then(function(r){return r.json();}).then(function(r){
 var c=(r&&r.data&&r.data.config)||{};
 if(kind==='privacy'||kind==='terms'){var v=c[kind+'_content'];if(v){var a=document.querySelector('article');if(a)a.innerHTML=v;}return;}
 var intro=c['api_docs_'+kind+'_intro'],quick=c['api_docs_'+kind+'_quickstart'];
 var tries=0;var timer=setInterval(function(){tries++;
   var head=document.querySelector('.doc-head p');var panel=document.querySelector('[data-panel="quickstart"]');
   if(intro&&head)head.textContent=intro;
   if(quick&&panel&&!panel.querySelector('.admin-quickstart-note')){var d=document.createElement('div');d.className='admin-quickstart-note';d.style.cssText='background:#f0f7f4;border:1px solid #b7e4c7;border-radius:10px;padding:12px 16px;margin:12px 0;white-space:pre-wrap;';d.textContent=quick;panel.insertBefore(d,panel.firstChild);}
   if((!intro||head)&&(!quick||panel)||tries>40)clearInterval(timer);
 },250);
}).catch(function(){});
})();
