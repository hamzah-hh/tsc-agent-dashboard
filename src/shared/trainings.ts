/**
 * Trainings: PKTs (product knowledge tests) that trainers upload as a CSV and agents take once, timed.
 * Shared by the browser (to check a file before it is sent) and the server (which checks it again).
 */

export type PktQuestionKind = 'MCQ' | 'PARA';
export type PktAgentType = 'HO' | 'STORE' | 'PRE_SALES';

export interface PktQuestion {
  qNo: number;
  kind: PktQuestionKind;
  question: string;
  /** MCQ: the four options */
  options: string[];
  /** MCQ: the right option, 1 to 4 */
  answer: number | null;
  /** Paragraph: every one of these must appear in the answer */
  keywords: string[];
}

export interface ParsedPkt {
  questions: PktQuestion[];
  passingMarks: number;
}

/** What a trainer types next to the file. */
export interface PktMeta {
  topic: string;
  pktDate: string; // YYYY-MM-DD, first day agents can take it
  dueDate: string; // YYYY-MM-DD, last day
  durationMin: number;
  /** groups (types, optional locations), and/or selected agents by official email (owner, 11 Dec) */
  audience: PktAudience;
}

export interface PktAudience {
  types: PktAgentType[];
  locations: string[];
  /** selected agents (official emails): they get the PKT whatever their group */
  agents?: string[];
}

/** Who gets a PKT: anyone in the ticked groups (and locations), plus every selected agent. */
export function inPktAudience(aud: Partial<PktAudience> | null | undefined, a: { officialEmail?: string; agentType?: string; location?: string }): boolean {
  const email = String(a.officialEmail || '').toLowerCase().trim();
  if ((aud?.agents || []).some((x) => String(x).toLowerCase().trim() === email)) return true;
  const types: string[] = aud?.types || [];
  const locs = (aud?.locations || []).map((l) => String(l).toLowerCase().trim());
  return types.includes(String(a.agentType)) && (!locs.length || locs.includes(String(a.location || '').toLowerCase().trim()));
}

/** The groups a trainer ticks when uploading a PKT. */
export const PKT_GROUPS: Array<{ id: string; label: string; type: PktAgentType; location?: string }> = [
  { id: 'HO', label: 'HO Callers', type: 'HO' },
  { id: 'STORE_ANDHERI', label: 'Store Callers - Andheri', type: 'STORE', location: 'Andheri' },
  { id: 'STORE_BANGALORE', label: 'Store Callers - Bangalore', type: 'STORE', location: 'Bangalore' },
  { id: 'PRE_SALES', label: 'Pre Sales', type: 'PRE_SALES' },
];

/** The ticked groups as an audience. A PKT's locations apply to all its groups, so one store city also lists where the other ticked groups sit. */
export function pktGroupAudience(ticked: string[], agents: Array<{ agentType: string; location: string }>): Pick<PktAudience, 'types' | 'locations'> {
  const groups = PKT_GROUPS.filter((g) => ticked.includes(g.id));
  const types = [...new Set(groups.map((g) => g.type))];
  const stores = groups.flatMap((g) => g.location || []);
  if (stores.length !== 1) return { types, locations: [] };
  const others = agents.filter((a) => a.agentType !== 'STORE' && types.includes(a.agentType as PktAgentType)).map((a) => a.location);
  return { types, locations: [...new Set([...stores, ...others.filter(Boolean)])].sort() };
}

export const PKT_MAX_SELECTED = 500;

export const PKT_LIMITS = { maxQuestions: 200, maxDurationMin: 240, maxTopic: 120, maxQuestion: 1000, maxOption: 300, maxFileBytes: 1_000_000 };

/** The columns, as the trainer's guide lists them. */
export const PKT_COLUMNS = ['Question_Number', 'Question', 'Question_Type', 'MCQ_O1', 'MCQ_O2', 'MCQ_O3', 'MCQ_O4', 'MCQ_Ans', 'PG_ANS_Keywords', 'Passing_Marks'] as const;

