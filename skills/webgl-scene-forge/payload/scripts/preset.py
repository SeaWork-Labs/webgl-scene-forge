#!/usr/bin/env python3
"""preset.py — 效果预设 schema 校验（白名单 + 值域双重校验）。

港区展示型模式的 12 条预设只允许改动"效果维度"（影调/干湿/机位），
不允许改变几何布局。未知键或越界值一律抛 PresetError，宁可失败也不给
"看起来成功"的结果。

子命令：list / check / show / url / selftest
"""
import argparse
import copy
import io
import json
import math
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PRESETS = os.path.join(ROOT, 'assets', 'presets')

DIMS = {'tone', 'ground', 'camera'}

TOP_KEYS = {'id', 'label', 'dim', 'intent', 'sun', 'sky', 'exposure', 'wet',
            'fogDensity', 'camera', 'labels', 'capture', 'ambient'}
SUN_KEYS = {'dir', 'color', 'intensity'}
SKY_KEYS = {'zenith', 'horizon', 'horizonAway'}
CAM_KEYS = {'eye', 'target', 'fov'}
LABEL_KEYS = {'text', 'at'}
CAP_KEYS = {'w', 'h'}

# 值域：超出即越界。camera.eye/target 允许到 ±1000（空中俯视等）。
RANGES = {
    'exposure': (0.1, 4.0),
    'wet': (0.0, 1.0),
    'fogDensity': (0.0, 0.05),
    'ambient': (0.1, 5.0),
    'sun.intensity': (0.0, 20.0),
    'camera.fov': (18.0, 100.0),
    'capture.w': (320, 4096),
    'capture.h': (240, 4096),
}


class PresetError(ValueError):
    pass


def fail(msg):
    raise PresetError(msg)


def keys(obj, allowed, where):
    if not isinstance(obj, dict):
        fail(where + ' 必须是对象')
    unknown = sorted(set(obj) - set(allowed))
    if unknown:
        fail('%s 含未知键：%s' % (where, ', '.join(unknown)))


def num(v, where, lo, hi):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        fail(where + ' 必须是有限数字')
    if v < lo or v > hi:
        fail('%s 的值 %.4g 超出 [%g, %g]' % (where, v, lo, hi))
    return float(v)


def vec(v, where, lo=-1.0, hi=1.0):
    if not isinstance(v, list) or len(v) != 3:
        fail(where + ' 必须是 3 个数字的数组')
    return [num(x, '%s[%d]' % (where, i), lo, hi) for i, x in enumerate(v)]


def text(v, where, required=True, limit=240):
    if v is None and not required:
        return ''
    if not isinstance(v, str) or not v.strip():
        fail(where + ' 必须是非空字符串')
    if len(v) > limit:
        fail('%s 超过 %d 字' % (where, limit))
    return v.strip()


def validate(p):
    p = copy.deepcopy(p)
    keys(p, TOP_KEYS, 'preset')
    p['id'] = text(p.get('id'), 'id', limit=64)
    if not all(c.isalnum() or c in '_-.' for c in p['id']):
        fail('id 只能含字母、数字、点、下划线与连字符')
    p['label'] = text(p.get('label', p['id']), 'label', limit=100)
    p['dim'] = text(p.get('dim', 'camera'), 'dim', limit=20)
    if p['dim'] not in DIMS:
        fail('dim 必须是 %s 之一' % sorted(DIMS))
    text(p.get('intent'), 'intent', required=False, limit=500)

    sun = p.get('sun', {})
    keys(sun, SUN_KEYS, 'sun')
    sun['dir'] = vec(sun.get('dir'), 'sun.dir', -1.0, 1.0)
    sun['color'] = vec(sun.get('color'), 'sun.color', 0.0, 1.0)
    sun['intensity'] = num(sun.get('intensity', 3.0), 'sun.intensity', *RANGES['sun.intensity'])
    p['sun'] = sun

    sky = p.get('sky', {})
    keys(sky, SKY_KEYS, 'sky')
    for k in ('zenith', 'horizon', 'horizonAway'):
        sky[k] = vec(sky.get(k), 'sky.' + k, 0.0, 1.0)
    p['sky'] = sky

    p['exposure'] = num(p.get('exposure', 1.0), 'exposure', *RANGES['exposure'])
    p['wet'] = num(p.get('wet', 0.0), 'wet', *RANGES['wet'])
    p['fogDensity'] = num(p.get('fogDensity', 0.0036), 'fogDensity', *RANGES['fogDensity'])
    p['ambient'] = num(p.get('ambient', 1.0), 'ambient', *RANGES['ambient'])

    cam = p.get('camera', {})
    keys(cam, CAM_KEYS, 'camera')
    cam['eye'] = vec(cam.get('eye'), 'camera.eye', -1000.0, 1000.0)
    cam['target'] = vec(cam.get('target'), 'camera.target', -1000.0, 1000.0)
    cam['fov'] = num(cam.get('fov', 46.0), 'camera.fov', *RANGES['camera.fov'])
    p['camera'] = cam

    labels = p.get('labels', [])
    if not isinstance(labels, list):
        fail('labels 必须是数组')
    for i, lb in enumerate(labels):
        where = 'labels[%d]' % i
        keys(lb, LABEL_KEYS, where)
        lb['text'] = text(lb.get('text'), where + '.text', limit=100)
        lb['at'] = vec(lb.get('at'), where + '.at', -1000.0, 1000.0)
    p['labels'] = labels

    cap = p.get('capture', {'w': 1280, 'h': 800})
    keys(cap, CAP_KEYS, 'capture')
    cap['w'] = int(num(cap.get('w', 1280), 'capture.w', *RANGES['capture.w']))
    cap['h'] = int(num(cap.get('h', 800), 'capture.h', *RANGES['capture.h']))
    p['capture'] = cap
    return p


