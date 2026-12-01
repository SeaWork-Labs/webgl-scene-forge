# webgl-scene-forge

一句话生成**可交互的离线单文件 3D 场景**。零外链、零贴图、纯程序化 WebGL2，输出一个双击即开、能拖拽旋转、滚轮缩放、点击设备、看动画和拆解的 HTML 页。

示例成品：

- `dist/photovoltaic.html`（光伏组件无人自动化制造车间，183 KB）
- `dist/switchgear.html`（GGD 低压固定式开关柜拆解，150 KB）—— 同一套 schema 的第二个题材，证明不是给光伏写死的。

## 两种能力

| 模式 | 输入 | 适用 |
|---|---|---|
| **一句话生成（主线）** | 一句自然语言 → 宿主模型整理成 `.scene.json` → 确定性装配 | 工厂产线、仓储、能源设备、展厅等三维可视化 |
| **效果预设（回归）** | 内置 12 条影调/干湿/机位预设 | 原港区展示型场景，保留作回归基线 |

两者共用同一套 WebGL2 渲染器与 `__forge` 运行时接口。

## 目录

```
webgl-scene-forge/
├── SKILL.md                      技能入口（一句话生成工作流）
├── README.md                     本文件
├── assets/
│   ├── scene/                    六个渲染器分片（装配顺序即编号）
│   │   ├── 00-shell.html         页面骨架 + 占位符
│   │   ├── 00-style.css          样式（含 no-ui / shot 出图规则）
│   │   ├── 10-math.js            列主序 mat4 / RNG / sRGB→线性
│   │   ├── 20-glsl.js            全部 GLSL 源码（含后处理链）
│   │   ├── 30-scene.js           几何 / GL 初始化 / drawScene
│   │   ├── 35-motion.js          确定性动画 / 点选 / 详表面板
│   │   └── 40-app.js             URL 参数 / 质量档 / __forge 接口
│   └── presets/                  12 条效果预设 JSON
├── examples/
│   ├── photovoltaic.scene.json   光伏产线示例（一句话 → 场景 JSON）
│   └── switchgear.scene.json     开关柜拆解示例（同 schema、不同题材）
├── dist/
│   ├── photovoltaic.html         一句话生成产物（183 KB）
│   ├── switchgear.html           第二题材产物（150 KB）
│   └── demo-berth.html           港区回归页（104 KB）
├── scripts/
│   ├── build.py                  装配 + 零外链自检
│   ├── scene_spec.py             场景 Schema 校验与构件展开
│   ├── preset.py                 预设 Schema 校验（白名单 + 值域）
│   ├── verify_scene.py           通用场景交互验收（真实点击/动画/截图）
│   ├── shot.py                   港区预设出图
│   └── gates.py                  港区 G1–G13 门禁
├── references/                   七篇文档（01–07）
└── evidence/                     截图、交互报告、门禁报告、抖音取证
```

## 快速开始

```bash
cd webgl-scene-forge

# —— 一句话生成 ——
python3 scripts/scene_spec.py selftest          # Schema 自测
python3 scripts/scene_spec.py check examples/photovoltaic.scene.json
python3 scripts/build.py --spec examples/photovoltaic.scene.json
python3 scripts/build.py --spec examples/switchgear.scene.json --out dist/switchgear.html
python3 scripts/verify_scene.py dist/photovoltaic.html --spec examples/photovoltaic.scene.json
python3 scripts/verify_scene.py dist/switchgear.html  --spec examples/switchgear.scene.json
```

## 校验现状

| 项 | 结果 |
|---|---|
| 场景 Schema 自测（`scene_spec.py selftest`） | 正例 20 primitives，反例 13/13 全拒（含 BOM/阶段/档案悬空引用） |
| 光伏场景装配 | 18 实体 / 211 primitives / 2 路线 / 5 视角 |
| 开关柜场景装配 | 18 实体 / 101 primitives / 0 路线 / 7 视角 |
| 交互验收（`verify_scene.py`，30 项 × 两个题材） | 30 PASS / 0 FAIL ×2 |
| 固定时间截图确定性（同参两次 sha 一致） | PASS |
| 移动端 390×844 无横向溢出 | PASS |
| 零外部请求 | PASS（0 命中） |
| 港区预设校验（`preset.py check`/`selftest`） | 12 通过 + 12 反例全拒 |
| 港区门禁（`gates.py`） | PASS 12 / FAIL 0 / PARTIAL 1 / SKIP 0 |

`PARTIAL 1` 是 G4（p99 帧时间）：headless 无 vsync，绝对值不能作验收基线，属如实记录能力边界，不是绕过。

## 能力边界（务必如实告知）

- 是**程序化三维示意/交互演示**，不是 CAD 建模，不接入真实 PLC/MES。
- 没有真实数据源时，指标只能是 `metrics` 演示值，页面固定标注“模拟数据”。
- 构件库是有限的 13 种程序化类型；需要新类型要先扩展 `scene_spec.py`，不能对用户说“什么都支持”。
- “一句话”由宿主模型理解成场景 JSON；本地脚本不冒充通用中文 NLP。
信息架构的来由（两个同源参照页的拆解、抄了什么没抄什么）见 `references/07-参照作品分析.md`。

- `evidence/douyin/` 保存的是参照视频（抖音《光伏组件无人自动化制造车间》）的十帧取证与音频提取；音轨为背景音乐，无可靠中文解说。

## 依赖

生成 HTML 只需 Python 3；浏览器实测需要 `playwright`，像素分析需要 `Pillow`。浏览器路径用 `FORGE_CHROME` 指定。最终 HTML 本身无依赖、无外部请求。