// API文档内容管理：三套文档逐项编辑说明HTML，覆盖存 site_config.api_docs_overrides（yl隔离键后端处理）
(function(){'use strict';
var SUITES=[
 {key:'public',icon:'🌐',name:'公开API',url:'/api-docs.html',open:'/api-docs.html'},
 {key:'user',icon:'👤',name:'普通用户API',url:'/user/api-docs-content.html',open:'/user/api-docs.html'},
 {key:'admin',icon:'🛡️',name:'管理员API',url:'/api/admin/api-docs',open:'/admin/api-docs.html',auth:true}
];
var overrides={public:{},user:{},admin:{}};
var items={}; // suite -> [{id,title,group,def}]
var current=null; // {suite,id,title,group,def}
function esc(s){return String(s||'').replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function descHtml(panel,id){return panel.innerHTML.trim();}
function isWhole(html,id){return id==='__intro'||id.indexOf('ep-')!==0||/<section[\s>]|langwrap|class="endpoint"/.test(html||'');}
function spliceLegacy(def,legacy){
 var d=document.createElement('div');d.innerHTML=def;
 var section=d.querySelector('section')||d;var h4=null;
 Array.prototype.forEach.call(section.children,function(ch){if(!h4&&ch.tagName==='H4')h4=ch;});
 var auth=section.querySelector('.auth');var node=auth?auth.parentElement.nextElementSibling:section.firstElementChild;
 var rm=[];while(node&&node!==h4){rm.push(node);node=node.nextElementSibling;}
 rm.forEach(function(n){n.remove();});
 var div=document.createElement('div');div.className='api-doc-custom';div.innerHTML=legacy;
 if(h4)section.insertBefore(div,h4);else section.appendChild(div);
 return d.innerHTML.trim();
}
var openSuites={public:true},openGroups={'public|开始使用':true};
function setNav(open){
 var tree=document.getElementById('doc-tree'),bd=document.getElementById('doc-nav-backdrop'),tg=document.getElementById('doc-nav-toggle');
 if(tree)tree.classList.toggle('open',!!open);
 if(bd)bd.classList.toggle('open',!!open);
 if(tg)tg.setAttribute('aria-expanded',open?'true':'false');
 document.body.style.overflow=open?'hidden':'';
}
function closeNav(){setNav(false);}
async function fetchSuite(s){
 var opts=s.auth?{headers:{'Authorization':'Bearer '+Auth.getToken()}}:{};
 var r=await fetch(s.url,opts);if(!r.ok)throw new Error(s.name+'加载失败 '+r.status);
 var doc=new DOMParser().parseFromString(await r.text(),'text/html');
 var list=[];
 var head=doc.querySelector('.doc-head p');
 list.push({id:'__intro',title:'文档介绍',group:'开始使用',def:head?head.innerHTML.trim():''});
 doc.querySelectorAll('.toc-group').forEach(function(g){
   var group=g.dataset.group||'其他';
   g.querySelectorAll('.toc-items a[data-panel]').forEach(function(a){
     var id=a.dataset.panel;var panel=doc.querySelector('.panel[data-panel="'+id+'"]');
     if(!panel)return;
     list.push({id:id,title:a.textContent.replace(/\s+/g,' ').trim(),group:group,def:descHtml(panel,id)});
   });
 });
 return list;
}
function isModified(suite,id){return !!(overrides[suite]&&typeof overrides[suite][id]==='string');}
function arrow(open){return '<span class="docmgmt-arrow'+(open?' open':'')+'" aria-hidden="true">\u203a</span>';}
function renderTree(filter){
 if(!filter){var firstSuite=SUITES.find(function(s){return openSuites[s.key];});openSuites={};if(firstSuite)openSuites[firstSuite.key]=true;
  var openGroupKeys=Object.keys(openGroups).filter(function(k){return firstSuite&&k.split('|')[0]===firstSuite.key;});openGroups={};if(openGroupKeys.length)openGroups[openGroupKeys[0]]=true;}
 var tree=document.getElementById('doc-tree-list');var html='';
 SUITES.forEach(function(s){
   var groups={};var order=[];
   (items[s.key]||[]).forEach(function(it){
     if(filter&&(it.title+' '+it.id+' '+it.group).toLowerCase().indexOf(filter)===-1)return;
     if(!groups[it.group]){groups[it.group]=[];order.push(it.group);}
     groups[it.group].push(it);
   });
   var total=order.reduce(function(n,g){return n+groups[g].length;},0);
   if(filter&&!total)return;
   var suiteOpen=!!filter||!!openSuites[s.key];
   html+='<div class="docmgmt-suite'+(suiteOpen?' open':'')+'"><button type="button" data-suite-toggle="'+s.key+'" aria-expanded="'+suiteOpen+'"><span class="docmgmt-ico" aria-hidden="true">'+s.icon+'</span>'+esc(s.name)+'（'+total+'项）'+arrow(suiteOpen)+'</button><div class="docmgmt-groups">';
   order.forEach(function(g){
     var gk=s.key+'|'+g;var groupOpen=!!filter||!!openGroups[gk];
     html+='<div class="docmgmt-group'+(groupOpen?' open':'')+'"><button type="button" data-group-toggle="'+esc(gk)+'" aria-expanded="'+groupOpen+'"><span class="docmgmt-ico" aria-hidden="true">'+(groupOpen?'📂':'📁')+'</span>'+esc(g)+arrow(groupOpen)+'</button><div class="docmgmt-items">';
     groups[g].forEach(function(it){
       var on=current&&current.suite===s.key&&current.id===it.id;
       html+='<button type="button" class="docmgmt-item'+(on?' on':'')+'" data-suite="'+s.key+'" data-id="'+esc(it.id)+'"><span class="docmgmt-ico" aria-hidden="true">'+(it.id.indexOf('ep-')===0?'🔌':'📄')+'</span>'+esc(it.title)+(isModified(s.key,it.id)?'<span class="docmgmt-badge">已改</span>':'')+'</button>';
     });
     html+='</div></div>';
   });
   html+='</div></div>';
 });
 tree.innerHTML=html||'无匹配项目';
 tree.querySelectorAll('[data-suite-toggle]').forEach(function(b){b.onclick=function(){var k=b.dataset.suiteToggle;var willOpen=!openSuites[k];openSuites={};openGroups={};if(willOpen){openSuites[k]=true;var first=(items[k]||[])[0];if(first)openGroups[k+'|'+first.group]=true;}renderTree(document.getElementById('doc-search').value.trim().toLowerCase());};});
 tree.querySelectorAll('[data-group-toggle]').forEach(function(b){b.onclick=function(){var k=b.dataset.groupToggle;var suite=k.split('|')[0];var willOpen=!openGroups[k];Object.keys(openGroups).forEach(function(x){if(x.split('|')[0]===suite)delete openGroups[x];});if(willOpen)openGroups[k]=true;openSuites={};openSuites[suite]=true;renderTree(document.getElementById('doc-search').value.trim().toLowerCase());};});
 tree.querySelectorAll('.docmgmt-item').forEach(function(b){b.onclick=function(){select(b.dataset.suite,b.dataset.id);};});
}
function select(suite,id){
 var it=(items[suite]||[]).find(function(x){return x.id===id;});if(!it)return;
 current={suite:suite,id:id,title:it.title,group:it.group,def:it.def};
 var s=SUITES.find(function(x){return x.key===suite;});
 document.getElementById('doc-title').textContent=s.name+' · '+it.title;
 document.getElementById('doc-meta').textContent='分类：'+it.group+'　项目ID：'+id+(isModified(suite,id)?'　状态：已自定义（恢复默认可回到生成版）':'　状态：生成版默认');
 var ed=document.getElementById('doc-editor');
 openSuites={};openSuites[suite]=true;Object.keys(openGroups).forEach(function(x){if(x.split('|')[0]===suite)delete openGroups[x];});openGroups[suite+'|'+it.group]=true;
 ed.value=isModified(suite,id)?(isWhole(overrides[suite][id],id)?overrides[suite][id]:spliceLegacy(it.def,overrides[suite][id])):it.def;
 ed.disabled=false;
 document.getElementById('doc-save').disabled=false;
 document.getElementById('doc-restore').disabled=!isModified(suite,id);
 var open=document.getElementById('doc-open');open.href=s.open+(id==='__intro'?'':'#'+id);open.style.display='';
 preview();renderTree(document.getElementById('doc-search').value.trim().toLowerCase());closeNav();
}
function sanitizePreview(html){
 var d=document.createElement('div');d.innerHTML=String(html||'');
 d.querySelectorAll('script,iframe,object,embed,form,link,meta,base').forEach(function(n){n.remove();});
 d.querySelectorAll('*').forEach(function(n){Array.prototype.slice.call(n.attributes||[]).forEach(function(a){var name=a.name.toLowerCase(),val=String(a.value||'').trim().toLowerCase();if(name.indexOf('on')===0||((name==='href'||name==='src')&&val.indexOf('javascript:')===0))n.removeAttribute(a.name);});});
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
function rebindPreview(root){
 fxEnsureCopyBtns(root);
 root.querySelectorAll('.copybtn').forEach(function(btn){btn.onclick=function(){fxDoCopy(btn);};});
 root.querySelectorAll('.langtabs').forEach(function(tabs){var wrap=tabs.parentElement;tabs.querySelectorAll('button').forEach(function(btn){btn.onclick=function(){tabs.querySelectorAll('button').forEach(function(b){b.classList.toggle('on',b===btn);});wrap.querySelectorAll('.langpane').forEach(function(pn){pn.classList.toggle('on',pn.dataset.lang===btn.dataset.lang);});};});});
}
function preview(){
 var box=document.getElementById('doc-preview');var val=document.getElementById('doc-editor').value;
 if(!val){box.innerHTML='<span style="color:#888">（空）</span>';return;}
 // 与前台文档页同结构：.fxdoc > .panel.on（整页说明含接口自动部分完整渲染）
 box.innerHTML='<div class="panel on">'+sanitizePreview(val)+'</div>';
 rebindPreview(box);
}
async function persist(msg){
 var r=await API.put('/admin/config',{api_docs_overrides:JSON.stringify(overrides)});
 if(!r.success)throw new Error(r.message||'保存失败');
 Toast.success(msg);
}
async function save(){
 if(!current)return;
 var val=document.getElementById('doc-editor').value.trim();
 if(!val){Toast.error('说明不能为空，想回到生成版请点恢复默认');return;}
 if(val.length>20000){Toast.error('说明过长（上限20000字）');return;}
 var btn=document.getElementById('doc-save');btn.disabled=true;
 try{
   if(val===current.def.trim())delete overrides[current.suite][current.id];
   else overrides[current.suite][current.id]=val;
   await persist('已保存，前台文档刷新即生效');
   select(current.suite,current.id);
 }catch(e){Toast.error('保存失败：'+e.message);}
 btn.disabled=false;
}
async function restore(){
 if(!current||!isModified(current.suite,current.id))return;
 if(!confirm('恢复「'+current.title+'」为生成版默认说明？'))return;
 var btn=document.getElementById('doc-restore');btn.disabled=true;
 try{delete overrides[current.suite][current.id];await persist('已恢复默认');select(current.suite,current.id);}
 catch(e){Toast.error('恢复失败：'+e.message);btn.disabled=false;}
}
async function init(){
 if(!Admin.init())return;
 try{
   var cfg=await API.get('/admin/config');
   if(cfg.success&&cfg.data&&cfg.data.api_docs_overrides){
     try{var parsed=JSON.parse(cfg.data.api_docs_overrides);['public','user','admin'].forEach(function(k){if(parsed&&parsed[k]&&typeof parsed[k]==='object')overrides[k]=parsed[k];});}catch(e){}
   }
   for(var i=0;i<SUITES.length;i++)items[SUITES[i].key]=await fetchSuite(SUITES[i]);
   renderTree('');
   document.getElementById('doc-nav-toggle').onclick=function(){setNav(!document.getElementById('doc-tree').classList.contains('open'));};
   document.getElementById('doc-nav-close').onclick=closeNav;
   document.getElementById('doc-nav-backdrop').onclick=closeNav;
   document.addEventListener('keydown',function(e){if(e.key==='Escape')closeNav();});
   setNav(true);
   document.getElementById('doc-editor').addEventListener('input',preview);
   document.getElementById('doc-save').onclick=save;
   document.getElementById('doc-restore').onclick=restore;
   var searchEl=document.getElementById('doc-search');searchEl.addEventListener('input',function(){setNav(true);renderTree(this.value.trim().toLowerCase());});searchEl.addEventListener('focus',function(){setNav(true);});
 }catch(e){document.getElementById('doc-tree-list').textContent='加载失败：'+e.message;Toast.error('加载失败：'+e.message);}
}
document.addEventListener('DOMContentLoaded',init);
})();
