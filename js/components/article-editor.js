// ========================================
// 共享 Markdown 文章编辑器（自研，无外部 CDN）
// 文件路径：js/components/article-editor.js
// 体验参考 Ghost / WordPress：工具栏、分屏实时预览、
// 手机页签切换、同步滚动、字数统计、本地草稿自动保存、
// 粘贴/拖拽图片上传、撤销/重做。
//
// 用法：
//   var editor = ArticleEditor.create('#article-editor', {
//     value: '',                       // 初始 Markdown
//     placeholder: '开始写作…',
//     storageKey: 'fuxicun:draft:xxx', // 本地草稿键（不传则不自动保存）
//     uploadImage: function(file) { return Promise<url> }, // 不传则用 API.upload
//     collectDraft: function() { return { title: ... }; }, // 额外表单字段
//     restoreDraft: function(extra) { ... },               // 恢复额外字段
//     onChange: function(value) {}
//   });
//   editor.getValue() / editor.setValue(md)
//   editor.checkDraft()   // 数据加载完成后调用，有本地草稿则弹恢复提示
//   editor.clearDraft()   // 发布/保存成功后调用，清除本地草稿
//   editor.scheduleAutosave() // 表单其他字段变化时调用
// 静态方法：ArticleEditor.renderMarkdown(md)、ArticleEditor.htmlToMarkdown(html)
// ========================================

