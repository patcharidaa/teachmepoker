/* Pocket Lab — Tracker: saves every hand you play, computes PokerTracker-style
   stats, finds leaks, and reviews each decision. Load AFTER bots.js. */
(function(){
"use strict";
const PL=window.PL=window.PL||{},KEY="pocketlab.hands.v1",CAP=1000,SESSION=Date.now();
const ct=c=>c.r+c.s,card=s=>({r:s[0],s:s[1]});
const esc=s=>String(s).replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]));
let hands=[],rec=null,tab="stats",openId=null,scope="session";
try{hands=JSON.parse(localStorage.getItem(KEY)||"[]")}catch(e){hands=[]}
function save(){
 try{if(hands.length>CAP)hands=hands.slice(-CAP);localStorage.setItem(KEY,JSON.stringify(hands))}
 catch(e){try{hands=hands.slice(-Math.floor(hands.length/2));localStorage.setItem(KEY,JSON.stringify(hands))}catch(_){}}
}
const equity=()=>{try{return(PL.rangeEquity||estimateEquity)(0,350)}catch(e){return null}};

/* ---------- Recording ---------- */
function begin(){
 const h=G.players[0];if(!h||h.hole.length<2||G.handOver)return;
 rec={id:Date.now()+"-"+G.hand,ts:Date.now(),n:activeIndices().length,bb:G.bb,pos:positionLabel(0),hole:h.hole.map(ct),
  start:h.stack+G.contrib[0],board:[],acts:[],dec:[],names:G.players.map(p=>p.name),pers:G.players.map(p=>p.personality?.name||"")};
}
function finalize(){
 const h=G.players[0];
 Object.assign(rec,{net:h.stack-rec.start,board:G.board.map(ct),showdown:live().length>1,hf:h.folded,won:G.winners.includes(0),mode:$("mode").value,
  shown:G.players.map((p,i)=>i&&!p.folded&&!p.eliminated&&p.reveal?{n:p.name,per:p.personality?.name||"",c:p.hole.map(ct)}:null).filter(Boolean)});
 hands.push(rec);rec=null;save();refresh();
}
const _newHand=newHand;
newHand=function(isNew){
 const before=G.hand,out=_newHand.apply(this,arguments);
 if(G.hand!==before){rec=null;begin()}
 return out;
};
const _take=takeAction;
takeAction=function(i,type,target){
 if(!rec||!G.actionable||G.turn!==i||G.handOver)return _take.apply(this,arguments);
 const p=G.players[i],pre={s:G.street,pot:G.pot,tc:callAmount(i),hi:G.highest,c0:G.contrib[i],bd:G.board.map(ct)};
 if(i===0){pre.eq=equity();pre.k=live().length-1;pre.r=rec.acts.filter(a=>a.s==="Preflop"&&a.t==="raise").length}
 const len=G.actionLog.length,out=_take.apply(this,arguments);
 if(G.actionLog.length>len){
  const la=G.lastAction,paid=G.contrib[i]-pre.c0;
  const t=p.folded?"fold":la.highest>pre.hi?"raise":paid>0?"call":"check",a=t==="raise"?la.highest:paid;
  rec.acts.push({s:pre.s,i,t,a,pot:pre.pot,tc:pre.tc});
  if(i===0)rec.dec.push({s:pre.s,pos:rec.pos,bd:pre.bd,pot:pre.pot,tc:pre.tc,eq:pre.eq,k:pre.k,r:pre.r,t,a,ix:rec.acts.length-1});
 }
 if(G.handOver&&rec)finalize();
 return out;
};

