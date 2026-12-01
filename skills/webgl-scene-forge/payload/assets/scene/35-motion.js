/* ---------------------------------------------------------------
 * 35-motion.js — 通用场景：确定性动画、语义化分段拆解、实体点选、
 *                组件清单 / 元件档案 / 分区图 / 巡航 / 提示条
 * 时间只由 motion.time 驱动；?time=8&play=0 可复现同一帧。
 * ------------------------------------------------------------- */

var STATUS_CN = { running: '运行中', idle: '待机', warning: '告警', error: '故障', offline: '离线' };

function initMotion() {
  var data = window.__SCENE_DATA;
  var spec = data.spec;
  var routes = {};
  (spec.routes || []).forEach(function (r) {
    var seg = [], total = 0;
    for (var i = 0; i < r.points.length - 1; i++) {
      var a = r.points[i], b = r.points[i + 1];
      var len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      seg.push({ a: a, b: b, len: len, from: total }); total += len;
    }
    routes[r.id] = { def: r, seg: seg, total: Math.max(total, 0.0001) };
  });
  var entities = {};
  spec.entities.forEach(function (e) { entities[e.id] = e; });
  /* 实体 → 拆解阶段序号；未列入任何阶段的实体为 -1（整线拆解时才动） */
  var stageOf = {};
  (spec.stages || []).forEach(function (st, i) {
    (st.entities || []).forEach(function (id) { if (stageOf[id] === undefined) stageOf[id] = i; });
  });
  SCENE.routes = routes; SCENE.entities = entities; SCENE.stageOf = stageOf;
  SCENE.motion = {
    time: 0, playing: true, speed: 1, explode: 0, explodeTarget: 0,
    stage: 0, stageTarget: 0, single: null, cruise: false, last: 0
  };
  SCENE.objects.forEach(function (o) {
    o.basePos = o.pos.slice(); o.baseRotY = o.rotY || 0; o.baseRotZ = o.rotZ || 0;
    o._pos = o.pos.slice(); o._rotY = o.rotY || 0;
  });
}

function routeSample(route, distance) {
  var d = ((distance % route.total) + route.total) % route.total;
  var seg = route.seg[route.seg.length - 1];
  for (var i = 0; i < route.seg.length; i++) {
    if (d <= route.seg[i].from + route.seg[i].len) { seg = route.seg[i]; break; }
  }
  var t = clamp((d - seg.from) / Math.max(seg.len, 0.0001), 0, 1);
  return {
    pos: [seg.a[0] + (seg.b[0] - seg.a[0]) * t,
          seg.a[1] + (seg.b[1] - seg.a[1]) * t,
          seg.a[2] + (seg.b[2] - seg.a[2]) * t],
    yaw: Math.atan2(seg.b[2] - seg.a[2], seg.b[0] - seg.a[0])
  };
}

function explosionFor(o) {
  var e = SCENE.entities[o.entity];
  if (!e) return 0;
  var part = o.part || '';
  if (e.type === 'machine') {
    if (part === 'cap') return 3.2;
    if (part === 'screen' || part.indexOf('light') >= 0) return 2.0;
    if (part.indexOf('vent') >= 0) return 1.5;
    return 0.9;
  }
  if (e.type === 'robot') return part === 'base' ? 0.25 : 2.2;
  if (e.type === 'building') return part === 'roof' ? 3.6 : 0.22;
  if (e.type === 'rack') return 1.1;
  if (e.type === 'tank') return 1.4;
  return 0.42;
}

/* 某一物件的分离进度：整线拆解与分段拆解取较大者，单件拆解强制 1。 */
function detachFactor(o) {
  var m = SCENE.motion;
  if (m.single && m.single === o.entity) return 1;
  var k = m.explode;
  var st = SCENE.stageOf[o.entity];
  if (st !== undefined && st >= 0) {
    var s = clamp(m.stage - st, 0, 1);
    if (s > k) k = s;
  }
  return k;
}

