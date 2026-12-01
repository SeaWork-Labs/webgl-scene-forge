/* ---------------------------------------------------------------
 * 30-scene.js — 渲染器装配：实例化几何 / 阴影 / 相机 / 绘制循环
 * 零依赖，只用 WebGL2 与自带数学库
 * ------------------------------------------------------------- */

var SCENE = {
  gl: null, canvas: null, W: 1, H: 1, dpr: 1,
  progs: {}, cube: null, ground: null, shadow: null,
  objects: [], labels: [], drawCalls: 0, tris: 0, frames: 0,
  quality: { msaa: 4, shadowSize: 2048, dprCap: 1.5, groundSize: 260 }
};

function glCompile(gl, type, src) {
  var s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    var log = gl.getShaderInfoLog(s) || '';
    window.__forgeErrors.push('shader: ' + log.slice(0, 400));
    throw new Error('shader compile failed: ' + log.slice(0, 200));
  }
  return s;
}

function glProgram(gl, vs, fs) {
  var p = gl.createProgram();
  var v = glCompile(gl, gl.VERTEX_SHADER, vs);
  var f = glCompile(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(p, v); gl.attachShader(p, f);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    var log = gl.getProgramInfoLog(p) || '';
    window.__forgeErrors.push('link: ' + log.slice(0, 400));
    throw new Error('program link failed: ' + log.slice(0, 200));
  }
  gl.deleteShader(v); gl.deleteShader(f);
  return p;
}

/* 单位立方体：24 顶点 / 36 索引，逐面法线（逆时针朝外，配 cullFace BACK） */
var CUBE_FACES = [
  { n: [0, 0, 1],  c: [[-0.5, -0.5, 0.5],  [0.5, -0.5, 0.5],  [0.5, 0.5, 0.5],  [-0.5, 0.5, 0.5]] },
  { n: [0, 0, -1], c: [[0.5, -0.5, -0.5],  [-0.5, -0.5, -0.5],[-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]] },
  { n: [1, 0, 0],  c: [[0.5, -0.5, 0.5],   [0.5, -0.5, -0.5], [0.5, 0.5, -0.5],  [0.5, 0.5, 0.5]] },
  { n: [-1, 0, 0], c: [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5],  [-0.5, 0.5, -0.5]] },
  { n: [0, 1, 0],  c: [[-0.5, 0.5, 0.5],   [0.5, 0.5, 0.5],   [0.5, 0.5, -0.5],  [-0.5, 0.5, -0.5]] },
  { n: [0, -1, 0], c: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5],  [-0.5, -0.5, 0.5]] }
];

function makeCube(gl) {
  var P = [], N = [], I = [];
  for (var f = 0; f < CUBE_FACES.length; f++) {
    var face = CUBE_FACES[f];
    for (var c = 0; c < 4; c++) {
      P.push(face.c[c][0], face.c[c][1], face.c[c][2]);
      N.push(face.n[0], face.n[1], face.n[2]);
    }
    var b = f * 4;
    I.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  var vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  var pb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, pb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(P), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  var nb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, nb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(N), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
  var ib = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(I), gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { vao: vao, count: I.length, instances: 0, buf: {} };
}

function makeGround(gl) {
  var vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  var b = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  var i = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i);
  /* 绕序必须让法线朝 +Y（从上方看是逆时针），否则会被 BACK 剔除掉、地面整块消失 */
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 2, 1, 0, 3, 2]), gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { vao: vao, count: 6 };
}

