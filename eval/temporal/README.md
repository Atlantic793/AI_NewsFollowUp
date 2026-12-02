# 真实历史40题试验集

这是开发诊断集：40个问题全部参与了问题定位与修复，不是独立留出测试。21题同时需要多个来源页面和多个公告、明示生效或观测时期。采样只发生在2026年11月21日，不能据此证明跨日价格变化。

先看 [离线阅读页](report.html)、[评测与修复报告](../../docs/时序RAG调研与改进/05-真实历史40题评测与修复.md) 和 [题目与答案要点](questions.md)。逐题输入、必要证据、可替代版本、可选背景和禁止推断保存在 [questions.json](questions.json)。

## 数据与实验记录

- `corpus.json`：从项目已有真实采集库只读导出的公开业务记录；不含设置、用户关注、核验候选或用户问答。
- `corpus.manifest.json`：语料哈希、表条数和61份原文哈希核对结果；原始原文仍在原采集目录。
- `sources.json`：来源页及采集地址的冻结目录。链接到采集页，不把公告中的模型链接误算成额外抓取文档。
- `results/baseline-generation/`：修复前真实模型运行。
- `results/repair2-generation/`：第一批修复后的真实模型运行，独立复核发现Q29、Q40实际状态越界。
- `results/final-generation/`、`results/final-v4/`：保留的中间完整诊断运行，分别暴露额外否定推断和校验误拒。
- `results/acceptance-generation/`：末次完整40题真实模型运行。
- `results/targeted-repair/`：Q14、Q27、Q29的定点真实模型复测。
- `results/delivery-results/`：上述真实响应经最终校验器重放的交付汇总；每题标明来源，未改写模型文字，重放未新增模型请求。它不是一次新的40题模型运行。
- `comparison.json` / `comparison.csv`：保留原运行，按当前金标重新评分。脚本检查各轮问题输入完全一致。
- `reviews/`：独立AI逐题语义复核。不是双人工标注，也不是模型回答自己的自动评分。
- `verification/`：回归与浏览器证据。浏览器回放保存的真实模型JSON，不代表重新调用模型的在线端到端测试。

旧版语料库由`corpus.ts`每次重建到独立临时目录；评测不会迁移或写入原采集库。重复运行需要新结果目录，已有结果不会被覆盖。

## 复现

在仓库根目录执行，使用现有Node依赖和Python：

```powershell
# 从冻结语料重建可检索证据清单，不联网。
node --import tsx eval/temporal/inventory.ts
python -X utf8 eval/temporal/build_questions.py

# 仅检索；输出目录必须是新的。
node --import tsx eval/temporal/run.ts --out eval/temporal/results/my-retrieval

# 使用项目现有模型配置真实生成，会消耗该服务的额度。
node --env-file-if-exists=.env --use-env-proxy --import tsx eval/temporal/run.ts --out eval/temporal/results/my-generation --generate

# 重算保存结果、生成对照数据和离线阅读页，不调用模型。
python -X utf8 eval/temporal/merge_reviews.py
python -X utf8 eval/temporal/report.py

# 源码检查。
npm test
npm run typecheck
npm run lint
npm run build -w @followup/web
```

`--ids Q08,Q29,Q40`可限定诊断题号；完整结论必须使用全40题运行。最终配置为`deepseek-chat`、temperature=0、JSON输出、单次30秒、最多两次尝试、并发2。每轮保存语料、题集、提示和代码版本；服务端返回的实际模型名与token用量逐次保留，未估算货币费用。

`revalidate.ts`演示如何从固定的全量与定点运行重放校验；已有交付目录存在时会拒绝覆盖。源提示版本分别为v4/v5，最终校验版本为v5；每题的实际system、输入、原始输出与错误保留在trace中。完整全量请求44次、定点4次；交付汇总展示的耗时来自原始全量运行，不能把汇总当作一次新的性能测试。

`merge_reviews.py`汇总已有独立审阅意见，同时核对交付回答与真实服务响应的文字、引用和问题输入一致，保留每份审阅与结果的SHA-256；该脚本不执行新的语义评分。最终37题生成回答覆盖81/81项必答点，117/117条结论经独立AI复核有证据支持；Q30、Q33的证据不足与Q35的厂商澄清单列。

## 标注修订

所有40题输入始终未变。原版题集保存在相应运行目录。

| 版本 | 修订 | 对指标的影响 |
| --- | --- | --- |
| v1 | 初稿，83个必要证据组 | 原始运行保留 |
| v1.1 | Q40未询问价目，将价目组改为可选；补有效期、原采集页URL、缺测和实体污染依据 | 必要组82个，跨文档跨时期题21题 |
| v1.2 | Q13的“不继承旧计费条件”列为禁错项；Q14速率、Q23 Multi-agent、Q25额外能力/费用、Q28 AI Studio列表状态列为可选背景 | 问句、82组和89个时期不变；语义评分按原问所需信息，不强制额外免责声明 |

Q35按现有产品的保守厂商澄清规则验收：阿里云转售和智谱官方即使抽查单价相同，未指定口径时仍先选择厂商。它不计入生成式回答的事实支持率。
