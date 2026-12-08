# THE DISCOUNT DOORMAN — engine specification (EP52, frozen 2026-12-08)

Audits the register's checks export against the owner's OWN discount policy and answers one
question: how much got rung off the menu price that the policy never authorized — discounts
under no code at all, codes that appear on no policy row, codes rung after their end date or
before their start, manager-only codes applied with no manager, and discounts past their
code's cap. All money in INTEGER CENTS; percent caps in INTEGER HUNDREDTHS of a percent.
The engine is a pure function: `audit(policyCsv, checksCsv, dials) → report`. It joins by
CODE (trimmed, case-insensitive), and it never reads the wall clock — the audit sees only
the dates inside the files.

## Input files

### 1. policy.csv — header exactly these 7 names (any order, case-insensitive, trimmed)
`Code, Name, Kind, Max, Starts, Ends, Approver`
- **Code**: the reason code the register prints (e.g. HAPPY, EMP, COMP-MGR). Canonical form
  = trimmed, uppercased. A repeated canonical Code → the row sorting first by
  (Starts, Name, Max) is kept and the rest are **HELD** (shown, excluded from everything).
- **Name**: non-empty after trim → else refusal.
- **Kind**: `percent` or `amount` (case-insensitive) → else refusal.
- **Max**: with Kind=percent: 0 < Max ≤ 100, up to 2 decimals → integer hundredths of a
  percent. With Kind=amount: optional `$`, optional thousands commas, 0–2 decimals,
  strictly > 0 → integer cents. Else refusal.
- **Starts**: strict `YYYY-MM-DD`, a real calendar date → else refusal.
- **Ends**: blank (open-ended) or a strict date. `Ends < Starts` → refusal
  (`ends before it starts`).
- **Approver**: `any` or `manager` (case-insensitive) → else refusal.

### 2. checks.csv — header `Date, Check, Server, Approved By, Gross, Discount, Code`
- **Date**: strict date as above.
- **Check**: unique id (e.g. B-00417). A repeated id → the row sorting first by
  (Date, Server, Gross, Discount, Code) is kept, the rest **HELD**.
- **Server**: non-empty after trim (who rang the check).
- **Approved By**: blank, or a name (a manager signed off). Trimmed.
- **Gross**: the check's pre-discount total — optional `$`, optional commas, 0–2 decimals,
  strictly > 0 → cents. Else refusal.
- **Discount**: same parse, ≥ 0 → cents. `Discount > Gross` → refusal
  (`a discount bigger than the check`).
- **Code**: the reason code, canonicalized like the policy's. May be blank.
  A row with Discount = 0 and a non-blank Code → refusal (`a code with nothing taken off`).

General CSV: RFC-ish quoted CSV, `\r\n` or `\n`. A row whose parsed field count differs
from the header's → refusal. Refusals carry file + 1-based line number + reason, and join
no total. Blank lines are skipped silently.

**Canonical line order** = Date ascending, then Check id ascending. Wherever this spec says
"first" or "later", it means this order, never storage order.

## Dials
- `graceDays` ∈ {0, 7, 30}, default 7 — a code may ring up to this many days past its Ends
  date before the line is flagged RETIRED CODE.
- `slackCents` ∈ {0, 100, 500}, default 100 — cap excess up to this much per line is
  forgiven; OVER ITS CAP flags only when excess > slackCents, and its money is the full
  excess.
- `outlierMult` ∈ {2, 3, 5}, default 3 — HEAVY HAND flags a qualifying server whose
  discount rate exceeds this multiple of the median rate.

## Findings — each KEPT line with Discount > 0 gets AT MOST ONE flag, tested in this order:
1. **NO CODE**: Code is blank. Money = Discount. Leak.
2. **NOT ON THE LIST**: the canonical Code is on no kept policy row. Money = Discount. Leak.
3. **BEFORE ITS START**: Date < the code's Starts. Money = Discount. Leak.
4. **RETIRED CODE**: the code has an Ends date and Date > Ends + graceDays.
   Money = Discount. Leak.
5. **NEEDS A MANAGER**: the code's Approver is `manager` and Approved By is blank.
   Money = Discount. Leak.
6. **OVER ITS CAP**: cap = Max cents (Kind=amount) or half-up(Gross × MaxPctHundredths /
   10 000) (Kind=percent; MaxPctHundredths = the percent in integer hundredths, 20% = 2000). If Discount − cap > slackCents, money = Discount − cap
   (the excess only). Leak.

Outside the per-line ladder (evidence; joins no total):
- **HEAVY HAND**: over ALL kept lines (discounted or not), each server with ≥ 20 kept lines
  gets a rate = their Discount cents ÷ their Gross cents. The median rate is taken over
  those qualifying servers (even count → the mean of the two middle values). A server is
  flagged when their rate > outlierMult × median and their rate > 0. One entry per server:
  [server, lines, discount cents, gross cents]. `heavy` = the number flagged. Money = 0.

## Totals, banner, self-audit
- `grossSales` = Σ kept line Gross. `discountTotal` = Σ kept line Discount.
- `discountPct` = discountTotal / grossSales as a percentage, 4 dp half-up (0 when
  grossSales = 0).
- `noCode` / `offList` / `early` / `retired` / `noManager` / `overCap` = Σ money of that
  finding type. `leak` = the sum of all six.
- `leakPct` = leak / grossSales, 4 dp half-up (0 when grossSales = 0).
- **Banner**: leak = 0 → GREEN `EVERY DISCOUNT WAS ON THE LIST`; leakPct > 1.0% → RED
  `DO NOT CALL IT MARKETING`; otherwise AMBER `WORTH A WALK PAST THE REGISTER`.
- **Self-audit** (all must pass or the verdict becomes `DO NOT TRUST THIS AUDIT` and every
  finding is WITHHELD): (a) per file, refusals ≤ 10% of its data rows; (b) the leak
  recomputed from the findings list equals the headline leak to the cent; (c) kept +
  refused + held = rows in, per file; (d) the whole audit re-run with each file's data
  rows order-shuffled (deterministic shuffle) reproduces every headline number.

## Output (the shape both implementations must agree on, compared as JSON)
`{ grossSales, discountTotal, discountPct, leak, leakPct, noCode, offList, early, retired,
   noManager, overCap, banner,
   counts: { nocode, offlist, early, retired, nomanager, overcap, heavy, refusedPolicy,
   refusedChecks, heldPolicy, heldChecks, keptPolicy, keptChecks },
   findings: sorted list [type, checkId, server, code, cents] (sort: type, then checkId —
   types: BEFORE ITS START, NEEDS A MANAGER, NO CODE, NOT ON THE LIST, OVER ITS CAP,
   RETIRED CODE; `code` is the canonical code, empty string for NO CODE),
   heavy: sorted list [server, lines, discountCents, grossCents] (sort: server),
   audit: { refusalShareOk, tiesOk, conservationOk, shuffleOk, trusted } }`
