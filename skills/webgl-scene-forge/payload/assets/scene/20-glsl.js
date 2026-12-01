/* ---------------------------------------------------------------
 * 20-glsl.js — GLSL 配方库（WebGL2 / GLSL ES 3.00）
 * 每个配方都是可独立取用的字符串常量，见 references/02-配方索引.md
 * ------------------------------------------------------------- */

/* 配方 R1：值噪声与 fbm —— 全部程序化，零贴图资产 */
var GLSL_NOISE = `
float hash21(vec2 p){
  p = fract(p * vec2(123.340, 456.210));
  p += dot(p, p + 45.320);
  return fract(p.x * p.y);
}
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm3(vec2 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++){ s += a * vnoise(p); p *= 2.07; a *= 0.5; }
  return s;
}
float fbm5(vec2 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++){ s += a * vnoise(p); p *= 2.03; a *= 0.5; }
  return s;
}
`;

/* 配方 R2：解析天空（渐变 + 太阳光晕 + 云 + 背离侧色偏），无 cubemap */
var GLSL_SKY_FN = `
uniform vec3 uSunDir, uSunCol, uZen, uHor, uHorAway;
uniform float uSunI;

vec3 sunGlow(vec3 d, float sharp){
  float cs = max(dot(d, uSunDir), 0.0);
  return uSunCol * (pow(cs, sharp) * 8.0 + pow(cs, 24.0) * 0.35 + pow(cs, 4.0) * 0.07) * uSunI;
}

vec3 skyColor(vec3 d){
  d = normalize(d);
  float y = d.y;
  float t = pow(clamp(y, 0.0, 1.0), 0.55);
  vec3 c = mix(uHor, uZen, t);

  vec2 sh = normalize(vec2(uSunDir.x, uSunDir.z) + vec2(1e-5));
  vec2 dh = normalize(vec2(d.x, d.z) + vec2(1e-5));
  float az = dot(dh, sh) * 0.5 + 0.5;
  c = mix(uHorAway, c, smoothstep(0.05, 0.85, az));

  c += sunGlow(d, 900.0);

  vec2 cp = d.xz / max(y, 0.14) * 0.55 + vec2(11.3, 4.7);
  float cl = fbm5(cp * 1.55);
  cl = smoothstep(0.50, 0.94, cl) * smoothstep(0.0, 0.24, y);
  vec3 cloudCol = mix(uHor * 0.92, uSunCol * 1.15, pow(max(dot(d, uSunDir), 0.0), 6.0) * 0.8);
  c = mix(c, cloudCol, cl * 0.72);

  c = mix(c, uHor * 0.78, smoothstep(0.02, -0.28, y));
  return max(c, vec3(0.0));
}
`;

/* 配方 R3：ACES 近似 + 伽马 */
var GLSL_TONEMAP = `
vec3 acesFilm(vec3 x){
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 encode(vec3 c, float exposure){
  return pow(acesFilm(c * exposure), vec3(1.0 / 2.2));
}
`;

/* 配方 R4：方向光阴影（PCF 3x3，深度图由 JS 侧 1024/2048 决定） */
var GLSL_SHADOW = `
uniform sampler2D uShadow;
uniform highp mat4 uLightVP;
uniform float uShadowTexel;
uniform float uShadowOn;

float shadowAt(vec3 world, vec3 n){
  if (uShadowOn < 0.5) return 1.0;
  vec4 lp = uLightVP * vec4(world + n * 0.045, 1.0);
  vec3 pc = lp.xyz / lp.w * 0.5 + 0.5;
  if (pc.x < 0.002 || pc.x > 0.998 || pc.y < 0.002 || pc.y > 0.998) return 1.0;
  float z = pc.z - 0.0016;
  float s = 0.0;
  for (int i = -1; i <= 1; i++){
    for (int j = -1; j <= 1; j++){
      float d = texture(uShadow, pc.xy + vec2(float(i), float(j)) * uShadowTexel).r;
      s += (z <= d) ? 1.0 : 0.0;
    }
  }
  return s / 9.0;
}
`;

/* ---- 程序 1：天空（全屏三角形，不写深度） ---- */
var SKY_VS = `#version 300 es
precision highp float;
out vec2 vNdc;
void main(){
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vNdc = p;
  gl_Position = vec4(p, 1.0, 1.0);
}`;

var SKY_FS = `#version 300 es
precision highp float;
in vec2 vNdc;
out vec4 oColor;
uniform vec3 uCamRight, uCamUp, uCamFwd;
uniform float uTanHalfFov, uAspectF, uExposure;
${GLSL_NOISE}
${GLSL_SKY_FN}
${GLSL_TONEMAP}
void main(){
  vec3 dir = normalize(uCamFwd + uCamRight * (vNdc.x * uTanHalfFov * uAspectF)
                                + uCamUp * (vNdc.y * uTanHalfFov));
  oColor = vec4(encode(skyColor(dir), uExposure), 1.0);
}`;