function updateMotion() {
  var m = SCENE.motion, mesh = SCENE.cube;
  if (!m || !mesh || !mesh.off) return;
  if (Math.abs(m.explode - m.explodeTarget) > 0.0005) {
    m.explode += (m.explodeTarget - m.explode) * 0.12;
  } else m.explode = m.explodeTarget;
  if (Math.abs(m.stage - m.stageTarget) > 0.0008) {
    m.stage += (m.stageTarget - m.stage) * 0.14;
  } else m.stage = m.stageTarget;
  for (var i = 0; i < SCENE.objects.length; i++) {
    var o = SCENE.objects[i];
    var x = o.basePos[0], y = o.basePos[1], z = o.basePos[2];
    var ry = o.baseRotY, rz = o.baseRotZ;
    var mo = o.motion;
    if (mo && mo.type === 'route' && SCENE.routes[mo.route]) {
      var route = SCENE.routes[mo.route], first = route.def.points[0];
      var sample = routeSample(route, m.time * route.def.speed + (mo.offset || 0) * route.total);
      x = sample.pos[0] + o.basePos[0] - first[0];
      y = sample.pos[1] + o.basePos[1] - first[1];
      z = sample.pos[2] + o.basePos[2] - first[2];
      ry = o.baseRotY + sample.yaw;
    } else if (mo && mo.type === 'swing') {
      var angle = Math.sin(m.time * mo.speed + mo.phase) * mo.amplitude;
      var dx = x - mo.pivot[0], dy = y - mo.pivot[1];
      var cs = Math.cos(angle), sn = Math.sin(angle);
      x = mo.pivot[0] + dx * cs - dy * sn;
      y = mo.pivot[1] + dx * sn + dy * cs;
      rz += angle;
    }
    var k = detachFactor(o);
    if (k > 0.0005) {
      y += explosionFor(o) * k;
      x += x * 0.055 * k; z += z * 0.055 * k;
    }
    o._pos = [x, y, z]; o._rotY = ry;
    mesh.off[i * 3] = x; mesh.off[i * 3 + 1] = y; mesh.off[i * 3 + 2] = z;
    mesh.rot[i] = ry; mesh.rotZ[i] = rz;
    /* 状态灯呼吸：kind 5 是自发光件，用固定相位的正弦调制，冻结时间后依然确定 */
    if (o.kind === 5 && mesh.col0 && mesh.col) {
      var pulse = 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(m.time * 1.9 + (i % 17) * 0.37));
      mesh.col[i * 3] = mesh.col0[i * 3] * pulse;
      mesh.col[i * 3 + 1] = mesh.col0[i * 3 + 1] * pulse;
      mesh.col[i * 3 + 2] = mesh.col0[i * 3 + 2] * pulse;
    }
  }
  var gl = SCENE.gl;
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf[2]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.off);
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf[4]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.rot);
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf[7]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.rotZ);
  if (mesh.col) { gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf[5]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.col); }
  updateSceneMetrics();
  updateStageUI();
}

function motionTick(now) {
  var m = SCENE.motion;
  if (!m) return;
  var dt = m.last ? Math.min((now - m.last) / 1000, 0.08) : 0;
  m.last = now;
  if (m.playing) m.time += dt * m.speed;
  if (m.cruise) { CAM.yaw += dt * 0.10; camUpdate(); }
  drawScene();
  requestAnimationFrame(motionTick);
}

function toast(msg) {
  var el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(function () { el.classList.remove('show'); }, 2400);
}

function setPlaying(on) {
  if (!SCENE.motion) return false;
  SCENE.motion.playing = !!on;
  var b = document.getElementById('motion-play');
  if (b) b.textContent = SCENE.motion.playing ? '暂停动画' : '继续动画';
  drawScene(); return SCENE.motion.playing;
}

function setMotionTime(t) {
  if (!SCENE.motion || !isFinite(+t)) return false;
  SCENE.motion.time = Math.max(0, +t); drawScene(); return SCENE.motion.time;
}

