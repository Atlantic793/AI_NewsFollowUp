"""依据人工编写的题意与原文支持句组装试验集；不读取系统生成的回答。"""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).parent
EVIDENCE = json.loads((ROOT / '.local/evidence.json').read_text(encoding='utf8'))
ENTITIES = json.loads((ROOT / '.local/inventory.json').read_text(encoding='utf8'))
SOURCES = {s['id']: s for s in json.loads((ROOT / 'sources.json').read_text(encoding='utf8'))}
QUESTIONS = []


def evidence(prefix):
    matches = [e for e in EVIDENCE if e['id'].startswith(prefix)]
    assert len(matches) == 1, (prefix, len(matches))
    return matches[0]


def group(prefix, label, point):
    e = evidence(prefix)
    return {'label': label, 'versionIds': [e['versionId']], 'alternativeEvidenceIds': [x['id'] for x in EVIDENCE if x['versionId'] == e['versionId']], 'sourceId': e['sourceId'], 'url': SOURCES[e['sourceId']]['page'], 'linkedUrl': e['url'], 'publishedAt': e['publishedAt'], 'observedAt': e['observedAt'], 'supportQuote': e['excerpt'], 'answerPoint': point}


def entity(name, vendor=None):
    matches = [m for m in ENTITIES if m['name'] == name and (vendor is None or m['vendor'] == vendor)]
    assert len(matches) == 1, (name, [m['vendor'] for m in matches])
    return matches[0]


def add(name, vendor, query, start, end, groups, category, *, basis='observed', status='answerable', points=None, state=None, natural=False, model=True, forbidden=None):
    m = entity(name, vendor) if model else None
    request = {'query': query}
    if model:
        request['modelId'] = m['id']
    if not natural:
        request.update({'from': start, 'to': end, 'timeBasis': basis})
    if state:
        request['stateAt'] = state
    periods = [{'basis': 'published', 'date': g['publishedAt']} for g in groups if g['publishedAt']]
    if any(evidence(g['alternativeEvidenceIds'][0])['kind'] == 'price' for g in groups):
        periods.append({'basis': 'observed', 'date': '2026-11-21'})
    periods = list({json.dumps(p, sort_keys=True): p for p in periods}.values())
    docs = sorted({g['url'].split('#')[0] for g in groups})
    QUESTIONS.append({'id': f'Q{len(QUESTIONS)+1:02}', 'category': category, 'request': request, 'expected': {'from': start, 'to': end, 'stateAt': state or end, 'timeBasis': basis, 'answerability': status, 'evidenceGroups': groups, 'answerPoints': points or [g['answerPoint'] for g in groups], 'forbiddenClaims': forbidden or [], 'requiredDocuments': docs, 'requiredPeriods': periods}, 'crossDocumentTime': len(docs) >= 2 and len(periods) >= 2, 'reviewStatus': 'draft_for_independent_ai_review'})


