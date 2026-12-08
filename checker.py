#!/usr/bin/env python3
"""THE DISCOUNT DOORMAN - independent checker (EP52, Build It With AI).
A second implementation of SPEC.md, written in Python so the HTML tool has
something to argue with. Usage:
    python3 checker.py policy.csv checks.csv [graceDays slackCents outlierMult]
Prints the same report the page computes. No file leaves your computer.
"""
import sys, json, re, datetime as dt

# ---------- CSV (RFC-ish) ----------
def parse_csv(text):
    rows, row, field, q = [], [], [], False
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if q:
            if c == '"':
                if i + 1 < n and text[i+1] == '"': field.append('"'); i += 1
                else: q = False
            else: field.append(c)
        else:
            if c == '"': q = True
            elif c == ',': row.append("".join(field)); field = []
            elif c == '\n':
                row.append("".join(field)); rows.append(row); row, field = [], []
            elif c == '\r': pass
            else: field.append(c)
        i += 1
    if field or row:
        row.append("".join(field)); rows.append(row)
    return rows

DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
def p_date(s):
    s = s.strip()
    if not DATE.match(s): return None
    try: return dt.date.fromisoformat(s)
    except ValueError: return None

MONEY = re.compile(r"^\$?\s*\d{1,3}(,\d{3})*(\.\d{1,2})?$|^\$?\s*\d+(\.\d{1,2})?$")
def p_cents(s):
    s = s.strip()
    if not MONEY.match(s): return None
    s = s.replace("$", "").replace(",", "").strip()
    if "." in s:
        a, b = s.split(".")
        b = (b + "00")[:2]
    else:
        a, b = s, "00"
    return int(a) * 100 + int(b)

def p_pct_hundredths(s):
    s = s.strip()
    if not re.match(r"^\d+(\.\d{1,2})?$", s): return None
    if "." in s:
        a, b = s.split(".")
        b = (b + "00")[:2]
    else:
        a, b = s, "00"
    return int(a) * 100 + int(b)