function setExploded(on) {
  if (!SCENE.motion) return false;
  SCENE.motion.explodeTarget = on ? 1 : 0;
  if (on) SCENE.motion.single = null;
  /* 截图模式不做过渡，避免时间之外的视觉不确定性 */
  if (window.__forgeParams && window.__forgeParams.shot) SCENE.motion.explode = SCENE.motion.explodeTarget;
  var label = document.getElementById('act-explode');
  if (label) label.classList.toggle('on', !!on);
  var b = document.getElementById('motion-explode');
  if (b) b.textContent = on ? '复原装配' : '整线拆解';
  if (on) toast('正在整线拆解 · 全部部件同步分离');
  updateStageUI(); drawScene(); return true;
}

/* 语义化分段拆解：n=0 表示完全装配，n=k 表示第 1..k 阶段已分离。 */
function setStage(n) {
  var spec = window.__SCENE_DATA.spec;
  var count = (spec.stages || []).length;
  if (!count) return false;
  var v = Math.max(0, Math.min(count, Math.round(+n)));
  SCENE.motion.stageTarget = v;
  SCENE.motion.explodeTarget = 0;
  if (window.__forgeParams && window.__forgeParams.shot) SCENE.motion.stage = v;
  if (v === 0) toast('装配体已同步 · ASSEMBLY 100%');
  else {
    var st = spec.stages[v - 1];
    toast('正在按「' + spec.stages.slice(0, v).map(function (s) { return s.label; }).join('→') +
          '」顺序拆解 · 当前 ' + st.label);
  }
  updateStageUI(); drawScene(); return v;
}

function setCruise(on) {
  if (!SCENE.motion) return false;
  SCENE.motion.cruise = !!on;
  var b = document.getElementById('act-cruise');
  if (b) b.classList.toggle('on', SCENE.motion.cruise);
  toast(SCENE.motion.cruise ? '自动巡航已启动 · 环绕视角' : '自动巡航已停止');
  return SCENE.motion.cruise;
}

function setLabels(on) {
  on = !!on;
  /* 与渲染循环共用同一开关：只切 DOM 会被 updateLabels() 每帧重置回来 */
  if (window.__forgeParams) window.__forgeParams.labelsOn = on;
  var el = document.getElementById('labels');
  if (el) el.style.display = on ? '' : 'none';
  var b = document.getElementById('act-labels');
  if (b) b.classList.toggle('on', on);
  toast(on ? '标注已显示' : '悬浮标注已隐藏');
  return on;
}

function updateStageUI() {
  var spec = window.__SCENE_DATA && window.__SCENE_DATA.spec;
  if (!spec || !spec.stages || !spec.stages.length || !SCENE.motion) return;
  var count = spec.stages.length;
  var cur = Math.round(SCENE.motion.stage);
  var prog = document.getElementById('proto-progress');
  if (prog) prog.textContent = 'STAGE ' + String(cur).padStart(2, '0') + '/' + String(count).padStart(2, '0');
  var wrap = document.getElementById('proto-stages');
  if (!wrap) return;
  var btns = wrap.querySelectorAll('button');
  for (var i = 0; i < btns.length; i++) {
    btns[i].classList.toggle('done', i < cur);
    btns[i].classList.toggle('on', i === cur - 1);
  }
}

function entityById(id) { return SCENE.entities && SCENE.entities[id] ? SCENE.entities[id] : null; }

function focusEntity(id) {
  var e = entityById(id); if (!e) return false;
  CAM.target = [e.at[0], e.at[1] + e.size[1] * 0.48, e.at[2]];
  CAM.dist = clamp(Math.max(e.size[0], e.size[1], e.size[2]) * 3.0, 9, 90);
  camUpdate(); drawScene(); return true;
}

function kvRows(host, rows) {
  host.innerHTML = '';
  (rows || []).forEach(function (r) {
    var row = document.createElement('div'), k = document.createElement('span'), v = document.createElement('b');
    row.className = 'metric-row'; k.textContent = r.k; v.textContent = String(r.v);
    row.appendChild(k); row.appendChild(v); host.appendChild(row);
  });
}

function metricRows(obj) {
  return Object.keys(obj || {}).map(function (k) { return { k: k, v: obj[k] }; });
}

function stageIndexOf(entityId) {
  var st = SCENE.stageOf && SCENE.stageOf[entityId];
  return st === undefined ? -1 : st;
}

