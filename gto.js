/* Pocket Lab — Simplified GTO Engine (v3.1, fixed).
   Load AFTER bots.js and BEFORE tracker.js.
   Fixes vs v3: pocket pairs and dash ranges now parse; mixes always sum to 100%;
   correct in-position test; hand strength uses PL.shape (top pair vs bottom pair, board pairs, draws);
   mixed-strategy-friendly grading; opener-position-aware defending; multiway and river bluff sizing;
   exploit notes against the bots' styles. */
(function(){
"use strict";
const PL=window.PL=window.PL||{};
if(PL.GTO)return;
const R=RANKS,clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),pct=x=>Math.round(x*100)+"%";
const ACTS=["raise","bet","call","check","fold"];

/* ============ HAND KEY ============ */
function handKey(c1,c2){
 const r1=rank(c1),r2=rank(c2),hi=Math.max(r1,r2),lo=Math.min(r1,r2),hK=R[hi-2],lK=R[lo-2];
 if(hi===lo)return hK+hK;
 return hK+lK+(c1.s===c2.s?"s":"o");
}

/* ============ RANGE EXPANDER ("55+", "TT-JJ", "ATs+", "A5s-A2s", "KJo+", "JTs") ============ */
function expandRange(spec){
 const set=new Set(),X="([2-9TJQKA])";
 for(const raw of spec.split(",")){
  const t=raw.trim();let m;if(!t)continue;
  if(m=t.match(new RegExp(`^${X}\\1(\\+)?$`))){const a=RANK_INDEX[m[1]];for(let i=a;i<=(m[2]?12:a);i++)set.add(R[i]+R[i]);continue}
  if(m=t.match(new RegExp(`^${X}\\1-${X}\\2$`))){const a=RANK_INDEX[m[1]],b=RANK_INDEX[m[2]];for(let i=Math.min(a,b);i<=Math.max(a,b);i++)set.add(R[i]+R[i]);continue}
  if(m=t.match(new RegExp(`^${X}${X}([so])?-${X}${X}([so])?$`))){
   const hi=RANK_INDEX[m[1]],a=RANK_INDEX[m[2]],b=RANK_INDEX[m[5]];
   if(m[1]!==m[4]||hi<=Math.max(a,b))continue;
   const suits=m[3]?[m[3]]:["s","o"];
   for(let l=Math.min(a,b);l<=Math.max(a,b);l++)for(const s of suits)set.add(m[1]+R[l]+s);
   continue;
  }
  if(m=t.match(new RegExp(`^${X}${X}([so])?(\\+)?$`))){
   const hi=RANK_INDEX[m[1]],lo=RANK_INDEX[m[2]];if(hi<=lo)continue;
   const suits=m[3]?[m[3]]:["s","o"];
   for(let l=lo;l<(m[4]?hi:lo+1);l++)for(const s of suits)set.add(m[1]+R[l]+s);
  }
 }
 return set;
}

/* ============ PREFLOP CHARTS ============ */
const RFI={
 UTG:expandRange("55+, ATs+, A5s-A2s, KTs+, QTs+, JTs, ATo+, KJo+"),
 MP:expandRange("44+, A9s+, A5s-A2s, KTs+, QTs+, JTs, T9s, ATo+, KJo+"),
 CO:expandRange("22+, A2s+, K9s+, Q9s+, J9s+, T8s+, 98s, 87s, 76s, A9o+, KTo+, QJo"),
 BTN:expandRange("22+, A2s+, K2s+, Q5s+, J7s+, T7s+, 97s+, 87s, 76s, 65s, 54s, A2o+, K9o+, Q9o+, J9o+, T9o, 98o"),
 SB:expandRange("22+, A2s+, K2s+, Q4s+, J6s+, T6s+, 96s+, 86s+, 75s+, 65s, 54s, A2o+, K7o+, Q8o+, J8o+, T8o+, 98o")
};
// 3-bet value + bluffs, by the opener's position
const TB_EARLY=expandRange("QQ+, AKs, AKo, A5s");
const TB_MID=expandRange("QQ+, AKs, AKo, AQs, A5s");
const TB_LATE=expandRange("JJ+, AQs+, AKo, KQs, A5s-A4s");
const THREE_BET=TB_MID,FOUR_BET=expandRange("KK+, AKs, AKo, A5s-A4s");
// calling ranges (narrower than opening ranges)
const CALL_BB_LATE=expandRange("22+, A2s+, K5s+, Q7s+, J7s+, T7s+, 96s+, 86s+, 75s+, 65s, 54s, A2o+, K9o+, Q9o+, J9o+, T9o, 98o");
const CALL_BB_EARLY=expandRange("22-JJ, A2s-AJs, K9s+, Q9s+, J9s+, T9s, 98s, 87s, AJo, KQo");
const CALL_SB=expandRange("77-JJ, ATs-AQs, KQs, QJs, JTs");
const CALL_IP_EARLY=expandRange("22-JJ, ATs-AQs, KTs+, QTs+, JTs, T9s, 98s, AQo");
const CALL_IP_LATE=expandRange("22-TT, A9s-AQs, KTs+, QTs+, J9s+, T9s, 98s, 87s, AJo-AQo, KQo");
const CALL_OOP=expandRange("77-JJ, AQs, AJs, KQs, JTs");
const CALL_3BET_IP=expandRange("TT-JJ, AQs+, KQs, QJs, JTs");
const CALL_3BET_OOP=expandRange("QQ+, AKs, AKo, AQs");

function toChartPos(label){
 if(!label)return"MP";
 if(label.includes("small")&&label.includes("button"))return"BTN";
 return({"small blind":"SB","big blind":"BB","button":"BTN","cutoff":"CO","middle position":"MP","early position":"UTG"})[label]||"MP";
}

/* ============ MIX HELPERS ============ */
function norm(s){ // make the action mix sum to exactly 100%
 let t=0;for(const k of ACTS)if(s[k]>0)t+=s[k];else if(k in s)delete s[k];
 if(t>0)for(const k of ACTS)if(s[k]>0)s[k]/=t;
 return s;
}
function fixFree(s,toCall){ // you can't fold when checking is free
 if(toCall===0&&s.fold){s.check=(s.check||0)+s.fold;delete s.fold}
 return s;
}
function shift(s,from,to,amt){const x=Math.min(s[from]||0,amt);s[from]=(s[from]||0)-x;s[to]=(s[to]||0)+x}

/* ============ PURE PREFLOP ============ */
function preflopGTOPure(hole,posLabel,raises,limpers,toCall,bb,openerPos,heroRaised){
 const key=handKey(hole[0],hole[1]),pos=toChartPos(posLabel),ip=pos==="BTN"||pos==="CO";
 let out;
 if(raises>=2){
  if(heroRaised!==false){
   if(FOUR_BET.has(key))out={raise:.75,call:.25,reasoning:`${key} in 4-bet range`};
   else if((ip?CALL_3BET_IP:CALL_3BET_OOP).has(key))out={raise:.10,call:.80,fold:.10,reasoning:"call 3-bet"};
   else out={fold:.95,call:.05,reasoning:`${key} folds to 3-bet`};
  }else{ // cold facing a raise and a re-raise
   if(FOUR_BET.has(key))out={raise:.70,call:.30,reasoning:`${key} strong enough to continue vs raise + 3-bet`};
   else if(CALL_3BET_OOP.has(key))out={call:.70,fold:.30,reasoning:"cold call two raises"};
   else out={fold:.97,call:.03,reasoning:`${key} folds when two players have raised`};
  }
 }else if(raises===1){
  const op=toChartPos(openerPos||""),cls=op==="UTG"?"EP":op==="MP"?"MP":"LP";
  const tb=cls==="EP"?TB_EARLY:cls==="MP"?TB_MID:TB_LATE;
  if(tb.has(key))out={raise:.85,call:.10,fold:.05,sizing:ip?"3x":"3.5x–4x",reasoning:`${key} in 3-bet range vs ${cls==="LP"?"late":"early"} open`};
  else{
   const callRange=pos==="BB"?(cls==="LP"?CALL_BB_LATE:CALL_BB_EARLY):pos==="SB"?CALL_SB:ip?(cls==="LP"?CALL_IP_LATE:CALL_IP_EARLY):CALL_OOP;
   out=callRange.has(key)?{call:.85,raise:.05,fold:.10,reasoning:"call vs open"}:{fold:.95,call:.05,reasoning:`${key} below call threshold`};
  }
 }else if(limpers>0){
  if(pos==="BB"&&toCall===0)out=RFI.MP.has(key)?{raise:.70,check:.30,sizing:"4x + 1bb/limper",reasoning:"raise limpers from the big blind"}:{check:1,reasoning:"free option"};
  else if(RFI[pos]&&RFI[pos].has(key))out={raise:.90,call:.05,fold:.05,sizing:"3.5x + 1bb/limper",reasoning:"isolate limpers"};
  else if(pos==="SB"&&toCall<=bb*.5)out={call:.70,fold:.30,reasoning:"complete small blind"};
  else out={fold:1,reasoning:`${key} outside isolation range`};
 }else if(pos==="BB")out={check:1};
 else{
  if(RFI[pos]&&RFI[pos].has(key))out={raise:1,sizing:({UTG:2.2,MP:2.2,CO:2.3,BTN:2.3,SB:3}[pos]||2.2)+"x",reasoning:`standard RFI from ${pos}`};
  else out={fold:1,reasoning:`${key} outside ${pos} RFI range`};
 }
 return fixFree(norm(out),toCall);
}

/* ============ BOARD / DRAW / STRENGTH ============ */
function analyzeBoard(board){
 if(board.length<3)return{wet:0,paired:false,monotone:false,connected:false,high:0,boardSize:board.length};
 const ranks=board.map(rank),high=Math.max(...ranks),rc={};
 ranks.forEach(r=>rc[r]=(rc[r]||0)+1);
 const paired=Object.values(rc).some(c=>c>=2),sc={};board.forEach(c=>sc[c.s]=(sc[c.s]||0)+1);
 const monotone=Object.values(sc).some(c=>c>=3),sorted=[...new Set(ranks)].sort((a,b)=>a-b);
 let connected=false;for(let i=0;i+2<sorted.length;i++)if(sorted[i+2]-sorted[i]<=4)connected=true;
 let wet=0;
 if(monotone)wet+=.5;else if(Object.values(sc).some(c=>c===2))wet+=.15;
 if(connected)wet+=.35;if(paired)wet-=.15;
 return{wet:clamp(wet,0,1),paired,monotone,connected,high,boardSize:board.length};
}
function drawInfo(hole,board){ // a draw must use at least one of YOUR cards
 if(board.length<3||board.length>=5)return{flush:false,straight:false};
 const all=[...hole,...board],sc={};all.forEach(c=>sc[c.s]=(sc[c.s]||0)+1);
 const flush=Object.entries(sc).some(([s,n])=>n===4&&hole.some(c=>c.s===s));
 const rs=[...new Set(all.map(rank))];if(rs.includes(14))rs.push(1);rs.sort((a,b)=>a-b);
 const hr=new Set(hole.map(rank));if(hr.has(14))hr.add(1);
 let straight=false;
 for(let i=0;i+3<rs.length;i++){const w=rs.slice(i,i+4);if(w[3]-w[0]<=4&&w.some(r=>hr.has(r)))straight=true}
 return{flush,straight};
}
const detectDraw=(h,b)=>{const d=drawInfo(h,b);return d.flush||d.straight};
// 0 air, 1 weak (middle/bottom pair, draws), 2 medium (top pair), 3 strong (overpair, two pair), 4 monster (set+)
function tierOf(hole,board){
 let s;
 if(PL.shape)s=PL.shape(hole,board);
 else{const c=evaluate([...hole,...board])[0];s=[.06,.3,.66,.76,.82,.87,.93,.98,1][c]}
 return s>=.76?4:s>=.6?3:s>=.4?2:s>=.17?1:0;
}
function cbetFrequency(t,ip,tier,draw,numOpps,street){
 let b;
 if(t.paired)b=.70;else if(t.monotone)b=.35;else if(t.connected)b=.45;
 else if(t.high>=14)b=.72;else if(t.high>=13)b=.68;else if(t.high>=12)b=.60;else b=.58;
 if(ip)b+=.05;
 if(tier>=3)b=Math.max(b,tier===4?.8:.75);
 if(tier===0&&!draw)b-=.10;
 if(draw)b+=.05;
 if(street==="Turn")b-=.10;
 if(numOpps===2)b*=.6;else if(numOpps>=3)b*=.4;
 return clamp(b,.08,.88);
}
function optimalSizing(t,tier){
 const w=t.wet>.6;
 return tier===4?(w?"pot":"75%"):tier===3?(w?"75%":"50%"):tier===2?(w?"50%":"33%"):(w?"66%":"33%");
}
function riverStrategy(eq,tier,numOpps){
 const s=.75,bf=clamp(s/(1+2*s)*1.1,.12,.33); // bluffs ≈ s/(1+2s) of a betting range
 if(eq>.75)return{bet:.85,check:.15,sizing:tier===4?"overbet":"75%",role:"value"};
 if(eq>.5)return{bet:.35,check:.65,sizing:"50%",role:"thin_value"};
 if(eq>.3)return{bet:.10,check:.90,sizing:"50%",role:"check"};
 const b=bf*(numOpps>=2?.3:1);
 return{bet:b,check:1-b,sizing:"75%",role:"bluff"};
}

/* ============ PURE POSTFLOP ============ */
function postflopGTOPure(hole,board,pot,toCall,isIP,isAggressor,street,equity,numOpps,checkedTo){
 const texture=analyzeBoard(board),madeCat=evaluate([...hole,...board])[0],tier=tierOf(hole,board),draw=detectDraw(hole,board);
 const multi=(numOpps||1)>=2,role0=tier>=3?"strong":tier===2?"medium":draw?"draw":tier===1?"weak":"air";
 if(toCall>0){
  const potBefore=Math.max(1,pot-toCall),mdf=potBefore/(potBefore+toCall),odds=toCall/(pot+toCall);
  let s=[{raise:.04,call:.06,fold:.90},{raise:.03,call:.35,fold:.62},{raise:.04,call:.62,fold:.34},{raise:.15,call:.75,fold:.10},{raise:.35,call:.63,fold:.02}][tier];
  if(draw&&tier<=1&&street!=="River")s={raise:.14,call:.50,fold:.36};
  s={...s};
  // vs small bets defend more, vs big bets fold more (baseline = half-pot)
  const nf=clamp(s.fold*clamp((1-mdf)/(1/3),.5,1.6),0,1),rc=s.raise+s.call;
  s={raise:s.raise/rc*(1-nf),call:s.call/rc*(1-nf),fold:nf};
  if(multi){s.raise*=.6;s.fold*=1.15}
  norm(s);
  if(equity>odds+.15)shift(s,"fold","call",.15);else if(equity<odds-.10)shift(s,"call","fold",.20);
  norm(s);
  return{...s,mdf,odds,equity,madeCategory:madeCat,tier,street,role:role0,sizing:s.raise>=.2?"3.5x":null,
   reasoning:`MDF ${pct(mdf)}, need ${pct(odds)}, have ${pct(equity)}`};
 }
 if(street==="River"){
  const r=riverStrategy(equity,tier,numOpps);
  return{...norm(r),equity,madeCategory:madeCat,tier,street,reasoning:`${r.role} · eq ${pct(equity)} · ${texture.wet>.6?"wet":"dry"} board`};
 }
 let f;
 if(isAggressor)f=cbetFrequency(texture,isIP,tier,draw,numOpps||1,street);
 else if(isIP)f=clamp(.30+(checkedTo?.10:0)+tier*.12+(draw?.12:0),.1,.85)*(multi?.6:1);
 else f=clamp(.05+(tier>=3?.25:0)+(draw?.10:0),.03,.4);
 const sizing=optimalSizing(texture,tier);
 return{bet:f,check:1-f,sizing,equity,madeCategory:madeCat,tier,street,
  role:tier>=3?"value":tier>=1&&!draw?"thin_value":draw?"semi_bluff":"air",
  reasoning:`${isAggressor?(street==="Turn"?"barrel":"c-bet"):isIP?"probe":"lead"} ${pct(f)} · ${sizing} · eq ${pct(equity)}${multi?" · multiway":""}`};
}

/* ============ LIVE HELPERS ============ */
function heroIsIP(i){
 if(PL.isIP)return PL.isIP(i);
 const ids=activeIndices(),b=ids.indexOf(G.button),n=ids.length,ord=j=>(ids.indexOf(j)-b-1+n)%n;
 return G.players.every((p,j)=>j===i||p.folded||p.eliminated||ord(j)<ord(i));
}
function lastPreflopRaiser(){const r=[...(G.actionLog||[])].reverse().find(a=>a.street==="Preflop"&&a.type==="raise");return r?r.i:-1}
function preflopGTO(i){
 const p=G.players[i],log=(G.actionLog||[]).filter(a=>a.street==="Preflop");
 const raises=log.filter(a=>a.type==="raise").length,limpers=log.filter(a=>a.type==="call").length,first=log.find(a=>a.type==="raise");
 return preflopGTOPure(p.hole,positionLabel(i),raises,limpers,callAmount(i),G.bb,first?positionLabel(first.i):"",log.some(a=>a.i===i&&a.type==="raise"));
}
function postflopGTO(i){
 const p=G.players[i],eq=PL.rangeEquity?PL.rangeEquity(i,200):.5;
 const opps=activeIndices().filter(j=>j!==i&&!G.players[j].folded&&!G.players[j].eliminated);
 const st=G.actionLog.filter(a=>a.street===G.street),checkedTo=!st.some(a=>a.type==="raise")&&opps.some(j=>st.some(a=>a.i===j&&a.type==="check"));
 return postflopGTOPure(p.hole,G.board,G.pot,callAmount(i),heroIsIP(i),lastPreflopRaiser()===i,G.street,eq,opps.length,checkedTo);
}
function analyze(i=0){return G.street==="Preflop"?preflopGTO(i):postflopGTO(i)}

/* ============ RECORDED-HAND PATH (history review) ============ */
function seatPos(h,seat){ // position label of any seat in a recorded hand
 const ids=(h.hc||[]).map((c,i)=>c&&c.length?i:-1).filter(i=>i>=0);
 if(h.btn==null||!ids.includes(seat)||!ids.includes(h.btn))return"";
 const n=ids.length,rel=(ids.indexOf(seat)-ids.indexOf(h.btn)+n)%n;
 if(n===2)return seat===h.btn?"small blind / button":"big blind";
 return rel===0?"button":rel===1?"small blind":rel===2?"big blind":rel===n-1?"cutoff":rel<=3?"early position":"middle position";
}
function recordedIP(h,d){
 const ids=(h.hc||[]).map((c,i)=>c&&c.length?i:-1).filter(i=>i>=0),n=ids.length;
 if(h.btn==null||n<2||!ids.includes(h.btn))return null;
 const folded=new Set((h.acts||[]).slice(0,d.ix).filter(a=>a.t==="fold").map(a=>a.i)),ord=j=>(ids.indexOf(j)-ids.indexOf(h.btn)-1+n)%n;
 return ids.filter(j=>!folded.has(j)).every(j=>j===0||ord(j)<ord(0));
}
function analyzeRecorded(h,d){
 if(!h||!d||!h.hole)return null;
 const hole=h.hole.map(s=>({r:s[0],s:s[1]})),board=(d.bd||[]).map(s=>({r:s[0],s:s[1]})),bb=h.bb||1;
 const preActs=(h.acts||[]).slice(0,d.ix).filter(a=>a.s==="Preflop");
 if(d.s==="Preflop"){
  const first=preActs.find(a=>a.t==="raise");
  return preflopGTOPure(hole,d.pos||"",preActs.filter(a=>a.t==="raise").length,preActs.filter(a=>a.t==="call").length,d.tc||0,bb,first?seatPos(h,first.i):"",preActs.some(a=>a.i===0&&a.t==="raise"));
 }
 const lastRaise=preActs.filter(a=>a.t==="raise").pop(),ipRec=recordedIP(h,d);
 const isIP=ipRec!=null?ipRec:["button","cutoff","small blind / button"].includes(d.pos||"");
 const sa=(h.acts||[]).slice(0,d.ix).filter(a=>a.s===d.s),checkedTo=!sa.some(a=>a.t==="raise")&&sa.some(a=>a.i!==0&&a.t==="check");
 return postflopGTOPure(hole,board,d.pot||0,d.tc||0,isIP,!!(lastRaise&&lastRaise.i===0),d.s,d.eq!=null?d.eq:.5,d.k||1,checkedTo);
}

/* ============ GRADING (mixed-strategy friendly) ============ */
function grade(choice,spot){
 if(!spot)return"unknown";
 const w=spot[choice]||0;
 return w>=.15?"aligned":w>=.05?"marginal":"deviates";
}
const gradeLabel=g=>g==="aligned"?"✓ GTO-aligned":g==="marginal"?"⚠ Rare line":g==="deviates"?"✗ Deviates":"";
function formatStrategy(spot){
 if(!spot)return"";
 const out=[];
 if(spot.raise)out.push(`Raise ${pct(spot.raise)}`);if(spot.bet)out.push(`Bet ${pct(spot.bet)}`);
 if(spot.call)out.push(`Call ${pct(spot.call)}`);if(spot.check)out.push(`Check ${pct(spot.check)}`);
 if(spot.fold)out.push(`Fold ${pct(spot.fold)}`);
 let s=out.join(" · ");if(spot.sizing)s+=` (${spot.sizing})`;
 return s;
}
const mixedNote=spot=>ACTS.filter(k=>(spot[k]||0)>=.2).length>=2?`<br><span class="mut">Mixed spot: more than one action is correct here.</span>`:"";

/* ============ EXPLOIT NOTES (GTO is a baseline; the bots aren't GTO) ============ */
const EXPLOIT={
 "Calling Station":"calls too much: value-bet thinner and skip bluffs.",
 "The Nit":"folds a lot: steal more, and respect their raises.",
 "The Rock":"very tight: steal blinds and fold to their aggression.",
 "The Maniac":"bluffs constantly: call down lighter and let them bet into you.",
 "LAG":"pressures with wide ranges: call wider and 3-bet for value.",
 "TAG":"plays close to solid: GTO is a good baseline.",
 "The Gambler":"chases draws: charge draws with bigger bets and value-bet pairs.",
 "The Trapper":"slow-plays: be careful when a passive player suddenly raises.",
 "Social Player":"inconsistent: prefer value bets over fancy bluffs.",
 "The Explorer":"unpredictable: stay near GTO."
};
function exploitHTML(h,d){
 const acts=(h.acts||[]).slice(0,d.ix).filter(a=>a.i!==0&&a.t!=="fold"),last=acts[acts.length-1],p=last&&(h.pers||[])[last.i];
 return p&&EXPLOIT[p]?`<br><span class="mut">Exploit vs ${p}: ${EXPLOIT[p]}</span>`:"";
}
function liveExploit(){ // only what you could have observed at the table
 if(!PL.model)return"";
 const la=[...(G.actionLog||[])].reverse().find(a=>a.i!==0&&a.type!=="fold");if(!la)return"";
 const m=PL.model(la.i);if(m.n<8)return"";
 const b=[];
 if(m.ftb>.58)b.push(`folds to bets ${pct(m.ftb)}, so bluff more`);else if(m.ftb<.35)b.push(`rarely folds (${pct(m.ftb)}), so value-bet thinner and skip bluffs`);
 if(m.af>2.5)b.push("very aggressive, so call down lighter");
 return b.length?`${G.players[la.i].name}: ${b.join("; ")}.`:"";
}

/* ============ REVIEW CARD ============ */
function reviewCardHTML(h,d){
 let spot;try{spot=analyzeRecorded(h,d)}catch(e){return""}
 if(!spot)return"";
 const isBet=d.t==="raise"&&d.s!=="Preflop"&&d.tc===0,choice=isBet?"bet":d.t,g=grade(choice,spot);
 if(g==="unknown")return"";
 const cls=g==="aligned"?"ok":g==="marginal"?"warn":"bad",color=cls==="ok"?"#3fb950":cls==="warn"?"#d29922":"#f85149";
 let extra="";
 if(spot.mdf)extra=`<br><span class="mut">MDF ${Math.round(spot.mdf*100)}% · Pot odds ${Math.round(spot.odds*100)}% · Equity ${Math.round(spot.equity*100)}%</span>`;
 else if(spot.equity!=null&&d.s!=="Preflop")extra=`<br><span class="mut">Equity vs range: ${Math.round(spot.equity*100)}%</span>`;
 return`<div class="pcard gto-review" style="border-color:${color}"><b>📐 GTO · ${d.s}</b><br><b style="color:${color}">${gradeLabel(g)}</b> — you chose <b>${choice}</b>. GTO: ${formatStrategy(spot)}`
  +(spot.reasoning?`<br><span class="mut">${spot.reasoning}</span>`:"")+extra+mixedNote(spot)+exploitHTML(h,d)+`</div>`;
}

/* ============ FULL REVIEW PANEL ============ */
function reviewAnalysisPanelHTML(h,d){
 if(!h||!d||!h.hole)return"";
 const hole=h.hole.map(s=>({r:s[0],s:s[1]})),board=(d.bd||[]).map(s=>({r:s[0],s:s[1]}));
 const street=d.s||"?",pos=d.pos||"",pot=d.pot||0,toCall=d.tc||0,eq=d.eq!=null?d.eq:null,odds=toCall?toCall/(pot+toCall):0;
 let made="",hasDraw=false;
 if(board.length>=3){
  const e=evaluate([...hole,...board]);
  made=["High card","Pair","Two pair","Three of a kind","Straight","Flush","Full house","Four of a kind","Straight flush"][e[0]];
  hasDraw=detectDraw(hole,board);
 }
 const prev=(h.acts||[]).slice(0,d.ix).filter(a=>a.i!==0);let lastOpp=null;
 for(let i=prev.length-1;i>=0;i--)if(prev[i].t!=="fold"){lastOpp=prev[i];break}
 let oppRead;
 if(!lastOpp)oppRead=`<span class="analysis-muted">No opponent action yet. The read starts with position and starting ranges.</span>`;
 else{
  const nm=(h.names[lastOpp.i]||"Opponent")+(h.pers[lastOpp.i]?` (${h.pers[lastOpp.i]})`:"");
  const desc=lastOpp.t==="raise"?`raised to ${money(lastOpp.a)}`:lastOpp.t==="call"?`called ${money(lastOpp.a)}`:lastOpp.t==="check"?"checked":lastOpp.t;
  const interp=lastOpp.t==="raise"?"The raise concentrates their range toward stronger made hands and credible draws, but aggressive players keep more bluffs.":lastOpp.t==="call"?"The call removes many very weak hands while keeping pairs, draws and medium-strength holdings.":lastOpp.t==="check"?"The check keeps a broad range; it is not evidence that the player has nothing.":"";
  oppRead=`<b>${nm} ${desc}.</b> ${interp}`;
 }
 let spot=null;try{spot=analyzeRecorded(h,d)}catch(e){}
 const probs={};let sizing="",reasoning="";
 if(spot){for(const k of ACTS)if(spot[k])probs[k]=spot[k];sizing=spot.sizing||"";reasoning=spot.reasoning||""}
 const rows=Object.keys(probs).length?Object.entries(probs).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`<div class="prob-row"><span>${k[0].toUpperCase()+k.slice(1)}</span><div class="prob-track"><div class="prob-fill" style="width:${Math.round(v*100)}%"></div></div><strong>${pct(v)}</strong></div>`).join(""):`<span class="analysis-muted">No GTO recommendation available for this spot.</span>`;
 let best="";
 if(Object.keys(probs).length){
  const [k,v]=Object.entries(probs).sort((a,b)=>b[1]-a[1])[0];
  let label=k[0].toUpperCase()+k.slice(1);
  if(k==="bet"&&street==="Preflop")label="Raise";if(k==="raise"&&street!=="Preflop"&&!toCall)label="Bet";
  if(sizing)label+=` (${sizing})`;
  best=`<div class="analysis-optimal">Highest-weight action: ${label} · ${pct(v)}</div>`;
 }
 const parts=[pos||"unknown position"];if(made)parts.push(made);if(hasDraw)parts.push("flush / straight draw");parts.push(`Pot ${money(pot)}`);if(toCall)parts.push(`Call ${money(toCall)}`);
 return`<div class="analysis-head"><b>📡 GTO Analysis</b><span class="analysis-muted">${street} · range-weighted</span></div>`
  +`<div class="analysis-card"><b>What the table sees</b><br>${oppRead}<br><br><b>Your situation</b><br>${parts.join(" · ")}</div>`
  +`<div class="analysis-grid"><div class="analysis-card"><b>Estimated equity</b><div style="font-size:25px;font-weight:800">${eq!=null?pct(eq):"–"}</div>${toCall?`You need <b>${pct(odds)}</b> equity to call.`:"No call is required."}</div><div class="analysis-card"><b>Recommended action mix</b>${rows}</div></div>`
  +`<div class="analysis-card">${best}${reasoning?`<div class="analysis-note">${reasoning}</div>`:""}${exploitHTML(h,d)}<div class="analysis-muted">GTO heuristic: simplified lookup tables, not a full solver. Against these bots an exploitative line can beat it.</div></div>`;
}