/* ---------- Stats ---------- */
const BENCH={vpip:[20,28],pfr:[15,23],b3:[5,9],af:[2,3.5],cb:[55,75],fb:[40,58],wtsd:[24,31],wsd:[50,58]};
function stats(list){
 const S={hands:list.length,net:0,vpip:0,pfr:0,b3:0,b3o:0,cb:0,cbo:0,fb:0,fbo:0,saw:0,wtsd:0,wsd:0,bets:0,calls:0};
 for(const h of list){
  S.net+=h.net/h.bb;
  const pre=h.acts.filter(a=>a.s==="Preflop");let raises=0,last=-1,vp=0,pf=0;
  for(const a of pre){
   if(a.i===0){
    if(a.t==="call"||a.t==="raise")vp=1;
    if(a.t==="raise")pf=1;
    if(raises===1&&a.tc>0){S.b3o++;if(a.t==="raise")S.b3++}
   }
   if(a.t==="raise"){raises++;last=a.i}
  }
  S.vpip+=vp;S.pfr+=pf;
  if(h.board.length>=3&&!pre.some(a=>a.i===0&&a.t==="fold")){
   S.saw++;
   if(h.showdown&&!h.hf){S.wtsd++;if(h.won)S.wsd++}
   if(last===0){
    const fl=h.acts.filter(a=>a.s==="Flop"),a=fl.find(x=>x.i===0);
    if(a&&!fl.slice(0,fl.indexOf(a)).some(x=>x.t==="raise")){S.cbo++;if(a.t==="raise")S.cb++}
   }
  }
  for(const a of h.acts)if(a.s!=="Preflop"&&a.i===0){
   if(a.t==="raise")S.bets++;else if(a.t==="call")S.calls++;
   if(a.tc>0){S.fbo++;if(a.t==="fold")S.fb++}
  }
 }
 const P=(n,d)=>d?n/d*100:null;
 S.rows=[
  {k:"vpip",label:"VPIP",v:P(S.vpip,S.hands),n:S.hands,min:25,unit:"%"},
  {k:"pfr",label:"PFR",v:P(S.pfr,S.hands),n:S.hands,min:25,unit:"%"},
  {k:"b3",label:"3-bet",v:P(S.b3,S.b3o),n:S.b3o,min:10,unit:"%"},
  {k:"af",label:"Aggression (postflop)",v:S.calls?S.bets/S.calls:S.bets?S.bets:null,n:S.bets+S.calls,min:15,unit:""},
  {k:"cb",label:"C-bet",v:P(S.cb,S.cbo),n:S.cbo,min:10,unit:"%"},
  {k:"fb",label:"Fold vs bet (postflop)",v:P(S.fb,S.fbo),n:S.fbo,min:12,unit:"%"},
  {k:"wtsd",label:"Went to showdown",v:P(S.wtsd,S.saw),n:S.saw,min:20,unit:"%"},
  {k:"wsd",label:"Won at showdown",v:P(S.wsd,S.wtsd),n:S.wtsd,min:10,unit:"%"}
 ];
 for(const r of S.rows){
  const [lo,hi]=BENCH[r.k],tol=r.k==="af"?.8:4;
  r.t=r.v==null||r.n<r.min?"low":r.v>=lo&&r.v<=hi?"ok":r.v>=lo-tol&&r.v<=hi+tol?"warn":"bad";
  r.bench=lo+"–"+hi+r.unit;
 }
 S.map=Object.fromEntries(S.rows.map(r=>[r.k,r]));
 S.bb100=S.hands?S.net/S.hands*100:0;
 return S;
}
PL.heroProfile=()=>{
 const S=stats(hands.slice(-150));
 return S.fbo>=12?{n:S.fbo,foldToBet:S.fb/S.fbo,af:S.calls?S.bets/S.calls:3}:null;
};