function selectEntity(id, focus) {
  var e = entityById(id);
  SCENE.selected = e ? id : null;
  var panel = document.getElementById('inspector');
  if (panel) panel.classList.toggle('show', !!e);
  var buttons = document.querySelectorAll('[data-entity]');
  for (var i = 0; i < buttons.length; i++) {
    buttons[i].classList.toggle('on', buttons[i].getAttribute('data-entity') === id);
  }
  if (e && panel) {
    var spec = window.__SCENE_DATA.spec;
    var d = (spec.dossier && spec.dossier[id]) || {};
    var st = stageIndexOf(id);
    var code = d.code || String(id).toUpperCase();
    var qty = d.qty ? 'QTY ' + String(d.qty).padStart(2, '0') : '';
    var step = d.step || (st >= 0 ? 'STEP B' + (st + 1) : '');
    document.getElementById('inspector-eyebrow').textContent =
      (d.category || e.type).toUpperCase() + ' · COMPONENT FILE';
    document.getElementById('inspector-code').textContent = code;
    document.getElementById('inspector-qty').textContent = qty;
    document.getElementById('inspector-step').textContent = step;
    document.getElementById('inspector-name').textContent = d.cn || e.name;
    document.getElementById('inspector-en').textContent = d.en || '';
    document.getElementById('inspector-type').textContent =
      (d.category || e.type) + ' · ' + e.id;
    var status = document.getElementById('inspector-status');
    status.textContent = STATUS_CN[e.status] || e.status;
    status.className = 'status ' + e.status;
    document.getElementById('inspector-desc').textContent =
      d.summary || e.description || '该实体由场景 JSON 生成。';

    var ratings = d.ratings && d.ratings.length ? d.ratings : metricRows(e.metrics);
    var rWrap = document.getElementById('inspector-ratings-wrap');
    document.getElementById('ratings-label').textContent =
      d.ratings && d.ratings.length ? 'KEY RATINGS / 核心参数' : 'RUNTIME METRICS / 运行指标';
    kvRows(document.getElementById('inspector-metrics'), ratings);
    rWrap.classList.toggle('empty', !ratings.length);

    var sWrap = document.getElementById('inspector-specs-wrap');
    kvRows(document.getElementById('inspector-specs'), d.specs || []);
    sWrap.classList.toggle('empty', !(d.specs && d.specs.length));

    var acts = document.getElementById('inspector-actions');
    acts.classList.toggle('show', true);
    document.getElementById('act-detach').textContent =
      SCENE.motion.single === id ? '复位该部件' : '单独拆解';
    document.getElementById('inspector-hint').classList.toggle('show', st >= 0);
    document.getElementById('inspector-hint').textContent = st >= 0
      ? '该部件属于第 ' + (st + 1) + ' 阶段「' + (spec.stages[st] || {}).label + '」，单击 3D 部件可推进拆解序列。'
      : '';
  }
  if (e && focus) focusEntity(id); else drawScene();
  return e ? id : null;
}

function detachEntity(id) {
  if (!SCENE.motion) return false;
  SCENE.motion.single = (SCENE.motion.single === id) ? null : id;
  toast(SCENE.motion.single ? '部件已分离 · 视角已聚焦' : '部件已复位 · 装配状态恢复');
  if (SCENE.motion.single) focusEntity(id); else drawScene();
  selectEntity(id, false);
  return true;
}

