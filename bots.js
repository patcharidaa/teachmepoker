/* Pocket Lab — adaptive bots (v2).  Load AFTER game.js and BEFORE tracker.js.
   - Bots watch how every player (including you) actually plays and adapt.
   - Personalities are a starting point; mood, tilt, winning streaks and "gear shifts" move them.
   - More aggression: steals, isolations, 3/4-bets, c-bets, barrels, stabs, check-raises, semi-bluffs.
   - Bets are sized in big blinds / pot fractions and rounded to chip (small-blind) multiples.
   Set PL.useOld=true in the console to switch back to the original bots. */
(function(){
"use strict";
const PL=window.PL=window.PL||{};
PL.trials=PL.trials||{pre:110,post:200};
if(typeof RANK_INDEX==="undefined")window.RANK_INDEX=Object.fromEntries([...RANKS].map((c,i)=>[c,i]));
const K=c=>c.r+c.s,clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),lerp=(a,b,t)=>a+(b-a)*t;

/* ---------- Hand scores ---------- */
function chen(h){ // Chen formula, a quick preflop hand score (AA=20, 72o=-1)
 let a=h[0],b=h[1];if(rank(a)<rank(b))[a,b]=[b,a];
 const pts=c=>({A:10,K:8,Q:7,J:6})[c.r]??rank(c)/2;
 if(a.r===b.r)return Math.max(5,pts(a)*2);
 let s=pts(a);if(a.s===b.s)s+=2;
 const g=rank(a)-rank(b)-1;s-=[0,1,2,4][g]??5;
 if(g<=1&&rank(a)<12)s+=1;
 return Math.ceil(s);
}
const OPEN={"early position":9,"middle position":8,"cutoff":6.5,"button":5,"small blind":6,"big blind":4,"small blind / button":3};
function shape(h,b){ // rough 0..1 strength incl. draws, used to model opponents' ranges
 const all=h.concat(b),e=evaluate(all),cat=e[0],br=b.map(rank).sort((x,y)=>y-x),be=evaluate(b);
 let s;
 if(cat===0)s=.04+Math.max(rank(h[0]),rank(h[1]))/14*.05;
 else if(cat===1){
  const pr=e[1],mine=h.some(c=>rank(c)===pr);
  if(!mine)s=.06;else if(pr>br[0])s=.62;
  else if(pr===br[0])s=.46+Math.max(0,...h.map(rank).filter(r=>r!==pr))/14*.06;
  else if(pr===br[1])s=.30;else s=.18;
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
function wet(b){ // 0 = dry board, 1 = very draw-heavy board
 if(b.length<3)return 0;
 const sc={};b.forEach(c=>sc[c.s]=(sc[c.s]||0)+1);const ms=Math.max(...Object.values(sc));
 const rs=[...new Set(b.map(rank))].sort((x,y)=>x-y);let conn=0;
 for(let k=0;k+2<rs.length;k++)if(rs[k+2]-rs[k]<=4)conn=1;
 return Math.min(1,(ms>=3?.4:ms===2?.12:0)+conn*.35+(rs.length<b.length?-.1:0));
}

/* ---------- Learning how everyone plays (bots can exploit YOU) ---------- */
PL.obs=[];let obsG=null;
const ob=i=>PL.obs[i]||(PL.obs[i]={h:0,vp:0,pf:0,fo:0,ca:0,ra:0});
function model(i){const o=ob(i);return{n:o.h,vpip:(o.vp+1.8)/(o.h+6),pfr:(o.pf+.9)/(o.h+6),ftb:(o.fo+2.25)/(o.fo+o.ca+5),af:(o.ra+3)/(o.ca+3)}}
function learn(){
 const f={};
 for(const a of G.actionLog||[]){
  const o=ob(a.i),x=f[a.i]||(f[a.i]={});
  if(!x.h){x.h=1;o.h++}
  if(a.street==="Preflop"){
   if((a.type==="call"||a.type==="raise")&&!x.v){x.v=1;o.vp++}
   if(a.type==="raise"&&!x.r){x.r=1;o.pf++}
  }else if(a.type==="fold")o.fo++;else if(a.type==="call")o.ca++;else if(a.type==="raise")o.ra++;
 }
}
const _nh=newHand;
newHand=function(){
 if(obsG!==G){obsG=G;PL.obs=[]}
 if(G.handOver&&!G._learned){learn();G._learned=true}
 const before=G.hand,out=_nh.apply(this,arguments);
 if(G.hand!==before)G._learned=false;
 return out;
};

/* ---------- Opponent range model (from what they actually did) ---------- */
function oppAccept(j){
 const m=model(j),A=G.actionLog.filter(a=>a.i===j),pre=A.filter(a=>a.street==="Preflop");
 const r=pre.filter(a=>a.type==="raise").length,called=pre.some(a=>a.type==="call");
 const minChen=r?8.5+(.15-m.pfr)*14+(r-1)*2.5:called?4+(.3-m.vpip)*8:-9;
 const preAcc=h=>{const c=chen(h);return c>=minChen?1:Math.exp(-(minChen-c)*.55)};
 if(G.street==="Preflop")return preAcc;
 const cur=A.filter(a=>a.street===G.street),last=[...cur].reverse().find(a=>a.type==="raise");
 let t=0;
 if(last){const f=Math.min(1.6,last.amount/Math.max(G.bb,last.pot-last.amount));t=.18+.36*Math.min(1,f)}
 else if(cur.some(a=>a.type==="call"))t=.12;
 t+=.08*new Set(A.filter(a=>a.street!=="Preflop"&&a.street!==G.street&&a.type==="raise").map(a=>a.street)).size;
 t*=1-.55*clamp((m.af-.8)/3.2,0,.8); // aggressive players bet wider
 const w=r||called;
 return(h,b)=>{const s=shape(h,b);return(w?preAcc(h):1)*(s>=t?1:Math.exp(-(t-s)*6))};
}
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
   for(let at=0;at<6;at++){sw(Math.random()*m|0,m-1);sw(Math.random()*(m-1)|0,m-2);h=[d[m-1],d[m-2]];if(Math.random()<f(h,G.board))break}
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

/* ---------- Living personalities ---------- */
function style(i){
 const p=G.players[i],b=$("personalityEnabled").checked?p.personality:PERSONALITIES[8];
 const m=p.mind||(p.mind={h:-1,start:null,tilt:0,conf:0,a:0,b:0,l:0,gear:0,left:0});
 if(m.h!==G.hand){ // once per hand: update mood from results, drift, maybe shift gears
  m.h=G.hand;const st=p.stack+G.contrib[i];
  if(m.start!=null){const d=(st-m.start)/G.bb;
   m.tilt=clamp(m.tilt*.8+(d<-12?b.tilt*Math.min(1,-d/40)*1.6:0),0,1);
   m.conf=clamp(m.conf*.85+(d>12?.3:0),0,1);}
  m.start=st;
  for(const k of["a","b","l"])m[k]=clamp(m[k]*.9+(Math.random()-.5)*.16,-.3,.3);
  if(--m.left<=0){m.gear=Math.random()<.4?(Math.random()<.5?1:-1):0;m.left=8+(Math.random()*20|0)}
 }
 const S={name:b.name,
  agg:clamp(.2+.65*b.agg+m.a+.18*m.tilt+.08*m.gear+.05*m.conf,.12,1),
  bluff:clamp(.06+.75*b.bluff+m.b+.2*m.tilt+.08*m.gear,.03,.9),
  call:clamp(b.call+m.l*.5+.1*m.tilt,.05,1),
  vpip:clamp(b.vpip+m.l*.25+.12*m.tilt+.06*m.gear,.06,.95),
  overbet:b.overbet,trap:b.trap};
 if(b.name==="The Explorer"){S.agg=clamp(S.agg+(Math.random()-.5)*.5,.12,1);S.bluff=clamp(S.bluff+(Math.random()-.5)*.5,.03,.9)}
 return S;
}

/* ---------- Helpers: position, sizing in blinds ---------- */
function order(i){const ids=activeIndices();return(ids.indexOf(i)-ids.indexOf(G.button)-1+ids.length)%ids.length}
function isIP(i){const o=order(i);return G.players.every((p,j)=>j===i||p.folded||p.eliminated||order(j)<o)}
function preAggressor(){const r=[...G.actionLog].reverse().find(a=>a.street==="Preflop"&&a.type==="raise");return r?r.i:-1}
const chip=()=>Math.max(1,G.sb),rnd=x=>Math.max(chip(),Math.round(x/chip())*chip());
function commitTo(i,target){ // legal, chip-rounded "bet/raise to"; jams when little would be left behind
 const p=G.players[i],max=p.streetBet+p.stack;
 let t=Math.max(rnd(target),G.highest?G.highest+G.raiseSize:G.bb);
 if(t>=max||max-t<Math.max(G.bb*3,t*.35))t=max;
 return Math.min(max,t);
}
const betTo=(i,frac)=>commitTo(i,Math.max(G.bb,G.pot*frac*(.92+Math.random()*.16)));
const raiseTo=(i,big)=>commitTo(i,G.highest*((isIP(i)?2.4:3)+(big?.6:0)+Math.random()*.4));

/* ---------- Preflop ---------- */
function preflop(i,p,S,skill){
 const toCall=callAmount(i),pos=positionLabel(i),bb=G.bb,eff=(p.stack+p.streetBet)/bb;
 const L=G.actionLog.filter(a=>a.street==="Preflop"),raises=L.filter(a=>a.type==="raise").length,limpers=L.filter(a=>a.type==="call").length;
 const opener=raises?[...L].reverse().find(a=>a.type==="raise").i:-1,wide=opener>=0?clamp((model(opener).pfr-.12)/.25,0,1):0;
 const shift=(.24-S.vpip)*14+(skill-.9)*4,ch=chen(p.hole)+(Math.random()-.5)*2+(p.noise-.5);
 const odds=toCall/(G.pot+toCall||1),cc=()=>toCall?["call",0]:["check",0],fc=()=>toCall?["fold",0]:["check",0];
 const late=["cutoff","button","small blind","small blind / button"].includes(pos);
 if(eff<=14){const thr=(pos==="early position"?9.5:7)+(raises?1.5:0)+shift*.4-(skill>.95?1:0);return ch>=thr?["raise",p.streetBet+p.stack]:fc()}
 if(!raises){
  if(pos==="big blind"&&!toCall)return ch>=8.5+shift*.5&&Math.random()<.5+.45*S.agg?["raise",commitTo(i,bb*(3.5+limpers))]:["check",0];
  const thr=(OPEN[pos]??6)+shift;
  const open=()=>["raise",commitTo(i,bb*((pos==="small blind"?3:2.2+Math.random()*.7)+limpers))];
  if(ch>=thr){
   if(S.agg<.35&&S.call>.6&&!limpers&&Math.random()<.5)return cc();
   return Math.random()<.78+.2*S.agg?open():cc();
  }
  if(late&&ch>=thr-2.5&&Math.random()<S.bluff*.7+.12)return open();               // steal
  if(limpers&&pos!=="early position"&&ch>=thr-2&&Math.random()<S.agg*.5)return open(); // isolate limpers
  if(ch>=thr-1.5&&odds<.2&&S.call>.5)return cc();
  return fc();
 }
 const callThr=8.2+(raises-1)*2.5+shift*.7-(S.call-.5)*3+(odds-.25)*8-(pos==="big blind"?1.5:0)-wide*1.8;
 const threeThr=11+(raises-1)*2+shift*.5-wide*2,ip=late||pos==="cutoff";
 const bluff3=raises===1&&ch>=4.5&&(p.hole.some(c=>c.r==="A")||p.hole[0].s===p.hole[1].s)&&Math.random()<(.05+S.bluff*.28+wide*.15)*(late?1.2:.8);
 if(raises===1&&((ch>=threeThr&&Math.random()<.5+.45*S.agg)||bluff3))return["raise",commitTo(i,G.highest*(ip?3:3.8))];
 if(raises>=2&&ch>=threeThr+1&&Math.random()<.7)return["raise",commitTo(i,G.highest*2.3)];
 return ch>=callThr?cc():fc();
}

/* ---------- Postflop ---------- */
function postflop(i,p,S,skill){
 const toCall=callAmount(i),pot=G.pot,bb=G.bb,st=G.street,river=st==="River";
 const opps=G.players.map((q,j)=>j).filter(j=>j!==i&&!G.players[j].folded&&!G.players[j].eliminated),k=opps.length;
 const ip=isIP(i),adapt=clamp((skill-.5)*1.1,.15,.85),wt=wet(G.board),spr=p.stack/Math.max(pot,1);
 let eq=rangeEquity(i)+(p.noise-.5)*Math.max(0,1-skill)*.5;
 if(S.name==="The Gambler")eq+=(Math.random()-.3)*.12;
 const odds=toCall/(pot+toCall||1);
 let fold=1,avgF=0;for(const j of opps){const f=model(j).ftb;fold*=f;avgF+=f/k}
 const foldMul=lerp(1,clamp(fold/Math.pow(.45,k),.35,2.2),adapt);     // >1: opponents fold a lot, bluff more
 const station=lerp(0,clamp(.45-avgF,-.2,.25),adapt);                 // >0: opponents call a lot, value-bet thinner
 const iBet=G.actionLog.some(a=>a.i===i&&a.type==="raise"&&a.street!==st&&a.street!=="Preflop");
 const noBet=!G.actionLog.some(a=>a.street===st&&a.type==="raise");
 if(toCall>0){
  const f=toCall/Math.max(bb,pot-toCall),bettor=[...G.actionLog].reverse().find(a=>a.street===st&&a.type==="raise");
  let need=odds+.02+(1-S.call)*.07-(S.call-.5)*.14;
  if(S.name==="The Nit"||S.name==="The Rock")need+=.05;
  if(bettor&&bettor.i!==i)need-=clamp((model(bettor.i).af-1.5)*.025,0,.06)*adapt; // call down maniacs lighter
  if(eq>=.72+.03*(k-1)&&spr>.6&&Math.random()<.4+.55*S.agg&&!(S.trap>.6&&!river&&Math.random()<S.trap*.6))return["raise",raiseTo(i,eq>.86)];
  if(!river&&eq>.24&&eq<.5&&Math.random()<S.bluff*.55*foldMul*(k===1?1:.4)*(ip?1:.8))return["raise",raiseTo(i,false)]; // semi-bluff / check-raise
  if(eq>=need)return["call",0];
  if(eq>=need-.07&&Math.random()<.65/(1+f)*(skill>.95?1:.5))return["call",0];
  if(k===1&&Math.random()<S.bluff*.10*foldMul)return["raise",raiseTo(i,true)];
  return["fold",0];
 }
 const valueThr=.56+.04*(k-1)-(S.agg-.5)*.12-(ip?.02:0)-station*.25+(S.name==="The Nit"?.05:0);
 if(eq>=valueThr){
  if(S.trap>.6&&eq>.8&&!river&&Math.random()<S.trap*.55)return["check",0];
  if(spr<1.2&&eq>.6)return["raise",p.streetBet+p.stack];
  if(Math.random()<.62+.36*S.agg){
   let fr=(eq>.82?.66+Math.random()*.34:.4+Math.random()*.3)+wt*.2;
   if(eq>.82&&Math.random()<S.overbet*.35)fr=1.15+Math.random()*.35;
   return["raise",betTo(i,fr)];
  }
  return["check",0];
 }
 let bl=S.bluff*foldMul*(k===1?1:k===2?.4:.15)*(ip?1.15:.9);
 if(preAggressor()===i&&st==="Flop"&&k<=2)bl=Math.max(bl,(.5+.35*S.agg)*(k===1?1:.45)*clamp(foldMul,.6,1.5)*(1-wt*.35)); // c-bet
 else if(iBet&&!river)bl=Math.max(bl,(.3+.3*S.agg)*(k===1?1:.3)*foldMul*(eq>.25?1.3:.8));                               // barrel
 else if(ip&&noBet&&opps.every(j=>G.actionLog.some(a=>a.i===j&&a.street===st&&a.type==="check")))bl=Math.max(bl,(.3+.3*S.agg)*foldMul*(k<=2?1:.3)); // stab when checked to
 if(river)bl*=eq<.22?1:(eq>.42?0:.2);else if(eq>.42)bl*=.35;
 return Math.random()<clamp(bl,0,.92)?["raise",betTo(i,.33+Math.random()*.4+(river?.15:0)+wt*.1)]:["check",0];
}

function decide(i){
 const p=G.players[i],S=style(i),skill=difficulty();
 const r=G.street==="Preflop"?preflop(i,p,S,skill):postflop(i,p,S,skill),toCall=callAmount(i);
 if(toCall>0&&r[0]==="check")return["call",0];
 if(!toCall&&(r[0]==="call"||r[0]==="fold"))return["check",0];
 return r;
}
PL.oldBotDecision=botDecision;
botDecision=function(i){
 if(PL.useOld)return PL.oldBotDecision(i);
 try{return decide(i)}catch(e){console.error("[bots]",e);return PL.oldBotDecision(i)}
};
estimateEquity=function(t){return rangeEquity(0,t)};
analysisEquity=function(t){return rangeEquity(0,t)};
Object.assign(PL,{chen,OPEN,shape,rangeEquity,model,style,isIP,order});
})();
