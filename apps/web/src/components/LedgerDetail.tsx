import { useId, useSyncExternalStore, type ReactNode, type RefObject } from "react";

const compactQuery = "(max-width: 1100px)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(compactQuery);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function isCompact() {
  return window.matchMedia(compactQuery).matches;
}

export function LedgerDetail({ title, width, dialog, children }: {
  title: string;
  width: number;
  dialog: RefObject<HTMLDialogElement | null>;
  children: ReactNode;
}) {
  const compact = useSyncExternalStore(subscribe, isCompact);
  const titleId = useId();

  if (compact) return <dialog className="ledger-detail-dialog" ref={dialog} aria-labelledby={titleId}>
    <div className="excerpt">
      <div className="ledger-detail-heading">
        <h2 id={titleId}>{title}</h2>
        <button className="secondary-button" type="button" onClick={() => dialog.current?.close()}>关闭</button>
      </div>
      {children}
    </div>
  </dialog>;

  return <aside className="desk-pane ledger-detail-pane" style={{ width }} aria-labelledby={titleId}>
    <div className="excerpt">
      <h2 id={titleId}>{title}</h2>
      {children}
    </div>
  </aside>;
}