/* ---------- Leak rules (from your stats) ---------- */
function statLeaks(S){
 const m=S.map,ok=k=>m[k].t!=="low",v=k=>m[k].v,out=[];
 const add=(title,detail,tip)=>out.push({title,detail,tip});
 if(ok("vpip")&&v("vpip")>BENCH.vpip[1]+4)add("Playing too many hands",`VPIP ${v("vpip").toFixed(0)}% (typical ${m.vpip.bench}).`,"Fold the bottom of your range, especially offsuit hands from early position. Marginal hands out of position lose the most money.");
 if(ok("vpip")&&v("vpip")<BENCH.vpip[0]-4)add("Playing too tight",`VPIP ${v("vpip").toFixed(0)}% (typical ${m.vpip.bench}).`,"Add suited aces, suited connectors and small pairs in late position. Opponents can steal from you freely.");
 if(ok("vpip")&&ok("pfr")&&v("vpip")-v("pfr")>10)add("Too passive before the flop",`You enter ${v("vpip").toFixed(0)}% of pots but raise only ${v("pfr").toFixed(0)}%.`,"Stop limping and cold-calling. Most hands you play should be a raise or a fold.");
 if(ok("b3")&&v("b3")<BENCH.b3[0]-2)add("Rarely 3-betting",`3-bet ${v("b3").toFixed(0)}% (typical ${m.b3.bench}).`,"Re-raise your premiums and a few suited-ace bluffs, or opponents can open wide against you for free.");
 if(ok("b3")&&v("b3")>BENCH.b3[1]+5)add("3-betting too much",`3-bet ${v("b3").toFixed(0)}%.`,"Keep 3-bets for strong value hands and a small number of blocker bluffs.");
 if(ok("af")&&v("af")<1.5)add("Too passive after the flop",`Aggression factor ${v("af").toFixed(1)} (typical ${m.af.bench}).`,"You call more than you bet. Bet your strong hands and your draws instead of waiting for the next card.");
 if(ok("af")&&v("af")>4.5)add("Over-aggressive after the flop",`Aggression factor ${v("af").toFixed(1)}.`,"Check back more medium-strength hands and bluff less into players who won't fold.");
 if(ok("cb")&&v("cb")<40)add("Giving up on the flop",`C-bet ${v("cb").toFixed(0)}% (typical ${m.cb.bench}).`,"When you raised preflop and the flop is heads-up, a small bet works often. Opponents miss most flops.");
 if(ok("cb")&&v("cb")>85)add("C-betting everything",`C-bet ${v("cb").toFixed(0)}%.`,"Check boards that hit callers' ranges, especially against several players.");
 if(ok("fb")&&v("fb")>65)add("Folding too much to bets",`You fold ${v("fb").toFixed(0)}% of the time when facing a postflop bet.`,"Opponents can bluff you profitably. Call or raise more with any pair or draw when the price is good.");
 if(ok("fb")&&v("fb")<25)add("Calling too much",`You fold only ${v("fb").toFixed(0)}% when facing a bet.`,"Fold weak pairs and missed draws to large bets, as calls need equity to justify the price.");
 if(ok("wtsd")&&v("wtsd")>35)add("Too many showdowns",`WTSD ${v("wtsd").toFixed(0)}% (typical ${m.wtsd.bench}).`,"You're paying to see cards. Fold marginal hands on the turn and river when facing big bets.");
 if(ok("wsd")&&v("wsd")<45)add("Losing at showdown",`Won only ${v("wsd").toFixed(0)}% of showdowns (typical ${m.wsd.bench}).`,"You're reaching showdown with hands that are often behind. Tighten your river calls.");
 return out;
}

