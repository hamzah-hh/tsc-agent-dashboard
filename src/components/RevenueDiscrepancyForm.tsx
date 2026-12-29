import { useState } from 'react';
import { ExternalLink } from 'lucide-react';

const FORM_URL = 'https://forms.cloud.microsoft/r/yjBBFZhSyj';

/** The Microsoft form for a missing order or a wrong amount, shown in place. */
export function RevenueDiscrepancyForm() {
  const [open, setOpen] = useState(true);

  return (
    <div id="revenue-discrepancy-section" className="panel section">
      <div className="panel-head">
        <div>
          <h3>Report a revenue discrepancy</h3>
          <p>For a missing order, a wrong amount or the wrong channel. Finance and ops reply in 24 to 48 hours.</p>
        </div>
        <div className="actions">
          <a href={FORM_URL} target="_blank" rel="noopener noreferrer" className="btn">
            Open in a new tab
            <ExternalLink className="icon" aria-hidden />
          </a>
          <button type="button" onClick={() => setOpen(!open)} className="btn" aria-expanded={open}>
            {open ? 'Hide form' : 'Show form'}
          </button>
        </div>
      </div>
      {open && <iframe title="Revenue discrepancy form" src={`${FORM_URL}?embed=true`} className="embed" allowFullScreen />}
    </div>
  );
}
