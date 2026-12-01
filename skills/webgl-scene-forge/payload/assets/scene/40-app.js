/* ---------------------------------------------------------------
 * 40-app.js — 参数入口、预设、画质档、交互与启动
 * URL 参数白名单见 references/04-运行时API.md
 * ------------------------------------------------------------- */

var QUALITY_TIERS = {
  low: { msaa: 0, shadowSize: 512, dprCap: 1.0 },
  medium: { msaa: 2, shadowSize: 1024, dprCap: 1.25 },
  high: { msaa: 4, shadowSize: 2048, dprCap: 1.5 },
  ultra: { msaa: 4, shadowSize: 2048, dprCap: 2.0 }
};

var DEFAULT_SKY = {
  zenith: [0.055, 0.085, 0.135],
  horizon: [0.95, 0.55, 0.28],
  horizonAway: [0.16, 0.22, 0.30]
};

function parseParams() {
  var q = new URLSearchParams(location.search);
  var get = function (k) { return q.has(k) ? q.get(k) : null; };
  var num = function (k, d) { var v = get(k); return (v !== null && v !== '' && isFinite(+v)) ? +v : d; };
  var vec = function (k, d) {
    var v = get(k);
    if (!v) return d;
    var a = v.split(',').map(Number);
    return (a.length === 3 && a.every(function (x) { return isFinite(x); })) ? a : d;
  };
  return { get: get, num: num, vec: vec };
}

function applyPreset(id, opts) {
  opts = opts || {};
  var list = window.__PRESETS || [];
  var pr = null;
  for (var i = 0; i < list.length; i++) if (list[i].id === id) pr = list[i];
  if (!pr) { window.__forgeErrors.push('unknown preset: ' + id); return false; }
  var P = window.__forgeParams;
  P.preset = pr.id;
  P.sun = {
    dir: (pr.sun && pr.sun.dir ? pr.sun.dir : [0.62, 0.34, -0.71]).slice(),
    color: (pr.sun && pr.sun.color ? pr.sun.color : [1.0, 0.78, 0.55]).slice(),
    intensity: (pr.sun && pr.sun.intensity !== undefined ? pr.sun.intensity : 3.4)
  };
  P.sky = {
    zenith: (pr.sky && pr.sky.zenith ? pr.sky.zenith : DEFAULT_SKY.zenith).slice(),
    horizon: (pr.sky && pr.sky.horizon ? pr.sky.horizon : DEFAULT_SKY.horizon).slice(),
    horizonAway: (pr.sky && pr.sky.horizonAway ? pr.sky.horizonAway : DEFAULT_SKY.horizonAway).slice()
  };
  P.exposure = pr.exposure !== undefined ? pr.exposure : 1.0;
  P.wet = pr.wet !== undefined ? pr.wet : 0.0;
  P.fogDensity = pr.fogDensity !== undefined ? pr.fogDensity : 0.0036;
  P.ambient = pr.ambient !== undefined ? pr.ambient : 1.0;
  P.labelsOn = pr.labels !== undefined ? !!pr.labels.length : false;
  P.labels = (pr.labels || []).slice();
  if (pr.camera) camFromPreset(pr.camera);
  if (!opts.silent) refreshHudButtons();
  return true;
}

