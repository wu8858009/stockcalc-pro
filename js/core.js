/* 股票計算與持股 — 計算核心（逐行對照電腦版 stock_app.py，結果需一致；改邏輯時兩邊都要改）。
   日期一律用 "YYYY-MM-DD" 字串；「現在」以台灣時間為準。 */
(function (root) {
  "use strict";
  const FEE_RATE = 0.001425;
  const NHI_RATE = 0.0211, NHI_THRESHOLD = 20000;
  const WEEKDAYS = "一二三四五六日";
  const FREQ_ORDER = ["月配", "雙月配", "季配", "半年配", "年配", "不定期", "不配息"];
  const DEFAULT_SETTINGS = {
    fee_discount: 10.0, min_fee: 20, min_fee_odd: 20, auto_refresh: true, refresh_sec: 30, only_trading_hours: true,
    unreal_deduct_cost: true, notify_popup: true, order_enabled: false, order_max_amount: 100000, order_auto_import: true,
    est_fee_mode: "broker", show_closed: false, pl_with_div: true, div_fee: 10, div_nhi: true,
    div_auto_record: true, div_auto_skip: [], health_notify: true, exdiv_notify: true, exdiv_notify_days: 3,
  };

  // ---------- Python 相容的數字處理 ----------
  const trunc = Math.trunc;
  function pyRound(x, d) {            // Python round()：剛好一半時取偶數（只在二進位剛好是 .5 時才會發生）
    d = d || 0;
    const m = Math.pow(10, d), y = x * m, f = Math.floor(y), diff = y - f;
    let r;
    if (diff === 0.5) r = f % 2 === 0 ? f : f + 1;
    else r = Math.round(y);
    return d ? r / m : r;
  }
  function fixed(x, d) {              // 等同 Python f"{x:.{d}f}"（剛好一半取偶數）
    const m = Math.pow(10, d), y = Math.abs(x) * m;
    let s;
    if (y % 1 === 0.5) { const f = Math.floor(y), r = f % 2 === 0 ? f : f + 1; s = (r / m).toFixed(d); }
    else s = Math.abs(x).toFixed(d);
    return (x < 0 || Object.is(x, -0) ? "-" : "") + s;            // Python 會留下「-0」
  }
  function commas(s) {
    const neg = s[0] === "-", body = neg ? s.slice(1) : s, i = body.indexOf(".");
    const intp = i < 0 ? body : body.slice(0, i), frac = i < 0 ? "" : body.slice(i);
    return (neg ? "-" : "") + intp.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + frac;
  }
  const money = (x, d) => commas(fixed(Number(x) || 0, d || 0));
  const signed = (x, d) => { const s = money(x, d); return s[0] === "-" ? s : "+" + s; };
  const f2 = (x) => money(x, 2);
  function fnum(v) {
    if (v === null || v === undefined) return null;
    const x = parseFloat(String(v).replace(/,/g, "").trim());
    return isFinite(x) && x > 0 && /^\s*[-+]?[\d,]*\.?\d+(e[-+]?\d+)?\s*$/i.test(String(v)) ? x : null;
  }
  function fnumSigned(v) {
    const x = parseFloat(String(v).replace(/,/g, "").trim());
    return isFinite(x) ? x : null;
  }

  // ---------- 日期（台灣時間）----------
  function twNow() {
    const t = new Date(Date.now() + 8 * 3600000);
    const p = (n) => String(n).padStart(2, "0");
    return {
      date: t.getUTCFullYear() + "-" + p(t.getUTCMonth() + 1) + "-" + p(t.getUTCDate()),
      hh: t.getUTCHours(), mm: t.getUTCMinutes(), ss: t.getUTCSeconds(),
      time: p(t.getUTCHours()) + ":" + p(t.getUTCMinutes()) + ":" + p(t.getUTCSeconds()),
      minutes: t.getUTCHours() * 60 + t.getUTCMinutes() + t.getUTCSeconds() / 60,
      weekday: (t.getUTCDay() + 6) % 7, ms: Date.now(),
    };
  }
  const NOW = { fn: twNow };            // 測試時可換成固定時間
  const now = () => NOW.fn();
  const today = () => now().date;
  const hm = (h, m) => h * 60 + m;
  function dayNum(iso) { return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000; }
  function isoOf(n) { return new Date(n * 86400000).toISOString().slice(0, 10); }
  const addDays = (iso, k) => isoOf(dayNum(iso) + k);
  const weekday = (iso) => (new Date(dayNum(iso) * 86400000).getUTCDay() + 6) % 7;
  const daysBetween = (a, b) => dayNum(b) - dayNum(a);
  function monthDays(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function shortDay(iso) { return (+iso.slice(5, 7)) + "/" + (+iso.slice(8, 10)) + "（" + WEEKDAYS[weekday(iso)] + "）"; }
  function tsToTw(ts) {               // Unix 秒 → {date, time, stamp}
    const t = new Date(ts * 1000 + 8 * 3600000), p = (n) => String(n).padStart(2, "0");
    const date = t.getUTCFullYear() + "-" + p(t.getUTCMonth() + 1) + "-" + p(t.getUTCDate());
    return { date, time: p(t.getUTCHours()) + ":" + p(t.getUTCMinutes()) + ":" + p(t.getUTCSeconds()), hh: t.getUTCHours(), mi: t.getUTCMinutes() };
  }

  // ---------- 手續費、稅 ----------
  const isEtf = (s) => String(s).startsWith("00");
  const isBondEtf = (s) => isEtf(s) && String(s).toUpperCase().endsWith("B");
  function sellTaxRate(symbol, onDate) {
    const d = onDate || today();
    if (isBondEtf(symbol) && d <= "2026-12-31") return 0.0;
    return isEtf(symbol) ? 0.001 : 0.003;
  }
  function calcFee(amount, shares, s) {
    if (amount <= 0) return 0;
    const fee = trunc(amount * FEE_RATE * s.fee_discount / 10 + 1e-9);
    const minimum = shares % 1000 === 0 ? s.min_fee : s.min_fee_odd;
    return Math.max(fee, trunc(minimum));
  }
  const tradeAmount = (t) => trunc(t.shares * t.price + 1e-9);
  const calcTax = (amount, rate) => (amount > 0 ? trunc(amount * rate + 1e-9) : 0);
  function tickSize(price, etf) {
    if (etf) return price < 50 ? 0.01 : 0.05;
    for (const [limit, tick] of [[10, 0.01], [50, 0.05], [100, 0.1], [500, 0.5], [1000, 1.0]]) if (price < limit) return tick;
    return 5.0;
  }
  function sellNowEstimate(symbol, shares, price, s) {
    const rate = sellTaxRate(symbol), orders = [];
    for (const q of [Math.floor(shares / 1000) * 1000, shares % 1000]) {
      if (q) {
        const amt = trunc(q * price + 1e-9);
        orders.push({ shares: q, amount: amt, fee: calcFee(amt, q, s), tax: calcTax(amt, rate) });
      }
    }
    const amount = orders.reduce((a, o) => a + o.amount, 0), fee = orders.reduce((a, o) => a + o.fee, 0), tax = orders.reduce((a, o) => a + o.tax, 0);
    return { orders, amount, fee, tax, net: amount - fee - tax, tax_rate: rate };
  }
  // 賣出不虧價（同電腦版 breakeven_sell_price）
  function breakevenSellPrice(symbol, shares, target, s) {
    if (shares <= 0 || target <= 0) return null;
    const etf = isEtf(symbol), rate = sellTaxRate(symbol);
    const ok = (x) => sellNowEstimate(symbol, shares, x, s).net >= target - 1e-9;
    let p = Math.max(0.01, target / shares / (1 - FEE_RATE * s.fee_discount / 10 - rate));
    const t = tickSize(p, etf);
    p = pyRound(trunc(p / t + 1e-9) * t, 2);
    for (let i = 0; i < 100000; i++) {
      if (!ok(p)) break;
      const q = pyRound(p - tickSize(p - 1e-6, etf), 2);
      if (q <= 0 || !ok(q)) return p;
      p = q;
    }
    for (let i = 0; i < 100000; i++) {
      p = pyRound(p + tickSize(p, etf), 2);
      if (ok(p)) return p;
    }
    return null;
  }
  function trialSell(transactions, dividends, symbol, shares, price, s) {
    const est = sellNowEstimate(symbol, shares, price, s);
    const fake = { id: "__trial__", date: "9999-12-31", symbol, name: "", type: "sell", shares, price, fee: est.fee, tax: est.tax };
    const r = computePortfolio(transactions.concat([fake]), dividends);
    const hit = r.realized.find((x) => x.id === "__trial__");
    const cost = hit ? hit.cost : 0.0, left = r.holdings[symbol] || {};
    const profit = est.net - cost;
    return { est, cost, profit, pct: cost ? profit / cost * 100 : 0.0, left_shares: left.shares || 0, left_cost: left.cost || 0.0 };
  }
  function priceForReturn(buyPrice, shares, etf, taxRate, s, targetPct) {
    targetPct = targetPct || 0;
    if (buyPrice <= 0 || shares <= 0) return null;
    const buyAmt = buyPrice * shares, cost = buyAmt + calcFee(buyAmt, shares, s), target = cost * (1 + targetPct / 100);
    const est = target / shares / (1 - FEE_RATE * s.fee_discount / 10 - taxRate);
    let p = Math.max(0.01, est * 0.98);
    const t = tickSize(p, etf);
    p = pyRound(trunc(p / t) * t, 2);
    for (let i = 0; i < 200000; i++) {
      const amt = p * shares, net = amt - calcFee(amt, shares, s) - calcTax(amt, taxRate);
      if (net >= target - 1e-9) return p;
      p = pyRound(p + tickSize(p, etf), 2);
    }
    return null;
  }

  // ---------- 持股（先進先出）----------
  function computePortfolio(transactions, dividends) {
    const events = [];
    transactions.forEach((t, i) => events.push([t.date, t.type === "buy" ? 0 : 2, i, "tx", t]));
    dividends.forEach((d, i) => events.push([d.date, 1, i, "div", d]));
    events.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1] || a[2] - b[2]));
    const holdings = {}, realized = [], errors = [], lots = {};
    const get = (sym, name) => {
      let h = holdings[sym];
      if (!h) h = holdings[sym] = { name, shares: 0, cost: 0.0, realized: 0.0, div_cash: 0.0, buy_total: 0.0, sell_total: 0.0 };
      if (name) h.name = name;
      return h;
    };
    for (const [, , , kind, rec] of events) {
      const h = get(rec.symbol, rec.name || "");
      if (kind === "div") {
        h.div_cash += Number(rec.cash || 0) || 0;
        const extra = trunc(Number(rec.stock_shares || 0) || 0);
        if (extra) { h.shares += extra; (lots[rec.symbol] = lots[rec.symbol] || []).push([extra, 0.0]); }
        continue;
      }
      const amt = tradeAmount(rec);
      if (rec.type === "buy") {
        h.shares += rec.shares;
        h.cost += amt + rec.fee;
        (lots[rec.symbol] = lots[rec.symbol] || []).push([rec.shares, amt + rec.fee]);
        h.buy_total += amt + rec.fee;
      } else {
        let sold = rec.shares;
        if (sold > h.shares) {
          errors.push({ id: rec.id, symbol: rec.symbol, date: rec.date, msg: `${rec.date} 賣出 ${money(sold)} 股，但當時只持有 ${money(h.shares)} 股` });
          sold = h.shares;
        }
        const q = (lots[rec.symbol] = lots[rec.symbol] || []);
        let costPart = 0.0, left = sold;
        while (left > 0 && q.length) {
          const [n, c] = q[0];
          if (n <= left) { costPart += c; left -= n; q.shift(); }
          else {
            const keep = Math.ceil(c * (n - left) / n - 1e-9);
            costPart += c - keep;
            q[0] = [n - left, keep];
            left = 0;
          }
        }
        const avg = sold ? costPart / sold : 0.0;
        const ratio = rec.shares ? sold / rec.shares : 0;
        const proceeds = (amt - rec.fee - rec.tax) * ratio, profit = proceeds - costPart;
        h.shares -= sold;
        h.cost = q.reduce((a, x) => a + x[1], 0);
        if (h.shares === 0) h.cost = 0.0;
        h.realized += profit;
        h.sell_total += proceeds;
        realized.push({ id: rec.id, date: rec.date, symbol: rec.symbol, name: h.name, shares: sold, price: rec.price, avg, cost: costPart,
          proceeds, profit, pct: costPart ? profit / costPart * 100 : 0.0 });
      }
    }
    return { holdings, realized, errors };
  }
  function sharesBefore(transactions, dividends, symbol, exIso) {
    const txs = transactions.filter((t) => t.symbol === symbol && t.date < exIso);
    const divs = dividends.filter((d) => d.symbol === symbol && d.date < exIso);
    return ((computePortfolio(txs, divs).holdings[symbol]) || {}).shares || 0;
  }
  function fifoLots(transactions, symbol) {
    const lots = [];
    const list = transactions.filter((t) => t.symbol === symbol).map((t, i) => [t, i]);
    list.sort((a, b) => (a[0].date < b[0].date ? -1 : a[0].date > b[0].date ? 1 : (a[0].type === "sell") - (b[0].type === "sell") || a[1] - b[1]));
    for (const [t] of list) {
      if (t.type === "buy") lots.push([t.date, t.shares]);
      else {
        let left = t.shares;
        while (left && lots.length) {
          const k = Math.min(left, lots[0][1]);
          lots[0][1] -= k; left -= k;
          if (lots[0][1] === 0) lots.shift();
        }
      }
    }
    return lots.filter((x) => x[1] > 0);
  }
  const DIV_TALLY_START = "2026-04-21";
  function heldPeriodDividends(transactions, dividends, symbol, divRows, settings, todayIso) {
    todayIso = todayIso || today();
    const since = DIV_TALLY_START;      // 元大「配息總額」從固定日期起累加（同電腦版 DIV_TALLY_START）
    const lots = fifoLots(transactions, symbol);
    if (!lots.length || !divRows || !divRows.length) return [0.0, 0];
    const first = lots[0][0];
    let total = 0, n = 0;
    for (const r of divRows) {
      if (!r.cash || r.ex <= first) continue;
      if (r.ex > todayIso || r.ex < since) continue;
      const got = lots.reduce((a, [d, q]) => a + (d < r.ex ? trunc(q * r.cash + 1e-9) : 0), 0);
      if (got) { total += got; n += 1; }
    }
    return [total, n];
  }
  function dividendPayout(shares, cash, settings) {
    const gross = trunc(shares * cash + 1e-9);
    if (gross <= 0) return [0, 0, 0, 0];
    const nhi = (settings.div_nhi !== false) && gross >= NHI_THRESHOLD ? pyRound(gross * NHI_RATE) : 0;
    const fee = Math.min(trunc(settings.div_fee === undefined ? 10 : settings.div_fee), gross - nhi);
    return [gross, nhi, fee, gross - nhi - fee];
  }

  // 目前持有的股票已發放、但股利紀錄裡還沒有的現金股利 → 要新增的紀錄（同電腦版 auto_dividend_records）
  function autoDividendRecords(transactions, dividends, cache, settings, held, names, todayIso) {
    todayIso = todayIso || today();
    const skip = new Set(settings.div_auto_skip || []), have = new Set(dividends.map((d) => String(d.id))), out = [];
    const days = (a, b) => Math.abs(dayNum(a) - dayNum(b));
    for (const sym of held.slice().sort()) {
      const rows = ((cache[sym] || {}).rows || []).filter((r) => r.cash && r.pay && r.pay <= todayIso);
      if (!rows.length) continue;
      const claimed = new Set();
      for (const d of dividends) {
        if (d.symbol !== sym || !d.cash || String(d.id || "").startsWith("auto-")) continue;
        const cands = rows.filter((r) => !claimed.has(r.ex) && r.ex <= d.date && d.date <= addDays(r.pay, 20));
        if (cands.length) claimed.add(cands.reduce((a, b) => (days(d.date, b.pay) < days(d.date, a.pay) ? b : a)).ex);
      }
      for (const r of rows.slice().sort((a, b) => (a.ex < b.ex ? -1 : a.ex > b.ex ? 1 : 0))) {
        const rid = `auto-${sym}-${r.ex}`;
        if (have.has(rid) || skip.has(rid) || claimed.has(r.ex)) continue;
        const sh = sharesBefore(transactions, dividends, sym, r.ex);
        if (sh <= 0) continue;
        const net = dividendPayout(sh, r.cash, settings)[3];
        if (net <= 0) continue;
        const note = `${r.period || ""} 每股 ${+r.cash} × ${sh.toLocaleString("en-US")} 股，除息 ${r.ex}（自動記錄）`.trim();
        out.push({ id: rid, date: r.pay, symbol: sym, name: names[sym] || "", cash: net, stock_shares: 0, note });
        have.add(rid);
      }
    }
    return out;
  }

  // ---------- 入帳對帳／報稅／除息提醒（同電腦版 reconcile_dividends、tax_report、exdiv_reminders） ----------
  const strCmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  function matchDividendRecords(dividends, sym, rows) {
    const byEx = {}, extra = [];
    for (const r of rows) byEx[r.ex] = [];
    const recs = dividends.filter((d) => d.symbol === sym && d.cash).map((d, i) => [d, i])
      .sort((a, b) => strCmp(a[0].date, b[0].date) || a[1] - b[1]).map((x) => x[0]);
    const pre = `auto-${sym}-`;
    for (const d of recs) {
      const rid = String(d.id || "");
      if (rid.startsWith(pre) && byEx[rid.slice(pre.length)]) { byEx[rid.slice(pre.length)].push(d); continue; }
      const cands = rows.filter((r) => r.ex <= d.date && d.date <= addDays(r.pay || r.ex, 20));
      if (cands.length) {
        const key = (r) => [Math.abs(dayNum(d.date) - dayNum(r.pay || r.ex)), r.ex];
        const best = cands.reduce((a, b) => { const ka = key(a), kb = key(b); return kb[0] < ka[0] || (kb[0] === ka[0] && kb[1] < ka[1]) ? b : a; });
        byEx[best.ex].push(d);
      } else extra.push(d);
    }
    return [byEx, extra];
  }
  const RECON_OK = ["相符", "實領 0"];
  function reconcileDividends(transactions, dividends, cache, settings, todayIso) {
    todayIso = todayIso || today();
    const out = [];
    for (const sym of [...new Set(transactions.map((t) => t.symbol))].sort()) {
      const rows = ((cache[sym] || {}).rows || []).filter((r) => r.cash && r.pay && r.pay <= todayIso).slice().sort((a, b) => strCmp(a.ex, b.ex));
      const evs = [];
      for (const r of rows) { const sh = sharesBefore(transactions, dividends, sym, r.ex); if (sh > 0) evs.push([r, sh]); }
      const [byEx, extra] = matchDividendRecords(dividends, sym, evs.map((e) => e[0]));
      for (const [r, sh] of evs) {
        const [gross, nhi, fee, net] = dividendPayout(sh, r.cash, settings);
        const recs = byEx[r.ex] || [];
        const got = pyRound(recs.reduce((a, d) => a + d.cash, 0), 2), diff = pyRound(got - net, 2);
        const status = !recs.length ? (net <= 0 ? "實領 0" : "未記錄") : recs.length > 1 ? "重複記錄" : Math.abs(diff) < 1 ? "相符" : "金額不同";
        out.push({ sym, ex: r.ex, pay: r.pay, cash: r.cash, shares: sh, gross, nhi, fee, expect: net, got, diff, status, n: recs.length,
          period: `${r.year || ""} ${r.period || ""}`.trim() });
      }
      if (((cache[sym] || {}).rows || []).length) {
        for (const d of extra) out.push({ sym, ex: "", pay: d.date, cash: 0, shares: 0, gross: 0, nhi: 0, fee: 0, expect: 0, got: d.cash, diff: d.cash, status: "對不到配息", n: 1, period: "" });
      }
    }
    out.sort((a, b) => strCmp(b.pay, a.pay) || strCmp(b.sym, a.sym));
    return out;
  }
  const DIV_TAX_CREDIT_RATE = 0.085, DIV_TAX_CREDIT_CAP = 80000, DIV_SEPARATE_RATE = 0.28;
  function taxReport(transactions, dividends, cache, settings, year, todayIso) {
    const ys = String(year);
    const rec = reconcileDividends(transactions, dividends, cache, settings, todayIso).filter((e) => e.pay.startsWith(ys) && e.ex)
      .sort((a, b) => strCmp(a.pay, b.pay) || strCmp(a.sym, b.sym));
    const sum = (arr, f) => arr.reduce((a, x) => a + f(x), 0);
    const gross = sum(rec, (e) => e.gross), nhi = sum(rec, (e) => e.nhi), fee = sum(rec, (e) => e.fee);
    const txs = transactions.filter((t) => t.date.startsWith(ys));
    const B = txs.filter((t) => t.type === "buy"), S = txs.filter((t) => t.type === "sell");
    return { year: +year, rows: rec, gross, nhi, fee, net: gross - nhi - fee,
      buy_fee: sum(B, (t) => t.fee), sell_fee: sum(S, (t) => t.fee), sell_tax: sum(S, (t) => t.tax),
      sells: pyRound(sum(S, tradeAmount)), buys: pyRound(sum(B, tradeAmount)), n_buy: B.length, n_sell: S.length,
      credit: Math.min(pyRound(gross * DIV_TAX_CREDIT_RATE), DIV_TAX_CREDIT_CAP), separate: pyRound(gross * DIV_SEPARATE_RATE) };
  }
  function taxCsvRows(rep, names) {
    const y = rep.year;
    const out = [[`${y} 年度 股票投資報稅資料（依發放日；股利依除息日前一天持股計算）`], [], ["一、股利所得明細"],
      ["發放日", "除息日", "代號", "名稱", "期別", "可領股數", "每股股利", "股利總額", "二代健保補充保費", "匯費", "實領"]];
    for (const e of rep.rows) out.push([e.pay, e.ex, e.sym, names[e.sym] || "", e.period, e.shares, String(+e.cash), e.gross, e.nhi, e.fee, e.expect]);
    out.push(["合計", "", "", "", "", "", "", rep.gross, rep.nhi, rep.fee, rep.net], [],
      ["二、股利計稅估算（每戶擇優；ETF 配息含利息所得等不同類別，以集保／投信寄發的扣繳憑單為準）"],
      ["股利所得總額", rep.gross], ["合併計稅：可抵減稅額（8.5%，每戶上限 80,000）", rep.credit],
      ["分開計稅：應納稅額（28%）", rep.separate], ["已扣二代健保補充保費", rep.nhi], [],
      ["三、證券交易（證券交易所得目前停徵，僅供記帳）"],
      ["買進筆數", rep.n_buy, "買進金額", rep.buys, "買進手續費", rep.buy_fee],
      ["賣出筆數", rep.n_sell, "賣出金額", rep.sells, "賣出手續費", rep.sell_fee, "證交稅", rep.sell_tax]);
    return out;
  }
  function exdivReminders(holdings, cache, ann, settings, todayIso, days) {
    todayIso = todayIso || today();
    days = days === undefined ? 3 : days;
    const end = addDays(todayIso, days), out = [];
    for (const sym of Object.keys(holdings).sort()) {
      const h = holdings[sym], sh = h.shares || 0;
      if (sh <= 0) continue;
      const name = h.name || "", evs = {};
      for (const r of (cache[sym] || {}).rows || []) if (r.cash) evs[r.ex] = Object.assign({}, r);
      for (const a of ann || []) if (a.code === sym && (a.kind || "").includes("息") && !evs[a.date]) evs[a.date] = { ex: a.date, cash: a.cash || 0, pay: "" };
      for (const ex of Object.keys(evs).sort()) {
        const r = evs[ex];
        const net = r.cash ? dividendPayout(sh, r.cash, settings)[3] : 0;
        const amt = r.cash ? `，每股 ${+r.cash} 元，預估實領 ${money(net)} 元` : "，配息金額尚未公告";
        if (todayIso < ex && ex <= end) {
          const last = CALENDAR.prevTradingDay(ex), when = last === todayIso ? "今天" : shortDay(last);
          out.push([`ex|${sym}|${ex}`, `📅 ${sym} ${name} 即將除息`, `${shortDay(ex)} 除息，最後買進日 ${when}${amt}（以目前 ${sh.toLocaleString("en-US")} 股估算）`]);
        } else if (ex === todayIso) {
          out.push([`exd|${sym}|${ex}`, `📅 ${sym} ${name} 今天除息`, `今天除息${amt}` + (r.pay ? `，${shortDay(r.pay)} 發放` : "")]);
        }
      }
    }
    return out;
  }
  function payReminders(transactions, dividends, cache, settings, todayIso) {
    todayIso = todayIso || today();
    const out = [];
    for (const sym of [...new Set(transactions.map((t) => t.symbol))].sort()) {
      for (const r of (cache[sym] || {}).rows || []) {
        if (r.cash && r.pay === todayIso) {
          const sh = sharesBefore(transactions, dividends, sym, r.ex);
          if (sh > 0) {
            const net = dividendPayout(sh, r.cash, settings)[3];
            out.push([`pay|${sym}|${r.ex}`, `💰 ${sym} 股利今天入帳`, `預估實領 ${money(net)} 元（${sh.toLocaleString("en-US")} 股 × ${+r.cash}），請到「除息查詢 → 入帳對帳」核對`]);
          }
        }
      }
    }
    return out;
  }

  // ---------- 元大庫存對帳（同電腦版 statement_text、parse_yuanta_statement、compare_statement） ----------
  const STMT_ROW_RE = /(?<![\d.,\-])(\d{4}[0-9A-Z]{0,2})\s+(\S+(?:\s+\S+){0,3}?)\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)\s+([\d,]+(?:\.\d+)?)\s+([-+▲▼]?\s?[\d,]+(?:\.\d+)?)\s+([\d,]+)(?![\d.])/g;
  const STMT_DATE_RE = /中華民國\s*(\d{2,3})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/;
  const STMT_TOTAL_RE = /台幣合計\s*[:：]?\s*([\d,]+)/;
  function statementText(raw) {
    let t = String(raw || "");
    if (t.includes("<") && t.includes(">")) {
      t = t.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(td|th|tr|p|div)>/gi, " ").replace(/<[^>]+>/g, " ");
      const ta = typeof document !== "undefined" ? document.createElement("textarea") : null;
      if (ta) { ta.innerHTML = t; t = ta.value; }
      else t = t.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(+n));
    }
    return t.replace(/　/g, " ").replace(/ /g, " ");
  }
  function parseYuantaStatement(text) {
    const t = String(text).replace(/\s+/g, " ");
    const m = STMT_DATE_RE.exec(t);
    const pad = (x) => String(x).padStart(2, "0");
    const day = m ? `${+m[1] + 1911}-${pad(+m[2])}-${pad(+m[3])}` : "";
    const mt = STMT_TOTAL_RE.exec(t);
    const num = (s) => parseFloat(s.replace(/[, ▲]/g, "").replace("▼", "-") || "0") || 0;
    const rows = [], seen = new Set();
    STMT_ROW_RE.lastIndex = 0;
    for (const g of t.matchAll(STMT_ROW_RE)) {
      const sym = g[1];
      if (seen.has(sym)) continue;
      const shares = trunc(num(g[3])), close = num(g[6]), mv = trunc(num(g[8]));
      if (shares <= 0 && mv <= 0) continue;
      seen.add(sym);
      rows.push({ sym, name: g[2].replace(/\s+/g, ""), shares, margin: trunc(num(g[4])), short: trunc(num(g[5])), close, chg: num(g[7]), mv });
    }
    return { date: day, total: mt ? +mt[1].replace(/,/g, "") : null, rows };
  }
  function compareStatement(stmt, transactions, dividends, names) {
    const day = stmt.date || today();
    names = names || {};
    const settledTx = transactions.filter((t) => CALENDAR.settlementDate(t.date) <= day);
    const tradedTx = transactions.filter((t) => t.date <= day);
    const divs = dividends.filter((d) => d.date <= day);
    const hs = computePortfolio(settledTx, divs).holdings, ht = computePortfolio(tradedTx, divs).holdings;
    const by = {}; for (const r of stmt.rows || []) by[r.sym] = r;
    const syms = [...new Set(Object.keys(by).concat(Object.keys(hs).filter((s) => hs[s].shares > 0), Object.keys(ht).filter((s) => ht[s].shares > 0)))].sort();
    const out = [];
    for (const sym of syms) {
      const r = by[sym], a = (hs[sym] || {}).shares || 0, b = (ht[sym] || {}).shares || 0, st = r ? r.shares : 0;
      const status = !r ? "對帳單沒有" : (a === 0 && b === 0) ? "程式沒有" : st === a ? "相符" : st === b ? "相符（含未交割）" : "股數不同";
      out.push({ sym, name: (r && r.name) || names[sym] || ((hs[sym] || ht[sym] || {}).name) || "", stmt: st, settled: a, traded: b, diff: st - a, status,
        close: r ? r.close : null, mv: r ? r.mv : null, app_mv: r && r.close ? trunc(a * r.close + 0.5) : null });
    }
    out.sort((x, y) => (x.status.startsWith("相符") - y.status.startsWith("相符")) || (x.sym < y.sym ? -1 : x.sym > y.sym ? 1 : 0));
    return out;
  }

  // ---------- AI 持股健檢（同電腦版 health_check） ----------
  const HEALTH_LEVELS = { danger: ["警示", "#ff8a3d"], warn: ["注意", "#f5a524"], chance: ["機會", "#36cfc9"], good: ["良好", "#86b2ff"], info: ["資訊", "#8b98aa"] };
  const pf = (x, d) => (x >= 0 ? "+" : "") + fixed(x, d);
  const gnum = (x) => String(Number(Number(x).toPrecision(6)));
  const rowDay = (r) => String(r[0]).slice(0, 10);
  function adjustForDividends(rows, divRows) {
    if (!rows || !rows.length || !divRows || !divRows.length) return (rows || []).slice();
    const days = rows.map(rowDay), f = rows.map(() => 1);
    for (const d of divRows) {
      if (!d.cash) continue;
      const i = days.findIndex((x) => x >= d.ex);
      if (i <= 0 || !rows[i - 1][4]) continue;
      const k = 1 - d.cash / rows[i - 1][4];
      if (k > 0.5 && k < 1) for (let j = 0; j < i; j++) f[j] *= k;
    }
    return rows.map((r, i) => [r[0], r[1] * f[i], r[2] * f[i], r[3] * f[i], r[4] * f[i], r[5]]);
  }
  function dividendQuality(divRows, price, yearAgo, todayIso, adjYearAgo) {
    todayIso = todayIso || today();
    const paid = (divRows || []).filter((r) => r.cash && r.ex <= todayIso).sort((a, b) => (a.ex < b.ex ? 1 : a.ex > b.ex ? -1 : 0));
    const sig = [], m = {};
    if (!paid.length) return [m, sig];
    const y1 = addDays(todayIso, -365);
    const ttm = paid.filter((r) => r.ex > y1).reduce((a, r) => a + r.cash, 0);
    m.ttm = ttm;
    if (price) m.yield = ttm / price * 100;
    const recent = paid.slice(0, 12);
    let a = null, b = null;
    if (recent.length >= 6) { a = recent.slice(0, 3); b = recent.slice(3, 6); } else if (recent.length >= 2) { a = recent.slice(0, 1); b = recent.slice(1, 2); }
    if (a && b) {
      const av = a.reduce((s, r) => s + r.cash, 0) / a.length, bv = b.reduce((s, r) => s + r.cash, 0) / b.length;
      if (bv > 0) {
        m.trend = (av / bv - 1) * 100;
        if (m.trend <= -10) sig.push(["warn", "配息", `配息變少：最近 ${a.length} 次平均每股 ${gnum(Math.round(av * 1000) / 1000)} 元，比之前 ${b.length} 次少 ${fixed(Math.abs(m.trend), 0)}%`]);
        else if (m.trend >= 10) sig.push(["good", "配息", `配息變多：最近 ${a.length} 次平均每股 ${gnum(Math.round(av * 1000) / 1000)} 元，比之前多 ${fixed(m.trend, 0)}%`]);
      }
    }
    const six = paid.slice(0, 6);
    if (six.length >= 4) {
      const vals = six.map((r) => r.cash), mean = vals.reduce((s, v) => s + v, 0) / vals.length;
      const cv = mean ? Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length) / mean : 0;
      m.cv = cv;
      if (cv > 0.35) sig.push(["warn", "配息", `配息金額不穩定：近 ${six.length} 次每股 ${gnum(Math.min(...vals))}～${gnum(Math.max(...vals))} 元，起伏大`]);
      else if (cv < 0.1) sig.push(["good", "配息", `配息穩定：近 ${six.length} 次每股 ${gnum(Math.min(...vals))}～${gnum(Math.max(...vals))} 元`]);
    }
    const old = six.filter((r) => r.ex <= addDays(todayIso, -30));
    if (old.length) {
      const filled = old.filter((r) => r.recovery !== null && r.recovery !== undefined);
      m.fill = [filled.length, old.length];
      if (filled.length) m.fill_days = filled.reduce((s, r) => s + r.recovery, 0) / filled.length;
      if (filled.length < old.length / 2) sig.push(["warn", "配息", `填息不佳：近 ${old.length} 次除息只有 ${filled.length} 次填息（配息等於拿回自己的錢）`]);
      else if (filled.length === old.length) sig.push(["good", "配息", `每次都填息：近 ${old.length} 次全部填息，平均 ${fixed((m.fill_days || 0), 0)} 天`]);
    }
    if (price && yearAgo) {
      const chg = (price / yearAgo - 1) * 100;
      m.chg1y = chg;
      m.ret1y = adjYearAgo ? (price / adjYearAgo - 1) * 100 : chg + (m.yield || 0);
      if (m.yield && m.ret1y < 0) sig.push(["danger", "配息", `含息報酬為負：近一年股價 ${pf(chg, 1)}%，把配息加回來仍是 ${pf(m.ret1y, 1)}%（領到的配息被股價下跌吃掉，等於在吃老本）`]);
      else if (m.yield && m.ret1y > 0) sig.push(["good", "配息", `近一年含息報酬 ${pf(m.ret1y, 1)}%（股價 ${pf(chg, 1)}%，配息再投入計算）`]);
    }
    if ((m.yield || 0) >= 10) sig.push(["warn", "配息", `殖利率 ${fixed(m.yield, 1)}% 偏高，通常難以長期維持，注意之後配息是否下修`]);
    return [m, sig];
  }
  function healthCheck(sym, h, hv, rowsIn, divRows, nav, prob, be, ttm, todayIso) {
    todayIso = todayIso || today();
    const sig = [];
    const price = hv.price || (rowsIn && rowsIn.length ? rowsIn[rowsIn.length - 1][4] : null);
    const out = { symbol: sym, price, signals: sig, stop: null, take: null, add: null, add_avg: null, add_n: 0, div: {}, anomalies: [], date: todayIso };
    if (!price) { out.score = null; out.grade = "無報價"; return out; }
    const raw = (rowsIn || []).slice();
    if (raw.length) { const l = raw[raw.length - 1]; raw[raw.length - 1] = [l[0], l[1], Math.max(l[2], price), Math.min(l[3], price), price, l[5]]; }
    const rows = adjustForDividends(raw, divRows);
    const lv = rows.length >= 40 ? computeTradeLevels(rows, sym, ttm) : null;
    const shares = h.shares, cost = hv.base_cost !== undefined ? hv.base_cost : h.cost;
    if (lv) {
      const ma20 = lv.ma20, ma60 = lv.ma60, rsi = lv.rsi === undefined ? 50 : lv.rsi;
      if (ma20 && ma60) {
        if (price < ma60 && ma20 < ma60) sig.push(["danger", "趨勢", `空頭排列：現價 ${f2(price)} 在季線 ${f2(ma60)} 之下，月線也在季線下`]);
        else if (price < ma20) sig.push(["warn", "趨勢", `跌破月線 ${f2(ma20)}，短線轉弱`]);
        else if (price > ma20 && ma20 > ma60) sig.push(["good", "趨勢", `多頭排列：現價在月線 ${f2(ma20)}、季線 ${f2(ma60)} 之上`]);
      }
      if (rsi >= 75) sig.push(["warn", "趨勢", `RSI ${fixed(rsi, 0)} 過熱，短線容易回檔`]);
      else if (rsi <= 25) sig.push(["chance", "趨勢", `RSI ${fixed(rsi, 0)} 超賣，跌深可能反彈`]);
      const pos = lv.pos === undefined ? 50 : lv.pos;
      if (pos >= 92) sig.push(["info", "趨勢", `在近一年高點附近（位置 ${fixed(pos, 0)}%）`]);
      else if (pos <= 8) sig.push(["info", "趨勢", `在近一年低點附近（位置 ${fixed(pos, 0)}%）`]);
    }
    const pct = cost ? (hv.exact_unreal || 0) / cost * 100 : 0;
    if (be && price >= be) sig.push(["good", "損益", `已過賣出不虧價 ${f2(be)}，現在全部賣出實賺 ${signed(hv.sell_profit || 0)} 元`]);
    if (pct <= -20) sig.push(["danger", "損益", `帳面虧損 ${fixed(pct, 1)}%，請重新評估是否續抱`]);
    else if (pct <= -10) sig.push(["warn", "損益", `帳面虧損 ${fixed(pct, 1)}%`]);
    if (lv) {
      const stop = lv.stop;
      let take = lv.sell && lv.sell.length ? lv.sell[0][0] : null;
      if (take && be && take < be) take = be;
      const add = lv.buy && lv.buy.length ? lv.buy[0][0] : null;
      Object.assign(out, { stop, take, add, take_why: lv.sell && lv.sell.length ? lv.sell[0][1] : "", add_why: lv.buy && lv.buy.length ? lv.buy[0][1] : "" });
      if (stop && price <= stop) sig.push(["danger", "停損", `跌破停損價 ${f2(stop)}（最低參考買點再減 1 倍 ATR），請考慮停損或減碼`]);
      else if (stop && price <= stop * 1.03) sig.push(["warn", "停損", `接近停損價 ${f2(stop)}（只差 ${fixed(((price / stop - 1) * 100), 1)}%）`]);
      if (take && price >= take * 0.99) sig.push(["chance", "停利", `到達停利價 ${f2(take)}（${out.take_why}），可考慮分批獲利了結`]);
      if (add && shares) {
        const n = shares < 1000 ? shares : 1000;
        const fee = Math.max(Math.trunc(n * add * FEE_RATE * 0.6), 1);
        out.add_n = n; out.add_avg = (cost + n * add + fee) / (shares + n);
        const near = price <= add * 1.01;
        if (near || ((lv.rsi === undefined ? 50 : lv.rsi) <= 30 && !(stop && price <= stop)))
          sig.push(["chance", "加碼", `接近加碼價 ${f2(add)}（${out.add_why}）：加碼 ${money(n)} 股後均價約 ${f2(out.add_avg)}`]);
      }
    }
    const yearAgo = raw.length > 200 ? raw[0][4] : null;
    const [m, dsig] = dividendQuality(divRows, price, yearAgo, todayIso, yearAgo ? rows[0][4] : null);
    out.div = m; sig.push(...dsig);
    if (rows.length >= 22) {
      const last = rows[rows.length - 1], prev = rows[rows.length - 2], day = rowDay(last);
      const when = day === todayIso ? "今天" : shortDay(day);
      const vols = rows.slice(-21, -1).map((r) => r[5]).filter((v) => v);
      const exd = (divRows || []).find((d) => d.ex === day && d.cash);
      if (exd) out.anomalies.push(["info", "除息", `${when}除息（每股 ${gnum(exd.cash)} 元），股價少掉配息屬正常，已還原計算`]);
      if (vols.length && last[5]) {
        const ratio = last[5] / (vols.reduce((s, v) => s + v, 0) / vols.length);
        if (ratio >= 2.5) out.anomalies.push(["warn", "爆量", `${when}成交量是 20 日平均的 ${fixed(ratio, 1)} 倍`]);
      }
      if (prev[4]) {
        const gap = (last[1] / prev[4] - 1) * 100;
        const chg = day === todayIso ? (price / prev[4] - 1) * 100 : (last[4] / prev[4] - 1) * 100;
        const atrPct = lv && lv.atr ? lv.atr / prev[4] * 100 : 2;
        if (gap <= -3) out.anomalies.push(["danger", "跳空", `${when}跳空下跌 ${fixed(gap, 1)}%`]);
        if (chg <= -Math.max(3, 2 * atrPct)) out.anomalies.push(["danger", "大跌", `${when}下跌 ${fixed(chg, 1)}%，超過平常波動的 2 倍`]);
        else if (chg >= Math.max(3, 2 * atrPct)) out.anomalies.push(["info", "大漲", `${when}上漲 ${pf(chg, 1)}%，超過平常波動的 2 倍`]);
      }
    }
    if (nav && nav.nav) {
      const p = nav.prem;
      if (p >= 1) out.anomalies.push(["warn", "溢價", `溢價 ${fixed(p, 2)}%：市價 ${gnum(nav.price)} 高於淨值 ${gnum(nav.nav)}，現在買會買貴`]);
      else if (p <= -1) out.anomalies.push(["chance", "折價", `折價 ${fixed(Math.abs(p), 2)}%：市價 ${gnum(nav.price)} 低於淨值 ${gnum(nav.nav)}`]);
      out.div.prem = p;
    }
    sig.push(...out.anomalies.map(([lvl, , txt]) => [lvl, "異常", txt]));
    if (prob !== null && prob !== undefined) {
      if (prob >= 0.6) sig.push(["info", "預測", `模型估下一交易日上漲機率 ${fixed((prob * 100), 0)}%（僅供參考）`]);
      else if (prob <= 0.4) sig.push(["info", "預測", `模型估下一交易日上漲機率只有 ${fixed((prob * 100), 0)}%（僅供參考）`]);
    }
    const w = { danger: -18, warn: -8, chance: 2, good: 5, info: 0 };
    const score = Math.max(0, Math.min(100, 70 + sig.reduce((s, x) => s + w[x[0]], 0)));
    out.score = score;
    out.grade = score >= 75 ? "良好" : score >= 50 ? "普通" : "需注意";
    const order = ["danger", "warn", "chance", "good", "info"];
    const idx = sig.map((x, i) => [x, i]).sort((a, b) => order.indexOf(a[0][0]) - order.indexOf(b[0][0]) || a[1] - b[1]).map((x) => x[0]);
    sig.length = 0; sig.push(...idx);
    return out;
  }
  function healthSummary(results, names) {
    const ok = results.filter((r) => r.score !== null && r.score !== undefined);
    if (!ok.length) return "還沒有健檢結果";
    const bad = ok.filter((r) => r.grade === "需注意");
    const parts = [`${ok.length} 檔持股：良好 ${ok.filter((r) => r.grade === "良好").length}、普通 ${ok.filter((r) => r.grade === "普通").length}、需注意 ${bad.length}`];
    for (const r of ok.slice().sort((a, b) => a.score - b.score).slice(0, 3)) {
      const top = r.signals.find((s) => s[0] === "danger" || s[0] === "warn");
      if (top) parts.push(`${r.symbol} ${names[r.symbol] || ""}：${top[2]}`);
    }
    const chances = [];
    ok.forEach((r) => r.signals.forEach((s) => { if (s[0] === "chance") chances.push([r, s]); }));
    for (const [r, s] of chances.slice(0, 2)) parts.push(`${r.symbol}：${s[2]}`);
    return parts[0] + (parts.length > 1 ? "。" + parts.slice(1).join("；") : "");
  }

  // ---------- 股利報表、資產走勢（同電腦版 dividend_report / asset_series / series_stats） ----------
  const SERIES_COLORS = ["#3d7eff", "#f5a524", "#36cfc9", "#b37feb", "#ff7a45", "#73d13d", "#f759ab", "#40a9ff", "#ffc53d", "#9254de", "#5cdbd3", "#ff9c6e"];
  function dividendReport(dividends, year, todayIso) {
    todayIso = todayIso || today();
    const yr = String(year), months = [...Array(12)].map((_, i) => ({ m: i + 1, total: 0, n: 0, prev: 0, by: {} }));
    const years = {}, bySym = {}, md = todayIso.slice(5), y1 = addDays(todayIso, -365);
    let prevYtd = 0, ytd = 0, ttm = 0;
    for (const d of dividends) {
      const cash = trunc(+d.cash || 0);
      if (!cash) continue;
      const dy = d.date.slice(0, 4), sym = d.symbol;
      const y = years[dy] || (years[dy] = { y: +dy, total: 0, n: 0, by: {} });
      y.total += cash; y.n += 1; y.by[sym] = (y.by[sym] || 0) + cash;
      const mi = +d.date.slice(5, 7) - 1;
      if (dy === yr) {
        const mo = months[mi];
        mo.total += cash; mo.n += 1; mo.by[sym] = (mo.by[sym] || 0) + cash;
        const s = bySym[sym] || (bySym[sym] = [0, 0]); s[0] += 1; s[1] += cash;
        if (d.date.slice(5) <= md) ytd += cash;
      } else if (dy === String(+yr - 1)) {
        months[mi].prev += cash;
        if (d.date.slice(5) <= md) prevYtd += cash;
      }
      if (y1 < d.date && d.date <= todayIso) ttm += cash;
    }
    const yl = Object.keys(years).sort().map((k) => years[k]);
    return { months, years: yl, year_total: months.reduce((a, m) => a + m.total, 0), ytd, prev_ytd: prevYtd,
      n: months.reduce((a, m) => a + m.n, 0), by_sym: bySym, ttm, prev_total: months.reduce((a, m) => a + m.prev, 0) };
  }
  function assetSeries(transactions, dividends, closes, live, todayIso) {
    todayIso = todayIso || today();
    if (!transactions.length) return [];
    const first = transactions.reduce((a, t) => (t.date < a ? t.date : a), transactions[0].date);
    const daySet = new Set();
    Object.values(closes).forEach((c) => Object.keys(c).forEach((d) => { if (first <= d && d <= todayIso) daySet.add(d); }));
    const days = [...daySet].sort();
    if (live && (!days.length || days[days.length - 1] < todayIso) && CALENDAR.isTradingDay(todayIso)) days.push(todayIso);
    if (!days.length) return [];
    const ev = [...new Set(transactions.map((t) => t.date).concat(dividends.filter((d) => d.date >= first).map((d) => d.date)))].sort();
    const last = {}, lastc = {}, out = [];
    transactions.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).forEach((t) => { if (!(t.symbol in last)) last[t.symbol] = t.price; });
    let k = 0, snap = null;
    for (const day of days) {
      while (k < ev.length && ev[k] <= day) { k++; snap = null; }
      if (snap === null) {
        const cut = k ? ev[k - 1] : "";
        const h = computePortfolio(transactions.filter((t) => t.date <= cut), dividends.filter((d) => d.date <= cut)).holdings;
        snap = [h, Object.values(h).reduce((a, x) => a + x.realized, 0), Object.values(h).reduce((a, x) => a + x.div_cash, 0)];
      }
      const [h, realized, divc] = snap;
      for (const sym of Object.keys(closes)) { const v = closes[sym][day]; if (v) lastc[sym] = v; }
      let mv = 0, cost = 0;
      for (const [sym, x] of Object.entries(h)) {
        if (x.shares <= 0) continue;
        const p = (live && day === todayIso ? live[sym] : null) || lastc[sym] || last[sym] || 0;
        mv += x.shares * p; cost += x.cost;
      }
      out.push([day, pyRound(mv, 2), pyRound(cost, 2), pyRound(mv - cost + realized + divc, 2)]);
    }
    return out;
  }
  function seriesStats(series) {
    if (!series.length) return {};
    let peak = null, peakDay = "", dd = 0, ddDay = "", hi = null;
    for (const [d, , , pnl] of series) {
      if (hi === null || pnl > hi[1]) hi = [d, pnl];
      if (peak === null || pnl > peak) { peak = pnl; peakDay = d; }
      if (peak - pnl > dd) { dd = peak - pnl; ddDay = d; }
    }
    const [, mv, cost, pnl] = series[series.length - 1];
    return { mv, cost, pnl, chg: pnl - series[0][3], peak: hi[1], peak_day: hi[0], dd, dd_day: ddDay, first: series[0][0] };
  }

  // ---------- 配息分類 ----------
  function classifyDividends(events, todayIso) {
    todayIso = todayIso || today();
    const ev = events.filter(([, a]) => a && a > 0);
    const out = { freq: "不配息", months: [], last_date: "", last_amount: 0.0, ttm: 0.0, ttm_count: 0, per_month: {}, next_month: null, note: "" };
    if (!ev.length) { out.note = "近 5 年沒有配息紀錄"; return out; }
    const [lastD, lastA] = ev[ev.length - 1];
    out.last_date = lastD; out.last_amount = lastA;
    const t = dayNum(todayIso), yearAgo = t - 365;
    const ttm = ev.filter(([d]) => dayNum(d) > yearAgo);
    out.ttm = pyRound(ttm.reduce((a, [, x]) => a + x, 0), 4);
    out.ttm_count = ttm.length;
    if (t - dayNum(lastD) > 550) { out.freq = "不配息"; out.note = `最後一次除息 ${lastD}，之後沒有再配息`; return out; }
    const recent = ev.filter(([d]) => dayNum(d) > t - 3 * 365).map(([d]) => dayNum(d));
    const gaps = [];
    for (let i = 1; i < recent.length; i++) if (recent[i] - recent[i - 1] >= 10) gaps.push(recent[i] - recent[i - 1]);
    gaps.sort((a, b) => a - b);
    let freq;
    if (!gaps.length) { freq = "年配"; out.note = "近 3 年只配過 1 次，暫列年配"; }
    else {
      const g = gaps[Math.floor(gaps.length / 2)];
      freq = g < 45 ? "月配" : g < 75 ? "雙月配" : g < 135 ? "季配" : g < 270 ? "半年配" : g < 450 ? "年配" : "不定期";
    }
    out.freq = freq;
    const window = ["月配", "雙月配", "季配"].includes(freq) ? 400 : 730;
    let perMonth = {};
    for (const [d, a] of ev) if (dayNum(d) > t - window) perMonth[+d.slice(5, 7)] = a;
    if (freq === "月配" && Object.keys(perMonth).length) {
      const latest = ev[ev.length - 1][1], pm = {};
      for (let m = 1; m <= 12; m++) pm[m] = m in perMonth ? perMonth[m] : latest;
      perMonth = pm;
    }
    out.per_month = perMonth;
    out.months = Object.keys(perMonth).map(Number).sort((a, b) => a - b);
    if (out.months.length) {
      const ty = +todayIso.slice(0, 4), tm = +todayIso.slice(5, 7);
      const paid = ev.some(([d]) => +d.slice(0, 4) === ty && +d.slice(5, 7) === tm);
      const later = out.months.filter((m) => m > tm || (m === tm && !paid));
      out.next_month = later.length ? later[0] : out.months[0];
    }
    return out;
  }
  function freqText(info) {
    if (!info) return "—";
    if (info.freq === "不配息" && !info.last_date) return "無配息紀錄";
    return info.freq + (info.freq === "不定期" && info.months.length ? `（${info.months.length} 個月）` : "");
  }
  function monthsText(months) {
    if (!months || !months.length) return "—";
    if (months.length === 12) return "每月";
    return months.map((m) => m + "月").join("、");
  }
  function divLabel(info) {
    let t = freqText(info);
    if (info && !["月配", "不配息"].includes(info.freq) && info.months.length) t += "・" + monthsText(info.months);
    return t;
  }

  // ---------- 交易日曆 ----------
  const TYPHOON_CLOSED = new Set(["2024-07-24", "2024-07-25", "2024-10-02", "2024-10-03", "2024-10-31"]);
  const FALLBACK_CLOSED = new Set(["2024-01-01", "2024-02-08", "2024-02-09", "2024-02-12", "2024-02-13", "2024-02-14", "2024-02-28",
    "2024-04-04", "2024-04-05", "2024-06-10", "2024-09-17", "2024-10-10",
    "2025-01-01", "2025-01-27", "2025-01-28", "2025-01-29", "2025-01-30", "2025-01-31", "2025-02-28",
    "2025-04-03", "2025-04-04", "2025-05-30", "2025-09-29", "2025-10-06", "2025-10-10", "2025-10-24", "2025-12-25"]);
  const FALLBACK_YEARS = new Set([2024, 2025]);
  function parseHolidays(data, year) {
    if (data.stat !== "ok" || Number(data.queryYear || year) !== year) throw new Error(`證交所沒有 ${year} 年的休市表`);
    const closed = new Set(), settleOnly = new Set();
    for (const row of data.data || []) {
      const d = String(row[0]).trim(), name = row[1], desc = row.length > 2 ? row[2] : "", text = name + desc;
      if (text.includes("無交易") && text.includes("結算交割")) settleOnly.add(d);
      else if (name.includes("開始交易") || name.includes("最後交易")) continue;
      else closed.add(d);
    }
    return [closed, settleOnly];
  }
  class TradingCalendar {
    constructor() { this.closed = new Set(); this.settleOnly = new Set(); this.years = new Set(); this.fetched = {}; }
    load(o) {
      if (!o || typeof o.fetched !== "object") return;
      this.closed = new Set(o.closed || []); this.settleOnly = new Set(o.settle_only || []);
      this.fetched = {}; Object.keys(o.fetched).forEach((k) => { this.fetched[+k] = o.fetched[k]; });
      this.years = new Set(Object.keys(this.fetched).map(Number));
    }
    dump() { return { fetched: this.fetched, closed: [...this.closed].sort(), settle_only: [...this.settleOnly].sort() }; }
    missingYears(years) {
      const t = today(), ty = +t.slice(0, 4), tm = +t.slice(5, 7), out = new Set();
      years.forEach((y) => { if (!this.years.has(y) && y >= 1990 && y <= ty + 1) out.add(y); });
      for (const y of [ty, ty + 1]) {
        const got = this.fetched[y];
        if ((y === ty || tm === 12) && (!got || daysBetween(got, t) >= 7)) out.add(y);
      }
      return [...out].sort();
    }
    merge(year, closed, settleOnly) {
      this.closed = new Set([...this.closed].filter((d) => +d.slice(0, 4) !== year).concat([...closed]));
      this.settleOnly = new Set([...this.settleOnly].filter((d) => +d.slice(0, 4) !== year).concat([...settleOnly]));
      this.years.add(year); this.fetched[year] = today();
    }
    known(iso) { const y = +iso.slice(0, 4); return this.years.has(y) || FALLBACK_YEARS.has(y); }
    isClosed(iso) {
      if (TYPHOON_CLOSED.has(iso)) return true;
      if (this.years.has(+iso.slice(0, 4))) return this.closed.has(iso);
      return FALLBACK_CLOSED.has(iso);
    }
    isSettlementDay(iso) { return weekday(iso) < 5 && !this.isClosed(iso); }
    isTradingDay(iso) { return this.isSettlementDay(iso) && !this.settleOnly.has(iso); }
    settlementDate(tradeIso, n) {
      n = n === undefined ? 2 : n;
      let d = tradeIso, count = 0;
      while (count < n) { d = addDays(d, 1); if (this.isSettlementDay(d)) count++; }
      return d;
    }
    prevTradingDay(iso) {
      let d = iso;
      for (let i = 0; i < 30; i++) { d = addDays(d, -1); if (this.isTradingDay(d)) break; }
      return d;
    }
    nextTradingDays(baseIso, n) {
      n = n === undefined ? 2 : n;
      let d = baseIso; const out = [];
      while (out.length < n) { d = addDays(d, 1); if (this.isTradingDay(d)) out.push(d); }
      return out;
    }
  }
  const CALENDAR = new TradingCalendar();
  function lastClosedTradingDay() {
    const n = now();
    let d = n.date;
    if (!(CALENDAR.isTradingDay(d) && n.minutes >= hm(13, 35))) d = CALENDAR.prevTradingDay(d);
    return d;
  }
  function recentMissingDays(have, back) {
    back = back || 7;
    const last = lastClosedTradingDay(), out = [];
    for (let i = 0; i < back; i++) { const d = addDays(last, -i); if (CALENDAR.isTradingDay(d) && !have.has(d)) out.push(d); }
    return out.sort();
  }

  // ---------- 漲跌停 ----------
  function priceLimits(prev, etf) {
    const snap = (x, up) => { const t = tickSize(x, etf); const n = up ? Math.floor(x / t + 1e-9) : Math.ceil(x / t - 1e-9); return pyRound(n * t, 2); };
    return [snap(prev * 1.1, true), snap(prev * 0.9, false)];
  }
  function limitState(symbol, q) {
    const price = q.price, prev = q.prev;
    if (!price || !prev) return null;
    let up = q.limit_up, down = q.limit_down;
    if ((up === null || up === undefined) && (down === null || down === undefined) && !("limit_up" in q)) [up, down] = priceLimits(prev, isEtf(symbol));
    if (up && price >= up - 1e-6) return "up";
    if (down && price <= down + 1e-6) return "down";
    return null;
  }

  // ---------- 參考買賣點 ----------
  function tickRound(price, etf, up) {
    const t = tickSize(price, etf);
    let q = price / t;
    q = trunc(q) + (up && q !== trunc(q) ? 1 : 0);
    return pyRound(q * t, 2);
  }
  function computeTradeLevels(rows, symbol, ttm) {
    if (rows.length < 40) return null;
    const etf = isEtf(symbol || "");
    const hi = rows.map((r) => r[2]), lo = rows.map((r) => r[3]), cl = rows.map((r) => r[4]);
    const n = rows.length, price = cl[n - 1];
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    const ma = (k) => (n >= k ? sum(cl.slice(-k)) / k : null);
    const ma20 = ma(20), ma60 = ma(60);
    const sd20 = ma20 ? Math.sqrt(sum(cl.slice(-20).map((x) => (x - ma20) ** 2)) / 20) : 0;
    const bbUp = ma20 + 2 * sd20, bbDn = ma20 - 2 * sd20;
    const trs = [];
    for (let i = 1; i < n; i++) trs.push(Math.max(hi[i] - lo[i], Math.abs(hi[i] - cl[i - 1]), Math.abs(lo[i] - cl[i - 1])));
    const atr = sum(trs.slice(-14)) / Math.min(14, trs.length);
    let g = 0, l = 0;
    for (let i = n - 14; i < n; i++) { g += Math.max(cl[i] - cl[i - 1], 0); l += Math.max(cl[i - 1] - cl[i], 0); }
    const rsi = g + l ? 100 * g / (g + l) : 50;
    const k = 5, pivLo = [], pivHi = [];
    for (let i = k; i < n - k; i++) {
      if (lo[i] === Math.min(...lo.slice(i - k, i + k + 1))) pivLo.push(lo[i]);
      if (hi[i] === Math.max(...hi.slice(i - k, i + k + 1))) pivHi.push(hi[i]);
    }
    const cluster = (vals) => {
      const zones = [];
      for (const v of vals.slice().sort((a, b) => a - b)) {
        if (zones.length && v <= zones[zones.length - 1][zones[zones.length - 1].length - 1] * 1.015) zones[zones.length - 1].push(v);
        else zones.push([v]);
      }
      return zones.map((z) => [sum(z) / z.length, z.length]);
    };
    const sup = cluster(pivLo).filter(([v]) => v < price * 0.995).sort((a, b) => b[0] - a[0]);
    const res = cluster(pivHi).filter(([v]) => v > price * 1.005).sort((a, b) => a[0] - b[0]);
    const buyC = [], sellC = [];
    sup.slice(0, 3).forEach(([v, c]) => buyC.push([v, `支撐（${c} 次轉折）`]));
    res.slice(0, 3).forEach(([v, c]) => sellC.push([v, `壓力（${c} 次轉折）`]));
    for (const [v, name] of [[ma20, "月線 MA20"], [ma60, "季線 MA60"]]) {
      if (v && v < price * 0.995) buyC.push([v, name]);
      else if (v && v > price * 1.005) sellC.push([v, name]);
    }
    if (bbDn < price) buyC.push([bbDn, "布林下軌"]);
    if (bbUp > price) sellC.push([bbUp, "布林上軌"]);
    const yld = {};
    if (ttm) {
      for (const pct of [6, 5, 4]) yld[pct] = ttm / (pct / 100);
      if (price * 0.7 <= yld[6] && yld[6] < price * 0.995) buyC.push([yld[6], "殖利率 6% 價"]);
      if (price * 1.005 < yld[4] && yld[4] <= price * 1.5) sellC.push([yld[4], "殖利率 4% 價"]);
    }
    const hi60 = Math.max(...hi.slice(-60)), lo60 = Math.min(...lo.slice(-60));
    if (!sellC.length) { sellC.push([price + 2 * atr, "股價＋2 倍 ATR（上方無壓力）"]); sellC.push([price + 4 * atr, "股價＋4 倍 ATR"]); }
    if (!buyC.length) buyC.push([price - 2 * atr, "股價－2 倍 ATR（下方無支撐）"]);
    const pick = (cands, below) => {
      const s = cands.map((c, i) => [c, i]).sort((a, b) => (below ? b[0][0] - a[0][0] : a[0][0] - b[0][0]) || a[1] - b[1]).map((x) => x[0]);
      const out = [];
      for (const [v, why] of s) {
        if (out.length && Math.abs(v - out[out.length - 1][0]) / out[out.length - 1][0] < 0.015) out[out.length - 1] = [out[out.length - 1][0], out[out.length - 1][1] + "、" + why];
        else out.push([v, why]);
      }
      return out.slice(0, 2);
    };
    const buys = pick(buyC, true).map(([v, why]) => [tickRound(v, etf), why]);
    const sells = pick(sellC, false).map(([v, why]) => [tickRound(v, etf, true), why]);
    const stop = tickRound(Math.min(...buys.map((b) => b[0])) - atr, etf);
    const yLo = Math.min(...lo), yHi = Math.max(...hi);
    const pos = yHi > yLo ? (price - yLo) / (yHi - yLo) * 100 : 50;
    const zone = price <= buys[0][0] * 1.01 ? "接近參考買點" : price >= sells[0][0] * 0.99 ? "接近參考賣點" : "介於買點與賣點之間";
    const last = rows[n - 1][0];
    return { price, buy: buys, sell: sells, stop, atr, rsi, ma20, ma60, bb_up: bbUp, bb_dn: bbDn, pos, zone, yld, hi60, lo60,
      date: typeof last === "string" ? last.slice(0, 10) : last.date };
  }

  // ---------- 下單 ----------
  const ORDER_SESSIONS = [["自動判斷（收盤後自動改預約單）", "auto"], ["整股（盤中）", "board"], ["盤中零股", "odd"],
    ["盤後零股（13:40–14:30）", "after_odd"], ["盤後定價（14:00–14:30，整股）", "after_fix"], ["預約單（下一個交易日開盤送出）", "reserve"]];
  const ORDER_STATUS = { 0: "傳輸中", 5: "預約單", 10: "委託失敗", 20: "委託成功", 24: "委託失效", 25: "價穩失效", 30: "取消成功" };
  const AP_NAMES = { 0: "整股", 2: "盤後零股", 4: "盤中零股", 7: "盤後定價" };
  const TIF_NAMES = { "0": "ROD", "3": "IOC", "4": "FOK" };
  function reserveTarget(n) {
    n = n || now();
    if (CALENDAR.isTradingDay(n.date) && n.minutes < hm(8, 30)) return n.date;
    return CALENDAR.nextTradingDays(n.date, 1)[0];
  }
  function resolveSession(session, shares, n) {
    n = n || now();
    if (session !== "auto") return session;
    const t = n.minutes, trading = CALENDAR.isTradingDay(n.date);
    if (trading && hm(8, 30) <= t && t <= hm(13, 30)) return "mixed";
    if (trading && hm(13, 40) <= t && t <= hm(14, 30)) return shares % 1000 === 0 ? "after_fix" : "after_odd";
    if (trading && hm(13, 30) < t && t < hm(13, 40)) return "mixed";
    return "reserve";
  }
  function buildOrders(symbol, side, shares, price, marketOrder, session, tif, n) {
    n = n || now();
    const t = n.minutes, errors = [], notes = [], out = [];
    if (shares <= 0) { errors.push("股數要大於 0"); return [out, errors, notes]; }
    if (!marketOrder && price <= 0) errors.push("請輸入委託價格");
    session = resolveSession(session, shares, n);
    const reserve = session === "reserve";
    const tradeDate = reserve ? reserveTarget(n) : n.date;
    if (reserve) {
      if (CALENDAR.isTradingDay(n.date) && hm(8, 30) <= t && t <= hm(14, 30)) errors.push("現在是交易時段，不能下預約單，請直接選「自動判斷」下單");
      session = "mixed";
    }
    const lots = Math.floor(shares / 1000), odd = shares % 1000;
    if (session === "mixed" || session === "board") {
      if (session === "board" && odd) errors.push("「整股」只能下 1,000 股的倍數；有零股請選「自動判斷」或「盤中零股」");
      if (lots) out.push({ apcode: 0, qty: lots, shares: lots * 1000, unit: "張" });
      if (odd && session === "mixed") out.push({ apcode: 4, qty: odd, shares: odd, unit: "股" });
    } else if (session === "odd") {
      out.push({ apcode: 4, qty: shares, shares, unit: "股" });
      if (lots) notes.push("盤中零股一次超過 999 股也可以，但整股市場通常價格較好");
    } else if (session === "after_odd") {
      if (lots) errors.push("盤後零股一次最多 999 股");
      out.push({ apcode: 2, qty: shares, shares, unit: "股" });
    } else if (session === "after_fix") {
      if (odd) errors.push("盤後定價只能下 1,000 股的倍數");
      out.push({ apcode: 7, qty: lots, shares: lots * 1000, unit: "張" });
    }
    for (const o of out) {
      const oddMkt = o.apcode === 2 || o.apcode === 4;
      Object.assign(o, { symbol, side, price: marketOrder && !oddMkt ? 0.0 : price, price_flag: marketOrder && !oddMkt ? "M" : " ",
        tif: o.apcode === 0 ? tif : "0" });
      if (marketOrder && oddMkt) errors.push("零股不能下市價單，請改用限價");
      if (o.apcode !== 0 && tif !== "0") notes.push(`${AP_NAMES[o.apcode]}只接受 ROD，已自動改成 ROD`);
      Object.assign(o, { reserve, trade_date: tradeDate });
      if (reserve && o.tif !== "0") { o.tif = "0"; notes.push("預約單只接受 ROD，已自動改成 ROD"); }
    }
    if (reserve) {
      notes.unshift(`預約單：會在 ${+tradeDate.slice(5, 7)}/${+tradeDate.slice(8, 10)}（${WEEKDAYS[weekday(tradeDate)]}）開盤時送進交易所；` +
        "元大受理預約約在收盤後到隔天 8:30，實際以元大回覆為準，送出後可在右邊查看或刪單");
    } else if (session === "mixed" && (t > hm(13, 30) || t < hm(8, 30))) notes.push("現在不是盤中交易時段，委託可能被拒絕");
    return [out, errors, notes];
  }
  function orderCost(orders, symbol, s, priceHint) {
    let amtT = 0, feeT = 0, taxT = 0;
    const rate = sellTaxRate(symbol);
    for (const o of orders) {
      const px = o.price || priceHint || 0, amt = trunc(o.shares * px + 1e-9), fee = calcFee(amt, o.shares, s), tax = o.side === "S" ? calcTax(amt, rate) : 0;
      Object.assign(o, { est_amount: amt, est_fee: fee, est_tax: tax });
      amtT += amt; feeT += fee; taxT += tax;
    }
    const side = orders.length ? orders[0].side : "B";
    return { amount: amtT, fee: feeT, tax: taxT, net: side === "B" ? amtT + feeT : amtT - feeT - taxT };
  }
  const maskAccount = (a) => { a = a || ""; return a.length > 8 ? a.slice(0, 5) + "***" + a.slice(-3) : a; };

  // ---------- 持股數值（同電腦版 holding_values）----------
  function holdingValues(sym, h, q, s, held) {
    q = q || {};
    const price = q.price, res = { price, prev: q.prev, mv: null, unreal: null, pct: null, day: null };
    if (price && h.shares) {
      const mv = trunc(price * h.shares + 0.5);
      let net = mv;
      if (s.unreal_deduct_cost) {
        const fee = (s.est_fee_mode || "broker") === "broker" ? Math.max(trunc(mv * FEE_RATE + 1e-9), 20) : calcFee(mv, h.shares, s);
        net -= fee + calcTax(mv, sellTaxRate(sym));
      }
      const exact = net - mv + price * h.shares;
      const un = pyRound(exact - h.cost);
      const [hd, hn] = held || [0, 0];
      const withDiv = s.pl_with_div !== false;
      const base = withDiv ? h.cost - hd : h.cost;
      const show = pyRound(exact - base);
      const sell = sellNowEstimate(sym, h.shares, price, s);
      Object.assign(res, { sell, sell_profit: sell.net - h.cost + (withDiv ? hd : 0), mv, unreal: show, exact_unreal: exact - base, raw_unreal: un,
        held_div: hd, held_div_n: hn, base_cost: base, pct: base > 0 ? (exact - base) / base * 100 : 0 });
      if (q.prev) res.day = (price - q.prev) * h.shares;
    }
    return res;
  }

  // ---------- 熱門／ETF ----------
  const HOT_RANKS = [["成交量", "-volume"], ["成交值", "-turnoverK"], ["漲幅", "-changePercent"], ["跌幅", "changePercent"], ["振幅", "-dayHighLowDiff"], ["股價最高", "-price"]];
  const ETF_TYPES = [["全部類型", null], ["股票型", ""], ["債券型（B）", "B"], ["主動式（A／D）", "AD"], ["槓桿／反向（L／R）", "LR"], ["期貨（U）", "U"]];
  const etfType = (code) => (code && /[A-Za-z]$/.test(code) ? code.slice(-1).toUpperCase() : "");
  function sortBoard(rows, sort, limit) {
    const keyf = {
      "-volume": (r) => r.volume || 0, "-turnoverK": (r) => r.turnover_k || 0,
      "-changePercent": (r) => (r.pct !== null && r.pct !== undefined ? r.pct : -1e9),
      "changePercent": (r) => -(r.pct !== null && r.pct !== undefined ? r.pct : 1e9),
      "-dayHighLowDiff": (r) => (r.prev ? ((r.high || 0) - (r.low || 0)) / r.prev : 0),
      "-price": (r) => r.price || 0,
    }[sort];
    let out = rows.map((r, i) => [r, i]).sort((a, b) => keyf(b[0]) - keyf(a[0]) || a[1] - b[1]).map((x) => x[0]);
    if (limit) out = out.slice(0, limit);
    out.forEach((r, i) => { r.rank = i + 1; });
    return out;
  }

  root.Core = {
    FEE_RATE, NHI_RATE, NHI_THRESHOLD, WEEKDAYS, FREQ_ORDER, DEFAULT_SETTINGS, NOW,
    pyRound, fixed, money, signed, f2, fnum, fnumSigned, twNow, now, today, hm, dayNum, isoOf, addDays, weekday, daysBetween, monthDays, shortDay, tsToTw,
    isEtf, isBondEtf, sellTaxRate, calcFee, tradeAmount, calcTax, tickSize, sellNowEstimate, breakevenSellPrice, trialSell, priceForReturn,
    computePortfolio, sharesBefore, fifoLots, heldPeriodDividends, dividendPayout, autoDividendRecords,
    matchDividendRecords, reconcileDividends, RECON_OK, taxReport, taxCsvRows, exdivReminders, payReminders,
    statementText, parseYuantaStatement, compareStatement,
    classifyDividends, freqText, monthsText, divLabel,
    parseHolidays, TradingCalendar, CALENDAR, lastClosedTradingDay, recentMissingDays,
    priceLimits, limitState, tickRound, computeTradeLevels,
    SERIES_COLORS, dividendReport, assetSeries, seriesStats,
    HEALTH_LEVELS, adjustForDividends, dividendQuality, healthCheck, healthSummary,
    ORDER_SESSIONS, ORDER_STATUS, AP_NAMES, TIF_NAMES, reserveTarget, resolveSession, buildOrders, orderCost, maskAccount,
    holdingValues, HOT_RANKS, ETF_TYPES, etfType, sortBoard,
  };
})(typeof window !== "undefined" ? window : globalThis);
