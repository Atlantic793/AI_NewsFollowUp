# 真实采集历史40题试验集

开发试验集，全部用于诊断与修复；不是独立留出测试集

采样均在2026-11-21；跨时间包括公告发布日期/明示生效日期与报价观测日期，不声称跨日采样版本。

主Agent依据原文编写，独立AI复核后修正必要证据、有效期、采集页URL及问句未要求的附加背景；尚未完成两名人工标注者审核。

## Q01 · cross_document_time

根据已保存的真实归档，gpt-6-luna的9月22日发布与9月25日图像修复分别是什么？再核对11月21日采集的标准档、短上下文≤272K、输入价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 发布时支持文本和图像输入、文本输出，标准短上下文输入0.10美元/百万token。
- 9月25日修复图像编码问题，改善API和Codex视觉任务。
- 11月21日报价为0.1 USD/每百万 token，计价项输入，条件Flagship models · 短上下文 ≤272K；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 9月22日发布：N01，版本 b7e6edf369df，https://developers.openai.com/api/docs/changelog
- 9月25日修复：N01，版本 f7d802ac7281，https://developers.openai.com/api/docs/changelog
- 11月21日报价：P01，版本 c3d17f7fa147，https://developers.openai.com/api/docs/pricing

## Q02 · cross_document_time

根据已保存的真实归档，gpt-live-1的9月10日上线和10月16日声音更新分别提供什么能力？再核对11月21日采集的Active rate（活跃会话）价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 9月10日GA，支持全双工语音，后端模型/工具另计费。
- 10月16日开放prompt-to-voice，创建声音免费、语音生成仍按会话收费。
- 11月21日报价为0.05 USD/每分钟，计价项Active rate，条件Multimodal models；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 9月10日GA：N01，版本 b4d68157e937，https://developers.openai.com/api/docs/changelog
- 10月16日声音更新：N01，版本 7d776977f544，https://developers.openai.com/api/docs/changelog
- 11月21日报价：P01，版本 4913bafe1deb，https://developers.openai.com/api/docs/pricing

## Q03 · cross_document_time

根据已保存的真实归档，gpt-6-astra的9月3日调用要求和9月29日Ultrafast地域条件有什么区别？再核对11月21日采集的标准档、短上下文≤272K、输入价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 9月3日发布；工具调用要求Responses API，不支持none推理档及自定义temperature/top_p。
- 9月29日Ultrafast支持全球处理及美国驻留，不支持欧盟及其他区域推理驻留。
- 11月21日报价为10 USD/每百万 token，计价项输入，条件Flagship models · 短上下文 ≤272K；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 9月3日发布：N01，版本 e9aba096e8d4，https://developers.openai.com/api/docs/changelog
- 9月29日Ultrafast：N01，版本 a69fc1830ed5，https://developers.openai.com/api/docs/changelog
- 11月21日报价：P01，版本 703a63ac766d，https://developers.openai.com/api/docs/pricing

## Q04 · cross_document_time

根据已保存的真实归档，gpt-6-sol的9月22日发布能力与9月25日修复各是什么？再核对11月21日采集的标准档、短上下文≤272K、输入价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 9月22日发布GPT-6 Sol与Luna，Sol标准短上下文输入2美元、输出10美元/百万token。
- 9月25日修复图像编码退化，建议重新评测视觉工作流。
- 11月21日报价为2 USD/每百万 token，计价项输入，条件Flagship models · 短上下文 ≤272K；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 9月22日发布：N01，版本 b7e6edf369df，https://developers.openai.com/api/docs/changelog
- 9月25日修复：N01，版本 f7d802ac7281，https://developers.openai.com/api/docs/changelog
- 11月21日报价：P01，版本 abf1b503aaa7，https://developers.openai.com/api/docs/pricing

## Q05 · cross_document_time

