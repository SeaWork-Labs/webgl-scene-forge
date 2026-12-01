# 04 · 运行时 API

本文档描述生成页 `dist/demo-berth.html` 对外暴露的参数与接口。所有接口都是**页面内全局对象**，供执行器（`scripts/shot.py`）与门禁（`scripts/gates.py`）读取，不需要改页面源码。

---

## 1. URL 参数

参数全部走 query string，页面加载时一次性解析。未知参数**不会**报错（浏览器会忽略），但预设 JSON 里的未知键会被 `scripts/preset.py` 硬拒。

| 参数 | 取值 | 默认 | 作用 | 备注 |
|---|---|---|---|---|
| `preset` | 预设 id，如 `berth-dusk` | 第一条预设 | 套用预设 | 未知 id 会写入 `__forgeErrors`（G13 检查） |
| `q` | `low` / `medium` / `high` / `ultra` | `high` | 质量档 | 见 `03-质量梯度.md` |
| `seed` | 整数 | `4207` | 程序化布局随机种子 | 决定集装箱/灯杆的摆放 |
| `wet` | 0–1 | 预设值 | 地面干湿 | 会 `clamp` 到 [0,1] |
| `exposure` | 0.1–4 | 预设值 | 曝光 | 进 ACES 前的线性乘子 |
| `sun` | `x,y,z` | 预设值 | 主光方向 | 会被归一化 |
| `suncol` | `r,g,b` | 预设值 | 主光颜色 | **按 sRGB 书写**，渲染前转线性 |
| `sunI` | 数字 | 预设值 | 主光强度 | |
| `cam` | `x,y,z` 或 `x,y,z,tx,ty,tz` 或再加 `,fov` | 预设值 | 机位覆盖 | 3 段时目标点默认 `[0,1.5,0]` |
| `fov` | 18–100 | 预设值 | 垂直视场角 | 会 `clamp` |
| `labels` | `0` / `1` | 预设值 | 强制关/开标注层 | |
| `ui` | `0` | — | 隐藏 UI 外壳 | 只留 canvas |
| `shot` | 存在即生效 | — | 出图模式：等价于 `ui=0` | 用于截图 |
| `bench` | 存在即生效 | — | 跑 240 帧基准 | 结果写 `window.__bench` |
| `debug` | `1` | — | 箱体画成品红（掩膜） | 用于程序化验证主体可见性 |
| `noshadow` | `1` | — | 强制关闭阴影 | 用于隔离"全黑"故障 |

**参数优先级**：URL 覆盖 > 预设 > 内置默认。

---

## 2. 全局状态对象

页面加载过程中依次建立，执行器只需等 `__ready`。

| 全局 | 类型 | 含义 |
|---|---|---|
| `window.__PRESETS` | Array | 装配时内联进来的 12 条预设（规范化后的 JSON） |
| `window.__forgeParams` | Object | 当前生效参数（`preset/seed/wet/exposure/fogDensity/ambient/labelsOn/labels/sun/sky/tier/shot/bench/debug/noShadow`） |
| `window.__ready` | Boolean | 首帧绘制完成后置 `true` |
| `window.__frames` | Number | 累计绘制帧数，`drawScene()` 每次 +1 |
| `window.__stats` | Object | 最近一帧的统计（见下） |
| `window.__bootMs` | Number | 从 `boot()` 开始到首帧完成的毫秒数 |
| `window.__fatal` | String \| null | 初始化致命错误（WebGL 上下文创建失败等） |
| `window.__forgeErrors` | String[] | 非致命错误与非法调用记录 |
| `window.__bench` | Object | `?bench` 跑完才有：`{n, avg, p99, median}` |

`window.__stats` 字段：

```js
{
  calls: 8,            // 本帧 draw call 数（含 4 个后处理 pass）
  tris: 470,           // 本帧三角数（不含后处理全屏三角形）
  bloom: 0.85,         // 泛光强度
  vignette: 0.55,      // 暗角强度
  grain: 0.03,         // 胶片颗粒强度
  frames: 1,           // 与 __frames 同步
  objects: 39,         // 实例化物体数
  shadow: 2048,        // 阴影贴图边长
  msaa: 4,             // MSAA 采样数（0 = 关）
  dpr: 1,              // 实际 device pixel ratio
  res: [1280, 800],    // 绘制缓冲尺寸
  camera: [[x,y,z]],   // 当前机位
  exposure: 1.05,
  wet: 0.12,
  preset: "berth-dusk"
}
```