/* 场景内容生成：同一 seed 必得同一布局 */
function buildObjects(seed) {
  var rng = makeRng(seed || 4207);
  var out = [];
  var palette = [
    [0.62, 0.18, 0.15], [0.16, 0.34, 0.52], [0.20, 0.42, 0.30],
    [0.68, 0.38, 0.12], [0.42, 0.44, 0.46], [0.55, 0.52, 0.26]
  ];
  /* 集装箱：两排，带堆叠 */
  for (var row = 0; row < 2; row++) {
    var z = row === 0 ? -13 : 11;
    var x0 = -26;
    for (var i = 0; i < 8; i++) {
      if (rng() < 0.16) continue;
      var w = 12.2, h = 2.6 + rng() * 0.06, d = 2.44;
      var cx = x0 + i * 6.6 + (rng() - 0.5) * 0.5;
      var cz = z + (rng() - 0.5) * 1.1;
      var col = palette[(rng() * palette.length) | 0];
      var stack = rng() < 0.34 ? 1 + ((rng() * 2) | 0) : 0;
      for (var s = 0; s <= stack; s++) {
        out.push({
          pos: [cx, h * 0.5 + s * h, cz],
          size: [w, h, d],
          rotY: (rng() - 0.5) * 0.035,
          color: [col[0] * (0.9 + rng() * 0.2), col[1] * (0.9 + rng() * 0.2), col[2] * (0.9 + rng() * 0.2)],
          kind: 0
        });
      }
    }
  }
  /* 灯杆：竖向细长 + 顶部灯带 */
  var masts = [[-30, -22], [30, -22], [-30, 20], [30, 20], [0, 30]];
  for (var m = 0; m < masts.length; m++) {
    out.push({
      pos: [masts[m][0], 11, masts[m][1]], size: [0.42, 22, 0.42],
      rotY: 0, color: [0.20, 0.22, 0.25], kind: 1
    });
    out.push({
      pos: [masts[m][0], 22.2, masts[m][1]], size: [2.0, 0.55, 2.0],
      rotY: 0.4, color: [0.26, 0.27, 0.30], kind: 1
    });
  }
  /* 挡墙与混凝土块 */
  for (var k = 0; k < 6; k++) {
    out.push({
      pos: [-34 + k * 13 + rng() * 2, 0.55, 24 + rng() * 3],
      size: [5.0, 1.1, 0.9], rotY: (rng() - 0.5) * 0.1,
      color: [0.44, 0.44, 0.43], kind: 2
    });
  }
  /* 仓库体量，给背景一个压住画面的元素 */
  out.push({ pos: [-2, 5, -34], size: [46, 10, 12], rotY: 0.02, color: [0.30, 0.31, 0.33], kind: 0 });
  return out;
}

function uploadInstances(gl, mesh, objs) {
  var n = objs.length;
  /* 关键：实例属性必须记在目标 VAO 上，否则绘制时读不到 → 全部退化到原点 */
  gl.bindVertexArray(mesh.vao);
  var off = new Float32Array(n * 3), siz = new Float32Array(n * 3);
  var rot = new Float32Array(n), col = new Float32Array(n * 3), kind = new Float32Array(n);
  var rotZ = new Float32Array(n);
  for (var i = 0; i < n; i++) {
    var o = objs[i];
    off[i * 3] = o.pos[0]; off[i * 3 + 1] = o.pos[1]; off[i * 3 + 2] = o.pos[2];
    siz[i * 3] = o.size[0]; siz[i * 3 + 1] = o.size[1]; siz[i * 3 + 2] = o.size[2];
    rot[i] = o.rotY || 0;
    rotZ[i] = o.rotZ || 0;
    var lc = toLin(o.color);
    col[i * 3] = lc[0]; col[i * 3 + 1] = lc[1]; col[i * 3 + 2] = lc[2];
    kind[i] = o.kind;
  }
  var specs = [[2, off, 3], [3, siz, 3], [4, rot, 1], [5, col, 3], [6, kind, 1], [7, rotZ, 1]];
  for (var s = 0; s < specs.length; s++) {
    var loc = specs[s][0], data = specs[s][1], sz = specs[s][2];
    var b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(loc, 1);
    mesh.buf[loc] = b;
  }
  mesh.instances = n;
  mesh.off = off; mesh.rot = rot; mesh.rotZ = rotZ;
  /* 保留颜色缓冲，供状态灯呼吸等逐帧改动使用；col0 是未调制的基准色 */
  mesh.col = col; mesh.col0 = col.slice();
  gl.bindVertexArray(null);
}