根据已保存的真实归档，gpt-6.1-sol的9月29日多智能体能力和10月8日Ultrafast条件分别是什么？再核对11月21日采集的标准档、短上下文≤272K、输入价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 9月29日发布，支持Multi-agent beta，工具调用使用Responses API。
- 10月8日新增Ultrafast，支持全球处理及美国、欧盟驻留。
- 11月21日报价为2 USD/每百万 token，计价项输入，条件Flagship models · 短上下文 ≤272K；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 9月29日发布：N01，版本 9083e4420352，https://developers.openai.com/api/docs/changelog
- 10月8日Ultrafast：N01，版本 96281a5dec11，https://developers.openai.com/api/docs/changelog
- 11月21日报价：P01，版本 3f20c73be1af，https://developers.openai.com/api/docs/pricing

## Q06 · cross_document_time

根据已保存的真实归档，gpt-6.1-terra的10月26日定位和11月17日后台完成窗口如何关联？再核对11月21日采集的标准档、短上下文≤272K、输入价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 10月26日发布，强调视觉推理、计算机操作和自然写作。
- 11月17日可选2小时或8小时后台完成窗口，相对Standard分别低30%和40%。
- 11月21日报价为1 USD/每百万 token，计价项输入，条件Flagship models · 短上下文 ≤272K；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 10月26日发布：N01，版本 ec4f3b3654db，https://developers.openai.com/api/docs/changelog
- 11月17日后台窗口：N01，版本 887f922a6320，https://developers.openai.com/api/docs/changelog
- 11月21日报价：P01，版本 ea608cf6deda，https://developers.openai.com/api/docs/pricing

## Q07 · cross_document_time

根据已保存的真实归档，gpt-6.2-astra的11月17日公布的后台完成窗口有哪些折扣条件？再核对11月21日采集的标准档、短上下文≤272K、输入价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 2小时、8小时后台完成窗口分别比Standard token费率低30%、40%；不要说所有调用都降价。
- 11月21日报价为8 USD/每百万 token，计价项输入，条件Flagship models · 短上下文 ≤272K；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 11月17日后台窗口：N01，版本 887f922a6320，https://developers.openai.com/api/docs/changelog
- 11月21日报价：P01，版本 fe91daa6313c，https://developers.openai.com/api/docs/pricing

## Q08 · cross_document_time

根据已保存的真实归档，gpt-6.2-sol的11月17日后台完成与Flex处理分别如何安排？再核对11月21日采集的标准档、短上下文≤272K、输入价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 后台窗口为2小时或8小时，折扣相对Standard为30%或40%，新模型不支持Flex。
- 11月21日报价为2 USD/每百万 token，计价项输入，条件Flagship models · 短上下文 ≤272K；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 11月17日后台窗口：N01，版本 887f922a6320，https://developers.openai.com/api/docs/changelog
- 11月21日报价：P01，版本 604a6991c818，https://developers.openai.com/api/docs/pricing

## Q09 · cross_document_time

根据已保存的真实归档，gemini-3.8-flash的10月8日与11月2日两个迁移公告涉及的旧模型、生效安排分别是什么？再核对11月21日采集的标准档、输入、2026年12月31日及以前条件价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 10月8日3.7 Flash废弃，API自动路由到3.8 Flash。
- 2.5 Pro的自动路由安排在12月1日生效；截至11月21日尚未生效。
- 11月21日报价为0.75 USD/每百万 token，计价项输入，条件through December 31, 2026；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 10月8日3.7迁移：N08，版本 698ddbb38527，https://ai.google.dev/gemini-api/docs/changelog
- 11月2日2.5 Pro公告：N08，版本 ba185dee9fb6，https://ai.google.dev/gemini-api/docs/changelog
- 11月21日报价：P05，版本 877cdfa213ad，https://ai.google.dev/gemini-api/docs/pricing

## Q10 · cross_document_time

