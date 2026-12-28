# Prompt: Diwali 2026 incentive rules

You are given `diwali_2026_incentive_rules.csv`, the incentive rules for call sales agents at The Sleep Company for one cycle, Diwali 2026 (1 October to 30 November 2026). Read the whole file, then use it to explain the structure, answer questions and calculate payouts. The file holds rules only: no agent names or performance data.

**Your task:** [WRITE THE TASK HERE, for example "Calculate the payout for each agent in the attached sheet". If this is left blank, pass the worked examples below, confirm you are ready, and wait.]

## Background

- There are three agent types: `HO`, `STORE` and `PRE_SALES`. HO and STORE share the same structure but have different targets and store-visit tiers. PRE_SALES has its own structure, with no revenue target or class.
- All totals and averages cover the full two-month cycle. Nothing is calculated per month or per 25th-to-24th pay cycle.
- Amounts are in Indian rupees (INR). ₹1,30,00,000 is 13,000,000.

## How to read the CSV

Each row is one rule (111 rows).

| Column | Meaning |
|---|---|
| `rule_id` | Unique id. Quote it when you explain a payout. |
| `agent_type` | `HO`, `STORE` or `PRE_SALES` |
| `component` | What the rule decides: `target`, `revenue_incentive`, `quality_bonus`, `connects_bonus`, `talk_time_bonus`, `store_visit_rider`, `quality_deduction`, `attendance_deduction`, `behaviour_kicker`, `quality_gate`, `calls_incentive`, `talk_time_incentive` |
| `class` | Revenue class the row applies to (`NQ`, `A`, `B`, `C`, `D`). `ANY` = every class. Blank = classes do not apply. |
| `level` | Class, band (`Mid` / `High`) or tier |
| `metric`, `metric_unit` | The number to compare, and its unit |
| `min_value`, `min_inclusive` | Lower limit. `yes` means "at least"; `no` means "more than". |
| `max_value`, `max_inclusive` | Upper limit. Blank = no upper limit. |
| `pct_of_target_above` | For classes, the % of target that sales must exceed |
| `payout_type` | `rate_on_total_sales`, `fixed`, `deduct_fixed` (subtract a fixed INR amount), `deduct_pct_of_gross_revenue_incentive` (subtract a % of the revenue incentive before deductions), or `none` (the row is a target or a condition, not a payment) |
| `payout_value`, `payout_unit` | A fraction of sales (0.0015 = 0.15%), a fixed INR amount, or a percent (25 = 25%). Deductions are written as positive numbers: subtract them. |
| `prerequisite` | A condition that must also be true |
| `notes` | Extra detail |
| `status` | `dashboard_default` = from the dashboard's code; `owner_table` = from the owner's tables |

If no row matches a metric, that component is ₹0.

## How to calculate

"Round half up" means 89.5 becomes 90 and 89.4 becomes 89. An active day is a worked day; a half day counts as 0.5. With no active days, the daily averages are 0.

### HO and STORE

1. **Class:** find the `revenue_incentive` row matching total sales in the cycle. The limits are "more than", so sales exactly on a limit stay in the lower class.
2. **Gross revenue incentive:** total sales × the class rate, rounded half up to the rupee. The rate applies to **all** sales, not only the part above the limit.
3. **Quality deduction:** round the average audit score, then find the `quality_deduction` row.
4. **Attendance deduction:** find the `attendance_deduction` row for present days in the cycle. Present days can end in .5 and are **not** rounded, so 52.5 falls in the 5% row and 44.5 in the 100% row. The percentage is taken from the **gross** revenue incentive (step 2), rounded half up.
5. **Net revenue incentive:** gross minus both deductions, never below ₹0.
6. **Quality bonus:** use the rounded audit score and the agent's class. No audit means no quality bonus.
7. **Connects bonus:** total unique connects ÷ active days, rounded, then find the row for the agent's class.
8. **Talk time bonus:** total talk minutes ÷ active days, rounded, then find the row for the agent's class.
9. **Store-visit rider:** find the tier for the total attributed store visits in the cycle. Only the highest tier reached is paid. Class does not matter.
10. **Behaviour Kicker:** a flat ₹1,000 when present days are at least 53 **and** the rounded audit score is at least 80. Class does not matter.
11. **Total:** add 5 to 10.

Both deductions can apply together, and both come off the **revenue incentive only**. The attendance percentage is always taken from the full gross amount, not from what is left after the quality deduction (confirmed by the owner). They never change the class, and never reduce the bonuses, the rider or the kicker.

NQ agents get no revenue incentive, so there is nothing to deduct. They can still earn the bonuses, the rider and the kicker.

### PRE_SALES

