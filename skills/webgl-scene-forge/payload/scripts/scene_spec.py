#!/usr/bin/env python3
"""场景 Schema 校验与构件展开。

一句话理解由宿主模型完成；本模块只接受结构化 JSON，绝不假装离线脚本
能理解任意自然语言。所有实体展开与运动路线均为确定性计算。
"""
import argparse
import copy
import io
import json
import math
import os
import sys

SCHEMA = 'webgl-scene-forge/v1'
ENTITY_TYPES = {
    'machine', 'conveyor', 'robot', 'agv', 'rack', 'tank', 'solar_panel',
    'building', 'container', 'light_mast', 'pipe', 'gate', 'box'
}
STATUS_COLORS = {
    'running': [0.12, 0.90, 0.48], 'idle': [0.20, 0.62, 1.00],
    'warning': [1.00, 0.62, 0.08], 'error': [1.00, 0.12, 0.10],
    'offline': [0.34, 0.38, 0.44],
}
DEFAULT_SIZE = {
    'machine': [5.0, 3.0, 3.2], 'conveyor': [12.0, 1.0, 2.0],
    'robot': [2.0, 3.8, 2.0], 'agv': [2.4, 0.7, 1.5],
    'rack': [6.0, 4.5, 2.0], 'tank': [3.0, 5.0, 3.0],
    'solar_panel': [3.2, 2.0, 1.8], 'building': [18.0, 8.0, 10.0],
    'container': [12.2, 2.6, 2.44], 'light_mast': [0.5, 10.0, 0.5],
    'pipe': [8.0, 0.35, 0.35], 'gate': [8.0, 5.0, 0.7],
    'box': [2.0, 2.0, 2.0],
}
TOP_KEYS = {'schema', 'title', 'subtitle', 'request', 'seed', 'environment',
            'camera', 'groundSize', 'entities', 'routes', 'labels', 'views',
            'metrics', 'legend', 'specs', 'bom', 'zones', 'stages', 'dossier'}
ENTITY_KEYS = {'id', 'type', 'name', 'at', 'size', 'rotY', 'color', 'status',
               'description', 'metrics', 'route', 'offset', 'payload', 'levels'}
ROUTE_KEYS = {'id', 'name', 'points', 'speed', 'width', 'color', 'loop', 'carriers'}
CARRIER_KEYS = {'id', 'type', 'name', 'size', 'color', 'offset', 'entity'}


class SpecError(ValueError):
    pass


def fail(msg):
    raise SpecError(msg)


def keys(obj, allowed, where):
    if not isinstance(obj, dict):
        fail(where + ' 必须是对象')
    unknown = sorted(set(obj) - set(allowed))
    if unknown:
        fail('%s 含未知键：%s' % (where, ', '.join(unknown)))


def vec(v, n, where, lo=-10000, hi=10000):
    if not isinstance(v, list) or len(v) != n:
        fail('%s 必须是 %d 个数字' % (where, n))
    out = []
    for x in v:
        if isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x):
            fail(where + ' 含非有限数字')
        if x < lo or x > hi:
            fail('%s 的值 %.4g 超出 [%g, %g]' % (where, x, lo, hi))
        out.append(float(x))
    return out


def text(v, where, required=True, limit=240):
    if v is None and not required:
        return ''
    if not isinstance(v, str) or not v.strip():
        fail(where + ' 必须是非空字符串')
    if len(v) > limit:
        fail('%s 超过 %d 字' % (where, limit))
    if '</script' in v.lower() or '\x00' in v:
        fail(where + ' 含不安全字符')
    return v.strip()


def ident(v, where):
    v = text(v, where, limit=64)
    if not all(c.isalnum() or c in '_-.' for c in v):
        fail(where + ' 只能含字母、数字、点、下划线与连字符')
    return v


def color(v, where, default):
    if v is None:
        return list(default)
    return vec(v, 3, where, 0, 1)


