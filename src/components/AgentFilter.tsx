import { useEffect, useRef, useState } from 'react';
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
    <div ref={box} className="menu">
      <button
        type="button"
        onClick={() => { setOpen((v) => !v); setQ(''); }}
        aria-expanded={open}
        aria-label={`Filter agents: ${label}`}
        className={`btn ${selected.length ? 'is-chosen' : ''}`}
      >
        <Filter className="icon" /> {label} <ChevronDown className="icon" />
      </button>
      {open && (
        <div className="menu-list">
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search agents"
            aria-label="Search agents"
            className="input input-wide"
          />
          <div className="menu-options">
            {found.map((a) => (
              <label key={a.email}>
                <input
                  type="checkbox"
                  checked={selected.includes(a.email)}
                  onChange={(e) => onChange(e.target.checked ? [...selected, a.email] : selected.filter((x) => x !== a.email))}
                />
                {a.name}
              </label>
            ))}
            {found.length === 0 && <p className="note">No agent matches.</p>}
          </div>
          <div className="row between">
            <button type="button" disabled={selected.length === 0} onClick={() => onChange([])} className="link">Show everyone</button>
            <button type="button" onClick={() => setOpen(false)} className="link">Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
