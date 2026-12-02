import { useState } from "react";
import { Link } from "react-router-dom";
import { InsightLayout } from "../components/InsightLayout";
import { ReviewQueue } from "../components/ReviewQueue";
import { ChangesInbox } from "../components/ChangesInbox";

type Tab = "pending" | "recorded";

export function ReviewsPage() {
  const [tab, setTab] = useState<Tab>("pending");
  return <InsightLayout title="变化核验" intro="单独核对采集异常留下的隔离快照；也可以回看已正常入库的变化并记录核验结果。">
    <nav className="insight-tabs review-tabs" aria-label="变化类别">
      <button type="button" aria-pressed={tab === "pending"} onClick={() => setTab("pending")}>待核验快照</button>
      <button type="button" aria-pressed={tab === "recorded"} onClick={() => setTab("recorded")}>已入库变化</button>
    </nav>
    <p className="review-help">待核验快照不会覆盖当前基线；打开原始响应或栏目当前记录后，再决定接受或忽略。<Link to="/collect">查看采集状态</Link></p>
    {tab === "pending" ? <ReviewQueue /> : <ChangesInbox />}
  </InsightLayout>;
}
