/* ---------------------------------------------------------------
 * 10-math.js — 零依赖数学与随机数
 * 约定：矩阵按 WebGL 列主序存放（out[col*4+row]）
 * ------------------------------------------------------------- */
var F = function (n, d) { return (typeof n === 'number' && isFinite(n)) ? n : d; };
var clamp = function (v, a, b) { return v < a ? a : (v > b ? b : v); };
var lerp = function (a, b, t) { return a + (b - a) * t; };
var smoothstep = function (e0, e1, x) { var t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1); return t * t * (3 - 2 * t); };

/* 预设里的颜色按 sRGB 书写（所见即所得），渲染前转线性 */
function toLin(c) {
  return [Math.pow(Math.max(c[0], 0), 2.2), Math.pow(Math.max(c[1], 0), 2.2), Math.pow(Math.max(c[2], 0), 2.2)];
}

function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vadd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vmul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vdot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function vcross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function vnorm(a) {
  var l = Math.sqrt(vdot(a, a)) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

function m4identity() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

/* out = a * b （列主序） */
function m4mul(a, b) {
  var o = new Float32Array(16);
  for (var c = 0; c < 4; c++) {
    for (var r = 0; r < 4; r++) {
      o[c * 4 + r] = a[0 * 4 + r] * b[c * 4 + 0] + a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] + a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function m4perspective(fovy, aspect, near, far) {
  var f = 1 / Math.tan(fovy / 2), o = new Float32Array(16);
  o[0] = f / aspect; o[5] = f; o[11] = -1;
  o[10] = (far + near) / (near - far);
  o[14] = (2 * far * near) / (near - far);
  return o;
}

function m4lookAt(eye, target, up) {
  var z = vnorm(vsub(eye, target));
  var x = vnorm(vcross(up, z));
  var y = vcross(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -vdot(x, eye), -vdot(y, eye), -vdot(z, eye), 1
  ]);
}

function m4ortho(l, r, b, t, n, f) {
  var o = new Float32Array(16);
  o[0] = 2 / (r - l); o[5] = 2 / (t - b); o[10] = -2 / (f - n);
  o[12] = -(r + l) / (r - l); o[13] = -(t + b) / (t - b); o[14] = -(f + n) / (f - n);
  o[15] = 1;
  return o;
}

/* 把世界点投到 NDC；返回 [x,y,z,w] */
function projectPoint(mvp, p) {
  var x = p[0], y = p[1], z = p[2];
  return [
    mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12],
    mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13],
    mvp[2] * x + mvp[6] * y + mvp[10] * z + mvp[14],
    mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15]
  ];
}

/* mulberry32：固定 seed 必得同一序列 */
function makeRng(seed) {
  var a = (seed >>> 0) || 1;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
