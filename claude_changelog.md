# TSC Agent Dashboard: handover summary and change log

Written for a new Claude session first, and for a human taking over second. **Read this instead of re-exploring the repo.** Open the named files only when you need detail.

Last updated: **2026-12-05** (evening), at commit `f15c8c7`: cycle admin screen, slab mode, incentive type switches. When you change behaviour, update sections 1, 6 and 11 in the same piece of work.

---

## 1. State right now (check this first)

| Item | State on 2026-12-05 |
|---|---|
| **Incentive cycle** | `diwali-2026` (1 Oct to 30 Nov) is **over** and still the active cycle. December rows are filtered out until a new cycle is set up in Admin > Incentive cycles and rules. From December: one fixed **main sheet** (Quality and reports) plus a **monthly sheet** per cycle (agent data, Targets, Projection). Built 6-7 Dec; the main sheet is not yet set in Admin. See 9.1 and 9.4 |
| Last sync | 1 Dec, ok, data up to 30 Nov |
| Database | Neon Postgres, migrations **010 to 014 applied** and **015 (`roster_shift`) applied 8 Dec** (`npm run db:migrate` from the owner PC); **016 (`roster_attendance_override`) applied 9 Dec**; **017 (OH kind) applied 11 Dec**; **018 (trainings) applied 11 Dec** |
| Rostering | **On for all teams** (pilot list empty). Test mode off |
| Swap codes (TOTP) | Working: agents have set up codes |
| Web push | Working: devices are subscribed |
| Git | Everything up to `f15c8c7` is pushed and deployed to Vercel production (GitHub reports each deployment as success). Check `git status` for anything newer. Vercel deploys `main` automatically |
| Live site | Owner confirmed on 5 Dec that the full roster works as intended. The new Admin cycle screen has **not** been seen on the live site by Claude: the production address is **https://tsc-agent-dashboard-one.vercel.app** (from the sheet's `SYNC_URL`, 7 Dec; `/api/health` answers 200) |
| Agent guide | `docs/TSC_Agent_Guide.pdf` (**12 pages, rebuilt 11 Dec**): sign-in and tabs (with Trainings), Roster calendar with attendance marks and allowance chips, weekly offs / planned leave / optional holidays (30-day WO window, 13 WO per 3 cycles, 4 PL per 2 cycles, 4 OH a year), swapping, shift times, attendance marks and "Ask my TL to check this day", Trainings (PKTs), common questions. Source and build steps in `docs/agent-guide-source/README.md` (`guide-pages.html` + `build-guide.py`; pages 2-4 and 7 kept from the old PDF in `base-pages-2-3-4-7.pdf`). Still not covered: slab mode, switched-off incentives, Achievement Ladder, Behaviour Kicker |
| Neon usage | Production branch showed about **1.14 GB data transfer** on 5 Dec (free plan limit about 5 GB/month) |

Database facts above came from a read-only query of production on the morning of 2026-12-05. Re-query rather than trusting them later. In auto mode the Neon `run_sql` tool was blocked by the permission check; the owner must allow it for Claude to query.

## 2. What the product is

An incentive and roster dashboard for The Sleep Company's call sales team (about 70 agents).

- **Agents** see their own incentive (actual and simulated), revenue, call metrics, breaks, raw data, and book weekly offs, planned leave and swaps.
- **TLs** see their own team, location leaderboards, team summary, and approve roster requests.
- **Managers** see everything, read-only apart from roster actions.
- **Super Admin** (the owner, Hamza) also gets Admin, Sync Status and settings.
- **Cohort report viewers** (a short list in `server-cohort-report.ts`) see a private Talk Time Cohort report.

Source of truth for performance data is a **Google Sheet**. An Apps Script pushes it to the app. The roster and notifications live only in the database.

## 3. Stack and architecture

- **Frontend:** React 19, Vite 8, plain CSS in `src/design.css` (no Tailwind), Recharts, lucide-react. Light and dark themes. Views are lazy loaded.
- **API:** Express. All routes are in `server-routes.ts` plus `server-roster.ts`. Used by `server.ts`, by the Vite dev server (`vite-api-plugin.ts`) and by Vercel (`api/_source.ts`).
- **Hosting:** Vercel, region `sin1`, one function `api/index.js`, 60 s max (`vercel.json`).
- **`api/index.js` is a committed bundle.** After changing any server or shared code run `npm run build:api` and commit it. CI fails if it differs.
- **Auth:** Firebase Authentication, Google sign-in only. The server verifies the ID token and requires a verified email.
- **Database:** Neon Postgres (project `divine-fog-03953452`, Singapore; branches `production`, `preview`).
  - `doc_store`: one jsonb row per former Firestore document (`DB_MODE=postgres`). Holds config, cycles, agents, access, sync logs, raw data, reports.
  - Relational tables: `roster_limit`, `roster_entry`, `roster_swap`, `roster_audit`, `roster_totp`, `app_notification`, `push_subscription`, `schema_migrations`.
- **Firestore** (project `tsc-data-506812`) is untouched since the 9 Nov cut-over and is only the rollback (`DB_MODE=firestore` and redeploy). Its data is now stale. `firebase-applet-config.json` belongs to Auth/client setup.
- **Coaching removed (5 Dec, owner: "no value add").** No coaching tips, no "Performance Pulse" headline, no Gemini AI text. `server-ai.ts`, `src/shared/suggestions.ts` and `src/shared/aiText.ts` were deleted; `config/app.aiEnabled` / `aiTone` and stored `aiSuggestions` on old agent records are ignored. The unused `@google/genai` package was uninstalled on 28 Dec.

### Request flow
Browser signs in with Google, sends the ID token to `/api/*`. `identify()` resolves the role: `config/app.superAdmins`, then `managers`, then `access/{email}` (tl or agent), then the agent list as a fallback.

### Sync flow
Apps Script (`apps-script/Code.gs`, daily about 1:30 PM IST or "Sync Now") posts to `/api/sync` with the `X-Sync-Key` header. A sheet with an `Agents` tab uses the clean layout (`server-clean-sheet.ts` builds daily rows), then `processImport` in `server-import.ts` calculates and saves agents, access records, leaderboards and the sync log. Unchanged records are not rewritten. A successful sync sends a "Dashboard updated" push. Tabs and columns: `apps-script/README.md`. **Changing `Code.gs` requires pasting it into the sheet's script editor by hand.**

## 4. File map

| Path | What it holds |
|---|---|
| `server-routes.ts` | Main API: health, sync, auth session, agent and team data, leaderboards, admin |
| `server-roster.ts` | Roster, swaps, TOTP, notifications and push routes |
| `server-roster-db.ts` | Neon connection for roster tables, migration runner |
| `server-import.ts`, `server-clean-sheet.ts` | Sync pipeline |
| `server-db.ts`, `server-pg.ts`, `server-firebase-admin.ts` | Database facade, Postgres backend, backend choice |
| `server-raw-data.ts` | Raw orders and visits, stored in chunks |
| `server-totp.ts`, `server-push.ts` | Authenticator codes, web push |
| `server-team-ops.ts`, `server-business-overview.ts`, `server-cohort-report.ts` | Breaks/targets, business overview, private report |
| `server-login-tracker.ts` | Agent portal time limit (default 30 min AM and 30 min PM) |
| `server-scope.ts` | `isAgentOfTl` |
| `src/shared/incentive.ts`, `plans.ts` | **The only incentive calculation**, used by browser and server |
| `src/shared/roster.ts` | Pure roster rules, used by browser and server |
| `src/shared/cycleRules.ts` | Checks a cycle typed in Admin (dates, sheet link, every rule, class mode, switches); shared by browser and server |
| `src/shared/classes.ts`, `planning.ts` | Class steps and labels for screens (`classSteps`, `limitText`, `classLimitText`, `notQualifiedText`, `lakhs`), `minSalesForClass` |
| `src/components/CycleSettings.tsx` | Admin > Incentive cycles and rules (list, new, edit, make active) |
| `src/App.tsx` | Sign-in, session, role routing, login timer |
| `src/components/AgentView.tsx`, `StaffPortal.tsx` | Agent and staff shells |
| `src/components/RosterTab.tsx`, `StaffRosterTab.tsx`, `RosterCalendar.tsx`, `WoSwapCode.tsx` | Roster UI |
| `db/migrations/` | Numbered SQL, forward only |
| `public/sw.js`, `manifest.webmanifest` | Installable app and push |
| `scripts/` | `migrate.ts`, `monitor.ts`, `push-keys.cjs`, `totp-key.cjs`, `copy-firestore-to-pg.ts` |
| `tests/`, `src/shared/*.testcases.ts` | Server tests (fake Firestore, PGlite) and rule tests |

Large files: `TestCenter.tsx` (2.3k lines, Admin console), `server-routes.ts`, `server-roster.ts`, `server-import.ts` (1.5k to 1.9k). Grep before reading.

## 5. Incentive rules

Defaults live in `src/shared/plans.ts`; the stored cycle record overrides them.

**Revenue agents (HO, Store)**
- Target for the whole cycle: HO ₹90,00,000; Store ₹1,30,00,000.
- Each revenue plan has a **class mode** (`plan.classMode`, set per plan in Admin):
  - **Ach. % mode** (default, Diwali): class needs sales **more than** a % of target: A >90% (0.15%), B >100% (0.30%), C >120% (0.45%), D >160% (0.60%). Otherwise NQ.
  - **Slab mode**: class needs sales **of at least** a rupee amount (`classes[].minSales`), whatever the target. Example from the owner: 36.5L 0.10%, 43.7L 0.35%, 62.3L 0.40%, 86.1L 0.50%. The target is still required (agents see it and achievement %). `getRevenuePlan` fills each slab's `abovePct` from the target **for screen scales only**; labels come from `src/shared/classes.ts` (`limitText`, `classLimitText`, `notQualifiedText`).