/** A ready-made example file the trainer can download and fill in. */
export const PKT_TEMPLATE_CSV = [
  PKT_COLUMNS.join(','),
  '1,Which mattress layer adapts to body shape?,MCQ,Memory foam,Spring coil,Coir,Latex,1,,3',
  '2,What is the trial period on our mattresses?,MCQ,30 nights,60 nights,100 nights,365 nights,3,,',
  '3,Explain the SmartGRID technology to a customer.,Paragraph,,,,,,"grid, pressure, support",',
  '4,Which product is best for back pain?,MCQ,Smart Ortho,Smart Lite,Pillow,Recliner,Smart Ortho,,',
].join('\n');

// ------------------------------------------------------------------ CSV reading

/** Reads CSV text (Excel or Google Sheets export): quotes, commas and line breaks inside quotes, a BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

const headerKey = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');
const HEADER_ALIASES: Record<string, string[]> = {
  Question_Number: ['questionnumber', 'questionno', 'qno', 'qnumber', 'srno', 'no', 'number'],
  Question: ['question', 'questiontext'],
  Question_Type: ['questiontype', 'type'],
  MCQ_O1: ['mcqo1', 'option1', 'o1', 'mcqoption1'],
  MCQ_O2: ['mcqo2', 'option2', 'o2', 'mcqoption2'],
  MCQ_O3: ['mcqo3', 'option3', 'o3', 'mcqoption3'],
  MCQ_O4: ['mcqo4', 'option4', 'o4', 'mcqoption4'],
  MCQ_Ans: ['mcqans', 'mcqanswer', 'answer', 'correctoption', 'correctanswer'],
  PG_ANS_Keywords: ['pgsanskeywords', 'pganskeywords', 'keywords', 'paragraphkeywords', 'pgkeywords'],
  Passing_Marks: ['passingmarks', 'passmarks', 'passing'],
};

const typeOf = (raw: string): PktQuestionKind | null => {
  const k = headerKey(raw);
  if (['mcq', 'mcqquestion', 'multiplechoice', 'mcqs'].includes(k)) return 'MCQ';
  if (['paragraph', 'paragraphquestion', 'para', 'pg', 'pgquestion', 'text', 'descriptive'].includes(k)) return 'PARA';
  return null;
};

export const normText = (s: string) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Checks a trainer's file. Every problem is listed in plain words with its row, so the trainer can fix them all
 * at once; nothing is saved unless the list is empty.
 */
