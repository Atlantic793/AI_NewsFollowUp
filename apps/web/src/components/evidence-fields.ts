const FIELD_NAMES: Record<string, string> = {
  kind: "类别", product: "产品", model: "模型", tier: "档位", metric: "计价项", condition: "适用条件",
  price: "价格", amount: "数值", currency: "币种", unit: "单位", quota: "额度", reset: "重置规则",
  rank: "名次", org: "组织", score: "分数", scoreValue: "分数数值", votes: "票数", boardDate: "榜单日期",
  title: "标题", url: "原文链接", heat: "热度", summary: "摘要", type: "事件类型", date: "发布日期", detail: "详情",
};

/** 核验展示业务字段，数据库标识与重复元数据不参与人工比较。 */
export function evidenceFields(row: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(row).flatMap(([key, value]) => {
    const label = FIELD_NAMES[key];
    if (!label || value === "" || value === null || value === undefined) return [];
    const shown = key === "kind" ? value === "api" ? "API" : value === "plan" ? "订阅套餐" : String(value) : String(value);
    return [[label, shown]];
  });
}
