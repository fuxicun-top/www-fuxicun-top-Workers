// ========================================
// 文件说明：发表文章页脚本（共享 Markdown 编辑器）
// 文件路径：js/pages/user-publish.js
// 提交契约：content 为 Markdown，excerpt 与 summary 同值，
// status：保存草稿=draft，提交审核=pending
// ========================================

(function() {
  'use strict';

  var editor = null;
  var submitting = false;
  var saved = false;

  function $(id) { return document.getElementById(id); }

  function init() {
    if (!UserPanel.init()) return;

    editor = ArticleEditor.create('#article-editor', {
      storageKey: 'fuxicun:article-draft:user-publish:' + ((Auth.getUser() || {}).id || 'anon'),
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

    $('publish-form').addEventListener('input', function() { editor.scheduleAutosave(); });
    $('publish-form').addEventListener('change', function() { editor.scheduleAutosave(); });

    $('publish-form').onsubmit = function(e) {
      e.preventDefault();
      publishArticle('pending');
    };
    $('btn-save-draft').onclick = function() { publishArticle('draft'); };

    $('cover-upload-trigger').onclick = function() { $('cover-file').click(); };
    $('cover-file').onchange = function() { uploadCover(this.files[0]); this.value = ''; };
    $('cover-remove').onclick = function() { setCover(''); editor.scheduleAutosave(); };
    window.removeCover = function() { setCover(''); };

    document.addEventListener('keydown', function(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        publishArticle('draft');
      }
    });

    // 分类加载完再检查本地草稿，保证恢复时分类能正确回填
    loadCategories().then(function() { editor.checkDraft(); });
  }

  async function loadCategories() {
    try {
      var result = await API.get('/categories');
      if (result.success) {
        var select = $('category-select');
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

  async function publishArticle(status) {
    if (submitting || saved) return;
    var title = $('article-title').value.trim();
    var content = editor.getValue().trim();
    var excerpt = $('article-excerpt').value.trim();

    if (!title) { Toast.error('请输入文章标题'); $('article-title').focus(); return; }
    if (!content) { Toast.error('请输入文章内容'); editor.focus(); return; }

    submitting = true;
    var btnDraft = $('btn-save-draft');
    var btnSubmit = $('btn-publish');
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
        category_id: $('category-select').value || null,
        status: status
      };
      var result = await API.post('/articles', data);
      if (result.success) {
        saved = true; // 跳转前保持禁用，防重复提交（含 Ctrl+S）
        editor.clearDraft();
        Toast.success(status === 'draft' ? '草稿已保存' : '文章已提交审核');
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