/* ---------- Decision review ---------- */
const CAT={
 loose:["Opening too loose","Weak offsuit or unconnected hands lose money from this seat. Late position lets you play more, not everything."],
 limp:["Limping","Limping rarely wins. Raise to take the initiative or fold."],
 tight:["Folding profitable opens","Raising hands like suited aces and connectors from late position steals blinds and is a major source of profit."],
 looseCall:["Calling raises with weak hands","Dominated hands lose big pots. Continue with hands that make strong pairs or draws and fold the rest."],
 premFold:["Folding a premium hand preflop","Hands this strong are almost always a raise or call against one opponent."],
 noOdds:["Calling without the right price","Compare your equity to the pot-odds requirement. If equity is lower, calling loses chips in the long run."],
 overfold:["Folding when the price was right","Your equity was above the break-even point, so calling made money on average."],
 missVal:["Missing value bets","With a strong hand against few opponents, betting gets paid by worse hands."],
 multiBluff:["Bluffing into several players","More opponents means someone is more likely to call. Save bluffs for heads-up pots."]
};
function F(id,d,ev){return{id,ev:ev||0,ix:d.ix,title:CAT[id][0],tip:CAT[id][1]}}
function judge(h,d){
 const out=[],bb=h.bb,OPEN=PL.OPEN||{},chen=PL.chen;
 if(d.s==="Preflop"){
  if(!chen)return out;
  const hole=h.hole.map(card),ch=chen(hole),thr=OPEN[d.pos]??6;
  if(d.r===0){
   if((d.t==="raise"||d.t==="call")&&d.pos!=="big blind"&&ch<thr-1.5&&!(d.t==="call"&&d.pos==="small blind"))out.push(F("loose",d));
   else if(d.t==="call"&&d.pos!=="small blind")out.push(F("limp",d));
   else if(d.t==="fold"&&ch>=thr+1.5&&["cutoff","button","small blind"].includes(d.pos))out.push(F("tight",d));
  }else{
   const need=8.5+(d.r-1)*2.5-(d.pos==="big blind"?1.5:0);
   if(d.t==="call"&&ch<need-1.5&&d.tc/(d.pot+d.tc)>.18)out.push(F("looseCall",d));
   if(d.t==="fold"&&ch>=12)out.push(F("premFold",d));
  }
 }else if(d.eq!=null){
  const odds=d.tc/(d.pot+d.tc||1);
  if(d.tc>0){
   const ev=(d.eq*(d.pot+d.tc)-d.tc)/bb;
   if(d.t==="call"&&d.eq<odds-.06&&ev<-.4)out.push(F("noOdds",d,-ev));
   if(d.t==="fold"&&d.eq>odds+.07&&ev>.5)out.push(F("overfold",d,ev));
   if(d.t==="raise"&&d.eq<.25&&d.k>=2)out.push(F("multiBluff",d));
  }else if(d.t==="check"&&d.eq>=.72&&d.k<=2)out.push(F("missVal",d,.25*d.pot/bb));
 }
 return out;
}
function decisionLeaks(list){
 const m={};
 for(const h of list)for(const d of h.dec)for(const f of judge(h,d)){
  const e=m[f.id]||(m[f.id]={id:f.id,title:f.title,tip:f.tip,n:0,ev:0});e.n++;e.ev+=f.ev;
 }
 return Object.values(m).sort((a,b)=>(b.ev+b.n*.3)-(a.ev+a.n*.3));
}

