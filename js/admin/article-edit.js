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
  var categoriesLoaded = false; // 分类加载失败时禁止保存，绝不静默清空分类
  var STATUS_LABEL = { published: '已发布', pending: '待审核', draft: '草稿', rejected: '已拒绝' };

  function renderStatusBadge() {
    var badge = $('article-status-badge');
    if (!badge) return;
    if (!articleId) {
      badge.textContent = '新建文章（尚未保存）';
      badge.className = 'status-badge status-badge--draft';
    } else if (originalStatus) {
      badge.textContent = '当前状态：' + (STATUS_LABEL[originalStatus] || originalStatus) +
        (originalStatus === 'published' ? '（点「保存草稿」将下架）' : '');
      badge.className = 'status-badge status-badge--' + originalStatus;
    } else {
      badge.textContent = '状态加载中…';
    }
    badge.style.display = 'inline-block';
  }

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

    renderStatusBadge();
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
        $(id).addEventListener('input', function() { window.__unsavedContent = true; editor.scheduleAutosave(); });
        $(id).addEventListener('change', function() { window.__unsavedContent = true; editor.scheduleAutosave(); });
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
    categoriesLoaded = false;
    try {
      var result = await API.get('/categories');
      if (!result.success) throw new Error(result.message || '分类加载失败');
      var select = $('article-category');
      var keepValue = select.value;
      select.length = 1; // 重试时先清空，避免分类重复
      result.data.forEach(function(cat) {
        var option = document.createElement('option');
        option.value = cat.id;
        option.textContent = cat.name;
        select.appendChild(option);
      });
      if (keepValue) select.value = keepValue;
      categoriesLoaded = true;
      var hint = $('category-load-hint');
      if (hint) hint.style.display = 'none';
    } catch (e) {
      console.error('加载分类失败:', e);
      categoriesLoaded = false;
      var hint2 = $('category-load-hint');
      if (hint2) {
        hint2.style.display = 'block';
        hint2.innerHTML = '分类加载失败，已禁止保存（避免清空原分类）。' +
          '<button type="button" class="btn btn-outline btn-sm" id="category-retry" style="margin-left:8px;">重试加载分类</button>';
        var retryBtn = $('category-retry');
        if (retryBtn) retryBtn.onclick = function() {
          loadCategories().then(function() {
            if (categoriesLoaded && articleId && originalCategoryId) {
              $('article-category').value = originalCategoryId;
            }
          });
        };
      }
      Toast.error('分类加载失败，已禁止保存，请重试加载分类');
    }
  }
  var originalCategoryId = null;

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
      originalCategoryId = article.category_id || null;
      if (article.category_id) $('article-category').value = article.category_id;
      renderStatusBadge();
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
    if (!categoriesLoaded) {
      Toast.error('分类尚未加载成功，已禁止保存（避免清空原分类），请先重试加载分类');
      return;
    }
    // 已发布文章保存草稿 = 下架，先弹窗确认
    if (status === 'draft' && originalStatus === 'published') {
      var titleNow = $('article-title').value.trim();
      var confirmed = await new Promise(function(resolve) {
        if (typeof Modal !== 'undefined') {
          var done = false;
          Modal.show({
            key: 'article-unpublish-confirm',
            title: '确认下架文章',
            content: '<p style="font-size:14px;line-height:1.7;">文章「' + Utils.escapeHtml(titleNow || ('#' + articleId)) +
              '」当前是<strong>已发布</strong>状态。保存为草稿后将<strong>下架</strong>，前台不再显示。</p>' +
              '<p style="font-size:13px;color:var(--color-text-secondary);margin-top:8px;">只想保存修改并保持发布，请取消后点「发布文章」或按 Ctrl+S。</p>',
            confirmText: '确认下架并保存草稿',
            cancelText: '取消',
            guardDirty: false,
            onConfirm: function() { done = true; resolve(true); }
          });
          // 取消/关闭时 Modal 无回调，用轮询检测弹窗消失
          var timer = setInterval(function() {
            if (!document.querySelector('[data-modal-key="article-unpublish-confirm"]')) {
              clearInterval(timer);
              if (!done) resolve(false);
            }
          }, 200);
        } else {
          resolve(window.confirm('文章当前已发布，保存草稿将下架，前台不再显示。确定下架并保存草稿吗？'));
        }
      });
      if (!confirmed) return;
    }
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
        window.__unsavedContent = false;
        originalStatus = status;
        renderStatusBadge();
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