def base_part(entity, pos, size, part_color, kind=3, rot=0, suffix='body'):
    return {
        'pos': [round(float(x), 6) for x in pos],
        'size': [round(float(x), 6) for x in size],
        'rotY': round(float(entity.get('rotY', 0)) + rot, 6),
        'color': color(part_color, entity['id'] + '.color', [0.5, 0.5, 0.5]),
        'kind': kind,
        'entity': entity['id'],
        'part': suffix,
    }


def local(entity, xyz):
    """实体局部坐标（以地面中心为原点）旋转到世界。"""
    x, y, z = xyz
    a = float(entity.get('rotY', 0))
    cs, sn = math.cos(a), math.sin(a)
    at = entity['at']
    return [at[0] + x * cs - z * sn, at[1] + y, at[2] + x * sn + z * cs]


def part_local(entity, xyz, size, col, kind=3, suffix='body', rot=0):
    return base_part(entity, local(entity, xyz), size, col, kind, rot, suffix)


def darker(c, k=0.65):
    return [x * k for x in c]


def expand_entity(e):
    """把高级实体展开成可实例化箱体；at 是地面中心，不是几何中心。"""
    t, w, h, d = e['type'], *e['size']
    c = e['color']
    out = []
    add = lambda *a, **kw: out.append(part_local(e, *a, **kw))

    if t in ('box', 'container'):
        add([0, h / 2, 0], [w, h, d], c, 0 if t == 'container' else 2)
    elif t == 'machine':
        add([0, h / 2, 0], [w, h, d], c, 3)
        add([0, h + 0.10, 0], [w * 1.03, 0.20, d * 1.03], darker(c, .72), 3, 'cap')
        add([0, h * .54, d / 2 + .035], [w * .46, h * .42, .07], [0.035, .07, .10], 7, 'screen')
        add([w * .28, h * .80, d / 2 + .09], [.20, .20, .12], STATUS_COLORS[e['status']], 5, 'status')
        add([-w * .30, h * .77, d / 2 + .06], [w * .14, .10, .08], c, 5, 'line-light')
        for i, x in enumerate([-w * .36, w * .36]):
            add([x, .16, 0], [.30, .32, d * .80], darker(c, .45), 3, 'foot-%d' % i)
        for i in range(4):
            add([-w / 2 - .025, h * (.25 + i * .10), 0], [.05, .055, d * .55], darker(c, .30), 3, 'vent-%d' % i)
    elif t == 'conveyor':
        add([0, h, 0], [w, .18, d], [0.07, .09, .11], 6, 'belt')
        for side in [-1, 1]:
            add([0, h + .18, side * d / 2], [w, .22, .10], c, 3, 'rail-%d' % side)
        legs = max(2, int(w / 3.0) + 1)
        for i in range(legs):
            x = -w / 2 + .35 + (w - .7) * i / max(1, legs - 1)
            for side in [-1, 1]:
                add([x, h / 2, side * d * .36], [.16, h, .16], darker(c), 3, 'leg-%d-%d' % (i, side))
        rollers = max(2, int(w / .9))
        for i in range(rollers):
            x = -w / 2 + (i + .5) * w / rollers
            add([x, h + .105, 0], [.08, .08, d * .90], [.26, .30, .34], 3, 'roller-%d' % i)
    elif t == 'robot':
        add([0, .18, 0], [1.45, .36, 1.45], darker(c, .48), 3, 'base')
        add([0, .86, 0], [.72, 1.05, .72], c, 3, 'pedestal')
        moving = []
        moving.append(part_local(e, [0, 1.55, 0], [.78, .66, .78], darker(c, .72), 3, 'shoulder'))
        moving.append(part_local(e, [0, 2.35, 0], [.46, 1.50, .50], c, 3, 'lower-arm'))
        moving.append(part_local(e, [.68, 3.15, 0], [1.70, .40, .46], c, 3, 'upper-arm'))
        moving.append(part_local(e, [1.52, 2.92, 0], [.36, .68, .40], darker(c, .55), 3, 'wrist'))
        moving.append(part_local(e, [1.52, 2.56, 0], [.72, .14, .55], [.15, .18, .20], 3, 'gripper'))
        pivot = local(e, [0, 1.55, 0])
        for p in moving:
            p['motion'] = {'type': 'swing', 'pivot': pivot, 'amplitude': .52,
                           'speed': .85, 'phase': (sum(ord(x) for x in e['id']) % 17) / 17 * 6.283}
        out.extend(moving)
        add([0, 1.47, .44], [.16, .16, .12], STATUS_COLORS[e['status']], 5, 'status')
    elif t == 'agv':
        add([0, .43, 0], [w, .58, d], c, 3, 'chassis')
        add([0, .82, 0], [w * .80, .20, d * .78], [.12, .20, .30] if e.get('payload') else darker(c, .75), 4 if e.get('payload') else 3, 'payload')
        for i, x in enumerate([-w * .34, w * .34]):
            for j, z in enumerate([-d * .47, d * .47]):
                add([x, .23, z], [.42, .42, .20], [.035, .04, .05], 6, 'wheel-%d-%d' % (i, j))
        add([w * .36, .78, 0], [.16, .14, .16], STATUS_COLORS[e['status']], 5, 'status')
    elif t == 'rack':
        levels = e.get('levels', 4)
        for i, x in enumerate([-w / 2, w / 2]):
            for j, z in enumerate([-d / 2, d / 2]):
                add([x, h / 2, z], [.16, h, .16], c, 3, 'upright-%d-%d' % (i, j))
        for k in range(levels):
            y = .35 + (h - .55) * k / max(1, levels - 1)
            add([0, y, 0], [w, .12, d], darker(c, .72), 3, 'shelf-%d' % k)
            for j in range(3):
                x = -w * .32 + j * w * .32
                add([x, y + .40, 0], [w * .25, .68, d * .74],
                    [[.60, .38, .15], [.18, .38, .54], [.40, .43, .46]][(j + k) % 3], 2,
                    'bin-%d-%d' % (k, j))
    elif t == 'tank':
        add([0, h / 2, 0], [w, h, d], c, 3)
        add([0, h + .12, 0], [w * 1.05, .24, d * 1.05], darker(c, .65), 3, 'rim')
        add([0, h + .48, 0], [w * .32, .55, d * .32], darker(c, .80), 3, 'neck')
        add([w / 2 + .30, h * .30, 0], [.60, .26, .26], darker(c, .70), 3, 'outlet')
        add([0, h * .64, d / 2 + .05], [w * .52, .12, .08], STATUS_COLORS[e['status']], 5, 'level')
    elif t == 'solar_panel':
        add([0, h / 2, 0], [.20, h, .20], [.30, .34, .38], 3, 'stand')
        add([0, h, 0], [w, .14, d], c, 4, 'panel')
        add([0, h - .10, 0], [w * .88, .10, .16], [.30, .34, .38], 3, 'brace')
    elif t == 'building':
        add([0, h / 2, 0], [w, h, d], c, 3)
        add([0, h + .16, 0], [w * 1.03, .32, d * 1.03], darker(c, .62), 2, 'roof')
        add([0, h * .24, d / 2 + .06], [w * .16, h * .48, .12], darker(c, .35), 6, 'door')
        for i in range(5):
            x = -w * .38 + i * w * .19
            add([x, h * .68, d / 2 + .055], [w * .11, h * .16, .10], [.08, .25, .36], 5, 'window-%d' % i)
        add([0, h * .93, d / 2 + .06], [w * .55, .16, .10], [.10, .58, .75], 5, 'sign')
    elif t == 'light_mast':
        add([0, h / 2, 0], [w, h, d], c, 1)
        add([0, h + .18, 0], [w * 4, .36, d * 4], c, 1, 'lamp')
    elif t == 'pipe':
        add([0, h / 2, 0], [w, d, d], c, 3)
    elif t == 'gate':
        for side in [-1, 1]:
            add([side * w / 2, h / 2, 0], [d, h, d], c, 3, 'column-%d' % side)
        add([0, h, 0], [w + d, d, d], c, 3, 'beam')
        add([0, h - .65, d / 2 + .06], [w * .50, .48, .10], [.06, .36, .55], 5, 'sign')
    if e.get('route'):
        for p in out:
            p['motion'] = {'type': 'route', 'route': e['route'], 'offset': e.get('offset', 0)}
    return out