1. **Quality gate:** round the average audit score. Below 85, or with no audit, the total is ₹0.
2. **Calls incentive:** total inbound calls ÷ active days, rounded, then find the tier.
3. **Talk time incentive:** average talk **seconds per call**, weighted by each day's inbound calls (sum of daily average × that day's calls, ÷ total calls), rounded, then find the tier.
4. **Total:** add 2 and 3. The maximum is ₹4,000.

## Worked examples: check yourself first

Calculate these from the CSV before starting the task. If any answer differs, re-read the rules.

Connects and talk minutes are averages per active day.

**Inputs**

| # | Type | Sales | Quality | Connects | Talk min | Visits | Present days |
|---|---|---|---|---|---|---|---|
| 1 | HO | 96,25,000 | 92 | 148 | 185 | 154 | 53 |
| 2 | STORE | 1,23,20,000 | 88 | 142 | 168 | 308 | 50 |
| 3 | HO | 81,00,000 (exactly 90%) | 90 | 145 | 180 | 110 | 53 |
| 4 | HO | 1,44,00,001 | 80 | 145 | 180 | 220 | 47 |
| 5 | STORE | 1,30,00,000 (exactly 100%) | no audit | 139 | 164 | 224 | 52.5 |
| 6 | HO | 96,25,000 | 74 | 148 | 185 | 154 | 53 |
| 7 | HO | 96,25,000 | 78 | 148 | 185 | 154 | 45 |
| 8 | STORE | 1,60,00,000 | 84 | 145 | 165 | 225 | 54 |
| 9 | HO | 96,25,000 | 85 | 148 | 185 | 154 | 44.5 |

**Expected results**

| # | Class | Gross revenue | Quality deduction | Attendance deduction | Net revenue | Quality bonus | Connects | Talk | Rider | Kicker | Total |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | B | 28,875 | 0 | 0 | 28,875 | 1,300 | 1,300 | 1,500 | 2,200 | 1,000 | **36,175** |
| 2 | A | 18,480 | 0 | 924 | 17,556 | 1,000 | 900 | 1,000 | 4,000 | 0 | **24,456** |
| 3 | NQ | 0 | 0 | 0 | 0 | 1,000 | 1,100 | 1,000 | 2,200 | 1,000 | **6,300** |
| 4 | D | 86,400 | 2,500 | 21,600 | 62,300 | 0 | 2,500 | 3,000 | 7,000 | 0 | **74,800** |
| 5 | A | 19,500 | 0 | 975 | 18,525 | 0 | 0 | 0 | 0 | 0 | **18,525** |
| 6 | B | 28,875 | 28,875 | 0 | 0 | 0 | 1,300 | 1,500 | 2,200 | 0 | **5,000** |
| 7 | B | 28,875 | 3,500 | 17,325 | 8,050 | 0 | 1,300 | 1,500 | 2,200 | 0 | **13,050** |
| 8 | C | 72,000 | 1,200 | 0 | 70,800 | 0 | 1,500 | 1,250 | 2,200 | 1,000 | **76,750** |
| 9 | B | 28,875 | 0 | 28,875 | 0 | 1,000 | 1,300 | 1,500 | 2,200 | 0 | **6,000** |

| # | Type | Calls a day | Seconds per call | Quality | Total |
|---|---|---|---|---|---|
| 10 | PRE_SALES | 118 | 195 | 90 | **2,000** |
| 11 | PRE_SALES | 131 | 211 | 84 | **0** (gate not met) |
| 12 | PRE_SALES | 131 | 211 | 85 | **4,000** |
| 13 | PRE_SALES | 100 | 166 | 90 | **500** |

## Assumptions

The owner has not confirmed these yet. If one affects a payout, say so in your answer.

1. **More than 53 present days** = no attendance deduction, the same as 53.
2. **No audit** = no quality deduction, and the kicker is not met.
3. **Present days** are the same as active days in the cycle (a half day counts as 0.5).
4. **The kicker and deductions are for HO and STORE only.** Pre Sales has no revenue incentive to deduct from.

## Limits

- Rows marked `dashboard_default` are the default Diwali 2026 rules in the dashboard's code. They were not compared with the live cycle record, which overrides them if someone edited it in Admin. Say this if your answer will be used to pay people.
- The deductions and the kicker are **not** in the dashboard's default rules, so a total shown in the dashboard may differ from a total worked out here.
- There are no rupee-slab classes, Achievement Ladder or location-specific structures. Do not add them.
- Do not apply these rules to December 2026 or any other cycle.
- If an input is missing or unclear (agent type, present days, audit score, units), say what is missing. Do not guess.

## How to answer

- Show the class, each component, both deductions, the total and the `rule_id` values used.
- Write rupee amounts in Indian format, for example ₹1,01,400.
- Keep facts from the CSV separate from your own assumptions.
