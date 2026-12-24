// ========================================
// 文件说明：登录页面脚本
// 文件路径：js/pages/login.js
// ========================================

(function() {
  'use strict';

  function init() {
    // 已登录则跳转
    if (Auth.isLoggedIn()) {
      var redirect = Utils.getUrlParam('redirect') || '/';
      window.location.href = redirect;
      return;
    }

    // Turnstile 由统一组件 js/components/turnstile.js 初始化

    // 绑定表单提交
    document.getElementById('login-form').onsubmit = function(e) {
      e.preventDefault();
      handleLogin();
    };
  }

  async function handleLogin() {
    var form = document.getElementById('login-form');
    var data = Form.getData(form);

    // 验证
    var rules = {
      username: { required: true, message: '请输入用户名或手机号' },
      password: { required: true, message: '请输入密码' }
    };

    var errors = Form.validate(rules, data);
    if (Object.keys(errors).length > 0) {
      Form.showErrors(errors);
      return;
    }

    Form.clearErrors();
    var btn = document.getElementById('btn-login');
    Form.setLoading(btn, true);

    try {
      var postData = {
        username: data.username,
        password: data.password
      };

      // Turnstile token（本地环境组件不渲染，传空 token，后端本地不验）
      postData.turnstile_token = TurnstileBox.getToken();

      var result = await API.post('/auth/login', postData);

      if (result.success) {
        Storage.set('token', result.data.token);
        Storage.setObject('user', result.data.user);
        Toast.success('登录成功');

        var redirect = Utils.getUrlParam('redirect') || '/';
        setTimeout(function() {
          window.location.href = redirect;
        }, 500);
      } else {
        Toast.error(result.message || '登录失败');
        resetTurnstile();
      }
    } catch (e) {
      Toast.error(e.message || '登录失败');
      resetTurnstile();
    } finally {
      Form.setLoading(btn, false);
      TurnstileBox.syncButton();
    }
  }

  function resetTurnstile() {
    TurnstileBox.reset();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