- Either way the rate applies to all sales. **Classes (slabs) can be added or removed** per plan: NQ plus 1 to 8 classes, always named by position (A, B, C… up to H; `classNameAt` / `MAX_CLASSES` in `cycleRules.ts`). Bonus amounts are keyed by class name; the editor's `withClasses` moves each class's amounts with it when one is removed or added (a new top class copies the current top one's rate and amounts, limit left empty). Team view class counts and leaderboard class colours handle classes beyond D.
- **Incentive type switches** (`plan.disabled`, Admin checkboxes): revenue incentive, quality, connects, talk time bonus, store-visit rider; Pre Sales: calls, talk time, quality gate. A switched-off type pays ₹0 (engine), is hidden on agent screens (`isOn(plan, key)` from `plans.ts`). Revenue off keeps the class (bonuses use it) and skips deductions. Pre Sales gate off pays whatever the Quality Score. Every type may be off (since 30 Dec): that group then has no incentive in the cycle.
- **Achievement Ladder** (`plan.ladder`, HO/Store, set per cycle in Admin; switch key `ladder`): for revenue **below 100% of target**, the highest step reached (`sales*100 >= target*minPct`, steps below 100%) pays. Configurable: `payType` fixed ₹ (owner's choice) or a rate on all sales; `combine` **replace** (owner's choice: below 100% the class rate pays ₹0, the class still counts for bonuses), `onlyNQ` (only agents with no class), or `stack` (on top). From 100% the ladder pays nothing.
- **Behaviour Kicker** (`plan.kicker`, switch key `kicker`): one fixed amount when active days (worked days, half days 0.5) ≥ `minActiveDays` **and** Quality Score ≥ `minQuality` (no audit = not met). All three configurable.
- **Location structures** (`cycle.locationPlans`, e.g. `{ Andheri: { STORE: plan } }`): a cycle can give one location its own HO or Store structure; agents of that type at that location (name matched ignoring case and spaces) get it, everyone else gets `plans.HO` / `plans.STORE`. Lookup: `getRevenuePlan(cycle, type, location)` / `locationPlanOf` in `plans.ts`, used by `AgentView` and the sync (`server-import.ts`). Admin: "Add separate structure" (type + location from `config/app.locations`, Pre Sales excluded; starts as a copy of the type's structure), "Copy rules from" on every HO/Store structure (copies everything into the open one), and "Remove this structure". Up to 10 locations; each is checked with its location in the error text.
- Plans without these settings behave exactly as before. The editor gives every plan placeholder settings (80% ₹1,000 / 90% ₹2,000; 22 days, 85 quality, ₹1,500) **switched off**; tick them in "Incentive types paid" to use them. Results carry `result.ladder` / `result.kicker`; shown on Home, Revenue payout lines, the slab section ("4. Extra incentives this cycle") and the Simulator (which gains an Active Days input).
- Bonuses (High / Mid thresholds): Quality ≥90 / ≥85; unique connects a day ≥145 / ≥140; talk minutes a day ≥180 / ≥165. Amounts depend on class.
- Store-visit rider: HO 110/160/200/220, Store 225/290/360/420 visits give ₹2,200/4,000/5,000/7,000.
- Averages are per active day (worked days from the Dialer tab, half days 0.5), rounded half-up before the band lookup.

**Pre Sales**
- Quality gate ≥85, otherwise both incentives are ₹0. No audit counts as not met.
- Calls a day 101+/116+/131+ and talk seconds per call (weighted by calls) 166+/181+/211+ each pay ₹500/1,000/2,000.
- No revenue, class or rider; not on revenue leaderboards.

**Do not confuse** these bonus thresholds with the Team Summary productivity targets (135 connects, 2h 45m talk, break limits), which only colour figures red.

**Attribution:** orders count on `Credit_Date` (else `Date`). Only people in the `Agents` tab count; a non-Active status excludes them. Some test and named inactive people are hidden at sync by code.

## 6. Roster rules (current, as of 4 Dec)

Code: `src/shared/roster.ts`, `server-roster.ts`. History and detail: `docs/ROSTERING_FINAL_PLAN.md` (read its last section first; older sections are partly superseded).

- Dates are IST. Weeks are Monday to Sunday. Views: **pay cycle** (25th to 24th, default) and calendar month.
- **Confirmed at once only:** the first Monday to Friday weekly off (WO) of a week with a place free. First come, first served.
- **Needs TL approval:** any other or changed day (including rebooking after cancelling a confirmed one), a second WO, weekends, planned leave (PL), every swap, cancelling a confirmed day.
- A cancel request leaves the day approved until decided; it lapses if the day starts. A still-pending request is withdrawn at once.
- Pending weekday requests hold a place. Team limit default: team size / 5 rounded up, weekdays only; TLs can override per team or date.
- Booking window: WO **30 days from today**, a rolling window (owner, 9 Dec; was the end of the month and pay cycle); PL 60 days. Same for staff (`lastBookableDay`).
- Cut-off: agent until 18:00 the day before; TL until the day starts; Manager/Super Admin any time with a reason.
- **Optional holidays, OH (owner, 11 Dec):** a third kind of day off (`RosterKind` 'WO' | 'PL' | 'OH'; labels `KIND_LABEL`, `kindWithArticle`, `kindPlural` in `src/shared/roster.ts`). Only on days the Super Admin lists in Admin > Rostering (`AppConfig.optionalHolidays: {date, name}[]`, at most 60, real dates, unique, sorted; `POST /api/admin/config` `optionalHolidays`); any other day answers 409 `NOT_HOLIDAY`, for staff too. Owner's choices: every agent request **needs TL approval**; OH **does not use the team's daily places** (excluded from the counts in `dayInfos`, booking `used` and the approval check; never marked over the limit; no load line in Waiting for you); **4 per calendar year is a hard cap for everyone**, TL and manager included (409 `ALLOWANCE`; block = calendar year in `allowanceBlock('OH')`). Can be asked for up to 365 days ahead (`OH_DAYS_AHEAD`); usual cut-offs. Needs migration **017** (widens `roster_entry_kind_check` to WO, PL, OH). Screens: agent calendar shows "OH <name>" on listed days and a "Request optional holiday: <name>" button, "Optional holidays <year>: x of 4 left" chip; TL panel "Set optional holiday" on listed days, labels everywhere; Admin editor (add, remove, save). `RosterMeResponse.holidays` / `RosterTeamResponse.holidays`. Tests: section "rostering: optional holidays" (13 checks); sandbox lists five holidays.
- **Allowances (owner, 11 Dec):** an agent may book at most **13 weekly offs per block of 3 pay cycles** and **4 planned leave days per block of 2 pay cycles**. Blocks are fixed from 25 Nov 2026 (`ALLOWANCE_FROM`; WO 25 Nov–24 Feb, 25 Feb–24 May, ...; PL 25 Nov–24 Jan, 25 Jan–24 Mar, ...; `allowanceBlock` / `allowanceBlocks` in `src/shared/roster.ts`). Pending and approved days count, **including days the TL added** (owner's choice); a TL or manager may go over the limit, an agent gets 409 `ALLOWANCE` ("You have used all 13 weekly offs for 25 Nov 2026 – 24 Feb 2027. Ask your TL..."). Enforced inside the booking transaction (CTE `allow`, params $18-$20, advisory lock `roster:allowance:<email>:<kind>`). Swaps do not change the count; a cancelled, rejected, revoked or expired day frees its place. `RosterMeResponse.allowances` (blocks the booking window reaches) and `RosterTeamResponse.allowances` (per agent) feed the agent's "x of 13 left" chips and greyed buttons, and the TL panel's "x of 13 used" line. Tests: section "rostering: allowances" (9 checks); sandbox seeds Karan at 13/13 WOs and Pooja at 4/4 PL.
- **Past-day corrections (owner, 9 Dec):** TLs, managers and the Super Admin can correct any day from 25 Nov (`ATTENDANCE_FROM`) up to the day before their first normally changeable day (`isStaffCorrectionDay`: for a TL that includes today), always with a reason: book a WO or PL (confirmed at once, no limit check), revoke an approved WO/PL, or change the attendance mark (`PUT /api/roster/attendance` `{ agentEmail, day, mark: 'P'|'HD'|'A'|'UPL'|null, reason }`; null goes back to the mark from staffed time). A mark cannot be set on a day with a pending/approved WO/PL (409 `DAY_OFF`): withdraw the day off first. Mark corrections live in `roster_attendance_override` (migration 016, PK agent+day; `corrected: { computed, by, reason }` on the mark); each one notifies the agent ("Attendance corrected") and writes `roster_audit` `attendance_set`. Agents still cannot touch past days. UI: in the TL grid, past cells from 25 Nov open a correction panel (current mark and why, reason box, "Change the mark to...", Set weekly off / planned leave; an approved day off shows Revoke).
- No limit on bookings or cancellations. Swaps: 2 requests a week, 1 open at a time, expire after 72 h or at the earlier cut-off.
- Swap eligibility: same caller type, location and TL; same week; both WOs confirmed.
- **Agents never see a colleague's weekly offs** (owner, 5 Dec): they get the day from their TL. The swap screens list only the agent's own swappable WOs and the names of eligible colleagues (`colleaguesFor` in `server-roster.ts`; `SwapOptionsResponse` / `SwapColleagueDTO` in `src/shared/roster.ts`). The agent picks the colleague and types the colleague's day (any other day of the same week). Requests carry `partnerEmail` + `partnerDay`, never an entry id. Code flow: the colleague's code is checked **before** the day, so a wrong day with a wrong code only says the code is wrong; a wrong day with the right code answers `NO_MATCH` ("check the day with your TL"). Older request flow (codes off): a miss also answers `NO_MATCH` and is written to `roster_audit` as a `swap_request` with `noMatch`, so it counts toward the 2-a-week limit and days cannot be guessed one by one. Agents still see per-day slot counts (how many are off), never names.
- Staff-set entries are confirmed at once. The roster has **no effect on incentives**.
- Switch: Admin > Rostering. An empty pilot list means every team.

**Swap codes (TOTP):** on when `TOTP_ENC_KEY` (32+ chars) is set and migration 013 ran; otherwise the older request, accept, approve flow. The agent sets up once by QR code or key (**Google Authenticator** is the only app the owner wants named; it cannot be enforced technically). Agent B enters colleague A's 6-digit code; the swap then **waits for the TL**. RFC 6238 SHA-1, 30 s, ±1 step; secrets AES-256-GCM with the agent email as AAD; a code works once; 5 failures lock for 15 minutes (attempt counted atomically before checking). TL or manager can reset. Changing the key forces everyone to set up again.

**Shift times (built 8 Dec, owner's request):** Store and Pre Sales callers only (`hasShifts(agentType)`: `STORE`, `PRE_SALES`). A TL (or manager, for the team picked) sets a start time per agent per day: 09:30, 10:00, 10:30, 11:00, 11:30 or 12:00 (`SHIFT_TIMES` in `src/shared/roster.ts`, stored `'HH:MM'`, shown as "09:30 AM" by `shiftLabel`). Owner chose times over shift numbers, and a notice to the agent on every save.
- **Table** `roster_shift` (migration `015_roster_shift.sql`): one row per agent and day (PK `agent_email, day`), `start_time`, `team_key`, `is_test`, `set_by`, `set_at`. Routes check `to_regclass('roster_shift')` (`shiftsReady`) and answer 503 `SHIFTS_OFF` until the migration runs; `/api/roster/me` then simply has no `shifts`.
- **API** (`server-roster.ts`): `GET /api/roster/shifts?from&to&team` (staff; the team's Store/Pre Sales callers, their shifts and their pending/approved WO/PL; at most 62 days; `firstDay` = first changeable day). `PUT /api/roster/shifts` `{ items: [{ agentEmail, day, start | null }] }` (staff; up to 1000; `null` clears). Refused: an agent outside scope (404), an HO caller (400 `NOT_SHIFT_AGENT`), a time not in the list (400 `BAD_SHIFT`), a day listed twice. Skipped and listed (not an error): a day with a pending/approved WO or PL, and a day the viewer can no longer change (`canChangeDay`: a TL until the day starts, so not today). One inbox/push notice ("Shift times updated", naming the day span) and one `roster_audit` row (`shift_set`) per agent per save.
- **Privacy:** an agent gets only their own shifts (`RosterMeResponse.shifts`, from history start to the last PL day); there is no agent route to anyone else's.
- A day off booked later wins over a shift on screens and in the export; the shift row stays and shows again if the off is cancelled.
- **Grid export** `GET /api/roster/export-grid?from&to&team` (staff; at most 62 days): CSV with `Name` then one column per date ("Mon 7 Dec 2026"); cells are the shift time ("10:00 AM"), `WO` or `PL` (approved only), or empty. A TL gets their team; a manager everyone, or one team with `team`. Agents of every type are listed (HO rows show only WO/PL). The older list export `/api/roster/export` is unchanged.
- **Screens**: `ShiftPlanner.tsx` in the staff Roster tab (below the team grid): one week at a time, a time per cell, "Set week..." per agent and "Set all..." for everyone (only open, changeable days), changed cells highlighted, "Save N changes", download "Export roster grid" for the week on screen or the current/next pay cycle. Hidden when the team has no Store/Pre Sales callers. Agent Roster tab (`RosterTab.tsx`): "My shift times" for the next 14 days, and the shift next to the selected day.
- **Tests**: section "rostering: shift times" in `tests/roster.test.ts` (19 checks).

**Attendance marks (built 9 Dec, owner's rules):** every agent on the roster gets a mark for each past day from **25 Nov 2026** (`ATTENDANCE_FROM`, the pay cycle the owner named) up to the last day the Breaks tab has data. Worked out on the fly from staffed seconds (Breaks tab, `BreakDay.staffed`, one row per agent-day); nothing is stored and no sheet change was needed.
- Bands (`attendanceMark` in `src/shared/roster.ts`, owner chose no gaps): under 4h 30m **A** (absent), 4h 30m to 8h 29m **HD** (half day), 8h 30m or more **P** (present). A working day with no staffed time at all is **UPL** (unplanned leave). Weekends count as working days; only a WO/PL makes a day off.
- A pending or approved WO/PL keeps its own mark. If the agent was staffed 4h 30m or more on an **approved** day off, the TL gets a "Worked on a day off" card on the staff Roster tab (`RosterTeamResponse.workedOff`, always from 25 Nov, whatever period is shown), asking them to change the WO. The card asks the TL to open the day in the grid, withdraw that weekly off with a reason (it then gets its staffed-time mark), and give another day off.
- No marks before an agent's first staffed day since 25 Nov (a new joiner is not UPL before joining), and none for today or later.
- Data: `ctx.loadBreakDays(from, to)` in `server-routes.ts` reads every cycle overlapping the dates (cycle dates cached 1 min) via `loadTeamOps` (its own cache), and returns the rows and the covered ranges (cycle start to that cycle's latest Breaks date). `attendanceFor` in `server-roster.ts` builds the marks. Used by `/api/roster/me` (`attendance`: the agent's own only), `/api/roster/team` (`attendance`, `workedOff`) and `/api/roster/export-grid` (past days show P/HD/A/UPL instead of the shift; WO/PL still win).
- Screens: agent calendar (`MonthGrid` `markOn`, colour per mark, tooltip with staffed time) with a legend; TL team grid shows the mark in past cells; colours in `MARK_CLASS` (`RosterCalendar.tsx`).
- The roster still has **no effect on incentives**; the incentive's own half-day logic (Dialer `Day_Type`) is unchanged.
- Tests: section "rostering: attendance marks" in `tests/roster.test.ts` (11 checks).

**Notifications:** in-app inbox plus web push (needs VAPID keys). On iPhone the app must be added to the Home Screen.

## 7. Environment variables

Set in Vercel by the owner. **Never print values; never put keys in code or chat.** `.env.example` is incomplete; this list is from the code.

| Variable | Purpose |
|---|---|
| `DB_MODE` | `postgres` in production; `firestore` (code default) or `local` |
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` | Neon; unpooled is preferred for migrations |
| `SYNC_KEY` | Required for sync |
| `MONITOR_KEY` | Read-only `/api/monitor` |
| `FIREBASE_SERVICE_ACCOUNT` | Server credential (JSON or base64) |
| `GEMINI_API_KEY` | **No longer used** (coaching removed 5 Dec); can be deleted in Vercel |
| `TOTP_ENC_KEY` | Swap codes (`npm run totp:key`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web push (`npm run push:keys`) |
| `SUPER_ADMIN_EMAILS`, `MANAGER_EMAILS` | Seeding a new database only |
| `COHORT_REPORT_VIEWERS` | Replaces the built-in viewer list |
| `SLOW_API_MS` | Tuning (`AI_SYNC_BUDGET_MS`, `AI_START_DEADLINE_MS` are no longer used) |

`server-service-account.ts` is a placeholder with an empty key.

## 8. Develop, test, release

```
npm install
npm run dev            # http://localhost:3000
npm run lint           # type-check
npm test               # rule and calculation tests
npm run test:server    # database and API tests, no network needed
npm run build && npm run build:api
npm run db:migrate     # applies new SQL files (uses the database URL variables)
```

- In `test:server`, Firestore 403 messages in the log are expected noise. Judge by the final "N of N" line.
- Builds can be slow (the repo sits in OneDrive). Use long timeouts.
- Release: checks, commit, push `main`; Vercel deploys. **Apply a new migration before pushing code that needs it.** Then check `/api/health` shows `ok` and `storage: postgres`.
- Rollback: redeploy the previous Vercel deployment. Migrations are additive.

## 9. Gotchas and procedures

### 9.1 Starting a new incentive cycle
Admin > **Incentive cycles and rules** (`CycleSettings.tsx`; routes `GET/POST /api/admin/cycles`, `POST /api/admin/cycles/activate`; checks in `src/shared/cycleRules.ts`, shared by browser and server).
1. **New cycle** (starts as a copy of the active cycle's rules): name, id, dates, working days, the cycle's **Google Sheet link**, and the HO / Store / Pre Sales rules. Saving does not make it active.
2. In the new sheet: paste the latest `apps-script/Code.gs`, set Script Properties `SYNC_URL` and `SYNC_KEY`, install the daily trigger.
3. **Make active**, then Sync Now from the new sheet straight away (agents see empty figures until then).
- A cycle with a sheet link accepts syncs **only from that sheet** (Code.gs sends `spreadsheetId`; anything else gets 409). That parks the old sheet even if its daily trigger still runs. No link = any sheet with the sync key, as before.
- The cycle's sheet is also used for the raw-data fallback; `config/app.googleSpreadsheetUrl` is the fallback for cycles without one.
- Editing the active cycle's rules changes payouts at the next sync.
- `CYCLE_START`/`CYCLE_END` script properties only matter for the old `MainSheet` layout.
- Still hard-coded Diwali wording: `server-import.ts` default cycle, `AgentView.tsx` fallback, Targets tab column names in `server-clean-sheet.ts`.
- Deduction rules can be set, but `absentDays` never arrives from the sheet, so only quality-score deductions do anything.

**Two kinds of sheet (owner's layout, 7 Dec):** the **main sheet** stays the same every cycle and holds Quality (every month), Anirban_Ref, Anirban_Cohort_Reportv2, Company_DOD, Business_Overview and the owner's own TL_AM_Ref (never synced). Each cycle has its own **monthly sheet** with Agents, Orders, Visits, PreSales, Dialer, Breaks, Targets and Projection, each named plainly or with the month: `Agents_December2026`, `Projection_December2026`. Set the main sheet once at the top of Admin > Incentive cycles and rules (see 9.4; stored as `reportsSheetUrl`, shown as "Main sheet").

Suggested tidy column names for the December cycle sheet. The server already accepts every one of them, so no code change is needed: Orders `Agent_Email`, `Order_ID`, `Order_Value`; Dialer, PreSales and Breaks `Agent_Email` instead of `Agent_ID` (`Agent_Location` there is not read); Visits `Visit Source`; Targets `Manager_Email`, `Total_Sales`, `Total_Target` (`Total Achievement` is not read). `TL_AM_Ref` in the Diwali sheet is never synced.

The roster borrows the previous cycle's agents only for the first 14 days counted from the **new cycle's start date**, and (since 9 Dec) **only until the new cycle's own Agents tab has synced** (`cycles/<id>.agentsTabSyncedAt`, written after every successful clean sync; `loadCarryOverAgents` in `server-routes.ts` returns nothing once it is set). A cycle starting 1 Dec that is set up late has little or none of that cover, so sync the new cycle's sheet straight away.

### 9.3 Cycle and rule admin: how it works (built 5 Dec)
**Data model** (all in the `cycles/<id>` doc in `doc_store`; types in `src/shared/types.ts`)
- `Cycle.sheetUrl?`: the cycle's Google Sheet. `Cycle.updatedAt/updatedBy` are written on save.
- `Plan.classMode?: 'achievement' | 'slab'` (missing = achievement). `PlanClass.minSales?` holds the slab start in rupees.
- `Plan.disabled?: RevenueIncentiveKey[]` (`revenue`, `quality`, `connects`, `talkMinutes`, `visits`); `PreSalesPlan.disabled?: PreSalesIncentiveKey[]` (`calls`, `talkSeconds`, `qualityGate`). Missing = everything on; an empty list is not stored.

**API** (`server-routes.ts`, Super Admin only; managers and agents get 403)
- `GET /api/admin/cycles`: every cycle, newest first, `active` taken from `config/app.activeCycleId`.
- `POST /api/admin/cycles` `{ id, cycle, create }`: runs `checkCycle` and answers 400 with every problem in plain English; 409 if `create` and the id exists, 404 if editing a missing id. Overlapping dates are allowed with a warning; editing the active cycle warns that Sync Now is needed.
- `POST /api/admin/cycles/activate` `{ id }`: re-checks the stored rules, sets `activeCycleId`, marks the new cycle `active` and the old one `closed`. Agent data for the new cycle arrives with its first sync.
- `/api/sync`: if the active cycle has `sheetUrl`, the payload's `spreadsheetId` (sent by the new `Code.gs`) must match, else **409** ("this sheet is not used any more" / "paste the latest Code.gs"). The raw-data fallback and `/api/admin/sync-raw-sheet` read the cycle's sheet first.

**Rule checks** (`checkCycle`): id 3-40 lower-case letters, digits, dashes; name ≤ 60; real dates, end ≥ start, ≤ 1 year; working days 1-7; target a whole number ≥ 1; classes fixed NQ, A-D, rates 0-5% stored to 6 decimals; limits strictly increasing (Ach. %: 0.01-1000%; slab: whole rupees ≥ 1); bonus High ≥ Mid for thresholds and amounts (quality ≤ 100); 1-6 rider / Pre Sales steps, each needing more than the one before; up to 10 deductions; every incentive type may be off, and a type that is off may have no steps (30 Dec).

**Calculation** (`src/shared/incentive.ts`)
- Slab mode: class = last class with `sales >= minSales` (rounded); the target only feeds achievement %. Ach. % mode unchanged (`sales*100 > target*abovePct`).
- Switches: an off type pays 0 (bonus band `None`, rider tier 0); revenue off keeps the class and skips deductions; Pre Sales `qualityGate` off makes `eligible` true; `calls`/`talkSeconds` off pays 0 for that line.
- `getRevenuePlan` (`plans.ts`) gives slab classes an `abovePct` worked out from the target, **only** so the % scales on screens can place them. `isOn(plan, key)` and `isSlabPlan(plan)` are the helpers screens use. `server-import.ts` reads `cycle.plans[type]` directly; that is fine because the engine never uses `abovePct` in slab mode.

**Screens that follow slab mode and the switches**: `HomeTab`, `TargetTab` (console text, markers, class cards, KPI cards), `MilestoneLadder`, `ActualTab` (payout lines, milestone cards, bonus cards), `TierSlabSection` (Sales Slab column, Max Gross Incentive column in slab mode rounded half-up like payouts, hidden tabs/cards), `SimulatorTab` (presets, sliders, result lines), `PreSalesActualTab` and `PreSalesSimulatorTab`. Leaderboards and team tables still show raw metrics such as quality score.

**Admin editor** (`CycleSettings.tsx`): per plan, an "Incentive types paid in this cycle" checkbox row, an Ach. % / Slab mode selector (switching fills the other mode's limits from the target), slab table with lakh hints and "pays at least"; rates are typed in percent and stored as fractions.

**Tests**: calculation cases 31-36 (`incentive.testcases.ts`: the owner's slab table, labels, unchanged Ach. % mode, switches, Pre Sales gate off, tips); API section "Admin: incentive cycles and rules" in `tests/api.test.ts` (permissions, checks, create/edit/activate, sheet guard, slab saving, switches). Totals on 5 Dec: 50 calculation, 563 server checks.

**Known limits**: absent days never arrive, so absent-day deductions do nothing; the agent guide PDF does not describe slab mode or switches.

### 9.4 Main sheet and monthly sheets (built 6-7 Dec)
- **Setting**: `AppConfig.reportsSheetUrl` in `config/app` (the main sheet; the code still calls it the Reports sheet). Set or cleared in Admin > Incentive cycles and rules (card "Main sheet" at the top) via `POST /api/admin/reports-sheet` `{ url }` (Super Admin; empty clears). `GET /api/admin/cycles` returns it. Refused: a link that is not a Google Sheet, and the **active** cycle's own sheet. A past cycle's sheet is allowed, so the parked Diwali sheet can become the main sheet and keep its history. A cycle's own sheet is shown as "Monthly sheet".
- **Main-sheet-only report tabs** (`REPORT_TAB_KEYS` in `src/shared/cycleRules.ts`): Anirban_Ref, Anirban_Cohort_Reportv2, Company_DOD, Business_Overview. Each replaces its whole saved copy on every sync, which is why they come from one sheet that keeps all months. `MAIN_SHEET_TABS` / `MONTHLY_SHEET_TABS` are the lists the Admin card shows.
- **Quality** lives in the main sheet with every month. A main-sheet sync stores it as sent (`saveMainQuality`, `privateReports/mainQuality`, in `processReportTabs`). Every monthly (full) sync replaces the payload's `qualityRows` with that stored copy (`loadMainQuality`); `buildFromCleanSheet` then picks the cycle's months as before. A Quality tab in a monthly sheet is ignored with a warning; no stored copy yet = a warning that scores count as 0. **A Quality change reaches payouts only at the next monthly sync** (the main sheet's daily trigger runs at about 12:30, the monthly one at about 13:30).
- **Projection** lives in each monthly sheet as `Projection_<Month><Year>` (also accepted: `<Month><Year>_Projection`, `Diwali_Projection`). Code.gs (`projectionSheets_`, `readProjectionTabs_`) tags each row `Projection_Tab`; the server makes it `DiwaliDay.period` via `projectionPeriodOf` ("Projection_December2026" → "December 2026"; rows saved without a period count as "Diwali"). `saveDiwali` **merges by period**: the periods in a sync replace their saved days, every other period is kept. Accepted from the main sheet and from the monthly sheet. The private cohort report shows one period at a time (`ProjectionSection` in `CohortReportView.tsx`): newest first, a picker when there is more than one, CSV named after the period. Sync warnings say "Projection tabs".
- **`/api/sync`** when a main sheet is set:
  - From the main sheet (`spreadsheetId` matches): its report tabs, Quality and any projection are saved (`processReportTabs`, no sync log, data bar unchanged). Monthly tabs in it are ignored with a warning. Not affected by the active cycle's sheet guard. An old Code.gs (no `clean-v1`) gets 400.
  - From the active cycle's monthly sheet: main-sheet tabs in the payload are dropped and named in a warning ("… ignored: this tab syncs from the main sheet only"); Quality comes from the stored copy; agent data and projection sync as before.
  - Any other sheet: 409 as before (cycle sheet guard).
  - With no main sheet set, nothing changes: every tab from any accepted sheet is saved, Quality from the payload.
- A cycle whose sheet is the main sheet cannot be made active, and the active cycle cannot be given it (400).
- **Code.gs**: `findTab_(ss, name)` finds a tab by its plain name or `name_<Month><Year>` (`Agents_December2026`); two month tabs of one kind in a sheet stop the sync with a message. A sheet with an Agents tab is a monthly sheet (full sync). A sheet without Agents or `MainSheet` sends its report tabs, Quality and projection as a `partial` sync. The picker has a separate "Quality (main sheet)" entry. `installDailyTrigger` sets about 12:30 for the main sheet, 13:30 for a monthly sheet. Paste the latest Code.gs into both sheets.
- Admin file import (`TestCenter.tsx`) sends a report tab only if the file has it (a missing tab used to empty the saved report), and reads every projection tab the same way.
- **Tests**: "reports sheet: …", "quality: …" and "projection: …" checks in the cycles section of `tests/api.test.ts`; projection periods in the cohort report section.

### 9.2 Others
- **Neon free plan:** hitting the monthly transfer limit took the app down in late Nov (the API now answers 503 `DB_QUOTA` when this happens). A sync succeeded again on 1 Dec. The cause of about 5.5 GB transfer is **still unknown**; `[db-read]` lines in Vercel logs show large reads.
- Vercel caps a request at 60 s and bodies at about 4.5 MB (the sync gzips). The sync is order-sensitive for this reason.
- Server caches (about 30 s to 2 min, agents by data version) are cleared after sync and admin writes. A direct database edit shows up only after they expire.
- The tracked docs below are **stale in places**. Trust the code, then this file.

| Doc | Problem |
|---|---|
| `README.md` | Describes Firestore; old test counts |
| `docs/GUIDELINE.md` | AI Studio, Firebase console, old `MainSheet` layout |
| `maintenance.md` | Old `ai.studio` address, old Apps Script, claims embedded credentials |
| `CHANGES.md` | Stops at 18 Nov |
| `docs/ROSTERING_PLAN.md` | Mail design that was dropped |
| `docs/POSTGRES_MIGRATION_PLAN.md` | Only phase A (bridge) was done on `main` |
| `docs/ROSTERING_FINAL_PLAN.md` | Current only in its last section where it conflicts |

## 10. Owner decisions and working preferences

**Product decisions**
- No Microsoft/Entra sign-in, no email, no mail OTP, no Netcore (21 Nov). Google sign-in stays. Web push plus inbox is the notification route. Authenticator codes for swaps were requested later (3 Dec) and built.
- TLs and managers may export CSV (a TL only their team). Only the owner purges data.
- The old `MainSheet` layout is no longer used; its code can eventually be removed.

**How to work with the owner**
- **Test every new feature in the roster sandbox before deploying** (owner, 11 Dec; also in `CLAUDE.md`): `npm run sandbox`, walk through it as each affected role, extend the seed in `scripts/sandbox.ts` when needed, and report what was and was not covered. Automated tests alone are not enough.
- Commit **and push** UI changes without asking (owner confirmed 5 Dec): type-check, commit, `git push origin main`, then report. Data model, sync, config or infrastructure changes always need a check before pushing.
- Never print connection strings or keys. The owner sets Vercel variables.
- Do not commit `.claude/`.
- Git has no author identity on the owner's machine: use `git -c user.name=unknown -c user.email=unknown@localhost commit`, never edit git config.
- A privacy plugin there blocks shell commands that read files containing the owner's email beside other identity data. Use file search and read tools for those files.

**Writing style in the product:** plain English, short sentences, say what happens next.

## 11. Open items

1. **Set up the December cycle** with its new Google Sheet (9.1). The screen is deployed. Choose Ach. % or Slab mode and any switched-off types per plan. Set the **Reports sheet** first (9.4) and paste the latest Code.gs into both sheets.
2. Check the Admin cycle screen on the live site (https://tsc-agent-dashboard-one.vercel.app).
3. Find the cause of the Neon data transfer (owner: "we will identify"); 1.14 GB used by 5 Dec.
4. The agent guide's pages 2-4 and 7 (Home, Revenue, Calls/Breaks, Google Authenticator) have no HTML source; they are kept as `docs/agent-guide-source/base-pages-2-3-4-7.pdf`. The rest is rebuilt from `guide-pages.html`.
5. Update or retire the stale docs in 9.2. Update the agent guide for slab mode or switches if December uses them.
6. Not built: absenteeism data (absent days); retention and purge; relational tables for performance data (Postgres phase B); per-tab sync into them; retiring Firestore.
7. Unmerged: branch `worktree-agent-a2f4f33e9bf9588fd` (`f8bafac`, Postgres relational foundation, not wired in).
8. Unconfirmed assumptions: the five Pre Sales ones in `docs/GUIDELINE.md` C2.
9. Agent roster gaps found in the sandbox (11 Dec): all fixed on 11 Dec, agent guide included.
10. Found in the 28 Dec clean-up, not changed (owner to decide):
    - **Day-on-Day hides its load failures:** `DayOnDayView.tsx` stores the error message (`error`) but never shows it.
    - Leftovers of the AI Studio export: `bun.lock` (still names packages the app no longer has; check which lock file Vercel installs from before deleting), `metadata.json`, `firebase-blueprint.json`.
    - The old `MainSheet` import code (`server-import.ts`, `server-clean-sheet.ts`, `Code.gs`), see section 10.
    - Unused names in files that held uncommitted PKT work that day: `Layers` in `App.tsx`, the `React` import in `TrainingsStaff.tsx` and `TrainingsTab.tsx`, `swapsOf` in `tests/roster.test.ts`; also the unused `actor` parameter of `dayInfos` in `server-roster.ts`.

Closed 5 Dec: roster checked by the owner; "Real Riya" confirmed gone.

---

## 12. Change log (newest first)

Full detail: `git log`. Older drop notes: `CHANGES.md`.

### December 2026
- **30 Dec** **PKT upload: "Who takes it" is five checkboxes** (owner's request): HO Callers, Store Callers - Andheri, Store Callers - Bangalore, Pre Sales, and Select particular agents, which opens the searchable agent list. They can be combined, so a group plus a few other agents is one upload (before, it was groups or agents). Nothing is ticked at first, so a PKT for a few agents is not sent to everyone by accident, and "Goes to N agents" shows the reach before uploading. The separate location ticks are gone. The saved audience keeps its shape (`types`, `locations`, `agents`; no migration, PKTs already uploaded are unchanged): `pktGroupAudience` in `src/shared/trainings.ts` turns the ticks into it. Because saved locations apply to every group, one store city together with HO or Pre Sales also saves the locations those agents have at upload time. The unused `locations` list is gone from `GET /api/trainings/pkts`. Sandbox: Kavya, a Store caller in Bangalore under TL Bela. Test: all 16 tick combinations.
- **30 Dec** **Approved weekly offs are grey in the roster** (owner's request; they were green, the same as P for present). One new colour `--off-soft` (light and dark) and class `tag-off` in `design.css`; used by `CHIP.woApproved` (agent calendar cell, totals row, booking list, the TL and manager grid). Waiting stays amber, planned leave and optional holidays blue, an applied swap and P green.
- **30 Dec** **Incentives can be switched off for a whole group (LOB).** Owner's request, while setting up the January cycle: with Pre Sales' slabs removed the cycle could not be saved. In Admin > Incentive cycles and rules every tab (HO, Store, Pre Sales and each location's own structure) has a **Turn off all incentives for …** button; it unticks every paying type and the editor says that everyone there earns ₹0. No new field: a group is off when no type in `plan.disabled` is left on (`paysIncentive(plan)` in `plans.ts`; a ladder or kicker without settings does not count). The Pre Sales quality gate keeps its own switch, so an incentive ticked again later is still gated. `checkCycle` no longer asks for one type to stay on, and a type that is off may have no steps (calls, talk seconds, visits, ladder); steps that are typed in are still checked, and a type that is on still needs them. The "Fix these before saving" list now follows the edits, so a fixed problem leaves it. **Agents of a group that is off** see no incentive figures: no incentive card or tiles on Home, no payout, commission, class meter or bonus cards under Revenue, no Simulator; Pre Sales' leaderboard drops tiers and the gate column. Sales, target, calls, quality and breaks stay. TLs and managers see ₹0 (after the next sync when the active cycle was changed); the manager's "Pre Sales tiers" table is hidden (`/api/team-agents` returns `preSalesPaid`). The leaderboard note for HO and Store now says "Ranked by revenue", which is what it always did. The class column in the HO and Store leaderboards stays. Tests: calculation case 43, four checks in `tests/api.test.ts`.
- **29 Dec (approved by the owner, pushed to `main`)** **Tailwind is gone.** The pages the redesign had left on Tailwind now use the named classes in `src/design.css`, the only stylesheet.
  - **Pages rebuilt:** Team, Summary and targets, Business Overview, Roster (agent, TL, calendar, shift planner, swaps, swap codes, settings), Trainings (agent and trainer), Sync status, all Admin forms, Cohort report, push cards. Sections, order, features and CSV contents are the same.
  - **Removed:** packages `tailwindcss` and `@tailwindcss/vite`, `src/index.css`, and the plugin in `vite.config.ts` and `scripts/sandbox.ts`. The rules worth keeping (table alignment, scrollbars) moved to `design.css`, which now also has its own small element reset.
  - **`design.css` "Shared pieces":** `row`, `stack`, `cols-2..4`, `well`, `note`, `tag-good/warn/bad/info`, `dialog`, `days`/`day` (calendars), `sheet`/`sheet-dense` (tables), `option` (two-line button), `choice` (PKT answer). Reuse these before adding a class.
  - **Small behaviour changes:** Team's class table counts every class letter in the plan (it stopped at D). A PKT that was not passed shows a red tag in the agent's list (it was green). "Copy as PNG" in the Cohort report uses the page's own background and font (`crossorigin` on the font link in `index.html`) and leaves room for the wider card padding (`captureImage.ts`).
  - **Phone:** calendar days fit "1 left", shift times are four to a row, the PKT column guide scrolls sideways inside its card.
  - **Sandbox seed:** new person Vani (`viewer@sandbox.local`) with a made-up Cohort report, and Targets for two TLs (one on pace, one behind).
  - **Tested in the sandbox:** agent, TL, manager, Super Admin, trainer and report viewer; light and dark; desktop by eye, and a script for text contrast and sideways overflow at 390px. Done for real: a weekly off swap with a code and its TL approval, a PKT from start to result, the PNG copy. Type check, build, 54 rule tests and 712 server checks pass.
  - **Not tested:** real phones, phone notifications, scanning the swap QR code, a real sync, and saving every Admin form.
  - **Not touched:** calculations, API, `api/index.js`, database, sync.
- **29 Dec (approved by the owner after a sandbox test, pushed to `main`)** **New look in The Sleep Company's branding, light and dark.** The owner does not want Tailwind, so new work uses **named classes in `src/design.css`**. No package was added.
  - **Look:** white and navy `#1a2b58` with the site's sky blue `#c1ecfb` as the one accent (night navy surfaces in dark), Montserrat, one logo in the header, one highlighted card per page. All colours are variables at the top of `design.css`; change them there. The mattress-grid meter (`ClassMeter`) shows how much of the target is reached and where each class starts.
  - **Fully rebuilt in plain CSS:** header, sign-in and error cards (`App`), agent and staff page shells with a shared tab bar (`Tabs`), Home, Overview, Actual, Targets & Goals, both simulators (`SimField`), Leaderboard, Team Revenue, Day on day, Calls, Breaks, Raw data, staff Leaderboards, date filter, data status line, notices, sortable headings, CSV button, and the headers of Admin and Sync status.
  - **Left on Tailwind in this push:** Team, Summary and targets, Business Overview, Roster, Trainings, Admin forms, the Sync status table, Cohort report, push and swap-code cards. Converted in the entry above.
  - **Merged:** the class table appeared twice on Targets (cards, and a slab table with All / Revenue / KPI / Rider filter buttons). It is now one table and the filter buttons are gone. `MilestoneLadder.tsx` is deleted (`ClassMeter` replaced it). The staff podium is one row of the top three; confetti on clicking rank 1 stays.
  - **Wording:** capitals, exclamation marks and lines like "Payout Privacy Protected" became plain sentences; "MTD" is "Month to date" on the date filter. CSV contents are unchanged.
  - **Small fix:** Day on day opened for a TL or manager with a caller's name showing but figures of 0, because nobody was selected yet. The list now says "Choose a caller".
  - **Not touched:** calculations, API, `api/index.js`, database, sync.
  - **Sandbox seed:** `scripts/sandbox.ts` now also has targets, orders in all four channels and store visits, so classes and channel splits show.
  - **Tested in the sandbox:** agents Sara, Ravi (HO), Karan (Store, no sales) and Tina (Pre Sales), TLs Hari and Tara, manager, admin, trainer, and signed out. A script checked the tabs for text contrast (4.5:1) and for content running off a 390 px screen. 54/54 calculation tests, 712/712 server checks, type check and build pass. **Not tested:** a real phone, notifications, real Google sign-in, live data, the private Cohort report.
- **28 Dec** **Clean-up of unused code** (owner asked for the Ponytail plugin, `DietrichGebert/ponytail` 5.4.0, and a junk removal with it). No feature, rule, payout, API or database change.
  - **Packages removed:** `@google/genai` (left from the coaching removal), `autoprefixer` (no PostCSS config; Tailwind v4 does this itself), `@neon/env` (nothing imports it). 31 packages fewer in `node_modules`; no other version changed. `@neon/config` stays: `neon.ts` uses it.
  - **File removed:** `src/shared/firestore-error.ts` (nothing imported it; the browser no longer reads Firestore).
  - **Dead code removed:** 105 unused import names (mostly icons and `React`); types and constants nothing used (`AccessRecord`, `SwapOptionDTO`, `SwapCandidateDTO`, `OPEN_SWAP_STATUSES`); values worked out and never shown (`targetAchievement` and its fixed ₹90L branch target in `TeamView`, `isMet` and `nextLabel` in `ActualTab`); the `isSigningIn` flag in `sheets-auth.ts`; the test helper `hoRecordWithQuality`, left from the coaching tests.
  - **Props passed but never read, removed from the component and its callers:** `userEmail` (Day-on-Day, Raw Data), `userLocation` (Raw Data), `onNavigateToActual` (Targets), `onNavigateToSimulator` (Pre Sales Actual), `agentType` (Simulator, Team Revenue), `agents` (Breaks section).
  - **How it was found:** `npx tsc --noEmit --noUnusedLocals --noUnusedParameters`, plus a search for exports no other file mentions. What was left alone is in section 11, item 10.
  - Tests: type check, 54 calculation and 712 server checks, both builds. Sandbox: Ravi (HO: every tab and Revenue section, "Simulate Target" fills the simulator), Tina (Pre Sales Revenue), Hari (TL), Maya (manager), Ash (Super Admin: Team, Team Summary, Sync Status, Admin, Trainings), Tanvi (trainer). Not tested: Google Sheets sign-in in Admin (the sandbox replaces Google sign-in; its unused flag was removed) and sections loading by scrolling (the test browser was hidden; opened with the "Jump to" buttons instead).
- **22 Dec** **PKT tests survive lost connections, and the every-second reload is gone** (code review of 22 Dec; owner chose "PKT tests first"). No database migration.
  - **The every-second reload (the worst one, reproduced in the sandbox).** `App.tsx` made a new `getIdToken` on every render, and with the agents' login time limit on, its countdown re-renders the app every second. Every screen that loads data when `getIdToken` changes then reloaded each second: an agent on Trainings sent 30 requests in 10 seconds (`/api/trainings/me`, `/api/trainings/status`, `/api/roster/status`). `/api/trainings/me` also finished open attempts, so **a PKT ended by itself half a second after Start**, as "Left the PKT" with 0, while the agent still saw the questions. Now `getIdToken` is one function outside the component, and it no longer forces a token refresh before every call (Firebase renews the token itself). After: no repeated requests in 10 seconds. The sandbox seed has the login limit off, which is why this was not seen there: turn it on when testing agent screens. Do not move `getIdToken` back inside `App`.
  - **Reading the PKT list no longer ends a running test** (`server-trainings.ts`): `/api/trainings/me` only finishes attempts whose time is over, so a second tab or device does not end a test. Leaving the page still submits it; the browser does that.
  - **A submit is not lost** (`src/utils/pktSubmit.ts`, `TrainingsTab.tsx`): answers are kept in the browser (localStorage, one entry per agent) until the server confirms. A failed submit locks the answers, says so, and is sent again by itself or with "Try now"; it no longer shows a made-up 0. After a reload or crash the kept answers are sent when Trainings is next opened, as "Left the PKT", and only for the agent who gave them (the server refuses others with 403). Repeated or simultaneous submits all get the one saved result.
  - **Start can be repeated**: if the answer to Start was lost, asking again within 2 minutes, while no answer has been saved, gives the same attempt with the same end time. After that "already taken", as before. A PKT with missing questions cannot be started, so it cannot use up the only attempt.
  - **Upload is all or nothing, and once**: the PKT and its questions are saved in one statement, and the very same live PKT (same trainer, form and questions) is not added twice (double click, or a retry after a lost answer); the reply has `already: true`. When the form cannot know whether it was saved, it says "not confirmed, press Upload PKT again" instead of "Nothing was saved".
  - **Unchanged:** answers that reach the server more than 20 seconds after the end do not count, only those saved before then. If the browser never comes back, the attempt is finished once its time is over, as time up.
  - Tests: 9 new checks in "trainings: PKTs"; server checks now 712. Sandbox, login limit on: Riya (lost Start answer, two failed submits, then 4/6), Karan (reload with every submit blocked: 3 answers recovered), Meera (page left with autosave blocked: both answers arrived), Sara and Imran (shared computer: Sara's answers kept and not sent as Imran's; Imran leaving for Home), Tanvi (upload with a lost answer: one copy), results as TL Tara and manager Maya. Not tested: real Firebase sign-in, a real phone or network drop (failures were simulated), and Neon itself (tests use an in-memory Postgres).
- **21 Dec** Agent filter **moved** from the top of Team roster to directly above the grid's Agent column (owner's screenshot). The note naming the agents shown sits beside it; "Waiting for you" has its own line when requests or swaps are hidden by the filter, with Show everyone. Tested in the sandbox as TL Tara (desktop) and manager Maya (phone width).
- **21 Dec** **Filter the roster by agent** (owner; TLs, managers, Super Admin): an "All agents" dropdown at the top of Team roster (`AgentFilter.tsx`: search, tick boxes, Show everyone). Nothing ticked = everyone. It covers the grid, Waiting for you, Worked on a day off, Swaps (either agent), No weekly off yet, Shift times and History. A banner names who is shown and counts requests and swaps waiting from hidden agents. Limits, the counts under each date and exports still cover everyone. In Shift times (`ShiftPlanner.tsx`, prop `only`) "Set all" changes only the agents shown; unsaved changes for hidden agents are kept, still saved, and flagged next to Save. The filter lists the team on screen and resets when a manager switches team; it is not remembered after a reload. No server change. Tested in the sandbox as TL Tara and manager Maya (desktop and phone width): grid, requests, no-weekly-off list, shift Set all with a hidden unsaved edit, History, search, team switch. Not walked through: filtering an open swap.
- **19 Dec** **Reasons only after Approve or Reject** (owner): each request in "Waiting for you" now shows just Approve and Reject. Reject opens a reason box ("Why reject? (the agent sees this)"), as does Approve when the day is over the team limit ("Why go over the limit?", then "Approve over the limit"); Back closes it. Approve within the limit is still one click, no reason. Cancellation requests: Approve cancellation, or Reject with a reason. `StaffRosterTab.tsx`: `choice` ({id, approve|reject}) and `rowNote` replace `overNote` and `rejecting`; the list's reason is separate from the day panel's `note`. Tested in the sandbox as TL Tara: Karan approved over the limit with a reason, Aman rejected with a reason, Pooja approved in one click, Back closes the box; History shows the right note on each.
- **19 Dec** **Fix: over-the-limit reason boxes were linked** (owner's screen recording, manager view of "Waiting for you"). Every "Reason to go over the limit" box, and the day panel under the grid, used the one shared `note` value in `StaffRosterTab.tsx`, so text typed for one request (Tarun) appeared in every other over-limit request (Manorama) and would have been sent with whichever one was approved. Now each request has its own reason (`overNote`, keyed by entry id); "Approve over the limit" sends only that request's reason; and Reject carries any text already typed there into the reject box (the manager was typing a rejection reason into the over-limit box). Tested in the sandbox as TL Tara with three over-limit requests on 31 Dec: typing in one box left the others empty, Riya rejected with the carried text, Aman approved over the limit with his own reason, Neha untouched; History shows the right note on each.
- **11 Dec** **Agent guide rebuilt** (12 pages, `docs/TSC_Agent_Guide.pdf`). New or rewritten: page 1 (Trainings in the tab table, Roster row mentions marks and optional holidays), 5 (6. Roster: new calendar and allowance-chip screenshots from the sandbox, meaning table with P/HD/A/UPL and OH), 6 (7. Weekly offs, planned leave and optional holidays: 30-day WO window, 60-day PL window, allowances, OH rules, cut-off, cancelling, the "Turn on" notifications card), 8 (9. Swapping: "waiting" wording, swaps do not use the allowance), 9 (10. Shift times), 10 (new 11. Attendance marks and asking the TL to check a day), 11 (new 12. Trainings: taking a PKT, leaving the page submits it, one attempt, reminders), 12 (13. Common questions, updated). Pages 2-4 and 7 kept as they were. Every button name quoted was checked against the components. Source: `docs/agent-guide-source/guide-pages.html`, rebuilt with `build-guide.py`; `pages-8-10.html` removed. To capture screens, the sandbox now accepts `?as=<email>&theme=light` (`src/sandbox/fakeFirebaseAuth.ts`, sandbox only) and the agent view opens the tab named in the URL hash (`#roster`, `#trainings`, `#revenue`, `#calls`, `#breaks`, `#rawData`; `AgentView.tsx`), which also works on the live site.
- **11 Dec** **Roster review gaps fixed** (found in the sandbox walkthrough; each re-checked in the sandbox, desktop and phone width):
  - WO Swap card: no more "Nothing to swap right now" under "Sent to your TL"; with a swap waiting it says "Your swap request is waiting for your TL (see Swaps below)..." (`WoSwapCards` prop `swapWaiting`).
  - Past days can be opened by the agent (`MonthGrid` `pastClickable`): the mark, the staffed time, the rules, a TL's correction reason, and **"Ask my TL to check this day"** with a note (`POST /api/roster/attendance/query`: agent only, past days from 25 Nov, once per day (audit `attendance_query`), note required; the TL gets an inbox/push notice "<agent> asks you to check <day>" with the mark and the note). Answers show inside the panel.
  - The status message is cleared when another day is picked.
  - "No weekly off yet" covers every week of the 30-day booking window, not only the period on screen.
  - "Data up to 2026-12-10" now reads "Data up to 10 Dec 2026".
  - Phone width: header on one line (cycle name and logo hidden, Sign Out as an icon); a waiting WO shows "WO?" in full.
  - Tests: section "rostering: an agent asks the TL to check a past day" (6 checks). Server checks now 703.
- **11 Dec** PKTs for **selected agents**, and **Add agents** to an existing PKT (see section 6, Trainings). Server checks now 697.
- **11 Dec** **Trainings (PKTs)** (owner's spec, tested in the sandbox): a "Trainings" tab on the right for agents (own PKTs), TLs (their team's results), managers and the Super Admin (everyone's), and trainers (`AppConfig.trainers`, set by the Super Admin on the Trainings page; a trainer with no other role signs in as role `trainer` and sees only Trainings).
  - **Upload** (`TrainingsStaff.tsx` > `UploadPkt`): 3-step guide, downloadable template (`PKT_TEMPLATE_CSV`), column table; form for topic, PKT date, due date, duration, audience (HO / Store / Pre Sales, optional locations). The file is checked in the browser as soon as it is chosen and again on the server (`parsePktCsv`, `checkPktMeta` in `src/shared/trainings.ts`): every problem is listed in plain words with its row, nothing is saved unless there are none. Accepts header variants, MCQ answers as 1-4 / O1-O4 / A-D / the option's text, types "MCQ"/"MCQ Question"/"Paragraph"/"Paragraph Question"; Passing_Marks once (first row); an .xlsx is explained.
  - **Marking**: 1 mark per question; MCQ by option; paragraph only if every keyword appears (case and spacing ignored) (`markAnswer`). Passed = marks >= Passing_Marks.
  - **Taking** (`TrainingsTab.tsx`): table with PKT Sr. No. (the PKT id), Topic, Date, Due Date, Duration, Questions, Passing Marks, status/result; a warning that needs a tick before starting (timer, no leaving, one attempt, auto-submit, pass mark); a sticky countdown; answers autosaved (`PUT /api/trainings/:id/answers`); in-page submit confirmation (a browser dialog would count as leaving). **Leaving submits it** (`left_page`): page hidden (other tab, minimised), focus lost for over 1 s (other window), page closed or reloaded (`pagehide`, `keepalive` fetch), or opening another dashboard tab (unmount, checked after a tick because React StrictMode double-mounts in development: this bug was found and fixed in the sandbox). Time up submits (`time_up`); an attempt left open is finished as `left_page` when the same browser next opens the list, or `time_up` after the end (changed 22 Dec, see above). One attempt only (PK pkt+agent); open only from the PKT date to the due date (then "Missed").
  - **Selected agents (owner, 11 Dec)**: a PKT can go to named agents only ("Who takes it: Selected agents only", a searchable picker), and a trainer can **Add agents** to an existing PKT later (`POST /api/trainings/pkts/:id/agents`, until its due date; works on group PKTs too, e.g. a new joiner or another team). `audience.agents` (official emails, max 500, must be known agents) is in addition to the groups (`inPktAudience`). Newly assigned agents are reminded at once (their 6-hour gap is cleared on upload and on add). Tests: 12 checks in "trainings: PKTs"; sandbox-tested (upload for Riya + Tina, Pillow range added for Riya).
  - **Results**: PKT list with completed / passed counts; per-PKT drilldown (status, marks x / total, %, pass, finished, how it ended), filter, Export CSV, and each agent's answers with the right answers and marks (`GET /api/trainings/pkts/:id/answers`). Trainers can withdraw a PKT (agents who did not take it stop seeing it; results stay).
  - **Reminders**: agents with an open PKT they have not started get an inbox + push notice at most every 6 hours (`PKT_REMINDER_HOURS`, `training_reminder`), checked at most every 10 minutes per server on sign-in and Trainings calls (`pktReminderTick`; no scheduler needed); a new upload is checked at once. The tab shows a badge with the number waiting (`useTrainingStatus`).
  - **Data**: migration **018** (applied 11 Dec) (`training_pkt`, `training_question`, `training_attempt`, `training_reminder`) in the roster database. Agents never receive answers or keywords. Routes in `server-trainings.ts`.
  - Tests: section "trainings: PKTs" in `tests/roster.test.ts` (28 checks). Sandbox: Tanvi (trainer), PKTs "Mattress basics" (open, results in), "Pillow range" (Pre Sales), "Recliners" (opens in 3 days).
  - Not testable in the sandbox: a real switch to another browser tab (the test browser does not mark tabs hidden; checked by simulating the page-hidden signal) and phone notifications.
- **11 Dec** **Optional holidays (OH):** 4 per calendar year on days the Super Admin lists, TL approval, outside the team limit, hard cap. Migration 017. Tested in the sandbox (Riya asks, Tara approves, Ash edits the list). See section 6. Server checks now 657. Note: Vercel had not deployed the allowance commit `c451cd5` 30+ minutes after the push (GitHub test run passed); the owner should check Vercel > Deployments.
- **11 Dec** **Allowances:** 13 weekly offs per 3 pay cycles and 4 planned leave days per 2 pay cycles (fixed blocks from 25 Nov), TL-added days count, only the TL/manager may exceed. Tested in the sandbox (as Karan, Pooja and TL Tara). See section 6. Server checks now 644.
- **11 Dec** Owner rule: every new feature is tested in the roster sandbox before it goes to production (`CLAUDE.md`, section 10).
- **11 Dec** **Roster sandbox** (`npm run sandbox`, http://localhost:3100; how-to in `docs/ROSTER_SANDBOX.md`): the whole dashboard locally with a made-up team (Store, HO, Pre Sales, TLs, manager, admin), in-memory data (DB_MODE=local + PGlite roster DB; `DATABASE_URL` blanked before any import, refuses to start otherwise), sign-in picker instead of Google (`src/sandbox/fakeFirebaseAuth.ts` aliased over `firebase/auth` only by `scripts/sandbox.ts`), seeded history, bookings, shifts and swap codes, a toolbar to switch person and read everyone's current swap code, login time limit off. Agent walkthrough findings are listed in the 11 Dec handover message and section 11.
- **9 Dec** **Agents deleted from the Agents tab now leave the dashboard** (owner: Saloni Shinde and Shahrukh Pathan were removed from the sheet but still showed on the roster). Root cause: a clean sync only removed stored agents whose Status was changed to not Active; a row deleted from the Agents tab left the stored record (`cycles/<id>/agents/<email>`) untouched, so the person stayed on the roster, leaderboards and team views. Second path: during the first 14 days of a new cycle the roster borrowed every agent of the previous cycle, even after the new sheet had synced. Fix: `processImport` option `agentsInSheet` (everyone in the Agents tab, any Status) removes any other stored agent of the cycle at a clean sync, with a warning naming them (test-mode demo agents are kept); the carry-over stops once `agentsTabSyncedAt` is set. Takes effect at the next Sync Now of the active cycle's sheet. Their roster rows (WO/PL entries) stay in the database but no longer show.
- **9 Dec** Past-day correction panel: opens in view (it sits under the grid), says the reason comes first, and shows the result inside the panel. Owner could not find how to change a backdated UPL.
- **9 Dec** **Past-day corrections** for TLs, managers and admins (from 25 Nov, with a reason): set or withdraw WO/PL, change A/HD/P/UPL marks (migration 016, applied). **Weekly offs bookable 30 days ahead** on a rolling window. See section 6. Server checks now 632. The agent guide (page 6) still describes the old WO window.
- **9 Dec** **Attendance marks** on the roster from 25 Nov: P / HD / A by staffed time (8h 30m, 4h 30m), UPL for no login on a working day, WO/PL kept, TL prompted when a day off was worked. Shown to agents (own), TLs (grid) and in the grid export. See section 6. Server checks now 613.
- **8 Dec** Agent guide updated: new section 10 "Your shift times" with a screenshot, two shift questions in Common questions (now section 11), coaching line removed from page 3 (see `docs/agent-guide-source/README.md`). Agent "My shift times" cells no longer wrap a time onto two lines.
- **8 Dec** **Shift times** for Store and Pre Sales callers: TLs set 09:30 AM to 12:00 PM start times per day or week, agents see only their own and get a notice, new roster grid export (Name x dates: time / WO / PL). Migration 015 applied. See section 6. Server checks now 602.
- **7 Dec** Production address recorded: https://tsc-agent-dashboard-one.vercel.app. Apps Script "Address unavailable" on sync: the site was up; most likely a stray space or line break in the `SYNC_URL` property, or a passing Google fetch error.
- **7 Dec** Sheet layout brought in line with the owner's table: monthly tab names may end in `_<Month><Year>`; Quality comes from the main sheet (stored, used by each monthly sync); Projection_<Month><Year> comes from the monthly sheet and is kept per month; Admin says "Main sheet" / "Monthly sheet" (see 9.4). Server checks now 583.
- **6 Dec** Projection tabs named `<Month><Year>_Projection` (all synced, one period shown at a time with a picker); file import no longer empties report tabs the file lacks (see 9.4). Server checks now 578.
- **6 Dec** **Reports sheet**: one fixed sheet for the report tabs (company, Anirban cohort, projection, Business Overview), one agent data sheet per cycle. Admin setting, sync routing, Code.gs report-only sync, 10 tests (see 9.4). Server checks now 575.
- **5 Dec** Classes/slabs can be added or removed per plan (1 to 8 after NQ), with bonus amounts following each class (see section 5).
- **5 Dec** **Coaching removed** (owner: no value add): the Revenue tab's "Performance Pulse / AI Coaching Advice" banner and "Daily Coaching Checklist", the same two on the Pre Sales tab, the Gemini AI text step in every sync (syncs no longer report `aiOk`/`aiSkipped`), the Admin "AI Coaching Suggestions" section and its routes `/api/admin/test-ai` and `/api/admin/generate-ai-all` (now 404), the readiness "AI" check, and `aiEnabled`/`aiTone` handling. Deleted `server-ai.ts`, `suggestions.ts`, `aiText.ts` and their tests (calc cases 25, 28 and the tips part of 36; the API "AI text" section became a plain sync sequence). `GEMINI_API_KEY` dropped from `.env.example`. The agent guide's Revenue page still says "Includes coaching tips".
- **5 Dec** Separate incentive structures per location (e.g. Andheri, Bangalore) and "Copy rules from" between structures (see section 5).
- **5 Dec** New incentives: Achievement Ladder (below 100% of target, steps by achievement %) and Behaviour Kicker (minimum active days and Quality Score), configurable per plan (see section 5). Agent guide pages 8-9 rebuilt for the new swap steps (`5234d7d`).
- **5 Dec** WO Swap no longer shows colleagues' weekly offs; the agent asks the TL and types the colleague's day (see section 6).
- **5 Dec** (all pushed and deployed; detail in 9.1 and 9.3)
  - `f15c8c7` **Incentive type switches** per plan: revenue incentive, quality, connects, talk time, store-visit rider; Pre Sales calls, talk time, quality gate. Off = pays ₹0, hidden on agent screens, no coaching tips. Requested so cycles without quality data can drop the quality bonus.
  - `8deef6c` **Slab mode**: revenue classes by fixed rupee slabs (owner's example 36.5L / 43.7L / 62.3L / 86.1L at 0.10 / 0.35 / 0.40 / 0.50%) as an alternative to % of target, chosen per plan. All agent screens, projections and the simulator follow it; slab table gains a Max Gross Incentive column.
  - `7e8c4d7` **Admin > Incentive cycles and rules**: list, create (copy of current rules), edit every rule, make active. Each cycle can name its Google Sheet; while it is active, syncs from any other sheet are refused, which parks the Diwali sheet. `Code.gs` now sends the sheet id (paste it into the new sheet). Replaces the by-hand database edit for new cycles.
  - `4df4105` Owner confirmed: push UI commits straight away. Payout or sync changes were pushed after asking.
  - `1868dc5`, `8ccf191` Handover file added; agent guide PDF committed (approval rules).
- **4 Dec** TL approval tightened: Store callers (`e540673`), then everyone with cancel requests and migration 014 (`88d5cb3`), then relaxed so only a week's first weekday WO is self-service (`5dd03d0`).
- **3 Dec** Pay cycle and calendar month views, whole-month WO booking (`6d9a802`). Cancellation limit removed (`f8c233f`). Swap with colleague's authenticator code, migration 013 (`9e574dd`). QR setup, Google Authenticator wording (`6887a98`). CSV export by chosen period, approved days only (`30b6d98`, `65008ae`). Approval notices say why (`569e4ca`).

### November 2026
- **30 Nov** Clear message at the Neon limit; large reads logged (`c4b5cad`).
- **21 Nov** Web push, installable app, admin test card, "Dashboard updated" push; migration 012.
- **18-19 Nov** Agent view restructured into Home, Revenue, Call Metrics, Breaks & Adherence, Raw Data. Rostering phase 1 and swaps (migrations 010, 011), switch and pilot list. Smaller first load, server and client caches. Design pass. Cycle-change carry-over for the roster.
- **16 Nov** Sortable tables, month-to-date date filters everywhere, summary tiles, light-mode fixes.
- **10 Nov** Brand theme refresh, lazy loading, quality to 2 decimals.
- **7-9 Nov** **Moved to Neon Postgres** (`doc_store` bridge, cut over 9 Nov). API moved to Singapore. Own-breaks tests.
- **5 Nov** Agents' own day-on-day breaks and Call Metrics & Breaks tab.

### October 2026
- **26-28** Agent day-on-day calls table; sync kept inside 60 s.
- **21-24** Firestore quota cuts; pick which sheets to sync; April-onwards attribution report; CSV on every table; sign-in fallback to the agent list.
- **17-20** Business Overview and .xlsx export; Diwali projection; data status bar; team AOV and summary row; test and inactive people hidden.
- **16** Company revenue in the cohort report; Firebase project move tried and reverted the next day.
- **13** Team Summary & Targets page; private cohort report; wider compact tables; sync under 60 s; sign-in asks only name and email.
- **11-12** Clean six-tab sheet layout; `Credit_Date` fix; visit activity fix; monitor script.
- **10** Security pass: removed built-in sync keys and data leaks, free-tier read limits, Pre Sales worked-day fix.
- **8-9** Baseline import from Google AI Studio; leaderboard order; Vercel deployment with committed API bundle.

### September 2026 (before this git history)
Pre Sales plan and demo users; error handling made strict; TL scoping fixes; shared API for dev and production; go-live tooling (see `CHANGES.md` v2 and v3).
