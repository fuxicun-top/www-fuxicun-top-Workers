// ========================================
// 文件说明：注册页面脚本
// 文件路径：js/pages/register.js
// ========================================

(function() {
  'use strict';

  function init() {
    if (Auth.isLoggedIn()) {
      window.location.href = '/';
      return;
    }

    // Turnstile 由统一组件 js/components/turnstile.js 初始化

    document.getElementById('register-form').onsubmit = function(e) {
      e.preventDefault();
      handleRegister();
    };
  }

  async function handleRegister() {
    var form = document.getElementById('register-form');
    var data = Form.getData(form);

    var rules = {
      username: { required: true, minLength: 3, maxLength: 20, message: '用户名长度为3-20个字符' },
      phone: { required: true, pattern: /^1[3-9]\d{9}$/, message: '请输入正确的手机号' },
      password: { required: true, minLength: 8, message: '密码长度不能少于8位' },
      passwordConfirm: { required: true, confirm: 'password', message: '两次密码不一致' }
    };

    var errors = Form.validate(rules, data);

    // 用户名格式校验
    if (data.username && !errors.username) {
      if (!/^[a-zA-Z0-9_-]+$/.test(data.username)) {
        errors.username = '用户名只能包含字母、数字、连字符和下划线';
      } else if (/^\d{11}$/.test(data.username)) {
        errors.username = '用户名不能为11位纯数字';
      }
    }
    if (!data.agree) {
      errors.agree = '请同意用户协议和隐私政策';
    }
    if (Object.keys(errors).length > 0) {
      Form.showErrors(errors);
      return;
    }

    Form.clearErrors();
    var btn = document.getElementById('btn-register');
    Form.setLoading(btn, true);

    try {
      var postData = {
        username: data.username,
        password: data.password,
        phone: data.phone,
        email: data.email
      };

      // Turnstile token（本地环境组件不渲染，传空 token，后端本地不验）
      postData.turnstile_token = TurnstileBox.getToken();

      var result = await API.post('/auth/register', postData);

      if (result.success) {
        Storage.set('token', result.data.token);
        Storage.setObject('user', result.data.user);
        Toast.success('注册成功');
        setTimeout(function() {
          window.location.href = '/';
        }, 500);
      } else {
        Toast.error(result.message || '注册失败');
        resetTurnstile();
      }
    } catch (e) {
      Toast.error(e.message || '注册失败');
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
