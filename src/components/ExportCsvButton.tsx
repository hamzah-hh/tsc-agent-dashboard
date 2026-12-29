import { Download } from 'lucide-react';
import { CsvCell, downloadCsv } from '../utils/csv';

interface ExportCsvButtonProps {
  /** File name; ".csv" is added. */
  filename: string;
  /** The rows to export, header row first. Called when the button is pressed, so it always matches what is on screen. */
  getRows: () => CsvCell[][];
  label?: string;
  disabled?: boolean;
  title?: string;
}

/** The one "Export CSV" button used next to every table. */
export function ExportCsvButton({ filename, getRows, label = 'Export CSV', disabled, title }: ExportCsvButtonProps) {
  return (
    <button
      type="button"
      onClick={() => downloadCsv(filename, getRows())}
      disabled={disabled}
      title={title || 'Download this table as a CSV file'}
      className="btn"
    >
      <Download className="icon" aria-hidden /> {label}
    </button>
  );
}
