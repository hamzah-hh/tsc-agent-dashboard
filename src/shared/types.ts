export interface PlanClass {
  name: string;
  /** Achievement mode: sales must be MORE than this % of the target. Slab mode: filled in by getRevenuePlan for the scales only. */
  abovePct: number;
  rate: number;
  /** Slab mode only: sales of at least this many rupees reach the class. */
  minSales?: number;
}

/**
 * How the class is chosen. 'achievement' (default): sales against the target (more than X%).
 * 'slab': fixed rupee slabs (sales of at least X rupees), whatever the target.
 */
export type ClassMode = 'achievement' | 'slab';

export interface BonusBandConfig {
  high: number;
  mid: number;
  amounts: Record<string, [number, number]>; // className -> [HighAmount, MidAmount]
}

export interface VisitTier {
  tier: number;
  min: number;
  payout: number;
}

export interface DeductionRule {
  metric: 'absentDays' | 'qualityScore';
  op: '<' | '<=' | '>' | '>=' | '=';
  threshold: number;
  type: 'fixed' | 'percent';
  value: number;
}

/** Incentive types of a revenue plan that can be switched off for a cycle. */
export type RevenueIncentiveKey = 'revenue' | 'quality' | 'connects' | 'talkMinutes' | 'visits' | 'ladder' | 'kicker';

/** One Achievement Ladder step: revenue achievement of at least minPct (% of target, below 100) pays value. */
export interface LadderStep {
  minPct: number;
  /** payType 'fixed': rupees. payType 'rate': a fraction of all sales (0.001 = 0.10%). */
  value: number;
}

/**
 * Achievement Ladder: pays agents below 100% of their revenue target by the highest step reached.
 * combine: 'replace' = below 100% the ladder pays instead of the class rate; 'onlyNQ' = paid only to agents
 * with no class; 'stack' = paid on top of the class incentive.
 */
export interface AchievementLadder {
  payType: 'fixed' | 'rate';
  combine: 'replace' | 'onlyNQ' | 'stack';
  steps: LadderStep[];
}

/** Behaviour Kicker: a fixed amount for at least minActiveDays active days AND a Quality Score of at least minQuality. */
export interface BehaviourKicker {
  minActiveDays: number;
  minQuality: number;
  amount: number;
}
/** Pre Sales: the two incentives, and the quality gate in front of them. */
export type PreSalesIncentiveKey = 'calls' | 'talkSeconds' | 'qualityGate';

export interface Plan {
  target: number;
  classMode?: ClassMode;
  /** Incentive types switched off for this cycle (pay ₹0 and are hidden from agents). Missing = all on. */
  disabled?: RevenueIncentiveKey[];
  /** Achievement Ladder for agents below 100% of target (missing = not part of this cycle). */
  ladder?: AchievementLadder;
  /** Behaviour Kicker (missing = not part of this cycle). */
  kicker?: BehaviourKicker;
  classes: PlanClass[];
  bonuses: {
    quality: BonusBandConfig;
    connects: BonusBandConfig;
    talkMinutes: BonusBandConfig;
  };
  visitTiers: VisitTier[];
  deductionRules: DeductionRule[];
}

export type AgentType = 'HO' | 'STORE' | 'PRE_SALES';

/** One payout step of a Pre Sales incentive. The value must be at least `min` (inclusive). */
export interface PreSalesTier {
  min: number;
  payout: number;
}

/**
 * Pre Sales plan: two incentives (inbound calls per day, average talk time in seconds).
 * Both are paid only when the Quality Score is at least `qualityGate`.
 */
export interface PreSalesPlan {
  qualityGate: number;
  /** Switched off for this cycle. 'qualityGate' off: both incentives pay whatever the Quality Score. Missing = all on. */
  disabled?: PreSalesIncentiveKey[];
  calls: PreSalesTier[];
  talkSeconds: PreSalesTier[];
  // 'weighted' = total talk time / total calls (Inbound_Calls weights each day's average)
  // 'simple'   = plain average of the daily values
  talkMethod: 'weighted' | 'simple';
}

