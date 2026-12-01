---
name: webgl-scene-forge
slug: webgl-scene-forge
displayName: "【罗斯蒙德·出品】WebGL三维场景工坊"
version: "2.0.0"
author: "南京罗斯蒙德信息科技有限公司"
description: 一句话生成可离线打开、可旋转缩放、可点击设备、带流动/机械臂动画和拆解视图的单文件 3D 场景。适用于工厂产线、港口、仓储、能源设备、展厅等三维可视化；宿主模型负责把自然语言整理成受校验的场景 JSON，确定性装配器负责生成 HTML，不依赖外网、模型文件、贴图或第三方 JS 库。
when_to_use: 用户说“一句话/一键生成一个可交互 3D 场景”“做三维产线/数字孪生演示”“做一个能转、能点、有设备动画的工厂网页”，或要求把工厂/仓储/港区/设备布局变成离线 WebGL 页面时使用。也支持原有 12 预设的展示型港区模式。
---

# webgl-scene-forge

**输入一句话，交付一个能打开、能操作、能复验的 3D HTML。**

例：

> 生成一个光伏组件无人自动化制造车间 3D 产线，包含串焊、排版铺层、真空层压、EL 检测、自动装框，有机械臂、AGV、可点击设备和整线拆解动画。

对应成品：`dist/photovoltaic.html`。第二个题材样例（低压开关柜拆解）是 `examples/switchgear.scene.json` → `dist/switchgear.html`，用来证明同一套 schema 不只为单一题材写死。

## 从参照页学到的三个范式

看过两类同源作品（汽车发动机拆解、低压配电柜拆解）后的结论：**差距不在渲染引擎，在信息架构**。它们的共同骨架是——

1. **左清单 + 右档案 + 底部序列 + 顶栏规格**：左栏按工艺段分组的 BOM 清单（编号 + 中文名 + 规格 + 状态），右栏单件档案（编号、数量、工步、中英名、工程说明、参数表），底部语义化的分阶段拆解协议，顶栏一排关键规格。
2. **拆解要有语义，不是把所有零件一起抬高**：柜门 → 仪表面板 → 分支元件 → 主开关 → 母线排 → 柜体框架，每阶段有名字、有 STAGE n/N、可点按钮逐步推进。
3. **每个动作都要有反馈**：点选高亮 + 聚焦、操作 toast、快捷键图例、复位后回到完整装配状态。

这五块数据在 schema 里是 `specs` / `bom` / `zones` / `stages` / `dossier`，见 `references/06-场景Schema.md` 第 6 节。缺省不渲染，但要做“工程档案感”，必须补齐。

## 先讲清能力边界

这是**程序化三维示意图/交互演示**，不是 CAD 建模工具，也不是已经接入真实 PLC/MES 的数字孪生系统。

- 可以：设备与车间布局、工序导航、设备详情、AGV/载板路线、机械臂动作、动态演示指标、整线拆解、视角切换、离线单文件。
- 不可以直接承诺：照片级模型、精确尺寸还原、真实物理仿真、 arbitrary 任意模型导入、真实生产数据。
- 没有真实数据源时，指标必须写 `metrics` 演示值，页面固定显示“模拟数据 · 未接入 MES”。不得把演示值写成真实生产结果。
- “一句话”由**当前 DSH 宿主模型**理解为场景 JSON；本地 Python 不冒充通用中文 NLP。脱离 AI 单独运行时，输入是已生成的 `.scene.json`。

## 标准工作流（必须按序）

### 1. 把用户一句话整理成场景 JSON

优先复制 `examples/photovoltaic.scene.json` 修改，不要在每次任务里重新发明字段。

最低必要内容：

```json
{
  "schema": "webgl-scene-forge/v1",
  "title": "场景标题",
  "request": "用户原始需求",
  "entities": [
    {"id":"machine-01","type":"machine","name":"工序一","at":[0,0,0],"size":[6,4,5]}
  ]
}
```

默认已经有：轨道相机、缩放、阴影、后处理、离线运行。通用场景默认还有：播放/暂停、拆解、点击实体、设备详情和复位。

**要做出参照页那种密度，再补五块**（都可选，缺一只是少一块信息，不会报错）：

| 字段 | 位置 | 作用 |
|---|---|---|
| `specs` | 顶栏规格条 | 2–6 条关键参数，如设计产能 / 节拍 / 洁净等级 |
| `bom` | 左栏清单 | 按工艺段分组，每项含编号、中英名、规格、状态、`entity` |
| `zones` | 左下分区图 | 3–6 个工位分区，≤1180px 自动隐藏 |
| `stages` | 底部拆解协议 | 数组顺序即拆解顺序，每阶段命名并列出 `entities` |
| `dossier` | 右栏档案 | 以实体 id 为键：编号、数量、工步、中英名、说明、参数表 |

写 JSON 时按这个顺序填：先 `entities` 保证场景立得住，再 `stages` 决定拆解叙事，最后用 `bom` / `dossier` / `specs` / `zones` 补信息层。`bom[].items[].entity` 与 `dossier` 的键必须指向真实存在的实体 id，校验器会拦。

规则：

- 先列“场景里必须看见什么”和“用户要点什么”，再写 JSON；不要只顾画面而漏掉交互。
- `id` 用稳定英文小写；`name` 用用户看得懂的中文。
- 工序、AGV、路线、视角都用显式数据表达；不要把需求只写进 `description`。
- 未知构件类型、重复 id、未知字段、坏路线、坏数值都必须让校验失败，不能静默忽略。
- 用户没提供的事实不编造；设备参数用通用名称或“演示”，真实型号留待用户补充。