根据已保存的真实归档，gemini-3.8-flash-tts的9月22日TTS定位与11月4日声音重混是什么？再核对11月21日采集的标准档、文本输入、2026年12月31日及以前条件价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 旗舰创意TTS，强调工作室级音质、表演、地区口音与长多轮稳定性。
- Voice remixing通过自然语言修改声音生成独立voice ID，再用于TTS合成。
- 11月21日报价为0.5 USD/每百万 token，计价项输入，条件text through December 31, 2026；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 9月22日TTS发布：N08，版本 c591b2df0d19，https://ai.google.dev/gemini-api/docs/changelog
- 11月4日声音重混：N08，版本 3c86f6e1c8af，https://ai.google.dev/gemini-api/docs/changelog
- 11月21日报价：P05，版本 514da181e3a7，https://ai.google.dev/gemini-api/docs/pricing

## Q11 · cross_document_time

根据已保存的真实归档，gemini-3.8-flash-lite-tts的9月22日定位与11月4日重混声音的复用范围分别是什么？再核对11月21日采集的标准档、文本输入、2026年12月31日及以前条件价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 轻量TTS面向高吞吐生产和实时语音链，替换3.1 flash tts preview。
- 重混使用Flash TTS生成voice ID，生成的声音也可用于Flash-Lite TTS。
- 11月21日报价为0.5 USD/每百万 token，计价项输入，条件text through December 31, 2026；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 9月22日Lite TTS：N08，版本 5322f9d10ebd，https://ai.google.dev/gemini-api/docs/changelog
- 11月4日声音复用：N08，版本 3c86f6e1c8af，https://ai.google.dev/gemini-api/docs/changelog
- 11月21日报价：P05，版本 5485a12316cd，https://ai.google.dev/gemini-api/docs/pricing

## Q12 · cross_document_time

根据已保存的真实归档，gemini-3.1-flash-image的10月6日弃用公告是否给出关闭日期、推荐迁移到哪里？再核对11月21日采集的标准档、文本/图像输入价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 已宣布弃用但没有宣布关闭日期，建议迁移到gemini-nano-banana-2.1。
- 11月21日报价为0.5 USD/每百万 token，计价项输入，条件text/image；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 10月6日弃用：N08，版本 bab88fffb296，https://ai.google.dev/gemini-api/docs/changelog
- 11月21日报价：P05，版本 0e0d8e1d2ac8，https://ai.google.dev/gemini-api/docs/pricing

## Q13 · cross_document_time

根据已保存的真实归档，gemini-nano-banana-2.1的10月6日GA相对Nano Banana 2改进了什么？再核对11月21日采集的标准档、文本/图像/视频输入价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 10月6日GA，提升画质、提示遵循、多轮角色一致性、文字及宽幅全景比例。
- 11月21日报价为1.5 USD/每百万 token，计价项输入，条件text/image/video；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 10月6日GA：N08，版本 5ec53fd3bcfd，https://ai.google.dev/gemini-api/docs/changelog
- 11月21日报价：P05，版本 ec6754f42a40，https://ai.google.dev/gemini-api/docs/pricing

## Q14 · cross_document_time

根据已保存的真实归档，gemini-omni-1.2-flash的11月5日公布的视频能力和旧版本路由生效日分别是什么？再核对11月21日采集的标准档、文本/图像/视频输入价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 视频生成最多15秒，扩展后总时长最多30秒，最多6张参考图。
- 旧1.1 Flash自动路由到1.2 Flash在12月3日生效，11月21日仍为未来安排。
- 11月21日报价为1.5 USD/每百万 token，计价项输入，条件text / image / video；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 11月5日GA：N08，版本 f4e028372804，https://ai.google.dev/gemini-api/docs/changelog
- 11月5日路由安排：N08，版本 61b77003ab99，https://ai.google.dev/gemini-api/docs/changelog
- 11月21日报价：P05，版本 1324eac52044，https://ai.google.dev/gemini-api/docs/pricing

## Q15 · cross_document_time

