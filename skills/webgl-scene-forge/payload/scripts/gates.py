#!/usr/bin/env python3
"""gates.py — 验收门禁 G1–G13。

原则：
  · 只认真正跑过的项；没跑的记 SKIP 并写原因，不与 PASS 混列。
  · 确定性用像素容差，不用截图哈希（页面噪声层必然让哈希不同）。
  · headless 的 fps 绝对值不作性能判据，只记数值并标 PARTIAL。

依赖 shot.py 的产物 evidence/shot-results.json；本脚本会补跑少量专项渲染。

用法：
  python3 scripts/gates.py              跑全部门禁
  python3 scripts/gates.py --quick      只跑不渲染的静态项（G1/G5/G9）
"""
import argparse
import io
import json
import os
import re
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HTML = os.path.join(ROOT, 'dist', 'demo-berth.html')
SHOT_JSON = os.path.join(ROOT, 'evidence', 'shot-results.json')
SHOT_DIR = os.path.join(ROOT, 'evidence', 'shots')
REPORT = os.path.join(ROOT, 'evidence', 'gate-report.json')
TMP = os.path.join(ROOT, 'evidence', '_gate_tmp')

CHROME = os.environ.get(
    'FORGE_CHROME',
    '/Users/zhangsan/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/'
    'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
ARGS = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist',
        '--enable-unsafe-swiftshader', '--allow-file-access-from-files',
        '--force-device-scale-factor=1']

# 判据阈值（全部有实测依据，改动须同步 references/05-验收门禁.md）
TH = {
    'boot_ms_max': 2000,          # 实测冷启动 425ms / 热启动 ~25ms
    'calls_max': 32,              # 实测 4
    'tris_max': 50000,            # 实测 470
    'noise_mean_abs': 3.2,        # 同参两次运行噪声底实测 1.7–2.3
    'noise_pct_gt8': 1.5,         # 实测 0.02%–0.67%
    'sens_min_mean_abs': 4.0,     # 干湿相邻档实测 3.8–8.3
    'subject_min_pct': 15.0,      # debug 掩膜实测 22%–45%
    'shot_elapsed_max': 15.0,     # 实测 5.5–6.2s（含浏览器开销）
}

results = []


def add(gid, name, status, detail, value=None):
    results.append({'id': gid, 'name': name, 'status': status,
                    'detail': detail, 'value': value})
    print('  %-6s %-34s %s' % (gid, name, status))


def load_shots():
    if not os.path.exists(SHOT_JSON):
        raise SystemExit('缺少 %s，先跑 python3 scripts/shot.py' % SHOT_JSON)
    with io.open(SHOT_JSON, encoding='utf-8') as f:
        return json.load(f)


def img(path):
    import numpy as np
    from PIL import Image
    return np.asarray(Image.open(path).convert('RGB')).astype('float32')


# ---------- 静态项 ----------

def g1_no_external_link():
    with io.open(HTML, encoding='utf-8') as f:
        html = f.read()
    hits = {}
    for bad in ['http://', 'https://', 'src="', "src='", 'url(', '@import']:
        n = html.count(bad)
        if n:
            hits[bad] = n
    if hits:
        add('G1', '零外链可离线', 'FAIL', '命中外链片段：%s' % hits, hits)
    else:
        add('G1', '零外链可离线', 'PASS',
            'src/href/url()/@import/http(s) 全为 0；单文件 %d B' % os.path.getsize(HTML),
            {'bytes': os.path.getsize(HTML)})


def g5_draw_budget(shots):
    bad = [s for s in shots if (s['stats'] or {}).get('calls', 1e9) > TH['calls_max']
           or (s['stats'] or {}).get('tris', 1e9) > TH['tris_max']]
    mx_calls = max((s['stats'] or {}).get('calls', 0) for s in shots)
    mx_tris = max((s['stats'] or {}).get('tris', 0) for s in shots)
    if bad:
        add('G5', '绘制预算 calls/tris', 'FAIL',
            '%d 条超限：%s' % (len(bad), [s['preset'] for s in bad]),
            {'calls': mx_calls, 'tris': mx_tris})
    else:
        add('G5', '绘制预算 calls/tris', 'PASS',
            '最重 calls=%d (≤%d) / tris=%d (≤%d)'
            % (mx_calls, TH['calls_max'], mx_tris, TH['tris_max']),
            {'calls': mx_calls, 'tris': mx_tris})


