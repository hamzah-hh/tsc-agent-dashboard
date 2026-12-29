import { AgentRecord, Plan } from '../shared/types';
import { formatCurrencyINR, metricsFromTotals } from '../shared/incentive';
import { isOn, ladderLabel } from '../shared/plans';
import { round2 } from '../utils/format';

/** How every bonus pays: the quality, connects and talk time bands, store visit tiers, and any extra of the cycle. */
export function TierSlabSection({ agentRecord, plan }: { agentRecord: AgentRecord; plan: Plan }) {
  const { result, totals, quality, absentDays } = agentRecord;
  const metrics = metricsFromTotals(totals, quality, absentDays);
  const currentClass = result.className || 'NQ';
  const { bonuses } = plan;

  const bands = [
    { key: 'quality' as const, label: 'Quality score', unit: '%', cfg: bonuses.quality, now: metrics.qualityScore === null ? '-' : `${round2(metrics.qualityScore)}%`, band: result.quality.band },
    { key: 'connects' as const, label: 'Connects a day', unit: '', cfg: bonuses.connects, now: String(metrics.avgConnects), band: result.connects.band },
    { key: 'talkMinutes' as const, label: 'Talk time a day', unit: ' min', cfg: bonuses.talkMinutes, now: `${metrics.avgTalkMinutes} min`, band: result.talk.band },
  ].filter((b) => isOn(plan, b.key));

  const visitsOn = isOn(plan, 'visits') && plan.visitTiers.length > 0;
  const ladder = isOn(plan, 'ladder') && plan.ladder?.steps?.length ? plan.ladder : null;
  const kicker = isOn(plan, 'kicker') ? plan.kicker : undefined;

  return (
    <>
      {bands.length > 0 && (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h3>What the bonuses pay</h3>
              <p>The amounts depend on your class. These are for {currentClass === 'NQ' ? 'no class yet' : `class ${currentClass}`}.</p>
            </div>
          </div>
          <div className="sheet-scroll">
            <table className="sheet">
              <thead>
                <tr>
                  <th>Bonus</th>
                  <th>Mid from</th>
                  <th>Mid pays</th>
                  <th>High from</th>
                  <th>High pays</th>
                  <th>You now</th>
                </tr>
              </thead>
              <tbody>
                {bands.map((b) => (
                  <tr key={b.key}>
                    <td>{b.label}</td>
                    <td>{b.cfg.mid}{b.unit}</td>
                    <td>{formatCurrencyINR(b.cfg.amounts[currentClass]?.[1] || 0)}</td>
                    <td>{b.cfg.high}{b.unit}</td>
                    <td>{formatCurrencyINR(b.cfg.amounts[currentClass]?.[0] || 0)}</td>
                    <td>
                      {b.now} <span className={`tag ${b.band === 'None' ? '' : 'tag-good'}`}>{b.band === 'None' ? 'Below mid' : b.band}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {visitsOn && (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h3>What store visits pay</h3>
              <p>You have {totals.visitsAttributed} attributed visits</p>
            </div>
          </div>
          <div className="sheet-scroll">
            <table className="sheet">
              <thead>
                <tr>
                  <th>Tier</th>
                  <th>Visits from</th>
                  <th>Pays</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {plan.visitTiers.map((t) => {
                  const current = result.rider?.tier === t.tier;
                  return (
                    <tr key={t.tier} className={current ? 'is-now' : undefined}>
                      <td>Tier {t.tier}</td>
                      <td>{t.min}</td>
                      <td>{formatCurrencyINR(t.payout)}</td>
                      <td>
                        {current ? <span className="tag tag-now">You are here</span> : totals.visitsAttributed >= t.min ? <span className="tag tag-good">Reached</span> : `${t.min - totals.visitsAttributed} more`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {ladder && (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h3>Achievement ladder</h3>
              <p>
                For revenue below 100% of your target ({formatCurrencyINR(plan.target)}).{' '}
                {ladder.combine === 'replace'
                  ? 'Below 100% it is paid instead of the class rate.'
                  : ladder.combine === 'onlyNQ'
                  ? 'Paid only if you have not reached a class.'
                  : 'Paid on top of your class incentive.'}
              </p>
            </div>
            <span className="tag">{result.ladder ? `${ladderLabel(result.ladder)}, ${formatCurrencyINR(result.ladder.amount)}` : '-'}</span>
          </div>
          <div className="sheet-scroll">
            <table className="sheet">
              <thead>
                <tr>
                  <th>Achievement</th>
                  <th>Sales from</th>
                  <th>Pays</th>
                </tr>
              </thead>
              <tbody>
                {[...ladder.steps].sort((a, b) => a.minPct - b.minPct).map((st, i) => (
                  <tr key={st.minPct} className={result.ladder?.step === i + 1 ? 'is-now' : undefined}>
                    <td>{st.minPct}%+</td>
                    <td>{formatCurrencyINR(Math.ceil((plan.target * st.minPct) / 100))}</td>
                    <td>{ladder.payType === 'rate' ? `${(st.value * 100).toFixed(2)}% of sales` : formatCurrencyINR(st.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {kicker && (
        <div className="panel">
          <div className="panel-head">
            <div>
              <h3>Behaviour kicker</h3>
              <p>Both are needed for {formatCurrencyINR(kicker.amount)}</p>
            </div>
            <span className={`tag ${result.kicker?.met ? 'tag-good' : ''}`}>{result.kicker?.met ? `Met, ${formatCurrencyINR(result.kicker.amount)}` : 'Not met yet'}</span>
          </div>
          <dl className="rows">
            <div>
              <dt>Active days</dt>
              <dd>{totals.activeDays} of {kicker.minActiveDays} needed</dd>
            </div>
            <div>
              <dt>Quality score</dt>
              <dd>{result.quality?.value ?? 'No audit'} of {kicker.minQuality} needed</dd>
            </div>
          </dl>
        </div>
      )}
    </>
  );
}
