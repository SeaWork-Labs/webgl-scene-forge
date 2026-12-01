# 场景 Schema：自然语言与渲染器之间的契约

## 1. 分工

宿主模型负责理解一句话并写 `.scene.json`；`scripts/scene_spec.py` 负责校验与确定性展开；`scripts/build.py` 负责装配。离线脚本不声称能理解任意中文。

这样拆分的目的：同一句话生成一次 JSON 后，之后每次构建都得到同一组构件、路线和视角，页面效果可以回归。

## 2. 顶层结构

```json
{
  "schema": "webgl-scene-forge/v1",
  "title": "光伏组件无人自动化制造车间",
  "subtitle": "拖拽旋转 / 滚轮缩放 / 点击设备",
  "request": "用户原始一句话",
  "seed": 4207,
  "groundSize": 180,
  "environment": {},
  "camera": {},
  "metrics": [],
  "entities": [],
  "routes": [],
  "labels": [],
  "views": [],
  "legend": []
}
```

只有 `schema`、`title`、非空 `entities` 是核心必需项，其余有默认值。`entities` 上限 500，展开后箱体 primitives 上限 4000。

未知顶层/实体/路线/载板字段会报 `SpecError`。校验失败时不要绕过；修正 JSON 后重新运行。

## 3. 实体

```json
{
  "id": "laminator",
  "type": "machine",
  "name": "03 真空层压",
  "at": [0, 0, 0],
  "size": [9, 4.6, 6],
  "rotY": 0,
  "color": [0.72, 0.78, 0.80],
  "status": "warning",
  "description": "设备用途说明",
  "metrics": {"设备": "双腔层压机", "演示状态": "温度接近上限"}
}
```

- `at` 是地面上的实体中心，不是箱体中心；`size` 是长/高/深。
- `rotY` 单位为弧度。
- `color` 为 0–1 的 RGB。
- `status`：`running` / `idle` / `warning` / `error` / `offline`。
- `metrics` 是详情面板里的键值；没有真实来源时明确写“演示”。

| type | 展开内容/用途 |
|---|---|
| `machine` | 机身、底座、顶盖、控制屏、状态灯、通风口 |
| `conveyor` | 输送架、滚筒、支脚 |
| `robot` | 基座、摆臂、关节、末端执行器；自动带摆动动画 |
| `agv` | 车体、顶盖、轮组、状态灯；可挂 `route` |
| `rack` | 多层货架与货物；`levels` 1–12 |
| `tank` | 箱体近似罐体、顶盖与管口（不是圆角 CAD 模型） |
| `solar_panel` | 支架与带电池网格的板面 |
| `building` | 厂房体量、门与窗带 |
| `container` | 瓦楞集装箱 |
| `light_mast` | 灯杆与发光灯具 |
| `pipe` | 箱体近似管线 |
| `gate` | 门架与横梁 |
| `box` | 通用箱体/地坪/补充构件 |

AGV 附加字段：`route`（路线 id）、`offset`（0–1）、`payload`（是否载货）。

## 4. 路线与载板

```json
{
  "id": "panel-flow",
  "name": "组件生产流",
  "points": [[-33, 1.25, 0], [35, 1.25, 0]],
  "speed": 2.6,
  "width": 0.10,
  "color": [0.08, 0.72, 0.90],
  "loop": true,
  "carriers": [
    {"id":"panel-01","type":"panel","offset":0},
    {"id":"panel-02","type":"panel","offset":0.14}
  ]
}
```

`points` 至少两个三维点。`speed` 0–50，`width` 0.02–3。`carriers[].type` 目前仅 `box` / `panel`。闭环路线需要把起点再次写为最后一个点。

路线移动由路线长度和固定时间计算，不依赖帧率；因此 `?time=3&play=0` 可以复现同一画面。

## 5. 指标、标签、视角

```json
"metrics": [
  {"id":"oee","label":"综合效率 OEE","value":86.4,"unit":"%","decimals":1,"wave":0.3,"frequency":0.25},
  {"id":"output","label":"今日产量","value":1280,"unit":" 片","rate":0.36}
]
```

- `rate`：随模拟时间线性增长；`wave`：正弦波动幅度；`frequency`：波动频率。
- 这些是**演示动画**，不是从 MES 取数。

```json
"labels": [{"text":"03 层压","pos":[0,5.9,0]}]
```

```json
"views": [
  {"id":"laminator-view","label":"层压近景","camera":{"eye":[10,13,19],"target":[0,2,0],"fov":42}}
]
```

自动补充 `overview` 全景视角。相机坐标与世界坐标使用同一单位。

## 6. 信息架构：specs / bom / zones / stages / dossier

