import { soundFx } from '../utils/audio';
import { round2 } from '../utils/format';

interface SimFieldProps {
  id: string;
  label: string;
  max?: number;
  step?: number;
  slider?: boolean;
  value: number;
  onChange: (value: number) => void;
  help: string;
}

/** One figure to try: a number box, with a slider beside it where the range is known. */
export function SimField({ id, label, max = Infinity, step, slider, value, onChange, help }: SimFieldProps) {
  const set = (raw: string) => {
    soundFx.playTick();
    onChange(Math.min(max, Math.max(0, Number(raw) || 0)));
  };
  const range = { min: 0, max: Number.isFinite(max) ? max : undefined, step };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="field-row">
        {slider && <input type="range" {...range} value={value} onChange={(e) => set(e.target.value)} aria-label={label} />}
        <input id={id} type="number" {...range} value={slider ? round2(value) : value} onChange={(e) => set(e.target.value)} />
      </div>
      <p>{help}</p>
    </div>
  );
}