/* ---- 交互：轨道相机 ---- */
function bindInput(canvas) {
  var down = false, lx = 0, ly = 0, moved = 0;
  canvas.addEventListener('pointerdown', function (e) {
    down = true; lx = e.clientX; ly = e.clientY; moved = 0;
    canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointerup', function (e) {
    down = false;
    if (moved < 5 && window.__SCENE_DATA) {
      var id = pickEntity(e.clientX, e.clientY);
      if (id) {
        selectEntity(id, true);
        /* 点选属于下一阶段的实体时，顺带推进拆解阶段（参照页的“按序拆解”手感） */
        if (SCENE.stageOf && SCENE.stageOf[id] !== undefined && SCENE.stageOf[id] >= 0) {
          var need = SCENE.stageOf[id] + 1;
          if (need > SCENE.motion.stageTarget) setStage(need);
        }
      }
    }
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!down) return;
    var dx = e.clientX - lx, dy = e.clientY - ly;
    moved += Math.abs(dx) + Math.abs(dy);
    lx = e.clientX; ly = e.clientY;
    CAM.yaw -= dx * 0.0045;
    CAM.pitch = clamp(CAM.pitch + dy * 0.0035, -0.12, 1.35);
    drawScene();
  });
  /* P 键：开/关后处理（不用改 URL 就能对照） */
  window.addEventListener('keydown', function (e) {
    if (!window.__SCENE_DATA) return;
    if (e.code === 'Space') { e.preventDefault(); setPlaying(!SCENE.motion.playing); return; }
    var k = (e.key || '').toLowerCase();
    if (k === 'e') { setExploded(!SCENE.motion.explodeTarget); return; }
    if (k === 'l') { setLabels(document.getElementById('labels').style.display === 'none'); return; }
    if (k === 'f') { setStage((window.__SCENE_DATA.spec.stages || []).length); return; }
    if (k === 'r') { var rb = document.getElementById('motion-reset'); if (rb) rb.click(); return; }
    if (k === 'c') { setCruise(!SCENE.motion.cruise); return; }
    if (k !== 'p') return;
    var P = window.__forgeParams;
    if (!P.postSave) P.postSave = { bloom: 0.85, vignette: 0.55, grain: 0.03, dither: 0.004 };
    if (P.postOn) {
      P.postSave = { bloom: P.bloom, vignette: P.vignette, grain: P.grain, dither: P.dither };
      P.bloom = 0; P.vignette = 0; P.grain = 0; P.dither = 0; P.postOn = false;
    } else {
      P.bloom = P.postSave.bloom; P.vignette = P.postSave.vignette;
      P.grain = P.postSave.grain; P.dither = P.postSave.dither; P.postOn = true;
    }
    drawScene();
    var h = document.getElementById('post-hint');
    if (h) h.textContent = '后处理：' + (P.postOn ? '开' : '关');
  });

  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    CAM.dist = clamp(CAM.dist * (1 + Math.sign(e.deltaY) * 0.08), 6, 220);
    drawScene();
  }, { passive: false });
}

function refreshHudButtons() {
  var host = document.getElementById('hud-presets');
  if (!host) return;
  var list = window.__PRESETS || [];
  if (host.childElementCount !== list.length) {
    host.innerHTML = '';
    for (var i = 0; i < list.length; i++) {
      (function (id) {
        var b = document.createElement('button');
        b.textContent = (window.__PRESETS[i].label || id);
        b.onclick = function () { applyPreset(id); drawScene(); };
        b.setAttribute('data-preset', id);
        host.appendChild(b);
      })(list[i].id);
    }
  }
  var cur = window.__forgeParams.preset;
  for (var j = 0; j < host.childNodes.length; j++) {
    host.childNodes[j].className = host.childNodes[j].getAttribute('data-preset') === cur ? 'on' : '';
  }
}

