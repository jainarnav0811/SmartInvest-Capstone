const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const market = new Function(fs.readFileSync("app/simulation.js","utf8")+"\nreturn PaperMarket;")();

// Production uses fresh entropy. Fixed test streams make failures reproducible.
function stream(seed) {
  return () => ((seed = (Math.imul(1664525,seed)+1013904223) >>> 0) / 4294967296);
}
function history(size) {
  return Array.from({length:141},(_,i)=>({c:100+size*Math.sin(i),v:1000}));
}
const rows = [{s:"TCS",p:2470.70,qty:3,avg:2466.67}];
const acct = {holdings:{TCS:{costPaise:740000}},cash:20000};

test("volatility comes from recent bars only with a short-history fallback",()=>{
  const bars=history(3);
  const before=market.fit(bars,100);
  bars[101].c *= 100;
  assert.deepEqual(market.fit(bars,100),before);
  assert.equal(market.fit(bars).samples,120);
  assert.ok(before.sigma>market.fit(history(.6)).sigma*2);
  assert.equal(market.fit([],0).sigma,.018);
  assert.ok(Number.isFinite(market.fit(history(0)).sigma));
  bars[100].actual=false;
  assert.equal(market.fit(bars).samples,120);
  assert.equal(market.fit(bars,101).samples,100);
  assert.ok(market.fit([{c:100},{c:110}]).sigma > market.fit([{c:100},{c:101}]).sigma);
});

test("fitted volatility affects realised moves under identical random draws",()=>{
  function movement(size) {
    const path=market.createPath(100000,market.fit(history(size)),stream(42));
    let total=0;
    for(let i=1;i<=1000;i++){
      path.advance();
      total+=Math.abs(path.priceAt(i)-path.priceAt(i-1));
    }
    return total;
  }
  assert.ok(movement(3)>movement(.6)*2);
});

test("new sessions vary, do not mirror or repeat every 48 updates and retain the visible chart",()=>{
  const paths=new Set();
  for(let seed=1;seed<=100;seed++){
    const path=market.createPath(247070,market.fit(history(3)),stream(seed));
    const values=[path.priceAt(0)];
    for(let i=1;i<=200;i++){
      path.advance();
      values.push(path.priceAt(i));
      assert.ok(Number.isSafeInteger(values[i])&&values[i]>0);
      if(i>64)assert.equal(path.priceAt(i-64),values[i-64]);
    }
    assert.notDeepEqual(values.slice(0,48),values.slice(48,96));
    assert.notDeepEqual(values.slice(0,24),values.slice(25,49).reverse());
    paths.add(values.join(","));
  }
  assert.equal(paths.size,100);
});

test("the desk publishes its executable bid, applies exact cost and hands off the same path",()=>{
  let time=0;
  const clock=()=>({open:true,date:"2026-12-30"});
  const tape=market.createMarket(()=>history(2),()=>time,clock,stream(3));
  const desk=tape.attach("TCS",247070);
  desk.path.advance();
  desk.publish(false,245123);
  desk.release();
  time+=90000;
  const [mark]=tape.mark(rows,acct);
  assert.equal(mark.pnl,-46.31);
  assert.equal(mark.val,7353.69);
  assert.equal(mark.close,2470.70);
  const resumed=tape.attach("TCS",247070);
  assert.equal(resumed.playing,false);
  assert.equal(resumed.path,desk.path);
  resumed.publish(true,resumed.path.bid);
  time+=1000;
  assert.equal(tape.mark(rows,acct)[0].p,resumed.path.bid/100);
  assert.equal(resumed.path.tick,1);
  resumed.release();
  time+=3000;
  const [moved]=tape.mark(rows,acct);
  assert.equal(resumed.path.tick,4);
  assert.equal(moved.p,resumed.path.bid/100);
  assert.deepEqual(tape.mark(rows,acct),[moved]);
  assert.equal(acct.cash,20000);
  assert.equal(rows[0].p,2470.7);
});

test("replay and closed markets use recorded marks, a new day or close resets the path",()=>{
  const session={open:true,date:"2026-12-30"};
  const tape=market.createMarket(()=>[],()=>0,()=>session,stream(2));
  const first=tape.attach("TCS",247070);
  first.path.advance();
  first.release();
  assert.equal(tape.mark(rows,{...acct,tradeReplay:true}),rows);
  session.open=false;
  assert.equal(tape.mark(rows,acct),rows);
  session.date="2026-12-31";
  session.open=true;
  const next=tape.attach("TCS",247070);
  assert.equal(next.path.tick,0);
  assert.notEqual(next.path,first.path);
  assert.equal(tape.attach("TCS",247100).path.priceAt(0),247100);
});

test("the application and embedded ticket both include the shared engine at build time",()=>{
  const app=fs.readFileSync("app/SmartInvest.template.html","utf8");
  const desk=fs.readFileSync("app/order-ticket.html","utf8");
  assert.match(app,/INSERT_PAPER_MARKET/);
  assert.match(desk,/src="\.\/simulation\.js"/);
  assert.doesNotMatch(app+desk,/samplePrices|sampleWarmup/);
  assert.match(app,/useSimulatedRows\(baseRows,a,o==="overview"\|\|o==="portfolio"/);
  assert.match(app,/createElement\(Bh,\{[^}]*rows:S,total:P/);
  assert.match(app,/createElement\(\$h,\{[^}]*rows:S,total:P/);
});