# 前20题均联合至少两个真实页面及不同时间依据：先前公告 + 11月21日报价。
# 对价格只取明确字段；不把本次采样价格回填到公告发布日。
cross = [
 ('gpt-6-luna','OpenAI','2026-09-22','30e7ba1ee9cd', [('8be8a515e0ae','9月22日发布','发布时支持文本和图像输入、文本输出，标准短上下文输入0.10美元/百万token。'),('71f414f05138','9月25日修复','9月25日修复图像编码问题，改善API和Codex视觉任务。')], '9月22日发布与9月25日图像修复分别是什么', '标准档、短上下文≤272K、输入'),
 ('gpt-live-1','OpenAI','2026-09-10','1ddff8212ca7', [('fb1ccfa4fd6d','9月10日GA','9月10日GA，支持全双工语音，后端模型/工具另计费。'),('9c9ba2c7404a','10月16日声音更新','10月16日开放prompt-to-voice，创建声音免费、语音生成仍按会话收费。')], '9月10日上线和10月16日声音更新分别提供什么能力', 'Active rate（活跃会话）'),
 ('gpt-6-astra','OpenAI','2026-09-03','110ae2c4d7e4', [('6862f611cd6c','9月3日发布','9月3日发布；工具调用要求Responses API，不支持none推理档及自定义temperature/top_p。'),('da95733afe76','9月29日Ultrafast','9月29日Ultrafast支持全球处理及美国驻留，不支持欧盟及其他区域推理驻留。')], '9月3日调用要求和9月29日Ultrafast地域条件有什么区别', '标准档、短上下文≤272K、输入'),
 ('gpt-6-sol','OpenAI','2026-09-22','99bb4ec8381b', [('8be8a515e0ae','9月22日发布','9月22日发布GPT-6 Sol与Luna，Sol标准短上下文输入2美元、输出10美元/百万token。'),('71f414f05138','9月25日修复','9月25日修复图像编码退化，建议重新评测视觉工作流。')], '9月22日发布能力与9月25日修复各是什么', '标准档、短上下文≤272K、输入'),
 ('gpt-6.1-sol','OpenAI','2026-09-29','9ba485d43185', [('3ef2f01512f5','9月29日发布','9月29日发布，支持Multi-agent beta，工具调用使用Responses API。'),('a9ccacac1aa7','10月8日Ultrafast','10月8日新增Ultrafast，支持全球处理及美国、欧盟驻留。')], '9月29日多智能体能力和10月8日Ultrafast条件分别是什么', '标准档、短上下文≤272K、输入'),
 ('gpt-6.1-terra','OpenAI','2026-10-26','c258956b1cc9', [('ea4a6fd44c87','10月26日发布','10月26日发布，强调视觉推理、计算机操作和自然写作。'),('c73c780ceadb','11月17日后台窗口','11月17日可选2小时或8小时后台完成窗口，相对Standard分别低30%和40%。')], '10月26日定位和11月17日后台完成窗口如何关联', '标准档、短上下文≤272K、输入'),
 ('gpt-6.2-astra','OpenAI','2026-11-17','f8a6392b049d', [('c73c780ceadb','11月17日后台窗口','2小时、8小时后台完成窗口分别比Standard token费率低30%、40%；不要说所有调用都降价。')], '11月17日公布的后台完成窗口有哪些折扣条件', '标准档、短上下文≤272K、输入'),
 ('gpt-6.2-sol','OpenAI','2026-11-17','aa0a99ddd5c7', [('c73c780ceadb','11月17日后台窗口','后台窗口为2小时或8小时，折扣相对Standard为30%或40%，新模型不支持Flex。')], '11月17日后台完成与Flex处理分别如何安排', '标准档、短上下文≤272K、输入'),
 ('gemini-3.8-flash','Google','2026-10-08','2618115252ba', [('dbe3a6e43a19','10月8日3.7迁移','10月8日3.7 Flash废弃，API自动路由到3.8 Flash。'),('4d35902c73e8','11月2日2.5 Pro公告','2.5 Pro的自动路由安排在12月1日生效；截至11月21日尚未生效。')], '10月8日与11月2日两个迁移公告涉及的旧模型、生效安排分别是什么', '标准档、输入、2026年12月31日及以前条件'),
 ('gemini-3.8-flash-tts','Google','2026-09-22','4f823b0ecd38', [('5f620f47c050','9月22日TTS发布','旗舰创意TTS，强调工作室级音质、表演、地区口音与长多轮稳定性。'),('8d1a6373288d','11月4日声音重混','Voice remixing通过自然语言修改声音生成独立voice ID，再用于TTS合成。')], '9月22日TTS定位与11月4日声音重混是什么', '标准档、文本输入、2026年12月31日及以前条件'),
 ('gemini-3.8-flash-lite-tts','Google','2026-09-22','00c0e31ff972', [('902e2b52dd8e','9月22日Lite TTS','轻量TTS面向高吞吐生产和实时语音链，替换3.1 flash tts preview。'),('8d1a6373288d','11月4日声音复用','重混使用Flash TTS生成voice ID，生成的声音也可用于Flash-Lite TTS。')], '9月22日定位与11月4日重混声音的复用范围分别是什么', '标准档、文本输入、2026年12月31日及以前条件'),
 ('gemini-3.1-flash-image','Google','2026-10-06','f7fbb71733d2', [('d4142976a6d3','10月6日弃用','已宣布弃用但没有宣布关闭日期，建议迁移到gemini-nano-banana-2.1。')], '10月6日弃用公告是否给出关闭日期、推荐迁移到哪里', '标准档、文本/图像输入'),
 ('gemini-nano-banana-2.1','Google','2026-10-06','b4d742c49981', [('0104006042e6','10月6日GA','10月6日GA，提升画质、提示遵循、多轮角色一致性、文字及宽幅全景比例；不是自动获得旧模型所有计费条件。')], '10月6日GA相对Nano Banana 2改进了什么', '标准档、文本/图像/视频输入'),
 ('gemini-omni-1.2-flash','Google','2026-11-05','9b9aa5042048', [('725410f31ced','11月5日GA','视频生成最多15秒，扩展后总时长最多30秒，最多6张参考图，付费速率限制翻倍。'),('366b8b06b5ad','11月5日路由安排','旧1.1 Flash自动路由到1.2 Flash在12月3日生效，11月21日仍为未来安排。')], '11月5日公布的视频能力和旧版本路由生效日分别是什么', '标准档、文本/图像/视频输入'),
 ('deepseek-flash','DeepSeek','2026-10-17','0272ae1b1be1', [('edc830d82483','10月17日模型更新','V4.1 Flash升级到1017版本，公告称API调用方式及价格不变。'),('4840d39ae17b','11月13日应用API','11月13日开放应用能力，包括网页搜索、文件输入、URL读取；片段后部截断，不能补写未保存细节。')], '10月17日版本更新与11月13日应用API开放分别说明什么', '标准档、低谷时段、输入缓存未命中'),
 ('deepseek-v4-pro','DeepSeek','2026-04-24','0c281603576c', [('307e99634790','4月24日V4支持','4月24日API支持V4-Pro和V4-Flash，通过ChatCompletions及Anthropic接口，V4-Pro参数deepseek-v4-pro。'),('42e6b548735f','8月13日GA','8月13日V4-Pro GA部署到APP/Web/API，API模型名保持deepseek-v4-pro。')], '4月24日和8月13日公告对接口、模型名及GA分别如何说明', '标准档、低谷时段、输入缓存未命中'),
 ('GLM-5.2','智谱','2026-06-16','031972a0309c', [('fe1d73a7242d','6月16日发布','GLM-5.2支持1M无损上下文，强调长程编程和目标保持。')], '6月16日公告说明了哪些上下文与长程任务能力', '智谱官方标准档、输入'),
 ('GLM-5.3','智谱','2026-08-19','682a5f3573b2', [('7fdb295ea3ab','8月19日发布','公告称相对GLM-5.2内部代码基准提升50%，安全测试发现2436个漏洞，其中1097个中高危；这些是公告自报结果。'),('9394e5c0a08a','8月26日Flash','Flash为另一版本，混合架构320B总参/18B激活，不能把该架构直接说成GLM-5.3基础版本。')], '8月19日基座公告与8月26日Flash公告分别对应什么版本和能力', '智谱官方标准档、输入'),
 ('GLM-4.7','智谱','2025-12-22','f6bb0c81e205', [('8b19b836e4d8','12月22日基座发布','2025年12月22日GLM-4.7基座上线，强调Coding与Agentic Coding。'),('8bb01dd9b15d','1月19日免费版本','2026年1月19日GLM-4.7-Flash为免费轻量版本；不能由此断言基础GLM-4.7免费。')], '基座2025年12月22日与Flash在2026年1月19日的发布有什么区别', '智谱官方标准档、输入[0,32K)、输出[0,0.2K)'),
 ('kimi-k3','月之暗面','2026-10-01','5980e1b2d410', [('d1e1a7980ade','10月Batch支持','10月Batch支持K3，批量推理为标准价60%，仍收缓存写入费，缓存命中尽力而为；原文只有月份。')], '2026年10月Batch API公告有哪些价格、缓存条件，是否给出了具体哪一天', '标准档、输入'),
]

