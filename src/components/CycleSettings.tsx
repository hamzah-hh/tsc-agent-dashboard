import { useEffect, useState } from 'react';
import { CalendarRange, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { Cycle } from '../shared/types';
import { formatCurrencyINR } from '../shared/incentive';
import { defaultHOPlan, defaultPreSalesPlan, defaultSTOREPlan, paysIncentive } from '../shared/plans';
import { lakhs } from '../shared/classes';
import { BONUS_KEYS, BONUS_LABELS, MAIN_SHEET_TABS, MONTHLY_SHEET_TABS, DEFAULT_KICKER, MAX_CLASSES, classNameAt, DEFAULT_LADDER, MAX_DEDUCTIONS, MAX_TIERS, PRE_SALES_TYPES, REVENUE_TYPES, checkCycle, cycleIdFromName } from '../shared/cycleRules';
import { RosterApiError, rosterApi } from '../utils/rosterApi';

type StoredCycle = Cycle & { id: string; active: boolean; updatedAt?: string; updatedBy?: string };
/** 'HO', 'STORE', 'PRE_SALES', or a location's own structure: 'loc|Andheri|STORE' */
type PlanTab = string;
interface Editing {
  mode: 'new' | 'edit';
  id: string;
  /** The id was typed by hand, so the name no longer fills it in */
  idTouched: boolean;
  /** The cycle as typed: numbers may be strings, class rates are in percent (0.15 for 0.15%) */
  draft: any;
}


const fmtDate = (d?: string) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '-';
const todayIst = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Immutable set of one value deep inside the draft. */
function setIn(obj: any, path: (string | number)[], value: any): any {
  if (path.length === 0) return value;
  const [k, ...rest] = path;
  const copy: any = Array.isArray(obj) ? [...obj] : { ...(obj || {}) };
  copy[k] = setIn(copy[k], rest, value);
  return copy;
}

/** A stored revenue plan -> editable draft: rates in percent, placeholder ladder and kicker switched off. */
function revenuePlanToDraft(plan: any): any {
  const p = structuredClone(plan);
  p.classes = p.classes.map((k: any) => ({ ...k, rate: Math.round(Number(k.rate) * 100 * 1e4) / 1e4 }));
  p.deductionRules = p.deductionRules || [];
  p.classMode = p.classMode === 'slab' ? 'slab' : 'achievement';
  // A plan without an Achievement Ladder or Behaviour Kicker gets placeholder settings, switched off
  const off: string[] = p.disabled || [];
  if (!p.ladder) {
    p.ladder = structuredClone(DEFAULT_LADDER);
    if (!off.includes('ladder')) off.push('ladder');
  } else if (p.ladder.payType === 'rate') {
    p.ladder.steps = p.ladder.steps.map((st: any) => ({ ...st, value: Math.round(Number(st.value) * 100 * 1e4) / 1e4 }));
  }
  if (!p.kicker) {
    p.kicker = structuredClone(DEFAULT_KICKER);
    if (!off.includes('kicker')) off.push('kicker');
  }
  p.disabled = off;
  return p;
}

/** An editable revenue plan -> the shape the server checks (rates back to fractions). */
function revenuePlanFromDraft(plan: any): any {
  const p = structuredClone(plan);
  p.classes = (p.classes || []).map((k: any) => {
    const pct = typeof k.rate === 'string' && k.rate.trim() === '' ? NaN : Number(k.rate);
    return { ...k, rate: pct / 100 };
  });
  // Ladder rates are typed in percent too
  if (p.ladder?.payType === 'rate') {
    p.ladder.steps = (p.ladder.steps || []).map((st: any) => ({ ...st, value: typeof st.value === 'string' && st.value.trim() === '' ? NaN : Number(st.value) / 100 }));
  }
  return p;
}

/** Applies fn to every revenue plan of a cycle-like object: plans.HO, plans.STORE and each location's own ones. */
function mapRevenuePlans(c: any, fn: (p: any) => any): void {
  for (const t of ['HO', 'STORE']) c.plans[t] = fn(c.plans[t]);
  for (const loc of Object.keys(c.locationPlans || {})) {
    for (const t of ['HO', 'STORE']) if (c.locationPlans[loc][t]) c.locationPlans[loc][t] = fn(c.locationPlans[loc][t]);
  }
}

/** Stored cycle -> editable draft (rates shown in percent). */
function toDraft(c: Partial<Cycle>): any {
  const d: any = structuredClone({
    name: c.name || '',
    startDate: c.startDate || '',
    endDate: c.endDate || '',
    workingDaysPerWeek: c.workingDaysPerWeek ?? 6,
    sheetUrl: c.sheetUrl || '',
    plans: {
      HO: c.plans?.HO || defaultHOPlan,
      STORE: c.plans?.STORE || defaultSTOREPlan,
      PRE_SALES: c.plans?.PRE_SALES || defaultPreSalesPlan,
    },
    locationPlans: c.locationPlans || {},
  });
  mapRevenuePlans(d, revenuePlanToDraft);
  return d;
}

/** Editable draft -> the shape the server checks (rates back to fractions). */
function fromDraft(d: any): any {
  const c = structuredClone(d);
  mapRevenuePlans(c, revenuePlanFromDraft);
  return c;
}

/** The revenue structures of a draft, as editor tabs: the two defaults, then each location's own. */
function revenueTabsOf(d: any): { key: string; label: string; path: string[] }[] {
  const locs = Object.keys(d.locationPlans || {});
  const own = (t: string) => locs.some((l) => d.locationPlans[l]?.[t]);
  const tabs = [
    { key: 'HO', label: own('HO') ? 'HO Callers (other locations)' : 'HO Callers', path: ['plans', 'HO'] },
    { key: 'STORE', label: own('STORE') ? 'Store Callers (other locations)' : 'Store Callers', path: ['plans', 'STORE'] },
  ];
  for (const loc of locs) {
    for (const t of ['HO', 'STORE']) {
      if (d.locationPlans[loc]?.[t]) tabs.push({ key: `loc|${loc}|${t}`, label: `${t === 'HO' ? 'HO' : 'Store'} Callers · ${loc}`, path: ['locationPlans', loc, t] });
    }
  }
  return tabs;
}

const getIn = (obj: any, path: string[]) => path.reduce((o, k) => (o == null ? o : o[k]), obj);

/** One number box bound to a path in the draft. */
function NumBox({ value, onChange, step, disabled, label }: { value: any; onChange: (v: string) => void; step?: string; disabled?: boolean; label: string }) {
  return (
    <input
      type="number"
      inputMode="decimal"
      step={step || 'any'}
      aria-label={label}
      className="input input-wide"
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** Steps of "at least X pays Y" (store-visit rider, Pre Sales calls and talk time). */
function TierTable({ title, unit, tiers, onChange }: { title: string; unit: string; tiers: any[]; onChange: (tiers: any[]) => void }) {
  return (
    <div>
      <div className="field-label">{title}</div>
      <table className="sheet">
        <thead>
          <tr>
            <th>Step</th>
            <th>{unit} at least</th>
            <th>Pays (₹)</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {tiers.map((t, i) => (
            <tr key={i}>
              <td className="muted">{i + 1}</td>
              <td>
                <NumBox label={`${title} step ${i + 1} ${unit}`} value={t.min} step="1" onChange={(v) => onChange(setIn(tiers, [i, 'min'], v))} />
              </td>
              <td>
                <NumBox label={`${title} step ${i + 1} payout`} value={t.payout} step="1" onChange={(v) => onChange(setIn(tiers, [i, 'payout'], v))} />
              </td>
              <td>
                <button type="button" aria-label={`Remove step ${i + 1}`} className="link" onClick={() => onChange(tiers.filter((_, j) => j !== i))}>
                  <Trash2 className="icon" />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {tiers.length < MAX_TIERS && (
        <button type="button" className="btn" onClick={() => onChange([...tiers, { min: '', payout: '' }])}>
          <Plus className="icon" /> Add step
        </button>
      )}
    </div>
  );
}

/** On/off switch for each incentive type of a plan. A type that is off pays ₹0 and is hidden from agents. */
function TypeSwitches({ types, plan, label, onChange }: { types: { key: string; label: string }[]; plan: any; label: string; onChange: (d: string[]) => void }) {
  const off: string[] = plan.disabled || [];
  const pays = paysIncentive(plan);
  // The quality gate pays nothing itself: it keeps its own switch, so an incentive switched on again is still gated
  const turnAllOff = () => onChange([...new Set([...off, ...types.map((t) => t.key).filter((k) => k !== 'qualityGate')])]);
  return (
    <div className="well">
      <div className="field-label">Incentive types paid in this cycle</div>
      <div className="row">
        {types.map((t) => (
          <label key={t.key} className="row">
            <input
              type="checkbox"
              checked={!off.includes(t.key)}
              onChange={(e) => onChange(e.target.checked ? off.filter((k) => k !== t.key) : [...off, t.key])}
            />
            {t.label}
          </label>
        ))}
      </div>
      <p className="note">Switched off: pays ₹0 and is hidden from agents. Its settings below are kept for later.</p>
      {pays ? (
        <button type="button" className="btn space-above" onClick={turnAllOff}>Turn off all incentives for {label}</button>
      ) : (
        <p className="is-warn-text space-above" role="status">No incentive for {label} in this cycle: everyone here earns ₹0. Tick a type to pay it.</p>
      )}
    </div>
  );
}

/**
 * A plan with a new list of classes. Each entry says which old class it came from (null for a new one), so its
 * bonus amounts move with it; classes are then renamed by position (NQ, A, B, C...).
 */
function withClasses(plan: any, entries: { cls: any; from: string | null }[]): any {
  const classes = entries.map((en, i) => ({ ...en.cls, name: classNameAt(i) }));
  const bonuses = structuredClone(plan.bonuses);
  for (const k of BONUS_KEYS) {
    const old = plan.bonuses[k].amounts || {};
    const amounts: Record<string, any> = {};
    entries.forEach((en, i) => {
      const src = en.from && old[en.from] ? old[en.from] : old[classNameAt(i - 1)] || ['', ''];
      amounts[classNameAt(i)] = [...src];
    });
    bonuses[k] = { ...bonuses[k], amounts };
  }
  return { ...plan, classes, bonuses };
}

/** Achievement Ladder settings of a revenue plan. Rates are typed in percent. */
function LadderEditor({ plan, set }: { plan: any; set: (path: (string | number)[], v: any) => void }) {
  const lad = plan.ladder;
  const off = (plan.disabled || []).includes('ladder');
  const rate = lad.payType === 'rate';
  return (
    <div className={`well ${off ? 'faded' : ''}`}>
      <div className="field-label">Achievement Ladder: agents below 100% of their revenue target</div>
      {off && <p className="is-warn-text space-below">Switched off above: not paid in this cycle.</p>}
      <div className="cols-2 space-below">
        <div>
          <div className="note">Each step pays</div>
          <select aria-label="Ladder pay type" className="input input-wide" value={lad.payType} onChange={(e) => set(['ladder', 'payType'], e.target.value)}>
            <option value="fixed">A fixed amount (₹)</option>
            <option value="rate">A rate on all sales (%)</option>
          </select>
        </div>
        <div>
          <div className="note">With the class incentive</div>
          <select aria-label="Ladder and class" className="input input-wide" value={lad.combine} onChange={(e) => set(['ladder', 'combine'], e.target.value)}>
            <option value="replace">Replaces it below 100% (class rate pays nothing)</option>
            <option value="onlyNQ">Paid only to agents with no class (NQ)</option>
            <option value="stack">Paid on top of it</option>
          </select>
        </div>
      </div>
      <table className="sheet">
        <thead>
          <tr>
            <th>Step</th>
            <th>Achievement at least (% of target)</th>
            <th>{rate ? 'Pays (% of all sales)' : 'Pays (₹)'}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {lad.steps.map((st: any, i: number) => (
            <tr key={i}>
              <td className="muted">{i + 1}</td>
              <td>
                <NumBox label={`Ladder step ${i + 1} achievement`} value={st.minPct} onChange={(v) => set(['ladder', 'steps', i, 'minPct'], v)} />
              </td>
              <td>
                <NumBox label={`Ladder step ${i + 1} pays`} step={rate ? 'any' : '1'} value={st.value} onChange={(v) => set(['ladder', 'steps', i, 'value'], v)} />
              </td>
              <td>
                <button type="button" aria-label={`Remove ladder step ${i + 1}`} className="link" onClick={() => set(['ladder', 'steps'], lad.steps.filter((_: any, j: number) => j !== i))}>
                  <Trash2 className="icon" />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {lad.steps.length < MAX_TIERS && (
        <button type="button" className="btn" onClick={() => set(['ladder', 'steps'], [...lad.steps, { minPct: '', value: '' }])}>
          <Plus className="icon" /> Add step
        </button>
      )}
      <p className="note">The highest step reached pays. From 100% of target the ladder pays nothing and the class incentive applies.</p>
    </div>
  );
}

/** Behaviour Kicker settings of a revenue plan. */
function KickerEditor({ plan, set }: { plan: any; set: (path: (string | number)[], v: any) => void }) {
  const k = plan.kicker;
  const off = (plan.disabled || []).includes('kicker');
  return (
    <div className={`well ${off ? 'faded' : ''}`}>
      <div className="field-label">Behaviour Kicker: paid when both limits are met</div>
      {off && <p className="is-warn-text space-below">Switched off above: not paid in this cycle.</p>}
      <div className="cols-3">
        <div>
          <div className="note">Active days at least</div>
          <NumBox label="Kicker minimum active days" value={k.minActiveDays} onChange={(v) => set(['kicker', 'minActiveDays'], v)} />
        </div>
        <div>
          <div className="note">Quality Score at least</div>
          <NumBox label="Kicker minimum quality" value={k.minQuality} onChange={(v) => set(['kicker', 'minQuality'], v)} />
        </div>
        <div>
          <div className="note">Pays (₹)</div>
          <NumBox label="Kicker amount" step="1" value={k.amount} onChange={(v) => set(['kicker', 'amount'], v)} />
        </div>
      </div>
      <p className="note">Active days are worked days in the cycle (a half day counts 0.5). No audit means the Quality Score is not met.</p>
    </div>
  );
}

function RevenuePlanEditor({ plan, label, set }: { plan: any; label: string; set: (path: (string | number)[], v: any) => void }) {
  const target = Number(plan.target);
  const slab = plan.classMode === 'slab';

  /** Switching mode fills the other mode's limits from the current ones, so nothing has to be typed twice. */
  const switchMode = (mode: 'achievement' | 'slab') => {
    if (mode === plan.classMode) return;
    const t = Number(plan.target) > 0 ? Number(plan.target) : 0;
    const classes = plan.classes.map((c: any) => {
      if (c.name === 'NQ') return mode === 'slab' ? { ...c, abovePct: 0, minSales: 0 } : { name: c.name, abovePct: 0, rate: 0 };
      if (mode === 'slab') {
        const pct = Number(c.abovePct);
        const filled = c.minSales !== undefined && c.minSales !== '' && Number(c.minSales) > 0;
        return { ...c, minSales: filled ? c.minSales : t > 0 && pct > 0 ? Math.round((t * pct) / 100) : '' };
      }
      const ms = Number(c.minSales);
      const pct = Number(c.abovePct);
      const { minSales: _drop, ...rest } = c;
      return { ...rest, abovePct: pct > 0 ? c.abovePct : t > 0 && ms > 0 ? Math.round((ms * 10000) / t) / 100 : '' };
    });
    set([], { ...plan, classMode: mode, classes });
  };

  /** A new top class, starting from the current top one (its limit is left empty to fill in). */
  const addClass = () => {
    const top = plan.classes[plan.classes.length - 1];
    const fresh = slab ? { abovePct: 0, rate: top.rate, minSales: '' } : { abovePct: '', rate: top.rate };
    set([], withClasses(plan, [...plan.classes.map((c: any) => ({ cls: c, from: c.name })), { cls: fresh, from: top.name }]));
  };
  const removeClass = (i: number) => {
    if (!confirm(`Remove class ${plan.classes[i].name}? The classes above it are renamed and keep their own settings.`)) return;
    set([], withClasses(plan, plan.classes.filter((_: any, j: number) => j !== i).map((c: any) => ({ cls: c, from: c.name }))));
  };

  return (
    <div className="stack">
      <TypeSwitches types={REVENUE_TYPES} plan={plan} label={label} onChange={(d) => set(['disabled'], d)} />

      <div>
        <label className="field-label">Sales target for the whole cycle (₹)</label>
        <NumBox label="Sales target" value={plan.target} step="1" onChange={(v) => set(['target'], v)} />
        <p className="note">
          {Number.isFinite(target) && target > 0 ? formatCurrencyINR(target) : 'Enter a whole number of rupees'}
          {slab ? '. Shown to agents as their target; the slabs decide the class.' : ''}
        </p>
      </div>

      <div>
        <div className="field-label">How the class is chosen</div>
        <div className="well row space-below" role="radiogroup" aria-label="Class mode">
          {(
            [
              ['achievement', 'Ach. % mode: % of target'],
              ['slab', 'Slab mode: fixed rupee slabs'],
            ] as const
          ).map(([m, text]) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={plan.classMode === m}
              className={plan.classMode === m ? 'btn btn-primary' : 'btn'}
              onClick={() => switchMode(m)}
            >
              {text}
            </button>
          ))}
        </div>
        <div className="field-label">Classes: the rate applies to all sales</div>
        <table className="sheet">
          <thead>
            <tr>
              <th>Class</th>
              <th>{slab ? 'Sales from (₹, at least)' : 'Sales more than (% of target)'}</th>
              <th>Rate (% of sales)</th>
              {slab && <th>Pays at least</th>}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {plan.classes.map((c: any, i: number) => {
              const ms = Number(c.minSales);
              const rate = Number(c.rate);
              return (
                <tr key={c.name}>
                  <td className="strong">{c.name}</td>
                  {c.name === 'NQ' ? (
                    <td className="muted" colSpan={slab ? 3 : 2}>
                      Below class A: no revenue incentive
                    </td>
                  ) : (
                    <>
                      <td>
                        {slab ? (
                          <div className="row">
                            <NumBox label={`Class ${c.name} sales from`} step="1" value={c.minSales} onChange={(v) => set(['classes', i, 'minSales'], v)} />
                            <span className="nowrap note">{ms > 0 ? lakhs(ms) : ''}</span>
                          </div>
                        ) : (
                          <NumBox label={`Class ${c.name} threshold`} value={c.abovePct} onChange={(v) => set(['classes', i, 'abovePct'], v)} />
                        )}
                      </td>
                      <td>
                        <NumBox label={`Class ${c.name} rate`} value={c.rate} onChange={(v) => set(['classes', i, 'rate'], v)} />
                      </td>
                      {slab && (
                        <td>
                          {ms > 0 && Number.isFinite(rate) ? formatCurrencyINR(Math.round((ms * rate) / 100)) : '-'}
                        </td>
                      )}
                    </>
                  )}
                  <td>
                    {c.name !== 'NQ' && plan.classes.length > 2 && (
                      <button type="button" aria-label={`Remove class ${c.name}`} className="link" onClick={() => removeClass(i)}>
                        <Trash2 className="icon" />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {plan.classes.length - 1 < MAX_CLASSES && (
          <button type="button" className="btn" onClick={addClass}>
            <Plus className="icon" /> Add class {classNameAt(plan.classes.length)}
          </button>
        )}
        <p className="note">
          Classes are named by position: removing one renames those above it, and their bonus amounts move with them.
        </p>
        {slab && (
          <p className="note">
            Sales of exactly the "from" amount are in that slab. The rate is paid on all sales, not only the part above the slab.
          </p>
        )}
      </div>

      <div>
        <div className="field-label">Bonuses: daily averages per active day</div>
        <div className="cols-3">
          {BONUS_KEYS.map((k) => {
            const b = plan.bonuses[k];
            return (
              <div key={k} className="well">
                <div className="strong space-below">{BONUS_LABELS[k]}</div>
                <div className="cols-2 space-below">
                  <div>
                    <div className="note">High at least</div>
                    <NumBox label={`${BONUS_LABELS[k]} high threshold`} value={b.high} onChange={(v) => set(['bonuses', k, 'high'], v)} />
                  </div>
                  <div>
                    <div className="note">Mid at least</div>
                    <NumBox label={`${BONUS_LABELS[k]} mid threshold`} value={b.mid} onChange={(v) => set(['bonuses', k, 'mid'], v)} />
                  </div>
                </div>
                <table className="sheet">
                  <thead>
                    <tr>
                      <th>Class</th>
                      <th>High ₹</th>
                      <th>Mid ₹</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.classes.map((k: any) => k.name).map((cn: string) => (
                      <tr key={cn}>
                        <td className="strong">{cn}</td>
                        <td>
                          <NumBox label={`${BONUS_LABELS[k]} class ${cn} high amount`} step="1" value={b.amounts?.[cn]?.[0]} onChange={(v) => set(['bonuses', k, 'amounts', cn, 0], v)} />
                        </td>
                        <td>
                          <NumBox label={`${BONUS_LABELS[k]} class ${cn} mid amount`} step="1" value={b.amounts?.[cn]?.[1]} onChange={(v) => set(['bonuses', k, 'amounts', cn, 1], v)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <TierTable title="Store-visit rider" unit="Visits" tiers={plan.visitTiers} onChange={(t) => set(['visitTiers'], t)} />
      </div>

      <LadderEditor plan={plan} set={set} />
      <KickerEditor plan={plan} set={set} />

      <div>
        <div className="field-label">Deductions from the revenue incentive</div>
        <p className="note">
          Optional. Absent days are not in the sheet yet, so rules on absent days do nothing for now.
        </p>
        {plan.deductionRules.length > 0 && (
          <table className="sheet">
            <thead>
              <tr>
                <th>When</th>
                <th>Is</th>
                <th>Value</th>
                <th>Deduct</th>
                <th>Amount</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {plan.deductionRules.map((r: any, i: number) => (
                <tr key={i}>
                  <td>
                    <select aria-label="Metric" className="input input-wide" value={r.metric} onChange={(e) => set(['deductionRules', i, 'metric'], e.target.value)}>
                      <option value="qualityScore">Quality score</option>
                      <option value="absentDays">Absent days</option>
                    </select>
                  </td>
                  <td>
                    <select aria-label="Comparison" className="input input-wide" value={r.op} onChange={(e) => set(['deductionRules', i, 'op'], e.target.value)}>
                      <option value="<">below</option>
                      <option value="<=">at most</option>
                      <option value="=">exactly</option>
                      <option value=">=">at least</option>
                      <option value=">">above</option>
                    </select>
                  </td>
                  <td>
                    <NumBox label="Threshold" value={r.threshold} onChange={(v) => set(['deductionRules', i, 'threshold'], v)} />
                  </td>
                  <td>
                    <select aria-label="Deduction type" className="input input-wide" value={r.type} onChange={(e) => set(['deductionRules', i, 'type'], e.target.value)}>
                      <option value="fixed">Rupees</option>
                      <option value="percent">% of revenue incentive</option>
                    </select>
                  </td>
                  <td>
                    <NumBox label="Deduction amount" value={r.value} onChange={(v) => set(['deductionRules', i, 'value'], v)} />
                  </td>
                  <td>
                    <button
                      type="button"
                      aria-label={`Remove deduction ${i + 1}`}
                      className="link"
                      onClick={() => set(['deductionRules'], plan.deductionRules.filter((_: any, j: number) => j !== i))}
                    >
                      <Trash2 className="icon" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {plan.deductionRules.length < MAX_DEDUCTIONS && (
          <button
            type="button"
            className="btn"
            onClick={() => set(['deductionRules'], [...plan.deductionRules, { metric: 'qualityScore', op: '<', threshold: '', type: 'fixed', value: '' }])}
          >
            <Plus className="icon" /> Add deduction
          </button>
        )}
      </div>
    </div>
  );
}

function PreSalesPlanEditor({ plan, set }: { plan: any; set: (path: (string | number)[], v: any) => void }) {
  return (
    <div className="stack">
      <TypeSwitches types={PRE_SALES_TYPES} plan={plan} label="Pre Sales" onChange={(d) => set(['disabled'], d)} />

      <div className="cols-2">
        <div>
          <label className="field-label">Quality gate (score at least)</label>
          <NumBox label="Quality gate" value={plan.qualityGate} onChange={(v) => set(['qualityGate'], v)} />
          <p className="note">Below this, both incentives pay ₹0.</p>
        </div>
        <div>
          <label className="field-label">Talk time per call is</label>
          <select aria-label="Talk time method" className="input input-wide" value={plan.talkMethod} onChange={(e) => set(['talkMethod'], e.target.value)}>
            <option value="weighted">Weighted by calls</option>
            <option value="simple">Plain average of the days</option>
          </select>
        </div>
      </div>
      <div className="cols-2">
        <TierTable title="Calls a day" unit="Calls" tiers={plan.calls} onChange={(t) => set(['calls'], t)} />
        <TierTable title="Talk seconds a call" unit="Seconds" tiers={plan.talkSeconds} onChange={(t) => set(['talkSeconds'], t)} />
      </div>
    </div>
  );
}

/**
 * Super Admin: incentive cycles (dates, Google Sheet) and their rules. A new cycle starts as a copy of the
 * active one; making it active switches the whole dashboard to it, and its data arrives with the next sync.
 */
export function CycleSettings({ getIdToken }: { getIdToken: () => Promise<string> }) {
  const [list, setList] = useState<{ activeCycleId: string; cycles: StoredCycle[]; locations?: string[]; reportsSheetUrl?: string } | null>(null);
  const [reportsUrl, setReportsUrl] = useState('');
  const [reportsMsg, setReportsMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [newLoc, setNewLoc] = useState<{ type: 'HO' | 'STORE'; location: string }>({ type: 'STORE', location: '' });
  const [copyFrom, setCopyFrom] = useState('');
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [tab, setTab] = useState<PlanTab>('HO');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = async () => {
    try {
      setLoadError('');
      const got = await rosterApi<{ activeCycleId: string; cycles: StoredCycle[]; locations?: string[]; reportsSheetUrl?: string }>(getIdToken, 'GET', '/api/admin/cycles');
      setList(got);
      setReportsUrl(got.reportsSheetUrl || '');
    } catch (err: any) {
      setLoadError(err instanceof RosterApiError ? err.message : 'Could not load the cycles.');
    }
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const active = list?.cycles.find((c) => c.active);

  const startNew = (from?: StoredCycle) => {
    const base = from || active;
    const draft = toDraft(base || {});
    draft.name = '';
    draft.sheetUrl = '';
    draft.startDate = base?.endDate ? addDays(base.endDate, 1) : todayIst();
    draft.endDate = '';
    setEditing({ mode: 'new', id: '', idTouched: false, draft });
    setTab('HO');
    setErrors([]);
    setMsg(null);
  };
  const startEdit = (c: StoredCycle) => {
    setEditing({ mode: 'edit', id: c.id, idTouched: true, draft: toDraft(c) });
    setTab('HO');
    setErrors([]);
    setMsg(null);
  };

  const set = (path: (string | number)[], v: any) =>
    setEditing((ed) => {
      if (!ed) return ed;
      const next = { ...ed, draft: setIn(ed.draft, path, v) };
      if (path.length === 1 && path[0] === 'name' && ed.mode === 'new' && !ed.idTouched) next.id = cycleIdFromName(String(v));
      return next;
    });

  const save = async () => {
    if (!editing) return;
    const cycle = fromDraft(editing.draft);
    const checked = checkCycle(editing.id, cycle);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors([]);
    setBusy(true);
    setMsg(null);
    try {
      const out = await rosterApi<{ id: string; warnings: string[] }>(getIdToken, 'POST', '/api/admin/cycles', {
        id: checked.id,
        cycle: checked.cycle,
        create: editing.mode === 'new',
      });
      setEditing(null);
      setMsg({ ok: true, text: ['Saved.', ...(out.warnings || [])].join(' ') });
      await load();
    } catch (err: any) {
      setMsg({ ok: false, text: err instanceof RosterApiError ? err.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  };

  const activate = async (c: StoredCycle) => {
    const sheetNote = c.sheetUrl
      ? 'From then on, only its own Google Sheet can sync; the current sheet is parked.'
      : 'It has no Google Sheet of its own, so the current sheet keeps syncing into it.';
    if (
      !confirm(
        `Make "${c.name}" (${fmtDate(c.startDate)} to ${fmtDate(c.endDate)}) the active cycle?\n\n` +
          `Everyone switches to it at once. Agents see empty figures until the first sync from its sheet, so run Sync Now straight after.\n\n${sheetNote}\n\n` +
          `"${active?.name || list?.activeCycleId}" and its data stay stored.`
      )
    )
      return;
    setBusy(true);
    setMsg(null);
    try {
      await rosterApi(getIdToken, 'POST', '/api/admin/cycles/activate', { id: c.id });
      setMsg({ ok: true, text: `"${c.name}" is now the active cycle. Run Sync Now from its sheet, then reload this page.` });
      await load();
    } catch (err: any) {
      setMsg({ ok: false, text: err instanceof RosterApiError ? err.message : 'Could not switch the cycle.' });
    } finally {
      setBusy(false);
    }
  };

  const saveReportsSheet = async () => {
    setBusy(true);
    setReportsMsg(null);
    try {
      const out = await rosterApi<{ reportsSheetUrl: string }>(getIdToken, 'POST', '/api/admin/reports-sheet', { url: reportsUrl.trim() });
      setReportsMsg({
        ok: true,
        text: out.reportsSheetUrl
          ? 'Saved. Paste the latest Code.gs into the main sheet and run Sync Now there; its tabs in monthly sheets are now ignored.'
          : 'Cleared. Every tab is taken from whichever sheet syncs, as before.',
      });
      await load();
    } catch (err: any) {
      setReportsMsg({ ok: false, text: err instanceof RosterApiError ? err.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  };

  const statusOf = (c: StoredCycle) => {
    if (c.active) return { text: 'Active', cls: 'tag tag-good' };
    if (c.startDate > todayIst()) return { text: 'Upcoming', cls: 'tag tag-info' };
    if (c.endDate < todayIst()) return { text: 'Past', cls: 'tag' };
    return { text: 'Not active', cls: 'tag tag-warn' };
  };

  const d = editing?.draft;
  // After a refused save the list follows the edits, so a problem that is fixed leaves it
  const recheck = editing && errors.length > 0 ? checkCycle(editing.id, fromDraft(editing.draft)) : null;
  const openErrors = recheck && !recheck.ok ? recheck.errors : [];
  const revenueTabs = d ? revenueTabsOf(d) : [];
  const currentTab = revenueTabs.find((t) => t.key === tab);

  const addLocationPlan = () => {
    if (!d || !newLoc.location) return;
    const base = structuredClone(d.plans[newLoc.type]);
    const next = { ...(d.locationPlans || {}) };
    next[newLoc.location] = { ...(next[newLoc.location] || {}), [newLoc.type]: base };
    set(['locationPlans'], next);
    setTab(`loc|${newLoc.location}|${newLoc.type}`);
    setNewLoc({ ...newLoc, location: '' });
    setCopyFrom('');
  };

  const copyRules = () => {
    const from = revenueTabs.find((t) => t.key === copyFrom);
    if (!d || !from || !currentTab) return;
    if (!confirm(`Replace every rule in "${currentTab.label}" with a copy of "${from.label}"? Nothing is saved until you save the cycle.`)) return;
    set(currentTab.path, structuredClone(getIn(d, from.path)));
    setCopyFrom('');
  };

  const removeLocationPlan = () => {
    if (!d || !tab.startsWith('loc|')) return;
    const [, loc, type] = tab.split('|');
    if (!confirm(`Remove the separate structure for ${type === 'HO' ? 'HO' : 'Store'} Callers at ${loc}? They then get the default structure.`)) return;
    const next = { ...(d.locationPlans || {}) };
    const entry = { ...(next[loc] || {}) };
    delete entry[type];
    if (Object.keys(entry).length) next[loc] = entry;
    else delete next[loc];
    set(['locationPlans'], next);
    setTab(type);
  };

  return (
    <div className="panel">
      <div className="row">
        <CalendarRange className="icon" />
        <h3>Incentive cycles and rules</h3>
      </div>
      <p className="note space-below">
        To start a new cycle: 1. New cycle: set its dates, rules and Google Sheet. 2. In that sheet, paste the latest Code.gs into the script editor and set
        the Script Properties SYNC_URL and SYNC_KEY. 3. Make it active. 4. Run Sync Now from the new sheet.
      </p>

      {loadError && <p className="is-missed-text space-below">{loadError}</p>}

      {list && (
        <div className="well space-below">
          <label className="field-label" htmlFor="cy-reports">Main sheet (stays the same every cycle)</label>
          <p className="note space-below">
            Holds {MAIN_SHEET_TABS.join(', ')} (Quality with every month). When set, these tabs sync from this sheet only, and each monthly sync
            uses its latest Quality. Each cycle's monthly sheet holds {MONTHLY_SHEET_TABS.join(', ')}, each named plainly or with the month,
            such as Agents_December2026 and Projection_December2026.
          </p>
          <div className="row">
            <input
              id="cy-reports"
              className="input input-wide"
              value={reportsUrl}
              placeholder="https://docs.google.com/spreadsheets/d/..."
              onChange={(e) => setReportsUrl(e.target.value)}
            />
            <div className="row">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || reportsUrl.trim() === (list.reportsSheetUrl || '')}
                onClick={saveReportsSheet}
              >
                {reportsUrl.trim() || !list.reportsSheetUrl ? 'Save' : 'Clear'}
              </button>
              {list.reportsSheetUrl && (
                <a href={list.reportsSheetUrl} target="_blank" rel="noreferrer" className="link">
                  Open <ExternalLink className="icon" />
                </a>
              )}
            </div>
          </div>
          {reportsMsg && (
            <p className={`space-above ${reportsMsg.ok ? 'is-good-text' : 'is-missed-text'}`}>{reportsMsg.text}</p>
          )}
        </div>
      )}
      {!list && !loadError && <p className="note">Loading...</p>}

      {list && (
        <div className="sheet-scroll space-below">
          <table className="sheet">
            <thead>
              <tr>
                <th>Cycle</th>
                <th>Dates</th>
                <th>Monthly sheet</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {list.cycles.map((c) => {
                const s = statusOf(c);
                return (
                  <tr key={c.id}>
                    <td>
                      <div className="strong">{c.name}</div>
                      <div className="note">{c.id}</div>
                    </td>
                    <td>
                      {fmtDate(c.startDate)} to {fmtDate(c.endDate)}
                    </td>
                    <td>
                      {c.sheetUrl ? (
                        <a href={c.sheetUrl} target="_blank" rel="noreferrer" className="link">
                          Open <ExternalLink className="icon" />
                        </a>
                      ) : (
                        <span className="muted">Any sheet with the sync key</span>
                      )}
                    </td>
                    <td>
                      <span className={s.cls}>{s.text}</span>
                    </td>
                    <td>
                      <button type="button" className="btn" disabled={busy} onClick={() => startEdit(c)}>
                        Edit
                      </button>
                      <button type="button" className="btn" disabled={busy} onClick={() => startNew(c)}>
                        Copy as new
                      </button>
                      {!c.active && (
                        <button type="button" className="btn" disabled={busy} onClick={() => activate(c)}>
                          Make active
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {list && !editing && (
        <button type="button" className="btn btn-primary" onClick={() => startNew()}>
          <Plus className="icon" /> New cycle
        </button>
      )}

      {msg && !editing && (
        <p className={`space-above ${msg.ok ? 'is-good-text' : 'is-missed-text'}`}>{msg.text}</p>
      )}

      {editing && d && (
        <div className="stack rule-above space-above">
          <h4>
            {editing.mode === 'new' ? 'New cycle' : `Edit ${d.name || editing.id}`}
          </h4>
          {editing.mode === 'edit' && editing.id === list?.activeCycleId && (
            <p className="is-warn-text">
              This is the active cycle. Saved changes alter what every agent is paid, from the next sync.
            </p>
          )}

          <div className="cols-3">
            <div>
              <label className="field-label" htmlFor="cy-name">Name</label>
              <input id="cy-name" className="input input-wide" value={d.name} placeholder="December 2026" onChange={(e) => set(['name'], e.target.value)} />
            </div>
            <div>
              <label className="field-label" htmlFor="cy-id">Id (cannot change later)</label>
              <input
                id="cy-id"
                className="input input-wide"
                value={editing.id}
                disabled={editing.mode === 'edit'}
                placeholder="december-2026"
                onChange={(e) => setEditing({ ...editing, id: e.target.value.toLowerCase(), idTouched: true })}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="cy-wd">Working days a week</label>
              <input id="cy-wd" type="number" step="1" className="input input-wide" value={d.workingDaysPerWeek} onChange={(e) => set(['workingDaysPerWeek'], e.target.value)} />
            </div>
            <div>
              <label className="field-label" htmlFor="cy-start">Start date</label>
              <input id="cy-start" type="date" className="input input-wide" value={d.startDate} onChange={(e) => set(['startDate'], e.target.value)} />
            </div>
            <div>
              <label className="field-label" htmlFor="cy-end">End date</label>
              <input id="cy-end" type="date" className="input input-wide" value={d.endDate} onChange={(e) => set(['endDate'], e.target.value)} />
            </div>
            <div className="full">
              <label className="field-label" htmlFor="cy-sheet">Monthly sheet link</label>
              <input
                id="cy-sheet"
                className="input input-wide"
                value={d.sheetUrl}
                placeholder="https://docs.google.com/spreadsheets/d/..."
                onChange={(e) => set(['sheetUrl'], e.target.value)}
              />
              <p className="note">
                The sheet this cycle's agent data syncs from (one sheet per cycle). While this cycle is active, agent data from any other sheet is refused, so
                the old sheet is parked. Leave empty to accept any sheet that has the sync key. Quality and the report tabs belong in the main sheet above.
              </p>
            </div>
          </div>

          <div>
            <div className="row space-below" role="tablist">
              {[...revenueTabs.map((t) => [t.key, t.label] as [string, string]), ['PRE_SALES', 'Pre Sales'] as [string, string]].map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={tab === k}
                  className={tab === k ? 'btn btn-primary' : 'btn'}
                  onClick={() => { setTab(k); setCopyFrom(''); }}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* A separate structure for one location: starts as a copy of that caller type's structure */}
            <div className="row bottom space-below">
              <span className="note">
                Separate structure for one location: agents of that type at that location get it instead.
              </span>
              <select aria-label="Caller type for a location structure" className="input" value={newLoc.type} onChange={(e) => setNewLoc({ ...newLoc, type: e.target.value as 'HO' | 'STORE' })}>
                <option value="STORE">Store Callers</option>
                <option value="HO">HO Callers</option>
              </select>
              <select aria-label="Location for a separate structure" className="input" value={newLoc.location} onChange={(e) => setNewLoc({ ...newLoc, location: e.target.value })}>
                <option value="">Select a location</option>
                {(list?.locations || []).map((l) => (
                  <option key={l} value={l} disabled={Boolean(d.locationPlans?.[l]?.[newLoc.type])}>
                    {l}
                  </option>
                ))}
              </select>
              <button type="button" className="btn" disabled={!newLoc.location || Boolean(d.locationPlans?.[newLoc.location]?.[newLoc.type])} onClick={addLocationPlan}>
                Add separate structure
              </button>
            </div>

            {tab !== 'PRE_SALES' && currentTab && (
              <div className="well row bottom space-below">
                <span className="note">Copy rules from</span>
                <select aria-label="Copy rules from" className="input" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                  <option value="">Select a structure</option>
                  {revenueTabs.filter((t) => t.key !== tab).map((t) => (
                    <option key={t.key} value={t.key}>{t.label}</option>
                  ))}
                </select>
                <button type="button" className="btn" disabled={!copyFrom} onClick={copyRules}>
                  Copy into {currentTab.label}
                </button>
                {tab.startsWith('loc|') && (
                  <button type="button" className="btn push" onClick={removeLocationPlan}>
                    Remove this structure (use the default)
                  </button>
                )}
              </div>
            )}

            {tab === 'PRE_SALES' ? (
              <PreSalesPlanEditor plan={d.plans.PRE_SALES} set={(p, v) => set(['plans', 'PRE_SALES', ...p], v)} />
            ) : currentTab ? (
              <RevenuePlanEditor key={tab} label={currentTab.label} plan={getIn(d, currentTab.path)} set={(p, v) => set([...currentTab.path, ...p], v)} />
            ) : null}
          </div>

          {openErrors.length > 0 && (
            <div className="notice notice-block notice-danger">
              <p className="is-missed-text">Fix these before saving:</p>
              <ul className="stack-tight bullets is-missed-text">
                {openErrors.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="row">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
              {busy ? 'Saving...' : editing.mode === 'new' ? 'Create cycle' : 'Save changes'}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => { setEditing(null); setErrors([]); }}>
              Cancel
            </button>
            {msg && <span className={msg.ok ? 'is-good-text' : 'is-missed-text'}>{msg.text}</span>}
          </div>
          <p className="note">
            A new cycle starts as a copy of the rules shown when you opened it. Saving does not make it active.
          </p>
        </div>
      )}
    </div>
  );
}