def half_up(num, den):
    return (num + den // 2) // den

def canon(code):
    return code.strip().upper()

# deterministic shuffle (LCG), same as the page's
def shuffled(rows):
    idx = list(range(len(rows)))
    s = 88172645463325252
    out = []
    pool = idx[:]
    while pool:
        s = (s * 6364136223846793005 + 1442695040888963407) % (1 << 64)
        out.append(pool.pop(s % len(pool)))
    return [rows[i] for i in out]

def header_map(row, wanted):
    got = [h.strip().lower() for h in row]
    m = {}
    for wname in wanted:
        if wname.lower() not in got: return None
        m[wname] = got.index(wname.lower())
    return m

def audit(policy_csv, checks_csv, dials):
    grace = int(dials.get("graceDays", 7))
    slack = int(dials.get("slackCents", 100))
    mult = int(dials.get("outlierMult", 3))
    refusals, held = [], []

    # ----- policy -----
    prows = parse_csv(policy_csv)
    PH = ["Code", "Name", "Kind", "Max", "Starts", "Ends", "Approver"]
    pm = header_map(prows[0], PH) if prows else None
    if pm is None: raise SystemExit("policy.csv: header not recognized")
    pdata = [(i + 2, r) for i, r in enumerate(prows[1:]) if any(f.strip() for f in r)]
    cand = []
    refP = 0
    for ln, r in pdata:
        if len(r) != len(prows[0]):
            refusals.append(["policy", ln, "row has %d fields, header has %d" % (len(r), len(prows[0]))]); refP += 1; continue
        code = canon(r[pm["Code"]])
        name = r[pm["Name"]].strip()
        kind = r[pm["Kind"]].strip().lower()
        starts = p_date(r[pm["Starts"]])
        ends_s = r[pm["Ends"]].strip()
        ends = p_date(ends_s) if ends_s else None
        appr = r[pm["Approver"]].strip().lower()
        why = None
        mx = None
        if not code: why = "a blank code"
        elif not name: why = "a blank name"
        elif kind not in ("percent", "amount"): why = "kind is neither percent nor amount"
        elif starts is None: why = "starts is not a real date"
        elif ends_s and ends is None: why = "ends is not a real date"
        elif ends and ends < starts: why = "ends before it starts"
        elif appr not in ("any", "manager"): why = "approver is neither any nor manager"
        else:
            if kind == "percent":
                mx = p_pct_hundredths(r[pm["Max"]])
                if mx is None or mx <= 0 or mx > 10000: why = "max percent not between 0 and 100"
            else:
                mx = p_cents(r[pm["Max"]])
                if mx is None or mx <= 0: why = "max amount not above zero"
        if why:
            refusals.append(["policy", ln, why]); refP += 1; continue
        cand.append({"code": code, "name": name, "kind": kind, "max": mx,
                     "starts": starts, "ends": ends, "appr": appr, "ln": ln})
    # dups: keep first by (Starts, Name, Max)
    by = {}
    for c in cand: by.setdefault(c["code"], []).append(c)
    pol, heldP = {}, 0
    for code, lst in by.items():
        lst.sort(key=lambda c: (c["starts"].isoformat(), c["name"], c["max"]))
        pol[code] = lst[0]
        for extra in lst[1:]:
            held.append(["policy", extra["ln"], "code %s appears again - kept the earliest" % code]); heldP += 1

    # ----- checks -----
    crows = parse_csv(checks_csv)
    CH = ["Date", "Check", "Server", "Approved By", "Gross", "Discount", "Code"]
    cm = header_map(crows[0], CH) if crows else None
    if cm is None: raise SystemExit("checks.csv: header not recognized")
    cdata = [(i + 2, r) for i, r in enumerate(crows[1:]) if any(f.strip() for f in r)]
    kept_cand = []
    refC = 0
    for ln, r in cdata:
        if len(r) != len(crows[0]):
            refusals.append(["checks", ln, "row has %d fields, header has %d" % (len(r), len(crows[0]))]); refC += 1; continue
        date = p_date(r[cm["Date"]])
        cid = r[cm["Check"]].strip()
        server = r[cm["Server"]].strip()
        app = r[cm["Approved By"]].strip()
        gross = p_cents(r[cm["Gross"]])
        disc = p_cents(r[cm["Discount"]])
        code = canon(r[cm["Code"]])
        why = None
        if date is None: why = "date is not a real date"
        elif not cid: why = "a blank check id"
        elif not server: why = "a blank server"
        elif gross is None or gross <= 0: why = "gross is not a money amount above zero"
        elif disc is None: why = "discount is not a money amount"
        elif disc > gross: why = "a discount bigger than the check"
        elif disc == 0 and code: why = "a code with nothing taken off"
        if why:
            refusals.append(["checks", ln, why]); refC += 1; continue
        kept_cand.append({"date": date, "id": cid, "server": server, "app": app,
                          "gross": gross, "disc": disc, "code": code, "ln": ln})
    byid = {}
    for c in kept_cand: byid.setdefault(c["id"], []).append(c)
    kept, heldC = [], 0
    for cid, lst in byid.items():
        lst.sort(key=lambda c: (c["date"].isoformat(), c["server"], c["gross"], c["disc"], c["code"]))
        kept.append(lst[0])
        for extra in lst[1:]:
            held.append(["checks", extra["ln"], "check %s appears again - kept the earliest" % cid]); heldC += 1
    kept.sort(key=lambda c: (c["date"].isoformat(), c["id"]))

    # ----- ladder -----
    findings = []
    tot = {"nocode": 0, "offlist": 0, "early": 0, "retired": 0, "nomanager": 0, "overcap": 0}
    cnt = {k: 0 for k in tot}
    for c in kept:
        if c["disc"] == 0: continue
        flag = money = None
        p = pol.get(c["code"]) if c["code"] else None
        if not c["code"]:
            flag, money = "NO CODE", c["disc"]
        elif p is None:
            flag, money = "NOT ON THE LIST", c["disc"]
        elif c["date"] < p["starts"]:
            flag, money = "BEFORE ITS START", c["disc"]
        elif p["ends"] and (c["date"] - p["ends"]).days > grace:
            flag, money = "RETIRED CODE", c["disc"]
        elif p["appr"] == "manager" and not c["app"]:
            flag, money = "NEEDS A MANAGER", c["disc"]
        else:
            cap = p["max"] if p["kind"] == "amount" else half_up(c["gross"] * p["max"], 10000)
            if c["disc"] - cap > slack:
                flag, money = "OVER ITS CAP", c["disc"] - cap
        if flag:
            key = {"NO CODE": "nocode", "NOT ON THE LIST": "offlist", "BEFORE ITS START": "early",
                   "RETIRED CODE": "retired", "NEEDS A MANAGER": "nomanager", "OVER ITS CAP": "overcap"}[flag]
            tot[key] += money; cnt[key] += 1
            findings.append([flag, c["id"], c["server"], c["code"], money])

    findings.sort(key=lambda f: (f[0], f[1]))
    gross_sales = sum(c["gross"] for c in kept)
    disc_total = sum(c["disc"] for c in kept)
    leak = sum(tot.values())

    # ----- heavy hand -----
    per = {}
    for c in kept:
        a = per.setdefault(c["server"], [0, 0, 0])
        a[0] += 1; a[1] += c["disc"]; a[2] += c["gross"]
    qual = {s: a for s, a in per.items() if a[0] >= 20}
    rates = sorted(a[1] / a[2] for a in qual.values())
    med = 0.0
    if rates:
        m = len(rates)
        med = rates[m // 2] if m % 2 else (rates[m // 2 - 1] + rates[m // 2]) / 2
    heavy = sorted([[s, a[0], a[1], a[2]] for s, a in qual.items()
                    if a[2] > 0 and a[1] / a[2] > 0 and a[1] / a[2] > mult * med],
                   key=lambda h: h[0])

    def pct4(num, den):
        if den == 0: return 0.0
        return half_up(num * 1000000, den) / 10000

    leak_pct = pct4(leak, gross_sales)
    disc_pct = pct4(disc_total, gross_sales)
    banner = ("GREEN" if leak == 0 else ("RED" if leak_pct > 1.0 else "AMBER"))

    report = {
        "grossSales": gross_sales, "discountTotal": disc_total, "discountPct": disc_pct,
        "leak": leak, "leakPct": leak_pct,
        "noCode": tot["nocode"], "offList": tot["offlist"], "early": tot["early"],
        "retired": tot["retired"], "noManager": tot["nomanager"], "overCap": tot["overcap"],
        "banner": banner,
        "counts": {"nocode": cnt["nocode"], "offlist": cnt["offlist"], "early": cnt["early"],
                   "retired": cnt["retired"], "nomanager": cnt["nomanager"], "overcap": cnt["overcap"],
                   "heavy": len(heavy), "refusedPolicy": refP, "refusedChecks": refC,
                   "heldPolicy": heldP, "heldChecks": heldC,
                   "keptPolicy": len(pol), "keptChecks": len(kept)},
        "findings": findings, "heavy": heavy,
        "refusals": refusals, "held": held,
    }
    return report, pdata, cdata

def self_audit(policy_csv, checks_csv, dials, report, pdata, cdata):
    c = report["counts"]
    npol = len(pdata); nchk = len(cdata)
    refusal_ok = (c["refusedPolicy"] <= npol * 0.10) and (c["refusedChecks"] <= nchk * 0.10)
    ties_ok = sum(f[4] for f in report["findings"]) == report["leak"]
    cons_ok = (c["keptPolicy"] + c["refusedPolicy"] + c["heldPolicy"] == npol) and \
              (c["keptChecks"] + c["refusedChecks"] + c["heldChecks"] == nchk)
    # shuffle re-run
    def reshuffle(text):
        rows = text.split("\n")
        head, data = rows[0], [r for r in rows[1:] if r.strip()]
        return head + "\n" + "\n".join(shuffled(data)) + "\n"
    r2, _, _ = audit(reshuffle(policy_csv), reshuffle(checks_csv), dials)
    keys = ["grossSales", "discountTotal", "leak", "leakPct", "noCode", "offList", "early",
            "retired", "noManager", "overCap", "banner"]
    shuffle_ok = all(r2[k] == report[k] for k in keys) and r2["counts"] == report["counts"]
    trusted = refusal_ok and ties_ok and cons_ok and shuffle_ok
    return {"refusalShareOk": refusal_ok, "tiesOk": ties_ok,
            "conservationOk": cons_ok, "shuffleOk": shuffle_ok, "trusted": trusted}

def run(policy_csv, checks_csv, dials):
    report, pdata, cdata = audit(policy_csv, checks_csv, dials)
    report["audit"] = self_audit(policy_csv, checks_csv, dials, report, pdata, cdata)
    if not report["audit"]["trusted"]:
        report["banner"] = "DO NOT TRUST THIS AUDIT"
    return report

def main():
    pol = open(sys.argv[1], encoding="utf-8-sig").read()
    chk = open(sys.argv[2], encoding="utf-8-sig").read()
    dials = {}
    if len(sys.argv) > 3: dials["graceDays"] = int(sys.argv[3])
    if len(sys.argv) > 4: dials["slackCents"] = int(sys.argv[4])
    if len(sys.argv) > 5: dials["outlierMult"] = int(sys.argv[5])
    r = run(pol, chk, dials)
    slim = dict(r); slim.pop("refusals", None); slim.pop("held", None)
    print(json.dumps(slim, indent=1))
    print("\nrefusals:", len(r["refusals"]), "| held:", len(r["held"]),
          "| banner:", r["banner"])

if __name__ == "__main__":
    main()