/* ============ LIVE UI ============ */
const wantsGTO=()=>{const m=$("mode")&&$("mode").value;return m==="analysis"||m==="learning"};
function injectGTOCard(){
 if(!G.players||!G.players[0]||!G.players[0].hole.length||!wantsGTO())return;
 const target=$("mode").value==="analysis"?$("analysisBox"):$("learningBox");if(!target)return;
 const spot=analyze(0);if(!spot)return;
 target.querySelectorAll&&target.querySelectorAll(".gto-card").forEach(n=>n.remove());
 const ex=liveExploit(),card=document.createElement("div");card.className="gto-card";
 card.innerHTML=`<div class="gto-header"><b>📐 GTO Strategy</b><span>${G.street}</span></div><div class="gto-action">${formatStrategy(spot)}</div>`
  +(spot.reasoning?`<div class="gto-reason">${spot.reasoning}</div>`:"")
  +(spot.mdf?`<div class="gto-mdf">MDF ${pct(spot.mdf)} · Pot odds ${pct(spot.odds)} · Equity ${pct(spot.equity)}</div>`:"")
  +(spot.equity!=null&&!spot.mdf?`<div class="gto-mdf">Equity vs range: ${pct(spot.equity)}</div>`:"")
  +(ex?`<div class="gto-mdf">Exploit: ${ex}</div>`:"");
 target.insertBefore(card,target.firstChild);
}
function showVerdict(choice,spot){
 if(!wantsGTO())return;
 const target=$("mode").value==="analysis"?$("analysisBox"):$("learningBox");if(!target)return;
 const g=grade(choice,spot),cls=g==="aligned"?"ok":g==="marginal"?"warn":"bad",div=document.createElement("div");
 target.querySelectorAll&&target.querySelectorAll(".gto-verdict").forEach(n=>n.remove());
 div.className=`gto-verdict ${cls}`;
 div.innerHTML=`<b>${gradeLabel(g)}</b> — you chose <b>${choice}</b>. GTO: ${formatStrategy(spot)}`;
 target.insertBefore(div,target.firstChild);
}
function choiceKey(type,spot){
 if(type==="fold"||type==="check"||type==="call")return type;
 if(type==="raise")return"raise"in spot?"raise":"bet"in spot?"bet":"raise";
 return type;
}
const _sd=showDecision;
showDecision=function(){_sd.apply(this,arguments);try{injectGTOCard()}catch(e){}};
const _ta=takeAction;
takeAction=function(i,type,target){
 const spot=(i===0&&G.actionable&&G.turn===0&&wantsGTO())?(()=>{try{return analyze(0)}catch(e){return null}})():null;
 const len=G.actionLog?G.actionLog.length:0,result=_ta.apply(this,arguments);
 if(spot&&(G.actionLog?G.actionLog.length:0)>len){
  const la=G.actionLog[G.actionLog.length-1];
  try{showVerdict(choiceKey(la.type,spot),spot)}catch(e){}
 }
 return result;
};

