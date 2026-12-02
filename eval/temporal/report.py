"""重新按当前金标评分保存的运行，不修改原运行记录或把结构检查当作语义检查。"""
from __future__ import annotations

import argparse
import csv
import hashlib
import html
import json
import re
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).parent
CATEGORIES = {'cross_document_time':'跨文档与跨时间', 'publication_range':'公告日期区间', 'month_precision':'月份精度', 'effective_boundary':'生效边界', 'missing_observation':'缺少历史采样', 'missing_baseline':'缺少比较基线', 'missing_detail':'缺少具体参数', 'entity_contamination':'实体污染', 'table_entity':'同表实体区分', 'ambiguous_vendor':'厂商歧义', 'multiple_metrics':'多个计价项', 'pricing_conditions':'计价条件', 'cross_document_conditions':'跨文档条件', 'missing_shutdown_date':'关闭日期未知'}
STATUSES = {'generated':'模型已生成', 'fallback':'回退到证据', 'not_requested':'未请求模型', 'needs_clarification':'需要澄清'}


def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def normalized_dates(text):
    months = 'January February March April May June July August September October November December'.split()
    for i, month in enumerate(months, 1):
        text = re.sub(rf'\b{month}\s+(\d{{1,2}}),?\s+(\d{{4}})\b', lambda m: f'{m[2]}-{i:02}-{int(m[1]):02}', text, flags=re.I)
    return text


def score(name, questions):
    directory = ROOT / 'results' / name
    original = read(directory / 'summary.json')
    rows = []
    for q in questions:
        r = read(directory / (q['id'] + '.json'))
        assert r['request'] == q['request'], f'{name}/{q["id"]}: 输入不同，不能按同题对比'
        evidence = r.get('retrieval', {}).get('evidence', [])
        groups = q['expected']['evidenceGroups']
        matched = [g for g in groups if any(e['versionId'] in g['versionIds'] for e in evidence)]
        cited_ids = {eid for c in r.get('answer', {}).get('claims', []) for eid in c['evidenceIds']}
        cited_groups = [g for g in groups if any(e['id'] in cited_ids and e['versionId'] in g['versionIds'] for e in evidence)]
        relevant = [e for e in evidence if any(e['versionId'] in g['versionIds'] for g in groups)]
        def period_found(p):
            if p['basis'] == 'published':
                return any(e['publishedAt'] == p['date'] for e in relevant)
            if p['basis'] == 'observed':
                return any(e['observedAt'][:10] == p['date'] for e in relevant)
            return any(p['date'] in normalized_dates(e['excerpt']) or p['date'] in [e.get('validFrom'), e.get('validUntil')] for e in relevant)
        periods = q['expected']['requiredPeriods']
        found_periods = sum(period_found(p) for p in periods)
        rows.append({'id': q['id'], 'category': q['category'], 'expectedStatus': q['expected']['answerability'], 'crossDocumentTime': q['crossDocumentTime'], 'requiredGroups': len(groups), 'coveredGroups': len(matched), 'citedRequiredGroups': len(cited_groups), 'requiredPeriods': len(periods), 'coveredPeriods': found_periods, 'planCorrect': r['automatic']['planCorrect'], 'generationStatus': r.get('answer', {}).get('generationStatus', r.get('plan', {}).get('status', 'error')), 'answerStatus': r.get('answer', {}).get('status', r.get('plan', {}).get('status', 'error')), 'durationMs': r['durationMs'], 'claims': len(r.get('answer', {}).get('claims', []))})
    total = lambda key: sum(int(r[key]) for r in rows)
    return {'run': name, 'originalDatasetId': original['datasetId'], 'scoredDatasetId': read(ROOT/'questions.json')['datasetId'], 'originalQuestionsSha256': original['questionsSha256'], 'scoredQuestionsSha256': hashlib.sha256((ROOT/'questions.json').read_bytes()).hexdigest(), 'corpusSha256': original['corpusSha256'], 'codeSha256': original['codeSha256'], 'promptVersion': original['promptVersion'], 'model': original['model'], 'questions': len(rows), 'planCorrect': total('planCorrect'), 'requiredGroups': total('requiredGroups'), 'coveredGroups': total('coveredGroups'), 'citedRequiredGroups': total('citedRequiredGroups'), 'requiredPeriods': total('requiredPeriods'), 'coveredPeriods': total('coveredPeriods'), 'evidenceQuestions': sum(r['requiredGroups'] > 0 for r in rows), 'completeEvidenceQuestions': sum(r['requiredGroups'] > 0 and r['coveredGroups'] == r['requiredGroups'] for r in rows), 'crossQuestions': sum(r['crossDocumentTime'] for r in rows), 'crossComplete': sum(r['crossDocumentTime'] and r['coveredGroups'] == r['requiredGroups'] and r['coveredPeriods'] == r['requiredPeriods'] for r in rows), 'generated': original['generated'], 'fallback': original['fallback'], 'insufficient': original['insufficient'], 'clarified': original['clarified'], 'modelRequests': original.get('modelRequestsTotalIncludingTargeted', original['modelRequests']), 'mode': original['mode'], 'latencyOrigin': original.get('latencyAndUsageOrigin', 'this provider run'), 'cited': original['cited'], 'resolvable': original['resolvable'], 'totalQuotes': original['totalQuotes'], 'literalQuotes': original['literalQuotes'], 'p95DurationMs': original['p95DurationMs'], 'wallSeconds': round((datetime.fromisoformat(original['finishedAt'].replace('Z', '+00:00'))-datetime.fromisoformat(original['startedAt'].replace('Z', '+00:00'))).total_seconds(), 3), 'rows': rows}


