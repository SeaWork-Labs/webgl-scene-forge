#!/usr/bin/env python3
"""通用交互场景实测：真实点击、动画、拆解、确定性截图、移动端。退出码即结果。

用法：
  python3 scripts/verify_scene.py                                  # 默认 dist/photovoltaic.html
  python3 scripts/verify_scene.py dist/switchgear.html --spec examples/switchgear.scene.json
  python3 scripts/verify_scene.py dist/photovoltaic.html --spec examples/photovoltaic.scene.json

给了 --spec 时，实体数 / BOM 条目 / 档案字段 / 阶段数 / 规格条 / 动态指标全部从场景 JSON 推导，
因此同一份脚本可以验收任意题材的页面；不给 --spec 时退回光伏示例的期望值。
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
from urllib.parse import urlencode

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CHROME = os.environ.get("FORGE_CHROME", "/Users/zhangsan/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing")

# 没有 --spec 时的兜底期望（光伏示例）
FALLBACK = {
    "n_entities": 18, "hero": "laminator", "hero_cn": "真空层压", "code": "LM-03",
    "qty": "QTY 01", "step": "STEP A3", "en": "VACUUM LAMINATOR",
    "ratings": 4, "specs_rows": 2, "stages": 5, "zones": 5, "specs": 5,
    "metric": "output", "first_spec": "1,380", "bom_items": 18, "bom_groups": 4,
    "pick": "stringer",
}


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def qty_text(q):
    """dossier 的 qty 可能是 1 / "1" / "03"，统一成页面上的 QTY 01 形式。"""
    s = str(q).strip()
    if s.isdigit():
        return "QTY %02d" % int(s)
    return s


def expect_from_spec(spec):
    ents = {e["id"]: e for e in spec.get("entities") or []}
    dossier = spec.get("dossier") or {}
    groups = spec.get("bom") or []
    items = [it for g in groups for it in g.get("items") or []]

    # 档案示例：优先「既有档案、又在 BOM 里、且是 machine」的实体，保证点得开、字段最全
    cand = [it.get("entity") for it in items
            if it.get("entity") in dossier and ents.get(it["entity"], {}).get("type") == "machine"]
    hero = cand[0] if cand else (items[0]["entity"] if items and items[0].get("entity") else next(iter(ents)))
    d = dossier.get(hero) or {}
    # 拾取目标：换一台机器，避免和已选中实体重合
    pick = next((i for i, e in ents.items() if e.get("type") == "machine" and i != hero), hero)

    metrics = spec.get("metrics") or []
    metric = next((m["id"] for m in metrics if m.get("wave") or m.get("rate")),
                  metrics[0]["id"] if metrics else "output")
    specs = spec.get("specs") or []
    first_spec = str(specs[0]["value"]).split()[0] if specs else ""

    return {
        "n_entities": len(ents),
        "hero": hero,
        "hero_cn": d.get("cn") or ents.get(hero, {}).get("name") or hero,
        "code": d.get("code") or "",
        "qty": qty_text(d.get("qty", "1")),
        "step": d.get("step") or "",
        "en": d.get("en") or "",
        "ratings": len(d.get("ratings") or []),
        "specs_rows": len(d.get("specs") or []),
        "stages": len(spec.get("stages") or []),
        "zones": len(spec.get("zones") or []),
        "specs": len(specs),
        "metric": metric,
        "first_spec": first_spec,
        "bom_items": len(items),
        "bom_groups": len(groups),
        "pick": pick,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("html", nargs="?", default=str(ROOT / "dist/photovoltaic.html"))
    ap.add_argument("--spec", default=None, help="场景 JSON，用于推导验收期望；省略则用光伏示例兜底")
    ap.add_argument("--out", default=str(ROOT / "evidence/scene"))
    ap.add_argument("--timeout", type=int, default=45000)
    args = ap.parse_args()
    html = Path(args.html).resolve()
    out = Path(args.out).resolve()
    if args.spec:
        out = out / Path(args.spec).stem
    out.mkdir(parents=True, exist_ok=True)

    exp = dict(FALLBACK)
    if args.spec:
        spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
        exp = dict(FALLBACK, **expect_from_spec(spec))
        print("[spec] %s -> %s" % (Path(args.spec).name, json.dumps(exp, ensure_ascii=False)), flush=True)
    n_stage_pad = "%02d" % exp["stages"]

    report = {"html": str(html), "expect": exp, "checks": [], "errors": []}

    def check(name, ok, detail=""):
        report["checks"].append({"name": name, "pass": bool(ok), "detail": detail})
        print(("PASS " if ok else "FAIL ") + name + (" | " + str(detail) if detail else ""), flush=True)

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, headless=True,
                                    args=["--no-sandbox", "--use-angle=metal", "--enable-gpu",
                                          "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader",
                                          "--allow-file-access-from-files"])
        page = browser.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
        page.on("pageerror", lambda e: report["errors"].append(str(e)))
        external = []
        page.on("request", lambda r: external.append(r.url) if r.url.startswith(("http://", "https://")) else None)
        base = html.as_uri()
        page.goto(base, wait_until="load")
        page.wait_for_function("window.__ready === true", timeout=args.timeout)
        page.wait_for_timeout(900)
        state = page.evaluate("({stats:window.__stats,bootMs:window.__bootMs,fatal:window.__fatal,errors:window.__forgeErrors,entities:window.__forge.entities(),gpu:window.__GPU})")
        report["state"] = state
        check("启动且无运行时错误", not state["fatal"] and not state["errors"] and not report["errors"], state)
        check("零外部请求", not external, external)
        check("通用实体已注册", len(state["entities"]) >= exp["n_entities"], len(state["entities"]))
        page.screenshot(path=str(out / "overview.png"))

        # 真实 DOM 工序导航点击。
        page.locator('[data-entity="%s"]' % exp["hero"]).click()
        page.wait_for_timeout(350)
        selected = page.locator("#inspector-name").text_content() or ""
        visible = page.locator("#inspector").is_visible()
        check("点击工序打开设备详情", visible and exp["hero_cn"][:2] in selected, selected)
        page.screenshot(path=str(out / "selected.png"))

        # 真实 canvas 点击：先复位，再用 CPU 投影找实体中心。
        page.evaluate("window.__forge.setPreset('overview'); window.__forge.select(null)")
        page.wait_for_timeout(250)
        pt = page.evaluate("window.__forge.entityScreen('%s')" % exp["pick"])
        hit = page.evaluate("([x,y]) => window.__forge.pick(x,y)", [pt["x"], pt["y"]]) if pt else None
        if hit:
            page.mouse.click(pt["x"], pt["y"])
            page.wait_for_timeout(150)
        check("canvas 射线拾取实体", bool(hit), {"point": pt, "hit": hit})

        before = page.locator('[data-metric="%s"]' % exp["metric"]).text_content()
        try:
            page.wait_for_function(
                "([sel,old]) => document.querySelector(sel).textContent !== old",
                arg=['[data-metric="%s"]' % exp["metric"], before], timeout=5000)
        except Exception:
            pass
        after = page.locator('[data-metric="%s"]' % exp["metric"]).text_content()
        check("顶部指标动态更新", before != after, {"before": before, "after": after})
        page.keyboard.press("Space")
        page.wait_for_timeout(100)
        paused = page.evaluate("window.__stats.playing")
        check("空格暂停动画", paused is False, paused)
        page.keyboard.press("e")
        page.wait_for_timeout(1100)
        exploded = page.evaluate("window.__stats.exploded")
        check("E 键整线拆解", exploded is True, exploded)
        page.screenshot(path=str(out / "exploded.png"))
        page.keyboard.press("e")
        page.wait_for_timeout(900)

        # ---- 参照级信息架构 ----
        strip = page.evaluate("({n:document.querySelectorAll('#spec-strip .spec').length,text:document.querySelector('#spec-strip').innerText})")
        check("顶栏规格条渲染", strip["n"] == exp["specs"] and (not exp["first_spec"] or exp["first_spec"] in strip["text"]), strip)
        nav = page.evaluate("({groups:document.querySelectorAll('#scene-nav .nav-group').length,items:document.querySelectorAll('#scene-nav button[data-entity]').length,codes:document.querySelectorAll('#scene-nav .code').length})")
        check("BOM 分组清单渲染", nav["groups"] >= exp["bom_groups"] and nav["items"] >= exp["bom_items"] and nav["codes"] >= exp["bom_items"], nav)
        zones = page.evaluate("document.querySelectorAll('#zone-map .zone').length")
        check("分区图渲染", zones == exp["zones"], zones)

        page.locator('[data-entity="%s"]' % exp["hero"]).click()
        page.wait_for_timeout(300)
        dossier = page.evaluate("""() => {
            const g = (s) => (document.querySelector(s) || {}).textContent || '';
            const rows = (s) => document.querySelectorAll(s + ' .metric-row').length;
            const r = document.querySelector('#inspector').getBoundingClientRect();
            const p = document.querySelector('#protocol').getBoundingClientRect();
            return {code:g('#inspector-code'), qty:g('#inspector-qty'), step:g('#inspector-step'),
                    en:g('#inspector-en'), cn:g('#inspector-name'), ratings:rows('#inspector-metrics'),
                    specs:rows('#inspector-specs'), hint:g('#inspector-hint'),
                    overlap: !(r.right < p.left || p.right < r.left || r.bottom < p.top || p.bottom < r.top)};
        }""")
        check("元件档案编号/数量/工步",
              dossier["code"] == exp["code"] and dossier["qty"] == exp["qty"] and dossier["step"] == exp["step"], dossier)
        check("元件档案中英名与参数表",
              (not exp["en"] or dossier["en"] == exp["en"]) and exp["hero_cn"][:2] in dossier["cn"]
              and dossier["ratings"] >= exp["ratings"] and dossier["specs"] >= exp["specs_rows"], dossier)
        check("档案与拆解协议不重叠", not dossier["overlap"], dossier["overlap"])
        page.screenshot(path=str(out / "dossier.png"))

        stages = page.evaluate("document.querySelectorAll('#proto-stages button').length")
        check("拆解协议 %d 阶段按钮" % exp["stages"], stages == exp["stages"], stages)
        page.locator("#proto-stages button").nth(0).click()
        page.wait_for_timeout(1200)
        st = page.evaluate("({t:window.__stats.stageTarget, p:document.querySelector('#proto-progress').innerText, toast:document.querySelector('#toast').classList.contains('show')})")
        check("点阶段按钮按序拆解", st["t"] == 1 and "01" in st["p"], st)
        check("操作有 toast 反馈", st["toast"] is True, st)
        page.screenshot(path=str(out / "stage1.png"))

        page.keyboard.press("f")
        page.wait_for_timeout(1300)
        full = page.evaluate("({t:window.__stats.stageTarget, p:document.querySelector('#proto-progress').innerText})")
        check("F 键全阶段拆解", full["t"] == exp["stages"] and n_stage_pad in full["p"], full)
        page.screenshot(path=str(out / "stage-full.png"))

        page.keyboard.press("c")
        page.wait_for_timeout(200)
        cruise = page.evaluate("window.__stats.cruise")
        check("C 键自动巡航", cruise is True, cruise)
        page.keyboard.press("c")

        page.keyboard.press("l")
        page.wait_for_timeout(200)
        labels_off = page.evaluate("document.getElementById('labels').style.display === 'none'")
        page.keyboard.press("l")
        check("L 键标注开关", labels_off is True, labels_off)

        page.locator('#act-detach').click()
        page.wait_for_timeout(500)
        single = page.evaluate("window.__stats.single")
        check("单体拆解动作", single == exp["hero"], single)
        page.locator('#act-detach').click()

        page.keyboard.press("r")
        page.wait_for_timeout(1400)
        reset = page.evaluate("({s:window.__stats.stageTarget, e:window.__stats.exploded, single:window.__stats.single})")
        check("R 键复位场景", reset["s"] == 0 and reset["e"] is False and reset["single"] is None, reset)
        page.screenshot(path=str(out / "reset.png"))

        # ---- 面板布局：不越界、不互相压、不横向溢出 ----
        def layout(width, height):
            page.set_viewport_size({"width": width, "height": height})
            page.wait_for_timeout(260)
            return page.evaluate("""(vp) => {
                const sel = ['#spec-strip','#scene-actions','#scene-nav','#zone-map','#inspector','#protocol','#metrics'];
                const boxes = [];
                for (const s of sel) {
                    const el = document.querySelector(s);
                    if (!el) continue;
                    const cs = getComputedStyle(el);
                    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
                    const r = el.getBoundingClientRect();
                    if (r.width < 2 || r.height < 2) continue;
                    boxes.push({s, r: {l: r.left, t: r.top, r: r.right, b: r.bottom},
                                clipX: el.scrollWidth > el.clientWidth + 1,
                                outside: r.left < -1 || r.top < -1 || r.right > vp.w + 1 || r.bottom > vp.h + 1});
                }
                const hits = [];
                for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
                    const a = boxes[i].r, b = boxes[j].r;
                    const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
                    const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
                    if (ox > 2 && oy > 2) hits.push([boxes[i].s, boxes[j].s, Math.round(ox) + 'x' + Math.round(oy)]);
                }
                return {boxes, hits, overflow: document.documentElement.scrollWidth > innerWidth};
            }""", {"w": width, "h": height})

        for w, h in [(1440, 900), (1180, 800)]:
            lay = layout(w, h)
            bad = [b["s"] for b in lay["boxes"] if b["outside"] or b["clipX"]]
            check("面板不越界且不横向溢出 %dx%d" % (w, h), not bad and not lay["overflow"], {"bad": bad, "overflow": lay["overflow"], "panels": len(lay["boxes"])})
            check("面板互不重叠 %dx%d" % (w, h), not lay["hits"], lay["hits"])
        page.screenshot(path=str(out / "layout-1180.png"))
        page.set_viewport_size({"width": 1440, "height": 900})

        # 同一冻结时间必须像素一致；不同时间必须有动画变化。
        for name, query in [("frozen-a", {"time": 3, "play": 0, "shot": 1}),
                            ("frozen-b", {"time": 3, "play": 0, "shot": 1}),
                            ("motion-0", {"time": 0, "play": 0, "shot": 1})]:
            page.goto(base + "?" + urlencode(query), wait_until="load")
            page.wait_for_function("window.__ready === true", timeout=args.timeout)
            page.wait_for_timeout(150)
            page.screenshot(path=str(out / (name + ".png")))
        same = sha(out / "frozen-a.png") == sha(out / "frozen-b.png")
        motion = sha(out / "frozen-a.png") != sha(out / "motion-0.png")
        check("固定时间截图确定性", same, {"a": sha(out / "frozen-a.png")[:16], "b": sha(out / "frozen-b.png")[:16]})
        check("不同时间画面确实变化", motion, {"t0": sha(out / "motion-0.png")[:16], "t3": sha(out / "frozen-a.png")[:16]})

        # 爆炸态也必须是可复现的 URL，而非只能手点。
        page.goto(base + "?explode=1&time=3&play=0&shot=1", wait_until="load")
        page.wait_for_function("window.__ready === true", timeout=args.timeout)
        ex = page.evaluate("window.__stats.exploded")
        check("URL 直达拆解状态", ex is True, ex)
        page.screenshot(path=str(out / "exploded-clean.png"))

        page.set_viewport_size({"width": 390, "height": 844})
        page.goto(base + "?time=3&play=0", wait_until="load")
        page.wait_for_function("window.__ready === true", timeout=args.timeout)
        overflow = page.evaluate("document.documentElement.scrollWidth > innerWidth")
        check("移动端无横向溢出", not overflow, overflow)
        page.screenshot(path=str(out / "mobile.png"))
        browser.close()

    report["ok"] = all(c["pass"] for c in report["checks"]) and not report["errors"]
    report_path = out / "interaction-report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("结果 ->", report_path, flush=True)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
