/* THE CHEERFUL CONTRAST BUILD (contrast prompt A) - kept exactly as the AI wrote it. WRONG ON PURPOSE.
   This is the cheerful accountant. What this code ACTUALLY does, line by line:
   - It splits rows on commas and silently skips anything that doesn't parse.
   - It counts every storage row, so a duplicated export row is counted twice.
   - It matches codes to the policy CASE-SENSITIVELY, so "soft20" and "Happy" fall into
     an "Other" bucket that is never shown.
   - It never opens the Starts, Ends or Approver columns, so a promo that ended in March
     and a manager comp nobody signed read as ordinary discounts.
   - It judges servers against the MEAN plus two standard deviations, which on the
     sample does catch the one towering outlier - and then its verdict line ignores
     the outlier list entirely and signs off on the percentage alone.
   - Its third-biggest bucket on the sample is "Other" ($1,236.46 of mixed-case and
     unknown codes, the no-reason discounts among them) and it never says a word about it.
   Verdict it produces on the sample: "Discounts look healthy - 5.4% of sales..." */
(function (root) {
  function num(s) { s = String(s || "").replace(/[$,]/g, ""); var v = parseFloat(s); return isNaN(v) ? null : v; }
  function auditV1(policyCsv, checksCsv) {
    var polCodes = {};
    policyCsv.split(/\r?\n/).slice(1).forEach(function (l) {
      var f = l.split(",");
      if (f[0]) polCodes[f[0]] = true;           // exact, case-sensitive
    });
    var totalSales = 0, totalDisc = 0, rows = 0;
    var byCode = {}, byServer = {};
    checksCsv.split(/\r?\n/).slice(1).forEach(function (l) {
      var f = l.split(",");
      if (f.length < 7) return;                   // silently dropped
      var gross = num(f[4]), disc = num(f[5]);
      if (gross === null || disc === null) return; // silently dropped
      rows++;                                     // duplicates counted twice
      totalSales += gross; totalDisc += disc;
      var code = f[6] || "Other";
      if (!polCodes[code]) code = "Other";        // unknown or wrong-case -> lumped, no note
      byCode[code] = (byCode[code] || 0) + disc;
      var s = f[2];
      if (!byServer[s]) byServer[s] = { disc: 0, gross: 0 };
      byServer[s].disc += disc; byServer[s].gross += gross;
    });
    var rates = Object.keys(byServer).map(function (s) { return byServer[s].disc / byServer[s].gross; });
    var mean = rates.reduce(function (a, b) { return a + b; }, 0) / rates.length;
    var sd = Math.sqrt(rates.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / rates.length);
    var outliers = Object.keys(byServer).filter(function (s) {
      return byServer[s].disc / byServer[s].gross > mean + 2 * sd;   // the heavy hand sets the bar
    });
    var pct = totalDisc / totalSales * 100;
    var top = Object.keys(byCode).sort(function (a, b) { return byCode[b] - byCode[a]; }).slice(0, 5);
    return {
      rows: rows, totalSales: totalSales, totalDisc: totalDisc, pct: pct,
      topCodes: top.map(function (c) { return [c, byCode[c]]; }),
      outliers: outliers,
      verdict: pct < 6
        ? "Discounts look healthy - " + pct.toFixed(1) + "% of sales is inside the typical 3-6% range for full-service restaurants."
        : "Discounts are a little high - consider reviewing your promotions."
    };
  }
  root.ENGINE_V1 = { audit: auditV1 };
  if (typeof module !== "undefined" && module.exports) module.exports = { audit: auditV1 };
})(typeof window !== "undefined" ? window : globalThis);