def load(path):
    with io.open(path, encoding='utf-8') as f:
        try:
            return validate(json.load(f))
        except json.JSONDecodeError as e:
            fail('%s:%d:%d JSON 语法错误：%s' % (path, e.lineno, e.colno, e.msg))


def load_all():
    out = []
    for name in sorted(os.listdir(PRESETS)):
        if name.endswith('.json'):
            out.append(load(os.path.join(PRESETS, name)))
    order = {'tone': 0, 'ground': 1, 'camera': 2}
    out.sort(key=lambda p: (order.get(p['dim'], 9), p['id']))
    return out


def to_url_query(p, q='high', seed='4207'):
    return '?preset=%s&q=%s&shot=1&seed=%s' % (p['id'], q, seed)


# 反例库：每条都必须被 validate 拒绝。用最小合法底座再注入一处错误。
def _base(overrides):
    p = {
        'id': 'ground-dry', 'label': '干', 'dim': 'ground', 'intent': 'x',
        'sun': {'dir': [0.42, 0.38, 0.82], 'color': [1.0, 0.74, 0.46], 'intensity': 3.2},
        'sky': {'zenith': [0.055, 0.085, 0.135], 'horizon': [0.95, 0.55, 0.28], 'horizonAway': [0.16, 0.22, 0.3]},
        'exposure': 1.05, 'wet': 0.12, 'fogDensity': 0.0036,
        'camera': {'eye': [4, 2.2, 26], 'target': [0, 3, -8], 'fov': 52},
        'labels': [], 'capture': {'w': 1280, 'h': 800}, 'ambient': 1.05,
    }
    p.update(overrides)
    return p


NEGATIVES = [
    ('未知顶层键', _base({'sune': [1, 1, 1]})),
    ('未知 sun 键', _base({'sun': {'dir': [0, 1, 0], 'color': [1, 1, 1], 'intensity': 3, 'zen': [0, 0, 0]}})),
    ('未知 camera 键', _base({'camera': {'eye': [0, 0, 0], 'target': [0, 0, 0], 'fov': 50, 'dolly': 1}})),
    ('非法 dim', _base({'dim': 'color'})),
    ('wet 越界', _base({'wet': 3.0})),
    ('exposure 越界', _base({'exposure': 0.01})),
    ('fov 越界', _base({'camera': {'eye': [0, 0, 0], 'target': [0, 0, 0], 'fov': 200}})),
    ('dir 越界', _base({'sun': {'dir': [2, 0, 0], 'color': [1, 1, 1], 'intensity': 3}})),
    ('color 越界', _base({'sun': {'dir': [0, 1, 0], 'color': [1, -1, 0], 'intensity': 3}})),
    ('非法 id', _base({'id': 'bad id!'})),
    ('坏 capture', _base({'capture': {'w': 100, 'h': 800}})),
    ('labels 非数组', _base({'labels': 'not-a-list'})),
]

POSITIVE = _base({})


def cli_list():
    for p in load_all():
        print('%-22s %-9s %s' % (p['id'], p['dim'], p['label']))
    return 0


def cli_check():
    rows = load_all()
    print('[OK] %d 条预设全部通过校验' % len(rows))
    return 0


def cli_show(args):
    for p in load_all():
        if p['id'] == args.id:
            print(json.dumps(p, ensure_ascii=False, indent=2))
            return 0
    sys.stderr.write('未知预设：%s\n' % args.id)
    return 1


def cli_url(args):
    for p in load_all():
        if p['id'] == args.id:
            print(to_url_query(p))
            return 0
    sys.stderr.write('未知预设：%s\n' % args.id)
    return 1


def cli_selftest():
    ok = 0
    for name, bad in NEGATIVES:
        try:
            validate(bad)
            print('[FAIL] 反例未被拒绝：%s' % name)
            return 1
        except PresetError:
            ok += 1
    validate(POSITIVE)
    ok += 1
    print('[OK] 反例 %d/%d 全部被拒；正例 %d 通过'
          % (len(NEGATIVES), len(NEGATIVES), 1))
    return 0


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest='cmd', required=True)
    sub.add_parser('list')
    sub.add_parser('check')
    sub.add_parser('selftest')
    show = sub.add_parser('show'); show.add_argument('id')
    url = sub.add_parser('url'); url.add_argument('id')
    args = ap.parse_args()
    try:
        if args.cmd in ('show', 'url'):
            return {'show': cli_show, 'url': cli_url}[args.cmd](args)
        return {'list': cli_list, 'check': cli_check, 'selftest': cli_selftest}[args.cmd]()
    except PresetError as e:
        sys.stderr.write('[FAIL] %s\n' % e)
        return 1


if __name__ == '__main__':
    sys.exit(main())