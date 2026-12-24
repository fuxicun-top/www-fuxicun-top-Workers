// ========================================
// 文件说明：编辑文章页脚本（共享 Markdown 编辑器）
// 文件路径：js/pages/user-edit-article.js
// 加载：GET /api/user/articles/:id（CONFIG.API_BASE=/api，故路径写 /user/articles/:id）
// 提交契约：content 为 Markdown，excerpt 与 summary 同值，
// status：保存草稿=draft，提交审核=pending
// ========================================

(function() {
  'use strict';

  var articleId = null;
  var editor = null;
  var submitting = false;
  var originalStatus = null; // 原文章状态：已发布文章提交时不带 status，避免被打回待审核下线
  var articleLoaded = false; // 加载成功前禁用保存，防止空白覆盖原文
  var saved = false;

  function $(id) { return document.getElementById(id); }

  function init() {
    if (!UserPanel.init()) return;

    var params = new URLSearchParams(window.location.search);
    articleId = params.get('id');
    if (!articleId || !/^\d+$/.test(articleId)) {
      Toast.error('文章ID不合法');
      window.location.href = '/user/articles.html';
      return;
    }
    articleId = parseInt(articleId, 10);
    $('article-id').value = articleId;

    editor = ArticleEditor.create('#article-editor', {
      storageKey: 'fuxicun:article-draft:user-edit:' + ((Auth.getUser() || {}).id || 'anon') + ':' + articleId,
      collectDraft: function() {
        return {
          title: $('article-title').value,
          category_id: $('category-select').value,
          cover_image: $('cover-image-input').value,
          excerpt: $('article-excerpt').value
        };
      },
      restoreDraft: function(extra) {
        $('article-title').value = extra.title || '';
        $('category-select').value = extra.category_id || '';
        $('article-excerpt').value = extra.excerpt || '';
        setCover(extra.cover_image || '');
      }
    });

    $('edit-form').addEventListener('input', function() { editor.scheduleAutosave(); });
    $('edit-form').addEventListener('change', function() { editor.scheduleAutosave(); });

    $('edit-form').onsubmit = function(e) {
      e.preventDefault();
      saveArticle('pending');
    };
    $('btn-save-draft').onclick = function() { saveArticle('draft'); };

    $('cover-upload-trigger').onclick = function() { $('cover-file').click(); };
    $('cover-file').onchange = function() { uploadCover(this.files[0]); this.value = ''; };
    $('cover-remove').onclick = function() { setCover(''); editor.scheduleAutosave(); };
    window.removeCover = function() { setCover(''); };

    setSaveDisabled(true);
    document.addEventListener('keydown', function(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        // 已发布文章 Ctrl+S 保存修改（不转草稿），其余存草稿
        saveArticle(originalStatus === 'published' ? 'pending' : 'draft');
      }
    });

    // 先分类、后文章，最后检查本地草稿（避免恢复提示覆盖服务端内容）
    retryLoad();
  }

  function retryLoad() {
    Utils.showLoading('#edit-card', '文章数据加载中…');
    setSaveDisabled(true);
    loadCategories()
      .then(loadArticle)
      .then(function() { if (articleLoaded) editor.checkDraft(); });
  }

  function setSaveDisabled(disabled) {
    var d = $('btn-save-draft'); if (d) d.disabled = disabled;
    var s = $('btn-save'); if (s) s.disabled = disabled;
  }

  async function loadCategories() {
    try {
      var result = await API.get('/categories');
      if (result.success) {
        var select = $('category-select');
        select.length = 1; // 重试时先清空，避免分类重复
        result.data.forEach(function(cat) {
          var option = document.createElement('option');
          option.value = cat.id;
          option.textContent = cat.name;
          select.appendChild(option);
        });
      }
    } catch (e) {
      console.error('Load categories error:', e);
    }
  }

  async function loadArticle() {
    try {
      var result = await API.get('/user/articles/' + articleId);
      if (result.success) {
        articleLoaded = true;
        setSaveDisabled(false);
        var article = result.data;
        originalStatus = article.status || null;
        if (originalStatus === 'published') $('btn-save').textContent = '保存修改';
        $('article-title').value = article.title || '';
        $('article-excerpt').value = article.excerpt || article.summary || '';
        // 旧文章内容可能是 HTML，自动转换为 Markdown 加载
        editor.setValue(ArticleEditor.htmlToMarkdown(article.content || ''), { silent: true });
        if (article.category_id) $('category-select').value = article.category_id;
        setCover(article.cover_image || '');
        Utils.hideLoading('#edit-card');
      } else {
        Utils.showLoadError('#edit-card', '文章不存在或已被删除，无法编辑。',
          function() { window.location.href = '/user/articles.html'; }, '返回我的文章');
      }
    } catch (e) {
      Utils.showLoadError('#edit-card', '文章数据加载失败：' + e.message + '。表单已锁定，不会覆盖原文，请重试。', retryLoad);
    }
  }

  function setCover(url) {
    $('cover-image-input').value = url || '';
    if (url) {
      $('cover-preview-img').src = url;
      $('cover-preview').style.display = 'block';
      $('cover-upload-btn').style.display = 'none';
    } else {
      $('cover-preview').style.display = 'none';
      $('cover-upload-btn').style.display = '';
      $('cover-file').value = '';
    }
  }

  async function uploadCover(file) {
    if (!file) return;
    if (!CONFIG.ALLOWED_IMAGE_TYPES.includes(file.type)) {
      Toast.error('仅支持 JPG、PNG、WebP 格式');
      return;
    }
    if (file.size > CONFIG.UPLOAD_IMAGE_MAX_SIZE) {
      Toast.error('图片大小不能超过5MB');
      return;
    }
    try {
      var result = await API.upload(file, 'image');
      if (result.success) {
        setCover(result.data.url);
        editor.scheduleAutosave();
        Toast.success('封面上传成功');
      } else {
        Toast.error(result.message || '上传失败');
      }
    } catch (e) {
      Toast.error('上传失败: ' + e.message);
    }
  }

  async function saveArticle(status) {
    if (submitting || saved) return;
    if (!articleLoaded) { Toast.error('文章尚未加载成功，不能保存'); return; }
    var title = $('article-title').value.trim();
    var content = editor.getValue().trim();
    var excerpt = $('article-excerpt').value.trim();

    if (!title) { Toast.error('请输入文章标题'); $('article-title').focus(); return; }
    if (!content) { Toast.error('请输入文章内容'); editor.focus(); return; }

    submitting = true;
    var btnDraft = $('btn-save-draft');
    var btnSubmit = $('btn-save');
    var activeBtn = status === 'draft' ? btnDraft : btnSubmit;
    var originalText = activeBtn.textContent;
    btnDraft.disabled = true;
    btnSubmit.disabled = true;
    activeBtn.textContent = '提交中...';

    try {
      var data = {
        title: title,
        content: content,
        excerpt: excerpt,
        summary: excerpt,
        cover_image: $('cover-image-input').value,
        category_id: $('category-select').value || null
      };
      // 已发布文章点「保存修改」不传 status，API 保持原 published 状态；
      // 显式点「保存草稿」才转 draft，其余情况提交审核 pending
      if (!(status === 'pending' && originalStatus === 'published')) data.status = status;
      var result = await API.put('/articles/' + articleId, data);
      if (result.success) {
        saved = true; // 跳转前保持禁用，防重复提交
        editor.clearDraft();
        Toast.success(status === 'draft' ? '草稿已保存' : (originalStatus === 'published' ? '修改已保存' : '文章已提交审核'));
        setTimeout(function() { window.location.href = '/user/articles.html'; }, 1200);
      } else {
        Toast.error(result.message || '提交失败');
      }
    } catch (e) {
      Toast.error(e.message);
    } finally {
      submitting = false;
      if (!saved) {
        btnDraft.disabled = false;
        btnSubmit.disabled = false;
        activeBtn.textContent = originalText;
      }
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