function boot() {
  var t0 = performance.now();
  var q = parseParams();
  var canvas = document.getElementById('gl');
  var tierName = q.get('q') || 'high';
  var tier = QUALITY_TIERS[tierName] || QUALITY_TIERS.high;

  window.__forgeParams = {
    preset: null, seed: q.num('seed', 4207), wet: 0, exposure: 1,
    fogDensity: 0.0036, ambient: 1.0, labelsOn: false, labels: [],
    sun: { dir: [0.62, 0.34, -0.71], color: [1.0, 0.78, 0.55], intensity: 3.4 },
    sky: { zenith: DEFAULT_SKY.zenith.slice(), horizon: DEFAULT_SKY.horizon.slice(), horizonAway: DEFAULT_SKY.horizonAway.slice() },
    tier: tierName, shot: q.get('shot') !== null, bench: q.get('bench') !== null,
    debug: q.get('debug') === '1', noShadow: q.get('noshadow') === '1',
    /* 后处理默认值：泛光 / 暗角 / 颗粒 / 抖动，URL 可覆盖 */
    bloom: 0.85, bloomThreshold: 0.68, bloomRadius: 1.4,
    vignette: 0.55, grain: 0.030, dither: 0.004
  };
  window.__frames = 0;
  window.__ready = false;
  window.__fatal = null;

  if (q.get('ui') === '0' || q.get('shot') !== null) document.body.classList.add('no-ui');

  try {
    initGL(canvas, tier);
  } catch (e) {
    window.__fatal = String(e && e.message || e);
    window.__forgeErrors.push(window.__fatal);
    var bm = document.getElementById('boot-msg');
    if (bm) bm.textContent = '渲染器初始化失败：' + window.__fatal;
    return;
  }
  resize();
  window.addEventListener('resize', function () { resize(); drawScene(); });

  /* 预设：URL 指定 → 默认第一条 */
  var list = window.__PRESETS || [];
  var want = q.get('preset');
  if (!want || !applyPreset(want, { silent: true })) {
    if (list.length) applyPreset(list[0].id, { silent: true });
  }
  /* URL 覆盖（预设之上的临时覆盖） */
  var P = window.__forgeParams;
  if (q.get('wet') !== null) P.wet = clamp(q.num('wet', P.wet), 0, 1);
  if (q.get('exposure') !== null) P.exposure = q.num('exposure', P.exposure);
  if (q.get('bloom') !== null) P.bloom = clamp(q.num('bloom', P.bloom), 0, 4);
  if (q.get('bloomth') !== null) P.bloomThreshold = clamp(q.num('bloomth', P.bloomThreshold), 0, 2);
  if (q.get('bloomr') !== null) P.bloomRadius = clamp(q.num('bloomr', P.bloomRadius), 0.2, 6);
  if (q.get('vignette') !== null) P.vignette = clamp(q.num('vignette', P.vignette), 0, 1.5);
  if (q.get('grain') !== null) P.grain = clamp(q.num('grain', P.grain), 0, 0.2);
  if (q.get('dither') !== null) P.dither = clamp(q.num('dither', P.dither), 0, 0.05);
  /* ?post=0 一次关掉全部后处理；按 P 键可在页面里切换 */
  P.postOn = q.get('post') !== '0';
  if (!P.postOn) { P.bloom = 0; P.vignette = 0; P.grain = 0; P.dither = 0; }
  var sd = q.vec('sun', null);
  if (sd) P.sun.dir = sd;
  var sc = q.vec('suncol', null);
  if (sc) P.sun.color = sc;
  if (q.get('sunI') !== null) P.sun.intensity = q.num('sunI', P.sun.intensity);
  var camq = q.get('cam');
  if (camq) {
    var a = camq.split(',').map(Number);
    if (a.length >= 3 && a.every(isFinite)) {
      camFromPreset({
        eye: [a[0], a[1], a[2]],
        target: a.length >= 6 ? [a[3], a[4], a[5]] : [0, 1.5, 0],
        fov: a.length >= 7 ? a[6] : undefined
      });
    }
  }
  if (q.get('fov') !== null) { CAM.fov = clamp(q.num('fov', CAM.fov), 18, 100); camUpdate(); }
  if (q.get('labels') === '0') { P.labelsOn = false; }
  if (q.get('labels') === '1') { P.labelsOn = true; }

  if (window.__SCENE_DATA) {
    buildSceneUI();
    SCENE.motion.playing = q.get('play') !== '0' && !P.shot;
    SCENE.motion.time = Math.max(0, q.num('time', 0));
    SCENE.motion.speed = clamp(q.num('speed', 1), 0.05, 20);
    if (q.get('explode') === '1') setExploded(true);
    if (q.get('stage') !== null) setStage(q.num('stage', 0));
    if (q.get('cruise') === '1') setCruise(true);
    if (P.labelsOn) setLabels(true);
    if (q.get('select')) selectEntity(q.get('select'), true);
    if (q.get('single') && entityById(q.get('single'))) detachEntity(q.get('single'));
  }

  bindInput(canvas);
  drawScene();
  refreshHudButtons();

  var boot = document.getElementById('boot');
  if (boot) boot.classList.add('done');
  window.__bootMs = Math.round(performance.now() - t0);
  window.__ready = true;

  if (window.__SCENE_DATA && !P.shot && !P.bench) requestAnimationFrame(motionTick);
  if (P.bench) runBench();
}