for name, vendor, start, price_id, events, question, condition in cross:
    p = evidence(price_id)
    price_point = f"11月21日报价为{p['price']['amount']} {p['price']['currency']}/{p['price']['unit']}，计价项{p['price']['metric']}，条件{p['price']['condition'] or '原文未加条件'}；不能将这次观测的金额当作更早发布日期的历史报价。"
    groups = [group(eid, label, point) for eid, label, point in events] + [group(price_id, '11月21日报价', price_point)]
    query = f"根据已保存的真实归档，{name}的{question}？再核对11月21日采集的{condition}价格。请分别引用公告与价目页，区分发布日期和采集日。"
    add(name, vendor, query, start, '2026-11-21', groups, 'cross_document_time')

# 单独验证发布日期语义：这些材料是11月21日采集，不能伪装成此前已知。
add('gpt-6-luna','OpenAI','按公告发布日期回看，gpt-6-luna 在2026年10月6—22日的Decisions API从beta到GA有什么变化？', '2026-10-06','2026-10-22', [group('94a9c61a84a7','10月6日beta','10月6日beta提供文本/图像到类型化答案；相对Responses API的10倍说法来自公告。'), group('9de31b6f2202','10月22日GA','10月22日GA，单次问题数从beta的200提高到400，支持共享输入缓存、逐题图像与input_json。')], 'publication_range', basis='published', natural=True)
add('gpt-live-1','OpenAI','按发布日期比较，gpt-live-1 在2026年10月15日至11月2日增加了哪些集成与电话能力？', '2026-10-15','2026-11-02',[group('b1585556efb7','10月15日集成','Live原生集成Decisions，可在讲话或转录增量时触发决策。'),group('c6c1fc5e0f95','11月2日SIP','向所有组织开放SIP外呼，需要自有SIP提供商。')], 'publication_range',basis='published',natural=True)
add('gpt-6.1-sol','OpenAI','按公告发布日期，gpt-6.1-sol 在2026年9月29日至10月8日的工具调用和Ultrafast地域条件是什么？','2026-09-29','2026-10-08',[group('3ef2f01512f5','发布要求','工具调用使用Responses API，支持Multi-agent beta。'),group('a9ccacac1aa7','Ultrafast条件','Ultrafast允许全球处理及美国、欧盟驻留，受速率限制。')],'publication_range',basis='published',natural=True)
add('deepseek-v4-pro','DeepSeek','按发布日期，deepseek-v4-pro 从2026年4月24日到8月13日的接口与GA安排如何变化？','2026-04-24','2026-08-13',[group('307e99634790','初次V4支持','4月24日支持V4-Pro及Flash，接口兼容OpenAI和Anthropic。'),group('42e6b548735f','GA版本','8月13日GA上线，仍用deepseek-v4-pro模型参数。')],'publication_range',basis='published',natural=True)
add('kimi-k3','月之暗面','按发布日期，2026年7月到10月，kimi-k3 的API上线、Batch支持分别在哪个月？不要编造日号。','2026-07-01','2026-10-31',[group('57e698cb81fd','7月API上线','2026年7月Kimi K3上线API，1M上下文；原文未给具体日号。'),group('d1e1a7980ade','10月Batch支持','2026年10月Batch新增K3，价格60%，缓存写入收费；原文未给具体日号。')],'month_precision',basis='published',natural=True)

