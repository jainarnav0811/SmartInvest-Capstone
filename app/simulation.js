// Paper quotes only. Prices and costs use integer paise. Historical bars are read-only.
const PaperMarket = (() => {
  const nseClock = new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kolkata",year:"numeric",
    month:"2-digit",day:"2-digit",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  // NSE capital-market holiday circular 71775. Special sessions require their own hours.
  const marketHolidays = new Set(["2026-01-26","2026-03-03","2026-03-26","2026-03-31",
    "2026-04-03","2026-04-14","2026-05-01","2026-05-28","2026-06-26","2026-09-14",
    "2026-10-02","2026-10-20","2026-11-10","2026-11-24","2026-12-25"]);
  function regularMarket(now = new Date()) {
    const parts = Object.fromEntries(nseClock.formatToParts(now).map(({type,value})=>[type,value]));
    const date = parts.year+"-"+parts.month+"-"+parts.day;
    const minute = Number(parts.hour)*60+Number(parts.minute);
    return {date,open:parts.weekday!=="Sat" && parts.weekday!=="Sun" && !marketHolidays.has(date) &&
      minute>=9*60+15 && minute<15*60+30};
  }
  const clamp = (x, low, high) => Math.max(low, Math.min(high, x));

  // Fit the shock distribution and recent volatility to each stock separately.
  // Count actual observations, not padded days. Scale a multi-session move
  // by the square root of its gap before fitting daily volatility.
  function fit(bars = [], end = bars.length - 1) {
    const returns = [];
    let next;
    for (let i = Math.min(end,bars.length-1); i >= 0 && returns.length < 120; i--) {
      const bar = bars[i];
      if (!bar || bar.actual === false || bar.v === 0 || !(bar.c > 0)) continue;
      if (next !== undefined) {
        const move = Math.log(bars[next].c / bar.c) / Math.sqrt(next-i);
        returns.push(clamp(move, -.12, .12));
      }
      next = i;
    }
    returns.reverse();
    // Shrink short histories towards the practice default. With just one
    // recorded close there is no observed return to estimate volatility from.
    if (returns.length < 15) {
      const prior = (15-returns.length) * .018**2;
      const sigma = Math.sqrt(returns.reduce((v,x)=>v+x*x,prior)/15);
      return {sigma:clamp(sigma,.004,.065), shocks:[], samples:returns.length};
    }
    const mean = returns.reduce((sum, x) => sum + x, 0) / returns.length;
    const centered = returns.map(x => x - mean);
    const variance = centered.reduce((sum, x) => sum + x*x, 0) / centered.length;
    const recent = centered.reduce((v, x) => .94*v + .06*x*x, variance);
    return {
      sigma: clamp(Math.sqrt(recent), .004, .065),
      shocks: variance > 1e-10 ? centered.map(x => clamp(x / Math.sqrt(variance), -4, 4)) : [],
      samples: returns.length
    };
  }

  function createPath(close, model = fit(), random = Math.random) {
    if (!Number.isSafeInteger(close) || close <= 0) throw Error("Missing simulation anchor");
    const step = Math.max(1, Math.round(close / 25694));
    const bookSeed = Math.floor(random() * 4294967296);
    const normal = () => Math.sqrt(-2 * Math.log(1-random())) * Math.cos(2*Math.PI*random());
    // Accelerate a practice day into 1,500 updates. This is a training scenario,
    // not an estimate of actual one-second returns.
    const scale = model.sigma / Math.sqrt(1500);
    let variance = 1, logPrice = 0, tick = 0;
    const history = new Array(80);
    const slot = i => (i + history.length) % history.length;
    history[0] = close;
    let warm = close;
    for (let i = -1; i >= -12; i--) {
      warm *= Math.exp(scale * normal());
      history[slot(i)] = Math.max(1, Math.round(warm));
    }
    function advance() {
      const pool = model.shocks;
      const z = pool.length ? .8 * pool[Math.floor(random()*pool.length)] + .6 * normal() : normal();
      const shock = Math.sqrt(variance) * z;
      variance = clamp(.04 + .90*variance + .06*shock*shock, .25, 5);
      // Mild mean reversion with bounded practice prices.
      logPrice = clamp(.9995*logPrice + scale*shock, Math.log(.8), Math.log(1.2));
      history[slot(++tick)] = Math.max(1, Math.round(close * Math.exp(logPrice)));
    }
    return {
      close, step, bookSeed, advance,
      get tick() { return tick; },
      priceAt: i => history[slot(i)],
      get bid() {
        const price = history[slot(tick)];
        return price > step ? price - step : price;
      }
    };
  }

  // One path per stock per practice session. While mounted, the desk owns the
  // clock so orders always settle before the matching bid is shown elsewhere.
  function createMarket(barsFor, now = Date.now, clock = regularMarket, random = Math.random) {
    const paths = new Map();
    function get(symbol, close, date) {
      let entry = paths.get(symbol);
      const time = now();
      if (!entry || entry.date !== date || entry.path.close !== close) {
        entry = {date, path:createPath(close,fit(barsFor(symbol)),random), time, playing:true};
        paths.set(symbol,entry);
      }
      if (!entry.owner && entry.playing) {
        const elapsed = clamp(Math.floor((time-entry.time)/1000),0,22500);
        for (let n=0; n<elapsed; n++) entry.path.advance();
        if (elapsed) {
          entry.time += elapsed*1000;
          entry.bookBid = null;
        }
      }
      return entry;
    }
    function attach(symbol,close) {
      const entry = get(symbol,close,clock().date);
      const owner = entry.owner = {};
      return {
        path:entry.path, playing:entry.playing,
        publish(playing,bid) {
          if (entry.owner !== owner) return;
          entry.playing = playing;
          entry.bookBid = bid;
          entry.time = now();
        },
        release() {
          if (entry.owner === owner) { entry.owner = null; entry.time = now(); }
        }
      };
    }
    function mark(rows, account) {
      if (account.tradeReplay || !rows.length || rows.every(row=>row.unpriced)) return rows;
      const session = clock();
      if (!session.open) return rows;
      return rows.map(row => {
        if (row.unpriced) return row;
        const entry = get(row.s, Math.round(row.p*100), session.date);
        const bid = entry.bookBid ?? entry.path.bid;
        const cost = account.holdings[row.s].costPaise ?? Math.round(row.avg*row.qty*100);
        const profit = bid*row.qty - cost;
        return {...row, close:row.p, playing:entry.playing, p:bid/100,
          val:bid*row.qty/100, pnl:profit/100, pnlPct:cost ? profit/cost : 0};
      });
    }
    return {attach,mark};
  }
  return {fit,createPath,createMarket,regularMarket};
})();
