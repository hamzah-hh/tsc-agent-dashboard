import { useEffect, useRef } from 'react';
import type { LucideIcon } from 'lucide-react';

export interface TabItem<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
  badge?: number;
}

/** The page tabs: a sky underline marks the open one. They scroll sideways on a phone. */
export function Tabs<T extends string>({ items, active, onChange }: { items: TabItem<T>[]; active: T; onChange: (id: T) => void }) {
  const bar = useRef<HTMLElement>(null);
  // Only the bar scrolls (scrollIntoView would move the page as well)
  useEffect(() => {
    const tab = bar.current?.querySelector<HTMLElement>('[aria-current]');
    if (tab) bar.current!.scrollLeft = tab.offsetLeft - bar.current!.offsetLeft - 16;
  }, [active]);

  return (
    <nav ref={bar} className="tabs" aria-label="Pages">
      {items.map(({ id, label, icon: Icon, badge }) => (
        <button key={id} type="button" className="tabs-item" aria-current={active === id ? 'page' : undefined} onClick={() => onChange(id)}>
          <Icon className="icon" aria-hidden />
          {label}
          {badge ? <span className="count">{badge}</span> : null}
        </button>
      ))}
    </nav>
  );
}
