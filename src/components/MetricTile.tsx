import React from 'react';

/** The card every section sits in. */
export const CARD = 'panel';

/** "14 Nov" for a YYYY-MM-DD day. */
export const monthDay = (d: string) =>
  d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '';

/** "1 Nov to 14 Nov", or "all days" while no range is set. */
export const rangeLabel = (from: string, to: string) => (from && to ? `${monthDay(from)} to ${monthDay(to)}` : 'all days');

/** One figure in a list of figures (a <dl className="rows">), red when it misses its target or limit. */
export function Tile({ label, value, sub, red }: { label: string; value: string; sub?: string; red?: boolean }) {
  return (
    <div className={red ? 'is-missed' : undefined}>
      <dt>
        {label}
        {sub && <small>{sub}</small>}
      </dt>
      <dd>{value}</dd>
    </div>
  );
}

/** A titled card of figures. */
export function TileGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>{title}</h3>
      </div>
      <dl className="rows">{children}</dl>
    </section>
  );
}

/** A headline figure in a row of them (a <dl className="facts">). */
export function Fact({ label, value, note }: { label: string; value: React.ReactNode; note?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
      {note && <dd className="facts-note">{note}</dd>}
    </div>
  );
}