完整字段和构件类型见 `references/06-场景Schema.md`。

### 2. 校验并装配

```bash
cd webgl-scene-forge
python3 scripts/scene_spec.py selftest
python3 scripts/scene_spec.py check examples/photovoltaic.scene.json
python3 scripts/build.py --spec examples/photovoltaic.scene.json
```

输出：`dist/photovoltaic.html`。自定义输出用 `--out <路径>`。

`build.py` 同时检查外链风险；发现 `http(s)://`、外部 `src`、`url()`、`@import` 返回码 2。

### 3. 浏览器实测，不只看“文件生成了”

```bash
python3 scripts/verify_scene.py dist/photovoltaic.html --spec examples/photovoltaic.scene.json
```

`--spec` 让脚本从场景 JSON 反推断言：实体数、BOM 组数与条数、档案里的编号/数量/工步/英文名、拆解阶段数、分区数、规格条条数、带波动的指标 id、射线拾取目标。所以换题材不用改测试脚本；不带 `--spec` 时退回光伏的硬编码期望。

它实际检查：

- 启动与运行时错误、外部请求、实体注册；
- 点击工序导航打开详情，canvas 射线拾取；
- 指标更新、空格暂停、E 键整线拆解、URL 直达拆解；
- 顶栏规格条、BOM 分组清单（组数/条数/编号数）、分区图、元件档案（编号/数量/工步/中英名/参数表）；
- 拆解协议阶段按钮、点按钮按序推进、toast 反馈、F 全拆、C 巡航、L 标注、单体拆解、R 复位；
- 面板不越界、不横向溢出、两两不重叠（1440×900 与 1180×800 两个视口）；
- 固定时间两次截图完全一致，不同时间画面确实变化；
- 390×844 移动端无横向溢出。

报告与截图：`evidence/scene/<场景名>/interaction-report.json` 与该目录下各状态截图（按 `--spec` 文件名自动分目录，多题材不会互相覆盖）。失败必须修复或如实列出，不得只说“理论上支持”。

### 4. 交付

给用户 HTML 文件，并用一句话告诉操作方法：

> 拖拽旋转、滚轮缩放；点击设备看详情；空格暂停，E 拆解/复原，P 开关后处理，L 标注，F 全阶段拆解，R 复位，C 自动巡航。点左栏清单或底部阶段按钮也能推进。

需要冻结演示帧时给完整 URL：

```text
dist/photovoltaic.html?time=3&play=0&shot=1
dist/photovoltaic.html?explode=1&time=3&play=0
```

查询串必须以 `?` 开始，后续参数才用 `&`。`shot=1` 会隐藏 UI。

## 场景 JSON 速查

| 顶层字段 | 用途 |
|---|---|
| `title` / `subtitle` | 页面标题与操作提示 |
| `request` | 原始一句话，便于追溯 |
| `environment` | 太阳、天空、曝光、湿度、雾、环境光 |
| `camera` | 初始机位；`views` 增加预设视角 |
| `metrics` | 演示指标，支持固定值、速率、波动 |
| `entities` | 设备、机械臂、AGV、输送线、货架、建筑等 |
| `routes` | 路线、速度、地面光带、沿线移动载板 |
| `labels` | 世界坐标上的工序标签 |
| `specs` | 顶栏规格条，2–6 条关键参数 |
| `bom` | 左栏组件清单，按工艺段分组、可点选 |
| `zones` | 左下分区图，3–6 个工位分区 |
| `stages` | 底部拆解协议，数组顺序即拆解顺序 |
| `dossier` | 右栏元件档案，以实体 id 为键 |
| `legend` | 图例；不要把演示状态说成真实状态 |

支持的实体 `type`：`machine`、`conveyor`、`robot`、`agv`、`rack`、`tank`、`solar_panel`、`building`、`container`、`light_mast`、`pipe`、`gate`、`box`。

这些是有限的程序化构件库，不是“任何物体都已经支持”。需要新类型时先扩展 `scene_spec.py` 的展开器和材质，再更新自测与文档。

## 运行时 API

```js
__forge.select('laminator')       // 选中并聚焦设备
__forge.play(false)               // 暂停
__forge.time(3)                   // 跳到第 3 秒
__forge.explode(true)             // 拆解
__forge.setPreset('overview')     // 总览
__forge.entityScreen('stringer')  // 实体屏幕坐标（自动化测试用）
__forge.stats()                   // draw call、动画与选中状态
```

通用场景和原港区模式共用 `__forge`；原港区没有通用实体时，实体相关 API 不应被当作已支持。

## 回归与参考

```bash
python3 scripts/build.py                    # 原港区回归页
python3 scripts/preset.py selftest          # 12 预设 + 反例
python3 scripts/shot.py && python3 scripts/gates.py
```

- `references/01-装配规程.md`：分片、GL 管线和扩展方法。
- `references/04-运行时API.md`：URL 参数与 API。
- `references/05-常见失败模式.md`：画面异常但没报错时先查。
- `references/06-场景Schema.md`：一句话生成所必需的完整契约。
- `references/07-参照作品分析.md`：两个同源参照的信息架构拆解，以及「抄了什么、没抄什么」的理由。

## 依赖

生成 HTML 只需 Python 3；浏览器实测需要 `playwright`，像素分析需要 `Pillow`。浏览器用 `FORGE_CHROME` 指定。最终 HTML 本身无依赖、无外部请求。