/* ============ PUBLIC API ============ */
PL.GTO={
 analyze,preflopGTO,postflopGTO,preflopGTOPure,postflopGTOPure,analyzeRecorded,reviewCardHTML,reviewAnalysisPanelHTML,
 grade,gradeLabel,formatStrategy,mdf:(bet,pot)=>pot/(pot+bet),alpha:(bet,pot)=>bet/(pot+bet),bluffRatio:(bet,pot)=>bet/pot,
 handKey,expandRange,analyzeBoard,drawInfo,tierOf,RFI,THREE_BET,FOUR_BET
};

const css=document.createElement("style");
css.textContent=`
.gto-card{margin:8px 0;padding:8px 10px;border:1px solid rgba(96,165,250,.4);border-radius:8px;background:rgba(96,165,250,.08);font-size:13px}
.gto-header{display:flex;justify-content:space-between;margin-bottom:4px}.gto-header b{color:#60a5fa}.gto-header span{opacity:.7}
.gto-action{font-weight:700;font-size:14px;margin:4px 0}.gto-reason,.gto-mdf{font-size:12px;opacity:.85}
.gto-verdict{margin:6px 0;padding:6px 10px;border-radius:6px;font-size:13px}
.gto-verdict.ok{background:rgba(63,185,80,.15);color:#3fb950}.gto-verdict.warn{background:rgba(210,153,34,.15);color:#d29922}.gto-verdict.bad{background:rgba(248,81,73,.15);color:#f85149}
.gto-review{margin-top:8px}.gto-review .mut{opacity:.75;font-size:12px}
.pls .analysis-head{display:flex;justify-content:space-between;align-items:baseline;margin:10px 0 6px;font-size:14px}.pls .analysis-head b{font-weight:700}
.pls .analysis-card{border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:10px 12px;margin:6px 0;font-size:13px;line-height:1.5}
.pls .analysis-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}@media(max-width:600px){.pls .analysis-grid{grid-template-columns:1fr}}
.pls .analysis-optimal{font-weight:700;margin-bottom:6px}.pls .analysis-muted{opacity:.72;font-size:12px}
.pls .analysis-note{font-size:12px;opacity:.85;margin:4px 0;padding:4px 6px;background:rgba(255,255,255,.04);border-radius:4px}
.pls .prob-row{display:flex;align-items:center;gap:8px;font-size:12px;margin:4px 0}.pls .prob-row span{min-width:46px}
.pls .prob-track{flex:1;height:6px;background:rgba(255,255,255,.1);border-radius:3px;overflow:hidden}.pls .prob-fill{height:100%;background:#60a5fa}
.pls .prob-row strong{min-width:36px;text-align:right}`;
document.head.appendChild(css);
})();
