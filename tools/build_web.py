# Build the static website (GitHub Pages) from the Apps Script HTML files.
# Usage (from the repo root / "gas" folder):  python tools/build_web.py
# Output: docs/  (index.html, config.js, assets/*, manifest.webmanifest)
# Requires: pip install pillow   (only for generating app icons)
import hashlib, json, os, re, shutil, sys

sys.stdout.reconfigure(encoding='utf-8')
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'docs')
ASSETS = os.path.join(OUT, 'assets')


def read(name):
    with open(os.path.join(ROOT, name), encoding='utf-8') as f:
        return f.read()


def strip_tag(src, tag):
    src = src.strip()
    m = re.match(rf'^<{tag}[^>]*>(.*)</{tag}>$', src, re.S)
    if not m:
        raise SystemExit(f'expected <{tag}> wrapper')
    return m.group(1).strip() + '\n'


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)


def short_hash(text):
    return hashlib.sha1(text.encode('utf-8')).hexdigest()[:10]


os.makedirs(ASSETS, exist_ok=True)

css = strip_tag(read('Stylesheet.html'), 'style')
js = strip_tag(read('JavaScript.html'), 'script')
write(os.path.join(ASSETS, 'style.css'), css)
write(os.path.join(ASSETS, 'app.js'), js)
cv, jv = short_hash(css), short_hash(js)

# icons
logo_src = os.path.join(ROOT, 'assets', 'school-logo.png')
shutil.copyfile(logo_src, os.path.join(ASSETS, 'logo.png'))
try:
    from PIL import Image
    im = Image.open(logo_src).convert('RGBA')
    for size, name, pad, bg in [(192, 'icon-192.png', 0.08, (255, 255, 255, 255)),
                                (512, 'icon-512.png', 0.08, (255, 255, 255, 255)),
                                (180, 'apple-touch-icon.png', 0.1, (255, 255, 255, 255)),
                                (512, 'icon-maskable.png', 0.2, (20, 33, 92, 255)),
                                (32, 'favicon.png', 0.0, (0, 0, 0, 0))]:
        canvas = Image.new('RGBA', (size, size), bg)
        inner = int(size * (1 - 2 * pad))
        lg = im.copy()
        lg.thumbnail((inner, inner), Image.LANCZOS)
        canvas.paste(lg, ((size - lg.width) // 2, (size - lg.height) // 2), lg)
        canvas.save(os.path.join(ASSETS, name))
except ImportError:
    print('WARN: pillow not installed — icons not generated (pip install pillow)')

manifest = {
    'name': 'ระบบรายงานการจัดการเรียนการสอนออนไลน์ · โรงเรียนกุดชุมวิทยาคม',
    'short_name': 'รายงานสอนออนไลน์',
    'start_url': './',
    'scope': './',
    'display': 'standalone',
    'orientation': 'any',
    'lang': 'th',
    'background_color': '#f7f6f1',
    'theme_color': '#14215c',
    'icons': [
        {'src': 'assets/icon-192.png', 'sizes': '192x192', 'type': 'image/png'},
        {'src': 'assets/icon-512.png', 'sizes': '512x512', 'type': 'image/png'},
        {'src': 'assets/icon-maskable.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'maskable'},
    ],
}
write(os.path.join(OUT, 'manifest.webmanifest'), json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')

web_head = '\n'.join([
    '<link rel="manifest" href="manifest.webmanifest">',
    '  <link rel="icon" type="image/png" href="assets/favicon.png">',
    '  <link rel="apple-touch-icon" href="assets/apple-touch-icon.png">',
    '  <meta name="mobile-web-app-capable" content="yes">',
    '  <meta name="apple-mobile-web-app-capable" content="yes">',
    '  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
    '  <meta name="apple-mobile-web-app-title" content="รายงานสอนออนไลน์">',
    '  <meta name="referrer" content="strict-origin-when-cross-origin">',
])

# GAS HtmlService ตัด // ในสตริงของ inline script ทิ้งเหมือน comment → สคริปต์ทั้งไฟล์พังบน GAS (แต่ GitHub ใช้ได้)
for name in ('Admin.html', 'JavaScript.html'):
    for n, line in enumerate(read(name).splitlines(), 1):
        if line.lstrip().startswith(('//', '*', '/*')):
            continue
        if re.search(r'''['"`][^'"`]*://''', line):
            raise SystemExit(f'{name}:{n}: string contains "//" (breaks on GAS) - write it as :\\/\\/ instead')

html = read('Index.html')
html = html.replace('  <base target="_top">\n', '')
html = html.replace('<!--WEB_HEAD-->', web_head)
html = html.replace("<?!= include('Stylesheet'); ?>", f'<link rel="stylesheet" href="assets/style.css?v={cv}">')
html = html.replace("<?!= include('Logo'); ?>", 'assets/logo.png')
html = html.replace("<?!= include('Admin'); ?>", read('Admin.html').strip())
html = html.replace("<?!= include('JavaScript'); ?>",
                    f'<script src="config.js?v={jv}"></script>\n  <script src="assets/app.js?v={jv}"></script>')
left = re.findall(r'<\?.*?\?>', html, re.S)
if left:
    raise SystemExit('unreplaced scriptlets: ' + ', '.join(left))
write(os.path.join(OUT, 'index.html'), html)

cfg = os.path.join(OUT, 'config.js')
if not os.path.exists(cfg):
    write(cfg, "// ใส่ Web App URL ของ Apps Script (ลงท้ายด้วย /exec) หลัง Deploy\n"
               "window.KCW_API_URL = '';\n")
write(os.path.join(OUT, '.nojekyll'), '')
print('built', OUT, '| css', cv, '| js', jv)