export interface PreSalesMetrics {
  avgCalls: number;
  avgTalkSeconds: number;
  qualityScore: number | null;
}

export interface PreSalesLineResult {
  value: number; // whole-number metric used to pick the tier
  tier: number; // 0 = below the first tier
  payout: number; // tier payout before the quality gate
  amount: number; // amount actually paid (0 when the quality gate is not met)
}

export interface PreSalesResult {
  qualityScore: number | null;
  qualityGate: number;
  eligible: boolean;
  calls: PreSalesLineResult;
  talk: PreSalesLineResult;
  potentialTotal: number; // what both tiers would pay if the quality gate were met
}

export interface LoginTrackerConfig {
  enabled: boolean;
  amWindowMinutes: number; // default: 30
  pmWindowMinutes: number; // default: 30
  timezone?: string; // default: 'Asia/Kolkata'
}

export interface AgentLoginSessionState {
  enabled: boolean;
  windowId: 'AM' | 'PM';
  dateKey: string;
  remainingSeconds: number;
  windowLimitMinutes: number;
  usedSeconds: number;
  secondsUntilWindowEnd: number;
  allowed: boolean;
  reason?: string;
  nextWindowOpensAt?: string;
}

export interface AgentDailyLoginActivity {
  agentEmail: string;
  date: string; // YYYY-MM-DD
  amSecondsUsed: number;
  pmSecondsUsed: number;
  lastHeartbeatTime?: number;
  lastWindow?: 'AM' | 'PM';
  updatedAt: string;
}

export interface AppConfig {
  superAdmins: string[];
  managers: string[];
  /** The Manager that the code used to add on its own has been moved into `managers` (one time). */
  legacyManagerMigrated?: boolean;
  activeCycleId: string;
  tierMap: Record<string, AgentType>;
  locations: string[];
  testMode: boolean;
  aiEnabled: boolean;
  aiTone: 'english' | 'hinglish';
  googleSpreadsheetUrl?: string;
  loginTracker?: LoginTrackerConfig;
  /** Rostering switch: off until `enabled`; with `pilotTeams` (TL emails) only those teams see it, empty = everyone. */
  roster?: { enabled: boolean; pilotTeams: string[] };
  /** Changes whenever agent records are rewritten (sync, AI text, clean-up). Servers keep the agent list cached while it stays the same. */
  dataVersion?: number;
}

export interface AccessRecord {
  role: 'agent' | 'tl';
  officialEmail: string;
  name: string;
  location: string;
  isTest?: boolean;
}

export interface Cycle {
  name: string;
  startDate: string;
  endDate: string;
  status: 'active' | 'closed';
  workingDaysPerWeek: number;
  /** The Google Sheet this cycle syncs from. When set, a sync from any other sheet is refused (a parked sheet). */
  sheetUrl?: string;
  /**
   * Separate structures for one location, e.g. { Andheri: { STORE: plan } }. An agent at that location (same name,
   * any case) gets it; everyone else gets plans.HO / plans.STORE. Keyed by location as in config/app.locations.
   */
  locationPlans?: Record<string, { HO?: Plan; STORE?: Plan }>;
  plans: {
    HO: Plan;
    STORE: Plan;
    PRE_SALES?: PreSalesPlan;
  };
}

export interface AgentDailyEntry {
  date: string;
  sales: number;
  orders: number;
  connects: number;
  talkSeconds: number;
  visitsBooked: number;
  visitsAttributed: number;
  day: number;
  /** Dialer Total_Outbound_Calls (absent on days synced before the column was stored). */
  outbound?: number;
  // Pre Sales only
  calls?: number;
  avgTalkSec?: number;
}

export interface AgentTotals {
  sales: number;
  orders: number;
  connects: number;
  talkSeconds: number;
  visitsBooked: number;
  visitsAttributed: number;
  activeDays: number;
  // Pre Sales only (optional, so existing HO / Store records stay valid)
  calls?: number; // sum of Inbound_Calls
  ttWeightedSum?: number; // sum of Avg_TT_per_day x Inbound_Calls
  ttWeightCalls?: number; // sum of Inbound_Calls on rows that have an Avg_TT_per_day value
  ttSum?: number; // sum of Avg_TT_per_day over worked days
  ttRows?: number; // number of worked days that have an Avg_TT_per_day value
}

