"""核对冻结语料、原库只读状态、保存结果与当前代码的一致性。"""
import hashlib
import json
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[1]
read = lambda p: json.loads(p.read_text(encoding='utf-8-sig'))
manifest = read(ROOT/'corpus.manifest.json')
corpus = read(ROOT/'corpus.json')
assert hashlib.sha256((ROOT/'corpus.json').read_bytes()).hexdigest() == manifest['sha256']
source = REPO/'.demo-data'/manifest['sourceLabel']
with sqlite3.connect((source/'headline.sqlite').as_uri()+'?mode=ro', uri=True) as db:
    assert db.execute('PRAGMA quick_check').fetchone()[0] == 'ok'
    assert db.execute('PRAGMA user_version').fetchone()[0] == manifest['sourceSchema']
    for name, count in manifest['rows'].items():
        where = " WHERE column_kind IN ('price','rank','event')" if name == 'row_archive' else ''
        assert db.execute(f'SELECT COUNT(*) FROM {name}{where}').fetchone()[0] == count
for raw in corpus['rawVerification']:
    assert hashlib.sha256((source/raw['path']).read_bytes()).hexdigest() == raw['actualSha256'] == raw['expectedSha256']
questions = read(ROOT/'questions.json')['questions']
assert len(questions) == 40 and len({q['id'] for q in questions}) == 40
assert sum(q['crossDocumentTime'] for q in questions) == 21
assert sum(len(q['expected']['evidenceGroups']) for q in questions) == 82
last = ROOT/'results/delivery-results'
for file, content in read(last/'code.json').items():
    assert (REPO/file).read_text(encoding='utf8') == content, file+' differs from final snapshot'
for q in questions:
    r = read(last/(q['id']+'.json'))
    assert r['request'] == q['request']
    evidence = {e['id']: e for e in r.get('retrieval', {}).get('evidence', [])}
    for c in r.get('answer', {}).get('claims', []):
        assert all(eid in evidence for eid in c['evidenceIds'])
        assert all(x['quote'] in evidence[x['evidenceId']]['excerpt'] for x in c['quotes'])
result = {'corpusSha256': manifest['sha256'], 'originalDatabaseSchemaUnchanged': manifest['sourceSchema'], 'originalDatabaseQuickCheck': 'ok', 'originalTableCountsUnchanged': True, 'rawHashesMatched': len(corpus['rawVerification']), 'questions': 40, 'crossDocumentTime': 21, 'requiredGroups': 82, 'finalCodeMatchesSnapshot': True, 'finalInputsMatchQuestions': True, 'citationIdentityAndLiteralQuotes': 'passed'}
(ROOT/'verification/artifacts.json').write_text(json.dumps(result, ensure_ascii=False, indent=2)+'\n', encoding='utf8')
print(json.dumps(result, ensure_ascii=False, indent=2))
