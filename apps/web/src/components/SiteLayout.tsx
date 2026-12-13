import { Suspense, useEffect, useId, useRef } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigationType } from "react-router-dom";

const groups = [
  { name: "监测栏目", links: [["/columns/price", "价目表"], ["/columns/rank", "排名"], ["/columns/hot", "热榜"], ["/columns/event", "厂商动态"]] },
  { name: "分析工具", links: [["/ask", "历史问答"], ["/history", "历史时间线"], ["/models", "模型档案"], ["/costs", "费用试算"], ["/events", "事件卡片"], ["/library", "历史事件库"]] },
  { name: "采集与追踪", links: [["/collect", "采集"], ["/reviews", "变化核验"], ["/watch", "定制追踪"], ["/digests", "采集简报"]] },
];

export function SiteLayout() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  const lastPath = useRef(pathname);
  const menu = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    document.getElementById("main-content")?.focus({ preventScroll: true });
    if (navigationType !== "POP") window.scrollTo(0, 0);
  }, [navigationType, pathname]);

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) {
        menu.current.open = false;
      }
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  return <div className="site-layout">
    <a className="skip-link" href="#main-content">跳到主要内容</a>
    <header className="site-header">
      <div className="site-bar">
        <Link className="site-brand" to="/" aria-label="headline-chaser 今日快照">headline-chaser</Link>
        <nav className="site-nav" aria-label="主导航">
          <NavLink to="/" end className="site-wide-link">今日快照</NavLink>
          <NavLink to="/columns/price" className="site-wide-link">价目表</NavLink>
          <NavLink to="/ask">历史问答</NavLink>
          <NavLink to="/collect" className="site-wide-link">采集</NavLink>
          <details ref={menu} className="site-menu" onBlur={(event) => {
            if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }} onKeyDown={(event) => {
            if (event.key === "Escape" && event.currentTarget.open) {
              event.currentTarget.open = false;
              trigger.current?.focus();
            }
          }}>
            <summary ref={trigger} aria-controls={menuId}>栏目与工具<span aria-hidden="true" /></summary>
            <div className="site-menu-panel" id={menuId}>
              {groups.map((group) => <section key={group.name} aria-label={group.name}>
                <p>{group.name}</p>
                <ul>{group.links.map(([to, label]) => <li key={to}><NavLink to={to} onClick={() => {
                  if (menu.current) menu.current.open = false;
                  if (pathname === to) trigger.current?.focus();
                }}>{label}</NavLink></li>)}</ul>
              </section>)}
            </div>
          </details>
        </nav>
      </div>
    </header>
    <Suspense fallback={<p className="insight-empty" role="status">正在打开页面…</p>}><Outlet /></Suspense>
  </div>;
}
