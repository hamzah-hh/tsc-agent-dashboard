import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Filter } from 'lucide-react';

interface AgentFilterProps {
  agents: Array<{ email: string; name: string }>;
  /** emails of the agents to show; empty = everyone */
  selected: string[];
  onChange: (emails: string[]) => void;
}

/** A dropdown with a search box and tick boxes: show only some agents of the team. Nothing ticked shows everyone. */
export function AgentFilter({ agents, selected, onChange }: AgentFilterProps) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const text = q.trim().toLowerCase();
  const found = agents.filter((a) => !text || a.name.toLowerCase().includes(text) || a.email.toLowerCase().includes(text));
  const label =
    selected.length === 0 ? 'All agents' : selected.length === 1 ? agents.find((a) => a.email === selected[0])?.name || '1 agent' : `${selected.length} of ${agents.length} agents`;

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => { setOpen((v) => !v); setQ(''); }}
        aria-expanded={open}
        aria-label={`Filter agents: ${label}`}
        className={`px-3 py-1.5 rounded-lg text-xs font-bold border inline-flex items-center gap-1.5 ${selected.length ? 'border-accent text-slate-950 dark:text-fg bg-slate-50 dark:bg-hover' : 'border-slate-300 dark:border-line text-slate-700 dark:text-fg-2 hover:bg-slate-50 dark:hover:bg-hover'}`}
      >
        <Filter className="w-3.5 h-3.5" /> {label} <ChevronDown className="w-3.5 h-3.5" />
      </button>
      {open && (
        <div className="absolute left-0 lg:left-auto lg:right-0 top-full mt-1 z-40 w-64 max-w-[80vw] rounded-lg border border-slate-200 dark:border-line bg-white dark:bg-panel shadow-lg p-2">
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search agents"
            aria-label="Search agents"
            className="w-full border border-slate-300 dark:border-line bg-white dark:bg-panel text-slate-800 dark:text-fg rounded-lg px-2 py-1 text-xs"
          />
          <div className="mt-2 max-h-60 overflow-y-auto">
            {found.map((a) => (
              <label key={a.email} className="flex items-center gap-2 px-1 py-1.5 text-xs text-slate-800 dark:text-fg rounded hover:bg-slate-50 dark:hover:bg-hover cursor-pointer">
                <input
                  type="checkbox"
                  checked={selected.includes(a.email)}
                  onChange={(e) => onChange(e.target.checked ? [...selected, a.email] : selected.filter((x) => x !== a.email))}
                />
                {a.name}
              </label>
            ))}
            {found.length === 0 && <p className="px-1 py-1.5 text-xs text-slate-500 dark:text-slate-400">No agent matches.</p>}
          </div>
          <div className="mt-2 pt-2 border-t border-slate-100 dark:border-line flex justify-between text-xs font-semibold">
            <button type="button" disabled={selected.length === 0} onClick={() => onChange([])} className="text-slate-600 dark:text-fg-2 hover:underline disabled:opacity-40">Show everyone</button>
            <button type="button" onClick={() => setOpen(false)} className="text-slate-600 dark:text-fg-2 hover:underline">Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
