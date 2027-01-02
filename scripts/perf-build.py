#!/usr/bin/env python3
"""性能构建：CSS/JS 合并压缩 + 哈希命名 + 按页拆分（公共块共享缓存，页面块独立）。
用法：在 site/ 目录执行 python3 scripts/perf-build.py
- 重新生成 js/bundle-common.js 与 css/bundle-common.css（源文件拼接）
- 输出 assets/perf/fx-<chunk>.<hash>.js|css，改写全部 HTML 引用（清单存 scripts/perf-manifest.json，可重复运行）
- theme-loader（防闪烁）与 site-content-apply（依赖 currentScript）单独哈希保留
- 静态 <img> 补 srcset/sizes/宽高/onerror 回退；auth 页加 Turnstile preconnect
依赖：npx esbuild（压缩）。不改业务逻辑，脚本顺序与原引用一致。
"""
import hashlib, json, os, re, shutil, subprocess, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
OUT = 'assets/perf'
MANIFEST = 'scripts/perf-manifest.json'

def read(p): return open(p, encoding='utf-8').read()
def write(p, s): open(p, 'w', encoding='utf-8').write(s)

# 1) 公共包由源文件重新生成（保证源与包一致）
JS_COMMON_SRC = ['js/common/config.js', 'js/common/storage.js', 'js/common/utils.js',
                 'js/common/api.js', 'js/common/auth.js', 'js/common/toast.js']
CSS_COMMON_SRC = ['css/common/reset.css', 'css/common/variables.css',
                  'css/common/typography.css', 'css/common/utilities.css']
write('js/bundle-common.js', '/* 公共脚本包：config+storage+utils+api+auth+toast（顺序与原逐个引用一致） */\n' +
      ''.join('\n/* %s */\n;%s\n' % (p, read(p)) for p in JS_COMMON_SRC))
write('css/bundle-common.css', '/* 公共样式包：reset+variables+typography+utilities（顺序与原逐个引用一致） */\n' +
      ''.join('\n/* %s */\n%s\n' % (p, read(p)) for p in CSS_COMMON_SRC))

def minify(kind, text):
    import glob as _g
    _bin = sorted(_g.glob(os.path.expanduser('~/.npm/_npx/*/node_modules/@esbuild/linux-x64/bin/esbuild')))
    _cmd = ([_bin[-1]] if _bin else ['npx', '-y', 'esbuild']) + ['--minify', '--loader=' + kind]
    r = subprocess.run(_cmd,
                       input=text.encode(), capture_output=True)
    if r.returncode != 0:
        print('esbuild 失败，降级未压缩:', r.stderr.decode()[:300]); return text
    return r.stdout.decode()

chunk_cache = {}
def make_chunk(name, kind, files):
    key = (kind, tuple(files))
    if key in chunk_cache: return chunk_cache[key]
    if kind == 'js':
        text = '\n;\n'.join(read(f) for f in files)
    else:
        text = '\n'.join(read(f) for f in files)
    text = minify(kind, text)
    h = hashlib.sha256(text.encode()).hexdigest()[:10]
    fname = '%s/fx-%s.%s.%s' % (OUT, name, h, kind)
    write(fname, text)
    chunk_cache[key] = '/' + fname
    return '/' + fname

CSS_GROUPS = [('common', ['css/bundle-common.css', 'css/common/animations.css',
                          'css/components/header.css', 'css/components/footer.css']),
              ('panel', ['css/components/panel.css'])]
JS_GROUPS = [('common', ['js/bundle-common.js', 'js/components/header.js', 'js/components/footer.js']),
             ('admin', ['js/admin/admin.js']),
             ('user', ['js/components/user-panel.js'])]

def chunkify(page_name, kind, files, groups):
    """按连续段拆分保序：共享组连续段成共享块（同内容同哈希跨页缓存），
    页面文件连续段成页面块；绝不跨段合并，避免执行/级联顺序变化。"""
    if not files: return []
    group_of = {}
    for gname, members in groups:
        for m in members: group_of[m] = gname
    runs = []
    for f in files:
        g = group_of.get(f)
        if runs and runs[-1][0] == g:
            runs[-1][1].append(f)
        else:
            runs.append([g, [f]])
    out, page_idx = [], 0
    for g, run_files in runs:
        if g:
            out.append(make_chunk(g, kind, run_files))
        else:
            page_idx += 1
            out.append(make_chunk(page_name if page_idx == 1 else '%s-%d' % (page_name, page_idx), kind, run_files))
    return out