function initGL(canvas, quality) {
  var gl = canvas.getContext('webgl2', {
    antialias: quality.msaa > 0, alpha: false, depth: true,
    powerPreference: 'high-performance', preserveDrawingBuffer: false
  });
  if (!gl) throw new Error('WebGL2 unavailable');
  SCENE.gl = gl;
  SCENE.canvas = canvas;
  /* 质量档来自 QUALITY_TIERS，缺 groundSize 等场景参数；必须与默认值合并，
     否则 uniform 收到 undefined → 地面四边形退化为零面积、整块不绘制（曾致整屏只有天空） */
  SCENE.quality = { groundSize: 260, msaa: 4, shadowSize: 2048, dprCap: 1.5 };
  if (quality) for (var qk in quality) if (quality[qk] !== undefined) SCENE.quality[qk] = quality[qk];

  SCENE.progs.sky = glProgram(gl, SKY_VS, SKY_FS);
  SCENE.progs.ground = glProgram(gl, GROUND_VS, GROUND_FS);
  SCENE.progs.box = glProgram(gl, BOX_VS, BOX_FS);
  SCENE.progs.depth = glProgram(gl, DEPTH_VS, DEPTH_FS);
  SCENE.progs.bright = glProgram(gl, POST_VS, BRIGHT_FS);
  SCENE.progs.blur = glProgram(gl, POST_VS, BLUR_FS);
  SCENE.progs.composite = glProgram(gl, POST_VS, COMPOSITE_FS);
  SCENE.post = { msaa: false, ok: false, bloomOk: false };
  resizePost(gl, SCENE.post, SCENE.W || 1, SCENE.H || 1,
             Math.min(4, SCENE.quality.msaa || 0));

  SCENE.cube = makeCube(gl);
  SCENE.ground = makeGround(gl);

  /* 阴影深度图 */
  var ss = quality.shadowSize;
  var tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, ss, ss);
  /* 深度纹理不能线性过滤（会变 incomplete，采样恒为 0 → 全屏落影），必须 NEAREST */
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  var fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  var st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  SCENE.shadow = { tex: tex, fbo: fbo, size: ss, ok: st === gl.FRAMEBUFFER_COMPLETE };

  SCENE.objects = window.__SCENE_DATA ? window.__SCENE_DATA.objects : buildObjects(window.__forgeParams.seed);
  SCENE.quality.groundSize = window.__SCENE_DATA ? (window.__SCENE_DATA.spec.groundSize || 180) : 260;
  uploadInstances(gl, SCENE.cube, SCENE.objects);
  if (window.__SCENE_DATA && typeof initMotion === 'function') initMotion();

  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  gl.cullFace(gl.BACK);
  return gl;
}

/* 相机：轨道控制（拖拽旋转 / 滚轮缩放） */
var CAM = {
  target: [0, 3, 0], dist: 42, yaw: -0.55, pitch: 0.22, fov: 46,
  eye: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, -1]
};

function camUpdate() {
  var cp = Math.cos(CAM.pitch), sp = Math.sin(CAM.pitch);
  CAM.eye = [
    CAM.target[0] + CAM.dist * cp * Math.sin(CAM.yaw),
    CAM.target[1] + CAM.dist * sp,
    CAM.target[2] + CAM.dist * cp * Math.cos(CAM.yaw)
  ];
  var f = vnorm(vsub(CAM.target, CAM.eye));
  CAM.fwd = f;
  CAM.right = vnorm(vcross(f, [0, 1, 0]));
  CAM.up = vcross(CAM.right, f);
}

function camFromPreset(cam) {
  if (!cam) return;
  if (cam.eye) {
    CAM.eye = cam.eye.slice();
    var t = cam.target || [0, 1.5, 0];
    CAM.target = t.slice();
    var d = vsub(CAM.eye, CAM.target);
    CAM.dist = Math.sqrt(vdot(d, d));
    CAM.pitch = Math.asin(clamp(vnorm(d)[1], -0.999, 0.999));
    CAM.yaw = Math.atan2(d[0], d[2]);
    if (cam.fov) CAM.fov = cam.fov;
  }
  camUpdate();
}