export interface QualitySummary {
  audits: number;
  score: number;
}

export interface MetricDeductionResult {
  rule: DeductionRule;
  amount: number;
}

export interface BonusResult {
  value: number | null;
  band: 'High' | 'Mid' | 'None';
  amount: number;
}

export interface IncentiveResult {
  achievementPct: number;
  className: string;
  rate: number;
  revenueIncentiveGross: number;
  deductions: MetricDeductionResult[];
  revenueIncentiveNet: number;
  quality: BonusResult;
  connects: BonusResult;
  talk: BonusResult;
  rider: {
    tier: number;
    amount: number;
  };
  /** Present when the plan has an Achievement Ladder that is switched on. step 0 = no step reached (or 100%+). */
  ladder?: { step: number; minPct: number; amount: number; below100: boolean; replacedClass: boolean };
  /** Present when the plan has a Behaviour Kicker that is switched on. */
  kicker?: { met: boolean; activeDays: number; amount: number };
  total: number;
  // Present only for Pre Sales agents (className is 'PS' and the revenue fields are 0)
  preSales?: PreSalesResult;
}

export interface AgentRecord {
  name: string;
  officialEmail: string;
  personalEmail: string;
  location: string;
  agentType: AgentType;
  tlOfficialEmail: string;
  tlPersonalEmail: string;
  totals: AgentTotals;
  daily: AgentDailyEntry[];
  quality: QualitySummary;
  absentDays: number | null;
  lastDataDate: string;
  result: IncentiveResult;
  isTest?: boolean;
  updatedAt: string;
  aiSuggestions?: {
    lastDataDate: string;
    headline?: string;
    items?: Array<{ id: string; text: string }>;
    // Set by the server. `fingerprint` ties the text to the exact numbers it was written for
    // (see aiFingerprint in aiText.ts); text whose fingerprint no longer matches is not shown.
    generatedAt?: string;
    model?: string;
    fingerprint?: string;
  };
}

export interface Suggestion {
  id: string;
  type:
    | 'nextClass'
    | 'ordersNeeded'
    | 'fastestBonus'
    | 'storeVisits'
    | 'projection'
    | 'warning'
    | 'streak'
    | 'milestone'
    | 'headline';
  priority: number;
  gainRupees: number;
  numbers: Record<string, number>;
  defaultText: string;
  difficult: boolean;
}

export interface LeaderboardRow {
  rank: number;
  name: string;
  officialEmail: string;
  sales: number;
  achievementPct: number;
  className: string;
  totalIncentive: number;
  agentType?: AgentType;
  avgCalls?: number;
  avgTalkSeconds?: number;
  qualityScore?: number | null;
  callsTier?: number;
  talkTier?: number;
}

export interface LeaderboardRecord {
  location: string;
  updatedAt: string;
  rows: LeaderboardRow[];
}

export interface AgentLeaderboardRow {
  rank: number;
  name: string;
  officialEmail: string;
  location: string;
  agentType: AgentType;
  orders: number;
  sales: number;
  aov: number;
  achievementPct: number;
  className: string;
  activeDays: number;
  avgConnects: number;
  avgTalkMinutes: number;
  qualityScore: number | null;
  visitsAttributed: number;
  isCurrentAgent?: boolean;
  avgCalls?: number;
  avgTalkSeconds?: number;
  callsTier?: number;
  talkTier?: number;
}

export interface RevenueCategoryBreakdown {
  orders: number;
  sales: number;
  pctOfSales?: number;
}

export interface TeamDailyRevenue {
  date: string;
  day: number;
  totalOrders: number;
  totalSales: number;
  hasDoDSplit?: boolean;
  shopify: RevenueCategoryBreakdown;
  bfan: RevenueCategoryBreakdown;
  bfmp: RevenueCategoryBreakdown;
  posoc: RevenueCategoryBreakdown;
}

