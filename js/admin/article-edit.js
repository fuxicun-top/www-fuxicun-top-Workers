// ========================================
// 文件说明：后台文章编辑页脚本（共享 Markdown 编辑器）
// 文件路径：js/admin/article-edit.js
// 加载：GET /api/admin/articles/:id（CONFIG.API_BASE=/api，故路径写 /admin/articles/:id）
// 提交契约：content 为 Markdown，excerpt 与 summary 同值，
// status：保存草稿=draft，发布=published
// ========================================

(function() {
  'use strict';

  var articleId = null;
  var editor = null;
  var submitting = false;
  var originalStatus = null;
  var articleLoaded = false; // 新建时 init 置 true；编辑时加载成功前禁用保存
  var saved = false;

  function $(id) { return document.getElementById(id); }

  function init() {
    if (!Admin.init()) return;

    var params = new URLSearchParams(window.location.search);
    var rawId = params.get('id');
    if (rawId && !/^\d+$/.test(rawId)) {
      Toast.error('文章ID不合法');
      window.location.href = '/admin/articles.html';
      return;
    }
    articleId = rawId ? parseInt(rawId, 10) : null;
    articleLoaded = !articleId;

    if (articleId) {
      $('page-title').textContent = '编辑文章 #' + articleId;
      document.title = '编辑文章 #' + articleId + ' - 福溪村后台';
    }

    editor = ArticleEditor.create('#article-editor', {
      storageKey: 'fuxicun:article-draft:admin-' + ((Auth.getUser() || {}).id || 'anon') + '-' + (articleId ? 'edit:' + articleId : 'new'),
      collectDraft: function() {
        return {
          title: $('article-title').value,
          category_id: $('article-category').value,
          cover_image: $('article-cover').value,
          excerpt: $('article-excerpt').value,
          featured: $('article-featured').checked ? '1' : ''
        };
      },
      restoreDraft: function(extra) {
        $('article-title').value = extra.title || '';
        $('article-category').value = extra.category_id || '';
        $('article-excerpt').value = extra.excerpt || '';
        $('article-featured').checked = !!extra.featured;
        setCover(extra.cover_image || '');
      }
    });

    ['article-title', 'article-category', 'article-cover', 'article-excerpt', 'article-featured']
      .forEach(function(id) {
        $(id).addEventListener('input', function() { editor.scheduleAutosave(); });
        $(id).addEventListener('change', function() { editor.scheduleAutosave(); });
      });

    $('article-cover').addEventListener('input', function() { previewCover(this.value); });
    $('cover-upload-trigger').onclick = function() { $('cover-file').click(); };
    $('cover-file').onchange = function() { uploadCover(this.files[0]); this.value = ''; };
    $('cover-remove').onclick = function() { setCover(''); editor.scheduleAutosave(); };

    $('btn-cancel').onclick = function() { history.back(); };
    $('btn-save').onclick = function() { save('draft'); };
    $('btn-publish').onclick = function() { save('published'); };

    if (!articleLoaded) setSaveDisabled(true);
    document.addEventListener('keydown', function(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        // 已发布文章 Ctrl+S 保存修改保持发布，其余存草稿
        save(originalStatus === 'published' ? 'published' : 'draft');
      }
    });

    // 先分类、后文章，最后检查本地草稿；新建文章无需加载，直接解锁表单
    if (articleId) {
      retryLoad();
    } else {
      Utils.hideLoading('#edit-card');
      loadCategories().then(function() { editor.checkDraft(); });
    }
  }

  function retryLoad() {
    Utils.showLoading('#edit-card', '文章数据加载中…');
    setSaveDisabled(true);
    loadCategories()
      .then(loadArticle)
      .then(function() { if (articleLoaded) editor.checkDraft(); });
  }

  function setSaveDisabled(disabled) {
    var s = $('btn-save'); if (s) s.disabled = disabled;
    var pub = $('btn-publish'); if (pub) pub.disabled = disabled;
  }

  async function loadCategories() {
    try {
      var result = await API.get('/categories');
      if (result.success) {
        var select = $('article-category');
        select.length = 1; // 重试时先清空，避免分类重复
        result.data.forEach(function(cat) {
          var option = document.createElement('option');
          option.value = cat.id;
          option.textContent = cat.name;
          select.appendChild(option);
        });
      }
    } catch (e) {
      console.error('加载分类失败:', e);
    }
  }

  async function loadArticle() {
    if (!articleId) return;
    try {
      var result = await API.get('/admin/articles/' + articleId);
      if (!result.success) {
        Utils.showLoadError('#edit-card', '文章不存在或已被删除，无法编辑。',
          function() { window.location.href = '/admin/articles.html'; }, '返回文章管理');
        return;
      }
      articleLoaded = true;
      setSaveDisabled(false);
      var article = result.data;
      originalStatus = article.status || null;
      $('article-title').value = article.title || '';
      $('article-excerpt').value = article.excerpt || article.summary || '';
      // 旧文章内容可能是 HTML，自动转换为 Markdown 加载
      editor.setValue(ArticleEditor.htmlToMarkdown(article.content || ''), { silent: true });
      if (article.category_id) $('article-category').value = article.category_id;
      $('article-featured').checked = !!(article.is_top || article.is_featured || article.featured);
      setCover(article.cover_image || '');
      Utils.hideLoading('#edit-card');
    } catch (e) {
      Utils.showLoadError('#edit-card', '文章数据加载失败：' + e.message + '。表单已锁定，不会覆盖原文，请重试。', retryLoad);
    }
  }

  function setCover(url) {
    $('article-cover').value = url || '';
    previewCover(url || '');
  }

  function previewCover(url) {
    var preview = $('cover-preview');
    if (url && url.trim()) {
      preview.src = url;
      preview.style.display = 'block';
      preview.onerror = function() { this.style.display = 'none'; };
    } else {
      preview.style.display = 'none';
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

  async function save(status) {
    if (submitting || saved) return;
    if (!articleLoaded) { Toast.error('文章尚未加载成功，不能保存'); return; }
    var title = $('article-title').value.trim();
    var content = editor.getValue().trim();
    var excerpt = $('article-excerpt').value.trim();

    if (!title) { Toast.warning('请输入文章标题'); $('article-title').focus(); return; }
    if (!content) { Toast.warning('请输入文章内容'); editor.focus(); return; }

    submitting = true;
    var btnSave = $('btn-save');
    var btnPublish = $('btn-publish');
    var activeBtn = status === 'published' ? btnPublish : btnSave;
    var originalText = activeBtn.textContent;
    btnSave.disabled = true;
    btnPublish.disabled = true;
    activeBtn.textContent = '保存中...';

    try {
      var data = {
        title: title,
        content: content,
        excerpt: excerpt,
        summary: excerpt,
        cover_image: $('article-cover').value.trim(),
        category_id: $('article-category').value || null,
        status: status,
        is_top: $('article-featured').checked
      };
      var result = articleId
        ? await API.put('/admin/articles/' + articleId, data)
        : await API.post('/admin/articles', data);

      if (result.success) {
        saved = true; // 跳转前保持禁用，防重复提交
        editor.clearDraft();
        Toast.success(articleId ? '文章更新成功' : '文章创建成功');
        setTimeout(function() { window.location.href = '/admin/articles.html'; }, 1000);
      } else {
        Toast.error(result.message || '保存失败');
      }
    } catch (e) {
      Toast.error('保存失败: ' + e.message);
    } finally {
      submitting = false;
      if (!saved) {
        btnSave.disabled = false;
        btnPublish.disabled = false;
        activeBtn.textContent = originalText;
      }
    }
  }

  // 兼容旧页面可能用到的全局入口
  window.ArticleEdit = {
    save: save,
    previewCover: previewCover,
    getEditor: function() { return editor; }
  };

  document.addEventListener('DOMContentLoaded', init);
})();