function lightMatrix() {
  var L = window.__forgeParams.sun.dir;
  var center = [0, 4, -4];
  var eye = vadd(center, vmul(vnorm(L), 150));
  var view = m4lookAt(eye, center, [0, 1, 0]);
  var proj = m4ortho(-70, 70, -70, 70, 1, 320);
  return m4mul(proj, view);
}

function u1f(gl, p, n, v) { var l = gl.getUniformLocation(p, n); if (l) gl.uniform1f(l, v); }
function u2v(gl, p, n, a, b) { var l = gl.getUniformLocation(p, n); if (l) gl.uniform2f(l, a, b); }
function bindTex(gl, p, n, tex, unit) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  var l = gl.getUniformLocation(p, n);
  if (l) gl.uniform1i(l, unit);
}
function u3v(gl, p, n, v) { var l = gl.getUniformLocation(p, n); if (l) gl.uniform3fv(l, v); }
function uM4(gl, p, n, v) { var l = gl.getUniformLocation(p, n); if (l) gl.uniformMatrix4fv(l, false, v); }

/* ===== 后处理资源 =====
   场景先画进离屏缓冲（有 MSAA 时先画进多重采样缓冲再 blit 解析），
   然后走 亮部提取 → 横向模糊 → 纵向模糊 → 合成。 */

function newTex(gl, w, h) {
  var t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

function disposePost(gl, post) {
  if (!post) return;
  ['resolveTex', 'bloomATex', 'bloomBTex', 'msaaColor', 'msaaDepth'].forEach(function (k) {
    if (post[k]) { if (k.indexOf('msaa') === 0) gl.deleteRenderbuffer(post[k]); else gl.deleteTexture(post[k]); post[k] = null; }
  });
  ['resolveFbo', 'bloomAFbo', 'bloomBFbo', 'msaaFbo'].forEach(function (k) {
    if (post[k]) { gl.deleteFramebuffer(post[k]); post[k] = null; }
  });
}

function resizePost(gl, post, W, H, samples) {
  disposePost(gl, post);
  post.w = W; post.h = H;
  post.bw = Math.max(1, W >> 2); post.bh = Math.max(1, H >> 2);

  /* 单采样解析目标 */
  post.resolveTex = newTex(gl, W, H);
  post.resolveFbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, post.resolveFbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, post.resolveTex, 0);
  post.ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

  /* 泛光两张（1/4 分辨率，乒乓） */
  post.bloomATex = newTex(gl, post.bw, post.bh);
  post.bloomAFbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, post.bloomAFbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, post.bloomATex, 0);

  post.bloomBTex = newTex(gl, post.bw, post.bh);
  post.bloomBFbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, post.bloomBFbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, post.bloomBTex, 0);
  post.bloomOk = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

  /* 多重采样场景缓冲（msaa>0 时） */
  post.samples = samples || 0;
  if (post.samples > 0) {
    post.msaaColor = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, post.msaaColor);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, post.samples, gl.RGBA8, W, H);
    post.msaaDepth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, post.msaaDepth);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, post.samples, gl.DEPTH_COMPONENT24, W, H);
    post.msaaFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, post.msaaFbo);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, post.msaaColor);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, post.msaaDepth);
    post.msaaOk = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    /* 多重采样缓冲不可用时退回单采样，页面仍要能出图 */
    if (!post.msaaOk) { gl.deleteFramebuffer(post.msaaFbo); post.msaaFbo = null; }
  } else {
    post.msaaFbo = null; post.msaaOk = false;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  post.msaa = !!post.msaaFbo;
}

