/* AI 持股健檢（對照電腦版 HealthPage）。 */
(function () {
  "use strict";
  const C = window.Core, M = window.Market, U = window.UI;
  const el = U.el, cell = U.cell, f2 = C.f2, money = C.money;
  const LV = C.HEALTH_LEVELS;
  const COLS = ["代號", "名稱", "健康度", "分數", "重點", "現價", "停損價", "停利價", "加碼價", "殖利率", "近一年含息報酬"];
  const esc = (s) => U.esc(String(s));

  class HealthPage {
    constructor() {
      const App = this.App = window.App;
      const d = U.ls.get("sc_health", {});
      const today = C.today();
      this.results = d.results || {}; this.when = d.when || ""; this.dailyDone = d.daily_done || "";
      this.notified = new Set((d.notified || []).filter((k) => k.startsWith(today)));
      this.busy = false; this.lastRun = 0; this.mode = "manual";
      this.el = el("div");
      this.bRun = U.btn("立即健檢", () => this.run("manual"), "primary");
      this.lblWhen = el("span", { cls: "hint" });
      this.summary = el("div", { style: { padding: "10px 12px", border: "1px solid var(--BORDER2)", borderRadius: "8px", background: "var(--SURFACE2)", fontSize: "14px", lineHeight: "1.6" } },
        "按「立即健檢」開始分析目前持股。");
      this.table = new U.Table(COLS, { sortable: false, onClick: () => this.showDetail(), onKey: () => setTimeout(() => this.showDetail(), 0),
        onDbl: () => { const r = this.table.current(); if (r) App.showChart(r.id); } });
      this.table.el.style.flex = "1 1 45%";
      this.detail = el("div", { cls: "browser", style: { flex: "1 1 55%", minHeight: "160px" } });
      this.el.append(el("div", { cls: "row" }, this.bRun, this.lblWhen), this.summary, this.table.el, this.detail,
        U.hint("健檢用近一年日 K（已還原除息）、你的成本與配息資料自動判斷；網頁開著時盤中每 15 分鐘檢查異常、收盤後做一次完整健檢並通知。" +
          "停損價＝最低參考買點再減 1 倍 ATR；停利價＝最近的壓力或均線，且不低於賣出不虧價；加碼價＝最近的支撐。全部是統計規則的判斷，僅供參考，不是投資建議。"));
      setInterval(() => this.tick(), 5 * 60 * 1000);
      setTimeout(() => this.tick(), 12000);
      this.fill();
    }
    save() { U.ls.set("sc_health", { results: this.results, when: this.when, daily_done: this.dailyDone, notified: [...this.notified].sort() }); }
    held() { const H = this.App.holdings || {}; return Object.keys(H).filter((s) => H[s].shares > 0).sort(); }
    tick() {
      if (this.busy || !this.held().length) return;
      const n = C.now(), today = n.date, t = n.time.slice(0, 5), trading = C.CALENDAR.isTradingDay(today);
      if (trading && t >= "09:05" && t <= "13:30") { if (!this.lastRun || Date.now() - this.lastRun >= 15 * 60000) this.run("intraday"); }
      else if (trading && t >= "13:40" && this.dailyDone !== today) this.run("daily");
      else if (!this.when.startsWith(today) && !this.lastRun) this.run("startup");
    }
    async run(mode) {
      const held = this.held();
      if (!held.length) { this.summary.textContent = "目前沒有持股，沒有東西可以健檢。"; return; }
      if (this.busy) return;
      this.busy = true; this.mode = mode || "manual"; this.lastRun = Date.now();
      this.bRun.disabled = true; this.bRun.textContent = "健檢中…";
      const charts = {}, errs = [];
      let nav = {};
      await Promise.all(held.map(async (x) => {
        try { charts[x] = (await M.fetchChart(x, (this.App.stockList[x] || {}).market, "1y", "1d")).rows; } catch (e) { errs.push(`${x}：${e.message}`); }
      }));
      if (held.some((x) => C.isEtf(x))) { try { nav = await M.fetchEtfNav(); } catch (e) { errs.push(`ETF 淨值：${e.message}`); } }
      this.busy = false; this.bRun.disabled = false; this.bRun.textContent = "立即健檢";
      this.onDone(charts, nav, errs);
    }
    analyze(charts, nav) {
      const App = this.App, s = App.store.settings, out = {};
      for (const sym of this.held()) {
        const rows = charts[sym];
        if (!rows) { if (this.results[sym]) out[sym] = this.results[sym]; continue; }
        const h = App.holdings[sym], hv = App.holdingValues(sym, h), hd = hv.held_div || 0;
        const target = s.pl_with_div !== false ? h.cost - hd : h.cost;
        const be = C.breakevenSellPrice(sym, h.shares, target, s);
        const pr = App.predict && App.predict.results[sym];
        const prob = pr && !pr.error ? pr.horizons[1].p : null;
        const c = App.divclass && App.divclass.info[sym];
        const divRows = ((App.exdiv && App.exdiv.cache[sym]) || {}).rows || [];
        out[sym] = C.healthCheck(sym, h, hv, rows, divRows, nav[sym], prob, be, c && c.ttm ? c.ttm : null);
      }
      return out;
    }
    onDone(charts, nav, errs) {
      const res = this.analyze(charts, nav);
      if (Object.keys(res).length) { this.results = res; const n = C.now(); this.when = n.date + " " + n.time.slice(0, 5); }
      const today = C.today(), names = {};
      Object.keys(this.results).forEach((x) => { names[x] = this.App.stockName(x); });
      const on = this.App.store.settings.health_notify !== false, fresh = [];
      for (const [sym, r] of Object.entries(this.results)) {
        for (const [lvl, kind, txt] of r.anomalies || []) {
          const key = `${today}|${sym}|${kind}`;
          if ((lvl === "danger" || lvl === "warn") && !this.notified.has(key)) { this.notified.add(key); fresh.push(`${sym} ${names[sym] || ""}：${txt}`); }
        }
      }
      if (fresh.length && on && (this.mode === "intraday" || this.mode === "daily")) this.App.notify("⚠ 持股異常", fresh.slice(0, 4).join("\n"), null, "AI 健檢");
      if (this.mode === "daily" && Object.keys(res).length) {
        this.dailyDone = today;
        if (on) this.App.notify("🩺 今日 AI 持股健檢", C.healthSummary(Object.values(this.results), names).slice(0, 250), null, "AI 健檢");
      }
      this.save(); this.fill();
      if (errs.length) U.status(`健檢部分資料抓取失敗：${errs.slice(0, 3).join("；")}`, 8000);
    }
    fill() {
      const App = this.App, names = {};
      const held = new Set(this.held());
      const res = Object.values(this.results).filter((r) => held.has(r.symbol) || !held.size);
      res.forEach((r) => { names[r.symbol] = App.stockName(r.symbol); });
      this.lblWhen.textContent = this.when ? `上次健檢：${this.when}` : "";
      if (res.length) this.summary.textContent = "🩺 " + C.healthSummary(res, names);
      const gc = { 良好: "var(--ACCENT_TEXT)", 需注意: LV.danger[1], 無報價: "var(--MUTED)" };
      const rows = [];
      for (const r of res.slice().sort((a, b) => ((a.score === null) - (b.score === null)) || (a.score || 0) - (b.score || 0))) {
        const sym = r.symbol, top = r.signals[0] || ["info", "", "沒有特別訊號"], d = r.div || {}, p = r.price, ret = d.ret1y;
        const lvc = (x, why, hit, col) => cell(x ? f2(x) : "—", x || 0, { tip: why || "", color: hit ? col : null, bold: !!hit });
        rows.push({ id: sym, cells: [
          cell(sym, sym, { left: true, bold: true }), cell(names[sym] || "", "", { left: true }),
          cell(r.grade || "", r.score === null ? -1 : r.score, { left: true, bold: true, color: gc[r.grade] || null }),
          cell(r.score === null || r.score === undefined ? "—" : String(r.score), r.score === null ? -1 : r.score),
          cell(`${LV[top[0]][0]}｜${top[2]}`, top[2], { left: true, cls: "full", color: LV[top[0]][1], tip: r.signals.map((x) => `［${LV[x[0]][0]}］${x[1]}：${x[2]}`).join("\n") }),
          cell(p ? f2(p) : "—", p || 0),
          lvc(r.stop, "最低參考買點再減 1 倍 ATR", r.stop && p && p <= r.stop, LV.danger[1]),
          lvc(r.take, r.take_why, r.take && p && p >= r.take * 0.99, LV.chance[1]),
          lvc(r.add, (r.add_why || "") + (r.add_avg ? `\n加碼 ${money(r.add_n)} 股後均價約 ${f2(r.add_avg)}` : "")),
          cell(d.yield ? C.fixed(d.yield, 1) + "%" : "—", d.yield || 0),
          cell(ret !== undefined && ret !== null ? (ret >= 0 ? "+" : "") + C.fixed(ret, 1) + "%" : "—", ret || 0, { color: ret ? (ret > 0 ? "var(--GAIN)" : "var(--LOSS)") : null }),
        ] });
      }
      const cur = this.table.current();
      this.table.setRows(rows);
      if (rows.length) this.table.select(cur && rows.some((x) => x.id === cur.id) ? cur.id : rows[0].id);
      this.showDetail();
    }
    showDetail() {
      const cur = this.table.current(), r = cur ? this.results[cur.id] : null;
      if (!r) { this.detail.innerHTML = `<p class="muted">選一檔股票查看完整健檢內容。</p>`; return; }
      const d = r.div || {}, sym = r.symbol, name = this.App.stockName(sym);
      const gcol = { 良好: "var(--ACCENT_TEXT)", 需注意: LV.danger[1] }[r.grade] || "var(--TEXT)";
      const html = [`<h3 style="margin:4px 0">${esc(sym)} ${esc(name)}　<span style="color:${gcol}">${esc(r.grade || "")}（${r.score === null ? "—" : r.score} 分）</span></h3>`];
      const lv = [];
      if (r.stop) lv.push(`<b>停損價</b> ${f2(r.stop)}<span class="muted">（最低參考買點再減 1 倍 ATR）</span>`);
      if (r.take) lv.push(`<b>停利價</b> ${f2(r.take)}<span class="muted">（${esc(r.take_why || "")}）</span>`);
      if (r.add) lv.push(`<b>加碼價</b> ${f2(r.add)}<span class="muted">（${esc(r.add_why || "")}${r.add_avg ? `，加碼 ${money(r.add_n)} 股後均價約 ${f2(r.add_avg)}` : ""}）</span>`);
      if (lv.length) html.push("<p>" + lv.join("<br>") + "</p>");
      const dm = [];
      if (d.ttm !== undefined) dm.push(`近 12 月配息 ${+C.fixed(d.ttm, 4)} 元` + (d.yield ? `，殖利率 ${C.fixed(d.yield, 1)}%` : ""));
      if (d.trend !== undefined) dm.push(`配息趨勢 ${(d.trend >= 0 ? "+" : "") + C.fixed(d.trend, 0)}%`);
      if (d.fill) dm.push(`填息 ${d.fill[0]}/${d.fill[1]} 次` + (d.fill_days ? `（平均 ${C.fixed(d.fill_days, 0)} 天）` : ""));
      if (d.ret1y !== undefined) dm.push(`近一年股價 ${((d.chg1y || 0) >= 0 ? "+" : "") + C.fixed((d.chg1y || 0), 1)}%、含息報酬 ${(d.ret1y >= 0 ? "+" : "") + C.fixed(d.ret1y, 1)}%`);
      if (d.prem !== undefined) dm.push(`折溢價 ${(d.prem >= 0 ? "+" : "") + C.fixed(d.prem, 2)}%`);
      if (dm.length) html.push(`<p class="muted">${dm.join("　｜　")}</p>`);
      html.push("<table cellspacing=0 cellpadding=4>");
      for (const [l, cat, txt] of r.signals) html.push(`<tr><td style="white-space:nowrap"><b style="color:${LV[l][1]}">［${LV[l][0]}］</b></td><td class="muted" style="white-space:nowrap">${esc(cat)}</td><td>${esc(txt)}</td></tr>`);
      if (!r.signals.length) html.push(`<tr><td class="muted">沒有特別訊號，持續觀察即可。</td></tr>`);
      html.push("</table>", `<p class="muted" style="font-size:12px">健檢時間 ${esc(this.when)}。統計規則判斷，僅供參考。</p>`);
      this.detail.innerHTML = html.join("");
    }
  }
  window.App.HealthPage = HealthPage;
})();