def build(runs):
    dataset = read(ROOT/'questions.json')
    questions = dataset['questions']
    scores = [score(name, questions) for name in runs]
    output = ROOT/'comparison.json'
    output.write_text(json.dumps({'scope': 'same_inputs_rescored_against_reviewed_gold', 'semanticReview': '见reviews独立语义复核；下表不把引用可解析当作事实支持', 'runs': scores}, ensure_ascii=False, indent=2)+'\n', encoding='utf8')
    with (ROOT/'comparison.csv').open('w', encoding='utf-8-sig', newline='') as f:
        rows = [{'run': s['run'], **r} for s in scores for r in s['rows']]
        writer = csv.DictWriter(f, fieldnames=list(rows[0])); writer.writeheader(); writer.writerows(rows)
    last = scores[-1]
    esc = lambda text: html.escape(str(text))
    cards = []
    for q in questions:
        r = read(ROOT/'results'/runs[-1]/(q['id']+'.json'))
        a = r.get('answer', {})
        evidence = {e['id']: e for e in a.get('evidence', [])}
        def quote_block(x):
            e = evidence[x['evidenceId']]
            url = e.get('sourceUrl') or e['url']
            price = e.get('price')
            price_text = f'<p class="meta">计价口径：{esc(price["tier"])} · {esc(price["metric"])} · {esc(price["amount"])} {esc(price["currency"])}／{esc(price["unit"])} · {esc(price["condition"])}</p>' if price else ''
            return f'<p class="meta">{esc(e["sourceId"])} · 发布：{esc(e["publishedAt"] or "未注明")} · 观测：{esc(e["observedAt"])} · <a href="{esc(url)}" target="_blank" rel="noreferrer">采集来源页</a></p><blockquote>{esc(x["quote"])}</blockquote>{price_text}<details><summary>完整历史片段（含表头与上下文）</summary><blockquote>{esc(e["excerpt"])}</blockquote></details>'
        claims = ''.join(f'<li><p>{esc(c["text"])}</p><details><summary>核对引用原句</summary>'+''.join(quote_block(x) for x in c['quotes'])+'</details></li>' for c in a.get('claims', []))
        if not claims:
            claims = '<li>'+esc(r.get('plan', {}).get('message') or '没有检索到可用证据；未调用模型。')+'</li>'
        row = next(x for x in last['rows'] if x['id'] == q['id'])
        cards.append(f'<article id="{q["id"]}"><h2>{q["id"]} · {esc(CATEGORIES.get(q["category"], q["category"]))}</h2><p class="question">{esc(q["request"]["query"])}</p><p class="meta">必要证据 {row["coveredGroups"]}/{row["requiredGroups"]} · {esc(STATUSES.get(row["generationStatus"], row["generationStatus"]))} · {row["durationMs"]/1000:.2f} 秒</p><ol>{claims}</ol><details><summary>金标答案要点</summary><ul>'+''.join('<li>'+esc(x)+'</li>' for x in q['expected']['answerPoints'])+'</ul></details></article>')
    table_rows = ''.join(f'<tr><td>{esc(s["run"])}</td><td>{s["planCorrect"]}/40</td><td>{s["coveredGroups"]}/{s["requiredGroups"]}</td><td>{s["coveredPeriods"]}/{s["requiredPeriods"]}</td><td>{s["generated"]}</td><td>{s["fallback"]}</td><td>{s["p95DurationMs"]/1000:.2f} s</td></tr>' for s in scores)
    page = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>真实历史40题 · 时序RAG评测</title><style>body{margin:0;background:#f4f6f8;color:#182838;font:16px/1.8 "Microsoft YaHei",sans-serif}main{max-width:1040px;margin:auto;padding:32px 24px}h1{line-height:1.4}article{background:white;border:1px solid #d7dfe6;border-radius:8px;padding:24px;margin:24px 0}h2{font-size:20px}.question{font-weight:600}.meta{color:#526579;font-size:14px}blockquote{margin:14px 0;padding:14px;background:#f0f5f8;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px}summary{cursor:pointer;color:#086a80}nav{display:flex;flex-wrap:wrap;gap:12px}a{color:#086a80}table{border-collapse:collapse;width:100%;font-size:14px}td,th{padding:9px;text-align:left;border-bottom:1px solid #cfd9e2;white-space:nowrap}.scroll{overflow:auto}li{margin:12px 0}@media(max-width:600px){main{padding:18px 12px}article{padding:16px}h1{font-size:25px}}@media print{body{background:white}article{break-inside:avoid}nav{display:none}}</style><main><h1>真实采集历史40题：检索与引用回答</h1><p>使用项目2026年11月21日的真实采集归档。21题需要多个来源页面和多个公告/生效时期；没有跨日采样历史。全部40题用于开发诊断，并非独立留出测试。</p><p>交付汇总由末次全量运行、3题定点复测及确定性校验重放组成，保留逐题来源；不是一次新的40题模型调用，P95沿用全量来源实测。下表为自动结构检查；答案是否受支持，见 <a href="reviews/delivery-review.json">独立AI语义复核记录</a>。两名人工标注者审核尚未完成。</p><div class="scroll"><table><thead><tr><th>运行</th><th>日期计划</th><th>必要证据组</th><th>必要时期</th><th>生成</th><th>回退</th><th>P95</th></tr></thead><tbody>'+table_rows+'</tbody></table></div><nav>'+''.join(f'<a href="#{q["id"]}">{q["id"]}</a>' for q in questions)+'</nav>'+''.join(cards)+'</main></html>'
    (ROOT/'report.html').write_text(page, encoding='utf8')
    print(json.dumps([{k: v for k,v in s.items() if k!='rows'} for s in scores], ensure_ascii=False, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('runs', nargs='*', default=['baseline-generation','repair2-generation','delivery-results'])
    build(parser.parse_args().runs)
