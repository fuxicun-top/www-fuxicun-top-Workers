// 后台 HTML 内容效果预览：与前台同款样式，输入实时更新
(function(){'use strict';
var CSS=[
'.fx-html-preview-label{font-size:13px;font-weight:600;color:var(--color-text-secondary,#666);margin:10px 0 6px}',
'.fx-html-preview{border:1px solid var(--color-border,#e5e5e5);border-radius:12px;padding:20px;background:var(--color-bg,#fff);max-height:520px;overflow:auto;word-break:break-word}',
'.fx-html-preview:empty::before{content:"（暂无内容）";color:#999;font-size:14px}',
'.fx-html-preview img{max-width:100%;height:auto}',
'.fx-html-preview a{color:#2d6a4f}',
'.fx-html-preview table{border-collapse:collapse;max-width:100%}',
'.fx-html-preview th,.fx-html-preview td{border:1px solid #ddd;padding:6px 10px}',
'.fx-html-preview pre{background:#1e1e1e;color:#f5f5f5;padding:14px;border-radius:10px;overflow:auto}',
'.fx-html-preview code{font-family:ui-monospace,Menlo,Consolas,monospace}',
/* article: 隐私/协议前台 .content-section 同款 */
'.fx-html-preview--article{max-width:900px;margin:0 auto;color:var(--color-text,#222)}',
'.fx-html-preview--article h1{font-size:24px;font-weight:600;margin-bottom:24px}',
'.fx-html-preview--article h2{font-size:20px;font-weight:600;margin:0 0 12px}',
'.fx-html-preview--article h3{font-size:17px;font-weight:600;margin:16px 0 8px}',
'.fx-html-preview--article section{margin-bottom:24px}',
'.fx-html-preview--article p{line-height:1.8;margin-bottom:8px}',
'.fx-html-preview--article ul,.fx-html-preview--article ol{padding-left:24px;line-height:1.8;margin-bottom:8px}',
/* section: 栏目页 .content-text 同款 */
'.fx-html-preview--section{color:var(--color-text,#222)}',
'.fx-html-preview--section h2{font-size:28px;font-weight:600;margin-bottom:12px}',
'.fx-html-preview--section h3{font-size:24px;font-weight:600;margin-bottom:16px}',
'.fx-html-preview--section p{font-size:16px;line-height:1.8;color:var(--color-text-secondary,#666);margin-bottom:16px}',
'.fx-html-preview--section ul{margin:0 0 16px 24px;list-style:disc}',
'.fx-html-preview--section li{font-size:16px;line-height:1.8;color:var(--color-text-secondary,#666);margin-bottom:8px}',
/* custom: 首页自定义模块 */
'.fx-html-preview--custom{color:var(--color-text,#222);line-height:1.8}',
'.fx-html-preview--custom h2{font-size:28px;font-weight:600;text-align:center;margin-bottom:12px}',
'.fx-html-preview--custom p{font-size:16px;line-height:1.8;margin-bottom:16px}',
/* text: 首页简介 intro-description 同款 */
'.fx-html-preview--text{text-align:center;color:var(--color-text-secondary,#666);font-size:17px;line-height:1.8}',
'.fx-html-preview--text .fx-text-inner{max-width:720px;margin:0 auto}',
/* markdown: 自定义页面正文 */
'.fx-html-preview--markdown{line-height:1.8;color:var(--color-text,#222)}',
'.fx-html-preview--markdown h1{font-size:26px;margin:18px 0 12px}.fx-html-preview--markdown h2{font-size:22px;margin:16px 0 10px}.fx-html-preview--markdown h3{font-size:18px;margin:14px 0 8px}',
'.fx-html-preview--markdown p{margin-bottom:12px}.fx-html-preview--markdown ul,.fx-html-preview--markdown ol{padding-left:24px;margin-bottom:12px}'
].join('\n');
function ensureStyle(){if(document.getElementById('fx-html-preview-style'))return;var s=document.createElement('style');s.id='fx-html-preview-style';s.textContent=CSS;document.head.appendChild(s);}
function sanitize(html){
 var d=document.createElement('div');d.innerHTML=html||'';
 d.querySelectorAll('script,iframe,object,embed,form,link,meta,base').forEach(function(n){n.remove();});
 d.querySelectorAll('*').forEach(function(n){
   Array.prototype.slice.call(n.attributes).forEach(function(a){
     var name=a.name.toLowerCase(),val=String(a.value||'').trim().toLowerCase();
     if(name.indexOf('on')===0||((name==='href'||name==='src'||name==='xlink:href')&&(val.indexOf('javascript:')===0||val.indexOf('data:text/html')===0)))n.removeAttribute(a.name);
   });
 });
 return d.innerHTML;
}
function esc(s){return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
function md(src){
 var lines=esc(src).split(/\n/),out=[],inList=false;
 function inline(t){return t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g,'<img alt="$1" src="$2">').replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,'<a href="$2">$1</a>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/`([^`]+)`/g,'<code>$1</code>');}
 lines.forEach(function(l){
   var m;
   if(m=l.match(/^(#{1,3})\s+(.*)/)){if(inList){out.push('</ul>');inList=false;}out.push('<h'+m[1].length+'>'+inline(m[2])+'</h'+m[1].length+'>');}
   else if(m=l.match(/^\s*[-*]\s+(.*)/)){if(!inList){out.push('<ul>');inList=true;}out.push('<li>'+inline(m[1])+'</li>');}
   else if(l.trim()===''){if(inList){out.push('</ul>');inList=false;}}
   else{if(inList){out.push('</ul>');inList=false;}out.push('<p>'+inline(l)+'</p>');}
 });
 if(inList)out.push('</ul>');
 return out.join('');
}
function attach(ta,opts){
 if(!ta||ta.dataset.htmlPreview)return null;
 opts=opts||{};ensureStyle();ta.dataset.htmlPreview='1';
 var label=document.createElement('div');label.className='fx-html-preview-label';label.textContent='效果预览（与前台同样式，实时更新）';
 var box=document.createElement('div');box.className='fx-html-preview fx-html-preview--'+(opts.variant||'section');
 ta.parentNode.insertBefore(label,ta.nextSibling);ta.parentNode.insertBefore(box,label.nextSibling);
 var last=null;
 function update(){
   if(ta.value===last)return;last=ta.value;
   if(opts.variant==='text')box.innerHTML='<div class="fx-text-inner">'+esc(ta.value)+'</div>';
   else if(opts.variant==='markdown')box.innerHTML=sanitize(md(ta.value));
   else box.innerHTML=sanitize(ta.value);
 }
 ta.addEventListener('input',update);
 var timer=setInterval(function(){if(!document.body.contains(ta)){clearInterval(timer);return;}update();},600);
 update();
 return {update:update,box:box};
}
window.HtmlPreview={attach:attach,sanitize:sanitize};
})();