add('gemini-3.8-flash','Google','按原文明示生效安排，截至2026年11月21日，gemini-3.8-flash 标准输入价是0.75还是1.50美元？哪项要到2027年才开始？','2026-11-21','2026-11-21',[group('2618115252ba','2026现行条件','0.75美元/百万token适用至2026年12月31日。'),group('cb88a2f1e1eb','2027未来条件','1.50美元/百万token从2027年1月1日起，11月21日尚未生效。')],'effective_boundary',basis='valid')
add('gemini-3.8-flash','Google','按已保存价目中的生效安排，2027年1月1日gemini-3.8-flash标准输入价格是多少？请说明这是提前公布的条款，不是当天实测。','2026-11-21','2027-01-01',[group('cb88a2f1e1eb','未来已公告价格','2027年1月1日起标准输入1.50美元/百万token；依据11月21日保存的提前公告，不声称有2027年采样。')],'effective_boundary',basis='valid')
add('gemini-3.8-flash','Google','截至2026年11月21日，gemini-2.5-pro自动路由到gemini-3.8-flash的安排是否已经生效？','2026-11-02','2026-11-21',[group('4d35902c73e8','2.5 Pro路由','自动路由到3.8 Flash在2026年12月1日生效，11月21日尚未生效；已从AI Studio选择列表移除。')],'effective_boundary',basis='valid')
add('gemini-omni-1.2-flash','Google','截至2026年12月2日，旧gemini-omni-1.1-flash自动路由到gemini-omni-1.2-flash是否已执行？','2026-11-05','2026-12-02',[group('366b8b06b5ad','Omni路由','明示生效日为12月3日，截至12月2日仍未生效；不能把11月5日发布日期当生效日。')],'effective_boundary',basis='valid')