/* ---------- UI ---------- */
const CSS=`#plTracker .pl-tabs{display:flex;gap:6px;margin:8px 0}
#plTracker .pl-tabs button{flex:1;padding:6px 4px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;border-radius:8px;cursor:pointer}
#plTracker .pl-tabs button.on{background:rgba(127,127,127,.25);font-weight:700}
#plTracker select{width:100%}
#plTracker .pl-row{display:grid;grid-template-columns:1fr auto auto;gap:10px;padding:5px 0;border-bottom:1px solid rgba(127,127,127,.18);font-size:13px}
#plTracker .pl-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px}
#plTracker .ok{background:#3fb950}#plTracker .warn{background:#d29922}#plTracker .bad{background:#f85149}#plTracker .low{background:#8b949e}
#plTracker .pl-card{border:1px solid rgba(127,127,127,.3);border-radius:10px;padding:8px 10px;margin:8px 0;font-size:13px;line-height:1.4}
#plTracker .pl-muted{opacity:.7;font-size:12px}
#plTracker .pl-foot{display:flex;gap:8px;margin-top:10px}
#plTracker details{border:1px solid rgba(127,127,127,.3);border-radius:10px;padding:6px 10px;margin:6px 0;font-size:13px}
#plTracker summary{cursor:pointer;display:flex;justify-content:space-between;gap:8px}
#plTracker .pl-dec{padding:6px 0;border-top:1px solid rgba(127,127,127,.18)}
#plTracker .pos{color:#3fb950}#plTracker .neg{color:#f85149}`;
const list=()=>scope==="session"?hands.filter(h=>h.ts>=SESSION):scope==="100"?hands.slice(-100):hands;
const bbf=n=>(n>=0?"+":"")+n.toFixed(1);
const cls=n=>n>=0?"pos":"neg";
function chart(L){
 if(L.length<2)return "";
 let c=0;const pts=[0,...L.map(h=>c+=h.net/h.bb)],mn=Math.min(...pts,0),mx=Math.max(...pts,0),W=300,H=80,sp=mx-mn||1;
 const xy=pts.map((y,i)=>`${(i/(pts.length-1)*W).toFixed(1)},${(H-(y-mn)/sp*(H-8)-4).toFixed(1)}`).join(" "),z=(H-(0-mn)/sp*(H-8)-4).toFixed(1);
 return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:80px"><line x1="0" x2="${W}" y1="${z}" y2="${z}" stroke="currentColor" stroke-opacity=".3" stroke-dasharray="4 3"/><polyline points="${xy}" fill="none" stroke="#3fb950" stroke-width="2"/></svg><div class="pl-muted">Cumulative result in big blinds</div>`;
}
function statsView(L,S){
 const rows=S.rows.map(r=>`<div class="pl-row"><span><span class="pl-dot ${r.t}"></span>${r.label}</span><b>${r.v==null?"–":r.k==="af"?r.v.toFixed(1):r.v.toFixed(0)+"%"}</b><span class="pl-muted">${r.bench} · n=${r.n}</span></div>`).join("");
 return `<div class="pl-card"><b>${S.hands} hands</b> · <span class="${cls(S.net)}">${bbf(S.net)} bb</span> · ${bbf(S.bb100)} bb/100</div>${chart(L)}${rows}<div class="pl-muted" style="margin-top:6px">Targets are typical 6-max winning ranges. Grey dots mean the sample is too small to judge.</div>`;
}
function leaksView(L,S){
 const a=statLeaks(S),b=decisionLeaks(L);
 let out=L.length<20?`<div class="pl-muted">Leaks get more reliable after about 30 hands.</div>`:"";
 out+=`<b>From your stats</b>`+(a.length?a.map(x=>`<div class="pl-card"><b>${x.title}</b><br>${x.detail}<br><span class="pl-muted">Fix: ${x.tip}</span></div>`).join(""):`<div class="pl-card pl-muted">No stat leaks flagged yet.</div>`);
 out+=`<b>From your decisions</b>`+(b.length?b.map(x=>`<div class="pl-card"><b>${x.title}</b> · ${x.n}×${x.ev>0?` · about ${x.ev.toFixed(1)} bb lost`:""}<br><span class="pl-muted">Fix: ${x.tip}</span></div>`).join(""):`<div class="pl-card pl-muted">No clear mistakes flagged. Equity-based EV figures ignore implied odds, so treat them as estimates.</div>`);
 return out;
}
function decRow(h,d){
 const fl=judge(h,d),odds=d.tc/(d.pot+d.tc||1),verb={fold:"Fold",check:"Check",call:"Call",raise:d.tc||d.r?"Raise":"Bet"}[d.t];
 const info=d.s==="Preflop"?`${d.pos}${d.r?` · facing ${d.r>1?d.r+" raises":"a raise"}`:""}`:`board ${d.bd.join(" ")} · pot ${Math.round(d.pot/h.bb*10)/10} bb`;
 const eq=d.eq!=null&&d.s!=="Preflop"?`<br><span class="pl-muted">Equity ${Math.round(d.eq*100)}%${d.tc?` vs ${Math.round(odds*100)}% needed`:""}</span>`:"";
 const fx=fl.length?fl.map(f=>`<br><b class="neg">⚠ ${f.title}</b>${f.ev?` (~${f.ev.toFixed(1)} bb)`:""}<br><span class="pl-muted">${f.tip}</span>`).join(""):`<br><span class="pl-muted">No clear mistake.</span>`;
 return `<div class="pl-dec"><b>${d.s}</b> · ${info}<br>You: <b>${verb}</b>${eq}${fx}</div>`;
}
function handsView(L){
 if(!L.length)return `<div class="pl-muted">No hands recorded yet.</div>`;
 return L.slice(-30).reverse().map(h=>{
  const nf=h.dec.reduce((s,d)=>s+judge(h,d).length,0),sh=h.shown.length?`<div class="pl-muted">Showdown: ${h.shown.map(s=>`${esc(s.n)} ${s.c.join(" ")}`).join(" · ")}</div>`:"";
  return `<details data-id="${h.id}"${h.id===openId?" open":""}><summary><span>${h.hole.join(" ")} · ${h.pos}</span><span><span class="${cls(h.net)}">${bbf(h.net/h.bb)} bb</span>${nf?` · ⚠ ${nf}`:""}</span></summary><div class="pl-muted">Board: ${h.board.join(" ")||"none"} · ${h.n} players</div>${sh}${h.dec.map(d=>decRow(h,d)).join("")||`<div class="pl-muted">No decisions recorded.</div>`}</details>`;
 }).join("");
}
function refresh(){
 const body=document.getElementById("plBody");if(!body)return;
 const L=list(),S=stats(L);
 document.querySelectorAll("#plTracker [data-tab]").forEach(b=>b.classList.toggle("on",b.dataset.tab===tab));
 body.innerHTML=tab==="stats"?statsView(L,S):tab==="leaks"?leaksView(L,S):handsView(L);
}
function mount(){
 const side=document.querySelector(".sidebar");if(!side)return;
 const st=document.createElement("style");st.textContent=CSS;document.head.appendChild(st);
 const sec=document.createElement("section");sec.className="panel";sec.id="plTracker";
 sec.innerHTML=`<h2>Tracker</h2><label>Sample<select id="plScope"><option value="session">This session</option><option value="100">Last 100 hands</option><option value="all">All saved hands</option></select></label><div class="pl-tabs"><button data-tab="stats">Stats</button><button data-tab="leaks">Leaks</button><button data-tab="hands">Hands</button></div><div id="plBody"></div><div class="pl-foot"><button id="plExport">Export JSON</button><button id="plClear">Clear data</button></div>`;
 side.appendChild(sec);
 sec.addEventListener("click",e=>{const b=e.target.closest("[data-tab]");if(b){tab=b.dataset.tab;refresh()}});
 sec.addEventListener("toggle",e=>{if(e.target.open)openId=e.target.dataset.id},true);
 document.getElementById("plScope").onchange=e=>{scope=e.target.value;refresh()};
 document.getElementById("plExport").onclick=()=>{
  const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([JSON.stringify(hands,null,1)],{type:"application/json"}));a.download="pocketlab-hands.json";a.click();
 };
 document.getElementById("plClear").onclick=()=>{if(confirm("Delete all saved hands?")){hands=[];save();refresh()}};
 // "Review Hand" now opens a real decision-by-decision review of the last hand.
 document.getElementById("reviewHand").onclick=()=>{
  if(!G.handOver){document.getElementById("plBody").innerHTML=`<div class="pl-card">Finish the hand first, then review it here.</div>`;return}
  const last=hands[hands.length-1];if(!last)return;
  openId=last.id;tab="hands";scope="all";document.getElementById("plScope").value="all";refresh();sec.scrollIntoView({behavior:"smooth"});
 };
 refresh();
}
Object.assign(PL,{stats,judge,statLeaks,decisionLeaks,hands:()=>hands});
mount();
if(G.hand===1&&!G.handOver&&!G.actionLog.length)begin(); // hand already dealt before this script loaded
})();
