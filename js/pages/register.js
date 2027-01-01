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

    initPolicyModal();

    document.getElementById('register-form').onsubmit = function(e) {
      e.preventDefault();
      handleRegister();
    };
  }


  // 协议卡片弹窗：点用户协议/隐私政策在当前页弹窗阅读，不跳转
  var policyCache = {};
  function initPolicyModal() {
    var modal = document.getElementById('policy-modal');
    if (!modal) return;
    var titleEl = document.getElementById('policy-modal-title');
    var bodyEl = document.getElementById('policy-modal-body');
    var titles = { terms: '用户协议', privacy: '隐私政策' };
    var urls = { terms: '/terms.html', privacy: '/privacy.html' };
    function close() {
      modal.hidden = true;
      document.body.classList.remove('policy-open');
    }
    function open(kind) {
      titleEl.textContent = titles[kind] || '协议';
      modal.hidden = false;
      document.body.classList.add('policy-open');
      bodyEl.scrollTop = 0;
      if (policyCache[kind]) { bodyEl.innerHTML = policyCache[kind]; return; }
      bodyEl.textContent = '加载中…';
      fetch(urls[kind]).then(function(r) { return r.text(); }).then(function(html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var article = doc.querySelector('article.content-section') || doc.querySelector('main');
        var content = article ? article.innerHTML : '';
        if (!content) throw new Error('empty');
        policyCache[kind] = content;
        bodyEl.innerHTML = content;
        bodyEl.scrollTop = 0;
      }).catch(function() {
        bodyEl.innerHTML = '内容加载失败，请稍后重试，或<a href="' + urls[kind] + '" target="_blank" rel="noopener noreferrer">打开完整页面</a>阅读。';
      });
    }
    document.querySelectorAll('[data-policy]').forEach(function(a) {
      a.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        open(a.getAttribute('data-policy'));
      });
    });
    modal.querySelectorAll('[data-policy-close]').forEach(function(el) {
      el.addEventListener('click', close);
    });
    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape' && !modal.hidden) close();
    });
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
        // 重复项具体提示到对应输入框下方，并弹窗汇总
        var msg = result.message || '注册失败';
        var fieldErrors = {};
        var dupNames = msg.indexOf('已存在') !== -1 ? msg.split('已存在')[0] : '';
        if (dupNames.indexOf('用户名') !== -1) fieldErrors.username = '用户名已存在，请更换';
        if (dupNames.indexOf('手机号') !== -1) fieldErrors.phone = '手机号已存在，请更换';
        if (dupNames.indexOf('邮箱') !== -1) fieldErrors.email = '邮箱已存在，请更换';
        if (Object.keys(fieldErrors).length > 0) Form.showErrors(fieldErrors);
        Toast.error(msg);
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
