// ========================================
// 文件说明：用户个人资料页脚本
// 文件路径：js/pages/user-profile.js
// ========================================

(function() {
  'use strict';

  var profileLoaded = false;

  function init() {
    if (!UserPanel.init()) return;

    // 加载成功前禁用保存，防止加载失败时清空资料
    document.getElementById('btn-save-profile').disabled = true;
    loadProfile();

    document.getElementById('profile-form').onsubmit = function(e) {
      e.preventDefault();
      saveProfile();
    };

    document.getElementById('btn-upload-avatar').onclick = function() {
      document.getElementById('avatar-file').click();
    };

    document.getElementById('avatar-file').onchange = function(e) {
      if (e.target.files && e.target.files[0]) {
        uploadAvatar(e.target.files[0]);
      }
    };
  }

  // 显示自定义头像：图片加载完成前保持「福」字占位，加载后淡入
  function showAvatar(url) {
    var img = document.getElementById('avatar-img');
    img.classList.remove('is-loaded');
    img.onload = function() { img.classList.add('is-loaded'); };
    img.onerror = function() { img.style.display = 'none'; };
    img.style.display = 'block';
    img.src = url;
    if (img.complete && img.naturalWidth > 0) img.classList.add('is-loaded');
  }

  async function loadProfile() {
    try {
      var result = await API.get('/auth/me');
      if (result.success) {
        profileLoaded = true;
        document.getElementById('btn-save-profile').disabled = false;
        var user = result.data;
        var form = document.getElementById('profile-form');
        form.username.value = user.username || '';
        form.phone.value = user.phone || '';
        form.email.value = user.email || '';
        form.display_name.value = user.display_name || '';

        // 显示头像：有自定义头像则淡入覆盖「福」字，没有则一直显示「福」字
        if (user.avatar) {
          showAvatar(user.avatar);
        }
      } else {
        Toast.error('加载个人信息失败，请刷新重试（保存已禁用）');
      }
    } catch (e) {
      Toast.error('加载个人信息失败，请刷新重试（保存已禁用）');
    }
  }

  async function saveProfile() {
    if (!profileLoaded) { Toast.error('个人信息尚未加载成功，不能保存'); return; }
    var form = document.getElementById('profile-form');
    var btn = document.getElementById('btn-save-profile');
    var email = form.email.value.trim();
    var phone = form.phone.value.trim();
    var displayName = form.display_name.value.trim();

    if (displayName && (displayName.length < 2 || displayName.length > 20)) {
      Toast.error('显示名称长度为2-20个字符');
      return;
    }
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      Toast.error('请输入正确的11位手机号');
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      Toast.error('请输入有效的邮箱地址');
      return;
    }

    btn.disabled = true;
    btn.textContent = '保存中...';

    try {
      var result = await API.put('/auth/profile', { email: email, display_name: displayName, phone: phone });
      if (result.success) {
        // 更新 localStorage 中的用户信息
        var user = Auth.getUser();
        if (user) {
          user.display_name = displayName || user.username;
          Storage.setObject('user', user);
        }
        Toast.success('保存成功');
      } else {
        Toast.error(result.message || '保存失败');
      }
    } catch (e) {
      Toast.error(e.message);
    } finally {
      btn.disabled = !profileLoaded;
      btn.textContent = '保存修改';
    }
  }

  async function uploadAvatar(file) {
    if (file.size > 2 * 1024 * 1024) {
      Toast.error('图片大小不能超过 2MB');
      return;
    }

    var allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (allowedTypes.indexOf(file.type) === -1) {
      Toast.error('仅支持 JPG、PNG、WebP、GIF 格式');
      return;
    }

    var btn = document.getElementById('btn-upload-avatar');
    btn.disabled = true;
    btn.textContent = '上传中...';
    try {
      var result = await API.uploadAvatar(file);
      if (result.success && result.data) {
        var avatarUrl = result.data.avatar || result.data.url;
        showAvatar(avatarUrl);

        // 更新 localStorage 中的用户信息
        var user = Auth.getUser();
        if (user) {
          user.avatar = avatarUrl;
          Storage.setObject('user', user);
        }

        Toast.success('头像上传成功');
      } else {
        Toast.error((result && result.message) || '上传失败');
      }
    } catch (e) {
      Toast.error(e.message || '上传失败');
    } finally {
      btn.disabled = false;
      btn.textContent = '更换头像';
      document.getElementById('avatar-file').value = '';
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