export function parsePktCsv(text: string): { ok: true; pkt: ParsedPkt } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!text || !text.trim()) return { ok: false, errors: ['The file is empty. Download the template, fill it in and save it as CSV.'] };
  if (text.length > PKT_LIMITS.maxFileBytes) return { ok: false, errors: ['The file is too large (over 1 MB). A PKT file only needs the question rows.'] };
  if (/^PK\u0003\u0004/.test(text)) return { ok: false, errors: ['This is an Excel file (.xlsx). In Excel: File > Save As > "CSV UTF-8 (Comma delimited)", then upload that file.'] };
  const rows = parseCsv(text);
  if (rows.length < 2) return { ok: false, errors: ['The file has a header row but no questions. Add one row per question under the header.'] };

  const header = rows[0].map(headerKey);
  const col: Record<string, number> = {};
  for (const [name, aliases] of Object.entries(HEADER_ALIASES)) {
    const idx = header.findIndex((h) => h === headerKey(name) || aliases.includes(h));
    if (idx >= 0) col[name] = idx;
  }
  const missing = ['Question_Number', 'Question', 'Question_Type'].filter((c) => col[c] === undefined);
  if (missing.length) {
    return {
      ok: false,
      errors: [`The first row must be the column names. Missing: ${missing.join(', ')}. Found: ${rows[0].map((h) => h.trim()).filter(Boolean).join(', ') || '(nothing)'}. Copy the header row from the template.`],
    };
  }
  const get = (r: string[], name: string) => (col[name] === undefined ? '' : String(r[col[name]] ?? '').trim());

  const questions: PktQuestion[] = [];
  const seen = new Set<number>();
  let passing: number | null = null;
  rows.slice(1).forEach((r, i) => {
    const line = i + 2; // as the spreadsheet numbers it
    const where = `Row ${line}`;
    const qRaw = get(r, 'Question_Number');
    const qNo = Number(qRaw);
    if (!/^\d+$/.test(qRaw) || qNo < 1) {
      errors.push(`${where}: Question_Number is "${qRaw || '(empty)'}". Use a whole number: 1, 2, 3...`);
      return;
    }
    if (seen.has(qNo)) errors.push(`${where}: question number ${qNo} is used twice. Each question needs its own number.`);
    seen.add(qNo);
    const at = `${where} (question ${qNo})`;
    const question = get(r, 'Question');
    if (!question) errors.push(`${at}: the Question column is empty.`);
    else if (question.length > PKT_LIMITS.maxQuestion) errors.push(`${at}: the question is longer than ${PKT_LIMITS.maxQuestion} characters.`);
    const kind = typeOf(get(r, 'Question_Type'));
    if (!kind) {
      errors.push(`${at}: Question_Type is "${get(r, 'Question_Type') || '(empty)'}". Write MCQ or Paragraph.`);
      return;
    }
    const pm = get(r, 'Passing_Marks');
    if (pm !== '') {
      const n = Number(pm);
      if (!/^\d+$/.test(pm)) errors.push(`${at}: Passing_Marks is "${pm}". Use a whole number, e.g. 7.`);
      else if (passing !== null && passing !== n) errors.push(`${at}: Passing_Marks is ${n} here but ${passing} on an earlier row. Write it once (on the first row is enough).`);
      else passing = n;
    }
    if (kind === 'MCQ') {
      const options = ['MCQ_O1', 'MCQ_O2', 'MCQ_O3', 'MCQ_O4'].map((c) => get(r, c));
      const empty = options.map((o, k) => (o ? null : `MCQ_O${k + 1}`)).filter(Boolean);
      if (empty.length) errors.push(`${at}: an MCQ needs all 4 options. Empty: ${empty.join(', ')}.`);
      if (options.some((o) => o.length > PKT_LIMITS.maxOption)) errors.push(`${at}: an option is longer than ${PKT_LIMITS.maxOption} characters.`);
      const ans = get(r, 'MCQ_Ans');
      let answer: number | null = null;
      const k = headerKey(ans);
      if (/^[1-4]$/.test(k)) answer = Number(k);
      else if (/^(o|mcqo|option)[1-4]$/.test(k)) answer = Number(k.slice(-1));
      else if (/^[a-d]$/.test(k)) answer = 'abcd'.indexOf(k) + 1;
      else if (ans) {
        const hit = options.findIndex((o) => o && normText(o) === normText(ans));
        if (hit >= 0) answer = hit + 1;
      }
      if (!answer) errors.push(`${at}: MCQ_Ans is "${ans || '(empty)'}". Write the right option's number (1, 2, 3 or 4) or copy the option's text exactly.`);
      questions.push({ qNo, kind, question, options, answer, keywords: [] });
    } else {
      const keywords = get(r, 'PG_ANS_Keywords').split(',').map((x) => normText(x)).filter(Boolean);
      if (!keywords.length) errors.push(`${at}: a Paragraph question needs keywords in PG_ANS_Keywords, separated by commas (e.g. grid, pressure, support).`);
      questions.push({ qNo, kind, question, options: [], answer: null, keywords: [...new Set(keywords)] });
    }
  });
  if (questions.length > PKT_LIMITS.maxQuestions) errors.push(`The file has ${questions.length} questions; at most ${PKT_LIMITS.maxQuestions} are allowed in one PKT.`);
  if (passing === null) errors.push('Passing_Marks is missing. Write the marks needed to pass (a whole number) in the Passing_Marks column of the first question row.');
  else {
    // Every question row counts, also one with another problem, so the message matches the file
    const rowsInFile = rows.length - 1;
    if (passing > rowsInFile) errors.push(`Passing_Marks is ${passing}, but the file has only ${rowsInFile} question(s), 1 mark each. It cannot be more than ${rowsInFile}.`);
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, pkt: { questions: questions.sort((a, b) => a.qNo - b.qNo), passingMarks: passing! } };
}

