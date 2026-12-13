import type { ReactNode } from "react";

export function InsightLayout({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return <div className="insight-page">
    <main id="main-content" tabIndex={-1} className="insight-content">
      <div className="insight-heading"><h1>{title}</h1><p>{intro}</p></div>
      {children}
    </main>
  </div>;
}

const stamp = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

export function fullTime(value: string): string {
  if (!value || !Number.isFinite(Date.parse(value))) return "采集时间未记录";
  return stamp.format(new Date(value));
}

export function yuan(value: number): string {
  return `¥${value.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
}
