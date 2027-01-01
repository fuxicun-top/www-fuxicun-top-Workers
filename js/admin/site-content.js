(function(){'use strict';
var loaded=false;
// 系统默认文案（与前台硬编码一致）：后台打开时自动填入当前生效值，未在库里改过的字段填这里
var DEFAULTS={
 site_title:'富川福溪村官网｜千年古村旅游指南：百柱庙·潇贺古道·火把节',
 site_subtitle:'百柱庙 · 潇贺古道 · 瑶族风情｜游览攻略与村庄故事',
 logo_text:'福溪村',
 home_hero_title:'广西富川福溪村官网 · 千年古村',
 home_hero_subtitle:'百柱庙 · 潇贺古道 · 瑶族风情｜游览攻略与村庄故事',
 home_intro:'福溪村位于广西贺州市富川瑶族自治县朝东镇，始建于宋代，2012年列入首批中国传统村落名录。这里是福溪村官方网站，可查百柱庙、潇贺古道、青石板街、风雨桥等看点，以及一日联游安排和正月十六火把节信息（免费开放，不收门票、无需购票预约）。',
 announcement_text:'',announcement_link:'',
 search_hot_words:'百柱庙,火把节,潇贺古道,耍春牛,春节路线,理学文化',
 footer_links:'走进福溪|/about\n理学文化|/culture\n古村风貌|/scenery\n旅游指南|/travel',
 footer_community_links:'新闻动态|/news\n全部文章|/articles\n村民故事|/articles?category=villager-stories\n图片画廊|/gallery',
 privacy_content:'',terms_content:'',
 api_docs_public_intro:'面向智能体与开发者：全站已发布公开内容免 Key 直接查（文章、搜索、分类、站点、Markdown 纯文本），支持跨域。左侧选分类、点接口，右侧只显示该接口的说明与 curl/PHP/Python/JavaScript 示例。转载引用请注明来源「福溪村官网」并附原文链接。',
 api_docs_public_quickstart:'公开 API 不用注册、不用 Key，任何智能体与程序直接调用，支持跨域。先搜一下试试：',
 api_docs_user_intro:'登录用户用自己的 API Key 调用权限范围内的接口（文章草稿、媒体、评论、自己的 Key 管理）。左侧选分类、点接口，右侧只显示该接口详情与四种语言可复制示例。公开内容免 Key 查询见公开 API 文档。',
 api_docs_user_quickstart:'只想查公开内容（文章/搜索）？不用注册、不用 Key，直接跳到下面第 3 步。想用程序发草稿、传图、评论，才需要第 1-2 步拿 Key。',
 api_docs_admin_intro:'官网全栈 API 管理员文档：含普通用户全部接口，外加发布、用户、设置、站点结构、统计日志、飞牛直发与全站 Key 管理。仅管理员登录可见。左侧选分类、点接口，右侧只显示该接口详情。',
 api_docs_admin_quickstart:'只想查公开内容（文章/搜索）？不用注册、不用 Key，直接跳到下面第 3 步。想用程序发草稿、传图、评论，才需要第 1-2 步拿 Key。'
};
function fill(data){
 document.querySelectorAll('#content-form [name]').forEach(function(i){
   var v=data&&data[i.name];
   i.value=(v!==undefined&&v!==null&&String(v)!=='')?v:(DEFAULTS[i.name]||'');
 });
 document.getElementById('announcement_enabled').checked=!!data&&data.announcement_enabled==='true';
 // yl预览专属：后台同步显示预览公告（未写共享库，正式不受影响）
 if(window.location.hostname==='yl.fuxicun.top'&&!document.getElementById('announcement_enabled').checked){document.getElementById('announcement_enabled').checked=true;var _at=document.querySelector('[name="announcement_text"]');if(_at&&!_at.value)_at.value='欢迎来到福溪村官网｜千年古村 · 百柱庙 · 潇贺古道 · 火把节，免费开放游览';var _al=document.querySelector('[name="announcement_link"]');if(_al&&!_al.value)_al.value='https://yl.fuxicun.top/about';}
}
async function fetchArticle(url){
 var t=await (await fetch(url)).text();
 var d=new DOMParser().parseFromString(t,'text/html');
 var a=d.querySelector('article');
 return a?a.innerHTML.trim():'';
}
function init(){
 if(!Admin.init())return;
 if(window.HtmlPreview){HtmlPreview.attach(document.querySelector('[name="privacy_content"]'),{variant:'article'});HtmlPreview.attach(document.querySelector('[name="terms_content"]'),{variant:'article'});HtmlPreview.attach(document.querySelector('[name="home_intro"]'),{variant:'text'});}
 load();
 document.getElementById('btn-save').onclick=save;
 document.getElementById('btn-restore').onclick=async function(){
   if(!confirm('把所有编辑框填回代码内置的系统默认文案（网站最初的静态默认内容）？点后只填框，还需点「保存并前台生效」才会生效。'))return;
   fill({});
   document.getElementById('announcement_enabled').checked=false;
   try{
     document.querySelector('[name="privacy_content"]').value=await fetchArticle('/privacy.html');
     document.querySelector('[name="terms_content"]').value=await fetchArticle('/terms.html');
   }catch(e){}
   Toast.success('已填回系统默认文案，确认后点保存生效');
 };
}
async function load(){
 try{
  var r=await API.get('/admin/config');
  if(!r.success)throw new Error(r.message||'加载失败');
  var data=r.data||{};
  fill(data);
  if(!data.privacy_content)document.querySelector('[name="privacy_content"]').value=await fetchArticle('/privacy.html');
  if(!data.terms_content)document.querySelector('[name="terms_content"]').value=await fetchArticle('/terms.html');
  loaded=true;
  document.getElementById('btn-save').disabled=false;
  document.getElementById('btn-restore').disabled=false;
 }catch(e){Toast.error('加载失败：'+e.message);}
}
async function save(){
 if(!loaded)return;
 var data={};
 document.querySelectorAll('#content-form [name]').forEach(function(i){data[i.name]=i.value;});
 data.announcement_enabled=document.getElementById('announcement_enabled').checked?'true':'false';
 var btn=document.getElementById('btn-save');btn.disabled=true;
 try{
  var r=await API.put('/admin/config',data);
  if(r.success)Toast.success('已保存，前台刷新即生效');else Toast.error(r.message||'保存失败');
 }catch(e){Toast.error('保存失败：'+e.message);}
 btn.disabled=false;
}
document.addEventListener('DOMContentLoaded',init);
})();
