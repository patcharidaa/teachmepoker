/* Pocket Lab — Tracker v2.  Load AFTER bots.js.
   - Live odds box on your turn: pot odds, required equity, your equity, outs and the chance to hit them.
   - Every hand is saved (browser localStorage) and can be replayed on a full-screen History page.
   - Stats, leak finder, and per-decision review (PokerTracker style). */
(function(){
"use strict";
const PL=window.PL=window.PL||{},KEY="pocketlab.hands.v1",CAP=800,SESSION=Date.now();
const ct=c=>c.r+c.s,card=s=>({r:s[0],s:s[1]}),$i=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]));
let hands=[],rec=null,tab="hands",sel=null,step=0,scope="all",showAll=true;
try{hands=JSON.parse(localStorage.getItem(KEY)||"[]")}catch(e){hands=[]}
function save(){
 try{if(hands.length>CAP)hands=hands.slice(-CAP);localStorage.setItem(KEY,JSON.stringify(hands))}
 catch(e){try{hands=hands.slice(-Math.floor(hands.length/2));localStorage.setItem(KEY,JSON.stringify(hands))}catch(_){}}
}
const equity=n=>{try{return(PL.rangeEquity||estimateEquity)(0,n||300)}catch(e){return null}};

/* ---------- Odds: pot odds, equity, outs ---------- */
let oc={k:"",v:null};
function oddsInfo(){
 const p=G.players&&G.players[0];if(!p||p.hole.length<2)return null;
 const toCall=callAmount(0),pot=G.pot,key=[G.hand,G.street,G.board.length,pot,toCall,G.lastAction&&G.lastAction.i].join("|");
 if(oc.k===key)return oc.v;
 const v={eq:equity(250),toCall,pot,odds:toCall/(pot+toCall||1),outs:null,hit:null};
 if(G.board.length>=3&&G.board.length<5){
  const known=new Set([...p.hole,...G.board].map(ct)),cur=evaluate([...p.hole,...G.board])[0];
  const rest=makeDeck().filter(c=>!known.has(ct(c))),u=rest.length;
  // an out = a card that upgrades your hand type (not one that only pairs the board)
  v.outs=rest.filter(c=>{const e=evaluate([...p.hole,...G.board,c])[0];return e>cur&&e>evaluate([...G.board,c])[0]}).length;
  v.hit=G.board.length===3?1-((u-v.outs)*(u-v.outs-1))/(u*(u-1)):v.outs/u;
 }
 oc={k:key,v};return v;
}
function updateOdds(){
 const el=$i("plOdds");if(!el||!G.players||!G.players.length)return;
 if(G.handOver){el.innerHTML="";const di=$i("decisionInfo");if(di)di.textContent="Hand over. Tap New Hand to continue.";return}
 if(!G.actionable||G.turn!==0||!G.players[0].hole.length){el.innerHTML="";return}
 const o=oddsInfo();if(!o||o.eq==null){el.innerHTML="";return}
 const ev=o.toCall?o.eq*(o.pot+o.toCall)-o.toCall:0,gap=o.eq-o.odds;
 const verdict=!o.toCall?`<em class="ok">Free to see the next card</em>`:gap>.05?`<em class="ok">Profitable call (+${money(ev)} on average)</em>`:gap>-.03?`<em class="warn">Close call (${ev>=0?"+":"-"}${money(Math.abs(ev))} on average)</em>`:`<em class="bad">Losing call (-${money(-ev)} on average)</em>`;
 el.innerHTML=`<div class="plo-row"><b>Pot odds</b><span>${o.toCall?`${(o.odds*100).toFixed(1)}% · ${(o.pot/o.toCall).toFixed(1)} : 1`:"no bet to call"}</span></div>`
  +(o.toCall?`<div class="plo-row"><b>Equity needed</b><span>${Math.round(o.odds*100)}% to break even</span></div>`:"")
  +`<div class="plo-row"><b>Your equity</b><span>${Math.round(o.eq*100)}% vs their likely hands</span></div><div class="plo-bar"><i style="width:${Math.round(o.eq*100)}%"></i>${o.toCall?`<u style="left:${Math.round(o.odds*100)}%"></u>`:""}</div>`
  +(o.outs!=null?`<div class="plo-row"><b>Outs</b><span>${o.outs} cards · ${Math.round(o.hit*100)}% to improve${G.board.length===3?" by the river":" on the river"}</span></div>`:"")
  +`<div class="plo-v">${verdict}</div>`;
}