window.__SCENE = SCENE;  /* 调试用：暴露内部状态 */
function drawScene() {
  var gl = SCENE.gl;
  if (!gl) return;
  var P = window.__forgeParams;
  var W = SCENE.W, H = SCENE.H;
  if (window.__SCENE_DATA && typeof updateMotion === 'function') updateMotion();
  camUpdate();
  SCENE.drawCalls = 0;

  var aspect = W / Math.max(H, 1);
  var proj = m4perspective(CAM.fov * Math.PI / 180, aspect, 0.35, 900);
  var view = m4lookAt(CAM.eye, CAM.target, [0, 1, 0]);
  var lightVP = lightMatrix();
  var tanHalf = Math.tan(CAM.fov * Math.PI / 360);

  /* --- pass 1：阴影 --- */
  if (SCENE.shadow.ok) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, SCENE.shadow.fbo);
    gl.viewport(0, 0, SCENE.shadow.size, SCENE.shadow.size);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(SCENE.progs.depth);
    uM4(gl, SCENE.progs.depth, 'uLightVP', lightVP);
    gl.bindVertexArray(SCENE.cube.vao);
    gl.drawElementsInstanced(gl.TRIANGLES, SCENE.cube.count, gl.UNSIGNED_SHORT, 0, SCENE.cube.instances);
    SCENE.drawCalls++;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /* --- pass 2：主画面（先画进离屏缓冲，后处理随后消费） --- */
  gl.bindFramebuffer(gl.FRAMEBUFFER, SCENE.post.msaa ? SCENE.post.msaaFbo : SCENE.post.resolveFbo);
  gl.viewport(0, 0, W, H);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  var pSky = SCENE.progs.sky;
  gl.disable(gl.DEPTH_TEST);
  gl.useProgram(pSky);
  u3v(gl, pSky, 'uCamRight', CAM.right);
  u3v(gl, pSky, 'uCamUp', CAM.up);
  u3v(gl, pSky, 'uCamFwd', CAM.fwd);
  u1f(gl, pSky, 'uTanHalfFov', tanHalf);
  u1f(gl, pSky, 'uAspectF', aspect);
  u1f(gl, pSky, 'uExposure', P.exposure);
  u3v(gl, pSky, 'uSunDir', vnorm(P.sun.dir));
  u3v(gl, pSky, 'uSunCol', toLin(P.sun.color));
  u1f(gl, pSky, 'uSunI', P.sun.intensity);
  u3v(gl, pSky, 'uZen', toLin(P.sky.zenith));
  u3v(gl, pSky, 'uHor', toLin(P.sky.horizon));
  u3v(gl, pSky, 'uHorAway', toLin(P.sky.horizonAway));
  gl.bindVertexArray(null);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  SCENE.drawCalls++;
  gl.enable(gl.DEPTH_TEST);

  var activeTex = 0;
  var pG = SCENE.progs.ground;
  gl.useProgram(pG);
  uM4(gl, pG, 'uProj', proj);
  uM4(gl, pG, 'uView', view);
  u3v(gl, pG, 'uCamPos', CAM.eye);
  u1f(gl, pG, 'uGroundSize', SCENE.quality.groundSize);
  u1f(gl, pG, 'uWet', P.wet);
  u1f(gl, pG, 'uExposure', P.exposure);
  u1f(gl, pG, 'uFogDensity', P.fogDensity);
  u1f(gl, pG, 'uAmbient', P.ambient);
  u3v(gl, pG, 'uSunDir', vnorm(P.sun.dir));
  u3v(gl, pG, 'uSunCol', toLin(P.sun.color));
  u1f(gl, pG, 'uSunI', P.sun.intensity);
  u3v(gl, pG, 'uZen', toLin(P.sky.zenith));
  u3v(gl, pG, 'uHor', toLin(P.sky.horizon));
  u3v(gl, pG, 'uHorAway', toLin(P.sky.horizonAway));
  uM4(gl, pG, 'uLightVP', lightVP);
  u1f(gl, pG, 'uShadowTexel', 1 / SCENE.shadow.size);
  u1f(gl, pG, 'uShadowOn', (SCENE.shadow.ok && !P.noShadow) ? 1 : 0);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, SCENE.shadow.tex);
  var l0 = gl.getUniformLocation(pG, 'uShadow');
  if (l0) gl.uniform1i(l0, 0);
  gl.bindVertexArray(SCENE.ground.vao);
  gl.drawElements(gl.TRIANGLES, SCENE.ground.count, gl.UNSIGNED_SHORT, 0);
  SCENE.drawCalls++;

  var pB = SCENE.progs.box;
  gl.useProgram(pB);
  uM4(gl, pB, 'uProj', proj);
  uM4(gl, pB, 'uView', view);
  u3v(gl, pB, 'uCamPos', CAM.eye);
  u1f(gl, pB, 'uExposure', P.exposure);
  u1f(gl, pB, 'uWet', P.wet);
  u1f(gl, pB, 'uDebug', window.__forgeParams.debug ? 1 : 0);
  u1f(gl, pB, 'uFogDensity', P.fogDensity);
  u1f(gl, pB, 'uAmbient', P.ambient);
  u3v(gl, pB, 'uSunDir', vnorm(P.sun.dir));
  u3v(gl, pB, 'uSunCol', toLin(P.sun.color));
  u1f(gl, pB, 'uSunI', P.sun.intensity);
  u3v(gl, pB, 'uZen', toLin(P.sky.zenith));
  u3v(gl, pB, 'uHor', toLin(P.sky.horizon));
  u3v(gl, pB, 'uHorAway', toLin(P.sky.horizonAway));
  uM4(gl, pB, 'uLightVP', lightVP);
  u1f(gl, pB, 'uShadowTexel', 1 / SCENE.shadow.size);
  u1f(gl, pB, 'uShadowOn', (SCENE.shadow.ok && !P.noShadow) ? 1 : 0);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, SCENE.shadow.tex);
  var l1 = gl.getUniformLocation(pB, 'uShadow');
  if (l1) gl.uniform1i(l1, 0);
  gl.bindVertexArray(SCENE.cube.vao);
  gl.drawElementsInstanced(gl.TRIANGLES, SCENE.cube.count, gl.UNSIGNED_SHORT, 0, SCENE.cube.instances);
  SCENE.drawCalls++;

  SCENE.tris = (SCENE.cube.count / 3) * SCENE.cube.instances + 2;

  /* --- pass 3：后处理 --- */
  var post = SCENE.post;
  gl.bindVertexArray(null);
  if (post.msaa) {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, post.msaaFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, post.resolveFbo);
    gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  if (post.bloomOk) {
    gl.disable(gl.DEPTH_TEST);
    /* 亮部提取 + 降采样到 1/4 */
    gl.bindFramebuffer(gl.FRAMEBUFFER, post.bloomAFbo);
    gl.viewport(0, 0, post.bw, post.bh);
    var pBr = SCENE.progs.bright;
    gl.useProgram(pBr);
    bindTex(gl, pBr, 'uTex', post.resolveTex, 0);
    u2v(gl, pBr, 'uTexel', 1 / W, 1 / H);
    u1f(gl, pBr, 'uThreshold', P.bloomThreshold);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    SCENE.drawCalls++;

    /* 横向 → 纵向模糊 */
    var pBl = SCENE.progs.blur;
    gl.useProgram(pBl);
    gl.bindFramebuffer(gl.FRAMEBUFFER, post.bloomBFbo);
    bindTex(gl, pBl, 'uTex', post.bloomATex, 0);
    u2v(gl, pBl, 'uDir', P.bloomRadius / post.bw, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    SCENE.drawCalls++;

    gl.bindFramebuffer(gl.FRAMEBUFFER, post.bloomAFbo);
    bindTex(gl, pBl, 'uTex', post.bloomBTex, 0);
    u2v(gl, pBl, 'uDir', 0, P.bloomRadius / post.bh);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    SCENE.drawCalls++;
  }
  /* 合成到屏幕：泛光 + 暗角 + 颗粒 + 抖动 */
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, W, H);
  var pC = SCENE.progs.composite;
  gl.useProgram(pC);
  bindTex(gl, pC, 'uScene', post.resolveTex, 0);
  bindTex(gl, pC, 'uBloom', post.bloomOk ? post.bloomATex : post.resolveTex, 1);
  u1f(gl, pC, 'uBloomI', post.bloomOk ? P.bloom : 0);
  u1f(gl, pC, 'uVignette', P.vignette);
  u1f(gl, pC, 'uGrain', P.grain);
  u1f(gl, pC, 'uDither', P.dither);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  SCENE.drawCalls++;
  gl.enable(gl.DEPTH_TEST);

  SCENE.frames++;
  updateLabels(proj, view);
  window.__stats = {
    calls: SCENE.drawCalls, tris: SCENE.tris, frames: SCENE.frames,
    objects: SCENE.objects.length, shadow: SCENE.shadow.size,
    msaa: (SCENE.post && SCENE.post.msaa) ? SCENE.post.samples : 0,
    dpr: SCENE.dpr, res: [W, H],
    bloom: (SCENE.post && SCENE.post.bloomOk) ? +P.bloom.toFixed(2) : 0,
    vignette: +P.vignette.toFixed(2), grain: +P.grain.toFixed(3),
    camera: [CAM.eye.map(function (v) { return +v.toFixed(2); })],
    exposure: P.exposure, wet: P.wet, preset: P.preset,
    simTime: SCENE.motion ? +SCENE.motion.time.toFixed(3) : 0,
    playing: SCENE.motion ? SCENE.motion.playing : false,
    exploded: SCENE.motion ? SCENE.motion.explode > 0.99 : false,
    stage: SCENE.motion ? SCENE.motion.stage : 0,
    stageTarget: SCENE.motion ? SCENE.motion.stageTarget : 0,
    single: SCENE.motion ? SCENE.motion.single : null,
    cruise: SCENE.motion ? !!SCENE.motion.cruise : false,
    selected: SCENE.selected || null
  };
  /* 帧计数：执行器与门禁靠它判断"已画出若干帧" */
  window.__frames = (window.__frames || 0) + 1;
}

