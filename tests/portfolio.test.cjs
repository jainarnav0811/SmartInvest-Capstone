const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const template = fs.readFileSync("app/SmartInvest.template.html", "utf8");
const ticket = fs.readFileSync("app/order-ticket.html", "utf8");
function between(source, start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i);
  assert.ok(i >= 0 && j > i);
  return source.slice(i, j);
}
const portfolio = new Function("Date", "l",
  between(template, "const siTape=", "function positionMark(") +
  "return {siTape,useSimulatedRows};");
const desk = new Function("symbol", "referenceClose",
  "const anchored=true,sessionOffset=()=>0;" +
  between(ticket, "const samplePrices", "let market =") +
  between(ticket, "function priceAt(", "const quote =") +
  "return tick=>Math.max(1,priceAt(tick)-depthStep);");

test("portfolio follows the desk price path through both turns", () => {
  const {siTape} = portfolio({now:()=>0});
  for (const [symbol,close] of [["TCS",247070],["ITC",29828],["LOW",102]]) {
    const bid = desk(symbol,close);
    for (let tick=0; tick<100; tick++) {
      assert.equal(siTape.read(symbol,close,tick*1000).bid,bid(tick));
    }
  }
});

test("paused bid and exact cost survive tab changes without changing replay or cash", () => {
  const {siTape,useSimulatedRows} = portfolio({now:()=>5000}, {
    useReducer:()=>[],useEffect:()=>{}
  });
  siTape.regularMarket = ()=>({open:true});
  siTape.publish("TCS",247070,4,false,245123);
  const rows = [{s:"TCS",p:2470.7,qty:3}];
  const acct = {holdings:{TCS:{costPaise:740000}},cash:20000};
  const [mark] = useSimulatedRows(rows,acct,true);
  assert.equal(mark.pnl,-46.31);
  assert.equal(mark.val,7353.69);
  assert.equal(acct.cash,20000);
  assert.equal(siTape.read("TCS",247070,90000).bid,245123);
  assert.equal(useSimulatedRows(rows,{...acct,tradeReplay:true},true),rows);
  siTape.regularMarket = ()=>({open:false});
  assert.equal(useSimulatedRows(rows,acct,true),rows);
});