/* ---------- Recording ---------- */
function begin(){
 const h=G.players[0];if(!h||h.hole.length<2||G.handOver)return;
 rec={id:Date.now()+"-"+G.hand,ts:Date.now(),n:activeIndices().length,bb:G.bb,pos:positionLabel(0),hole:h.hole.map(ct),
  start:h.stack+G.contrib[0],board:[],acts:[],dec:[],names:G.players.map(p=>p.name),pers:G.players.map(p=>p.personality?.name||""),
  hc:G.players.map(p=>p.hole.map(ct)),btn:G.button,ct0:G.contrib.slice()};
}
function finalize(){
 const h=G.players[0],sd=live().length>1;
 Object.assign(rec,{net:h.stack-rec.start,board:G.board.map(ct),showdown:sd,hf:h.folded,won:G.winners.includes(0),mode:$("mode").value,potEnd:G.pot,
  win:G.winners.slice(),hn:G.players.map(p=>sd&&!p.folded&&!p.eliminated?handName(evaluate([...p.hole,...G.board])):null),
  shown:G.players.map((p,i)=>i&&!p.folded&&!p.eliminated&&p.reveal?{n:p.name,per:p.personality?.name||"",c:p.hole.map(ct)}:null).filter(Boolean)});
 hands.push(rec);rec=null;save();if(open())draw();
}
const _newHand=newHand;
newHand=function(){
 const before=G.hand,out=_newHand.apply(this,arguments);
 if(G.hand!==before){rec=null;begin()}
 return out;
};
const _take=takeAction;
takeAction=function(i,type,target){
 if(!rec||!G.actionable||G.turn!==i||G.handOver)return _take.apply(this,arguments);
 const p=G.players[i],pre={s:G.street,pot:G.pot,tc:callAmount(i),hi:G.highest,c0:G.contrib[i],bd:G.board.map(ct)};
 if(i===0){const o=oddsInfo();pre.eq=o?o.eq:null;pre.o=o?o.outs:null;pre.hit=o?o.hit:null;pre.k=live().length-1;pre.r=rec.acts.filter(a=>a.s==="Preflop"&&a.t==="raise").length}
 const len=G.actionLog.length,out=_take.apply(this,arguments);
 if(G.actionLog.length>len){
  const la=G.lastAction,paid=G.contrib[i]-pre.c0;
  const t=p.folded?"fold":la.highest>pre.hi?"raise":paid>0?"call":"check",a=t==="raise"?la.highest:paid;
  rec.acts.push({s:pre.s,i,t,a,pot:pre.pot,tc:pre.tc});
  if(i===0)rec.dec.push({s:pre.s,pos:rec.pos,bd:pre.bd,pot:pre.pot,tc:pre.tc,eq:pre.eq,o:pre.o,hit:pre.hit,k:pre.k,r:pre.r,t,a,ix:rec.acts.length-1});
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
  {k:"vpip",label:"VPIP (hands you play)",v:P(S.vpip,S.hands),n:S.hands,min:25,unit:"%"},
  {k:"pfr",label:"PFR (preflop raises)",v:P(S.pfr,S.hands),n:S.hands,min:25,unit:"%"},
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
  const ch=chen(h.hole.map(card)),thr=OPEN[d.pos]??6;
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
function decisionLeaks(L){
 const m={};
 for(const h of L)for(const d of h.dec)for(const f of judge(h,d)){
  const e=m[f.id]||(m[f.id]={id:f.id,title:f.title,tip:f.tip,n:0,ev:0});e.n++;e.ev+=f.ev;
 }
 return Object.values(m).sort((a,b)=>(b.ev+b.n*.3)-(a.ev+a.n*.3));
}

/* ---------- History screen ---------- */
const CSS=`.pl-odds{display:grid;gap:5px;padding:10px 12px;margin:8px 0;border:1px solid rgba(255,255,255,.14);border-radius:12px;background:rgba(0,0,0,.22);font-size:13px}
.pl-odds:empty{display:none}.plo-row{display:flex;justify-content:space-between;gap:10px}.plo-row span{opacity:.85;text-align:right}
.plo-bar{position:relative;height:8px;border-radius:6px;background:rgba(255,255,255,.12)}.plo-bar i{position:absolute;left:0;top:0;bottom:0;border-radius:6px;background:#3fb950}
.plo-bar u{position:absolute;top:-3px;bottom:-3px;width:2px;background:#f0c040}
.plo-v em{font-style:normal;font-weight:700}.plo-v .ok,.pls .ok{color:#3fb950}.plo-v .warn,.pls .warn{color:#d29922}.plo-v .bad,.pls .bad{color:#f85149}
.pls{position:fixed;inset:0;z-index:1000;background:#0b1812;color:#e8f1ec;display:flex;flex-direction:column;font:14px system-ui,sans-serif}
.pls[hidden]{display:none}.pls-bar{display:flex;gap:8px;align-items:center;padding:10px 14px;flex-wrap:wrap}.pls-bar b{flex:1;font-size:17px}
.pls button,.pls select{background:rgba(255,255,255,.08);color:inherit;border:1px solid rgba(255,255,255,.2);border-radius:10px;padding:7px 12px;font:inherit;cursor:pointer}
.pls button.on{background:rgba(255,255,255,.22);font-weight:700}
.pls-body{flex:1;min-height:0;display:grid;grid-template-columns:minmax(250px,330px) 1fr;border-top:1px solid rgba(255,255,255,.12)}
.pls-list{overflow:auto;border-right:1px solid rgba(255,255,255,.12);padding:8px}.pls-main{overflow:auto;padding:14px 16px}
.pls-body.wide{grid-template-columns:1fr}.pls-body.wide .pls-list{display:none}
@media(max-width:820px){.pls-body{grid-template-columns:1fr}.pls-body.det .pls-list{display:none}.pls-body:not(.det):not(.wide) .pls-main{display:none}}
.hl{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:9px 10px;border:1px solid rgba(255,255,255,.12);border-radius:10px;margin-bottom:6px;cursor:pointer}
.hl.on{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.4)}.hl .m{text-align:right;font-size:12px;display:grid;gap:2px}
.pc{display:inline-block;min-width:26px;padding:3px 5px;margin-right:3px;border-radius:5px;background:#f4f4f0;color:#1b1b1b;font-weight:800;text-align:center}
.pc.r{color:#c0272d}.pc.b{background:#2a5b6e;color:#2a5b6e}
.pls .pos{color:#3fb950}.pls .neg{color:#f85149}.pls .mut{opacity:.7;font-size:12px}
.mobback{display:none}@media(max-width:820px){.mobback{display:inline-block}}
.pcard{border:1px solid rgba(255,255,255,.16);border-radius:12px;padding:10px 12px;margin:10px 0;line-height:1.45}
.pls-board{display:flex;gap:6px;align-items:center;margin:8px 0;min-height:36px;font-size:18px}.pls-board .pc{font-size:18px;padding:5px 8px}
.seats{display:grid;grid-template-columns:repeat(auto-fill,minmax(135px,1fr));gap:8px;margin:8px 0}
.seat2{border:1px solid rgba(255,255,255,.16);border-radius:10px;padding:7px 9px;font-size:12px}.seat2.fold{opacity:.4}.seat2.win{border-color:#f0c040;background:rgba(240,192,64,.1)}
.ctl{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}
.ar{padding:5px 8px;border-radius:8px;cursor:pointer;font-size:13px}.ar:hover{background:rgba(255,255,255,.06)}.ar.cur{background:rgba(255,255,255,.16)}.ar.me{font-weight:700}.ar .st{display:inline-block;width:18px;opacity:.6}
.prow{display:grid;grid-template-columns:1fr auto auto;gap:10px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,.1)}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px}.dot.ok{background:#3fb950}.dot.warn{background:#d29922}.dot.bad{background:#f85149}.dot.low{background:#8b949e}`;
const list=()=>scope==="session"?hands.filter(h=>h.ts>=SESSION):scope==="100"?hands.slice(-100):hands;
const bbf=n=>(n>=0?"+":"")+n.toFixed(1),cls=n=>n>=0?"pos":"neg";
const pc=s=>`<span class="pc${"♥♦".includes(s[1])?" r":""}">${s}</span>`,cards=a=>a.map(pc).join("");
const nflags=h=>h.dec.reduce((s,d)=>s+judge(h,d).length,0);
function actText(a){
 if(a.t==="fold")return"folds";if(a.t==="check")return"checks";if(a.t==="call")return`calls ${money(a.a)}`;
 return(a.tc===0&&a.s!=="Preflop"?"bets ":"raises to ")+money(a.a);
}
function stateAt(h,s){
 const folded=new Set(),last={};
 for(let k=0;k<s;k++){const a=h.acts[k];last[a.i]=a;if(a.t==="fold")folded.add(a.i)}
 const nx=h.acts[s],street=nx?nx.s:"End";
 return{folded,last,street,board:h.board.slice(0,{Preflop:0,Flop:3,Turn:4,River:5,End:h.board.length}[street]),pot:nx?nx.pot:(h.potEnd??nx?.pot??0)};
}

function decCard(h,d){
 const odds=d.tc/(d.pot+d.tc||1),fl=judge(h,d),bb=h.bb,
 nm={fold:"Fold",check:"Check",call:"Call",
 raise:d.tc||d.s==="Preflop"?"Raise":"Bet"}[d.t];

 let body=`Pot ${(d.pot/bb).toFixed(1)} bb · ${d.tc?`to call ${(d.tc/bb).toFixed(1)} bb`:"no bet to call"}`;

 if(d.tc){
  body+=`<br><b>Pot odds ${(odds*100).toFixed(1)}%</b> (${(d.pot/d.tc).toFixed(1)} : 1), so you needed ${Math.round(odds*100)}% equity.`;
 }

 if(d.eq!=null&&d.s!=="Preflop"){
  body+=`<br><b>Your equity ${Math.round(d.eq*100)}%</b>`;

  if(d.tc){
   const ev=(d.eq*(d.pot+d.tc)-d.tc)/bb;
   body+=` · calling was worth <b class="${ev>=0?"pos":"neg"}">${bbf(ev)} bb</b> on average`;
  }

  if(d.o!=null){
   body+=`<br>Outs: ${d.o} cards · ${Math.round(d.hit*100)}% to improve${d.bd.length===3?" by the river":" on the river"}`;
  }
 }

 if(d.s==="Preflop"&&PL.chen){
  const ch=PL.chen(h.hole.map(card));
  body+=`<br>Hand score ${ch} (typical opening cut-off from ${d.pos}: ${PL.OPEN?.[d.pos]??6})`;
 }

 body+=`<br>You chose: <b>${nm}${d.t==="raise"||d.t==="call"?" "+money(d.a):""}</b>`;

 body+=fl.length
  ? fl.map(f=>`<br><b class="neg">⚠ ${f.title}</b>${f.ev?` (about ${f.ev.toFixed(1)} bb)`:""}<br><span class="mut">${f.tip}</span>`).join("")
  : `<br><span class="mut">No clear mistake.</span>`;

 let gtoHTML = "";

try {
  gtoHTML = PL.GTO?.reviewAnalysisPanelHTML?.(h,d) || "";
} catch(e) {
  console.error("GTO review rendering failed:", e);
}

let gtoHTML = "";

if (!PL.GTO) {
  gtoHTML = `<div class="pcard">DEBUG: PL.GTO is not loaded.</div>`;
} else if (typeof PL.GTO.reviewAnalysisPanelHTML !== "function") {
  gtoHTML = `<div class="pcard">DEBUG: GTO renderer is missing.</div>`;
} else {
  try {
    gtoHTML = PL.GTO.reviewAnalysisPanelHTML(h,d);
    if (!gtoHTML) gtoHTML = `<div class="pcard">DEBUG: GTO renderer returned empty HTML.</div>`;
  } catch(e) {
    console.error("GTO error:", e);
    gtoHTML = `<div class="pcard">DEBUG: GTO error — ${String(e.message)}</div>`;
  }
}

return `<div class="pcard"><b>Your decision · ${d.s}</b><br>${body}</div>` + gtoHTML;
function replay(h){
 const A=h.acts,S=stateAt(h,step),c=h.ct0||[],mx=Math.max(0,...c),bbS=c.findIndex(x=>x>0&&x===mx),sbS=c.findIndex((x,i)=>x>0&&i!==bbS),end=step>=A.length;
 const seats=h.names.map((n,i)=>{
  const hc=i===0?h.hole:(h.hc&&h.hc[i])||[];if(!hc.length)return"";
  const role=[i===h.btn?"D":"",i===sbS?"SB":"",i===bbS?"BB":""].filter(Boolean).join(" ");
  const shown=i===0||showAll||(end&&h.shown.some(s=>s.n===n));
  const la=S.last[i],won=end&&(h.win||[]).includes(i);
  return`<div class="seat2${S.folded.has(i)?" fold":""}${won?" win":""}"><b>${esc(n)}</b> ${role?`<span class="mut">${role}</span>`:""}<br><span class="mut">${esc(h.pers[i]||"")}</span><div>${shown?cards(hc):cards(hc.map(()=>"??")).replace(/class="pc"/g,'class="pc b"')}</div><div class="mut">${la?actText(la):S.folded.has(i)?"folded":""}${won?" · 🏆":""}${end&&h.hn&&h.hn[i]?` · ${h.hn[i]}`:""}</div></div>`;
 }).join("");
 const d=h.dec.find(x=>x.ix===step)||h.dec.find(x=>x.ix===step-1);
 const rows=A.map((a,k)=>`<div class="ar${k===step-1?" cur":""}${a.i===0?" me":""}" data-step="${k+1}"><span class="st">${a.s[0]}</span>${esc(h.names[a.i])} ${actText(a)}${a.i===0&&judge(h,h.dec.find(x=>x.ix===k)||{s:"",ix:-1}).length?" ⚠":""}</div>`).join("");
 const res=end?`<div class="pcard"><b>Result</b><br>${(h.win||[]).map(i=>esc(h.names[i])).join(" & ")||"–"} won ${money(h.potEnd||0)}. You ${h.net>=0?"won":"lost"} <b class="${cls(h.net)}">${bbf(h.net/h.bb)} bb</b>.</div>`:"";
 return`<button data-act="list" class="mobback">← Hands</button><h3 style="margin:8px 0">${cards(h.hole)} <span class="mut">${h.pos} · ${h.n} players · ${new Date(h.ts).toLocaleString()}</span></h3>
 <div class="pls-board">${S.board.length?cards(S.board):`<span class="mut">No board yet</span>`}<span class="mut" style="margin-left:auto">${S.street==="End"?"Showdown / end":S.street} · pot ${money(S.pot)}</span></div>
 <div class="ctl"><button data-act="first">⏮</button><button data-act="prev">◀ Back</button><button data-act="next">Next ▶</button><button data-act="last">⏭</button><button data-act="cards" class="${showAll?"on":""}">Show all cards</button></div>
 <div class="seats">${seats}</div>${d?decCard(h,d):""}${res}<div class="mut" style="margin-top:8px">Actions (tap to jump)</div>${rows}`;
}
function statsView(L,S){
 const rows=S.rows.map(r=>`<div class="prow"><span><span class="dot ${r.t}"></span>${r.label}</span><b>${r.v==null?"–":r.k==="af"?r.v.toFixed(1):r.v.toFixed(0)+"%"}</b><span class="mut">target ${r.bench} · n=${r.n}</span></div>`).join("");
 let c=0;const pts=[0,...L.map(h=>c+=h.net/h.bb)],mn=Math.min(...pts,0),mx=Math.max(...pts,0),W=300,H=80,sp=mx-mn||1;
 const xy=pts.map((y,i)=>`${(i/Math.max(1,pts.length-1)*W).toFixed(1)},${(H-(y-mn)/sp*(H-8)-4).toFixed(1)}`).join(" ");
 return`<div class="pcard"><b>${S.hands} hands</b> · <span class="${cls(S.net)}">${bbf(S.net)} bb</span> · ${bbf(S.bb100)} bb/100</div>${L.length>1?`<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:520px;height:90px"><polyline points="${xy}" fill="none" stroke="#3fb950" stroke-width="2"/></svg>`:""}${rows}<div class="mut" style="margin-top:8px">Targets are typical 6-max winning ranges. Grey dots mean the sample is too small to judge.</div>`;
}
function leaksView(L,S){
 const a=statLeaks(S),b=decisionLeaks(L);
 return(L.length<20?`<div class="mut">Leaks get more reliable after about 30 hands.</div>`:"")
  +`<b>From your stats</b>`+(a.length?a.map(x=>`<div class="pcard"><b>${x.title}</b><br>${x.detail}<br><span class="mut">Fix: ${x.tip}</span></div>`).join(""):`<div class="pcard mut">No stat leaks flagged yet.</div>`)
  +`<b>From your decisions</b>`+(b.length?b.map(x=>`<div class="pcard"><b>${x.title}</b> · ${x.n}×${x.ev>0?` · about ${x.ev.toFixed(1)} bb lost`:""}<br><span class="mut">Fix: ${x.tip}</span></div>`).join(""):`<div class="pcard mut">No clear mistakes flagged. EV figures ignore implied odds, so treat them as estimates.</div>`);
}
const open=()=>{const s=$i("plScreen");return s&&!s.hidden};
function draw(){
 const wrap=$i("plWrap");if(!wrap)return;
 const L=list(),S=stats(L),h=hands.find(x=>x.id===sel);
 document.querySelectorAll("#plScreen [data-tab]").forEach(b=>b.classList.toggle("on",b.dataset.tab===tab));
 wrap.className="pls-body"+(tab!=="hands"?" wide":h?" det":"");
 $i("plList").innerHTML=tab==="hands"?(L.length?L.slice().reverse().slice(0,200).map(x=>`<div class="hl${x.id===sel?" on":""}" data-h="${x.id}"><div>${cards(x.hole)}</div><div class="m"><b class="${cls(x.net)}">${bbf(x.net/x.bb)} bb</b><span class="mut">${x.pos}${nflags(x)?` · ⚠ ${nflags(x)}`:""}</span></div></div>`).join(""):`<div class="mut" style="padding:10px">No hands yet. Play a hand and it will show up here.</div>`):"";
 $i("plMain").innerHTML=tab==="hands"?(h?replay(h):`<div class="mut">Pick a hand on the left to replay it step by step.</div>`):tab==="stats"?statsView(L,S):leaksView(L,S);
}
function openScreen(id){
 if(id)sel=id;else if(!sel&&hands.length)sel=hands[hands.length-1].id;
 const h=hands.find(x=>x.id===sel);step=h?Math.min(step,h.acts.length):0;
 $i("plScreen").hidden=false;draw();
}
function mount(){
 const st=document.createElement("style");st.textContent=CSS;document.head.appendChild(st);
 const di=$i("decisionInfo");if(di){const o=document.createElement("div");o.id="plOdds";o.className="pl-odds";di.insertAdjacentElement("afterend",o)}
 const scr=document.createElement("div");scr.id="plScreen";scr.className="pls";scr.hidden=true;
 scr.innerHTML=`<div class="pls-bar"><button id="plBack">← Table</button><b>Hand history</b><select id="plScope"><option value="all">All saved hands</option><option value="100">Last 100</option><option value="session">This session</option></select><button id="plExport">Export</button><button id="plClear">Clear</button></div><div class="pls-bar" style="padding-top:0"><button data-tab="hands">Hands</button><button data-tab="stats">Stats</button><button data-tab="leaks">Leaks</button></div><div class="pls-body" id="plWrap"><div class="pls-list" id="plList"></div><div class="pls-main" id="plMain"></div></div>`;
 document.body.appendChild(scr);
 scr.addEventListener("click",e=>{
  const t=e.target.closest("[data-tab]"),hl=e.target.closest("[data-h]"),ar=e.target.closest("[data-step]"),b=e.target.closest("[data-act]"),h=hands.find(x=>x.id===sel);
  if(t){tab=t.dataset.tab;draw()}
  else if(hl){sel=hl.dataset.h;step=0;draw()}
  else if(ar){step=+ar.dataset.step;draw()}
  else if(b&&h){
   const a=b.dataset.act;
   if(a==="first")step=0;else if(a==="prev")step=Math.max(0,step-1);else if(a==="next")step=Math.min(h.acts.length,step+1);
   else if(a==="last")step=h.acts.length;else if(a==="cards")showAll=!showAll;else if(a==="list")sel=null;
   draw();
  }
 });
 $i("plBack").onclick=()=>{scr.hidden=true};
 $i("plScope").onchange=e=>{scope=e.target.value;draw()};
 $i("plExport").onclick=()=>{const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([JSON.stringify(hands,null,1)],{type:"application/json"}));a.download="pocketlab-hands.json";a.click()};
 $i("plClear").onclick=()=>{if(confirm("Delete all saved hands?")){hands=[];sel=null;save();draw()}};
 const bar=document.querySelector(".top-actions");
 if(bar){const b=document.createElement("button");b.id="plHistory";b.textContent="History";b.onclick=()=>{tab="hands";openScreen()};bar.appendChild(b)}
 $i("reviewHand").onclick=()=>{
  if(!G.handOver){$("status").textContent="Finish the hand first, then review it.";return}
  tab="hands";const last=hands[hands.length-1];sel=last?last.id:null;step=0;openScreen();
 };
}
const _render=render;render=function(){_render.apply(this,arguments);updateOdds()};
const _sd=showDecision;showDecision=function(){_sd.apply(this,arguments);updateOdds()};
Object.assign(PL,{stats,judge,statLeaks,decisionLeaks,oddsInfo,openHistory:openScreen,hands:()=>hands});
mount();
if(G.hand===1&&!G.handOver&&!G.actionLog.length)begin();
updateOdds();
})();