/** Checks the form fields next to the file. */
export function checkPktMeta(m: Partial<PktMeta>, today: string): string[] {
  const e: string[] = [];
  const isDay = (d: unknown) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));
  const topic = String(m.topic ?? '').trim();
  if (!topic) e.push('Give the PKT a topic.');
  else if (topic.length > PKT_LIMITS.maxTopic) e.push(`The topic can be at most ${PKT_LIMITS.maxTopic} characters.`);
  if (!isDay(m.pktDate)) e.push('Pick the PKT date (the first day agents can take it).');
  if (!isDay(m.dueDate)) e.push('Pick the due date (the last day agents can take it).');
  if (isDay(m.pktDate) && isDay(m.dueDate) && m.dueDate! < m.pktDate!) e.push('The due date cannot be before the PKT date.');
  if (isDay(m.dueDate) && m.dueDate! < today) e.push('The due date has already passed.');
  const d = Number(m.durationMin);
  if (!Number.isInteger(d) || d < 1 || d > PKT_LIMITS.maxDurationMin) e.push(`The duration is in minutes, from 1 to ${PKT_LIMITS.maxDurationMin}.`);
  const types = m.audience?.types || [];
  const agents = m.audience?.agents || [];
  if (!types.length && !agents.length) e.push('Choose who takes it: tick a group of agents (HO, Store or Pre Sales), or select agents.');
  if (agents.length > PKT_MAX_SELECTED) e.push(`At most ${PKT_MAX_SELECTED} selected agents.`);
  return e;
}

/** Marks for one answer: 1 or 0. A paragraph needs every keyword (case and spacing ignored). */
export function markAnswer(q: Pick<PktQuestion, 'kind' | 'answer' | 'keywords'>, given: unknown): number {
  if (q.kind === 'MCQ') return Number(given) === q.answer ? 1 : 0;
  const text = normText(String(given ?? ''));
  if (!text) return 0;
  return q.keywords.every((k) => text.includes(normText(k))) ? 1 : 0;
}

// ------------------------------------------------------------------ what the screens get

export type PktStatus = 'upcoming' | 'open' | 'in_progress' | 'completed' | 'missed' | 'withdrawn';

export interface PktHeader {
  id: number; // PKT Sr. No.
  topic: string;
  pktDate: string;
  dueDate: string;
  durationMin: number;
  questionCount: number;
  passingMarks: number;
}

export interface AgentPktDTO extends PktHeader {
  status: PktStatus;
  score?: number;
  passed?: boolean;
  submittedAt?: string | null;
  submitReason?: string | null;
}

/** A question as an agent sees it: never the answer or keywords. */
export interface AgentQuestionDTO {
  qNo: number;
  kind: PktQuestionKind;
  question: string;
  options: string[];
}

export interface PktAttemptDTO {
  /** whose attempt it is (official email): answers kept in the browser are only ever sent again for this agent */
  agent: string;
  pkt: PktHeader;
  questions: AgentQuestionDTO[];
  endsAt: string;
  answers: Record<string, string>;
}

export interface PktSummaryDTO extends PktHeader {
  status: 'active' | 'withdrawn';
  audience: PktAudience;
  createdBy: string;
  createdAt: string;
  assigned: number;
  completed: number;
  passed: number;
  inProgress: number;
}

export interface PktDrillRow {
  agentEmail: string;
  agentName: string;
  agentType: string;
  location: string;
  tl: string;
  status: PktStatus;
  score: number | null;
  total: number;
  pct: number | null;
  passed: boolean | null;
  startedAt: string | null;
  submittedAt: string | null;
  submitReason: string | null;
}

export const SUBMIT_REASON_LABEL: Record<string, string> = {
  submitted: 'Submitted',
  left_page: 'Left the PKT (submitted)',
  time_up: 'Time ran out (submitted)',
};

export const PKT_STATUS_LABEL: Record<PktStatus, string> = {
  upcoming: 'Opens later',
  open: 'Not started',
  in_progress: 'In progress',
  completed: 'Completed',
  missed: 'Missed',
  withdrawn: 'Withdrawn',
};

/** Reminders to agents with a PKT still to do: at most one every this many hours. */
export const PKT_REMINDER_HOURS = 6;

export const pktAgentType = (t: unknown): PktAgentType | null => (t === 'HO' || t === 'STORE' || t === 'PRE_SALES' ? t : null);
