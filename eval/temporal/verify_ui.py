"""浏览器回放真实模型保存的JSON；不重新调用模型，不把回放标为在线端到端验收。"""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
OUT = ROOT/'verification'
OUT.mkdir(exist_ok=True)
checks = []
errors = []


def check(label, passed):
    assert passed, label
    checks.append(label)


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path='C:/Program Files/Google/Chrome/Application/chrome.exe')
    page = browser.new_page(viewport={'width': 1440, 'height': 1000})
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto((ROOT/'report.html').as_uri())
    check('阅读页完整包含40题', page.locator('article').count() == 40)
    check('阅读页桌面无横向溢出', page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    page.screenshot(path=str(OUT/'report-desktop.png'))
    page.get_by_role('link', name='Q29', exact=True).click()
    check('Q29展示实际状态未核验', '实际执行状态未核验' in page.locator('#Q29').inner_text())
    page.locator('#Q29 summary').first.click()
    check('可展开引用原句', page.locator('#Q29 blockquote').first.is_visible())
    page.set_viewport_size({'width': 390, 'height': 844})
    page.goto((ROOT/'report.html').as_uri())
    check('阅读页窄屏无横向溢出', page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    page.screenshot(path=str(OUT/'report-mobile.png'))
    answer = json.loads((ROOT/'results/delivery-results/Q23.json').read_text(encoding='utf8'))['answer']
    status = {'index': json.loads((ROOT/'results/delivery-results/summary.json').read_text())['index'], 'models': [answer['plan']['entity']], 'generationConfigured': True, 'demoData': False}
    page.route('**/api/ledger/temporal/status', lambda route: route.fulfill(json=status))
    page.route('**/api/ledger/temporal/answers/*', lambda route: route.fulfill(json=answer))
    page.set_viewport_size({'width': 1440, 'height': 1000})
    page.goto('http://127.0.0.1:4191/ask?answer='+answer['answerId'])
    page.get_by_text('基于历史证据的回答', exact=True).wait_for()
    check('问答页支持公告发布日期选项', page.locator('option[value="published"]').count() == 1)
    check('重开回答恢复发布日期模式', page.locator('select').last.input_value() == 'published')
    check('回答按实际发布日期显示', '按公告发布日期' in page.locator('.temporal-plan').inner_text())
    check('问答页桌面无横向溢出', page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    page.locator('.temporal-citations button').first.click()
    link = page.locator('aside.temporal-evidence-panel a').last
    check('引用打开实际采集的来源页', link.get_attribute('href') == answer['evidence'][0]['sourceUrl'])
    page.screenshot(path=str(OUT/'answer-published-desktop.png'))
    page.set_viewport_size({'width': 390, 'height': 844})
    page.locator('.temporal-citations button').first.click()
    check('窄屏点击引用打开原文抽屉', page.locator('dialog').is_visible())
    check('抽屉有逐字引文高亮', page.locator('dialog mark').count() > 0)
    page.screenshot(path=str(OUT/'answer-published-mobile.png'))
    page.get_by_role('button', name='关闭', exact=True).click()
    check('原文抽屉可关闭', not page.locator('dialog').is_visible())
    check('无浏览器脚本错误', not errors)
    browser.close()

(OUT/'browser.json').write_text(json.dumps({'mode': 'saved_real_provider_answer_replay', 'liveModelCall': False, 'passed': len(checks), 'checks': checks, 'errors': errors}, ensure_ascii=False, indent=2)+'\n', encoding='utf8')
print(json.dumps({'passed': len(checks), 'mode': 'saved_real_provider_answer_replay'}, ensure_ascii=False))