/* CPU 射线拾取：实体仍使用箱体，无需 GPU pick pass，也不会增加 draw call。 */
function pickEntity(clientX, clientY) {
  if (!window.__SCENE_DATA) return null;
  var rect = SCENE.canvas.getBoundingClientRect();
  var nx = ((clientX - rect.left) / rect.width) * 2 - 1;
  var ny = 1 - ((clientY - rect.top) / rect.height) * 2;
  var tan = Math.tan(CAM.fov * Math.PI / 360), aspect = rect.width / Math.max(rect.height, 1);
  var dir = vnorm(vadd(CAM.fwd, vadd(vmul(CAM.right, nx * aspect * tan), vmul(CAM.up, ny * tan))));
  var best = null, bestT = 1e9;
  SCENE.objects.forEach(function (o) {
    if (!entityById(o.entity)) return;
    var p = o._pos || o.pos, a = -(o._rotY || o.rotY || 0);
    var cs = Math.cos(a), sn = Math.sin(a);
    var ox = CAM.eye[0] - p[0], oz = CAM.eye[2] - p[2];
    var ro = [ox * cs - oz * sn, CAM.eye[1] - p[1], ox * sn + oz * cs];
    var rd = [dir[0] * cs - dir[2] * sn, dir[1], dir[0] * sn + dir[2] * cs];
    var lo = -1e9, hi = 1e9;
    for (var k = 0; k < 3; k++) {
      var half = o.size[k] * 0.5;
      if (Math.abs(rd[k]) < 1e-7) { if (ro[k] < -half || ro[k] > half) return; }
      else {
        var t1 = (-half - ro[k]) / rd[k], t2 = (half - ro[k]) / rd[k];
        if (t1 > t2) { var tmp = t1; t1 = t2; t2 = tmp; }
        lo = Math.max(lo, t1); hi = Math.min(hi, t2); if (lo > hi) return;
      }
    }
    var t = lo >= 0 ? lo : hi;
    if (t > 0 && t < bestT) { bestT = t; best = o.entity; }
  });
  return best;
}

function entityScreen(id) {
  var e = entityById(id); if (!e) return null;
  var rect = SCENE.canvas.getBoundingClientRect();
  var proj = m4perspective(CAM.fov * Math.PI / 180, rect.width / Math.max(rect.height, 1), 0.35, 900);
  var view = m4lookAt(CAM.eye, CAM.target, [0, 1, 0]);
  var clip = projectPoint(m4mul(proj, view), [e.at[0], e.at[1] + e.size[1] * 0.55, e.at[2]]);
  if (clip[3] <= 0) return null;
  return { x: rect.left + (clip[0] / clip[3] * 0.5 + 0.5) * rect.width,
           y: rect.top + (0.5 - clip[1] / clip[3] * 0.5) * rect.height };
}

function updateSceneMetrics() {
  var data = window.__SCENE_DATA;
  if (!data || !SCENE.motion) return;
  (data.spec.metrics || []).forEach(function (metric) {
    var el = document.querySelector('[data-metric="' + metric.id + '"]'); if (!el) return;
    var value = metric.value;
    if (metric.rate) value += SCENE.motion.time * metric.rate;
    if (metric.wave) value += Math.sin(SCENE.motion.time * (metric.frequency || 0.2)) * metric.wave;
    var digits = metric.decimals === undefined ? 0 : metric.decimals;
    el.textContent = Number(value).toFixed(digits) + (metric.unit || '');
  });
}

function buildSpecStrip(spec) {
  var host = document.getElementById('spec-strip');
  if (!host || !(spec.specs || []).length) return;
  spec.specs.forEach(function (s) {
    var el = document.createElement('span'), b = document.createElement('b');
    el.className = 'spec'; el.textContent = s.label; b.textContent = s.value;
    el.appendChild(b); host.appendChild(el);
  });
}

function buildNav(spec) {
  var nav = document.getElementById('scene-nav');
  if (!nav) return;
  if ((spec.bom || []).length) {
    spec.bom.forEach(function (g) {
      var head = document.createElement('div');
      head.className = 'nav-group';
      head.textContent = g.group;
      if (g.en) {
        var em = document.createElement('em'); em.textContent = g.en; head.appendChild(em);
      }
      nav.appendChild(head);
      (g.items || []).forEach(function (it) {
        var e = it.entity ? entityById(it.entity) : null;
        var b = document.createElement('button');
        b.setAttribute('data-entity', it.entity || '');
        b.title = [it.code, it.name || (e && e.name), it.spec].filter(Boolean).join(' · ');
        if (it.code) {
          var code = document.createElement('span'); code.className = 'code'; code.textContent = it.code;
          b.appendChild(code);
        }
        b.appendChild(document.createTextNode(it.name || (e && e.name) || '—'));
        var st = it.status || (e && e.status);
        if (st) {
          var dot = document.createElement('i'); dot.className = 'dot ' + st;
          dot.title = STATUS_CN[st] || st; b.appendChild(dot);
        }
        b.onclick = function () { if (it.entity) selectEntity(it.entity, true); };
        nav.appendChild(b);
      });
    });
    return;
  }
  spec.entities.forEach(function (e) {
    if (['conveyor', 'pipe', 'gate', 'box', 'container', 'light_mast', 'solar_panel'].indexOf(e.type) >= 0) return;
    var b = document.createElement('button'); b.textContent = e.name; b.setAttribute('data-entity', e.id);
    b.onclick = function () { selectEntity(e.id, true); }; nav.appendChild(b);
  });
}