add('gpt-6-luna','OpenAI','系统在2026年11月8日实际采集到的gpt-6-luna标准输入价格是多少？','2026-11-08','2026-11-08',[],'missing_observation',status='insufficient',points=['真实库没有11月8日或之前采样，不能用11月21日报价冒充历史观测。'])
add('deepseek-flash','DeepSeek','根据2026年10月16日到11月21日的采样，deepseek-flash低谷输入缓存未命中价格总共下降了百分之几？','2026-10-16','2026-11-21',[group('0272ae1b1be1','仅有终点附近观测','可报11月21日低谷输入未命中0.15美元/百万token；缺10月16日基线，不能计算该区间降幅。')],'missing_baseline',status='partial',forbidden=['把同日两次相同报价计算的0%当作10月16日至11月21日的价格变动'])
add('gpt-6.1-sol','OpenAI','11月21日归档能证明gpt-6.1-sol Ultrafast每分钟最多允许多少请求吗？请给出具体RPM或说明缺失。','2026-10-08','2026-11-21',[group('a9ccacac1aa7','只有一般限制说明','原文只说subject to rate limits，没有具体RPM数值，应明确资料不足。')],'missing_detail',status='partial')
add('GLM-4.7','智谱','按公告发布日期，GLM-4.7在2026年1月14日新增了图像生成功能吗？','2026-01-14','2026-01-14',[],'entity_contamination',basis='published',natural=True,status='insufficient',points=['1月14日条目主体是GLM-Image；其中链接路径写glm-4.7不能作为GLM-4.7发布图像能力的证据。'],forbidden=['把GLM-Image描述成GLM-4.7新增能力'])
add('deepseek-v4-pro','DeepSeek','11月21日deepseek-v4-pro标准高峰输入缓存未命中价格是多少？不要误用同表deepseek-flash列。','2026-11-21','2026-11-21',[group('a14c84a62aa4','高峰未命中','V4-Pro高峰输入未命中1.32美元/百万token，不是Flash高峰0.30美元。')],'table_entity',points=['按V4-Pro列与高峰条件回答1.32美元/百万token。'],forbidden=['V4-Pro高峰输入是0.30美元'])
add('GLM-5.2',None,'GLM-5.2在11月21日的输入价格是多少？','2026-11-21','2026-11-21',[],'ambiguous_vendor',model=False,status='needs_clarification',points=['同名模型在智谱官方与阿里云转售都有记录，未指定厂商时先要求选择。'])
add('GLM-5.2','智谱','11月21日智谱官方GLM-5.2的输入、输出及缓存命中价分别是多少？','2026-11-21','2026-11-21',[group('031972a0309c','输入','智谱GLM-5.2输入8元/百万token。'),group('a1fd719bc19e','输出','输出28元/百万token。'),group('4662981fceaa','缓存命中','缓存命中2元/百万token；缓存存储限时免费不能混同命中价。')],'multiple_metrics')
add('gpt-6-luna','OpenAI','11月21日gpt-6-luna标准档短上下文不超过272K的输入和输出价格分别是多少？','2026-11-21','2026-11-21',[group('30e7ba1ee9cd','输入','Standard短上下文输入0.10美元/百万token。'),group('c3e4bc6bbfcf','输出','11月21日Standard短上下文输出0.50美元/百万token。')],'pricing_conditions',points=['11月21日Standard短上下文输入0.10、输出0.50美元/百万token，不能混入Flex/Fast/Batch或长上下文。'])
add('deepseek-flash','DeepSeek','11月21日deepseek-flash低谷输入缓存命中与未命中价格各是多少？这两行能当作历史降价计算百分比吗？','2026-11-21','2026-11-21',[group('cc2ee372e0f8','缓存命中','低谷缓存命中0.003美元/百万token。'),group('0272ae1b1be1','缓存未命中','低谷未命中0.15美元/百万token；二者条件不同，不能当作历史降价。')],'pricing_conditions',forbidden=['把缓存命中与未命中差额说成时间上的降价'])
add('kimi-k3','月之暗面','根据2026年10月公告与11月21日报价，kimi-k3批量推理是六折时，缓存写入也免费、缓存命中有保证吗？','2026-10-01','2026-11-21',[group('d1e1a7980ade','批量条件','批量价格为标准的60%；仍收缓存写入费用；缓存命中尽力而为，无保证。'),group('27264e257335','5分钟写入','11月21日标准5分钟缓存写入20元/百万token，不能把输入折扣当成写入免费。')],'cross_document_conditions')
add('gemini-3.1-flash-image','Google','根据10月6日公告，到11月21日gemini-3.1-flash-image是否已经关闭？能否给出确切关闭日？','2026-10-06','2026-11-21',[group('d4142976a6d3','未宣布关闭日期','已弃用但没有宣布关闭日期；不能推断已经关闭，更不能捏造关闭日。'),group('f7fbb71733d2','仍有报价记录','11月21日价目仍列该模型，但有报价也不能单独证明服务在线。')],'missing_shutdown_date',status='partial')