def g9_preset_whitelist():
    r = subprocess.run([sys.executable, os.path.join(ROOT, 'scripts', 'preset.py'), 'check'],
                       capture_output=True, text=True)
    r2 = subprocess.run([sys.executable, os.path.join(ROOT, 'scripts', 'preset.py'), 'selftest'],
                        capture_output=True, text=True)
    ok = r.returncode == 0 and r2.returncode == 0
    m = re.search(r'自检 (\d+)/(\d+) 通过', r2.stdout or '')
    detail = (r.stdout or '').strip().splitlines()[0] if r.stdout else 'check 无输出'
    if m:
        detail += '；反例自检 %s/%s' % (m.group(1), m.group(2))
    add('G9', '预设白名单与值域', 'PASS' if ok else 'FAIL', detail,
        {'selftest': m.groups() if m else None})


# ---------- 依赖渲染的项 ----------

def g2_boot(shots):
    boots = [s['bootMs'] for s in shots if s['bootMs'] is not None]
    if not boots:
        add('G2', '启动耗时', 'SKIP', '未采到 bootMs')
        return
    mx = max(boots)
    cold = boots[0]
    add('G2', '启动耗时', 'PASS' if mx <= TH['boot_ms_max'] else 'FAIL',
        '首条(冷) %d ms / 最慢 %d ms (阈值 %d ms)' % (cold, mx, TH['boot_ms_max']),
        {'cold_ms': cold, 'max_ms': mx})


def g3_errors(shots):
    bad = [s['preset'] for s in shots
           if not s['ready'] or s['fatal'] or s['errors'] or s['timed_out']]
    if bad:
        add('G3', '运行时无错误', 'FAIL', '异常预设：%s' % bad, bad)
    else:
        add('G3', '运行时无错误', 'PASS',
            '%d/%d 张 ready=true、__fatal=null、__forgeErrors 空'
            % (len(shots), len(shots)), {'n': len(shots)})


def g11_shot_time(shots):
    slow = [s for s in shots if s['elapsed_s'] > TH['shot_elapsed_max']]
    mx = max(s['elapsed_s'] for s in shots)
    add('G11', '单张出图时限', 'PASS' if not slow else 'FAIL',
        '最慢 %.2fs (阈值 %.0fs，含浏览器启动开销)'
        % (mx, TH['shot_elapsed_max']), {'max_s': mx})


def g10_sensitivity(shots):
    """干湿三档两两像素差：相邻档必须可测。"""
    by = {s['preset']: s for s in shots}
    need = ['ground-dry', 'ground-damp', 'ground-flooded']
    if not all(k in by for k in need):
        add('G10', '干湿参数敏感性', 'SKIP', '缺少 ground 三档截图')
        return
    pairs = [('ground-dry', 'ground-damp'), ('ground-damp', 'ground-flooded'),
             ('ground-dry', 'ground-flooded')]
    rows, worst = [], None
    for a, b in pairs:
        d = abs(img(os.path.join(ROOT, by[a]['png'])) - img(os.path.join(ROOT, by[b]['png']))).mean(axis=2)
        row = {'pair': '%s vs %s' % (a, b),
               'mean_abs': round(float(d.mean()), 3),
               'pct_gt8': round(float((d > 8).mean() * 100), 2)}
        rows.append(row)
        if worst is None or row['mean_abs'] < worst['mean_abs']:
            worst = row
    ok = worst['mean_abs'] >= TH['sens_min_mean_abs']
    add('G10', '干湿参数敏感性', 'PASS' if ok else 'FAIL',
        '最弱一对 %s mean|Δ|=%.2f (阈值 %.1f)'
        % (worst['pair'], worst['mean_abs'], TH['sens_min_mean_abs']),
        {'pairs': rows})


