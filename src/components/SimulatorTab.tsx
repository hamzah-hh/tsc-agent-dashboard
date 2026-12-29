import { useState, useEffect, useRef } from 'react';
import { Plan, ProcessedMetrics } from '../shared/types';
import { calculateFromMetrics, formatCurrencyINR, formatNumberINR, roundHalfUp } from '../shared/incentive';
import { classRank, classSteps } from '../shared/classes';
import { RotateCcw } from 'lucide-react';
import { AnimatedCounter } from './AnimatedCounter';
import { soundFx } from '../utils/audio';
import { fireMilestoneBurst } from '../utils/confetti';
import { isOn } from '../shared/plans';
import { SimField } from './SimField';
import { IncentiveRows } from './IncentiveRows';

interface SimulatorTabProps {
  plan: Plan;
  initialSales: number;
  initialAvgConnects: number;
  initialAvgTalkMinutes: number;
  initialQualityScore: number;
  initialVisits: number;
  /** Worked days so far, for the Behaviour Kicker */
  initialActiveDays?: number;
  actualTotalIncentive: number;
  presetSales?: number;
}

export function SimulatorTab({
  plan,
  initialSales,
  initialAvgConnects,
  initialAvgTalkMinutes,
  initialQualityScore,
  initialVisits,
  initialActiveDays = 0,
  actualTotalIncentive,
  presetSales,
}: SimulatorTabProps) {
  // Input states
  const [sales, setSales] = useState<number>(presetSales ?? initialSales);
  const [avgConnects, setAvgConnects] = useState<number>(initialAvgConnects);
  const [avgTalkMinutes, setAvgTalkMinutes] = useState<number>(initialAvgTalkMinutes);
  const [qualityScore, setQualityScore] = useState<number>(initialQualityScore);
  const [visitsAttributed, setVisitsAttributed] = useState<number>(initialVisits);
  const [activeDays, setActiveDays] = useState<number>(initialActiveDays);
  const kickerOn = Boolean(plan.kicker) && isOn(plan, 'kicker');

  const prevClassRef = useRef<string>('NQ');

  useEffect(() => {
    if (presetSales && presetSales > 0) {
      setSales(presetSales);
    }
  }, [presetSales]);

  const handleReset = () => {
    soundFx.playPop();
    setSales(initialSales);
    setAvgConnects(initialAvgConnects);
    setAvgTalkMinutes(initialAvgTalkMinutes);
    setQualityScore(initialQualityScore);
    setVisitsAttributed(initialVisits);
    setActiveDays(initialActiveDays);
  };

  // Immediate recalculation. The real calculation rounds connects, talk minutes and the quality score to
  // whole numbers before it looks up a band, so the simulator does the same (a typed 89.6 counts as 90).
  const metrics: ProcessedMetrics = {
    sales: Math.max(0, sales),
    avgConnects: roundHalfUp(Math.max(0, avgConnects)),
    avgTalkMinutes: roundHalfUp(Math.max(0, avgTalkMinutes)),
    qualityScore: qualityScore > 0 ? roundHalfUp(Math.min(100, Math.max(0, qualityScore))) : null,
    visitsAttributed: Math.max(0, visitsAttributed),
    absentDays: null,
    activeDays: Math.max(0, activeDays),
  };

  const simResult = calculateFromMetrics(metrics, plan);
  const diffFromActual = simResult.total - actualTotalIncentive;

  // Check if class leveled up (a higher position in the plan's class list = a better class)
  useEffect(() => {
    const prevRank = classRank(plan, prevClassRef.current);
    const currentRank = classRank(plan, simResult.className);

    if (currentRank > prevRank && prevRank > 0) {
      fireMilestoneBurst(0.65, 0.4);
    }
    prevClassRef.current = simResult.className;
  }, [simResult.className]);

  // Help texts for bands & tiers
  const qCfg = plan.bonuses.quality;
  const cCfg = plan.bonuses.connects;
  const tCfg = plan.bonuses.talkMinutes;

  // Class presets come from the plan: each one sets revenue to the first rupee that reaches the class
  const steps = classSteps(plan);
  const topVisitTier = [...plan.visitTiers].sort((a, b) => a.min - b.min).at(-1);

  const applyPreset = (presetName: string) => {
    soundFx.playPop();
    if (presetName.startsWith('class:')) {
      const step = steps.find((s) => s.name === presetName.slice('class:'.length));
      if (step) setSales(step.minSales);
    } else if (presetName === 'maxBonuses') {
      setAvgConnects(cCfg.high);
      setAvgTalkMinutes(tCfg.high);
      setQualityScore(qCfg.high);
    } else if (presetName === 'everythingTop') {
      // Everything at the top: the top class, all three bonuses High, the top store-visit tier
      const top = steps[steps.length - 1];
      if (top) setSales(top.minSales);
      setAvgConnects(cCfg.high);
      setAvgTalkMinutes(tCfg.high);
      setQualityScore(qCfg.high);
      if (topVisitTier) setVisitsAttributed(topVisitTier.min);
      fireMilestoneBurst();
    }
  };

  const highBandsOn = isOn(plan, 'quality') || isOn(plan, 'connects') || isOn(plan, 'talkMinutes');

  return (
    <div className="stack">
      <div className="pagehead">
        <p>Change a figure to see what the cycle would pay. Nothing here is saved.</p>
        <button type="button" onClick={handleReset} className="btn">
          <RotateCcw className="icon" aria-hidden />
          Back to my figures
        </button>
      </div>

      <div className="actions">
        {steps.map((s) => (
          <button key={s.name} type="button" onClick={() => applyPreset(`class:${s.name}`)} title={`Sets revenue to ${formatCurrencyINR(s.minSales)}, where class ${s.name} starts`} className="btn">
            Class {s.name} ({s.limitText})
          </button>
        ))}
        {highBandsOn && (
          <button type="button" onClick={() => applyPreset('maxBonuses')} className="btn">
            All bonuses at high
          </button>
        )}
        <button type="button" onClick={() => applyPreset('everythingTop')} className="btn">
          Everything at the top
        </button>
      </div>

      <div className="split split-form">
        <div className="panel fields">
          <div className="field">
            <div className="field-head">
              <label htmlFor="sim-sales">Sales at the end of the cycle</label>
              <div className="actions">
                {[1, 5, 10].map((lakh) => (
                  <button
                    key={lakh}
                    type="button"
                    className="btn"
                    onClick={() => {
                      soundFx.playTick();
                      setSales((v) => Math.max(0, v + lakh * 100000));
                    }}
                  >
                    +{lakh}L
                  </button>
                ))}
              </div>
            </div>
            <input
              id="sim-sales"
              type="number"
              min={0}
              step={50000}
              value={sales}
              onChange={(e) => {
                soundFx.playTick();
                setSales(Math.max(0, Number(e.target.value) || 0));
              }}
            />
            <p>
              {formatCurrencyINR(sales)} against a {formatCurrencyINR(plan.target)} target
            </p>
          </div>

          {isOn(plan, 'connects') && (
            <SimField id="sim-connects" label="Unique connects a day" max={250} slider value={avgConnects} onChange={setAvgConnects} help={`Mid from ${cCfg.mid}, high from ${cCfg.high}`} />
          )}
          {isOn(plan, 'talkMinutes') && (
            <SimField id="sim-talk" label="Talk time a day, in minutes" max={300} slider value={avgTalkMinutes} onChange={setAvgTalkMinutes} help={`Mid from ${tCfg.mid}, high from ${tCfg.high}`} />
          )}
          {isOn(plan, 'quality') && (
            <SimField id="sim-quality" label="Quality score, in %" max={100} slider value={qualityScore} onChange={setQualityScore} help={`Mid from ${qCfg.mid}, high from ${qCfg.high}, rounded to a whole number`} />
          )}
          {kickerOn && plan.kicker && (
            <SimField
              id="sim-active-days"
              label="Active days in the cycle"
              max={31}
              step={0.5}
              value={activeDays}
              onChange={setActiveDays}
              help={`${plan.kicker.minActiveDays} active days and a quality score of ${plan.kicker.minQuality} pay the ${formatCurrencyINR(plan.kicker.amount)} behaviour kicker`}
            />
          )}
          {isOn(plan, 'visits') && (
            <SimField
              id="sim-visits"
              label="Attributed store visits"
              value={visitsAttributed}
              onChange={setVisitsAttributed}
              help={plan.visitTiers.map((t) => `${t.min} visits pay ${formatCurrencyINR(t.payout)}`).join(', ')}
            />
          )}
        </div>

        <div className="hero hero-sticky">
          <p className="hero-label">You would earn</p>
          <p className="hero-figure">
            <AnimatedCounter value={simResult.total} />
          </p>
          <p className="hero-note">
            {simResult.className === 'NQ' ? 'No class' : `Class ${simResult.className}, ${(simResult.rate * 100).toFixed(2)}% commission`}, {formatNumberINR(simResult.achievementPct, 1)}% of target
          </p>
          <p className="hero-change">
            {formatCurrencyINR(Math.abs(diffFromActual))} {diffFromActual >= 0 ? 'more' : 'less'} than you have earned so far
          </p>
          <IncentiveRows result={simResult} plan={plan} />
        </div>
      </div>
    </div>
  );
}