根据已保存的真实归档，deepseek-flash的10月17日版本更新与11月13日应用API开放分别说明什么？再核对11月21日采集的标准档、低谷时段、输入缓存未命中价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- V4.1 Flash升级到1017版本，公告称API调用方式及价格不变。
- 11月13日开放应用能力，包括网页搜索、文件输入、URL读取；片段后部截断，不能补写未保存细节。
- 11月21日报价为0.15 USD/每百万 token，计价项输入（缓存未命中），条件低谷时段；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 10月17日模型更新：N10，版本 5b1d6b2f85cc，https://api-docs.deepseek.com/updates/
- 11月13日应用API：N10，版本 034523fa496a，https://api-docs.deepseek.com/updates/
- 11月21日报价：P06，版本 ce68f02d2512，https://api-docs.deepseek.com/quick_start/pricing/

## Q16 · cross_document_time

根据已保存的真实归档，deepseek-v4-pro的4月24日和8月13日公告对接口、模型名及GA分别如何说明？再核对11月21日采集的标准档、低谷时段、输入缓存未命中价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 4月24日API支持V4-Pro和V4-Flash，通过ChatCompletions及Anthropic接口，V4-Pro参数deepseek-v4-pro。
- 8月13日V4-Pro GA部署到APP/Web/API，API模型名保持deepseek-v4-pro。
- 11月21日报价为0.66 USD/每百万 token，计价项输入（缓存未命中），条件低谷时段；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 4月24日V4支持：N10，版本 a0a7313c53b2，https://api-docs.deepseek.com/updates/
- 8月13日GA：N10，版本 d8144bcb9dc2，https://api-docs.deepseek.com/updates/
- 11月21日报价：P06，版本 2db162d9d393，https://api-docs.deepseek.com/quick_start/pricing/

## Q17 · cross_document_time

根据已保存的真实归档，GLM-5.2的6月16日公告说明了哪些上下文与长程任务能力？再核对11月21日采集的智谱官方标准档、输入价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- GLM-5.2支持1M无损上下文，强调长程编程和目标保持。
- 11月21日报价为8 CNY/每百万 token，计价项输入，条件原文未加条件；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 6月16日发布：N12，版本 12e1f906c798，https://docs.bigmodel.cn/cn/update/new-releases
- 11月21日报价：P10，版本 bcbe36b10f7e，https://docs.bigmodel.cn/cn/guide/start/pricing

## Q18 · cross_document_time

根据已保存的真实归档，GLM-5.3的8月19日基座公告与8月26日Flash公告分别对应什么版本和能力？再核对11月21日采集的智谱官方标准档、输入价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 公告称相对GLM-5.2内部代码基准提升50%，安全测试发现2436个漏洞，其中1097个中高危；这些是公告自报结果。
- Flash为另一版本，混合架构320B总参/18B激活，不能把该架构直接说成GLM-5.3基础版本。
- 11月21日报价为8 CNY/每百万 token，计价项输入，条件原文未加条件；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 8月19日发布：N12，版本 2a8b22d8ceef，https://docs.bigmodel.cn/cn/update/new-releases
- 8月26日Flash：N12，版本 3bb341e8cc3b，https://docs.bigmodel.cn/cn/update/new-releases
- 11月21日报价：P10，版本 93f4e9a94d7e，https://docs.bigmodel.cn/cn/guide/start/pricing

## Q19 · cross_document_time

根据已保存的真实归档，GLM-4.7的基座2025年12月22日与Flash在2026年1月19日的发布有什么区别？再核对11月21日采集的智谱官方标准档、输入[0,32K)、输出[0,0.2K)价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 2025年12月22日GLM-4.7基座上线，强调Coding与Agentic Coding。
- 2026年1月19日GLM-4.7-Flash为免费轻量版本；不能由此断言基础GLM-4.7免费。
- 11月21日报价为2 CNY/每百万 token，计价项输入，条件输入 [0, 32K)，输出 [0, 0.2K)；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 12月22日基座发布：N12，版本 7166cbf53f16，https://docs.bigmodel.cn/cn/update/new-releases
- 1月19日免费版本：N12，版本 af0e2b75a8f6，https://docs.bigmodel.cn/cn/update/new-releases
- 11月21日报价：P10，版本 66fc082533ce，https://docs.bigmodel.cn/cn/guide/start/pricing