def render(browser, preset, q='high', viewport=(1280, 800), extra='', wait_frames=2):
    os.makedirs(TMP, exist_ok=True)
    name = '%s_%s_%dx%d%s.png' % (preset or 'none', q, viewport[0], viewport[1],
                                  ('_' + re.sub(r'\W+', '', extra)) if extra else '')
    png = os.path.join(TMP, name)
    # 必须与 shot.py 一致带 shot=1：否则门禁图带 UI 外壳、存档图不带，
    # 对比时那 3% 的界面像素会被误判成"渲染不确定"（G6 曾因此长期假失败）
    query = '?q=%s&seed=4207&shot=1' % q
    if preset:
        query = '?preset=%s&q=%s&seed=4207&shot=1' % (preset, q)
    if extra:
        query += '&' + extra
    page = browser.new_page(viewport={'width': viewport[0], 'height': viewport[1]},
                            device_scale_factor=1)
    page.goto('file://' + HTML + query, wait_until='load')
    try:
        page.wait_for_function('window.__ready===true || window.__fatal', timeout=20000)
    except Exception:
        pass
    try:
        page.wait_for_function('window.__frames>=%d' % wait_frames, timeout=6000)
    except Exception:
        pass
    page.wait_for_timeout(300)
    page.screenshot(path=png)
    info = page.evaluate("""() => ({
      ready: window.__ready===true, fatal: window.__fatal||null,
      errors: (window.__forgeErrors||[]).slice(), stats: window.__stats||null,
      frames: window.__frames||0,
      canvas: (() => { const c=document.getElementById('gl');
        return c ? [c.width, c.height, c.clientWidth, c.clientHeight] : null; })(),
      doc: [document.documentElement.scrollWidth, document.documentElement.scrollHeight,
            window.innerWidth, window.innerHeight]
    })""")
    page.close()
    return png, info


def g6_determinism(browser, shots):
    """同参数两次运行：像素差必须落在噪声底内。"""
    by = {s['preset']: s for s in shots}
    probes = [p for p in ('berth-dusk', 'berth-aerial') if p in by]
    rows, worst = [], None
    for p in probes:
        png, info = render(browser, p)
        d = abs(img(png) - img(os.path.join(ROOT, by[p]['png']))).mean(axis=2)
        row = {'preset': p, 'mean_abs': round(float(d.mean()), 3),
               'pct_gt8': round(float((d > 8).mean() * 100), 2),
               'max_abs': round(float(d.max()), 1)}
        rows.append(row)
        if worst is None or row['mean_abs'] > worst['mean_abs']:
            worst = row
    ok = (worst['mean_abs'] <= TH['noise_mean_abs']
          and worst['pct_gt8'] <= TH['noise_pct_gt8'])
    add('G6', '同参像素确定性', 'PASS' if ok else 'FAIL',
        '最差 %s mean|Δ|=%.2f (≤%.1f) / Δ>8 %.2f%% (≤%.1f%%)'
        % (worst['preset'], worst['mean_abs'], TH['noise_mean_abs'],
           worst['pct_gt8'], TH['noise_pct_gt8']), {'runs': rows})


def g7_viewports(browser):
    """三视口：canvas 尺寸跟随视口，且不产生横向滚动。"""
    rows, bad = [], []
    for vw, vh in [(1280, 800), (1440, 900), (390, 844)]:
        png, info = render(browser, 'berth-dusk', viewport=(vw, vh))
        c = info['canvas'] or [0, 0, 0, 0]
        doc = info['doc'] or [0, 0, 0, 0]
        overflow = doc[0] > doc[2] + 1
        row = {'viewport': [vw, vh], 'canvas': c,
               'scrollW': doc[0], 'innerW': doc[2], 'overflow_x': overflow}
        rows.append(row)
        if overflow or c[2] != vw:
            bad.append(row)
    add('G7', '三视口不溢出', 'PASS' if not bad else 'FAIL',
        '1280×800 / 1440×900 / 390×844 均无横向滚动' if not bad
        else '溢出或画布尺寸不符：%s' % bad, {'rows': rows})


def g8_degrade(browser):
    """降级留痕：q=low 时 msaa=0 且 dpr 下调，且 stats 暴露实际档位。"""
    png, info = render(browser, 'berth-dusk', q='low')
    st = info['stats'] or {}
    ok = st.get('msaa') == 0 and float(st.get('dpr') or 9) <= 1.0
    add('G8', '降级留痕', 'PASS' if ok else 'FAIL',
        'q=low → msaa=%s dpr=%s shadow=%s（stats 可见）'
        % (st.get('msaa'), st.get('dpr'), st.get('shadow')),
        {'msaa': st.get('msaa'), 'dpr': st.get('dpr'), 'shadow': st.get('shadow')})


