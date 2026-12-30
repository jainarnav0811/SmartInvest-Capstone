// Run after build_html.py --all-nse. Exercise the real stock loader without
// keeping thousands of expanded indicator arrays resident in one browser.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const read = name => fs.readFileSync(name,"utf8").replaceAll("\r\n","\n");
const page = read("site/index.html");
const app = read("app/SmartInvest.template.html");
const sim = read("app/simulation.js").trim();
assert(page.includes(sim) && read("site/previews/order-ticket.html").includes(sim));
const data = name => JSON.parse(page.split("window."+name+"=")[1].split(";</script>")[0].split(";window.")[0]);
const catalogue = data("SI_CATALOGUE");
const prices = data("SI_PRICES");
const active = Object.keys(catalogue).filter(s=>!catalogue[s].archived);
assert(active.length>1000);
const heatmap = JSON.parse(read("site/heatmap.json"));
assert.deepEqual(heatmap.stocks.map(row=>row[0]).sort(),[...active].sort());
function section(start,end) {
  const i=app.indexOf(start),j=app.indexOf(end,i);
  assert(i>=0 && j>i,start);
  return app.slice(i,j);
}
function fn(name) {
  const start="function "+name+"(";
  return section(start,"\n}")+"\n}\n";
}
const api = new Function("nseCatalogue","prices","fetch",[
  sim,
  "const de=prices.d, Mt=de.length, mt=Object.keys(prices.s), nseSymbols=Object.keys(nseCatalogue).filter(s=>!nseCatalogue[s].archived);",
  "const replayIndex=new Map(de.map((d,i)=>[d,i])), pendingHistories=new Map(), Y={}, ke={}, _=Object.create(null);",
  "const "+section("Nu=(closes","var ke=lazyStockData"),
  section("const tickerSymbols=","function NseStockPicker"),
  ...["hasReplayPrice","sessionQuote","practiceQuote","positionMark","loadNseArchive","loadStockHistory","marketTicker","applyDeskFill"].map(fn),
  section("const paperFeeBps","function paperOrderAmounts"),
  "const Mc="+section("Mc=(e,t)=>",",ln=()=>").slice(3)+";",
  "return {PaperMarket,findNseStocks,marketTicker,loadStockHistory,practiceQuote,applyDeskFill,_,ke,Y};"
].join("\n"))(catalogue,prices,async url=>{
  const name=decodeURIComponent(url.split("?")[0]);
  assert(/^\.\/history\/[^/\\]+\.json$/.test(name));
  return {ok:true,json:()=>JSON.parse(read("site/"+name))};
});
async function run(){
  const latest=JSON.parse(read("site/latest-close.json"));
  const ticker=api.marketTicker({date:latest.date,stocks:Object.fromEntries(
    Object.entries(latest.stocks).map(([s,row])=>[s,[...row,true]]))});
  assert.deepEqual(ticker.items.map(q=>q.s).sort(),[...active].sort());
  let prior=0,short=0,defaultOnly=0;
  for(const s of active){
    assert.equal(api.findNseStocks(s.toLowerCase())[0],s,s);
    if(prices.s[s]){
      api.Y[s]={first:0};
      api._[s]=prices.s[s].map(([o,h,l,c,v])=>({o,h,l,c,v}));
    }else{
      await api.loadStockHistory(s);
      assert.equal(api.ke[s].closes.length,prices.d.length,s);
    }
    const quote=api.practiceQuote(s);
    assert(quote?.price>0,s);
    assert.equal(quote.date,catalogue[s].date,s);
    assert.equal(quote.price,catalogue[s].bar[3],s);
    if(quote.date!==latest.date)prior++;
    const model=api.PaperMarket.fit(api._[s]);
    if(!model.samples)defaultOnly++;
    else if(model.samples<15)short++;
    const tape=api.PaperMarket.createMarket(()=>api._[s],()=>0,()=>({date:latest.date,open:true}));
    const desk=tape.attach(s,Math.round(quote.price*100));
    const price=desk.path.close+desk.path.step;
    const {account}=api.applyDeskFill({cash:1e7,holdings:{},txns:[],equity:[1e7]},s,"current",latest.date,
      {id:"sample",side:"buy",qty:1,value:price,price});
    assert(account,s);
    const row={s,p:quote.price,qty:1,avg:account.holdings[s].avg};
    for(let i=0;i<100;i++){
      desk.path.advance();
      const bid=desk.path.bid;
      assert(Number.isSafeInteger(bid)&&bid>0,s);
      desk.publish(true,bid);
      const [mark]=tape.mark([row],account);
      assert.equal(mark.p,bid/100,s);
      assert.equal(mark.pnl,(bid-account.holdings[s].costPaise)/100,s);
    }
    desk.release();
    delete api._[s];delete api.ke[s];delete api.Y[s];
  }
  console.log("Checked",active.length,"stocks including",prior,"earlier closes,",short,"short histories and",defaultOnly,"without measured returns.");
}
run().catch(error=>{console.error(error);process.exitCode=1});