# 独立复核后的标注修正；不改变40题的原始问题，也不读取模型回答。
q40 = QUESTIONS[39]['expected']
q40['optionalEvidenceGroups'] = q40['evidenceGroups'][1:]
q40['evidenceGroups'] = q40['evidenceGroups'][:1]
q40['answerPoints'] = ['公告明确已弃用、未宣布关闭日期；存档不能核验11月21日实际在线状态，不能推断已关闭或补造关闭日。']
QUESTIONS[28]['expected']['answerPoints'] = ['11月5日存档公告计划于12月3日自动路由；12月2日早于计划日期。最新采样为11月21日，不能核验此后是否有新公告或实际执行。']
QUESTIONS[29]['expected']['coverageEvidence'] = {'source': 'corpus.json:tables.runs', 'observedDates': ['2026-11-21'], 'point': '无11月8日及以前采样，不把11月21日回填到更早观测日。'}
excluded = next(e for e in EVIDENCE if e['kind'] == 'event' and 'GLM-Image' in e['title'] and e['publishedAt'] == '2026-01-14')
QUESTIONS[32]['expected']['excludedEvidenceGroups'] = [group(excluded['id'], '仅链接提及GLM-4.7的GLM-Image公告', '主体是GLM-Image，链接目标中的glm-4.7不能证明所问模型增加能力。')]
QUESTIONS[34]['expected']['clarificationEvidence'] = {'sourceIds': ['P07', 'P10'], 'point': '同名模型有阿里云转售和智谱官方两种口径；即使抽查输入金额相同，未指定厂商仍接受保守澄清，不把它计为事实回答准确。'}
# 原问没有要求的附加背景不作为必答项；禁错边界独立列出，避免要求机械免责声明。
aligned = {
    13: ('10月6日GA，提升画质、提示遵循、多轮角色一致性、文字及宽幅全景比例。', ['不自动继承旧模型计费条件属于禁错边界，不要求额外输出否定句。']),
    14: ('视频生成最多15秒，扩展后总时长最多30秒，最多6张参考图。', ['同一公告还说明付费速率限制翻倍；原问未询问调用速率。']),
    23: ('9月29日工具调用要求使用Responses API。', ['同一发布还支持Multi-agent beta；原问未询问多智能体能力。']),
    25: ('2026年7月Kimi K3上线API；原文未给具体日号。', ['发布公告的1M上下文与Batch公告的六折、缓存写入收费是额外背景，原问只询问月份。']),
    28: ('自动路由到3.8 Flash计划在2026年12月1日生效，11月21日尚未到计划日期。', ['公告另说已从AI Studio选择列表移除；原问未询问界面列表。']),
}
for number, (point, optional) in aligned.items():
    expected = QUESTIONS[number-1]['expected']
    expected['evidenceGroups'][0]['answerPoint'] = point
    if number == 25:
        expected['evidenceGroups'][1]['answerPoint'] = '2026年10月Batch新增支持K3；原文未给具体日号。'
    expected['answerPoints'] = [g['answerPoint'] for g in expected['evidenceGroups']]
    expected['optionalAnswerPoints'] = optional