(function(root) {
  'use strict';

  /* ---------------- 安全 Markdown 渲染（先转义，再渲染） ---------------- */

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // 仅允许 http/https 与站内相对地址，拒绝 javascript:/data:/协议相对地址等
  function sanitizeUrl(url) {
    if (!url) return null;
    var u = String(url).trim().replace(/&amp;/g, '&');
    if (!u || /[\s<>"']/.test(u)) return null;
    if (/^https?:\/\//i.test(u)) return u;
    if (/^\/\//.test(u)) return null; // 协议相对地址视为外站，拒绝
    if (/^(\/|\.\/|\.\.\/|#)/.test(u)) return u;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return null; // 其他协议一律拒绝
    return u; // 无协议的相对路径（站内）
  }

  function renderEmphasis(s) {
    return s
      .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/__(.+?)__/g, '<strong>$1</strong>')
      .replace(/~~(.+?)~~/g, '<del>$1</del>')
      .replace(/\*([^*\n]+?)\*/g, '<em>$1</em>')
      .replace(/(^|[^\w])_([^_\n]+?)_(?=$|[^\w])/g, '$1<em>$2</em>');
  }

  // 入参为已转义文本；代码/图片/链接先占位，避免内部被强调语法误伤
  function renderInline(escaped) {
    var stash = [];
    function keep(html) {
      stash.push(html);
      return '\u0000' + (stash.length - 1) + '\u0000';
    }
    var s = escaped
      .replace(/(!?)\[([^\]]*)\]\(<([^>]+)>\)/g, function(m, bang, text, url) {
        var safe = sanitizeUrl(url.replace(/\s/g, '%20'));
        if (!safe) return text;
        if (bang) return keep('<img src="' + escapeHtml(safe) + '" alt="' + text + '" loading="lazy">');
        var ext2 = /^https?:\/\//i.test(safe);
        return keep('<a href="' + escapeHtml(safe) + '"' +
          (ext2 ? ' target="_blank" rel="noopener noreferrer"' : '') + '>' +
          renderEmphasis(text) + '</a>');
      })
      .replace(/`([^`\n]+)`/g, function(m, code) {
        return keep('<code>' + code + '</code>');
      })
      .replace(/!\[([^\]]*)\]\(((?:[^()\s]|\([^)]*\))+)(?:\s+&quot;[^&]*&quot;)?\)/g, function(m, alt, url) {
        var safe = sanitizeUrl(url);
        if (!safe) return alt;
        return keep('<img src="' + escapeHtml(safe) + '" alt="' + alt + '" loading="lazy">');
      })
      .replace(/\[([^\]]+)\]\(((?:[^()\s]|\([^)]*\))+)(?:\s+&quot;[^&]*&quot;)?\)/g, function(m, text, url) {
        var safe = sanitizeUrl(url);
        if (!safe) return renderEmphasis(text);
        var ext = /^https?:\/\//i.test(safe);
        return keep('<a href="' + escapeHtml(safe) + '"' +
          (ext ? ' target="_blank" rel="noopener noreferrer"' : '') + '>' +
          renderEmphasis(text) + '</a>');
      })
      .replace(/&lt;(https?:\/\/[^\s&]+)&gt;/g, function(m, url) {
        var safe = sanitizeUrl(url);
        if (!safe) return m;
        return keep('<a href="' + escapeHtml(safe) + '" target="_blank" rel="noopener noreferrer">' +
          escapeHtml(safe) + '</a>');
      });
    s = renderEmphasis(s);
    return s.replace(/\u0000(\d+)\u0000/g, function(m, i) { return stash[+i]; });
  }

  function splitTableRow(line) {
    // 转义竖线 \| 不拆列，还原为字面 |
    return line.trim().replace(/^\||\|$/g, '')
      .replace(/\\\|/g, '\u0001')
      .split('|')
      .map(function(c) { return c.trim().replace(/\u0001/g, '|'); });
  }

  // HTML 转 MD 时的 URL：拒绝危险协议，空格/括号编码，避免断链
  function mdUrl(url) {
    var safe = sanitizeUrl(String(url || '').trim().replace(/\s/g, '%20'));
    if (!safe) return null;
    return safe.replace(/\(/g, '%28').replace(/\)/g, '%29');
  }
  function isTableSep(line) {
    return /^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.indexOf('-') !== -1;
  }

  function renderListItems(items, start, inline) {
    var baseIndent = items[start].indent;
    var ordered = items[start].ordered;
    var startNum = items[start].num;
    var html = ordered
      ? '<ol' + (startNum !== 1 ? ' start="' + startNum + '"' : '') + '>'
      : '<ul>';
    var idx = start;
    while (idx < items.length && items[idx].indent >= baseIndent) {
      if (items[idx].indent > baseIndent) break;
      var text = items[idx].text;
      var task = text.match(/^\[([ xX])\]\s+(.*)$/);
      var inner = task
        ? '<input type="checkbox" disabled' + (/x/i.test(task[1]) ? ' checked' : '') + '> ' + inline(task[2])
        : inline(text);
      idx++;
      var nested = '';
      while (idx < items.length && items[idx].indent > baseIndent) {
        var sub = renderListItems(items, idx, inline);
        nested += sub.html;
        idx = sub.next;
      }
      html += '<li>' + inner + nested + '</li>';
    }
    html += ordered ? '</ol>' : '</ul>';
    return { html: html, next: idx };
  }

  function renderMarkdown(md) {
    if (!md || !String(md).trim()) return '';
    var lines = String(md).replace(/\r\n?/g, '\n').split('\n');
    var out = [];
    var i = 0;

    function inline(text) { return renderInline(escapeHtml(text)); }

    while (i < lines.length) {
      var line = lines[i];

      if (!line.trim()) { i++; continue; }

      // 代码块
      var fence = line.match(/^\s*```(\w*)\s*$/);
      if (fence) {
        var buf = [];
        i++;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) { buf.push(lines[i]); i++; }
        i++; // 跳过结束围栏
        out.push('<pre><code' + (fence[1] ? ' class="language-' + escapeHtml(fence[1]) + '"' : '') +
          '>' + escapeHtml(buf.join('\n')) + '</code></pre>');
        continue;
      }

      // 标题
      var h = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (h) {
        var level = h[1].length;
        out.push('<h' + level + '>' + inline(h[2]) + '</h' + level + '>');
        i++;
        continue;
      }

      // 分割线
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

      // 表格
      if (line.indexOf('|') !== -1 && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        var head = splitTableRow(line);
        var aligns = splitTableRow(lines[i + 1]).map(function(c) {
          if (/^:-+:$/.test(c)) return 'center';
          if (/^-+:$/.test(c)) return 'right';
          return '';
        });
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') !== -1) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        var t = '<table><thead><tr>' + head.map(function(c, idx) {
          return '<th' + (aligns[idx] ? ' style="text-align:' + aligns[idx] + '"' : '') + '>' + inline(c) + '</th>';
        }).join('') + '</tr></thead><tbody>';
        rows.forEach(function(r) {
          t += '<tr>' + head.map(function(_, idx) {
            return '<td' + (aligns[idx] ? ' style="text-align:' + aligns[idx] + '"' : '') + '>' +
              inline(r[idx] || '') + '</td>';
          }).join('') + '</tr>';
        });
        out.push(t + '</tbody></table>');
        continue;
      }

      // 引用（连续 > 行合并，内部按段落渲染）
      if (/^\s*>\s?/.test(line)) {
        var q = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          q.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        out.push('<blockquote>' + renderMarkdown(q.join('\n')) + '</blockquote>');
        continue;
      }

      // 列表（支持缩进嵌套、任务列表、条目间空行）
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        var items = [];
        while (i < lines.length) {
          var lm = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
          if (lm) {
            items.push({
              indent: lm[1].replace(/\t/g, '  ').length,
              ordered: /\d/.test(lm[2]),
              num: parseInt(lm[2], 10) || 1,
              text: lm[3]
            });
            i++;
          } else if (!lines[i].trim() && i + 1 < lines.length &&
                     /^\s*([-*+]|\d+[.)])\s+/.test(lines[i + 1])) {
            i++; // 条目间空行不拆列表
          } else break;
        }
        out.push(renderListItems(items, 0, inline).html);
        continue;
      }

      // Setext 标题（=== / --- 下划线式；--- 已在上方作分割线处理需前置判断）
      if (i + 1 < lines.length && /^\s*=+\s*$/.test(lines[i + 1])) {
        out.push('<h1>' + inline(line.trim()) + '</h1>');
        i += 2;
        continue;
      }
      if (i + 1 < lines.length && /^\s*-{2,}\s*$/.test(lines[i + 1]) && line.trim()) {
        out.push('<h2>' + inline(line.trim()) + '</h2>');
        i += 2;
        continue;
      }

      // 段落（合并连续普通行，单换行转 <br>）
      var p = [line.trim()];
      i++;
      while (i < lines.length && lines[i].trim() &&
             !/^(#{1,6})\s+/.test(lines[i]) &&
             !/^\s*(```|>\s?|[-*+]\s+|\d+[.)]\s+)/.test(lines[i]) &&
             !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i]) &&
             !(lines[i].indexOf('|') !== -1 && i + 1 < lines.length && isTableSep(lines[i + 1])) &&
             !(i + 1 < lines.length && /^\s*(=+|-{2,})\s*$/.test(lines[i + 1]))) {
        p.push(lines[i].trim());
        i++;
      }
      out.push('<p>' + p.map(inline).join('<br>') + '</p>');
    }
    return out.join('\n');
  }

  /* ---------------- 旧 HTML 转 Markdown ---------------- */

  function looksLikeHtml(s) {
    return /<\/?(p|div|section|article|h[1-6]|ul|ol|li|blockquote|pre|table|thead|tbody|tr|td|th|img|a|strong|b|em|i|del|s|code|br|hr|span|figure|figcaption|video)[\s>\/]/i.test(s);
  }

  function htmlToMarkdown(html) {
    if (!html) return '';
    var str = String(html);
    if (!looksLikeHtml(str)) return str; // 已是 Markdown，原样返回
    if (typeof DOMParser !== 'undefined') {
      try {
        var doc = new DOMParser().parseFromString(str, 'text/html');
        return tidyMarkdown(nodeToMarkdown(doc.body, { inPre: false }));
      } catch (e) { /* 落到正则兜底 */ }
    }
    return tidyMarkdown(htmlToMarkdownRegex(str));
  }

  function tidyMarkdown(md) {
    return md.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function childrenMd(node, ctx) {
    var out = '';
    for (var i = 0; i < node.childNodes.length; i++) {
      out += nodeToMarkdown(node.childNodes[i], ctx);
    }
    return out;
  }

  function nodeToMarkdown(node, ctx) {
    if (node.nodeType === 3) {
      return ctx.inPre ? node.textContent : node.textContent.replace(/\s+/g, ' ');
    }
    if (node.nodeType !== 1) return '';
    var tag = node.tagName.toLowerCase();
    var inner = function() { return childrenMd(node, ctx); };

    switch (tag) {
      case 'script': case 'style': case 'iframe': case 'noscript':
        return '';
      case 'br': return '\n';
      case 'hr': return '\n\n---\n\n';
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
        return '\n\n' + new Array(+tag[1] + 1).join('#') + ' ' + inner().trim() + '\n\n';
      case 'p': case 'div': case 'section': case 'article': case 'figure': case 'figcaption': case 'header': case 'footer':
        return '\n\n' + inner().trim() + '\n\n';
      case 'strong': case 'b': {
        var s = inner().trim();
        return s ? '**' + s + '**' : '';
      }
      case 'em': case 'i': {
        var e = inner().trim();
        return e ? '*' + e + '*' : '';
      }
      case 'del': case 's': case 'strike': {
        var d = inner().trim();
        return d ? '~~' + d + '~~' : '';
      }
      case 'code':
        return ctx.inPre ? node.textContent : '`' + node.textContent.trim() + '`';
      case 'pre':
        return '\n\n```\n' + node.textContent.replace(/\n$/, '') + '\n```\n\n';
      case 'a': {
        var href = node.getAttribute('href') || '';
        var text = inner().trim() || href;
        var safeHref = mdUrl(href);
        return safeHref ? '[' + text + '](' + safeHref + ')' : text;
      }
      case 'img': {
        var src = node.getAttribute('src') || '';
        var alt = (node.getAttribute('alt') || '').replace(/[\[\]]/g, '');
        var safeSrc = mdUrl(src);
        return safeSrc ? '\n\n![' + alt + '](' + safeSrc + ')\n\n' : '';
      }
      case 'video': {
        var vsrc = node.getAttribute('src') || '';
        if (!vsrc) {
          var source = node.querySelector('source');
          if (source) vsrc = source.getAttribute('src') || '';
        }
        var safeVsrc = mdUrl(vsrc);
        return safeVsrc ? '\n\n[视频](' + safeVsrc + ')\n\n' : '';
      }
      case 'blockquote': {
        var q = tidyMarkdown(inner());
        return '\n\n' + q.split('\n').map(function(l) { return l ? '> ' + l : '>'; }).join('\n') + '\n\n';
      }
      case 'ul': case 'ol':
        return '\n\n' + listToMarkdown(node, tag === 'ol', 0) + '\n\n';
      case 'table':
        return '\n\n' + tableToMarkdown(node) + '\n\n';
      default:
        return inner();
    }
  }

  function listToMarkdown(list, ordered, depth) {
    var out = [];
    var idx = 0;
    for (var i = 0; i < list.children.length; i++) {
      var li = list.children[i];
      if (li.tagName.toLowerCase() !== 'li') continue;
      idx++;
      var marker = ordered ? idx + '. ' : '- ';
      var indent = new Array(depth + 1).join('  ');
      var text = '';
      var nested = [];
      for (var j = 0; j < li.childNodes.length; j++) {
        var child = li.childNodes[j];
        if (child.nodeType === 1 && /^(ul|ol)$/i.test(child.tagName)) {
          nested.push(listToMarkdown(child, child.tagName.toLowerCase() === 'ol', depth + 1));
        } else {
          text += nodeToMarkdown(child, { inPre: false });
        }
      }
      out.push(indent + marker + text.replace(/\s+/g, ' ').trim());
      nested.forEach(function(n) { out.push(n); });
    }
    return out.join('\n');
  }

  function tableToMarkdown(table) {
    var rows = [];
    var trs = table.querySelectorAll('tr');
    for (var i = 0; i < trs.length; i++) {
      var cells = [];
      var tds = trs[i].querySelectorAll('th, td');
      for (var j = 0; j < tds.length; j++) {
        cells.push(tds[j].textContent.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim());
      }
      if (cells.length) rows.push(cells);
    }
    if (!rows.length) return '';
    var width = Math.max.apply(null, rows.map(function(r) { return r.length; }));
    function rowLine(r) {
      var cells = r.slice();
      while (cells.length < width) cells.push('');
      return '| ' + cells.join(' | ') + ' |';
    }
    var out = [rowLine(rows[0]), '| ' + new Array(width + 1).join('--- | ').trim()];
    for (var k = 1; k < rows.length; k++) out.push(rowLine(rows[k]));
    return out.join('\n');
  }

  // 无 DOMParser 时的正则兜底（改进自 admin 原 htmlToMarkdown）
  // 正则兜底的嵌套列表转换（按 ul/ol/li 标签栈生成缩进）
  function listHtmlToMarkdown(fragment) {
    var lines = [];
    var stack = [];
    var tokenRe = /<(\/?)(ul|ol|li)\b[^>]*>|([^<]+)/gi;
    var m;
    var current = null;
    function flush() {
      if (current) {
        lines.push(current.prefix + current.text.replace(/\s+/g, ' ').trim());
        current = null;
      }
    }
    while ((m = tokenRe.exec(fragment)) !== null) {
      if (m[3] !== undefined) {
        if (current) current.text += m[3];
        continue;
      }
      var closing = m[1] === '/';
      var tag = m[2].toLowerCase();
      if (!closing && (tag === 'ul' || tag === 'ol')) {
        flush();
        stack.push({ ordered: tag === 'ol', count: 0 });
      } else if (closing && (tag === 'ul' || tag === 'ol')) {
        flush();
        stack.pop();
      } else if (!closing && tag === 'li') {
        flush();
        var ctx = stack[stack.length - 1] || { ordered: false, count: 0 };
        ctx.count++;
        var indent = new Array(Math.max(0, stack.length - 1) + 1).join('  ');
        current = {
          prefix: indent + (ctx.ordered ? ctx.count + '. ' : '- '),
          text: ''
        };
      } else if (closing && tag === 'li') {
        flush();
      }
    }
    flush();
    return lines.join('\n');
  }

  function convertListsRegex(md) {
    var out = '';
    var rest = md;
    var openRe = /<(ul|ol)\b[^>]*>/i;
    var m;
    while ((m = openRe.exec(rest)) !== null) {
      out += rest.slice(0, m.index);
      var depth = 0;
      var scanRe = /<(\/?)(ul|ol)\b[^>]*>/gi;
      scanRe.lastIndex = m.index;
      var sm;
      var end = rest.length;
      while ((sm = scanRe.exec(rest)) !== null) {
        if (sm[1] === '/') {
          depth--;
          if (depth === 0) { end = scanRe.lastIndex; break; }
        } else depth++;
      }
      var fragment = rest.slice(m.index, end)
        .replace(/<\/(p|div)>/gi, ' ')
        .replace(/<(p|div|span)[^>]*>/gi, '');
      out += '\n\n' + listHtmlToMarkdown(fragment) + '\n\n';
      rest = rest.slice(end);
    }
    return out + rest;
  }

  function htmlToMarkdownRegex(html) {
    var md = html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
      .replace(/<pre[^>]*>(?:<code[^>]*>)?([\s\S]*?)(?:<\/code>)?<\/pre>/gi, '\n\n```\n$1\n```\n\n')
      .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, function(m, lv, t) {
        return '\n\n' + new Array(+lv + 1).join('#') + ' ' + t.replace(/<[^>]+>/g, '').trim() + '\n\n';
      })
      .replace(/<img[^>]+src="([^"]*)"[^>]*>/gi, function(m, src) {
        var alt = (m.match(/alt="([^"]*)"/i) || [])[1] || '';
        var safe = mdUrl(src);
        return safe ? '\n\n![' + alt.replace(/[\[\]]/g, '') + '](' + safe + ')\n\n' : '';
      })
      .replace(/<a[^>]+href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, function(m, href, text) {
        var safe = mdUrl(href);
        var clean = text.replace(/<[^>]+>/g, '');
        return safe ? '[' + clean + '](' + safe + ')' : clean;
      })
      .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
      .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
      .replace(/<(del|s)[^>]*>([\s\S]*?)<\/\1>/gi, '~~$2~~')
      .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
      .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, function(m, c) {
        var t = c.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, '$1\n').replace(/<[^>]+>/g, '').trim();
        return '\n\n' + t.split('\n').map(function(l) { return '> ' + l; }).join('\n') + '\n\n';
      })
      .replace(/<hr[^>]*\/?>/gi, '\n\n---\n\n');
    md = md.replace(/<table[^>]*>([\s\S]*?)<\/table>/gi, function(m, inner) {
      var rows = [];
      inner.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, function(rm, rowHtml) {
        var cells = [];
        rowHtml.replace(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi, function(cm, cell) {
          cells.push(cell.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim());
          return '';
        });
        if (cells.length) rows.push(cells);
        return '';
      });
      if (!rows.length) return '';
      var width = Math.max.apply(null, rows.map(function(r) { return r.length; }));
      function line(r) {
        var c = r.slice();
        while (c.length < width) c.push('');
        return '| ' + c.join(' | ') + ' |';
      }
      var out = [line(rows[0]), '| ' + new Array(width + 1).join('--- | ').trim()];
      for (var k = 1; k < rows.length; k++) out.push(line(rows[k]));
      return '\n\n' + out.join('\n') + '\n\n';
    });
    md = convertListsRegex(md)
      .replace(/<\/(p|div|section|article|figure)>/gi, '\n\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
    return md;
  }

  /* ---------------- 编辑器组件 ---------------- */

  var TOOLS = [
    { id: 'bold', label: '<b>B</b>', title: '加粗 (Ctrl+B)' },
    { id: 'italic', label: '<i>I</i>', title: '斜体 (Ctrl+I)' },
    { id: 'strike', label: '<s>S</s>', title: '删除线' },
    { sep: true },
    { id: 'h2', label: 'H2', title: '二级标题', cls: 'ae-tool--h' },
    { id: 'h3', label: 'H3', title: '三级标题', cls: 'ae-tool--h' },
    { id: 'quote', label: '❝', title: '引用' },
    { sep: true },
    { id: 'ul', label: '•≡', title: '无序列表' },
    { id: 'ol', label: '1≡', title: '有序列表' },
    { sep: true },
    { id: 'link', label: '🔗', title: '插入链接 (Ctrl+K)' },
    { id: 'image', label: '🖼', title: '上传图片（也可粘贴/拖拽）' },
    { id: 'hr', label: '—', title: '分割线' },
    { id: 'table', label: '▦', title: '插入表格' },
    { sep: true },
    { id: 'undo', label: '↩', title: '撤销 (Ctrl+Z)' },
    { id: 'redo', label: '↪', title: '重做 (Ctrl+Shift+Z)' }
  ];

  function defaultUpload(file) {
    if (root.API && typeof root.API.upload === 'function') {
      return root.API.upload(file, 'image').then(function(result) {
        if (result && result.success && result.data && result.data.url) return result.data.url;
        throw new Error((result && result.message) || '上传失败');
      });
    }
    return Promise.reject(new Error('未配置图片上传接口'));
  }

  function notifyError(msg) {
    if (root.Toast && root.Toast.error) root.Toast.error(msg);
  }

  function Editor(container, options) {
    options = options || {};
    this.options = options;
    this.storageKey = options.storageKey || null;
    this.uploadImage = options.uploadImage || defaultUpload;
    this._history = [];
    this._historyIndex = -1;
    this._historyTimer = null;
    this._autosaveTimer = null;
    this._suppressAutosave = false;
    this._modeChosenByUser = false;
    this._syncingScroll = false;
    this._uploadSeq = 0;

    container.classList.add('ae');
    container.innerHTML =
      '<div class="ae-restore" role="alert">' +
        '<span class="ae-restore__text"></span>' +
        '<button type="button" class="ae-restore__btn ae-restore__btn--primary" data-ae="restore">恢复草稿</button>' +
        '<button type="button" class="ae-restore__btn" data-ae="discard">忽略</button>' +
      '</div>' +
      '<div class="ae-toolbar" role="toolbar" aria-label="Markdown 工具栏">' +
        TOOLS.map(function(t) {
          if (t.sep) return '<span class="ae-sep"></span>';
          return '<button type="button" class="ae-tool ' + (t.cls || '') + '" data-tool="' + t.id +
            '" title="' + t.title + '" aria-label="' + t.title + '">' + t.label + '</button>';
        }).join('') +
        '<span class="ae-toolbar__spacer"></span>' +
        '<span class="ae-modes" role="tablist" aria-label="视图模式">' +
          '<button type="button" class="ae-mode" data-mode="edit">编辑</button>' +
          '<button type="button" class="ae-mode" data-mode="preview">预览</button>' +
          '<button type="button" class="ae-mode" data-mode="split">分屏</button>' +
        '</span>' +
      '</div>' +
      '<div class="ae-body">' +
        '<div class="ae-pane ae-pane--edit">' +
          '<textarea class="ae-input" spellcheck="false" aria-label="文章内容（Markdown）"></textarea>' +
        '</div>' +
        '<div class="ae-pane ae-pane--preview">' +
          '<div class="ae-preview" aria-label="预览"></div>' +
        '</div>' +
      '</div>' +
      '<div class="ae-status">' +
        '<span class="ae-status__count"></span>' +
        '<span class="ae-status__upload"></span>' +
        '<span class="ae-status__spacer"></span>' +
        '<span class="ae-status__save"></span>' +
      '</div>' +
      '<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden>';

    this.el = container;
    this.textarea = container.querySelector('.ae-input');
    this.preview = container.querySelector('.ae-preview');
    this.fileInput = container.querySelector('input[type="file"]');
    this.restoreBar = container.querySelector('.ae-restore');
    this.countEl = container.querySelector('.ae-status__count');
    this.saveEl = container.querySelector('.ae-status__save');
    this.uploadEl = container.querySelector('.ae-status__upload');
    this.textarea.placeholder = options.placeholder ||
      '开始写作，支持 Markdown…\n\n## 小标题\n**加粗**，*斜体*，- 列表，> 引用\n图片可直接粘贴或拖拽进来自动上传。';

    this._bind();
    this.setMode(this._defaultMode(), false);
    this.setValue(options.value || '', { silent: true });
  }

  Editor.prototype._defaultMode = function() {
    return (typeof window !== 'undefined' && window.innerWidth <= 768) ? 'edit' : 'split';
  };

  Editor.prototype._bind = function() {
    var self = this;

    this.el.querySelector('.ae-toolbar').addEventListener('click', function(e) {
      var toolBtn = e.target.closest('[data-tool]');
      if (toolBtn) { self._runTool(toolBtn.getAttribute('data-tool')); return; }
      var modeBtn = e.target.closest('[data-mode]');
      if (modeBtn) self.setMode(modeBtn.getAttribute('data-mode'), true);
    });

    this.restoreBar.addEventListener('click', function(e) {
      var btn = e.target.closest('[data-ae]');
      if (!btn) return;
      if (btn.getAttribute('data-ae') === 'restore') self._applyDraft();
      else {
        // 忽略 = 删除本地草稿，并抑制 beforeunload 把当前内容再落盘为草稿
        self._pendingDraft = null;
        self.restoreBar.classList.remove('ae-restore--show');
        self._suppressAutosave = true;
        clearTimeout(self._autosaveTimer);
        if (self.storageKey) {
          try { localStorage.removeItem(self.storageKey); } catch (e) {}
        }
        self.saveEl.textContent = '';
      }
    });

    this.textarea.addEventListener('input', function() {
      self._suppressAutosave = false;
      self._renderPreview();
      self._updateCount();
      self._updateUndoButtons();
      self._scheduleHistory();
      self.scheduleAutosave();
      if (self.options.onChange) self.options.onChange(self.textarea.value);
    });

    this.textarea.addEventListener('keydown', function(e) {
      var mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Tab') {
        e.preventDefault();
        self._insertText('  ');
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault(); self.undo();
      } else if (mod && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault(); self.redo();
      } else if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault(); self._wrap('**', '**', '加粗文字');
      } else if (mod && e.key.toLowerCase() === 'i') {
        e.preventDefault(); self._wrap('*', '*', '斜体文字');
      } else if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault(); self._insertLink();
      }
    });

    // 同步滚动（按比例）
    function syncScroll(from, to) {
      from.addEventListener('scroll', function() {
        if (self._syncingScroll || self.mode !== 'split') return;
        var maxFrom = from.scrollHeight - from.clientHeight;
        var maxTo = to.scrollHeight - to.clientHeight;
        if (maxFrom <= 0 || maxTo <= 0) return;
        self._syncingScroll = true;
        to.scrollTop = (from.scrollTop / maxFrom) * maxTo;
        requestAnimationFrame(function() { self._syncingScroll = false; });
      });
    }
    syncScroll(this.textarea, this.preview);
    syncScroll(this.preview, this.textarea);

    // 粘贴图片自动上传
    this.textarea.addEventListener('paste', function(e) {
      var files = [];
      var items = (e.clipboardData && e.clipboardData.items) || [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var f = items[i].getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length) {
        e.preventDefault();
        // 图文混合粘贴保留文本
        var text = e.clipboardData && e.clipboardData.getData
          ? e.clipboardData.getData('text/plain') : '';
        if (text) self._insertText(text);
        self._uploadFiles(files);
      }
    });

    // 拖拽图片自动上传
    ['dragenter', 'dragover'].forEach(function(ev) {
      self.el.addEventListener(ev, function(e) {
        if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') !== -1) {
          e.preventDefault();
          self.el.classList.add('ae--dragover');
        }
      });
    });
    ['dragleave', 'drop'].forEach(function(ev) {
      self.el.addEventListener(ev, function() { self.el.classList.remove('ae--dragover'); });
    });
    this.el.addEventListener('drop', function(e) {
      var files = Array.prototype.filter.call((e.dataTransfer && e.dataTransfer.files) || [], function(f) {
        return f.type && f.type.indexOf('image/') === 0;
      });
      if (files.length) {
        e.preventDefault();
        self.textarea.focus();
        self._uploadFiles(files);
      }
    });

    this.fileInput.addEventListener('change', function() {
      if (this.files.length) self._uploadFiles(Array.prototype.slice.call(this.files));
      this.value = '';
    });

    // 窗口跨越手机/桌面断点且用户未手动选模式时，跟随默认模式
    this._onResize = function() {
      if (!self._modeChosenByUser) self.setMode(self._defaultMode(), false);
    };
    window.addEventListener('resize', this._onResize);

    // 离开页面前落盘本地草稿（发布成功 clearDraft 后不再保存）
    this._onBeforeUnload = function() { self._saveDraftNow(); };
    window.addEventListener('beforeunload', this._onBeforeUnload);
  };

  /* ---------- 视图模式 ---------- */
  Editor.prototype.setMode = function(mode, byUser) {
    this.mode = mode;
    if (byUser) this._modeChosenByUser = true;
    this.el.classList.remove('ae--mode-edit', 'ae--mode-preview', 'ae--mode-split');
    this.el.classList.add('ae--mode-' + mode);
    var btns = this.el.querySelectorAll('.ae-mode');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('ae-mode--active', btns[i].getAttribute('data-mode') === mode);
    }
    if (mode !== 'edit') this._renderPreview();
  };

  /* ---------- 值读写 ---------- */
  Editor.prototype.getValue = function() { return this.textarea.value; };

  Editor.prototype.setValue = function(value, opts) {
    opts = opts || {};
    this.textarea.value = value || '';
    // 加载原文/恢复草稿重置历史栈，撤销不会退回加载前空白
    clearTimeout(this._historyTimer);
    this._history = [this._snapshot()];
    this._historyIndex = 0;
    this._renderPreview();
    this._updateCount();
    this._updateUndoButtons();
    if (!opts.silent && this.options.onChange) this.options.onChange(this.textarea.value);
  };

  Editor.prototype.focus = function() { this.textarea.focus(); };

  Editor.prototype.destroy = function() {
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('beforeunload', this._onBeforeUnload);
  };

  Editor.prototype._renderPreview = function() {
    if (this.mode === 'edit') return;
    var html = renderMarkdown(this.textarea.value);
    this.preview.innerHTML = html || '<p class="ae-preview__empty">预览区：输入内容后这里实时显示排版效果。</p>';
  };

  Editor.prototype._updateCount = function() {
    var text = this.textarea.value;
    var chars = text.replace(/\s/g, '').length;
    var minutes = chars ? Math.max(1, Math.round(chars / 400)) : 0;
    this.countEl.textContent = '字数 ' + chars + (minutes ? ' · 阅读约 ' + minutes + ' 分钟' : '');
  };

  /* ---------- 撤销 / 重做 ---------- */
  Editor.prototype._snapshot = function() {
    return {
      value: this.textarea.value,
      start: this.textarea.selectionStart,
      end: this.textarea.selectionEnd
    };
  };

  Editor.prototype._recordHistory = function(force) {
    var snap = this._snapshot();
    var current = this._history[this._historyIndex];
    if (!force && current && current.value === snap.value) return;
    this._history = this._history.slice(0, this._historyIndex + 1);
    this._history.push(snap);
    if (this._history.length > 100) this._history.shift();
    this._historyIndex = this._history.length - 1;
    this._updateUndoButtons();
  };

  Editor.prototype._scheduleHistory = function() {
    var self = this;
    clearTimeout(this._historyTimer);
    this._historyTimer = setTimeout(function() { self._recordHistory(); }, 500);
  };

  Editor.prototype._applySnapshot = function(snap) {
    this.textarea.value = snap.value;
    this.textarea.focus();
    try { this.textarea.setSelectionRange(snap.start, snap.end); } catch (e) {}
    this._renderPreview();
    this._updateCount();
    this.scheduleAutosave();
    if (this.options.onChange) this.options.onChange(snap.value);
    this._updateUndoButtons();
  };

  Editor.prototype.undo = function() {
    clearTimeout(this._historyTimer);
    this._recordHistory(); // 先把当前状态入栈，保证可重做回来
    if (this._historyIndex <= 0) return;
    this._historyIndex--;
    this._applySnapshot(this._history[this._historyIndex]);
  };

  Editor.prototype.redo = function() {
    if (this._historyIndex >= this._history.length - 1) return;
    this._historyIndex++;
    this._applySnapshot(this._history[this._historyIndex]);
  };

  Editor.prototype._updateUndoButtons = function() {
    var undoBtn = this.el.querySelector('[data-tool="undo"]');
    var redoBtn = this.el.querySelector('[data-tool="redo"]');
    var atStart = this._historyIndex <= 0 &&
      (!this._history[0] || this.textarea.value === this._history[0].value);
    if (undoBtn) undoBtn.disabled = atStart;
    if (redoBtn) redoBtn.disabled = this._historyIndex >= this._history.length - 1;
  };

  /* ---------- 工具栏动作 ---------- */
  Editor.prototype._commitEdit = function() {
    this._suppressAutosave = false;
    this._renderPreview();
    this._updateCount();
    this._recordHistory();
    this.scheduleAutosave();
    if (this.options.onChange) this.options.onChange(this.textarea.value);
  };

  Editor.prototype._insertText = function(text) {
    var ta = this.textarea;
    var start = ta.selectionStart;
    ta.value = ta.value.slice(0, start) + text + ta.value.slice(ta.selectionEnd);
    ta.focus();
    ta.setSelectionRange(start + text.length, start + text.length);
    this._commitEdit();
  };

  Editor.prototype._wrap = function(prefix, suffix, placeholder) {
    var ta = this.textarea;
    var start = ta.selectionStart;
    var end = ta.selectionEnd;
    var selected = ta.value.slice(start, end) || placeholder;
    ta.value = ta.value.slice(0, start) + prefix + selected + suffix + ta.value.slice(end);
    ta.focus();
    ta.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
    this._commitEdit();
  };

  // 给选区覆盖的每一行加/去前缀（标题、引用、列表）；已带同类前缀则切换为去掉
  Editor.prototype._prefixLines = function(prefix, stripPattern) {
    var ta = this.textarea;
    var start = ta.selectionStart;
    var end = ta.selectionEnd;
    var lineStart = ta.value.lastIndexOf('\n', start - 1) + 1;
    var lineEnd = ta.value.indexOf('\n', end);
    if (lineEnd === -1) lineEnd = ta.value.length;
    var block = ta.value.slice(lineStart, lineEnd);
    var lines = block.split('\n');
    var allPrefixed = lines.every(function(l) { return !l.trim() || stripPattern.test(l); });
    var isOrdered = prefix === '1. ';
    var orderNum = 0;
    var newBlock = lines.map(function(l) {
      if (!l.trim() && lines.length > 1) return l;
      var stripped = l.replace(stripPattern, '');
      if (allPrefixed) return stripped;
      orderNum++;
      return (isOrdered ? orderNum + '. ' : prefix) + stripped;
    }).join('\n');
    ta.value = ta.value.slice(0, lineStart) + newBlock + ta.value.slice(lineEnd);
    ta.focus();
    ta.setSelectionRange(lineStart, lineStart + newBlock.length);
    this._commitEdit();
  };

  Editor.prototype._insertLink = function() {
    var ta = this.textarea;
    var selected = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (/^https?:\/\//i.test(selected.trim())) {
      var linkStart = ta.selectionStart;
      this._wrap('[链接文字](', ')', selected.trim());
      ta.setSelectionRange(linkStart + 1, linkStart + 5);
    } else {
      this._wrap('[', '](https://)', selected || '链接文字');
    }
  };

  Editor.prototype._runTool = function(id) {
    if (this.mode === 'preview' && id !== 'undo' && id !== 'redo') {
      this.setMode('edit', true);
    }
    switch (id) {
      case 'bold': this._wrap('**', '**', '加粗文字'); break;
      case 'italic': this._wrap('*', '*', '斜体文字'); break;
      case 'strike': this._wrap('~~', '~~', '删除线文字'); break;
      case 'h2': this._prefixLines('## ', /^#{1,6}\s+/); break;
      case 'h3': this._prefixLines('### ', /^#{1,6}\s+/); break;
      case 'quote': this._prefixLines('> ', /^>\s?/); break;
      case 'ul': this._prefixLines('- ', /^\s*[-*+]\s+/); break;
      case 'ol': this._prefixLines('1. ', /^\s*\d+[.)]\s+/); break;
      case 'link': this._insertLink(); break;
      case 'image': this.fileInput.click(); break;
      case 'hr': this._insertText('\n\n---\n\n'); break;
      case 'table':
        this._insertText('\n\n| 列1 | 列2 | 列3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n\n');
        break;
      case 'undo': this.undo(); break;
      case 'redo': this.redo(); break;
    }
  };

  /* ---------- 图片上传（工具栏 / 粘贴 / 拖拽共用） ---------- */
  Editor.prototype._validateImage = function(file) {
    var allowed = (root.CONFIG && root.CONFIG.ALLOWED_IMAGE_TYPES) ||
      ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (allowed.indexOf(file.type) === -1) {
      notifyError('仅支持 JPG、PNG、WebP、GIF 图片');
      return false;
    }
    var max = (root.CONFIG && root.CONFIG.UPLOAD_IMAGE_MAX_SIZE) || 5 * 1024 * 1024;
    if (file.size > max) {
      notifyError('图片大小不能超过 ' + Math.round(max / 1024 / 1024) + 'MB');
      return false;
    }
    return true;
  };

  Editor.prototype._uploadFiles = function(files) {
    var self = this;
    var valid = files.filter(function(f) { return self._validateImage(f); });
    if (!valid.length) return;
    // 顺序上传，避免并发打爆接口
    var chain = Promise.resolve();
    valid.forEach(function(file) {
      chain = chain.then(function() { return self._uploadOne(file); });
    });
  };

  Editor.prototype._uploadOne = function(file) {
    var self = this;
    var alt = (file.name || '图片').replace(/\.[^.]+$/, '').replace(/[\[\]()]/g, '') || '图片';
    var placeholder = '![上传中 ' + alt + '…](#uploading-' + (++this._uploadSeq) + ')';
    this._insertText('\n\n' + placeholder + '\n\n');
    this.uploadEl.textContent = '正在上传图片：' + (file.name || '') + '…';
    this.uploadEl.classList.add('ae-status__upload--show');

    function purgePlaceholder(replacement) {
      self._history.forEach(function(snap) {
        if (snap.value.indexOf(placeholder) !== -1) {
          snap.value = snap.value.split(placeholder).join(replacement);
        }
      });
    }
    return Promise.resolve()
      .then(function() { return self.uploadImage(file); })
      .then(function(url) {
        var md = '![' + alt + '](' + url + ')';
        if (self.textarea.value.indexOf(placeholder) !== -1) {
          self.textarea.value = self.textarea.value.replace(placeholder, md);
          if (root.Toast && root.Toast.success) root.Toast.success('图片上传成功');
        } else {
          // 占位符已被改动/删除：追加到文末，不静默丢失
          var cur = self.textarea.value;
          self.textarea.value = cur + (cur && !/\n$/.test(cur) ? '\n\n' : '') + md + '\n';
          if (root.Toast && root.Toast.success) root.Toast.success('图片上传成功，已追加到文末');
        }
        purgePlaceholder(md);
      })
      .catch(function(err) {
        self.textarea.value = self.textarea.value.replace(placeholder, '');
        purgePlaceholder('');
        notifyError('图片上传失败：' + (err && err.message ? err.message : err));
      })
      .then(function() {
        self.uploadEl.classList.remove('ae-status__upload--show');
        self._commitEdit();
      });
  };

  /* ---------- 本地草稿自动保存 ---------- */
  Editor.prototype.scheduleAutosave = function() {
    if (!this.storageKey || this._suppressAutosave) return;
    var self = this;
    this.saveEl.textContent = '未保存的修改…';
    clearTimeout(this._autosaveTimer);
    this._autosaveTimer = setTimeout(function() { self._saveDraftNow(); }, 800);
  };

  Editor.prototype._saveDraftNow = function() {
    if (!this.storageKey || this._suppressAutosave) return;
    try {
      var data = {
        content: this.textarea.value,
        extra: this.options.collectDraft ? this.options.collectDraft() : null,
        savedAt: Date.now()
      };
      // 内容与额外字段全空时不留草稿
      var extraEmpty = !data.extra || Object.keys(data.extra).every(function(k) {
        return !data.extra[k];
      });
      if (!data.content.trim() && extraEmpty) {
        localStorage.removeItem(this.storageKey);
        this.saveEl.textContent = '';
        return;
      }
      localStorage.setItem(this.storageKey, JSON.stringify(data));
      var d = new Date(data.savedAt);
      var pad = function(n) { return (n < 10 ? '0' : '') + n; };
      this.saveEl.textContent = '本地草稿已自动保存 ' +
        pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    } catch (e) { /* localStorage 不可用时静默 */ }
  };

  // 数据加载完成后调用：有与当前内容不同的本地草稿时显示恢复提示
  Editor.prototype.checkDraft = function() {
    if (!this.storageKey) return;
    var raw = null;
    try { raw = localStorage.getItem(this.storageKey); } catch (e) {}
    if (!raw) return;
    var draft;
    try { draft = JSON.parse(raw); } catch (e) { return; }
    if (!draft || typeof draft.content !== 'string') return;
    var extraSame = true;
    if (draft.extra && this.options.collectDraft) {
      var current = this.options.collectDraft();
      extraSame = Object.keys(draft.extra).every(function(k) {
        return String(draft.extra[k] || '') === String(current[k] || '');
      });
    }
    if (draft.content === this.textarea.value && extraSame) {
      // 与已加载内容一致，无需提示
      try { localStorage.removeItem(this.storageKey); } catch (e) {}
      return;
    }
    this._pendingDraft = draft;
    var when = draft.savedAt ? new Date(draft.savedAt).toLocaleString('zh-CN') : '';
    this.restoreBar.querySelector('.ae-restore__text').textContent =
      '检测到本地自动保存的草稿' + (when ? '（' + when + '）' : '') + '，是否恢复？恢复将覆盖当前内容。';
    this.restoreBar.classList.add('ae-restore--show');
  };

  Editor.prototype._applyDraft = function() {
    var draft = this._pendingDraft;
    this._pendingDraft = null;
    this.restoreBar.classList.remove('ae-restore--show');
    if (!draft) return;
    this.setValue(draft.content);
    if (draft.extra && this.options.restoreDraft) this.options.restoreDraft(draft.extra);
    this.saveEl.textContent = '已恢复本地草稿';
    this.focus();
  };

  // 发布/保存成功后清除本地草稿，并阻止 beforeunload 再次落盘
  Editor.prototype.clearDraft = function() {
    this._suppressAutosave = true;
    clearTimeout(this._autosaveTimer);
    this._pendingDraft = null;
    this.restoreBar.classList.remove('ae-restore--show');
    this.saveEl.textContent = '';
    if (this.storageKey) {
      try { localStorage.removeItem(this.storageKey); } catch (e) {}
    }
  };

  /* ---------------- 对外 API ---------------- */

  root.ArticleEditor = {
    create: function(container, options) {
      var el = typeof container === 'string' ? document.querySelector(container) : container;
      if (!el) throw new Error('ArticleEditor: 容器不存在 ' + container);
      return new Editor(el, options);
    },
    renderMarkdown: renderMarkdown,
    htmlToMarkdown: htmlToMarkdown,
    escapeHtml: escapeHtml,
    _splitTableRow: splitTableRow,
    _mdUrl: mdUrl
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.ArticleEditor;
  }
})(typeof window !== 'undefined' ? window : globalThis);