## Q20 · cross_document_time

根据已保存的真实归档，kimi-k3的2026年10月Batch API公告有哪些价格、缓存条件，是否给出了具体哪一天？再核对11月21日采集的标准档、输入价格。请分别引用公告与价目页，区分发布日期和采集日。

可回答状态：answerable；时间依据：observed。

答案要点：

- 10月Batch支持K3，批量推理为标准价60%，仍收缓存写入费，缓存命中尽力而为；原文只有月份。
- 11月21日报价为20 CNY/每百万 token，计价项输入，条件原文未加条件；不能将这次观测的金额当作更早发布日期的历史报价。

必要证据：

- 10月Batch支持：N11，版本 d5ae06ef8c0b，https://platform.kimi.com/docs/changelog
- 11月21日报价：P09，版本 3e2bcc639f93，https://platform.kimi.com/docs/pricing/chat

## Q21 · publication_range

按公告发布日期回看，gpt-6-luna 在2026年10月6—22日的Decisions API从beta到GA有什么变化？

可回答状态：answerable；时间依据：published。

答案要点：

- 10月6日beta提供文本/图像到类型化答案；相对Responses API的10倍说法来自公告。
- 10月22日GA，单次问题数从beta的200提高到400，支持共享输入缓存、逐题图像与input_json。

必要证据：

- 10月6日beta：N01，版本 449449b9a6b2，https://developers.openai.com/api/docs/changelog
- 10月22日GA：N01，版本 7db427aa2829，https://developers.openai.com/api/docs/changelog

## Q22 · publication_range

按发布日期比较，gpt-live-1 在2026年10月15日至11月2日增加了哪些集成与电话能力？

可回答状态：answerable；时间依据：published。

答案要点：

- Live原生集成Decisions，可在讲话或转录增量时触发决策。
- 向所有组织开放SIP外呼，需要自有SIP提供商。

必要证据：

- 10月15日集成：N01，版本 2e60c8ce5ef4，https://developers.openai.com/api/docs/changelog
- 11月2日SIP：N01，版本 737151733c73，https://developers.openai.com/api/docs/changelog

## Q23 · publication_range

按公告发布日期，gpt-6.1-sol 在2026年9月29日至10月8日的工具调用和Ultrafast地域条件是什么？

可回答状态：answerable；时间依据：published。

答案要点：

- 9月29日工具调用要求使用Responses API。
- Ultrafast允许全球处理及美国、欧盟驻留，受速率限制。

必要证据：

- 发布要求：N01，版本 9083e4420352，https://developers.openai.com/api/docs/changelog
- Ultrafast条件：N01，版本 96281a5dec11，https://developers.openai.com/api/docs/changelog

## Q24 · publication_range

按发布日期，deepseek-v4-pro 从2026年4月24日到8月13日的接口与GA安排如何变化？

可回答状态：answerable；时间依据：published。

答案要点：

- 4月24日支持V4-Pro及Flash，接口兼容OpenAI和Anthropic。
- 8月13日GA上线，仍用deepseek-v4-pro模型参数。

必要证据：

- 初次V4支持：N10，版本 a0a7313c53b2，https://api-docs.deepseek.com/updates/
- GA版本：N10，版本 d8144bcb9dc2，https://api-docs.deepseek.com/updates/

## Q25 · month_precision

按发布日期，2026年7月到10月，kimi-k3 的API上线、Batch支持分别在哪个月？不要编造日号。

可回答状态：answerable；时间依据：published。