def segment_box(route_id, a, b, width, col, index):
    dx, dz = b[0] - a[0], b[2] - a[2]
    length = math.hypot(dx, dz)
    return {
        'pos': [(a[0] + b[0]) / 2, .035, (a[2] + b[2]) / 2],
        'size': [length, .055, width], 'rotY': math.atan2(dz, dx),
        'color': col, 'kind': 5, 'entity': route_id, 'part': 'route-%d' % index,
    }


def validate(spec):
    keys(spec, TOP_KEYS, 'scene')
    if spec.get('schema') != SCHEMA:
        fail('schema 必须等于 ' + SCHEMA)
    text(spec.get('title'), 'title', limit=80)
    text(spec.get('subtitle'), 'subtitle', required=False, limit=240)
    text(spec.get('request'), 'request', required=False, limit=1000)
    if not isinstance(spec.get('entities'), list) or not spec['entities']:
        fail('entities 必须是非空数组')
    if len(spec['entities']) > 500:
        fail('entities 超过 500；请先合并或拆分场景')
    ids = set()
    for i, e in enumerate(spec['entities']):
        where = 'entities[%d]' % i
        keys(e, ENTITY_KEYS, where)
        e['id'] = ident(e.get('id'), where + '.id')
        if e['id'] in ids:
            fail('重复实体 id：' + e['id'])
        ids.add(e['id'])
        if e.get('type') not in ENTITY_TYPES:
            fail('%s.type 非法：%r' % (where, e.get('type')))
        e['name'] = text(e.get('name', e['id']), where + '.name', limit=100)
        e['at'] = vec(e.get('at', [0, 0, 0]), 3, where + '.at', -1000, 1000)
        e['size'] = vec(e.get('size', DEFAULT_SIZE[e['type']]), 3, where + '.size', .02, 500)
        e['rotY'] = float(e.get('rotY', 0))
        if not math.isfinite(e['rotY']) or abs(e['rotY']) > 100:
            fail(where + '.rotY 非有限或过大')
        e['color'] = color(e.get('color'), where + '.color', [.32, .44, .54])
        if e.get('status', 'running') not in STATUS_COLORS:
            fail(where + '.status 非法')
        e['status'] = e.get('status', 'running')
        text(e.get('description'), where + '.description', required=False, limit=1000)
        if 'metrics' in e and not isinstance(e['metrics'], dict):
            fail(where + '.metrics 必须是对象')
        if 'levels' in e and (not isinstance(e['levels'], int) or not 1 <= e['levels'] <= 12):
            fail(where + '.levels 必须是 1–12 的整数')
        if 'offset' in e:
            e['offset'] = vec([e['offset']], 1, where + '.offset', 0, 1)[0]
    routes = spec.get('routes', [])
    if not isinstance(routes, list):
        fail('routes 必须是数组')
    route_ids = set()
    for i, r in enumerate(routes):
        where = 'routes[%d]' % i
        keys(r, ROUTE_KEYS, where)
        r['id'] = ident(r.get('id'), where + '.id')
        if r['id'] in route_ids:
            fail('重复路线 id：' + r['id'])
        route_ids.add(r['id'])
        if not isinstance(r.get('points'), list) or len(r['points']) < 2:
            fail(where + '.points 至少两个点')
        r['points'] = [vec(p, 3, where + '.points', -1000, 1000) for p in r['points']]
        r['speed'] = vec([r.get('speed', 1.5)], 1, where + '.speed', 0, 50)[0]
        r['width'] = vec([r.get('width', .12)], 1, where + '.width', .02, 3)[0]
        r['color'] = color(r.get('color'), where + '.color', [.05, .65, .85])
        r['name'] = text(r.get('name', r['id']), where + '.name', limit=100)
        carriers = r.get('carriers', [])
        if not isinstance(carriers, list):
            fail(where + '.carriers 必须是数组')
        for j, c in enumerate(carriers):
            cw = where + '.carriers[%d]' % j
            keys(c, CARRIER_KEYS, cw)
            c['id'] = ident(c.get('id'), cw + '.id')
            if c.get('type', 'box') not in ('box', 'panel'):
                fail(cw + '.type 只允许 box/panel')
            c['size'] = vec(c.get('size', [1.4, .30, 1.0]), 3, cw + '.size', .02, 20)
            c['color'] = color(c.get('color'), cw + '.color', [.12, .32, .58])
            c['offset'] = vec([c.get('offset', j / max(1, len(carriers)))], 1, cw + '.offset', 0, 1)[0]
    for e in spec['entities']:
        if e.get('route') and e['route'] not in route_ids:
            fail('%s.route 指向不存在的路线 %s' % (e['id'], e['route']))
    if not isinstance(spec.get('labels', []), list):
        fail('labels 必须是数组')
    if not isinstance(spec.get('views', []), list):
        fail('views 必须是数组')
    view_ids = set()
    for i, v in enumerate(spec.get('views', [])):
        if not isinstance(v, dict):
            fail('views[%d] 必须是对象' % i)
        v['id'] = ident(v.get('id'), 'views[%d].id' % i)
        if v['id'] in view_ids:
            fail('重复视角 id：' + v['id'])
        view_ids.add(v['id'])
        v['label'] = text(v.get('label', v['id']), 'views[%d].label' % i, limit=60)
        if 'camera' not in v:
            fail('views[%d] 缺 camera' % i)
    if not isinstance(spec.get('metrics', []), list):
        fail('metrics 必须是数组')
    if not isinstance(spec.get('legend', []), list):
        fail('legend 必须是数组')
    if 'groundSize' in spec:
        spec['groundSize'] = vec([spec['groundSize']], 1, 'groundSize', 10, 2000)[0]
    validate_meta(spec)
    return spec


