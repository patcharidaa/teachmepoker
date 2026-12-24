/* Pocket Lab — adaptive bots (v3). Load AFTER game.js and BEFORE tracker.js.
   - Bots watch how every player (including you) actually plays and adapt.
   - Personalities are a starting point; mood, tilt, winning streaks, gear shifts,
     and "frustration" (a bot that's whiffed on several hands in a row starts to
     bluff more, at a rate set by its personality) all move them.
   - Bet/raise sizing scales with personality (agg, overbet, bluff) and hand
     strength (Chen preflop, Monte-Carlo equity postflop).
   - Bets are sized in big blinds / pot fractions and rounded to chip (SB) multiples.
   Set PL.useOld=true in the console to switch back to the original bots. */
(function(){
"use strict";
const PL = window.PL = window.PL || {};
PL.trials = PL.trials || {pre:110, post:200};

if(typeof RANK_INDEX === "undefined"){
  const _R = Array.from(RANKS);
  window.RANK_INDEX = Object.fromEntries(_R.map((c,i) => [c,i]));
}
const K = c => c.r + c.s;
const clamp = (x,a,b) => Math.max(a, Math.min(b, x));
const lerp = (a,b,t) => a + (b-a)*t;
const num = x => Number.isFinite(x) ? x : 0;

/* ---------- Hand scores ---------- */
function chen(h){ // Chen formula; AA=20, 72o=-1
 let a=h[0], b=h[1];
 if(rank(a) < rank(b)) [a,b] = [b,a];
 const pts = c => ({A:10,K:8,Q:7,J:6})[c.r] ?? rank(c)/2;
 if(a.r === b.r) return Math.max(5, pts(a)*2);
 let s = pts(a);
 if(a.s === b.s) s += 2;
 const g = rank(a) - rank(b) - 1;
 s -= [0,1,2,4][g] ?? 5;
 if(g <= 1 && rank(a) < 12) s += 1;
 return Math.ceil(s);
}
const OPEN = {
 "early position": 9, "middle position": 8, "cutoff": 6.5,
 "button": 5, "small blind": 6, "big blind": 4, "small blind / button": 3
};

function shape(h, b){ // rough 0..1 hand strength incl. draws; for opponent modeling
 const all = h.concat(b);
 const e = evaluate(all);
 const cat = e[0];
 const br = b.map(rank).sort((x,y) => y-x);
 const be = evaluate(b);
 let s;
 if(cat === 0) s = .04 + Math.max(rank(h[0]), rank(h[1]))/14 * .05;
 else if(cat === 1){
  const pr = e[1];
  const mine = h.some(c => rank(c) === pr);
  if(!mine) s = .06;
  else if(pr > br[0]) s = .62;
  else if(pr === br[0]) s = .46 + Math.max(0, ...h.map(rank).filter(r => r !== pr))/14 * .06;
  else if(pr === br[1]) s = .30;
  else s = .18;
 }
 else if(cat === 2) s = be[0] >= 1 ? .46 : .66;
 else {
  s = [0,0,0,.76,.82,.87,.93,.98,1][cat];
  if(be[0] >= cat && e[1] === be[1]) s = .3;
 }
 if(b.length < 5){
  const sc = {};
  all.forEach(c => sc[c.s] = (sc[c.s]||0) + 1);
  if(Object.entries(sc).some(([su,n]) => n === 4 && h.some(c => c.s === su))) s += .16;
  const u = [...new Set(all.map(rank))].sort((x,y) => x-y);
  if(u.includes(14)) u.unshift(1);
  for(let k=0; k+3<u.length; k++) if(u[k+3]-u[k] === 3){ s += .10; break; }
 }
 return Math.min(1, s);
}
function wet(b){ // 0 = dry, 1 = draw-heavy
 if(b.length < 3) return 0;
 const sc = {};
 b.forEach(c => sc[c.s] = (sc[c.s]||0) + 1);
 const ms = Math.max(...Object.values(sc));
 const rs = [...new Set(b.map(rank))].sort((x,y) => x-y);
 let conn = 0;
 for(let k=0; k+2<rs.length; k++) if(rs[k+2]-rs[k] <= 4) conn = 1;
 return Math.min(1, (ms >= 3 ? .4 : ms === 2 ? .12 : 0) + conn*.35 + (rs.length < b.length ? -.1 : 0));
}

/* ---------- Learning how everyone plays ---------- */
PL.obs = [];
let obsG = null;
const ob = i => PL.obs[i] || (PL.obs[i] = {h:0,vp:0,pf:0,fo:0,ca:0,ra:0});
function model(i){
 const o = ob(i);
 return {
  n: o.h,
  vpip: (o.vp + 1.8) / (o.h + 6),
  pfr:  (o.pf + .9)  / (o.h + 6),
  ftb:  (o.fo + 2.25) / (o.fo + o.ca + 5),
  af:   (o.ra + 3) / (o.ca + 3)
 };
}
function learn(){
 // Decay prior stats each hand so the model tracks RECENT play (≈33-hand window)
 for(const o of PL.obs){
  if(!o) continue;
  for(const k of ["h","vp","pf","fo","ca","ra"]) o[k] *= .97;
 }
 const f = {};
 for(const a of G.actionLog || []){
  const o = ob(a.i);
  const x = f[a.i] || (f[a.i] = {});
  if(!x.h){ x.h = 1; o.h++; }
  if(a.street === "Preflop"){
   if((a.type === "call" || a.type === "raise") && !x.v){ x.v = 1; o.vp++; }
   if(a.type === "raise" && !x.r){ x.r = 1; o.pf++; }
  } else if(a.type === "fold") o.fo++;
  else if(a.type === "call") o.ca++;
  else if(a.type === "raise") o.ra++;
 }
}
const _nh = newHand;
newHand = function(){
 if(obsG !== G){ obsG = G; PL.obs = []; }
 if(G.handOver && !G._learned){ learn(); G._learned = true; }
 const before = G.hand;
 const out = _nh.apply(this, arguments);
 if(G.hand !== before) G._learned = false;
 return out;
};

/* ---------- Opponent range model ---------- */
function oppAccept(j){
 const m = model(j);
 const A = G.actionLog.filter(a => a.i === j);
 const pre = A.filter(a => a.street === "Preflop");
 const r = pre.filter(a => a.type === "raise").length;
 const called = pre.some(a => a.type === "call");
 const minChen = r ? 8.5 + (.15 - m.pfr)*14 + (r-1)*2.5
                   : called ? 4 + (.3 - m.vpip)*8 : -9;
 const preAcc = h => {
  const c = chen(h);
  return c >= minChen ? 1 : Math.exp(-(minChen - c)*.55);
 };
 if(G.street === "Preflop") return preAcc;
 const cur = A.filter(a => a.street === G.street);
 const last = [...cur].reverse().find(a => a.type === "raise");
 let t = 0;
 if(last){
  const f = Math.min(1.6, last.amount / Math.max(G.bb, last.pot - last.amount));
  t = .18 + .36 * Math.min(1, f);
 } else if(cur.some(a => a.type === "call")) t = .12;
 t += .08 * new Set(A.filter(a => a.street !== "Preflop" && a.street !== G.street && a.type === "raise").map(a => a.street)).size;
 t *= 1 - .55 * clamp((m.af - .8)/3.2, 0, .8);
 const w = r || called;
 return (h, b) => {
  const s = shape(h, b);
  return (w ? preAcc(h) : 1) * (s >= t ? 1 : Math.exp(-(t - s)*6));
 };
}
function rangeEquity(i, trials){
 const me = G.players[i];
 if(!me || me.hole.length < 2) return .5;
 const opps = activeIndices().filter(j => j !== i && !G.players[j].folded);
 if(!opps.length) return 1;
 trials = trials || (G.board.length ? PL.trials.post : PL.trials.pre);
 const known = new Set([...me.hole, ...G.board].map(K));
 const d = makeDeck().filter(c => !known.has(K(c)));
 const M = d.length;
 const acc = opps.map(oppAccept);
 const sw = (a,b) => { const t=d[a]; d[a]=d[b]; d[b]=t; };
 let tot = 0, n = 0;
 for(let t=0; t<trials; t++){
  let m = M;
  const hs = [];
  for(const f of acc){
   let h = null;
   for(let at=0; at<6; at++){
    sw(Math.random()*m|0, m-1);
    sw(Math.random()*(m-1)|0, m-2);
    h = [d[m-1], d[m-2]];
    if(Math.random() < f(h, G.board)) break;
   }
   m -= 2;
   hs.push(h);
  }
  const run = G.board.slice();
  while(run.length < 5){
   sw(Math.random()*m|0, m-1);
   run.push(d[m-1]);
   m--;
  }
  const mine = evaluate(me.hole.concat(run));
  let lose = false, ties = 0;
  for(const h of hs){
   const c = cmp(mine, evaluate(h.concat(run)));
   if(c < 0){ lose = true; break; }
   if(c === 0) ties++;
  }
  if(!lose) tot += 1/(ties+1);
  n++;
 }
 return n ? tot/n : .5;
}

/* ---------- Living personalities + frustration ---------- */
function style(i){
 const p = G.players[i];
 const b = $("personalityEnabled").checked ? p.personality : PERSONALITIES[8];
 const m = p.mind || (p.mind = {
  h: -1, start: null, tilt: 0, conf: 0,
  a: 0, b: 0, l: 0, gear: 0, left: 0,
  frust: 0, aggrThisHand: false, _escal: 0
 });
 if(m.h !== G.hand){
  const prevH = m.h;
  m.h = G.hand;
  const st = p.stack + G.contrib[i];
  if(m.start != null){
   const d = (st - m.start) / G.bb;
   m.tilt = clamp(m.tilt*.8 + (d < -12 ? b.tilt*Math.min(1, -d/40)*1.6 : 0), 0, 1);
   m.conf = clamp(m.conf*.85 + (d > 12 ? .3 : 0), 0, 1);
  }
  m.start = st;
  // Frustration: consecutive passive hands since last aggression.
  // - If the last time we saw this bot it was aggressive, frust resets to
  //   the number of hands it's been skipped since (all passive).
  // - Otherwise, +1 for the prior hand plus any skipped hands.
  if(prevH >= 0){
   const missed = G.hand - prevH - 1;
   if(m.aggrThisHand) m.frust = missed;
   else m.frust = (m.frust||0) + 1 + missed;
   if(m.frust > 12) m.frust = 12;
  }
  m.aggrThisHand = false;
  // Random drift
  for(const k of ["a","b","l"]) m[k] = clamp(m[k]*.9 + (Math.random()-.5)*.16, -.3, .3);
  // Gear shifts
  if(--m.left <= 0){
   m.gear = Math.random() < .4 ? (Math.random() < .5 ? 1 : -1) : 0;
   m.left = 8 + (Math.random()*20|0);
  }
  // Frustration escalation stored once per hand.
  // Step = 2.5% per missed hand × personality (Nit ≈ 1.6%, Maniac ≈ 5%)
  const escalMul = 0.5 + num(b.bluff) * 3;
  m._escal = Math.min(m.frust||0, 10) * 0.025 * escalMul;
 }
 // Sanitize (guards against NaN from any future source)
 m.a = num(m.a); m.b = num(m.b); m.l = num(m.l);
 m.tilt = num(m.tilt); m.conf = num(m.conf); m.gear = num(m.gear);
 const tight = clamp(1 - 2.2 * num(b.vpip), 0, 1) * 0.06;
 const S = {
  name: b.name,
  agg:   clamp(.2 + .65*b.agg + m.a + .18*m.tilt + .08*m.gear + .05*m.conf, .12, 1),
  bluff: clamp(.06 + .75*b.bluff + m.b + .2*m.tilt + .08*m.gear + (m._escal||0), .03, .92),
  call:  clamp(b.call + m.l*.5 + .1*m.tilt, .05, 1),
  vpip:  clamp(b.vpip + m.l*.25 + .12*m.tilt + .06*m.gear, .06, .95),
  overbet: b.overbet,
  trap: b.trap,
  tight: tight
 };
 if(b.name === "The Explorer"){
  S.agg   = clamp(S.agg   + (Math.random()-.5)*.5, .12, 1);
  S.bluff = clamp(S.bluff + (Math.random()-.5)*.5, .03, .92);
 }
 return S;
}

/* ---------- Helpers ---------- */
function order(i){
 const ids = activeIndices();
 return (ids.indexOf(i) - ids.indexOf(G.button) - 1 + ids.length) % ids.length;
}
function isIP(i){
 const o = order(i);
 return G.players.every((p,j) => j === i || p.folded || p.eliminated || order(j) < o);
}
function preAggressor(){
 const r = [...G.actionLog].reverse().find(a => a.street === "Preflop" && a.type === "raise");
 return r ? r.i : -1;
}
const chip = () => Math.max(1, G.sb);
const rnd  = x => Math.max(chip(), Math.round(x/chip())*chip());
const MIN_BET = () => Math.max(G.sb, G.bb * .5); // postflop min bet ≈ 1 SB (tune if needed)

function commitTo(i, target){
 const p = G.players[i];
 const max = p.streetBet + p.stack;
 let t = Math.max(rnd(target), G.highest ? G.highest + G.raiseSize : MIN_BET());
 if(t >= max || max - t < Math.max(G.bb*3, t*.35)) t = max;
 return Math.min(max, t);
}
const betTo = (i, frac) => commitTo(i, Math.max(G.bb, G.pot * frac * (.92 + Math.random()*.16)));

function raiseTo(i, big, S){
 S = S || style(i);
 const base = (isIP(i) ? 2.4 : 3) * (0.9 + 0.3*S.agg);
 return commitTo(i, G.highest * (base + (big?.6:0) + Math.random()*.4));
}

/* ---------- Preflop ---------- */
function preflop(i, p, S, skill){
 const toCall = callAmount(i);
 const pos = positionLabel(i);
 const bb = G.bb;
 const eff = (p.stack + p.streetBet) / bb;
 const L = G.actionLog.filter(a => a.street === "Preflop");
 const raises = L.filter(a => a.type === "raise").length;
 const limpers = L.filter(a => a.type === "call").length;
 const opener = raises ? [...L].reverse().find(a => a.type === "raise").i : -1;
 const wide = opener >= 0 ? clamp((model(opener).pfr - .12)/.25, 0, 1) : 0;
 const shift = (.24 - S.vpip)*14 + (skill - .9)*4;
 const ch = chen(p.hole) + (Math.random()-.5)*2 + (p.noise - .5);
 const odds = toCall / (G.pot + toCall || 1);
 const cc = () => toCall ? ["call",0] : ["check",0];
 const fc = () => toCall ? ["fold",0] : ["check",0];
 const late = ["cutoff","button","small blind","small blind / button"].includes(pos);

 if(eff <= 14){
  const thr = (pos === "early position" ? 9.5 : 7) + (raises ? 1.5 : 0) + shift*.4 - (skill > .95 ? 1 : 0);
  return ch >= thr ? ["raise", p.streetBet + p.stack] : fc();
 }
 if(!raises){
  if(pos === "big blind" && !toCall){
   return ch >= 8.5 + shift*.5 && Math.random() < .5 + .45*S.agg
    ? ["raise", commitTo(i, bb*(3.5 + limpers))]
    : ["check", 0];
  }
  const thr = (OPEN[pos] ?? 6) + shift;
  // Open sizing: personality × strength (chen 10+ = small bump, 12+ = bigger bump)
  const openMul = (0.9 + 0.3*S.agg) * (ch >= 12 ? 1.15 : ch >= 10 ? 1.05 : 1);
  const open = () => ["raise", commitTo(i, bb*((pos === "small blind" ? 3 : 2.2 + Math.random()*.7) * openMul + limpers))];
  if(ch >= thr){
   if(S.agg < .35 && S.call > .6 && !limpers && Math.random() < .5) return cc();
   return Math.random() < .78 + .2*S.agg ? open() : cc();
  }
  if(late && ch >= thr - 2.5 && Math.random() < S.bluff*.7 + .12) return open();           // steal
  if(limpers && pos !== "early position" && ch >= thr - 2 && Math.random() < S.agg*.5) return open(); // isolate
  if(ch >= thr - 1.5 && odds < .2 && S.call > .5) return cc();
  return fc();
 }
 const callThr = 8.2 + (raises-1)*2.5 + shift*.7 - (S.call - .5)*3 + (odds - .25)*8
                 - (pos === "big blind" ? 1.5 : 0) - wide*1.8;
 const threeThr = 11 + (raises-1)*2 + shift*.5 - wide*2;
 const ip = late || pos === "cutoff";
 const bluff3 = raises === 1 && ch >= 4.5
                && (p.hole.some(c => c.r === "A") || p.hole[0].s === p.hole[1].s)
                && Math.random() < (.05 + S.bluff*.28 + wide*.15) * (late ? 1.2 : .8);
 if(raises === 1 && ((ch >= threeThr && Math.random() < .5 + .45*S.agg) || bluff3)){
  const s3 = (ip ? 3 : 3.8) * (0.9 + 0.3*S.agg) * (ch >= 14 ? 1.15 : ch >= 12 ? 1.05 : 1);
  return ["raise", commitTo(i, G.highest * s3)];
 }
 if(raises >= 2 && ch >= threeThr + 1 && Math.random() < .7){
  const s4 = 2.3 * (0.9 + 0.3*S.agg) * (ch >= 17 ? 1.2 : ch >= 14 ? 1.1 : 1);
  return ["raise", commitTo(i, G.highest * s4)];
 }
 return ch >= callThr ? cc() : fc();
}

/* ---------- Postflop ---------- */
function postflop(i, p, S, skill){
 const toCall = callAmount(i);
 const pot = G.pot;
 const bb = G.bb;
 const st = G.street;
 const river = st === "River";
 const opps = G.players.map((q,j) => j).filter(j => j !== i && !G.players[j].folded && !G.players[j].eliminated);
 const k = opps.length;
 const ip = isIP(i);
 const adapt = clamp((skill - .5)*1.1, .15, .85);
 const wt = wet(G.board);
 const spr = p.stack / Math.max(pot, 1);
 let eq = rangeEquity(i) + (p.noise - .5)*Math.max(0, 1 - skill)*.5;
 if(S.name === "The Gambler") eq += (Math.random() - .3)*.12;
 const odds = toCall / (pot + toCall || 1);
 let fold = 1, avgF = 0;
 for(const j of opps){ const f = model(j).ftb; fold *= f; avgF += f/k; }
 const foldMul = lerp(1, clamp(fold / Math.pow(.45, k), .35, 2.2), adapt);
 const station = lerp(0, clamp(.45 - avgF, -.2, .25), adapt);
 const iBet  = G.actionLog.some(a => a.i === i && a.type === "raise" && a.street !== st && a.street !== "Preflop");
 const noBet = !G.actionLog.some(a => a.street === st && a.type === "raise");

 if(toCall > 0){
  const bettor = [...G.actionLog].reverse().find(a => a.street === st && a.type === "raise");
  let need = odds + .02 + (1 - S.call)*.07 - (S.call - .5)*.14 + S.tight;
  if(bettor && bettor.i !== i) need -= clamp((model(bettor.i).af - 1.5)*.025, 0, .06) * adapt;
  // Value raise (personality × strength sizing happens inside raiseTo)
  if(eq >= .72 + .03*(k-1) && spr > .6 && Math.random() < .4 + .55*S.agg
     && !(S.trap > .6 && !river && Math.random() < S.trap*.6)){
   return ["raise", raiseTo(i, eq > .86, S)];
  }
  // Semi-bluff / check-raise; strong draws size up
  if(!river && eq > .24 && eq < .5
     && Math.random() < S.bluff*.55*foldMul*(k === 1 ? 1 : .4)*(ip ? 1 : .8)){
   return ["raise", raiseTo(i, eq > .4, S)];
  }
  if(eq >= need) return ["call", 0];
  if(eq >= need - .07
     && Math.random() < .65 / (1 + toCall/Math.max(bb, pot - toCall)) * (skill > .95 ? 1 : .5)){
   return ["call", 0];
  }
  if(k === 1 && Math.random() < S.bluff*.10*foldMul) return ["raise", raiseTo(i, true, S)];
  return ["fold", 0];
 }
 // No bet to call: value bet, c-bet, barrel, stab, bluff
 const valueThr = .56 + .04*(k-1) - (S.agg - .5)*.12 - (ip ? .02 : 0) - station*.25 + S.tight;
 if(eq >= valueThr){
  if(S.trap > .6 && eq > .8 && !river && Math.random() < S.trap*.55) return ["check", 0];
  if(spr < 1.2 && eq > .6) return ["raise", p.streetBet + p.stack];
  if(Math.random() < .62 + .36*S.agg){
   let fr = (eq > .82 ? .66 + Math.random()*.34 : .4 + Math.random()*.3) + wt*.2;
   fr *= (0.85 + 0.35*S.agg);      // personality
   fr *= (ip ? 1.05 : 0.95);        // position
   if(eq > .92) fr *= 1.10;         // nuts size up
   else if(eq < .75) fr *= 0.90;    // thin value sizes down
   if(eq > .82 && Math.random() < S.overbet*.35) fr = Math.max(fr, 1.1 + Math.random()*.3);
   return ["raise", betTo(i, fr)];
  }
  return ["check", 0];
 }
 let bl = S.bluff * foldMul * (k === 1 ? 1 : k === 2 ? .4 : .15) * (ip ? 1.15 : .9);
 if(preAggressor() === i && st === "Flop" && k <= 2){
  bl = Math.max(bl, (.5 + .35*S.agg)*(k === 1 ? 1 : .45)*clamp(foldMul,.6,1.5)*(1 - wt*.35));
 } else if(iBet && !river){
  bl = Math.max(bl, (.3 + .3*S.agg)*(k === 1 ? 1 : .3)*foldMul*(eq > .25 ? 1.3 : .8));
 } else if(ip && noBet && opps.every(j => G.actionLog.some(a => a.i === j && a.street === st && a.type === "check"))){
  bl = Math.max(bl, (.3 + .3*S.agg)*foldMul*(k <= 2 ? 1 : .3));
 }
 if(river) bl *= eq < .22 ? 1 : (eq > .42 ? 0 : .2);
 else if(eq > .42) bl *= .35;
 if(Math.random() < clamp(bl, 0, .92)){
  const bfr = (0.33 + Math.random()*0.4 + (river ? .15 : 0) + wt*.1)
              * (0.9 + 0.3*S.agg + 0.3*S.bluff);   // bluffers size up their bluffs
  return ["raise", betTo(i, bfr)];
 }
 return ["check", 0];
}

function decide(i){
 const p = G.players[i];
 const S = style(i);
 const skill = difficulty();
 const r = G.street === "Preflop" ? preflop(i, p, S, skill) : postflop(i, p, S, skill);
 const toCall = callAmount(i);
 if(toCall > 0 && r[0] === "check") return ["call", 0];
 if(!toCall && (r[0] === "call" || r[0] === "fold")) return ["check", 0];
 return r;
}

PL.oldBotDecision = botDecision;
let _warned = false;
botDecision = function(i){
 const mark = r => {
  if(r && (r[0] === "raise" || r[0] === "bet")){
   const p = G.players[i];
   if(p && p.mind) p.mind.aggrThisHand = true;
  }
  return r;
 };
 if(PL.useOld) return mark(PL.oldBotDecision(i));
 try { return mark(decide(i)); }
 catch(e){
  if(!_warned){
   _warned = true;
   console.error("[bots] falling back to old bot — check game.js hooks:", e);
  }
  return mark(PL.oldBotDecision(i));
 }
};

// NOTE: these now return hero equity against modeled opponent ranges
// (not vs. random hands). Both args are Monte-Carlo trial counts.
estimateEquity = function(t){ return rangeEquity(0, t); };
analysisEquity = function(t){ return rangeEquity(0, t); };

Object.assign(PL, {
 chen, OPEN, shape, rangeEquity, model, style,
 mind: i => G.players[i] && G.players[i].mind
});
})();