/* ---- 程序 2：地面（干湿 / 积水 / 天空反射 / 阴影 / 雾） ---- */
var GROUND_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uProj, uView;
uniform float uGroundSize;
out vec3 vWorld;
void main(){
  vWorld = vec3(aPos.x * uGroundSize, 0.0, aPos.z * uGroundSize);
  gl_Position = uProj * uView * vec4(vWorld, 1.0);
}`;

var GROUND_FS = `#version 300 es
precision highp float;
in vec3 vWorld;
out vec4 oColor;
uniform vec3 uCamPos;
uniform float uWet, uExposure, uFogDensity, uFogHeight, uAmbient;
${GLSL_NOISE}
${GLSL_SKY_FN}
${GLSL_TONEMAP}
${GLSL_SHADOW}

vec3 asphalt(vec2 p, float detail){
  vec3 base = vec3(0.052, 0.055, 0.060);
  float grain = fbm5(p * 6.0) * 0.45 + fbm3(p * 34.0) * 0.22;
  grain = mix(0.34, grain, detail);
  base *= 0.80 + grain * 0.55;
  float tire = smoothstep(0.55, 0.9, fbm3(vec2(p.x * 0.9, p.y * 0.22 + 3.7)));
  base *= 1.0 - tire * 0.20;
  return max(base, vec3(0.0));
}

void main(){
  vec3 P = vWorld;
  vec3 N = vec3(0.0, 1.0, 0.0);
  vec3 V = normalize(uCamPos - P);
  float dist = length(uCamPos - P);
  /* 高频细节随距离淡出：否则远处地面会走样成雪花噪声 */
  float detail = exp(-dist * 0.030);

  vec2 q = P.xz;
  vec3 alb = asphalt(q, detail);

  /* 积水：低频噪声决定覆盖，wet 推覆盖率；积水更暗、更镜面 */
  float n1 = fbm5(q * 0.14) * 0.62 + fbm3(q * 0.55) * 0.38;
  float cover = smoothstep(0.86 - uWet * 0.74, 1.02 - uWet * 0.60, n1);
  float damp = smoothstep(0.02, 1.0, uWet);
  float puddle = cover * smoothstep(0.02, 0.18, uWet);

  /* 涟漪扰动：只影响反射向量，不使用时间，保持决定性 */
  float rip = (fbm3(q * 3.1 + 7.0) - 0.5) * 0.045 * puddle;
  vec3 Nr = normalize(N + vec3(rip, 0.0, rip * 0.8));

  alb = mix(alb, alb * 0.26, damp * 0.95);
  alb = mix(alb, vec3(0.012, 0.016, 0.021), puddle * 0.94);

  float sh = shadowAt(P, N);
  vec3 L = uSunDir;
  float ndl = max(dot(N, L), 0.0);
  vec3 direct = uSunCol * (uSunI * 1.35) * ndl * sh * mix(1.0, 0.35, puddle);

  float rough = mix(0.90, 0.030, clamp(puddle + damp * 0.45, 0.0, 1.0));
  vec3 R = reflect(-V, Nr);
  float fres = 0.04 + 0.96 * pow(1.0 - max(dot(Nr, V), 0.0), 5.0);
  float reflW = mix(0.04, 1.30, clamp(puddle + damp * 0.55, 0.0, 1.0)) * fres;
  vec3 refl = skyColor(R);

  vec3 H = normalize(L + V);
  float spe = pow(max(dot(Nr, H), 0.0), mix(900.0, 24.0, rough)) * mix(1.0, 0.4, rough);
  vec3 spec = uSunCol * uSunI * spe * 4.2 * sh * (0.25 + puddle * 1.2);

  vec3 amb = mix(uHor * 0.14, uZen * 0.28 + uSunCol * 0.05, 0.45) * uAmbient;
  vec3 col = alb * (direct + amb + uSunCol * 0.06) + refl * reflW + spec;

  float fog = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
  col = mix(col, uHor * 0.72, clamp(fog, 0.0, 1.0));

  oColor = vec4(encode(col, uExposure), 1.0);
}`;

/* ---- 程序 3：实例化箱体（集装箱 / 灯杆 / 混凝土块）---- */
var BOX_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aOffset;
layout(location=3) in vec3 aSize;
layout(location=4) in float aRotY;
layout(location=5) in vec3 aColor;
layout(location=6) in float aKind;
layout(location=7) in float aRotZ;
uniform mat4 uProj, uView;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vObj;
out vec3 vColor;
out float vKind;
void main(){
  float cs = cos(aRotY), sn = sin(aRotY);
  float cz = cos(aRotZ), sz = sin(aRotZ);
  vec3 p = aPos * aSize;
  p = vec3(p.x * cz - p.y * sz, p.x * sz + p.y * cz, p.z);
  vec3 rp = vec3(p.x * cs - p.z * sn, p.y, p.x * sn + p.z * cs);
  vec3 n = aNormal;
  n = vec3(n.x * cz - n.y * sz, n.x * sz + n.y * cz, n.z);
  vec3 rn = vec3(n.x * cs - n.z * sn, n.y, n.x * sn + n.z * cs);
  vObj = p;
  vNormal = normalize(rn);
  vColor = aColor;
  vKind = aKind;
  vWorld = rp + aOffset;
  gl_Position = uProj * uView * vec4(vWorld, 1.0);
}`;