SPEC_KEYS = {'label', 'value'}
BOM_GROUP_KEYS = {'group', 'en', 'items'}
BOM_ITEM_KEYS = {'code', 'name', 'en', 'spec', 'entity', 'status'}
ZONE_KEYS = {'name', 'note'}
STAGE_KEYS = {'id', 'label', 'en', 'note', 'entities'}
DOSSIER_KEYS = {'code', 'qty', 'step', 'cn', 'en', 'category', 'summary',
                'ratings', 'specs'}
KV_KEYS = {'k', 'v'}


def kv_list(v, where, limit=10):
    """ratings / specs 这类「参数名 → 值」表；保留顺序，供右栏表格直接渲染。"""
    if not isinstance(v, list):
        fail(where + ' 必须是数组')
    if len(v) > limit:
        fail('%s 超过 %d 行' % (where, limit))
    out = []
    for i, row in enumerate(v):
        w = '%s[%d]' % (where, i)
        keys(row, KV_KEYS, w)
        out.append({'k': text(row.get('k'), w + '.k', limit=40),
                    'v': text(row.get('v'), w + '.v', limit=80)})
    return out


def validate_meta(spec):
    """参照级信息架构：规格条 / BOM 清单 / 分区图 / 拆解阶段 / 元件档案。

    全部可选；缺省时页面自动退回「无面板」形态，旧场景 JSON 不受影响。
    跨引用（bom.item.entity / stages[].entities / dossier 键）在此一次性校验，
    避免生成出一个点不中任何物体的死链清单。
    """
    ids = {e['id'] for e in spec['entities']}

    specs = spec.get('specs', [])
    if not isinstance(specs, list):
        fail('specs 必须是数组')
    if len(specs) > 8:
        fail('specs 最多 8 条，否则顶栏会挤成一团')
    for i, row in enumerate(specs):
        w = 'specs[%d]' % i
        keys(row, SPEC_KEYS, w)
        row['label'] = text(row.get('label'), w + '.label', limit=24)
        row['value'] = text(row.get('value'), w + '.value', limit=40)

    bom = spec.get('bom', [])
    if not isinstance(bom, list):
        fail('bom 必须是数组')
    if len(bom) > 12:
        fail('bom 最多 12 组')
    seen_codes = set()
    for gi, g in enumerate(bom):
        w = 'bom[%d]' % gi
        keys(g, BOM_GROUP_KEYS, w)
        g['group'] = text(g.get('group'), w + '.group', limit=40)
        if 'en' in g:
            g['en'] = text(g['en'], w + '.en', limit=60)
        items = g.get('items')
        if not isinstance(items, list) or not items:
            fail(w + '.items 必须是非空数组')
        if len(items) > 80:
            fail('%s.items 超过 80 项' % w)
        for ii, it in enumerate(items):
            iw = '%s.items[%d]' % (w, ii)
            keys(it, BOM_ITEM_KEYS, iw)
            it['name'] = text(it.get('name'), iw + '.name', limit=40)
            it['code'] = text(it.get('code', it['name']), iw + '.code', limit=24)
            for k in ('en', 'spec'):
                if k in it:
                    it[k] = text(it[k], iw + '.' + k, limit=80)
            if 'entity' in it:
                it['entity'] = ident(it['entity'], iw + '.entity')
                if it['entity'] not in ids:
                    fail('%s.entity 指向不存在的实体 %s' % (iw, it['entity']))
            if 'status' in it and it['status'] not in STATUS_COLORS:
                fail(iw + '.status 只允许 ' + '/'.join(sorted(STATUS_COLORS)))
            key = (g['group'], it['code'])
            if key in seen_codes:
                fail('bom 编号重复：%s / %s' % key)
            seen_codes.add(key)

    zones = spec.get('zones', [])
    if not isinstance(zones, list):
        fail('zones 必须是数组')
    if len(zones) > 10:
        fail('zones 最多 10 条')
    for i, z in enumerate(zones):
        w = 'zones[%d]' % i
        keys(z, ZONE_KEYS, w)
        z['name'] = text(z.get('name'), w + '.name', limit=32)
        if 'note' in z:
            z['note'] = text(z['note'], w + '.note', limit=80)

    stages = spec.get('stages', [])
    if not isinstance(stages, list):
        fail('stages 必须是数组')
    if len(stages) > 12:
        fail('stages 最多 12 段')
    stage_ids = set()
    for i, s in enumerate(stages):
        w = 'stages[%d]' % i
        keys(s, STAGE_KEYS, w)
        s['id'] = ident(s.get('id'), w + '.id')
        if s['id'] in stage_ids:
            fail('重复阶段 id：' + s['id'])
        stage_ids.add(s['id'])
        s['label'] = text(s.get('label'), w + '.label', limit=32)
        for k in ('en', 'note'):
            if k in s:
                s[k] = text(s[k], w + '.' + k, limit=80)
        ents = s.get('entities', [])
        if not isinstance(ents, list):
            fail(w + '.entities 必须是数组')
        for j, eid in enumerate(ents):
            ident(eid, '%s.entities[%d]' % (w, j))
            if eid not in ids:
                fail('%s.entities[%d] 指向不存在的实体 %s' % (w, j, eid))

    dossier = spec.get('dossier', {})
    if not isinstance(dossier, dict):
        fail('dossier 必须是对象')
    if len(dossier) > 200:
        fail('dossier 最多 200 条')
    for eid, d in dossier.items():
        w = 'dossier.' + eid
        ident(eid, w)
        if eid not in ids:
            fail('%s 指向不存在的实体' % w)
        keys(d, DOSSIER_KEYS, w)
        for k in ('code', 'step', 'cn', 'en', 'category'):
            if k in d:
                d[k] = text(d[k], w + '.' + k, limit=48)
        if 'qty' in d:
            q = d['qty']
            if isinstance(q, bool) or not isinstance(q, (int, float, str)):
                fail(w + '.qty 必须是数字或字符串')
            d['qty'] = text(str(int(q)) if isinstance(q, (int, float)) else q, w + '.qty', limit=16)
        if 'summary' in d:
            d['summary'] = text(d['summary'], w + '.summary', limit=400)
        for k in ('ratings', 'specs'):
            if k in d:
                d[k] = kv_list(d[k], w + '.' + k)