def normalize_js(files):
    seq = JS_COMMON_SRC
    out, i = [], 0
    while i < len(files):
        if files[i:i+len(seq)] == seq:
            out.append('js/bundle-common.js'); i += len(seq)
        else:
            out.append(files[i]); i += 1
    return out

manifest = json.load(open(MANIFEST)) if os.path.exists(MANIFEST) else {}
pages = []
for d in ['.', 'user', 'admin']:
    for f in sorted(os.listdir(d)):
        if f.endswith('.html') and f != 'api-docs-content.html':
            pages.append(os.path.join(d, f) if d != '.' else f)

# 清理旧哈希产物（清单保留）
if os.path.isdir(OUT): shutil.rmtree(OUT)
os.makedirs(OUT)

SPECIAL_JS = {'js/common/theme-loader.js': 'theme', 'js/common/site-content-apply.js': 'apply'}
special_urls = {p: make_chunk(n, 'js', [p]) for p, n in SPECIAL_JS.items()}

for page in pages:
    html = read(page)
    name = re.sub(r'[^a-z0-9]+', '-', page.replace('.html', '').lower()).strip('-') or 'index'
    if page in manifest:
        css_files, js_files = manifest[page]['css'], manifest[page]['js']
    else:
        css_files = [m[1:].split('?')[0] for m in re.findall(r'<link[^>]+rel="stylesheet"[^>]+href="(/[^"]+)"', html)]
        css_files += [m[1:].split('?')[0] for m in re.findall(r'<link[^>]+href="(/[^"]+)"[^>]+rel="stylesheet"', html) if m[1:].split('?')[0] not in css_files]
        js_files = []
        for m in re.findall(r'<script[^>]+src="(/js/[^"]+)"', html):
            f = m[1:].split('?')[0]
            if f not in SPECIAL_JS: js_files.append(f)
        js_files = normalize_js(js_files)
        manifest[page] = {'css': css_files, 'js': js_files}
    css_urls = chunkify(name, 'css', css_files, CSS_GROUPS)
    js_urls = chunkify(name, 'js', js_files, JS_GROUPS)
    # 改写 CSS：首个 stylesheet 链接处放全部块，其余删除（含已哈希的旧引用）
    css_tags = ''.join('<link rel="stylesheet" href="%s">' % u for u in css_urls)
    state = {'css_done': False}
    def css_repl(m):
        if state['css_done']: return ''
        state['css_done'] = True; return css_tags
    html = re.sub(r'<link[^>]+rel="stylesheet"[^>]*>', css_repl, html)
    if css_urls and not state['css_done'] and '</head>' in html:
        html = html.replace('</head>', css_tags + '</head>', 1)
    # 改写 JS：特殊脚本换哈希地址保留属性；普通脚本首个处放块（defer 跟随原首个）
    js_state = {'done': False, 'defer': ' defer'}
    def js_repl(m):
        tag, src = m.group(0), m.group(1)
        f = src[1:].split('?')[0]
        if f in SPECIAL_JS or '/fx-theme.' in src or '/fx-apply.' in src:
            key = f if f in SPECIAL_JS else ('js/common/theme-loader.js' if 'fx-theme' in src else 'js/common/site-content-apply.js')
            return tag.replace(src, special_urls[key])
        if js_state['done']: return ''
        js_state['done'] = True
        defer = ' defer' if 'defer' in tag else ''
        return ''.join('<script%s src="%s"></script>' % (defer, u) for u in js_urls)
    html = re.sub(r'<script[^>]+src="(/[^"]+\.js[^"]*)"[^>]*></script>', js_repl, html)
    # preconnect：封面绝对地址域 + Turnstile（auth 页）
    if 'rel="preconnect" href="https://www.fuxicun.top"' not in html and '<head>' in html:
        extra = '<link rel="preconnect" href="https://www.fuxicun.top">'
        if 'challenges.cloudflare.com' in html:
            extra += '<link rel="preconnect" href="https://challenges.cloudflare.com">'
        html = html.replace('<head>', '<head>\n  ' + extra, 1)
    # 静态图片 srcset/尺寸/回退
    def img_repl(m):
        tag = m.group(0)
        if 'srcset=' in tag:
            # 已有 srcset 缺 640 档时补齐（480w 后插入同基数 640w）
            def _add640(m):
                base, rest = m.group(1), m.group(2)
                if '-640w' in rest: return m.group(0)
                return 'srcset="%s-480w.webp 480w, %s-640w.webp 640w,%s"' % (base, base, rest)
            return re.sub(r'srcset="((?:https?://[^"/]+)?(?:/cdn)?/images/[^"\s]+?)-480w\.webp 480w,([^"]*)"', _add640, tag)
            return tag
        sm = re.search(r'src="([^"]+)"', tag)
        if not sm: return tag
        src = sm.group(1)
        mm = re.match(r'^(https?://[^/]+)?(/(?:cdn/)?images/.+?)\.(jpe?g|png|webp)(\?.*)?$', src, re.I)
        if not mm or re.search(r'-\d+w$', mm.group(2)): return tag
        base = (mm.group(1) or '') + mm.group(2)
        srcset = ', '.join('%s-%dw.webp %dw' % (base, w, w) for w in (480, 640, 800, 1200))
        add = ' srcset="%s" sizes="(max-width:768px) 100vw, 800px"' % srcset
        if 'width=' not in tag: add += ' width="800" height="450"'
        if 'onerror=' not in tag:
            add += ' onerror="this.onerror=null;this.removeAttribute(\'srcset\');this.src=\'%s\'"' % src
        return tag[:-1] + add + '>'
    html = re.sub(r'<img[^>]+>', img_repl, html)
    # 首页 hero preload 带 imagesrcset
    html = html.replace('<link rel="preload" as="image" href="/cdn/images/banners/banner1.webp" fetchpriority="high">',
        '<link rel="preload" as="image" href="/cdn/images/banners/banner1-1200w.webp" '
        'imagesrcset="/cdn/images/banners/banner1-480w.webp 480w, /cdn/images/banners/banner1-640w.webp 640w, /cdn/images/banners/banner1-800w.webp 800w, /cdn/images/banners/banner1-1200w.webp 1200w" '
        'imagesizes="100vw" fetchpriority="high">')
    write(page, html)
    print(page, 'css', len(css_files), '->', len(css_urls), 'js', len(js_files), '->', len(js_urls))

