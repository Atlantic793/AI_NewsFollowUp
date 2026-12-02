"""验证离线阅读版和交互原型，并保存桌面与窄屏截图。"""

from pathlib import Path
import json

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
CHROME = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")
EDGE = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")


def main() -> None:
    previews = ROOT / "预览"
    previews.mkdir(exist_ok=True)
    checks = []
    errors = []

    def check(name: str, condition: bool) -> None:
        if not condition:
            raise AssertionError(name)
        checks.append(name)

    with sync_playwright() as p:
        executable = CHROME if CHROME.exists() else EDGE
        browser = p.chromium.launch(headless=True, executable_path=str(executable))
        page = browser.new_page(viewport={"width": 1440, "height": 1080}, device_scale_factor=1)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto((ROOT / "03-历史问答交互原型.html").as_uri())
        check("默认价格变化为25%", "25%" in page.locator("#answer-title").inner_text())
        check("默认变化保留两端价格", "2.00" in page.locator("#claims").inner_text() and "1.50" in page.locator("#claims").inner_text())
        check("默认显示采集缺口", "19—21" in page.locator("#notice").inner_text())
        page.locator('#claims [data-evidence="notice"]').first.click()
        check("引用联动原文", "价格调整公告" in page.locator("#evidence-body").inner_text())
        page.screenshot(path=str(previews / "原型-桌面.png"), full_page=True)

        page.locator("#tab-compare").click()
        check("对照表可切换", page.locator("#panel-compare").is_visible())
        check("对照计算正确", "-0.50" in page.locator("#compare").inner_text())
        page.locator('[data-scenario="effective"]').click()
        check("生效前查询保留旧价", "2.00" in page.locator("#answer-title").inner_text())
        check("未来生效公告可见", "15 日才生效" in page.locator("#claims").inner_text())
        page.locator("#from").fill("2026-11-15")
        page.locator("#apply").click()
        check("切换到生效日使用新价", "1.50" in page.locator("#answer-title").inner_text())

        page.locator("#mode").select_option("asof")
        page.locator("#known").fill("2026-11-11")
        page.locator("#apply").click()
        check("知识截止前不使用未来公告", "1.50" not in page.locator("#claims").inner_text())
        check("未来日期只给出已知旧价", "只有旧价依据" in page.locator("#answer-title").inner_text())
        check("时间图没有未来观测节点", page.locator('#chart [data-evidence="current"]').count() == 0)
        check("读屏描述不含未来观测", "15日观测" not in page.locator("#chart svg").get_attribute("aria-label"))
        page.locator("#known").fill("2026-11-13")
        page.locator("#apply").click()
        check("已公布但未执行区分计划价格", "公告计划价格" in page.locator("#answer-title").inner_text())

        page.locator('[data-scenario="state"]').click()
        page.locator("#from").fill("2026-11-01")
        page.locator("#apply").click()
        check("首个观测前不编造历史", "没有可用记录" in page.locator("#answer-title").inner_text())
        page.locator('[data-scenario="gap"]').click()
        check("缺测不等于未变化", "没有新的成功观测" in page.locator("#answer-title").inner_text())
        check("缺测说明显示", "不能据此断言" in page.locator("#notice").inner_text())

        page.locator("#reset").click()
        page.set_viewport_size({"width": 1024, "height": 1000})
        check("中屏没有页面横向溢出", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        page.locator('#claims [data-evidence="old"]').first.click()
        check("中屏证据抽屉打开", page.locator("#evidence-panel").get_attribute("aria-modal") == "true")
        page.keyboard.press("Escape")
        check("关闭证据后焦点恢复", page.evaluate("document.activeElement.matches('#claims [data-evidence=old]')"))

        page.set_viewport_size({"width": 390, "height": 844})
        check("窄屏没有页面横向溢出", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        page.locator("#filter-toggle").click()
        check("窄屏筛选可展开", page.locator("#from").is_visible())
        page.locator("#filter-toggle").click()
        page.locator("#toast").evaluate("el => el.hidden = true")
        page.screenshot(path=str(previews / "原型-窄屏.png"), full_page=True)
        page.locator('#claims [data-evidence="notice"]').first.click()
        check("窄屏证据可读", page.locator("#evidence-body").is_visible())
        page.screenshot(path=str(previews / "原型-窄屏证据.png"), full_page=False)
        page.locator("#close-evidence").click()

        page.set_viewport_size({"width": 1440, "height": 1000})
        page.goto((ROOT / "阅读版.html").as_uri())
        check("阅读版默认打开调研", page.locator("#doc-research").is_visible())
        check("阅读版包含16项文献", "16. Piryani" in (ROOT / "01-面向动态信息的时序RAG调研报告.md").read_text(encoding="utf-8"))
        check("阅读版无横向溢出", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        page.screenshot(path=str(previews / "阅读版-桌面.png"), full_page=False)
        page.locator("#switch-plan").click()
        check("阅读版切换到计划", page.locator("#doc-plan").is_visible())
        page.locator("#nav-plan a").filter(has_text="页面与交互设计").first.click()
        check("目录链接定位到计划", page.url.split("#")[-1].startswith("plan-"))
        # 所有文章锚点只取文档主体，侧栏及移动目录引用同一组 ID。
        missing = page.evaluate("""() => Array.from(document.querySelectorAll('a[href^="#research-"],a[href^="#plan-"]')).filter(a=>!document.getElementById(decodeURIComponent(a.hash.slice(1)))).map(a=>a.hash)""")
        check("阅读版目录锚点完整", not missing)
        page.set_viewport_size({"width": 390, "height": 844})
        page.goto((ROOT / "阅读版.html").as_uri() + "#plan")
        check("阅读版窄屏无页面横向溢出", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        page.screenshot(path=str(previews / "阅读版-窄屏.png"), full_page=False)
        check("页面没有JavaScript异常", not errors)
        browser.close()

    result = {
        "date": "2026-12-02",
        "scope": "离线阅读版与构造数据交互原型；不含项目真实RAG后端",
        "checks_passed": len(checks),
        "checks": checks,
        "javascript_errors": errors,
        "viewports": ["1440x1080", "1024x1000", "390x844"],
    }
    (previews / "交付验证.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"passed": len(checks), "errors": errors, "preview_dir": str(previews)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
