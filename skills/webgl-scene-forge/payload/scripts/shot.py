#!/usr/bin/env python3
"""shot.py — 预设执行器：把每条预设渲染成 PNG，并记录可回归的实测数据。

它只做三件事：加载生成页 → 等就绪 → 截图 + 采集 stats。
判据不在本脚本里（门禁在 gates.py），本脚本只负责产出事实。

用法：
  python3 scripts/shot.py                     渲染全部 12 条（q=high）
  python3 scripts/shot.py --only ground-dry,ground-damp
  python3 scripts/shot.py --repeat 2          每条渲染两次（用于确定性门禁）
  python3 scripts/shot.py --tier low          换质量档
  python3 scripts/shot.py --viewport 390x844  换视口（用于响应式门禁）

产物：
  evidence/shots/<id>.png              （--repeat N 时为 <id>-r1.png / <id>-r2.png）
  evidence/shot-results.json           每条：stats / bootMs / errors / sha16 / bytes / mean / std
"""
import argparse
import hashlib
import io
import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HTML = os.path.join(ROOT, 'dist', 'demo-berth.html')
SHOT_DIR = os.path.join(ROOT, 'evidence', 'shots')
OUT_JSON = os.path.join(ROOT, 'evidence', 'shot-results.json')

CHROME = os.environ.get(
    'FORGE_CHROME',
    '/Users/zhangsan/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/'
    'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')

ARGS = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist',
        '--enable-unsafe-swiftshader', '--allow-file-access-from-files',
        '--force-device-scale-factor=1']

STATS_JS = """() => ({
  ready: window.__ready === true,
  fatal: window.__fatal || null,
  errors: (window.__forgeErrors || []).slice(),
  frames: window.__frames || 0,
  stats: window.__stats || null,
  bootMs: window.__bootMs || null,
  presets: (window.__forge && window.__forge.presets) ? window.__forge.presets() : []
})"""


def sha16(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()[:16]


def img_stats(path):
    """图像统计。PIL 缺失时返回 None，不阻塞主流程。"""
    try:
        import numpy as np
        from PIL import Image
    except Exception:
        return None
    a = np.asarray(Image.open(path).convert('RGB')).astype('float32')
    return {
        'mean': round(float(a.mean()), 2),
        'std': round(float(a.std()), 2),
        'p5': round(float(np.percentile(a, 5)), 1),
        'p95': round(float(np.percentile(a, 95)), 1),
        'shape': [int(a.shape[0]), int(a.shape[1])],
    }


def load_presets(only=None):
    sys.path.insert(0, os.path.join(ROOT, 'scripts'))
    import preset as preset_mod
    rows = preset_mod.load_all()
    if only:
        want = set(only)
        rows = [p for p in rows if p['id'] in want]
        missing = want - {p['id'] for p in rows}
        if missing:
            raise SystemExit('未知预设：%s' % sorted(missing))
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', default='')
    ap.add_argument('--repeat', type=int, default=1)
    ap.add_argument('--tier', default='high')
    ap.add_argument('--viewport', default='')
    ap.add_argument('--seed', default='4207')
    ap.add_argument('--timeout', type=int, default=25000)
    args = ap.parse_args()

    only = [s for s in args.only.split(',') if s]
    rows = load_presets(only)
    os.makedirs(SHOT_DIR, exist_ok=True)

    from playwright.sync_api import sync_playwright

    results = {
        'generated_at': time.strftime('%Y-%m-%dT%H:%M:%S%z'),
        'tier': args.tier, 'repeat': args.repeat,
        'html': os.path.relpath(HTML, ROOT),
        'html_sha16': sha16(HTML), 'html_bytes': os.path.getsize(HTML),
        'shots': [],
    }

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=CHROME, args=ARGS, headless=True)
        for p in rows:
            cap = p['capture']
            vw, vh = (cap['w'], cap['h'])
            if args.viewport:
                vw, vh = [int(x) for x in args.viewport.lower().split('x')]
            for r in range(1, args.repeat + 1):
                name = p['id'] if args.repeat == 1 else '%s-r%d' % (p['id'], r)
                png = os.path.join(SHOT_DIR, name + '.png')
                query = '?preset=%s&q=%s&shot=1&seed=%s' % (p['id'], args.tier, args.seed)
                url = 'file://' + HTML + query

                page = browser.new_page(viewport={'width': vw, 'height': vh},
                                        device_scale_factor=1)
                console = []
                page.on('console', lambda m: console.append('%s: %s' % (m.type, m.text)))
                page.on('pageerror', lambda e: console.append('pageerror: %s' % e))
                t0 = time.time()
                page.goto(url, wait_until='load')
                timed_out = False
                try:
                    page.wait_for_function(
                        'window.__ready===true || window.__fatal', timeout=args.timeout)
                except Exception:
                    timed_out = True
                try:
                    page.wait_for_function('window.__frames>=2', timeout=5000)
                except Exception:
                    pass
                page.wait_for_timeout(350)
                page.screenshot(path=png)
                info = page.evaluate(STATS_JS)
                elapsed = round(time.time() - t0, 2)
                page.close()

                rec = {
                    'preset': p['id'], 'label': p['label'], 'dim': p['dim'],
                    'run': r, 'query': query, 'viewport': [vw, vh],
                    'png': os.path.relpath(png, ROOT), 'sha16': sha16(png),
                    'bytes': os.path.getsize(png), 'elapsed_s': elapsed,
                    'timed_out': timed_out,
                    'ready': info['ready'], 'fatal': info['fatal'],
                    'errors': info['errors'], 'frames': info['frames'],
                    'bootMs': info['bootMs'], 'stats': info['stats'],
                    'img': img_stats(png),
                    'console': console[:10],
                }
                results['shots'].append(rec)
                flag = 'OK ' if (rec['ready'] and not rec['fatal'] and not rec['errors']) else 'ERR'
                print('[%s] %-20s r%d %5.2fs %s bootMs=%s calls=%s tris=%s'
                      % (flag, p['id'], r, elapsed, rec['sha16'],
                         rec['bootMs'],
                         (rec['stats'] or {}).get('calls'),
                         (rec['stats'] or {}).get('tris')))
                for line in rec['errors'][:3]:
                    print('      ! %s' % line)
                for line in console[:3]:
                    print('      · %s' % line[:160])
        browser.close()

    with io.open(OUT_JSON, 'w', encoding='utf-8') as f:
        json.dump(results, f, ensure_ascii=False, indent=2)

    bad = [s for s in results['shots']
           if not s['ready'] or s['fatal'] or s['errors'] or s['timed_out']]
    print('\n渲染 %d 张 / 异常 %d 张 → %s'
          % (len(results['shots']), len(bad), os.path.relpath(OUT_JSON, ROOT)))
    return 0 if not bad else 1


if __name__ == '__main__':
    sys.exit(main())
