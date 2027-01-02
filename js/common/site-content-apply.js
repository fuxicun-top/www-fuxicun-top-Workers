// 后台文案前台生效：协议/隐私全文、API文档介绍/快速上手、API文档逐项说明覆盖（后台「API文档内容管理」）
(function(){'use strict';
var script=document.currentScript;var kind=script&&script.dataset?script.dataset.kind:'';
function sanitize(html){
 var d=document.createElement('div');d.innerHTML=String(html||'');
 d.querySelectorAll('script,iframe,object,embed,form,link,meta,base').forEach(function(n){n.remove();});
 d.querySelectorAll('*').forEach(function(n){
   Array.prototype.slice.call(n.attributes||[]).forEach(function(a){
     var name=a.name.toLowerCase(),val=String(a.value||'').trim().toLowerCase();
     if(name.indexOf('on')===0||((name==='href'||name==='src')&&val.indexOf('javascript:')===0))n.removeAttribute(a.name);
   });
 });
 return d.innerHTML;
}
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
function rebind(root){
 fxEnsureCopyBtns(root);
 root.querySelectorAll('.copybtn').forEach(function(btn){
   if(btn.dataset.bound)return;btn.dataset.bound='1';
   btn.addEventListener('click',function(){fxDoCopy(btn);});
 });
 root.querySelectorAll('.langtabs').forEach(function(tabs){
   if(tabs.dataset.bound)return;tabs.dataset.bound='1';var wrap=tabs.parentElement;
   tabs.querySelectorAll('button').forEach(function(btn){
     btn.addEventListener('click',function(){
       tabs.querySelectorAll('button').forEach(function(b){b.classList.toggle('on',b===btn);});
       wrap.querySelectorAll('.langpane').forEach(function(pn){pn.classList.toggle('on',pn.dataset.lang===btn.dataset.lang);});
     });
   });
 });
}
function applyOverrides(map){
 if(!map||typeof map!=='object')return true;
 var allDone=true;
 Object.keys(map).forEach(function(id){
   var html=map[id];if(typeof html!=='string')return;
   if(id==='__intro'){
     var head=document.querySelector('.doc-head p');
     if(!head){allDone=false;return;}
     if(!head.dataset.docOverride){head.innerHTML=sanitize(html);head.dataset.docOverride='1';}
     return;
   }
   var panel=document.querySelector('.panel[data-panel="'+id+'"]');
   if(!panel){allDone=false;return;}
   if(panel.dataset.docOverride)return;
   if(id.indexOf('ep-')===0&&/<section[\s>]|langwrap|class="endpoint"/.test(html)){
     // 接口项目整页说明覆盖（后台编辑整个页面HTML）
     panel.innerHTML=sanitize(html);rebind(panel);
   }else if(id.indexOf('ep-')===0){
     // 旧版覆盖：只替换说明段（鉴权行之后、请求参数之前）
     var section=panel.querySelector('section')||panel;
     var h4=null;
     Array.prototype.forEach.call(section.children,function(ch){if(!h4&&ch.tagName==='H4')h4=ch;});
     var auth=section.querySelector('.auth');
     var start=auth?auth.parentElement:null;
     var node=start?start.nextElementSibling:section.firstElementChild;
     var toRemove=[];
     while(node&&node!==h4){toRemove.push(node);node=node.nextElementSibling;}
     toRemove.forEach(function(n){n.remove();});
     var div=document.createElement('div');div.className='api-doc-custom';div.innerHTML=sanitize(html);
     if(h4)section.insertBefore(div,h4);else section.appendChild(div);
   }else{
     panel.innerHTML=sanitize(html);rebind(panel);
   }
   panel.dataset.docOverride='1';
 });
 return allDone;
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){rebind(document);});else rebind(document);
// 管理员文档的介绍/覆盖只走管理员鉴权接口，公开 /api/config 不再下发 admin 字段
var __fxCfgUrl=kind==='admin'?'/api/admin/config':'/api/config';
var __fxCfgOpts={};
if(kind==='admin'){try{var __fxToken=(window.Auth&&Auth.getToken&&Auth.getToken())||localStorage.getItem('token')||'';if(__fxToken)__fxCfgOpts.headers={'Authorization':'Bearer '+__fxToken};}catch(e){}}
fetch(__fxCfgUrl,__fxCfgOpts).then(function(r){return r.json();}).then(function(r){
 var c=(r&&r.data)||{};
 if(kind==='privacy'||kind==='terms'){var v=c[kind+'_content'];if(v){var a=document.querySelector('article');if(a)a.innerHTML=v;}return;}
 var intro=c['api_docs_'+kind+'_intro'],quick=c['api_docs_'+kind+'_quickstart'];
 var overrides={};
 try{var all=JSON.parse(c.api_docs_overrides||'{}');overrides=(all&&all[kind])||{};}catch(e){overrides={};}
 var tries=0;var timer=setInterval(function(){tries++;
   var head=document.querySelector('.doc-head p');var panel=document.querySelector('[data-panel="quickstart"]');
   if(intro&&head&&!overrides.__intro&&!head.dataset.docOverride)head.textContent=intro;
   if(quick&&panel&&!overrides.quickstart&&!panel.dataset.docOverride){var qp=panel.querySelector('p');if(qp&&qp.textContent!==quick)qp.textContent=quick;}
   var done=applyOverrides(overrides);
   if(((!intro||head)&&(!quick||panel)&&done)||tries>40)clearInterval(timer);
 },250);
}).catch(function(){});
})();