# 文章 SSR 模板（functions/articles/[slug].js）同样换哈希块
tpl = 'functions/articles/[slug].js'
if os.path.exists(tpl):
    if tpl not in manifest:
        manifest[tpl] = {
            'css': ['css/common/reset.css', 'css/common/variables.css', 'css/common/typography.css',
                    'css/common/utilities.css', 'css/common/animations.css', 'css/components/header.css',
                    'css/components/footer.css', 'css/components/breadcrumb.css', 'css/components/form.css',
                    'css/pages/article-detail.css'],
            'js': ['js/bundle-common.js', 'js/components/header.js', 'js/components/footer.js',
                   'js/pages/article-detail.js']}
    css_urls = chunkify('article-detail-ssr', 'css', manifest[tpl]['css'], CSS_GROUPS)
    js_urls = chunkify('article-detail-ssr', 'js', manifest[tpl]['js'], JS_GROUPS)
    s = read(tpl)
    css_lines = ''.join("    '  <link rel=\"stylesheet\" href=\"%s\">\\n' +\n" % u for u in css_urls)
    s = re.sub(r"(?:    '  <link rel=\"stylesheet\" href=\"[^\"]+\">\\n' \+\n)+", lambda m: css_lines, s)
    js_lines = ''.join("    '  <script defer src=\"%s\"></script>\\n' +\n" % u for u in js_urls)
    s = re.sub(r"(?:    '  <script src=\"/js/(?:common/(?:config|storage|utils|api|auth|toast)|components/(?:header|footer)|pages/article-detail)\.js[^\"]*\"></script>\\n' \+\n)+", lambda m: js_lines, s)
    s = re.sub(r"(?:    '  <script defer src=\"/assets/perf/[^\"]+\"></script>\\n' \+\n)+", lambda m: js_lines, s)
    s = s.replace('/js/common/theme-loader.js', special_urls['js/common/theme-loader.js'])
    s = re.sub(r"'/assets/perf/fx-theme\.[a-f0-9]+\.js'", "'%s'" % special_urls['js/common/theme-loader.js'], s)
    s = re.sub(r'/assets/perf/fx-theme\.[a-f0-9]+\.js', special_urls['js/common/theme-loader.js'], s)
    s = re.sub(r'/assets/perf/fx-apply\.[a-f0-9]+\.js', special_urls['js/common/site-content-apply.js'], s)
    write(tpl, s)
    print(tpl, 'css->', css_urls, 'js->', js_urls)

json.dump(manifest, open(MANIFEST, 'w'), ensure_ascii=False, indent=1)
total = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
print('产物 %d 个文件共 %d 字节' % (len(os.listdir(OUT)), total))
