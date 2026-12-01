#!/usr/bin/env python3
"""probe_scene.py — 冒烟：加载生成页，读 __fatal / __forgeErrors / __stats 并存图。"""
import json
import os
import sys
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HTML = os.path.join(ROOT, 'dist', 'demo-berth.html')
CHROME = os.environ.get('FORGE_CHROME',
    '/Users/zhangsan/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/'
    'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
OUT = os.path.join(ROOT, 'evidence', 'probe-scene.json')
PNG = os.path.join(ROOT, 'evidence', 'probe-scene.png')

ARGS = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist',
        '--enable-unsafe-swiftshader', '--allow-file-access-from-files']


def main():
    query = sys.argv[1] if len(sys.argv) > 1 else '?preset=berth-dusk&q=high'
    url = 'file://' + HTML + query
    res = {'url': url, 'console': []}
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=ARGS, headless=True)
        pg = b.new_page(viewport={'width': 1280, 'height': 800}, device_scale_factor=1)
        pg.on('console', lambda m: res['console'].append('%s: %s' % (m.type, m.text)))
        pg.on('pageerror', lambda e: res['console'].append('pageerror: %s' % e))
        pg.goto(url, wait_until='load')
        try:
            pg.wait_for_function('window.__ready===true || window.__fatal', timeout=20000)
        except Exception as e:
            res['wait_error'] = str(e)[:200]
        pg.wait_for_timeout(600)
        res.update(pg.evaluate("""() => ({
            ready: window.__ready === true,
            fatal: window.__fatal || null,
            errors: window.__forgeErrors || [],
            stats: window.__stats || null,
            bootMs: window.__bootMs || null,
            gpu: (() => { try {
                const gl = document.getElementById('gl').getContext('webgl2');
                const d = gl.getExtension('WEBGL_debug_renderer_info');
                return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'n/a';
            } catch (e) { return 'err:' + e.message; } })()
        })"""))
        pg.screenshot(path=PNG)
        b.close()
    with open(OUT, 'w') as f:
        json.dump(res, f, ensure_ascii=False, indent=2)
    print(json.dumps({k: res[k] for k in res if k != 'console'}, ensure_ascii=False, indent=2)[:1600])
    if res['console']:
        print('--- console ---')
        for line in res['console'][:12]:
            print(' ', line[:220])
    return 0


if __name__ == '__main__':
    sys.exit(main())
