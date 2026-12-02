"""将本目录两份 Markdown 文档生成可离线阅读、打印的 HTML。"""

from pathlib import Path
import html
import re

import markdown


ROOT = Path(__file__).resolve().parents[1]
FILES = [
    ("research", "01-面向动态信息的时序RAG调研报告.md"),
    ("plan", "02-时序RAG项目改进计划.md"),
]


def render_document(name: str, filename: str) -> tuple[str, str]:
    source = (ROOT / filename).read_text(encoding="utf-8")
    renderer = markdown.Markdown(extensions=["extra", "toc", "sane_lists"])
    body = renderer.convert(source)
    body = re.sub(r'<table>(.*?)</table>', r'<div class="table-scroll"><table>\1</table></div>', body, flags=re.S)
    # 每份文档使用独立锚点，避免两份报告都有“参考文献”等标题时冲突。
    body = re.sub(r'id="([^"]+)"', lambda m: f'id="{name}-{m.group(1)}"', body)
    toc = re.sub(r'href="#([^"]+)"', lambda m: f'href="#{name}-{m.group(1)}"', renderer.toc)
    body = body.replace('href="E:/', 'href="file:///E:/')
    return body, toc


CSS = """
:root{font-family:'Noto Sans SC','Microsoft YaHei UI','Segoe UI',sans-serif;color:#172938;background:#f2f5f8;line-height:1.85;font-synthesis:none}*{box-sizing:border-box}body{margin:0}a{color:#14667f;text-underline-offset:3px}button{font:inherit;cursor:pointer}button:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid #14667f;outline-offset:3px}[hidden]{display:none!important}.topbar{position:sticky;top:0;z-index:5;background:#fff;border-bottom:1px solid #d5dee6;padding:13px 32px;display:flex;justify-content:space-between;align-items:center;gap:20px}.brand{font-family:Georgia,serif;font-size:21px;color:#13293d;white-space:nowrap}.topbar nav{display:flex;align-items:center;gap:24px;font-size:14px}.topbar nav a{text-decoration:none}.switch{border:0;background:none;color:#5c6c7c;padding:7px 0;line-height:1.4;border-bottom:2px solid transparent}.switch[aria-selected=true]{color:#13293d;border-color:#14667f;font-weight:600}.print{border:1px solid #d5dee6;background:#fff;color:#13293d;border-radius:5px;padding:6px 12px;font-size:12px}.layout{max-width:1420px;margin:auto;display:grid;grid-template-columns:250px minmax(0,1fr);gap:30px;padding:30px 32px 60px}.navigation{position:sticky;top:92px;align-self:start;max-height:calc(100vh - 112px);overflow:auto;padding:0 18px 20px 0}.navigation h2{font-size:13px;color:#5c6c7c;margin:0 0 10px}.navigation .toc>ul{padding:0;list-style:none;margin:0}.navigation .toc>ul>li>a{display:none}.navigation ul ul{padding:0;list-style:none;margin:0}.navigation ul ul ul{padding-left:12px}.navigation li{margin:5px 0;font-size:12px;line-height:1.65}.navigation li li li{font-size:11px}.navigation a{text-decoration:none;color:#5c6c7c;display:block;padding:3px 0}.navigation a:hover{color:#14667f}.document{background:#fff;padding:42px 52px 64px;border:1px solid #d5dee6;border-radius:7px;min-width:0}.document h1{font-size:29px;line-height:1.4;color:#13293d;font-weight:650;margin:0 0 22px}.document h2{font-size:23px;line-height:1.55;margin:44px 0 18px;padding-top:12px;border-top:1px solid #d5dee6;color:#13293d}.document h3{font-size:18px;line-height:1.6;margin:28px 0 12px;color:#13293d}.document p{font-size:15px;margin:14px 0;overflow-wrap:anywhere}.document li{font-size:15px;margin:7px 0}.document strong{font-weight:650}.document ul,.document ol{padding-left:24px}.document code{font-family:Consolas,'Microsoft YaHei UI',monospace;font-size:.88em;background:#edf3f6;border-radius:3px;padding:2px 4px;overflow-wrap:anywhere}.document pre{background:#f2f5f8;border:1px solid #e0e7ed;border-radius:5px;padding:16px 18px;line-height:1.7;overflow:auto}.document pre code{padding:0;background:none;font-size:12px;white-space:pre}.table-scroll{overflow-x:auto;margin:22px 0}.document table{border-collapse:collapse;width:100%;font-size:13px;line-height:1.7;min-width:580px}.document th{background:#eef4f6;color:#13293d;text-align:left;font-weight:600;border-bottom:1px solid #b8cbd3;padding:10px 12px}.document td{padding:11px 12px;border-bottom:1px solid #e0e7ed;vertical-align:top;overflow-wrap:anywhere}.document td p{font-size:13px;margin:0}.document tr:nth-child(even) td{background:#fafcfd}.document blockquote{border-left:3px solid #8fb8c5;padding-left:18px;color:#5c6c7c}.document [id]{scroll-margin-top:90px}.document-meta{font-size:11px;color:#5c6c7c;margin-bottom:18px;display:flex;gap:18px;flex-wrap:wrap}.document-meta a{text-decoration:none}.endnote{font-size:12px;color:#5c6c7c;border-top:1px solid #d5dee6;padding-top:20px;margin-top:40px}.mobile-toc{display:none}.preview-link{font-size:12px;background:#e8f2f5;padding:8px 12px;border-radius:5px;display:inline-block;margin-bottom:20px;text-decoration:none;color:#14667f}
@media(max-width:1100px){.layout{grid-template-columns:210px minmax(0,1fr);padding:22px;gap:20px}.document{padding:32px}.navigation{padding-right:4px}.topbar{padding:12px 22px;gap:12px}.topbar nav{gap:16px}.document h1{font-size:26px}}
@media(max-width:760px){.topbar{padding:12px 16px;display:block;position:static}.brand{font-size:19px}.topbar nav{margin-top:10px;gap:16px;flex-wrap:wrap;font-size:12px}.topbar .print{display:none}.layout{display:block;padding:14px 10px 30px}.navigation{display:none}.document{padding:24px 18px;border-radius:5px}.document h1{font-size:24px}.document h2{font-size:20px;margin-top:32px}.document h3{font-size:17px}.document p,.document li{font-size:14px}.document table{font-size:12px}.mobile-toc{display:block;border-bottom:1px solid #d5dee6;padding-bottom:16px;margin-bottom:22px;font-size:13px}.mobile-toc summary{color:#14667f;cursor:pointer}.mobile-toc li{font-size:12px}.mobile-toc .toc>ul{padding-left:17px}.mobile-toc .toc>ul>li>a{display:none}.document [id]{scroll-margin-top:15px}.document pre{padding:12px}.document-meta{font-size:10px}}
@media print{@page{size:A4;margin:18mm 16mm}.topbar,.navigation,.mobile-toc,.preview-link,.document-meta{display:none!important}.layout{display:block;padding:0;max-width:none}.document{padding:0;border:0}.document p,.document li{font-size:10pt;line-height:1.65}.document h1{font-size:20pt}.document h2{font-size:16pt;break-after:avoid;margin-top:24px}.document h3{font-size:12pt;break-after:avoid}.document table{min-width:0;font-size:8.5pt}.document th,.document td{padding:7px}.table-scroll{overflow:visible}.document pre{white-space:pre-wrap;overflow:visible;break-inside:avoid}.document pre code{white-space:pre-wrap;font-size:8pt}.document a{color:inherit;text-decoration:none}.document tr{break-inside:avoid}.endnote{font-size:8pt}}
"""