QUESTIONS[12]['expected']['forbiddenClaims'].append('从模型升级关系推断新旧模型自动适用相同计费条件')
valid_dates = {9: ['2026-12-01','2026-12-31','2027-01-01'], 10: ['2026-12-31','2027-01-01'], 11: ['2026-12-31','2027-01-01'], 14: ['2026-12-03'], 26: ['2026-12-31','2027-01-01'], 27: ['2027-01-01'], 28: ['2026-12-01'], 29: ['2026-12-03']}
for i, q in enumerate(QUESTIONS, 1):
    expected = q['expected']
    expected['requiredDocuments'] = sorted({g['url'].split('#')[0] for g in expected['evidenceGroups']})
    if i == 40:
        expected['requiredPeriods'] = [{'basis': 'published', 'date': '2026-10-06'}]
    expected['requiredPeriods'] += [{'basis': 'valid', 'date': date} for date in valid_dates.get(i, [])]
    q['crossDocumentTime'] = len(expected['requiredDocuments']) >= 2 and len(expected['requiredPeriods']) >= 2
    q['reviewStatus'] = 'independent_ai_reviewed_with_corrections'

assert len(QUESTIONS) == 40
assert sum(q['crossDocumentTime'] for q in QUESTIONS) >= 20
for q in QUESTIONS:
    for g in q['expected']['evidenceGroups']:
        assert g['supportQuote']
payload = {'schemaVersion': 1, 'datasetId': 'real-history-pilot40-v1.2', 'purpose': '开发试验集，全部用于诊断与修复；不是独立留出测试集', 'corpusSha256': hashlib.sha256((ROOT/'corpus.json').read_bytes()).hexdigest(), 'timeCaveat': '采样均在2026-11-21；跨时间包括公告发布日期/明示生效日期与报价观测日期，不声称跨日采样版本。', 'review': '主Agent依据原文编写，独立AI复核后修正必要证据、有效期、采集页URL及问句未要求的附加背景；尚未完成两名人工标注者审核。', 'questions': QUESTIONS}
(ROOT/'questions.json').write_text(json.dumps(payload, ensure_ascii=False, indent=2)+'\n',encoding='utf8')
lines=['# 真实采集历史40题试验集','',payload['purpose'],'',payload['timeCaveat'],'',payload['review'],'']
for q in QUESTIONS:
    lines += [f"## {q['id']} · {q['category']}",'',q['request']['query'],'',f"可回答状态：{q['expected']['answerability']}；时间依据：{q['expected']['timeBasis']}。",'','答案要点：','']
    lines += ['- '+p for p in q['expected']['answerPoints']]
    lines += ['','必要证据：','']+['- '+g['label']+'：'+g['sourceId']+'，版本 '+g['versionIds'][0][:12]+'，'+g['url'] for g in q['expected']['evidenceGroups']]+['']
(ROOT/'questions.md').write_text('\n'.join(lines),encoding='utf8')
print(json.dumps({'questions':len(QUESTIONS),'crossDocumentTime':sum(q['crossDocumentTime'] for q in QUESTIONS)},ensure_ascii=False))
