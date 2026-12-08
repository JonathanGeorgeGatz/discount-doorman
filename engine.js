/* THE DISCOUNT DOORMAN — engine (EP52, Build It With AI).
   Pure function, no DOM, no network: window.ENGINE.audit(policyCsv, checksCsv, dials) -> report.
   Implements SPEC.md exactly. All money in integer cents; percent caps in integer
   hundredths of a percent. Joins by CODE (trimmed, uppercased). Never reads the clock. */
(function () {
  "use strict";

  // ---------- CSV (RFC-ish) ----------
  function parseCsv(text) {
    const rows = []; let row = [], field = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else q = false;
        } else field += c;
      } else {
        if (c === '"') q = true;
        else if (c === ",") { row.push(field); field = ""; }
        else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
        else if (c !== "\r") field += c;
      }
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const MLEN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  function pDate(s) {
    s = s.trim();
    if (!DATE_RE.test(s)) return null;
    const y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10);
    if (m < 1 || m > 12) return null;
    let len = MLEN[m - 1];
    if (m === 2 && ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0)) len = 29;
    if (d < 1 || d > len) return null;
    return s; // canonical ISO string; compares correctly as a string
  }
  function dayNum(iso) { return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000; }

  const MONEY_RE = /^\$?\s*\d{1,3}(,\d{3})*(\.\d{1,2})?$|^\$?\s*\d+(\.\d{1,2})?$/;
  function pCents(s) {
    s = s.trim();
    if (!MONEY_RE.test(s)) return null;
    s = s.replace(/\$/g, "").replace(/,/g, "").trim();
    let a = s, b = "00";
    if (s.includes(".")) { [a, b] = s.split("."); b = (b + "00").slice(0, 2); }
    return parseInt(a, 10) * 100 + parseInt(b, 10);
  }
  function pPctHundredths(s) {
    s = s.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
    let a = s, b = "00";
    if (s.includes(".")) { [a, b] = s.split("."); b = (b + "00").slice(0, 2); }
    return parseInt(a, 10) * 100 + parseInt(b, 10);
  }
  function halfUp(num, den) { return Math.floor((num + Math.floor(den / 2)) / den); }
  function canon(code) { return code.trim().toUpperCase(); }

  // deterministic shuffle (64-bit LCG, same constants as checker.py)
  function shuffled(rows) {
    const M = 1n << 64n, A = 6364136223846793005n, C = 1442695040888963407n;
    let s = 88172645463325252n;
    const pool = rows.slice(), out = [];
    while (pool.length) {
      s = (s * A + C) % M;
      out.push(pool.splice(Number(s % BigInt(pool.length)), 1)[0]);
    }
    return out;
  }

  function headerMap(row, wanted) {
    const got = row.map(h => h.trim().toLowerCase());
    const m = {};
    for (const w of wanted) {
      const i = got.indexOf(w.toLowerCase());
      if (i < 0) return null;
      m[w] = i;
    }
    return m;
  }

  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function keyCmp(ka, kb) {
    for (let i = 0; i < ka.length; i++) { const c = cmp(ka[i], kb[i]); if (c) return c; }
    return 0;
  }

  function audit(policyCsv, checksCsv, dials) {
    dials = dials || {};
    const grace = +(dials.graceDays !== undefined ? dials.graceDays : 7);
    const slack = +(dials.slackCents !== undefined ? dials.slackCents : 100);
    const mult = +(dials.outlierMult !== undefined ? dials.outlierMult : 3);
    const refusals = [], held = [];

    // ----- policy -----
    const prows = parseCsv(policyCsv);
    const PH = ["Code", "Name", "Kind", "Max", "Starts", "Ends", "Approver"];
    const pm = prows.length ? headerMap(prows[0], PH) : null;
    if (!pm) throw new Error("policy.csv: header not recognized");
    const pdata = [];
    prows.slice(1).forEach((r, i) => { if (r.some(f => f.trim() !== "")) pdata.push([i + 2, r]); });
    const cand = [];
    let refP = 0;
    for (const [ln, r] of pdata) {
      if (r.length !== prows[0].length) {
        refusals.push(["policy", ln, "row has " + r.length + " fields, header has " + prows[0].length]); refP++; continue;
      }
      const code = canon(r[pm["Code"]]);
      const name = r[pm["Name"]].trim();
      const kind = r[pm["Kind"]].trim().toLowerCase();
      const starts = pDate(r[pm["Starts"]]);
      const endsS = r[pm["Ends"]].trim();
      const ends = endsS ? pDate(endsS) : null;
      const appr = r[pm["Approver"]].trim().toLowerCase();
      let why = null, mx = null;
      if (!code) why = "a blank code";
      else if (!name) why = "a blank name";
      else if (kind !== "percent" && kind !== "amount") why = "kind is neither percent nor amount";
      else if (starts === null) why = "starts is not a real date";
      else if (endsS && ends === null) why = "ends is not a real date";
      else if (ends && ends < starts) why = "ends before it starts";
      else if (appr !== "any" && appr !== "manager") why = "approver is neither any nor manager";
      else if (kind === "percent") {
        mx = pPctHundredths(r[pm["Max"]]);
        if (mx === null || mx <= 0 || mx > 10000) why = "max percent not between 0 and 100";
      } else {
        mx = pCents(r[pm["Max"]]);
        if (mx === null || mx <= 0) why = "max amount not above zero";
      }
      if (why) { refusals.push(["policy", ln, why]); refP++; continue; }
      cand.push({ code, name, kind, max: mx, starts, ends, appr, ln });
    }
    const by = new Map();
    for (const c of cand) { if (!by.has(c.code)) by.set(c.code, []); by.get(c.code).push(c); }
    const pol = new Map(); let heldP = 0;
    for (const [code, lst] of by) {
      lst.sort((a, b) => keyCmp([a.starts, a.name, a.max], [b.starts, b.name, b.max]));
      pol.set(code, lst[0]);
      for (const extra of lst.slice(1)) {
        held.push(["policy", extra.ln, "code " + code + " appears again - kept the earliest"]); heldP++;
      }
    }

    // ----- checks -----
    const crows = parseCsv(checksCsv);
    const CH = ["Date", "Check", "Server", "Approved By", "Gross", "Discount", "Code"];
    const cm = crows.length ? headerMap(crows[0], CH) : null;
    if (!cm) throw new Error("checks.csv: header not recognized");
    const cdata = [];
    crows.slice(1).forEach((r, i) => { if (r.some(f => f.trim() !== "")) cdata.push([i + 2, r]); });
    const keptCand = [];
    let refC = 0;
    for (const [ln, r] of cdata) {
      if (r.length !== crows[0].length) {
        refusals.push(["checks", ln, "row has " + r.length + " fields, header has " + crows[0].length]); refC++; continue;
      }
      const date = pDate(r[cm["Date"]]);
      const cid = r[cm["Check"]].trim();
      const server = r[cm["Server"]].trim();
      const app = r[cm["Approved By"]].trim();
      const gross = pCents(r[cm["Gross"]]);
      const disc = pCents(r[cm["Discount"]]);
      const code = canon(r[cm["Code"]]);
      let why = null;
      if (date === null) why = "date is not a real date";
      else if (!cid) why = "a blank check id";
      else if (!server) why = "a blank server";
      else if (gross === null || gross <= 0) why = "gross is not a money amount above zero";
      else if (disc === null) why = "discount is not a money amount";
      else if (disc > gross) why = "a discount bigger than the check";
      else if (disc === 0 && code) why = "a code with nothing taken off";
      if (why) { refusals.push(["checks", ln, why]); refC++; continue; }
      keptCand.push({ date, id: cid, server, app, gross, disc, code, ln });
    }
    const byId = new Map();
    for (const c of keptCand) { if (!byId.has(c.id)) byId.set(c.id, []); byId.get(c.id).push(c); }
    const kept = []; let heldC = 0;
    for (const [cid, lst] of byId) {
      lst.sort((a, b) => keyCmp([a.date, a.server, a.gross, a.disc, a.code], [b.date, b.server, b.gross, b.disc, b.code]));
      kept.push(lst[0]);
      for (const extra of lst.slice(1)) {
        held.push(["checks", extra.ln, "check " + cid + " appears again - kept the earliest"]); heldC++;
      }
    }
    kept.sort((a, b) => keyCmp([a.date, a.id], [b.date, b.id]));

    // ----- ladder -----
    const findings = [];
    const tot = { nocode: 0, offlist: 0, early: 0, retired: 0, nomanager: 0, overcap: 0 };
    const cnt = { nocode: 0, offlist: 0, early: 0, retired: 0, nomanager: 0, overcap: 0 };
    const KEY = { "NO CODE": "nocode", "NOT ON THE LIST": "offlist", "BEFORE ITS START": "early",
      "RETIRED CODE": "retired", "NEEDS A MANAGER": "nomanager", "OVER ITS CAP": "overcap" };
    for (const c of kept) {
      if (c.disc === 0) continue;
      let flag = null, money = null;
      const p = c.code ? pol.get(c.code) : undefined;
      if (!c.code) { flag = "NO CODE"; money = c.disc; }
      else if (!p) { flag = "NOT ON THE LIST"; money = c.disc; }
      else if (c.date < p.starts) { flag = "BEFORE ITS START"; money = c.disc; }
      else if (p.ends && dayNum(c.date) - dayNum(p.ends) > grace) { flag = "RETIRED CODE"; money = c.disc; }
      else if (p.appr === "manager" && !c.app) { flag = "NEEDS A MANAGER"; money = c.disc; }
      else {
        const cap = p.kind === "amount" ? p.max : halfUp(c.gross * p.max, 10000);
        if (c.disc - cap > slack) { flag = "OVER ITS CAP"; money = c.disc - cap; }
      }
      if (flag) {
        tot[KEY[flag]] += money; cnt[KEY[flag]]++;
        findings.push([flag, c.id, c.server, c.code, money]);
      }
    }
    findings.sort((a, b) => keyCmp([a[0], a[1]], [b[0], b[1]]));

    let grossSales = 0, discTotal = 0;
    for (const c of kept) { grossSales += c.gross; discTotal += c.disc; }
    const leak = tot.nocode + tot.offlist + tot.early + tot.retired + tot.nomanager + tot.overcap;

    // ----- heavy hand -----
    const per = new Map();
    for (const c of kept) {
      if (!per.has(c.server)) per.set(c.server, [0, 0, 0]);
      const a = per.get(c.server); a[0]++; a[1] += c.disc; a[2] += c.gross;
    }
    const qual = [];
    for (const [s, a] of per) if (a[0] >= 20) qual.push([s, a]);
    const rates = qual.map(([, a]) => a[1] / a[2]).sort((x, y) => x - y);
    let med = 0;
    if (rates.length) {
      const m = rates.length;
      med = m % 2 ? rates[(m - m % 2) / 2] : (rates[m / 2 - 1] + rates[m / 2]) / 2;
    }
    const heavy = qual
      .filter(([, a]) => a[2] > 0 && a[1] / a[2] > 0 && a[1] / a[2] > mult * med)
      .map(([s, a]) => [s, a[0], a[1], a[2]])
      .sort((x, y) => cmp(x[0], y[0]));

    function pct4(num, den) { return den === 0 ? 0 : halfUp(num * 1000000, den) / 10000; }
    const leakPct = pct4(leak, grossSales);
    const discountPct = pct4(discTotal, grossSales);
    const banner = leak === 0 ? "GREEN" : (leakPct > 1.0 ? "RED" : "AMBER");

    return {
      report: {
        grossSales, discountTotal: discTotal, discountPct, leak, leakPct,
        noCode: tot.nocode, offList: tot.offlist, early: tot.early, retired: tot.retired,
        noManager: tot.nomanager, overCap: tot.overcap, banner,
        counts: {
          nocode: cnt.nocode, offlist: cnt.offlist, early: cnt.early, retired: cnt.retired,
          nomanager: cnt.nomanager, overcap: cnt.overcap, heavy: heavy.length,
          refusedPolicy: refP, refusedChecks: refC, heldPolicy: heldP, heldChecks: heldC,
          keptPolicy: pol.size, keptChecks: kept.length
        },
        findings, heavy, refusals, held
      },
      nPolicyRows: pdata.length, nCheckRows: cdata.length
    };
  }

  function reshuffleCsv(text) {
    const rows = text.split("\n");
    const head = rows[0];
    const data = rows.slice(1).filter(r => r.trim() !== "");
    return head + "\n" + shuffled(data).join("\n") + "\n";
  }

  function selfAudit(policyCsv, checksCsv, dials, r, nPol, nChk) {
    const c = r.counts;
    const refusalShareOk = c.refusedPolicy <= nPol * 0.10 && c.refusedChecks <= nChk * 0.10;
    let sum = 0; for (const f of r.findings) sum += f[4];
    const tiesOk = sum === r.leak;
    const conservationOk = (c.keptPolicy + c.refusedPolicy + c.heldPolicy === nPol) &&
      (c.keptChecks + c.refusedChecks + c.heldChecks === nChk);
    const r2 = audit(reshuffleCsv(policyCsv), reshuffleCsv(checksCsv), dials).report;
    const keys = ["grossSales", "discountTotal", "leak", "leakPct", "noCode", "offList", "early",
      "retired", "noManager", "overCap", "banner"];
    let shuffleOk = keys.every(k => r2[k] === r[k]);
    shuffleOk = shuffleOk && JSON.stringify(r2.counts) === JSON.stringify(r.counts);
    const trusted = refusalShareOk && tiesOk && conservationOk && shuffleOk;
    return { refusalShareOk, tiesOk, conservationOk, shuffleOk, trusted };
  }

  function run(policyCsv, checksCsv, dials) {
    const { report, nPolicyRows, nCheckRows } = audit(policyCsv, checksCsv, dials);
    report.audit = selfAudit(policyCsv, checksCsv, dials, report, nPolicyRows, nCheckRows);
    if (!report.audit.trusted) report.banner = "DO NOT TRUST THIS AUDIT";
    return report;
  }

  const ENGINE = { audit: run };
  if (typeof window !== "undefined") window.ENGINE = ENGINE;
  if (typeof module !== "undefined" && module.exports) module.exports = ENGINE;
})();