def compile_spec(source):
    spec = validate(copy.deepcopy(source))
    objects = []
    for e in spec['entities']:
        objects.extend(expand_entity(e))
    for r in spec.get('routes', []):
        for i in range(len(r['points']) - 1):
            objects.append(segment_box(r['id'], r['points'][i], r['points'][i + 1],
                                       r['width'], r['color'], i))
        for c in r.get('carriers', []):
            p = r['points'][0]
            entity_id = c.get('entity', c['id'])
            obj = {
                'pos': [p[0], p[1] + c['size'][1] / 2, p[2]],
                'size': c['size'], 'rotY': 0, 'color': c['color'],
                'kind': 4 if c.get('type') == 'panel' else 3,
                'entity': entity_id, 'part': 'carrier',
                'motion': {'type': 'route', 'route': r['id'], 'offset': c['offset']},
            }
            objects.append(obj)
    if len(objects) > 4000:
        fail('展开后 primitives=%d 超过 4000，请减少构件细节' % len(objects))
    return {'spec': spec, 'objects': objects}


def to_presets(compiled):
    """场景环境 + views → 现有预设执行器可直接消费的预设列表。"""
    spec = compiled['spec']
    env = copy.deepcopy(spec.get('environment', {}))
    base = dict(env)
    base.update({'id': 'overview', 'label': '全景', 'dim': 'camera',
                 'intent': '场景默认视角',
                 'camera': copy.deepcopy(spec.get('camera', {'eye': [42, 32, 48], 'target': [0, 0, 0], 'fov': 43})),
                 'labels': copy.deepcopy(spec.get('labels', []))})
    views = [base]
    for v in spec.get('views', []):
        p = dict(env)
        p.update({k: copy.deepcopy(val) for k, val in v.items()
                  if k in ('sun', 'sky', 'exposure', 'wet', 'fogDensity', 'ambient', 'camera', 'labels')})
        p.update({'id': v['id'], 'label': v.get('label', v['id']), 'dim': 'camera',
                  'intent': '场景视角', 'labels': copy.deepcopy(v.get('labels', spec.get('labels', [])))})
        views.append(p)
    return views


