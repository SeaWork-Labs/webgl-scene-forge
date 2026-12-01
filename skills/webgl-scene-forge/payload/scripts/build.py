#!/usr/bin/env python3
"""build.py — 把 scene 分片 + 预设装配成单文件 HTML（零外链）。"""
import argparse
import hashlib
import html
import io
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scene_spec import SpecError, compile_spec, load as load_spec, to_presets

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCENE = os.path.join(ROOT, 'assets', 'scene')
PRESETS = os.path.join(ROOT, 'assets', 'presets')
OUT = os.path.join(ROOT, 'dist', 'demo-berth.html')


def script_json(value):
    """JSON 内联进 script，防止字符串中的 </script> 提前闭合。"""
    return json.dumps(value, ensure_ascii=False, indent=1).replace('</', '<\\/')

TITLE = '演示港区 · 四号泊位'
SUBTITLE = 'webgl-scene-forge 展示型单文件场景 · 拖拽旋转 / 滚轮缩放'

# 装配顺序即依赖顺序，不可乱
JS_ORDER = ['10-math.js', '20-glsl.js', '30-scene.js', '35-motion.js', '40-app.js']


def read(p):
    with io.open(p, encoding='utf-8') as f:
        return f.read()


def load_presets():
    out = []
    for name in sorted(os.listdir(PRESETS)):
        if not name.endswith('.json'):
            continue
        out.append(json.loads(read(os.path.join(PRESETS, name))))
    order = {'tone': 0, 'ground': 1, 'camera': 2}
    out.sort(key=lambda p: (order.get(p.get('dim'), 9), p.get('id')))
    return out


def main():
    ap = argparse.ArgumentParser(description='把场景分片与可选场景 JSON 装配成单文件 HTML')
    ap.add_argument('--spec', help='场景 JSON；缺省生成内置港区演示')
    ap.add_argument('--out', help='输出 HTML 路径；缺省 dist/demo-berth.html 或 dist/<spec文件名>.html')
    args = ap.parse_args()

    compiled = None
    if args.spec:
        try:
            compiled = compile_spec(load_spec(args.spec))
        except SpecError as e:
            sys.stderr.write('[FAIL] %s\n' % e)
            return 2
        presets = to_presets(compiled)
        title = compiled['spec']['title']
        subtitle = compiled['spec'].get('subtitle') or '一句话生成 · 可交互 3D 场景 · 拖拽旋转 / 滚轮缩放 / 点击设备'
        out = args.out or os.path.join(ROOT, 'dist', os.path.splitext(os.path.basename(args.spec))[0].replace('.scene', '') + '.html')
    else:
        presets = load_presets()
        title, subtitle, out = TITLE, SUBTITLE, OUT
    if args.out:
        out = args.out

    shell = read(os.path.join(SCENE, '00-shell.html'))
    style = read(os.path.join(SCENE, '00-style.css'))
    parts = ['window.__PRESETS = %s;' % script_json(presets),
             'window.__SCENE_DATA = %s;' % script_json(compiled)]
    for name in JS_ORDER:
        parts.append('/* ==== %s ==== */\n%s' % (name, read(os.path.join(SCENE, name))))
    scripts = '\n'.join(parts)

    page = (shell
            .replace('{{TITLE}}', html.escape(title))
            .replace('{{SUBTITLE}}', html.escape(subtitle))
            .replace('{{STYLE}}', style)
            .replace('{{SCRIPTS}}', scripts))

    # 零外链自检：只允许 SVG 命名空间这类非请求引用
    for bad in ['http://', 'https://', 'src="', "src='", 'url(', '@import']:
        if bad in page:
            i = page.index(bad)
            sys.stderr.write('外链风险 %r 出现在 offset %d: %s\n'
                             % (bad, i, page[max(0, i - 60):i + 60].replace('\n', ' ')))
            return 2

    out = os.path.abspath(out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    data = page.encode('utf-8')
    with open(out, 'wb') as f:
        f.write(data)
    print('装配完成 -> %s' % out)
    print('  场景 %s / 预设 %d 条 / 分片 %d 个' % (title, len(presets), len(JS_ORDER)))
    if compiled:
        print('  实体 %d / primitives %d / 路线 %d' % (
            len(compiled['spec']['entities']), len(compiled['objects']), len(compiled['spec'].get('routes', []))))
    print('  字节 %d / sha256 %s' % (len(data), hashlib.sha256(data).hexdigest()[:16]))
    return 0


if __name__ == '__main__':
    sys.exit(main())