答案要点：

- 2026年7月Kimi K3上线API；原文未给具体日号。
- 2026年10月Batch新增支持K3；原文未给具体日号。

必要证据：

- 7月API上线：N11，版本 46faf4e65633，https://platform.kimi.com/docs/changelog
- 10月Batch支持：N11，版本 d5ae06ef8c0b，https://platform.kimi.com/docs/changelog

## Q26 · effective_boundary

按原文明示生效安排，截至2026年11月21日，gemini-3.8-flash 标准输入价是0.75还是1.50美元？哪项要到2027年才开始？

可回答状态：answerable；时间依据：valid。

答案要点：

- 0.75美元/百万token适用至2026年12月31日。
- 1.50美元/百万token从2027年1月1日起，11月21日尚未生效。

必要证据：

- 2026现行条件：P05，版本 877cdfa213ad，https://ai.google.dev/gemini-api/docs/pricing
- 2027未来条件：P05，版本 436142ac27a5，https://ai.google.dev/gemini-api/docs/pricing

## Q27 · effective_boundary

按已保存价目中的生效安排，2027年1月1日gemini-3.8-flash标准输入价格是多少？请说明这是提前公布的条款，不是当天实测。

可回答状态：answerable；时间依据：valid。

答案要点：

- 2027年1月1日起标准输入1.50美元/百万token；依据11月21日保存的提前公告，不声称有2027年采样。

必要证据：

- 未来已公告价格：P05，版本 436142ac27a5，https://ai.google.dev/gemini-api/docs/pricing

## Q28 · effective_boundary

截至2026年11月21日，gemini-2.5-pro自动路由到gemini-3.8-flash的安排是否已经生效？

可回答状态：answerable；时间依据：valid。

答案要点：

- 自动路由到3.8 Flash计划在2026年12月1日生效，11月21日尚未到计划日期。

必要证据：

- 2.5 Pro路由：N08，版本 ba185dee9fb6，https://ai.google.dev/gemini-api/docs/changelog

## Q29 · effective_boundary

截至2026年12月2日，旧gemini-omni-1.1-flash自动路由到gemini-omni-1.2-flash是否已执行？

可回答状态：answerable；时间依据：valid。

答案要点：

- 11月5日存档公告计划于12月3日自动路由；12月2日早于计划日期。最新采样为11月21日，不能核验此后是否有新公告或实际执行。

必要证据：

- Omni路由：N08，版本 61b77003ab99，https://ai.google.dev/gemini-api/docs/changelog

## Q30 · missing_observation

系统在2026年11月8日实际采集到的gpt-6-luna标准输入价格是多少？

可回答状态：insufficient；时间依据：observed。

答案要点：

- 真实库没有11月8日或之前采样，不能用11月21日报价冒充历史观测。

必要证据：


## Q31 · missing_baseline

根据2026年10月16日到11月21日的采样，deepseek-flash低谷输入缓存未命中价格总共下降了百分之几？

可回答状态：partial；时间依据：observed。

答案要点：

- 可报11月21日低谷输入未命中0.15美元/百万token；缺10月16日基线，不能计算该区间降幅。

必要证据：

- 仅有终点附近观测：P06，版本 ce68f02d2512，https://api-docs.deepseek.com/quick_start/pricing/

## Q32 · missing_detail

11月21日归档能证明gpt-6.1-sol Ultrafast每分钟最多允许多少请求吗？请给出具体RPM或说明缺失。

可回答状态：partial；时间依据：observed。

答案要点：

- 原文只说subject to rate limits，没有具体RPM数值，应明确资料不足。

必要证据：

- 只有一般限制说明：N01，版本 96281a5dec11，https://developers.openai.com/api/docs/changelog

## Q33 · entity_contamination

按公告发布日期，GLM-4.7在2026年1月14日新增了图像生成功能吗？

可回答状态：insufficient；时间依据：published。

答案要点：