var BOX_FS = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vObj;
in vec3 vColor;
in float vKind;
out vec4 oColor;
uniform vec3 uCamPos;
uniform float uExposure, uWet, uFogDensity, uAmbient;
uniform float uDebug;
${GLSL_NOISE}
${GLSL_SKY_FN}
${GLSL_TONEMAP}
${GLSL_SHADOW}

void main(){
  if (uDebug > 0.5) { oColor = vec4(1.0, 0.0, 1.0, 1.0); return; }
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorld);
  vec3 alb = vColor;

  if (vKind < 0.5){
    /* 集装箱：横向瓦楞 + 锈斑 + 顶部蒙尘 */
    float ridge = 0.5 + 0.5 * sin(vObj.y * 62.0);
    float ridge2 = 0.5 + 0.5 * sin(vObj.x * 46.0 + vObj.z * 46.0);
    float corr = mix(ridge, ridge2, step(0.5, abs(N.y)));
    alb *= 0.80 + corr * 0.34;
    float rust = smoothstep(0.56, 0.88, fbm5(vObj.xz * 2.8 + vObj.y * 1.7));
    rust = max(rust, smoothstep(0.72, 0.97, fbm3(vObj.xy * 5.1)) * 0.7);
    alb = mix(alb, vec3(0.30, 0.135, 0.062), rust * 0.66);
    float top = smoothstep(0.2, 0.5, vObj.y / max(length(vObj.y), 1e-3) * 0.5 + 0.5);
    alb *= 1.0 - top * 0.10;
  } else if (vKind < 1.5){
    /* 灯杆：深金属 + 顶端灯带自发光 */
    alb = alb * 0.55;
    float band = smoothstep(0.88, 0.97, (vObj.y / 0.5) * 0.5 + 0.5);
    alb += vec3(1.0, 0.92, 0.75) * band * 2.6;
  } else if (vKind < 2.5){
    /* 混凝土 / 挡墙 */
    alb *= 0.9 + fbm5(vObj.xz * 7.0) * 0.3;
  } else if (vKind < 3.5){
    /* 工业烤漆金属：细微橘皮与加工接缝 */
    alb *= 0.94 + vnoise(vObj.xy * 38.0 + vObj.z * 3.0) * 0.10;
    float seam = smoothstep(0.475, 0.495, abs(fract(vObj.y * 0.5) - 0.5));
    alb *= 1.0 - seam * 0.08;
  } else if (vKind < 4.5){
    /* 光伏组件：电池片网格与细金属栅线 */
    vec2 cell = fract(vObj.xz * vec2(2.4, 3.2));
    float grid = 1.0 - smoothstep(0.025, 0.065, min(min(cell.x, 1.0-cell.x), min(cell.y, 1.0-cell.y)));
    alb = mix(alb * 0.72, vec3(0.28, 0.48, 0.64), grid * 0.65);
  } else if (vKind < 5.5){
    /* 状态灯 / 路线 / 灯带：颜色由实例给出，喂给 bloom */
    alb *= 0.24;
  } else if (vKind < 6.5){
    /* 橡胶、输送带 */
    alb *= 0.42 + vnoise(vObj.xz * 28.0) * 0.08;
  } else {
    /* 屏幕与玻璃：深色底配扫描线 */
    float scan = 0.5 + 0.5 * sin(vObj.y * 48.0);
    alb = alb * (0.35 + scan * 0.12) + vec3(0.01, 0.08, 0.11) * scan;
  }

  float wet = clamp(uWet * 0.8 + 0.05, 0.0, 1.0);
  alb = mix(alb, alb * 0.55, wet);

  float sh = shadowAt(vWorld, N);
  vec3 L = uSunDir;
  float ndl = max(dot(N, L), 0.0);
  vec3 direct = uSunCol * (uSunI * 1.35) * ndl * sh;

  float rough = mix(0.78, 0.18, wet);
  vec3 H = normalize(L + V);
  float spe = pow(max(dot(N, H), 0.0), mix(90.0, 16.0, rough));
  vec3 spec = uSunCol * uSunI * spe * (1.4 + wet * 2.0) * sh;

  vec3 R = reflect(-V, N);
  float fres = 0.05 + 0.95 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 refl = skyColor(R) * (0.10 + fres * 0.55) * wet;

  vec3 amb = mix(uHor * 0.13, uZen * 0.26 + uSunCol * 0.05, N.y * 0.5 + 0.5) * uAmbient;
  vec3 col = alb * (direct + amb) + spec + refl * 0.55;
  if (vKind > 4.5 && vKind < 5.5) col += vColor * 3.2;
  if (vKind > 6.5) col += vColor * 0.55;

  float dist = length(uCamPos - vWorld);
  float fog = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
  col = mix(col, uHor * 0.72, clamp(fog, 0.0, 1.0));

  oColor = vec4(encode(col, uExposure), 1.0);
}`;

/* ---- 程序 4：阴影深度（只写深度）---- */
var DEPTH_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=2) in vec3 aOffset;
layout(location=3) in vec3 aSize;
layout(location=4) in float aRotY;
layout(location=7) in float aRotZ;
uniform mat4 uLightVP;
void main(){
  float cs = cos(aRotY), sn = sin(aRotY);
  float cz = cos(aRotZ), sz = sin(aRotZ);
  vec3 p = aPos * aSize;
  p = vec3(p.x * cz - p.y * sz, p.x * sz + p.y * cz, p.z);
  vec3 rp = vec3(p.x * cs - p.z * sn, p.y, p.x * sn + p.z * cs);
  gl_Position = uLightVP * vec4(rp + aOffset, 1.0);
}`;

