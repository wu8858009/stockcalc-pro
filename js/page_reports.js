/* 股利報表、資產走勢（對照電腦版 DivReportPage、AssetPage、MiniChart）。 */
(function () {
  "use strict";
  const C = window.Core, M = window.Market, U = window.UI;
  const el = U.el, cell = U.cell, money = C.money, signed = C.signed;
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue("--" + n).trim();
  const pf = (x, d) => (x >= 0 ? "+" : "") + C.fixed(x, d);

  function shortMoney(v) {
    const a = Math.abs(v);
    if (a >= 1e8) return C.fixed(v / 1e8, 1) + "億";
    if (a >= 1e4) return (C.fixed(v / 1e4, 1) + "萬").replace(".0萬", "萬");
    return money(v);
  }

  // ---------- 簡單長條／折線圖（canvas） ----------
  class MiniChart {
    constructor(height) {
      this.h = height || 240;
      this.canvas = el("canvas");
      this.tipEl = el("div", { cls: "chartTip hidden", style: { position: "absolute", pointerEvents: "none", zIndex: "5", whiteSpace: "pre", fontSize: "12px",
        background: "var(--SURFACE2)", border: "1px solid var(--BORDER2)", borderRadius: "6px", padding: "6px 8px" } });
      this.el = el("div", { style: { position: "relative", height: this.h + "px", flex: "none" } }, this.canvas, this.tipEl);
      this.labels = []; this.bars = []; this.lines = []; this.tip = null; this.hover = null; this.zero = false;
      const move = (x, y) => this.move(x, y);
      this.canvas.addEventListener("mousemove", (e) => move(e.offsetX, e.offsetY));
      this.canvas.addEventListener("mouseleave", () => { this.hover = null; this.tipEl.classList.add("hidden"); this.draw(); });
      this.canvas.addEventListener("touchstart", (e) => { const r = this.canvas.getBoundingClientRect(), t = e.touches[0]; if (t) move(t.clientX - r.left, t.clientY - r.top); }, { passive: true });
      this.canvas.addEventListener("touchmove", (e) => { const r = this.canvas.getBoundingClientRect(), t = e.touches[0]; if (t) move(t.clientX - r.left, t.clientY - r.top); }, { passive: true });
      new ResizeObserver(() => this.draw()).observe(this.el);
    }
    setData(labels, bars, lines, tip, zero) { this.labels = labels || []; this.bars = bars || []; this.lines = lines || []; this.tip = tip || null; this.zero = !!zero; this.hover = null; this.tipEl.classList.add("hidden"); this.draw(); }
    range() {
      let vals = [0];
      const n = this.labels.length;
      if (this.bars.length) for (let i = 0; i < n; i++) {
        vals.push(this.bars.reduce((a, b) => a + (b[2][i] > 0 ? b[2][i] : 0), 0), this.bars.reduce((a, b) => a + (b[2][i] < 0 ? b[2][i] : 0), 0));
      }
      this.lines.forEach((ln) => ln[2].forEach((v) => { if (v !== null) vals.push(v); }));
      let lo = Math.min(...vals), hi = Math.max(...vals);
      if (!this.bars.length && !this.zero && this.lines.length) {
        const lv = []; this.lines.forEach((ln) => ln[2].forEach((v) => { if (v !== null) lv.push(v); }));
        if (lv.length) { lo = Math.min(...lv); hi = Math.max(...lv); const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1; lo -= pad; hi += pad; }
      }
      if (hi === lo) hi = lo + 1;
      const span = hi - lo;
      let step = Math.pow(10, Math.floor(Math.log10(span / 4)));
      for (const m of [1, 2, 2.5, 5, 10]) if (span / (step * m) <= 5) { step *= m; break; }
      return [Math.floor(lo / step) * step, Math.ceil(hi / step) * step, step];
    }
    geom() { const w = this.el.clientWidth; return [56, 22, w - 8, this.h - 22]; }
    draw() {
      const w = this.el.clientWidth, H = this.h, dpr = window.devicePixelRatio || 1;
      if (!w) return;
      this.canvas.width = w * dpr; this.canvas.height = H * dpr; this.canvas.style.width = w + "px"; this.canvas.style.height = H + "px";
      const g = this.canvas.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, H);
      const n = this.labels.length, [L, T, R, B] = this.geom();
      g.font = "11px " + getComputedStyle(document.body).fontFamily;
      if (!n || R - L < 40) { g.fillStyle = css("MUTED"); g.textAlign = "center"; g.fillText("沒有資料", w / 2, H / 2); return; }
      const [lo, hi, step] = this.range(), y = (v) => B - (v - lo) / (hi - lo) * (B - T);
      g.textAlign = "right"; g.textBaseline = "middle";
      for (let v = lo; v <= hi + step / 2; v += step) {
        const yy = y(v);
        g.strokeStyle = css("GRID"); g.lineWidth = 1; g.beginPath(); g.moveTo(L, yy); g.lineTo(R, yy); g.stroke();
        g.fillStyle = css("MUTED"); g.fillText(shortMoney(v), L - 6, yy);
      }
      if (lo < 0 && hi > 0) { g.strokeStyle = css("BORDER2"); g.lineWidth = 1.2; g.beginPath(); g.moveTo(L, y(0)); g.lineTo(R, y(0)); g.stroke(); }
      const cw = (R - L) / n;
      if (this.hover !== null) { g.fillStyle = "rgba(255,255,255,0.06)"; g.fillRect(L + this.hover * cw, T, cw, B - T); }
      for (let i = 0; i < n; i++) {
        let pos = 0, neg = 0;
        const bw = Math.max(2, Math.min(cw * 0.62, 46)), x0 = L + i * cw + (cw - bw) / 2;
        for (const [, col, vals] of this.bars) {
          const v = vals[i]; if (!v) continue;
          g.fillStyle = col;
          if (v > 0) { g.fillRect(x0, y(pos + v), bw, y(pos) - y(pos + v)); pos += v; }
          else { g.fillRect(x0, y(neg), bw, y(neg + v) - y(neg)); neg += v; }
        }
      }
      for (const [, col, vals, dashed] of this.lines) {
        g.strokeStyle = col; g.lineWidth = dashed ? 1.6 : 2; g.setLineDash(dashed ? [5, 4] : []);
        g.beginPath(); let started = false;
        vals.forEach((v, i) => { if (v === null) { started = false; return; } const px = L + (i + 0.5) * cw, py = y(v); if (started) g.lineTo(px, py); else { g.moveTo(px, py); started = true; } });
        g.stroke(); g.setLineDash([]);
      }
      g.fillStyle = css("MUTED"); g.textAlign = "center"; g.textBaseline = "top";
      const every = Math.max(1, Math.ceil(n / Math.max(1, (R - L) / 56)));
      for (let i = 0; i < n; i += every) g.fillText(this.labels[i], L + i * cw + cw / 2, B + 5);
      const items = (this.bars.length <= 8 ? this.bars.map((b) => [b[0], b[1], false]) : []).concat(this.lines.map((l) => [l[0], l[1], true]));
      let x = L + 4; g.textAlign = "left"; g.textBaseline = "middle";
      for (const [name, col, isLine] of items) {
        if (isLine) { g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); g.moveTo(x, 9); g.lineTo(x + 14, 9); g.stroke(); } else { g.fillStyle = col; g.fillRect(x, 4, 10, 10); }
        g.fillStyle = css("TEXT"); g.fillText(name, x + 18, 9); x += 26 + g.measureText(name).width;
      }
    }
    move(px, py) {
      const n = this.labels.length, [L, , R] = this.geom();
      if (!n) return;
      let i = Math.floor((px - L) / ((R - L) / n)); if (i < 0 || i >= n) i = null;
      if (i !== this.hover) { this.hover = i; this.draw(); }
      if (i === null || !this.tip) { this.tipEl.classList.add("hidden"); return; }
      this.tipEl.textContent = this.tip(i); this.tipEl.classList.remove("hidden");
      const w = this.el.clientWidth, tw = this.tipEl.offsetWidth;
      this.tipEl.style.left = Math.min(Math.max(0, px + 12), Math.max(0, w - tw - 4)) + "px"; this.tipEl.style.top = Math.max(0, py - 10) + "px";
    }
  }

  // ---------- 股利報表 ----------
  class DivReportPage {
    constructor() {
      const App = this.App = window.App;
      this.el = el("div");
      this.year = el("select", { onchange: () => this.fill() });
      this.mode = el("select", { onchange: () => this.fill() }, el("option", { value: "0" }, "月報（選定年份每月）"), el("option", { value: "1" }, "年報（每年合計）"));
      this.cYear = new U.Card("全年股利"); this.cYtd = new U.Card("今年至今 vs 去年同期"); this.cAvg = new U.Card("每月平均"); this.cTtm = new U.Card("近 12 月股利");
      this.chart = new MiniChart(250);
      this.tPeriod = new U.Table(["期間", "股利", "筆數", "去年同期", "成長"], { sortable: false });
      this.tSym = new U.Table(["代號", "名稱", "次數", "股利", "佔比"]);
      this.bTax = U.btn("報稅匯出…", () => this.exportTax(), "", "把選定年度的股利所得（股利總額、二代健保）、可抵減稅額估算與交易手續費／證交稅匯出成 CSV（Excel 可開）");
      this.el.append(el("div", { cls: "row" }, U.label("年份"), this.year, this.mode, el("span", { style: { flex: "1" } }), this.bTax),
        el("div", { cls: "cards" }, this.cYear.el, this.cYtd.el, this.cAvg.el, this.cTtm.el), this.chart.el,
        el("div", { cls: "row", style: { alignItems: "stretch", flex: "1", minHeight: "200px", flexWrap: "wrap" } },
          el("div", { style: { flex: "3 1 320px", display: "flex", minHeight: "200px" } }, this.tPeriod.el), el("div", { style: { flex: "2 1 280px", display: "flex", minHeight: "200px" } }, this.tSym.el)),
        U.hint("依「股利紀錄」的發放日與實領金額（已扣二代健保與匯費）統計。殖利率＝近 12 月股利 ÷ 目前持有成本。"));
      [this.tPeriod.el, this.tSym.el].forEach((t) => { t.style.flex = "1"; });
    }
    onShow() { this.refresh(); }
    exportTax() {
      const App = this.App, st = App.store, yr = +(this.year.value || new Date().getFullYear());
      const rep = C.taxReport(st.transactions, st.dividends, App.exdiv ? App.exdiv.cache : {}, st.settings, yr);
      const names = {}; rep.rows.forEach((e) => { names[e.sym] = App.stockName(e.sym); });
      const csv = C.taxCsvRows(rep, names).map((r) => r.map((x) => { const s = String(x); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(",")).join("\r\n");
      const a = el("a", { href: URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" })), download: `${yr}年度股票報稅資料.csv` });
      a.click();
      U.info(`已匯出 ${yr} 年度報稅資料（CSV）。\n\n股利所得總額 ${C.money(rep.gross)} 元（${rep.rows.length} 筆）\n合併計稅可抵減稅額約 ${C.money(rep.credit)} 元；分開計稅（28%）約 ${C.money(rep.separate)} 元\n`
        + `已扣二代健保 ${C.money(rep.nhi)} 元；證交稅 ${C.money(rep.sell_tax)} 元、手續費 ${C.money(rep.buy_fee + rep.sell_fee)} 元\n\n股利依除息日前一天持股計算；實際申報以國稅局所得資料／扣繳憑單為準。`);
    }
    refresh() {
      const years = [...new Set(this.App.store.dividends.map((d) => d.date.slice(0, 4)).concat([C.today().slice(0, 4)]))].sort().reverse();
      const cur = this.year.value || C.today().slice(0, 4);
      this.year.innerHTML = ""; years.forEach((y) => this.year.append(el("option", { value: y }, y)));
      this.year.value = years.includes(cur) ? cur : years[0];
      this.fill();
    }
    fill() {
      if (!this.year.value) return;
      const App = this.App, yr = +this.year.value, rep = C.dividendReport(App.store.dividends, yr);
      const syms = [...new Set(rep.months.flatMap((m) => Object.keys(m.by)).concat(rep.years.flatMap((y) => Object.keys(y.by))))].sort();
      const col = {}, names = {}; syms.forEach((s, i) => { col[s] = C.SERIES_COLORS[i % C.SERIES_COLORS.length]; names[s] = App.stockName(s); });
      const cost = Object.values(App.holdings || {}).filter((h) => h.shares > 0).reduce((a, h) => a + h.cost, 0);
      const t = C.today(), thisYear = yr === +t.slice(0, 4), monthsDone = thisYear ? +t.slice(5, 7) : 12;
      const gc = (g) => (g ? (g > 0 ? "var(--GAIN)" : "var(--LOSS)") : null);
      this.cYear.set(`${money(rep.year_total)} 元`, null, `${yr} 年共 ${rep.n} 筆`);
      if (thisYear) { const g = rep.prev_ytd ? (rep.ytd / rep.prev_ytd - 1) * 100 : null; this.cYtd.set(`${money(rep.ytd)} 元`, gc(g), `去年同期 ${money(rep.prev_ytd)} 元` + (g !== null ? `（${pf(g, 1)}%）` : "")); }
      else { const g = rep.prev_total ? (rep.year_total / rep.prev_total - 1) * 100 : null; this.cYtd.set(`${money(rep.year_total)} 元`, null, `前一年 ${money(rep.prev_total)} 元` + (g !== null ? `（${pf(g, 1)}%）` : "")); }
      this.cAvg.set(`${money(rep.year_total / Math.max(1, monthsDone))} 元`, null, `以 ${monthsDone} 個月計`);
      this.cTtm.set(`${money(rep.ttm)} 元`, null, cost ? `殖利率 ${C.fixed(rep.ttm / cost * 100, 2)}%（÷ 持有成本 ${money(cost)}）` : "");
      const fmtBy = (by) => Object.entries(by).sort((a, b) => b[1] - a[1]).map(([s, a]) => `${s} ${names[s] || ""}：${money(a)} 元`).join("\n");
      const rows = [], growth = (g) => cell(g !== null ? pf(g, 0) + "%" : "—", g !== null ? g : -999, { color: gc(g) });
      if (this.mode.value === "0") {
        const ms = rep.months;
        this.chart.setData(ms.map((m) => m.m + "月"), syms.filter((s) => ms.some((m) => m.by[s])).map((s) => [s, col[s], ms.map((m) => m.by[s] || 0)]),
          [[`${yr - 1} 年`, css("MUTED"), ms.map((m) => m.prev), true]],
          (i) => `${yr} 年 ${i + 1} 月：${money(ms[i].total)} 元（去年 ${money(ms[i].prev)} 元）` + (Object.keys(ms[i].by).length ? "\n" + fmtBy(ms[i].by) : ""));
        for (const m of ms) {
          const g = m.prev ? (m.total / m.prev - 1) * 100 : null;
          rows.push({ id: "m" + m.m, cells: [cell(`${yr}-${String(m.m).padStart(2, "0")}`, m.m, { left: true, tip: fmtBy(m.by) }), cell(money(m.total), m.total, { color: m.total ? "var(--GAIN)" : null, bold: !!m.total }),
            cell(String(m.n), m.n), cell(money(m.prev), m.prev), growth(g)] });
        }
      } else {
        const ys = rep.years, ysyms = syms.filter((s) => ys.some((y) => y.by[s]));
        this.chart.setData(ys.map((y) => String(y.y)), ysyms.map((s) => [s, col[s], ys.map((y) => y.by[s] || 0)]), [],
          (i) => `${ys[i].y} 年：${money(ys[i].total)} 元（${ys[i].n} 筆）\n` + fmtBy(ys[i].by));
        let prev = null;
        for (const y of ys) {
          const g = prev ? (y.total / prev - 1) * 100 : null;
          rows.push({ id: "y" + y.y, cells: [cell(String(y.y), y.y, { left: true, tip: fmtBy(y.by) }), cell(money(y.total), y.total, { color: "var(--GAIN)", bold: true }), cell(String(y.n), y.n),
            cell(prev ? money(prev) : "—", prev || 0), growth(g)] });
          prev = y.total;
        }
      }
      this.tPeriod.setRows(rows);
      const tot = rep.year_total || 1;
      this.tSym.setRows(Object.entries(rep.by_sym).sort((a, b) => b[1][1] - a[1][1]).map(([s, [n, amt]]) => ({ id: s, cells: [
        cell(s, s, { left: true, bold: true, color: col[s] }), cell(names[s] || "", "", { left: true }), cell(String(n), n), cell(money(amt), amt), cell(C.fixed(amt / tot * 100, 1) + "%", amt / tot)] })));
    }
  }

  // ---------- 資產走勢 ----------
  const RANGES = [["3 個月", 92], ["6 個月", 183], ["1 年", 366], ["3 年", 1096], ["全部", 0]];
  class AssetPage {
    constructor() {
      const App = this.App = window.App;
      const d = U.ls.get("sc_asset", {});
      this.closes = d.v === 2 ? d.closes || {} : {}; this.fetched = d.v === 2 ? d.fetched || "" : ""; this.series = []; this.busy = false;
      this.el = el("div");
      this.rng = el("select", { onchange: () => this.fill() }, ...RANGES.map(([t], i) => el("option", { value: String(i) }, t)));
      this.rng.value = "2";
      this.bRef = U.btn("重新下載股價", () => this.load(true));
      this.lbl = el("span", { cls: "hint" });
      this.cards = ["目前市值", "投入成本", "總損益（含已實現、股利）", "區間總損益變化", "區間最高總損益", "區間最大回檔"].map((t) => new U.Card(t));
      this.chMv = new MiniChart(240); this.chPnl = new MiniChart(170);
      this.el.append(el("div", { cls: "row" }, U.label("區間"), this.rng, this.bRef, this.lbl), el("div", { cls: "cards" }, ...this.cards.map((c) => c.el)),
        this.chMv.el, this.chPnl.el,
        U.hint("用你的交易紀錄與每天收盤價重建：市值＝當天持股 × 收盤；投入成本＝當天持股的付出成本（先進先出）；總損益＝市值 − 投入成本 ＋ 累計已實現損益 ＋ 累計股利紀錄（未扣賣出手續費與證交稅）。最大回檔＝總損益從高點回落最多的金額。收盤價來自 Yahoo（已把分割、配股的調整還原），今天用即時價。"));
    }
    onShow() { this.load(false); }
    symbols() { return [...new Set(this.App.store.transactions.map((t) => t.symbol))].sort(); }
    async load(force) {
      const today = C.today(), need = this.symbols().filter((s) => force || !this.closes[s] || !this.fetched.startsWith(today));
      if (!need.length || this.busy) { this.fill(); return; }
      this.busy = true; this.bRef.disabled = true; this.lbl.textContent = `下載 ${need.length} 檔歷史股價…`;
      const errs = []; let got = 0;
      await Promise.all(need.map(async (s) => {
        try { this.closes[s] = await M.fetchRawCloses(s, (this.App.stockList[s] || {}).market); got++; } catch (e) { errs.push(`${s}：${e.message}`); }
      }));
      this.busy = false; this.bRef.disabled = false;
      if (got) { const n = C.now(); this.fetched = n.date + "T" + n.time; try { U.ls.set("sc_asset", { v: 2, closes: this.closes, fetched: this.fetched }); } catch (_e) { /* 空間不足就不存 */ } }
      this.lbl.textContent = errs.length ? `部分股價下載失敗：${errs.slice(0, 3).join("；")}` : "";
      this.fill();
    }
    fill() {
      const st = this.App.store, live = {};
      Object.entries(st.prices || {}).forEach(([s, q]) => { if (q && q.price) live[s] = q.price; });
      this.series = C.assetSeries(st.transactions, st.dividends, this.closes, live);
      const days = RANGES[+this.rng.value][1];
      let ser = this.series;
      if (days && ser.length) { const cut = C.addDays(C.today(), -days); ser = ser.filter((x) => x[0] >= cut); if (!ser.length) ser = this.series.slice(-1); }
      if (!ser.length) { this.chMv.setData([]); this.chPnl.setData([]); if (!this.busy) this.lbl.textContent = "還沒有交易紀錄或股價資料"; return; }
      const s = C.seriesStats(ser), col = (v) => (v > 0 ? "var(--GAIN)" : v < 0 ? "var(--LOSS)" : null);
      const [cMv, cCost, cPnl, cChg, cPeak, cDd] = this.cards;
      cMv.set(money(s.mv), null, ser[ser.length - 1][0]);
      cCost.set(money(s.cost), null, "目前持股付出成本");
      cPnl.set(signed(s.pnl), col(s.pnl), s.cost ? `報酬率 ${pf(s.pnl / s.cost * 100, 2)}%` : "");
      cChg.set(signed(s.chg), col(s.chg), `從 ${s.first} 起`);
      cPeak.set(signed(s.peak), col(s.peak), s.peak_day);
      cDd.set(s.dd ? "-" + money(s.dd) : "0", s.dd ? "var(--LOSS)" : null, s.dd ? `低點 ${s.dd_day}` : "沒有回檔");
      const labels = ser.map((x) => x[0].slice(2).replace(/-/g, "/"));
      const tip = (i) => `${ser[i][0]}\n市值 ${money(ser[i][1])}\n投入成本 ${money(ser[i][2])}\n未實現 ${signed(ser[i][1] - ser[i][2])}\n總損益 ${signed(ser[i][3])}`;
      this.chMv.setData(labels, [], [["市值", css("ACCENT"), ser.map((x) => x[1]), false], ["投入成本", css("MUTED"), ser.map((x) => x[2]), true]], tip);
      this.chPnl.setData(labels, [], [["總損益", ser[ser.length - 1][3] >= 0 ? css("GAIN") : css("LOSS"), ser.map((x) => x[3]), false]], tip, true);
    }
  }
  window.App.DivReportPage = DivReportPage;
  window.App.AssetPage = AssetPage;
})();