export interface TeamRevenueDoc {
  location: string;
  cycleId: string;
  totalSales: number;
  totalOrders: number;
  aov: number;
  hasDoDSplit?: boolean;
  categories: {
    shopify: RevenueCategoryBreakdown;
    bfan: RevenueCategoryBreakdown;
    bfmp: RevenueCategoryBreakdown;
    posoc: RevenueCategoryBreakdown;
  };
  daily: TeamDailyRevenue[];
  updatedAt: string;
}

export interface SyncLogRecord {
  time: string;
  source: 'apps-script' | 'import' | 'test';
  result: 'ok' | 'error';
  rows?: number;
  agents?: number;
  lastDataDate?: string;
  warnings?: string[];
  error?: string;
  aiOk?: number;
  aiFailed?: number;
  aiSkipped?: number; // text already current for these agents
  aiPending?: number; // not reached within the time budget (the next sync or "Generate AI text" continues)
}

export interface RawMainRow {
  Date?: any;
  Month?: any;
  Agent_Name?: any;
  Agent_Email_Official?: any;
  Agent_Email_Personal?: any;
  Agent_Location?: any;
  Agent_Tier?: any;
  Count_of_Orders?: any;
  Sales?: any;
  Average_Order_Value?: any;
  Unique_Connects?: any;
  /** Dialer Total_Outbound_Calls for the day (blank when the sheet has no such column). */
  Outbound_Calls?: any;
  Talk_Time_Minutes?: any;
  TL_Official_Email?: any;
  TL_Personal_Email?: any;
  Store_Visits?: any;
  Day?: any;
  Inbound_Calls?: any; // Pre Sales
  Avg_TT_per_day?: any; // Pre Sales (average talk time, seconds)
  [key: string]: any;
}

export interface RawQualityRow {
  Agent_Email_Official?: any;
  Total_Audits?: any;
  Average_Audit_Score?: any;
  [key: string]: any;
}

export interface ProcessedMetrics {
  sales: number;
  avgConnects: number;
  avgTalkMinutes: number;
  qualityScore: number | null;
  visitsAttributed: number;
  absentDays: number | null;
  /** Worked days (half days 0.5), for the Behaviour Kicker. Missing counts as 0. */
  activeDays?: number;
}

export interface RawOrderRecord {
  orderId: string;
  date: string;
  orderTime: string;
  orderValue: number;
  orderPhone: string;
  agentEmail: string;
  category: string;
  talkTimeCohort: string;
  originalPhoneOrMarketplace: string;
  consideredForOverall: boolean;
  consideredForAgent: boolean;
  agentCategory: string;
  location: string;
  channel: string;
  /** Added by /api/raw-data from the agent record (not stored). */
  agentName?: string;
}

export interface RawVisitRecord {
  id: string;
  type: 'STORE' | 'HO';
  date: string;
  bookingDate?: string;
  visitDateTime: string;
  phoneNumber: string;
  agentEmail: string;
  location: string;
  talkTimeSeconds: number;
  visitSource: string;
  interestedSubStatus?: string;
  attributedVisit?: number;
  /** Added by /api/raw-data from the agent record (not stored). */
  agentName?: string;
}

export interface LocationRevenueAgentRow {
  agentEmail: string;
  agentName?: string;
  shopifyOrders: number;
  shopifyRevenue: number;
  altOrders: number;
  altRevenue: number;
  mpOrders: number;
  mpRevenue: number;
  posOrders: number;
  posRevenue: number;
  totalOrders: number;
  totalRevenue: number;
  aov: number;
  baseSlabPct?: string;
}

export interface LocationRevenueData {
  location: string;
  totalOrders: number;
  totalRevenue: number;
  aov: number;
  categories: {
    shopify: { orders: number; sales: number };
    bfan: { orders: number; sales: number };
    bfmp: { orders: number; sales: number };
    posoc: { orders: number; sales: number };
  };
  rows: LocationRevenueAgentRow[];
}