/* bench：连续绘制测帧时间（供 G4 使用；预热后取 p99） */
function runBench() {
  var frames = [], n = 0;
  function step() {
    var t = performance.now();
    drawScene();
    frames.push(performance.now() - t);
    n++;
    if (n < 240) requestAnimationFrame(step);
    else {
      var warm = frames.slice(60).sort(function (a, b) { return a - b; });
      window.__bench = {
        n: warm.length,
        avg: +(warm.reduce(function (a, b) { return a + b; }, 0) / warm.length).toFixed(2),
        p99: +warm[Math.floor(warm.length * 0.99)].toFixed(2),
        median: +warm[Math.floor(warm.length * 0.5)].toFixed(2)
      };
    }
  }
  requestAnimationFrame(step);
}

/* 对外 API（预设执行器与门禁都走它） */
window.__forgePost = function (o) {
  var P = window.__forgeParams;
  ['bloom', 'bloomThreshold', 'bloomRadius', 'vignette', 'grain', 'dither'].forEach(function (k) {
    if (o && o[k] !== undefined) P[k] = +o[k];
  });
  if (window.__SCENE && window.__SCENE.gl) drawScene();
  return { bloom: P.bloom, bloomThreshold: P.bloomThreshold, bloomRadius: P.bloomRadius,
           vignette: P.vignette, grain: P.grain, dither: P.dither };
};
window.__forge = {
  presets: function () { return (window.__PRESETS || []).map(function (p) { return p.id; }); },
  setPreset: function (id) { var ok = applyPreset(id); if (ok) drawScene(); return ok; },
  setParam: function (k, v) {
    var P = window.__forgeParams;
    if (k === 'wet' || k === 'exposure' || k === 'fogDensity') { P[k] = v; }
    else if (k === 'sunDir') { P.sun.dir = v; }
    else { window.__forgeErrors.push('unknown param: ' + k); return false; }
    drawScene(); return true;
  },
  setCamera: function (c) { camFromPreset(c); drawScene(); return true; },
  labels: function (on) { window.__forgeParams.labelsOn = !!on; drawScene(); return true; },
  stats: function () { return window.__stats || null; },
  errors: function () { return window.__forgeErrors.slice(); },
  redraw: function () { drawScene(); return window.__stats; },
  entities: function () { return window.__SCENE_DATA ? window.__SCENE_DATA.spec.entities.map(function (e) { return e.id; }) : []; },
  select: function (id, focus) { return selectEntity(id, focus !== false); },
  play: function (on) { return setPlaying(on); },
  time: function (t) { return setMotionTime(t); },
  explode: function (on) { return setExploded(on); },
  pick: function (x, y) { return pickEntity(x, y); },
  entityScreen: function (id) { return entityScreen(id); },
  focus: function (id) { return focusEntity(id); },
  stage: function (n) { return setStage(n); },
  cruise: function (on) { return setCruise(on); },
  label: function (on) { return setLabels(on); },
  detach: function (id) { return detachEntity(id); },
  meta: function () {
    if (!window.__SCENE_DATA) return null;
    var s = window.__SCENE_DATA.spec;
    return { specs: s.specs || [], bom: s.bom || [], zones: s.zones || [],
             stages: s.stages || [], dossier: s.dossier || {} };
  }
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