这五块都可选，缺省不渲染。只写 `entities` 也能出图，但页面只有“3D + 指标 + 设备卡”，达不到参照页那种工程档案密度：左清单、右档案、底部拆解序列、顶栏规格条。题材越“设备感”，越应该补齐。

### 6.1 `specs` — 顶栏规格条

```json
"specs": [
  {"label":"设计产能","value":"1,380 片/日"},
  {"label":"主线节拍","value":"2.8 s/片"}
]
```

2–6 条为宜，`value` 要人能直接读懂；窄屏（≤1320px）自动铺满一行并允许折行。

### 6.2 `bom` — 左栏组件清单

```json
"bom": [
  {
    "group": "主工序设备",
    "en": "MAIN PROCESS",
    "items": [
      {"code":"SW-01","name":"电池片串焊机","en":"STRINGER",
       "spec":"红外焊接 · 2.6 s/串","entity":"stringer","status":"running"}
    ]
  }
]
```

- `entity` 必须指向已存在的实体 id，点击清单项即选中并聚焦该实体。
- `status` 复用实体五态：`running` / `idle` / `warning` / `error` / `offline`。
- 分组按工艺段或分区，不要按字母序。

### 6.3 `zones` — 左下分区图

```json
"zones": [{"name":"上料缓存区","note":"INFEED · 电池片与辅材"}]
```

3–6 条；`note` 写英文代号加一句范围说明。视口 ≤1180px 自动隐藏，避免与底部协议条抢空间。

### 6.4 `stages` — 底部拆解协议

```json
"stages": [
  {"id":"s1","label":"物流与缓存","en":"LOGISTICS",
   "note":"AGV 与上下料缓存位先分离","entities":["agv-01","agv-02"]}
]
```

- 数组顺序就是拆解顺序。建议从外围（物流、围护）到主体，或照参照页的“柜门 → 仪表面板 → 分支元件 → 主开关 → 母线排 → 柜体框架”。
- 每个实体最好只出现在一个阶段；未列入的实体跟随最后一阶段让位。
- 页面显示 `STAGE 01/05`，F 键全阶段拆解，R 键复位，按钮可单阶段推进。

### 6.5 `dossier` — 右栏元件档案

```json
"dossier": {
  "stringer": {
    "code": "SW-01", "qty": 1, "step": "STEP A1",
    "cn": "电池片串焊机", "en": "CELL STRINGER", "category": "主工序设备",
    "summary": "把整片电池片按工艺间距排布，用焊带串联成电池串。",
    "ratings": [{"k":"焊接方式","v":"红外热风"}],
    "specs": [{"k":"工位数","v":"2"}]
  }
}
```

键是实体 id。`ratings` 3–5 条为主参数，`specs` 0–3 条为补充项；`qty` 写数字或字符串都可，渲染统一成 `QTY 01`。没有 `dossier` 的实体仍显示基础设备卡，不会报错。

**事实边界**：`summary` / `ratings` / `specs` 只能写用户给过的事实或通用工程常识。不确定的具体型号、精度、产能写“演示”或直接省略，不得编成看起来像实测的数据。

## 7. 环境

```json
"environment": {
  "sun": {"dir":[0.42,0.78,0.46],"color":[0.82,0.92,1.0],"intensity":2.8},
  "sky": {"zenith":[0.035,0.065,0.11],"horizon":[0.16,0.24,0.31],"horizonAway":[0.07,0.11,0.16]},
  "exposure": 1.12,
  "wet": 0.12,
  "fogDensity": 0.0018,
  "ambient": 1.5
}
```

预设颜色按 sRGB 书写，渲染前由引擎转线性。不要把颜色值直接当光照强度。

## 8. 常用 URL

| 参数 | 含义 |
|---|---|
| `play=0` | 暂停动画 |
| `time=3` | 固定在第 3 秒 |
| `speed=1.5` | 动画倍速，0.05–20 |
| `explode=1` | 整线拆解 |
| `stage=2` | 直接推进到第 2 阶段拆解 |
| `single=laminator` | 单体拆解指定实体 |
| `cruise=1` | 开启自动巡航 |
| `labels=0` | 关闭世界坐标标注 |
| `select=laminator` | 选中并聚焦设备 |
| `shot=1` | 隐藏 UI、冻结动画，供出图 |
| `q=low/medium/high/ultra` | 质量档 |
| `post=0` | 关闭后处理 |

第一个查询参数前用 `?`，后续用 `&`。

## 9. 新增构件类型时

1. 在 `ENTITY_TYPES` 与 `DEFAULT_SIZE` 注册；
2. 在 `expand_entity()` 增加确定性展开；
3. 如需运动，给 primitive 增加 `motion`；
4. 如需新材质，扩展 `20-glsl.js` 的 `aKind` 分支；
5. 更新 `selftest`、本文件和 SKILL；
6. 重新跑 `verify_scene.py`，不能只验证 JSON 通过。
