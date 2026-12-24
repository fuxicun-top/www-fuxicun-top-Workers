// ========================================
// 文件说明：文件上传组件
// 文件路径：js/components/upload.js
// ========================================

var Upload = (function() {
  'use strict';

  function createUploader(options) {
    var container = document.getElementById(options.containerId);
    if (!container) return;

    var inputId = options.inputId || 'file-upload';

    container.innerHTML = '<div class="upload-area" id="' + inputId + '-area">' +
      '<input type="file" id="' + inputId + '" style="display:none" ' +
        'accept="' + (options.accept || 'image/*') + '" ' +
        (options.multiple ? 'multiple' : '') + '>' +
      '<div class="upload-placeholder">' +
        '<span class="upload-icon">+</span>' +
        '<p>' + (options.placeholder || '点击或拖拽上传') + '</p>' +
      '</div>' +
    '</div>' +
    '<div class="upload-preview" id="' + inputId + '-preview"></div>';

    var input = document.getElementById(inputId);
    var area = document.getElementById(inputId + '-area');

    area.onclick = function() { input.click(); };

    area.ondragover = function(e) {
      e.preventDefault();
      area.classList.add('dragover');
    };

    area.ondragleave = function() {
      area.classList.remove('dragover');
    };

    area.ondrop = function(e) {
      e.preventDefault();
      area.classList.remove('dragover');
      handleFiles(e.dataTransfer.files, options);
    };

    input.onchange = function() {
      handleFiles(input.files, options);
    };
  }

  function handleFiles(files, options) {
    Array.from(files).forEach(function(file) {
      if (options.maxSize && file.size > options.maxSize) {
        Toast.error('文件大小不能超过' + Math.round(options.maxSize / 1024 / 1024) + 'MB');
        return;
      }

      if (options.allowedTypes && !options.allowedTypes.includes(file.type)) {
        Toast.error('不支持的文件类型');
        return;
      }

      if (options.onSelect) {
        options.onSelect(file);
      }

      if (options.autoUpload !== false) {
        doUpload(file, options);
      }
    });
  }

  async function doUpload(file, options) {
    try {
      var result = await API.upload(file, options.type, function(percent) {
        if (options.onProgress) options.onProgress(percent, file);
        var preview = document.getElementById((options.inputId || 'file-upload') + '-preview');
        if (preview) {
          preview.innerHTML = '<div class="upload-progress" role="status">上传中 ' + percent + '%</div>';
        }
      });
      if (result.success && options.onSuccess) {
        options.onSuccess(result.data);
      }
    } catch (e) {
      Toast.error(e.message);
      if (options.onError) options.onError(e);
    }
  }

  function showPreview(containerId, url) {
    var preview = document.getElementById(containerId + '-preview');
    if (preview) {
      preview.innerHTML = '<div class="preview-item">' +
        '<img src="' + Utils.escapeHtml(Utils.safeUrl(url)) + '" alt="预览">' +
        '<button class="preview-remove" onclick="this.parentNode.remove()">&times;</button>' +
      '</div>';
    }
  }

  return {
    createUploader: createUploader,
    showPreview: showPreview
  };
})();