/* 标注层：世界点投到屏幕，DOM 呈现 */
function updateLabels(proj, view) {
  var host = document.getElementById('labels');
  if (!host) return;
  if (!window.__forgeParams.labelsOn) { host.style.display = 'none'; return; }
  host.style.display = '';
  var mvp = m4mul(proj, view);
  var anchors = window.__forgeParams.labels;
  if (host.childElementCount !== anchors.length) {
    host.innerHTML = '';
    for (var i = 0; i < anchors.length; i++) {
      var d = document.createElement('div');
      d.className = 'label';
      d.textContent = anchors[i].text;
      host.appendChild(d);
    }
  }
  for (var j = 0; j < anchors.length; j++) {
    var el = host.childNodes[j];
    var cl = projectPoint(mvp, anchors[j].at || anchors[j].pos);
    var w = cl[3] || 1;
    var nx = cl[0] / w, ny = cl[1] / w;
    var vis = w > 0 && Math.abs(nx) < 1.05 && Math.abs(ny) < 1.05;
    el.style.left = ((nx * 0.5 + 0.5) * SCENE.W / SCENE.dpr) + 'px';
    el.style.top = ((-ny * 0.5 + 0.5) * SCENE.H / SCENE.dpr) + 'px';
    el.className = 'label' + (vis ? '' : ' dim');
  }
}

function resize() {
  var gl = SCENE.gl;
  var canvas = SCENE.canvas;
  var cap = SCENE.quality.dprCap;
  var dpr = Math.min(window.devicePixelRatio || 1, cap);
  var cssW = canvas.clientWidth || window.innerWidth;
  var cssH = canvas.clientHeight || window.innerHeight;
  SCENE.dpr = dpr;
  SCENE.W = Math.max(1, Math.round(cssW * dpr));
  SCENE.H = Math.max(1, Math.round(cssH * dpr));
  canvas.width = SCENE.W;
  canvas.height = SCENE.H;
  if (gl) {
    gl.viewport(0, 0, SCENE.W, SCENE.H);
    if (SCENE.post) resizePost(gl, SCENE.post, SCENE.W, SCENE.H,
                               Math.min(4, SCENE.quality.msaa || 0));
  }
}