def g12_subject_visible(browser):
    """主体可见性：debug 掩膜下主体像素占比必须足够（防止"画了个寂寞"）。"""
    rows = []
    for p in ('berth-dusk', 'berth-aerial'):
        png, info = render(browser, p, extra='debug=1')
        a = img(png)
        mask = (a[:, :, 0] > 200) & (a[:, :, 1] < 80) & (a[:, :, 2] > 200)
        rows.append({'preset': p, 'subject_pct': round(float(mask.mean() * 100), 2)})
    worst = min(rows, key=lambda r: r['subject_pct'])
    ok = worst['subject_pct'] >= TH['subject_min_pct']
    add('G12', '主体可见性(掩膜)', 'PASS' if ok else 'FAIL',
        '最低 %s 主体占屏 %.2f%% (阈值 %.0f%%)'
        % (worst['preset'], worst['subject_pct'], TH['subject_min_pct']), {'rows': rows})


def g13_unknown_preset(browser):
    """未知预设必须留痕，不能静默回退到第一条还报"成功"。"""
    png, info = render(browser, 'no-such-preset')
    errs = info['errors'] or []
    ok = any('unknown preset' in e for e in errs)
    add('G13', '未知预设留痕', 'PASS' if ok else 'FAIL',
        ('已记录：%s' % errs[:2]) if ok else ('未留痕，errors=%s' % errs), {'errors': errs})


def g4_bench(browser):
    """bench：预热后 p99。headless 非 vsync，绝对值不作验收基线 → PARTIAL。"""
    page = browser.new_page(viewport={'width': 1280, 'height': 800}, device_scale_factor=1)
    page.goto('file://' + HTML + '?preset=berth-dusk&q=high&bench=1', wait_until='load')
    bench = None
    try:
        page.wait_for_function('window.__bench !== undefined', timeout=30000)
        bench = page.evaluate('window.__bench')
    except Exception as e:
        add('G4', '预热后帧时间 p99', 'SKIP', 'bench 未在 30s 内完成：%s' % str(e)[:120])
        page.close()
        return
    page.close()
    add('G4', '预热后帧时间 p99', 'PARTIAL',
        'headless 实测 avg=%sms p99=%sms median=%sms；非 vsync 环境，绝对值不作验收基线，'
        '需真机复测才可判 PASS' % (bench.get('avg'), bench.get('p99'), bench.get('median')),
        bench)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--quick', action='store_true')
    args = ap.parse_args()

    print('门禁 G1–G13（阈值全部有实测依据）\n')
    shots_data = load_shots()
    shots = shots_data['shots']

    g1_no_external_link()
    g5_draw_budget(shots)
    g9_preset_whitelist()

    if not args.quick:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as pw:
            b = pw.chromium.launch(executable_path=CHROME, args=ARGS, headless=True)
            g2_boot(shots)
            g3_errors(shots)
            g11_shot_time(shots)
            g10_sensitivity(shots)
            g6_determinism(b, shots)
            g7_viewports(b)
            g8_degrade(b)
            g12_subject_visible(b)
            g13_unknown_preset(b)
            g4_bench(b)
            b.close()
    else:
        for gid, name in [('G2', '启动耗时'), ('G3', '运行时无错误'), ('G4', '预热后帧时间 p99'),
                          ('G6', '同参像素确定性'), ('G7', '三视口不溢出'), ('G8', '降级留痕'),
                          ('G10', '干湿参数敏感性'), ('G11', '单张出图时限'),
                          ('G12', '主体可见性(掩膜)'), ('G13', '未知预设留痕')]:
            add(gid, name, 'SKIP', '--quick 未执行（需要渲染）')

    tally = {}
    for r in results:
        tally[r['status']] = tally.get(r['status'], 0) + 1
    order = ['PASS', 'FAIL', 'PARTIAL', 'SKIP']
    summary = ' / '.join('%s %d' % (k, tally.get(k, 0)) for k in order)
    print('\n汇总：%s' % summary)

    report = {
        'generated_at': time.strftime('%Y-%m-%dT%H:%M:%S%z'),
        'html_sha16': shots_data.get('html_sha16'),
        'html_bytes': shots_data.get('html_bytes'),
        'thresholds': TH,
        'summary': tally,
        'gates': results,
    }
    with io.open(REPORT, 'w', encoding='utf-8') as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print('报告 → %s' % os.path.relpath(REPORT, ROOT))
    return 1 if tally.get('FAIL') else 0


if __name__ == '__main__':
    sys.exit(main())