function buildZoneMap(spec) {
  var host = document.getElementById('zone-map');
  if (!host || !(spec.zones || []).length) return;
  spec.zones.forEach(function (z) {
    var row = document.createElement('div'), name = document.createElement('span'), note = document.createElement('i');
    row.className = 'zone'; name.textContent = z.name; note.textContent = z.note || '';
    row.appendChild(name); row.appendChild(note); host.appendChild(row);
  });
}

function buildStages(spec) {
  var host = document.getElementById('proto-stages');
  if (!host) return;
  var stages = spec.stages || [];
  if (!stages.length) {
    var p = document.getElementById('protocol');
    if (p) p.style.display = 'none';
    return;
  }
  var count = document.getElementById('proto-count');
  if (count) count.textContent = stages.length + '-STEP DISASSEMBLY PROTOCOL';
  stages.forEach(function (st, i) {
    var b = document.createElement('button');
    b.textContent = st.label;
    if (st.en) {
      var small = document.createElement('small'); small.textContent = st.en; b.appendChild(small);
    }
    b.title = st.note || '';
    b.onclick = function () { setStage(SCENE.motion.stageTarget === i + 1 ? i : i + 1); };
    host.appendChild(b);
  });
  updateStageUI();
}

function buildSceneUI() {
  var data = window.__SCENE_DATA; if (!data) return;
  document.body.classList.add('has-scene');
  var spec = data.spec;
  var metrics = document.getElementById('metrics');
  (spec.metrics || []).forEach(function (m) {
    var card = document.createElement('div'), label = document.createElement('span'), value = document.createElement('b');
    card.className = 'metric-card'; label.textContent = m.label || m.id;
    value.setAttribute('data-metric', m.id); card.appendChild(label); card.appendChild(value); metrics.appendChild(card);
  });
  buildSpecStrip(spec);
  buildNav(spec);
  buildZoneMap(spec);
  buildStages(spec);

  document.getElementById('motion-play').onclick = function () { setPlaying(!SCENE.motion.playing); };
  document.getElementById('motion-explode').onclick = function () { setExploded(!SCENE.motion.explodeTarget); };
  document.getElementById('motion-reset').onclick = function () {
    SCENE.motion.single = null; SCENE.motion.stageTarget = 0; SCENE.motion.stage = 0;
    setExploded(false); setCruise(false); selectEntity(null, false); applyPreset('overview');
    toast('场景已复位 · 恢复完整装配状态'); drawScene();
  };
  document.getElementById('inspector-close').onclick = function () { selectEntity(null, false); };
  document.getElementById('act-focus').onclick = function () {
    if (SCENE.selected) focusEntity(SCENE.selected);
  };
  document.getElementById('act-detach').onclick = function () {
    if (SCENE.selected) detachEntity(SCENE.selected);
  };
  document.getElementById('act-explode').onclick = function () { setExploded(!SCENE.motion.explodeTarget); };
  document.getElementById('act-reset').onclick = function () { document.getElementById('motion-reset').click(); };
  document.getElementById('act-labels').onclick = function () {
    setLabels(document.getElementById('labels').style.display === 'none');
  };
  document.getElementById('act-cruise').onclick = function () { setCruise(!SCENE.motion.cruise); };
  updateSceneMetrics();
}
