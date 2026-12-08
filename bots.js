/* Pocket Lab — smarter bots.
   Load AFTER game.js and BEFORE tracker.js.
   Replaces botDecision() with an equity-driven engine (position-aware preflop,
   pot odds, range-narrowing from betting, semi-bluffs, c-bets, bet sizing)
   while keeping every personality's quirks. Set PL.useOld=true to switch back. */
(function(){
"use strict";
const PL=window.PL=window.PL||{};
PL.trials=PL.trials||{pre:110,post:200};
// game.js uses RANK_INDEX in the Analysis-mode range code but never defines it.
if(typeof RANK_INDEX==="undefined")window.RANK_INDEX=Object.fromEntries([...RANKS].map((c,i)=>[c,i]));

const K=c=>c.r+c.s,clamp=(x,a,b)=>Math.max(a,Math.min(b,x));

/* ---------- Preflop hand score (Chen formula) ---------- */
function chen(h){
 let a=h[0],b=h[1];if(rank(a)<rank(b))[a,b]=[b,a];
 const pts=c=>({A:10,K:8,Q:7,J:6})[c.r]??rank(c)/2;
 if(a.r===b.r)return Math.max(5,pts(a)*2);
 let s=pts(a);if(a.s===b.s)s+=2;
 const g=rank(a)-rank(b)-1;s-=[0,1,2,4][g]??5;
 if(g<=1&&rank(a)<12)s+=1;
 return Math.ceil(s);
}
// Chen cut-offs for opening, by position (a solid TAG baseline).
const OPEN={"early position":9,"middle position":8,"cutoff":6.5,"button":5,"small blind":6,"big blind":4,"small blind / button":3};

/* ---------- Post-flop hand shape: 0..1 rough strength incl. draws ---------- */
function shape(h,b){
 const all=h.concat(b),e=evaluate(all),cat=e[0],br=b.map(rank).sort((x,y)=>y-x),be=evaluate(b);
 let s;
 if(cat===0)s=.04+Math.max(rank(h[0]),rank(h[1]))/14*.05;
 else if(cat===1){
  const pr=e[1],mine=h.some(c=>rank(c)===pr);
  if(!mine)s=.06;
  else if(pr>br[0])s=.62;
  else if(pr===br[0])s=.46+Math.max(0,...h.map(rank).filter(r=>r!==pr))/14*.06;
  else if(pr===br[1])s=.30;
  else s=.18;
 }else if(cat===2)s=be[0]>=1?.46:.66;
 else{s=[0,0,0,.76,.82,.87,.93,.98,1][cat];if(be[0]>=cat&&e[1]===be[1])s=.3}
 if(b.length<5){
  const sc={};all.forEach(c=>sc[c.s]=(sc[c.s]||0)+1);
  if(Object.entries(sc).some(([su,n])=>n===4&&h.some(c=>c.s===su)))s+=.16;
  const u=[...new Set(all.map(rank))].sort((x,y)=>x-y);if(u.includes(14))u.unshift(1);
  for(let k=0;k+3<u.length;k++)if(u[k+3]-u[k]===3){s+=.10;break}
 }
 return Math.min(1,s);
}

/* ---------- Opponent range model (narrowed by what they actually did) ---------- */
function oppAccept(j){
 const P=G.players[j],per=P.personality||PERSONALITIES[8],A=G.actionLog.filter(a=>a.i===j);
 const pre=A.filter(a=>a.street==="Preflop"),r=pre.filter(a=>a.type==="raise").length;
 const called=pre.some(a=>a.type==="call");
 const minChen=r?8.5+(.3-per.vpip)*9+(r-1)*2.5:called?4+(.3-per.vpip)*8:-9;
 const preAcc=h=>{const c=chen(h);return c>=minChen?1:Math.exp(-(minChen-c)*.55)};
 if(G.street==="Preflop")return preAcc;
 const cur=A.filter(a=>a.street===G.street),last=[...cur].reverse().find(a=>a.type==="raise");
 let t=0;
 if(last){const f=Math.min(1.6,last.amount/Math.max(G.bb,last.pot-last.amount));t=.18+.36*Math.min(1,f)}
 else if(cur.some(a=>a.type==="call"))t=.12;
 t+=.08*new Set(A.filter(a=>a.street!=="Preflop"&&a.street!==G.street&&a.type==="raise").map(a=>a.street)).size;
 t*=1-.55*per.bluff;
 const weight=r||called?1:0;
 return(h,b)=>(weight?preAcc(h):1)*(shape(h,b)>=t?1:Math.exp(-(t-shape(h,b))*6));
}

/* ---------- Monte-Carlo equity vs. narrowed ranges (works for any seat) ---------- */
function rangeEquity(i,trials){
 const me=G.players[i];if(!me||me.hole.length<2)return .5;
 const opps=activeIndices().filter(j=>j!==i&&!G.players[j].folded);if(!opps.length)return 1;
 trials=trials||(G.board.length?PL.trials.post:PL.trials.pre);
 const known=new Set([...me.hole,...G.board].map(K)),d=makeDeck().filter(c=>!known.has(K(c))),M=d.length;
 const acc=opps.map(oppAccept),sw=(a,b)=>{const t=d[a];d[a]=d[b];d[b]=t};
 let tot=0,n=0;
 for(let t=0;t<trials;t++){
  let m=M;const hs=[];
  for(const f of acc){
   let h=null;
   for(let at=0;at<6;at++){
    sw(Math.random()*m|0,m-1);sw(Math.random()*(m-1)|0,m-2);
    h=[d[m-1],d[m-2]];
    if(Math.random()<f(h,G.board))break;
   }
   m-=2;hs.push(h);
  }
  const run=G.board.slice();
  while(run.length<5){sw(Math.random()*m|0,m-1);run.push(d[m-1]);m--}
  const mine=evaluate(me.hole.concat(run));let lose=false,ties=0;
  for(const h of hs){const c=cmp(mine,evaluate(h.concat(run)));if(c<0){lose=true;break}if(c===0)ties++}
  if(!lose)tot+=1/(ties+1);n++;
 }
 return n?tot/n:.5;
}

/* ---------- Helpers ---------- */
function order(i){const ids=activeIndices();return(ids.indexOf(i)-ids.indexOf(G.button)-1+ids.length)%ids.length}
function isIP(i){const o=order(i);return G.players.every((p,j)=>j===i||p.folded||p.eliminated||order(j)<o)}
function preAggressor(){const r=[...G.actionLog].reverse().find(a=>a.street==="Preflop"&&a.type==="raise");return r?r.i:-1}
function sized(i,frac){
 const p=G.players[i],toCall=callAmount(i),max=p.streetBet+p.stack;
 let t=G.highest+Math.max(G.bb,(G.pot+toCall)*frac*(.9+Math.random()*.2));
 t=Math.max(G.highest?G.highest+G.raiseSize:G.bb,Math.round(t));
 if(max-t<Math.max(G.bb*2,G.pot*.3))t=max;
 return Math.min(max,t);
}

/* ---------- Preflop ---------- */
function preflop(i,p,per,skill){
 const toCall=callAmount(i),pos=positionLabel(i),bb=G.bb,eff=(p.stack+p.streetBet)/bb;
 const raises=G.actionLog.filter(a=>a.street==="Preflop"&&a.type==="raise").length;
 const shift=(.24-per.vpip)*14+(skill-.9)*6;
 const ch=chen(p.hole)+(p.noise-.5)*2+(Math.random()-.5)*1.6;
 const odds=toCall/(G.pot+toCall||1),cc=()=>toCall?["call",0]:["check",0],fc=()=>toCall?["fold",0]:["check",0];
 if(eff<=12){ // short stack: push or fold
  const thr=(pos==="early position"?9:6.5)+(raises?2:0)+shift*.4;
  return ch>=thr?["raise",p.streetBet+p.stack]:fc();
 }
 if(!raises){
  const limpers=G.actionLog.filter(a=>a.street==="Preflop"&&a.type==="call").length;
  if(pos==="big blind"&&!toCall){
   return ch>=9.5+shift*.5&&Math.random()<.45+.5*per.agg?["raise",Math.round(bb*(3+limpers+Math.random()))]:["check",0];
  }
  const thr=(OPEN[pos]??6)+shift,size=Math.round(bb*(2.2+per.overbet*1.6+Math.random()*.5)+limpers*bb);
  if(ch>=thr){
   if(per.agg<.35&&per.call>.55&&Math.random()<.7)return cc();
   return Math.random()<.6+.4*per.agg?["raise",size]:cc();
  }
  if(["cutoff","button","small blind"].includes(pos)&&ch>=thr-2&&Math.random()<per.bluff*.5+.08)return["raise",size];
  if(ch>=thr-1.5&&odds<.2&&per.call>.55)return cc();
  return fc();
 }
 const callThr=8.5+(raises-1)*2.5+shift*.7-(per.call-.5)*3+(odds-.25)*8-(pos==="big blind"?1.5:0);
 const threeThr=11.5+(raises-1)*2+shift*.5;
 const bluff3=raises===1&&ch>=5.5&&p.hole.some(c=>c.r==="A")&&Math.random()<per.bluff*.22*(skill>.95?1.2:.8);
 if((ch>=threeThr&&Math.random()<.55+.4*per.agg)||bluff3){
  const ip=pos==="button"||pos==="cutoff";
  return["raise",Math.round(G.highest*(ip?2.8:3.5)+per.overbet*bb)];
 }
 return ch>=callThr?cc():fc();
}

/* ---------- Postflop ---------- */
function postflop(i,p,per,skill,hp){
 const toCall=callAmount(i),pot=G.pot,bb=G.bb,river=G.street==="River";
 const k=G.players.filter((q,j)=>j!==i&&!q.folded&&!q.eliminated).length,ip=isIP(i);
 let eq=rangeEquity(i)+(p.noise-.5)*Math.max(0,1-skill)*.5;
 if(per.name==="The Gambler")eq+=(Math.random()-.3)*.12;
 const odds=toCall/(pot+toCall||1);
 // Higher-skill bots exploit what the human has been doing (needs tracker.js).
 const bluffMul=hp&&hp.n>=15?(hp.foldToBet>.55?1.4:hp.foldToBet<.35?.55:1):1;
 if(toCall>0){
  const f=toCall/Math.max(bb,pot-toCall);
  let need=odds+.025+(1-per.call)*.06-(per.call-.5)*.14;
  if(per.name==="The Nit"||per.name==="The Rock")need+=.06;
  if(hp&&hp.af>3&&hp.n>=15)need-=.04;
  const valueRaise=eq>=.74+.03*(k-1)&&Math.random()<.45+.5*per.agg;
  if(valueRaise&&!(per.name==="The Trapper"&&!river&&Math.random()<.6))return["raise",sized(i,eq>.85?1:.75)];
  if(!river&&eq>.25&&eq<.45&&Math.random()<per.bluff*.4*bluffMul*(k===1?1:.4))return["raise",sized(i,.75)];
  if(eq>=need)return["call",0];
  if(skill>.95&&eq>=need-.06&&Math.random()<.6/(1+f))return["call",0]; // don't over-fold to small bets
  if(k===1&&Math.random()<per.bluff*.05*bluffMul)return["raise",sized(i,.8)];
  return["fold",0];
 }
 const valueThr=.60+.04*(k-1)-(per.agg-.5)*.10-(ip?.02:0)+(per.name==="The Nit"?.05:0);
 if(eq>=valueThr){
  if(per.name==="The Trapper"&&eq>.82&&!river&&Math.random()<.6)return["check",0];
  if(Math.random()<.5+.45*per.agg){
   let fr=eq>.82?.62+Math.random()*.3:.36+Math.random()*.25;
   if(eq>.8&&Math.random()<per.overbet*.35)fr=1.1+Math.random()*.4;
   return["raise",sized(i,fr)];
  }
  return["check",0];
 }
 let bl=per.bluff*bluffMul*(k===1?1:k===2?.35:.12)*(ip?1.1:.85);
 if(preAggressor()===i&&G.street==="Flop"&&k<=2)bl=Math.max(bl,(.4+.4*per.agg)*(k===1?1:.5));
 if(river)bl*=eq<.2?1:0;else if(eq>.45)bl*=.2;
 return Math.random()<bl?["raise",sized(i,.33+Math.random()*.4)]:["check",0];
}

function decide(i){
 const p=G.players[i],base=$("personalityEnabled").checked?p.personality:PERSONALITIES[8],skill=difficulty();
 const per=base.name==="The Explorer"?{...base,agg:clamp(base.agg+(Math.random()-.5)*.6,.1,1),bluff:clamp(base.bluff+(Math.random()-.5)*.6,.02,.9)}:base;
 const hp=skill>1&&i!==0&&PL.heroProfile?PL.heroProfile():null;
 const r=G.street==="Preflop"?preflop(i,p,per,skill):postflop(i,p,per,skill,hp),toCall=callAmount(i);
 if(toCall>0&&r[0]==="check")return["call",0];
 if(!toCall&&(r[0]==="call"||r[0]==="fold"))return["check",0];
 return r;
}

PL.oldBotDecision=botDecision;
botDecision=function(i){
 if(PL.useOld)return PL.oldBotDecision(i);
 try{return decide(i)}catch(e){console.error("[bots]",e);return PL.oldBotDecision(i)}
};
// The coach and Analysis panel now use the same action-aware range engine.
estimateEquity=function(t){return rangeEquity(0,t)};
analysisEquity=function(t){return rangeEquity(0,t)};
Object.assign(PL,{chen,OPEN,shape,rangeEquity});
})();