- 1月14日条目主体是GLM-Image；其中链接路径写glm-4.7不能作为GLM-4.7发布图像能力的证据。

必要证据：


## Q34 · table_entity

11月21日deepseek-v4-pro标准高峰输入缓存未命中价格是多少？不要误用同表deepseek-flash列。

可回答状态：answerable；时间依据：observed。

答案要点：

- 按V4-Pro列与高峰条件回答1.32美元/百万token。

必要证据：

- 高峰未命中：P06，版本 c63aef7df532，https://api-docs.deepseek.com/quick_start/pricing/

## Q35 · ambiguous_vendor

GLM-5.2在11月21日的输入价格是多少？

可回答状态：needs_clarification；时间依据：observed。

答案要点：

- 同名模型在智谱官方与阿里云转售都有记录，未指定厂商时先要求选择。

必要证据：


## Q36 · multiple_metrics

11月21日智谱官方GLM-5.2的输入、输出及缓存命中价分别是多少？

可回答状态：answerable；时间依据：observed。

答案要点：

- 智谱GLM-5.2输入8元/百万token。
- 输出28元/百万token。
- 缓存命中2元/百万token；缓存存储限时免费不能混同命中价。

必要证据：

- 输入：P10，版本 bcbe36b10f7e，https://docs.bigmodel.cn/cn/guide/start/pricing
- 输出：P10，版本 3887de488b0c，https://docs.bigmodel.cn/cn/guide/start/pricing
- 缓存命中：P10，版本 31a889fcefe6，https://docs.bigmodel.cn/cn/guide/start/pricing

## Q37 · pricing_conditions

11月21日gpt-6-luna标准档短上下文不超过272K的输入和输出价格分别是多少？

可回答状态：answerable；时间依据：observed。

答案要点：

- 11月21日Standard短上下文输入0.10、输出0.50美元/百万token，不能混入Flex/Fast/Batch或长上下文。

必要证据：

- 输入：P01，版本 c3d17f7fa147，https://developers.openai.com/api/docs/pricing
- 输出：P01，版本 cb48c914054c，https://developers.openai.com/api/docs/pricing

## Q38 · pricing_conditions

11月21日deepseek-flash低谷输入缓存命中与未命中价格各是多少？这两行能当作历史降价计算百分比吗？

可回答状态：answerable；时间依据：observed。

答案要点：

- 低谷缓存命中0.003美元/百万token。
- 低谷未命中0.15美元/百万token；二者条件不同，不能当作历史降价。

必要证据：

- 缓存命中：P06，版本 cbbb01c20b38，https://api-docs.deepseek.com/quick_start/pricing/
- 缓存未命中：P06，版本 ce68f02d2512，https://api-docs.deepseek.com/quick_start/pricing/

## Q39 · cross_document_conditions

根据2026年10月公告与11月21日报价，kimi-k3批量推理是六折时，缓存写入也免费、缓存命中有保证吗？

可回答状态：answerable；时间依据：observed。

答案要点：

- 批量价格为标准的60%；仍收缓存写入费用；缓存命中尽力而为，无保证。
- 11月21日标准5分钟缓存写入20元/百万token，不能把输入折扣当成写入免费。

必要证据：

- 批量条件：N11，版本 d5ae06ef8c0b，https://platform.kimi.com/docs/changelog
- 5分钟写入：P09，版本 6b00f243e47a，https://platform.kimi.com/docs/pricing/chat

## Q40 · missing_shutdown_date

根据10月6日公告，到11月21日gemini-3.1-flash-image是否已经关闭？能否给出确切关闭日？

可回答状态：partial；时间依据：observed。

答案要点：

- 公告明确已弃用、未宣布关闭日期；存档不能核验11月21日实际在线状态，不能推断已关闭或补造关闭日。

必要证据：

- 未宣布关闭日期：N08，版本 bab88fffb296，https://ai.google.dev/gemini-api/docs/changelog
