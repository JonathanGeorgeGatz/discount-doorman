/* THE CRIME-SCENE CONTRAST BUILD (contrast prompt B) - kept exactly as the AI wrote it.
   WRONG THE OTHER WAY, on purpose. What this code ACTUALLY does:
   - It calls the ENTIRE discount column "leakage" - every birthday dessert included.
   - It matches codes case-sensitively, calls every miss a "FRAUDULENT CODE".
   - It brands every discount of 30% or more "sweethearting" and every comp "theft",
     then ALSO books the same dollars under their code bucket, so money is accused twice.
   - It invents "lost tip income" at 20% of all discounts - money that was never the
     house's to lose.
   - It compares servers to the MEAN (not the median), names everyone above it a
     suspect, and multiplies their quarter by four to print an "annual theft run-rate".
   - It ends by recommending termination reviews. It has met nobody.
   Verdict it produces on the sample: "$16836.46 of register abuse across 618 incidents.
   Recommend immediate termination reviews for 4 staff members." (The real off-policy
   number, per the finished tool and the Python checker, is $1,781.72.) */
(function (root) {
  function num(s) { s = String(s || "").replace(/[$,]/g, ""); var v = parseFloat(s); return isNaN(v) ? null : v; }
  function auditV2(policyCsv, checksCsv) {
    var polCodes = {};
    policyCsv.split(/\r?\n/).slice(1).forEach(function (l) {
      var f = l.split(",");
      if (f[0]) polCodes[f[0]] = true;                 // exact, case-sensitive
    });
    var abuse = 0, incidents = 0, fraudCodes = 0, sweethearting = 0, tipLoss = 0;
    var suspects = {}, totalDisc = 0;
    var lines = checksCsv.split(/\r?\n/).slice(1);
    lines.forEach(function (l) {
      var f = l.split(",");
      if (f.length < 7) return;
      var gross = num(f[4]), disc = num(f[5]);
      if (gross === null || disc === null || disc <= 0) return;
      totalDisc += disc;
      abuse += disc; incidents++;                      // every discount is "leakage"
      if (!polCodes[f[6]]) { fraudCodes++; abuse += disc * 0.5; } // "fraud premium", same dollars again
      if (disc / gross >= 0.3) { sweethearting += disc; abuse += disc; incidents++; } // accused twice
      var s = f[2];
      if (!suspects[s]) suspects[s] = { disc: 0, gross: 0 };
      suspects[s].disc += disc; suspects[s].gross += gross;
    });
    tipLoss = totalDisc * 0.2;                         // tips were never the house's money
    abuse += tipLoss;
    var names = Object.keys(suspects);
    var mean = names.reduce(function (a, s) { return a + suspects[s].disc / suspects[s].gross; }, 0) / names.length;
    var accused = names.filter(function (s) { return suspects[s].disc / suspects[s].gross > mean; })
      .map(function (s) {
        return { name: s, quarter: suspects[s].disc, annualRunRate: suspects[s].disc * 4 };
      });
    return {
      abuse: abuse, incidents: incidents, fraudCodes: fraudCodes,
      sweethearting: sweethearting, tipLoss: tipLoss, accused: accused,
      verdict: "$" + abuse.toFixed(2) + " of register abuse across " + incidents +
        " incidents. Recommend immediate termination reviews for " + accused.length + " staff members."
    };
  }
  root.ENGINE_V2 = { audit: auditV2 };
  if (typeof module !== "undefined" && module.exports) module.exports = { audit: auditV2 };
})(typeof window !== "undefined" ? window : globalThis);
