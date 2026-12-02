import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";

export function InsightLayout({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return <div className="insight-page">
    <header className="insight-header">
      <Link className="insight-brand" to="/">headline-chaser</Link>
      <nav aria-label="功能导航">
        <NavLink to="/ask">历史问答</NavLink>
        <NavLink to="/costs">订阅体检与试算</NavLink>
        <NavLink to="/models">模型档案</NavLink>
        <NavLink to="/reviews">变化核验</NavLink>
        <NavLink to="/history">历史时间线</NavLink>
        <NavLink to="/events">事件卡片</NavLink>
        <NavLink to="/library">事件库</NavLink>
        <Link to="/">今日快照</Link>
      </nav>
    </header>
    <main className="insight-content">
      <div className="insight-heading"><h1>{title}</h1><p>{intro}</p></div>
      {children}
    </main>
  </div>;
}

export function fullTime(value: string): string {
  if (!value || !Number.isFinite(Date.parse(value))) return "采集时间未记录";
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value));
}

export function yuan(value: number): string {
  return `¥${value.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
}
