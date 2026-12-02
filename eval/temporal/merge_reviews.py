"""汇总独立AI审阅意见，核对所审回答与交付回答一致；不重新生成或评分。"""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


sources = {}
for name in ['acceptance-q01-q20.json', 'acceptance-q21-q40.json',
             'targeted-q14.json', 'targeted-q27-q29.json']:
    data = read(ROOT/'reviews'/name)
    entries = data['items'] if 'items' in data else [{'id': 'Q14', **data}]
    for entry in entries:
        sources[entry['id']] = (name, entry)

questions = read(ROOT/'questions.json')['questions']
assert set(sources) == {q['id'] for q in questions}
items = []
for q in questions:
    qid = q['id']
    review_file, review = sources[qid]
    result_path = ROOT/'results/delivery-results'/f'{qid}.json'
    result = read(result_path)
    source_run = result['validationReplay']['sourceRun']
    original_path = ROOT/'results'/source_run/f'{qid}.json'
    original = read(original_path)
    claims = result.get('answer', {}).get('claims', [])
    assert result['request'] == q['request'] == original['request'], qid
    assert review['totalPoints'] == len(q['expected']['answerPoints']), qid
    assert review['totalClaims'] == len(claims), qid
    if claims:
        raw_claims = original['trace']['attempts'][-1]['value']['claims']
        for key in ['text', 'evidenceIds', 'quotes']:
            assert [c[key] for c in claims] == [c[key] for c in raw_claims], (qid, key)
    fields = ['answeredPoints', 'totalPoints', 'supportedClaims', 'totalClaims',
              'temporalCorrect', 'pricingCorrect', 'overallPass']
    items.append({
        'id': qid, **{key: review[key] for key in fields},
        'answerStatus': result.get('answer', {}).get('status', result['plan'].get('status', 'unknown')),
        'generationStatus': result.get('answer', {}).get('generationStatus', 'not_requested'),
        'reviewFile': review_file, 'reviewFileSha256': digest(ROOT/'reviews'/review_file),
        'sourceRun': source_run, 'sourceResultSha256': digest(original_path),
        'deliveryResultSha256': digest(result_path),
        'modelTextAndCitationsUnchanged': True,
        'issues': review.get('issues', review.get('quoteSupportIssues', [])),
        'notes': review.get('notes', ''),
    })

generated = [x for x in items if x['generationStatus'] == 'generated']
summary = {key: sum(x[key] for x in items) for key in
           ['answeredPoints', 'totalPoints', 'supportedClaims', 'totalClaims']}
summary.update({
    'questions': len(items), 'overallPass': sum(x['overallPass'] for x in items),
    'generatedQuestions': len(generated),
    'generatedAnsweredPoints': sum(x['answeredPoints'] for x in generated),
    'generatedTotalPoints': sum(x['totalPoints'] for x in generated),
    'correctInsufficientQuestions': [x['id'] for x in items if x['answerStatus'] == 'insufficient' and x['overallPass']],
    'correctClarificationQuestions': [x['id'] for x in items if x['answerStatus'] == 'needs_clarification' and x['overallPass']],
})
merged = {'schemaVersion': 1, 'datasetId': read(ROOT/'questions.json')['datasetId'],
          'reviewMethod': '主Agent合并独立AI逐题复核；非双人工标注，非独立留出测试。',
          'claimSupportScope': '仅统计37题生成回答；缺少证据及澄清问题单列。结合引用、完整历史片段和结构化时间与计价元数据判断支持关系。',
          'summary': summary, 'items': items}
review_path = ROOT/'reviews/delivery-review.json'
review_path.write_text(json.dumps(merged, ensure_ascii=False, indent=2)+'\n', encoding='utf8')
for name in ['summary.json', 'run.json']:
    path = ROOT/'results/delivery-results'/name
    metadata = read(path)
    metadata.update({'semanticReview': 'independent_ai_review_complete',
                     'semanticReviewFile': '../../reviews/delivery-review.json',
                     'semanticReviewSha256': digest(review_path)})
    path.write_text(json.dumps(metadata, ensure_ascii=False, indent=2)+'\n', encoding='utf8')
print(json.dumps(summary, ensure_ascii=False, indent=2))