var DEPTH_FS = `#version 300 es
precision highp float;
void main(){}`;

/* ===== 后处理链 =====
   顺序：场景(MSAA) → 解析 → 亮部提取 → 横向模糊 → 纵向模糊 → 合成(泛光+暗角+颗粒+抖动)
   全部确定性：颗粒与抖动用屏幕坐标哈希，不读时间。 */

var POST_VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main(){
  /* 全屏三角形，不需要顶点缓冲 */
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

var BRIGHT_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 oColor;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uThreshold;
void main(){
  /* 4 点采样做一次半分辨率降采样，避免单点采样产生闪烁 */
  vec3 c = texture(uTex, vUv + uTexel * vec2(-0.5, -0.5)).rgb;
  c += texture(uTex, vUv + uTexel * vec2( 0.5, -0.5)).rgb;
  c += texture(uTex, vUv + uTexel * vec2(-0.5,  0.5)).rgb;
  c += texture(uTex, vUv + uTexel * vec2( 0.5,  0.5)).rgb;
  c *= 0.25;
  float l = max(max(c.r, c.g), c.b);
  float k = max(l - uThreshold, 0.0);
  c *= k / max(l, 1e-4);
  oColor = vec4(c, 1.0);
}`;

var BLUR_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 oColor;
uniform sampler2D uTex;
uniform vec2 uDir;
void main(){
  /* 可分离高斯，9 抽头 */
  vec3 c = texture(uTex, vUv).rgb * 0.2270270;
  c += (texture(uTex, vUv + uDir).rgb + texture(uTex, vUv - uDir).rgb) * 0.1945946;
  c += (texture(uTex, vUv + uDir * 2.0).rgb + texture(uTex, vUv - uDir * 2.0).rgb) * 0.1216216;
  c += (texture(uTex, vUv + uDir * 3.0).rgb + texture(uTex, vUv - uDir * 3.0).rgb) * 0.0540541;
  c += (texture(uTex, vUv + uDir * 4.0).rgb + texture(uTex, vUv - uDir * 4.0).rgb) * 0.0162162;
  oColor = vec4(c, 1.0);
}`;

var COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 oColor;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomI, uVignette, uGrain, uDither;

float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main(){
  vec3 c = texture(uScene, vUv).rgb;
  c += texture(uBloom, vUv).rgb * uBloomI;

  /* 暗角：中心不受影响，四角压暗，避免"平铺感" */
  vec2 d = vUv - 0.5;
  float vig = 1.0 - uVignette * smoothstep(0.18, 0.80, dot(d, d) * 2.0);
  c *= vig;

  /* 胶片颗粒：屏幕坐标哈希，确定性 */
  c += (hash(gl_FragCoord.xy) - 0.5) * uGrain;

  /* 抖动抗带：消除天空渐变的色阶带，确定性 */
  c += (hash(gl_FragCoord.xy + 37.0) - 0.5) * uDither;

  oColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;
