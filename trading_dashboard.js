export function renderTradingDashboardHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>SANJU Trading Terminal v4</title>
<script src="https://unpkg.com/lightweight-charts@4.1.3/dist/lightweight-charts.standalone.production.js"></script>
<style>
  *{box-sizing:border-box} body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#070d19;color:#e2e8f0;padding:12px}
  .wrap{max-width:960px;margin:0 auto;display:grid;gap:12px}
  .card{background:#0f172a;border:1px solid #1e293b;border-radius:14px;padding:14px}
  .top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
  h1{margin:0;font-size:18px;color:#38bdf8} h2{margin:0 0 10px;font-size:14px;color:#7dd3fc}
  .btns{display:flex;flex-wrap:wrap;gap:8px}
  button,a.btn{background:#1e293b;color:#f8fafc;border:1px solid #334155;border-radius:10px;padding:8px 12px;font-size:12px;font-weight:700;cursor:pointer;text-decoration:none}
  button.green{background:#16a34a;border-color:#22c55e} button.blue{background:#0284c7;border-color:#38bdf8} button.red{background:#b91c1c;border-color:#ef4444}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}
  .kpi{background:#0b1220;border:1px solid #1e293b;border-radius:10px;padding:10px}
  .kpi .lbl{font-size:11px;color:#94a3b8} .kpi .val{font-size:15px;font-weight:800;margin-top:4px}
  .badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700}
  .b-green{background:#14532d;color:#86efac} .b-red{background:#7f1d1d;color:#fca5a5} .b-amber{background:#78350f;color:#fde68a}
  #chart{width:100%;height:320px;border-radius:10px;overflow:hidden}
  .an-grid{display:grid;gap:8px;margin-top:10px}
  .an-item{background:#0b1220;border-left:3px solid #38bdf8;border-radius:8px;padding:8px 10px;font-size:12px;line-height:1.45}
  .an-item b{color:#f8fafc;margin-right:4px}
  .trade-row{background:#0b1220;border:1px solid #1e293b;border-radius:10px;padding:10px;margin-bottom:8px}
  .row-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;font-size:13px;font-weight:700}
  .row-meta{font-size:12px;color:#cbd5e1;margin-top:6px}
  .risk-form{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  input{background:#0b1220;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:8px;width:110px;font-size:13px}
  #toast{font-size:12px;color:#86efac;min-height:16px}
</style>
</head>
<body>
<div class="wrap">
  <div class="card top">
    <h1>📈 SANJU Trading Terminal v4</h1>
    <div class="btns">
      <a class="btn" href="/">⬅ Back</a>
      <button class="green" onclick="doAction('test_alert')">🧪 Test WhatsApp Alert</button>
      <button class="blue" onclick="doAction('scan_now')">🔍 Scan Now</button>
      <button onclick="loadData()">🔄 Refresh</button>
    </div>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="lbl">Daily Kill-Switch</div><div class="val" id="kKill">...</div></div>
    <div class="kpi"><div class="lbl">Today UTC Net R</div><div class="val" id="kNetR">...</div></div>
    <div class="kpi"><div class="lbl">BTC Regime</div><div class="val" id="kBtc">...</div></div>
    <div class="kpi"><div class="lbl">Feed / Pairs</div><div class="val" id="kFeed">...</div></div>
  </div>
  <div id="toast"></div>
  <div class="card">
    <div class="top" style="margin-bottom:8px">
      <h2 id="chartTitle" style="margin:0">BTCUSDT — 5m Chart</h2>
      <div class="btns">
        <button onclick="loadChart(currentSymbol,'5')">5m</button>
        <button onclick="loadChart(currentSymbol,'15')">15m</button>
        <button onclick="loadChart(currentSymbol,'240')">4H</button>
      </div>
    </div>
    <div id="chart"></div>
    <div id="analysisBox" class="an-grid"></div>
  </div>
  <div class="card"><h2>⚡ Active &amp; Pending Trades (Max 2)</h2><div id="activeList">Loading...</div></div>
  <div class="card">
    <h2>⚖️ Risk &amp; Capital Config (Safe Default: 1.0%)</h2>
    <div class="risk-form">
      <label>Balance ($): <input id="rBal" type="number" step="1" /></label>
      <label>Risk (%): <input id="rPct" type="number" step="0.1" /></label>
      <button class="green" onclick="saveRisk()">Update Risk</button>
      <button class="red" onclick="doAction('clear_bad')">Clean Bad Symbols</button>
    </div>
    <div id="riskWarn" style="font-size:12px;color:#fbbf24;margin-top:6px"></div>
  </div>
  <div class="card"><h2>📋 Recent Trade Journal</h2><div id="journalList">Loading...</div></div>
</div>
<script>
let currentSymbol='BTCUSDT', currentTf='5', chart=null, candleSeries=null, priceLines=[];
function toast(msg,err){const e=document.getElementById('toast');e.style.color=err?'#fca5a5':'#86efac';e.textContent=msg;}
function initChart(){
  if(chart)return; const el=document.getElementById('chart');
  chart=LightweightCharts.createChart(el,{width:el.clientWidth,height:320,layout:{background:{color:'#070d19'},textColor:'#cbd5e1'},grid:{vertLines:{color:'#1e293b'},horzLines:{color:'#1e293b'}},timeScale:{timeVisible:true,secondsVisible:false}});
  candleSeries=chart.addCandlestickSeries({upColor:'#22c55e',downColor:'#ef4444',borderVisible:false,wickUpColor:'#22c55e',wickDownColor:'#ef4444'});
  window.addEventListener('resize',()=>chart.applyOptions({width:el.clientWidth}));
}
async function doAction(action){
  toast('Running '+action+'...',false);
  const res=await fetch('/api/trading-action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action})});
  const d=await res.json();
  toast(d.ok?('✅ '+(d.message||d.jid||'Done')):('❌ '+(d.error||d.message)),!d.ok);
  loadData();
}
async function saveRisk(){
  const res=await fetch('/api/trading-action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'update_risk',balance:+document.getElementById('rBal').value,riskPercent:+document.getElementById('rPct').value})});
  const d=await res.json(); document.getElementById('riskWarn').textContent=d.warning||''; toast(d.ok?'✅ Risk updated':'❌ Failed',!d.ok); loadData();
}
async function loadChart(sym,tf){
  initChart(); currentSymbol=sym||currentSymbol; currentTf=tf||currentTf;
  document.getElementById('chartTitle').textContent=currentSymbol+' — '+currentTf+'m Chart';
  const d=await (await fetch('/api/trading-chart?symbol='+encodeURIComponent(currentSymbol)+'&tf='+encodeURIComponent(currentTf))).json();
  if(!Array.isArray(d.candles)||!d.candles.length)return;
  candleSeries.setData(d.candles); priceLines.forEach(l=>candleSeries.removePriceLine(l)); priceLines=[];
  const tr=d.trade, box=document.getElementById('analysisBox');
  if(tr){
    priceLines.push(candleSeries.createPriceLine({price:tr.entry,color:'#38bdf8',lineWidth:2,title:'ENTRY'}));
    priceLines.push(candleSeries.createPriceLine({price:tr.activeSL||tr.sl,color:'#ef4444',lineWidth:2,title:'SL'}));
    priceLines.push(candleSeries.createPriceLine({price:tr.tp1,color:'#f59e0b',lineWidth:1,lineStyle:2,title:'TP1'}));
    priceLines.push(candleSeries.createPriceLine({price:tr.tp2,color:'#22c55e',lineWidth:2,title:'TP2'}));
    const targetTime=d.candles.reduce((b,c)=>Math.abs(c.time-(tr.entryCandleTime||c.time))<Math.abs(b-(tr.entryCandleTime||c.time))?c.time:b,d.candles[d.candles.length-1].time);
    candleSeries.setMarkers([{time:targetTime,position:tr.direction==='SHORT'?'aboveBar':'belowBar',color:tr.direction==='SHORT'?'#ef4444':'#22c55e',shape:tr.direction==='SHORT'?'arrowDown':'arrowUp',text:'ENTRY '+tr.direction+' '+Number(tr.entry).toFixed(4)}]);
    box.innerHTML='<div class="an-item"><b>1. HTF 4H CRT:</b> '+tr.crtReason+'</div><div class="an-item"><b>2. Order Flow:</b> '+tr.ofReason+'</div><div class="an-item"><b>3. LTF Sniper:</b> '+tr.ltfReason+'</div><div class="an-item"><b>4. Size &amp; Lev:</b> $'+Number(tr.positionSizeUSD).toFixed(2)+' ('+tr.requiredLeverage+'x'+(tr.leverageCapped?' MAX':'')+')</div>';
  } else {
    candleSeries.setMarkers([]);
    box.innerHTML='<div class="an-item">No active trade on <b>'+currentSymbol+'</b>. Showing live market candles.</div>';
  }
  chart.timeScale().fitContent();
}
async function loadData(){
  const d=await (await fetch('/api/trading-data')).json();
  document.getElementById('kKill').innerHTML=d.dailyStats.locked?'<span class="badge b-red">🔴 LOCKED</span>':'<span class="badge b-green">🟢 CLEAR</span>';
  document.getElementById('kNetR').textContent=(d.dailyStats.netR>0?'+':'')+d.dailyStats.netR+'R ('+d.dailyStats.wins+'W/'+d.dailyStats.losses+'L)';
  document.getElementById('kBtc').textContent=d.state.btcRegime.state+' $'+Math.round(d.state.btcRegime.price||0);
  document.getElementById('kFeed').textContent=(d.state.dataSource||'NONE')+' ('+(d.state.topPairsCount||0)+')';
  document.getElementById('rBal').value=d.riskConfig.balance; document.getElementById('rPct').value=d.riskConfig.riskPercent;
  document.getElementById('riskWarn').textContent=d.riskConfig.riskPercent>2?'⚠️ Risk > 2% is aggressive. Recommended: 1.0%.':'';
  document.getElementById('activeList').innerHTML=!(d.activeTrades&&d.activeTrades.length)?('<div style="font-size:12px;color:#94a3b8">No active trades. Last scan: '+(d.state.lastScanSummary||'N/A')+'</div>'):d.activeTrades.map(t=>'<div class="trade-row"><div class="row-head"><span>'+t.symbol+' ('+t.direction+') <span class="badge b-amber">'+t.status+'</span></span><button class="blue" data-sym="'+t.symbol+'" onclick="loadChart(this.dataset.sym,&quot;5&quot;)">📊 View Chart</button></div><div class="row-meta">Entry: '+t.entry+' | SL: '+(t.activeSL||t.sl)+' | TP1: '+t.tp1+' | TP2: '+t.tp2+' | Size: $'+Number(t.positionSizeUSD).toFixed(2)+' ('+t.requiredLeverage+'x)</div></div>').join('');
  document.getElementById('journalList').innerHTML=!(d.journal&&d.journal.length)?'<div style="font-size:12px;color:#94a3b8">No closed trades yet.</div>':d.journal.slice(0,10).map(t=>'<div class="trade-row"><div class="row-head"><span>'+t.symbol+' ('+t.direction+')</span><span class="badge '+(t.realizedR>0?'b-green':'b-red')+'">'+t.outcome+' ('+(t.realizedR>0?'+':'')+t.realizedR+'R)</span></div></div>').join('');
}
loadData(); loadChart('BTCUSDT','5'); setInterval(loadData,30000);
</script>
</body>
</html>`;
}