def load(path):
    with io.open(path, encoding='utf-8') as f:
        try:
            return json.load(f)
        except json.JSONDecodeError as e:
            fail('%s:%d:%d JSON 语法错误：%s' % (path, e.lineno, e.colno, e.msg))


def selftest():
    valid = {
        'schema': SCHEMA, 'title': '测试场景', 'entities': [
            {'id': 'm1', 'type': 'machine', 'at': [0, 0, 0]},
            {'id': 'a1', 'type': 'agv', 'at': [0, 0, 4], 'route': 'r1'},
        ],
        'routes': [{'id': 'r1', 'points': [[0, .5, 4], [5, .5, 4]],
                    'carriers': [{'id': 'c1', 'type': 'panel'}]}],
    }
    bad = []
    def reject(name, mutate):
        s = copy.deepcopy(valid)
        mutate(s)
        try:
            compile_spec(s)
        except SpecError:
            bad.append(name)
        else:
            raise AssertionError('反例未被拒：' + name)
    reject('未知实体类型', lambda s: s['entities'][0].update(type='spaceship'))
    reject('未知实体键', lambda s: s['entities'][0].update(colour=[1, 0, 0]))
    reject('非法颜色', lambda s: s['entities'][0].update(color=[2, 0, 0]))
    reject('重复 id', lambda s: s['entities'][1].update(id='m1'))
    reject('悬空路线', lambda s: s['entities'][1].update(route='none'))
    reject('路线点不足', lambda s: s['routes'][0].update(points=[[0, 0, 0]]))
    reject('不安全标题', lambda s: s.update(title='</script><script>alert(1)</script>'))
    reject('非法尺寸', lambda s: s['entities'][0].update(size=[0, 2, 2]))
    reject('BOM 悬空实体', lambda s: s.update(bom=[{'group': 'g', 'items': [
        {'code': 'X1', 'name': '不存在', 'entity': 'ghost'}]}]))
    reject('BOM 编号重复', lambda s: s.update(bom=[{'group': 'g', 'items': [
        {'code': 'X1', 'name': 'A'}, {'code': 'X1', 'name': 'B'}]}]))
    reject('阶段悬空实体', lambda s: s.update(stages=[{'id': 's1', 'label': '一',
                                                      'entities': ['ghost']}]))
    reject('档案悬空实体', lambda s: s.update(dossier={'ghost': {'cn': '不存在'}}))
    reject('规格条超长字段', lambda s: s.update(specs=[{'label': 'L' * 40, 'value': 'v'}]))
    meta = copy.deepcopy(valid)
    meta.update({
        'specs': [{'label': '额定电压', 'value': '400 V'}],
        'bom': [{'group': '主回路元件', 'items': [
            {'code': 'M1', 'name': '主机', 'entity': 'm1', 'status': 'running'}]}],
        'zones': [{'name': '生产区', 'note': '主体设备'}],
        'stages': [{'id': 's1', 'label': '外壳', 'en': 'SHELL', 'entities': ['m1']}],
        'dossier': {'m1': {'code': 'M1', 'qty': '01', 'step': 'A1', 'cn': '主机',
                           'en': 'MAIN UNIT', 'category': 'CORE',
                           'summary': '一段工程说明。',
                           'ratings': [{'k': '功率', 'v': '30 kW'}],
                           'specs': [{'k': '防护', 'v': 'IP54'}]}},
    })
    compiled = compile_spec(valid)
    assert len(compiled['objects']) > 10
    compile_spec(meta)
    print('[OK] 正例展开 %d primitives；反例 %d/%d 全部被拒；信息架构字段通过'
          % (len(compiled['objects']), len(bad), len(bad)))


def main():
    ap = argparse.ArgumentParser(description='场景 Schema 校验与展开统计')
    ap.add_argument('command', choices=['check', 'show', 'selftest'])
    ap.add_argument('path', nargs='?')
    args = ap.parse_args()
    if args.command == 'selftest':
        selftest()
        return 0
    if not args.path:
        ap.error('check/show 需要 JSON 路径')
    try:
        compiled = compile_spec(load(args.path))
        if args.command == 'show':
            print(json.dumps(compiled, ensure_ascii=False, indent=2))
        else:
            s = compiled['spec']
            print('[OK] %s：实体 %d / 路线 %d / 视角 %d / primitives %d'
                  % (s['title'], len(s['entities']), len(s.get('routes', [])),
                     1 + len(s.get('views', [])), len(compiled['objects'])))
        return 0
    except SpecError as e:
        sys.stderr.write('[FAIL] %s\n' % e)
        return 2


if __name__ == '__main__':
    sys.exit(main())