---

## 3. 命令式接口 `window.__forge`

执行器与门禁都走它，不直接改内部变量。

| 方法 | 签名 | 说明 |
|---|---|---|
| `presets()` | `() => string[]` | 返回全部预设 id |
| `setPreset(id)` | `(id) => boolean` | 套预设并重绘；未知 id 返回 `false` 并记错误 |
| `setParam(k, v)` | `(k, v) => boolean` | 只接受 `wet` / `exposure` / `fogDensity` / `sunDir`；其它键记 `unknown param` 并返回 `false` |
| `setCamera(c)` | `({eye, target, fov}) => true` | 直接设机位并重绘 |
| `labels(on)` | `(bool) => true` | 开关标注层 |
| `stats()` | `() => Object \| null` | 读 `__stats` |
| `errors()` | `() => string[]` | 读 `__forgeErrors` 副本 |
| `redraw()` | `() => Object` | 重绘一帧并返回新 stats |

**关键约定**：`setParam` 对未知键返回 `false` 并留痕，不静默丢弃。这条约定是 G13 的基础——门禁要求"错的东西必须留痕"，而不是"看起来成功了"。

---

## 4. 等待就绪的正确姿势

```python
page.goto(url, wait_until='load')
page.wait_for_function('window.__ready===true || window.__fatal', timeout=20000)
page.wait_for_function('window.__frames>=2', timeout=6000)   # 确保至少画过两帧
page.wait_for_timeout(300)                                   # 等标注层 DOM 稳定
page.screenshot(path=png)
```

三个坑：

1. **只等 `__ready` 不够**：`__ready` 在首帧 `drawScene()` 之后立刻置位，此时标注层 DOM 可能还没布局完。等 `__frames>=2` 再等 300ms 更稳。
2. **`__fatal` 也要等**：只等 `__ready` 会在初始化失败时死等到超时，看不出真实原因。用 `__ready===true || __fatal` 或判断式。
3. **不要用固定 sleep 猜时间**：本页 `bootMs` 实测 23–425ms（冷启动含 shader 编译），固定 sleep 3s 既慢又不稳。

---

## 5. 出图模式 `?shot=1` 与 `?debug=1`

- `?shot=1`：加 `no-ui` class，隐藏预设按钮条、标题、提示、标注层容器。**不改变渲染质量**（与旧版几猫的 `?shot` 不同——那个会把质量降到 `test`）。
- `?debug=1`：`BOX_FS` 开头直接输出 `vec4(1,0,1,1)`。用途是做"主体掩膜"：把品红像素占比当作"主体在画面上占多少面积"的客观度量。G12 用它判"主体可见性"，避免"画了个寂寞但 stats 全绿"。

---

## 6. 一次性对照：旧版（几猫 V1）与本版参数差异

| 旧版 | 本版 | 说明 |
|---|---|---|
| `?shot` 强制 `q=test` | `?shot` 不影响 `q` | 旧版出图必然低质，是个陷阱 |
| `?fov` 是开关不是数值 | `?fov` 是数值（18–100） | 旧版传 `fov=74` 不会设成 74 |
| `?wet` 全局标量 + 材质级四元噪声 | 单一 `wet` 标量 | 本版没有材质级噪声四元 |
| `?show=` 九种 showcase | 无 | 本版是单一场景，不做子系统隔离 |
| `window.__setShot({cam, exposure})` | `__forge.setCamera/setParam` | 旧版是补丁式，本版是接口式 |
| `?names=` 道具白名单（可静默失败） | 无 | 本版物体由 `seed` 程序化生成 |
| `?bloom=` 泛光强度 0–4，默认 0.85 | 无 | 本版新增后处理链 |
| `?bloomth=` 泛光阈值 0–2，默认 0.68 | 无 | 越高只有越亮的部分发光 |
| `?bloomr=` 泛光半径 0.2–6，默认 1.4 | 无 | 控制模糊扩散范围 |
| `?vignette=` 暗角 0–1.5，默认 0.55 | 无 | 四角压暗 |
| `?grain=` 胶片颗粒 0–0.2，默认 0.03 | 无 | 屏幕坐标哈希，确定性 |
| `?dither=` 抖动抗带 0–0.05，默认 0.004 | 无 | 消除天空渐变色阶 |
| `?post=0` 一次关掉全部后处理 | 无 | 等价于把 bloom/vignette/grain/dither 全设 0 |