def main() -> None:
    documents = {}
    for name, filename in FILES:
        body, toc = render_document(name, filename)
        documents[name] = {"body": body, "toc": toc, "filename": filename}
    navigation = "".join(f'<div id="nav-{name}" {"hidden" if name != "research" else ""}>{doc["toc"]}</div>' for name, doc in documents.items())
    articles = []
    for name, doc in documents.items():
        article = f'''<article class="document" id="doc-{name}" aria-label="{'技术调研报告' if name == 'research' else '项目改进计划'}" {'hidden' if name != 'research' else ''}>
<div class="document-meta"><span>2026 年 12 月 2 日</span><a href="{html.escape(doc['filename'])}">Markdown 源文档</a><span>可离线阅读与打印</span></div>
<details class="mobile-toc"><summary>展开本篇目录</summary>{doc['toc']}</details>
{'<a class="preview-link" href="03-历史问答交互原型.html">打开历史问答交互原型</a>' if name == 'plan' else ''}
{doc['body']}
<div class="endnote">headline-chaser 课程研究材料。本文与同目录 Markdown 源文档内容一致。</div></article>'''
        articles.append(article)
    script = """
function selectDocument(name,replace=false){
  const current=name==='plan'?'plan':'research';
  for(const key of ['research','plan']){document.getElementById('doc-'+key).hidden=key!==current;document.getElementById('nav-'+key).hidden=key!==current;document.getElementById('switch-'+key).setAttribute('aria-selected',String(key===current));}
  document.title=(current==='plan'?'时序 RAG 项目改进计划':'时序 RAG 前沿技术调研报告')+' · headline-chaser';
  if(replace){location.hash=current;window.scrollTo({top:0,behavior:'instant'});}
}
function followHash(){const hash=decodeURIComponent(location.hash.slice(1));selectDocument(hash.startsWith('plan')?'plan':'research');if(hash&&hash!=='plan'&&hash!=='research')document.getElementById(hash)?.scrollIntoView();else window.scrollTo({top:0,behavior:'instant'});}
document.getElementById('switch-research').addEventListener('click',()=>selectDocument('research',true));
document.getElementById('switch-plan').addEventListener('click',()=>selectDocument('plan',true));
document.getElementById('print').addEventListener('click',()=>window.print());
window.addEventListener('hashchange',followHash);followHash();
"""
    output = f'''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>时序 RAG 调研与改进计划</title><style>{CSS}</style></head><body>
<header class="topbar"><div class="brand">headline-chaser</div><nav aria-label="文档切换"><button id="switch-research" class="switch" aria-selected="true">前沿技术调研</button><button id="switch-plan" class="switch" aria-selected="false">项目改进计划</button><a href="03-历史问答交互原型.html">交互原型</a><button class="print" id="print">打印当前文档</button></nav></header>
<div class="layout"><aside class="navigation"><h2>本篇目录</h2>{navigation}</aside><main>{''.join(articles)}</main></div><script>{script}</script></body></html>'''
    target = ROOT / "阅读版.html"
    target.write_text(output, encoding="utf-8")
    print(f"已生成：{target}")


if __name__ == "__main__":
    main()
