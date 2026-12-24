/* Pocket Lab — adaptive bots (v4). Load AFTER game.js and BEFORE tracker.js.
   Fixes over v3:
     - Range sampler: cap 80, exhaustion tracking, unbiased for realistic ranges.
       (v4.1: fixed double-count bug when the second sampled card was at the
        last deck position.)
     - shape(): distinguishes kickers, two-pair variants, and draw quality.
     - Observations now carry context (facing-bet, bet size, wet/dry, IP/OOP).
     - Initialization guard against double-load.
     - Confidence intervals + diagnostics on every equity call.
     - Test suite at the bottom (PL.test()).
     - v4.1: analysisEquity is NOT overridden, so game.js v6's Analysis panel
       uses its own range-weighted-combo equity model (consistent with the
       range % it displays). estimateEquity IS overridden so learning-mode
       teaching text uses the bots' opponent-range model, not random hands.
   Strategy layer unchanged from v3: frustration-driven bluff escalation,
   personality- and strength-scaled sizing, all money rounded to chip (SB)
   multiples. */
(function(){
"use strict";
const PL = window.PL = window.PL || {};
if(PL.initialized) return;
PL.initialized = true;

PL.trials = PL.trials || {pre:110, post:200};
PL.MAX_ATTEMPTS = PL.MAX_ATTEMPTS || 80;
PL.stats = {calls:0, exhaustions:0, trials:0, ciWide:0};

if(typeof RANK_INDEX === "undefined"){
  const _R = Array.from(RANKS);
  window.RANK_INDEX = Object.fromEntries(_R.map((c,i) => [c,i]));
}
const K = c => c.r + c.s;
const clamp = (x,a,b) => Math.max(a, Math.min(b, x));
const lerp = (a,b,t) => a + (b-a)*t;
const num = x => Number.isFinite(x) ? x : 0;

/* ---------- Hand scores ---------- */
function chen(h){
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
 "early position":9, "middle position":8, "cutoff":6.5,
 "button":5, "small blind":6, "big blind":4, "small blind / button":3
};

function wet(b){
 if(b.length < 3) return 0;
 const sc = {};
 b.forEach(c => sc[c.s] = (sc[c.s]||0) + 1);
 const ms = Math.max(...Object.values(sc));
 const rs = [...new Set(b.map(rank))].sort((x,y) => x-y);
 let conn = 0;
 for(let k=0; k+2<rs.length; k++) if(rs[k+2]-rs[k] <= 4) conn = 1;
 return Math.min(1, (ms >= 3 ? .4 : ms === 2 ? .12 : 0) + conn*.35 + (rs.length < b.length ? -.1 : 0));
}

// 0=none, 1=gutshot, 2=open-ended
function straightDrawQuality(ranks){
 const rs = new Set(ranks);
 if(rs.has(14)) rs.add(1);
 for(let lo=1; lo<=10; lo++){
  if(rs.has(lo) && rs.has(lo+1) && rs.has(lo+2) && rs.has(lo+3) && rs.has(lo+4)) return 0;
 }
 for(let lo=1; lo<=10; lo++){
  if(rs.has(lo) && rs.has(lo+1) && rs.has(lo+2) && rs.has(lo+3)) return 2;
 }
 for(let lo=1; lo<=10; lo++){
  let present = 0;
  for(let k=0; k<5; k++) if(rs.has(lo+k)) present++;
  if(present === 4){
   for(let k=1; k<4; k++) if(!rs.has(lo+k)) return 1;
  }
 }
 return 0;
}

// 0..1 hand strength. Enriched from v3:
//   - Kickers factor into board-pair hands.
//   - Two-pair variants differentiated (hole+hole, hole+board, board+board).
//   - Draws scored by quality (strong flush draw, OESD, gutshot).
function shape(h, b){
 const all = h.concat(b);
 const e = evaluate(all);
 const cat = e[0];
 const hRanks = h.map(rank).sort((x,y) => y-x);
 const bRanks = b.map(rank).sort((x,y) => y-x);
 const cntB = {};
 b.forEach(c => { const r=rank(c); cntB[r]=(cntB[r]||0)+1; });
 let s;

 if(cat === 0){
  s = 0.02 + (hRanks[0]/14)*0.06;
  if(hRanks[0] === 14 && hRanks[1] >= 12) s += 0.02;
 }
 else if(cat === 1){
  const pr = e[1];
  const bPair = cntB[pr] || 0;
  if(bPair >= 2){
   // Pair on the board: our hand is kicker-driven
   const kickers = hRanks.filter(r => r !== pr);
   const bKickers = bRanks.filter(r => r !== pr);
   const myTop = kickers[0] || 0;
   const bTop = bKickers[0] || 0;
   s = 0.06 + (myTop/14)*0.12;
   if(myTop > bTop) s += 0.06;
   if((kickers[1]||0) > (bKickers[1]||0)) s += 0.03;
  } else if(h.some(c => rank(c) === pr)){
   if(pr > bRanks[0]) s = 0.58 + (pr/14)*0.10;               // overpair
   else if(pr === bRanks[0]) s = 0.42 + (pr/14)*0.08;        // top pair
   else s = 0.28 + (pr/14)*0.10;                             // lower pair
   if(pr === bRanks[0]){
    const kicker = hRanks.find(r => r !== pr) || 0;
    if(kicker > (bRanks[1]||0)) s += 0.04;
   }
  } else s = 0.14;
 }
 else if(cat === 2){
  const pr1 = e[1], pr2 = e[2];
  const b1 = cntB[pr1] || 0, b2 = cntB[pr2] || 0;
  const boardPairsCount = (b1 >= 2 ? 1 : 0) + (b2 >= 2 ? 1 : 0);
  if(boardPairsCount >= 2){
   s = 0.30 + (hRanks[0]/14)*0.10;                           // both pairs on board
  } else if(boardPairsCount === 1){
   s = 0.58 + (pr1/14)*0.12;                                 // one pair from hole
   if(pr1 === 14) s += 0.05;
  } else {
   s = 0.68 + (pr1/14)*0.12;                                 // both pairs from hole
  }
 }
 else if(cat === 3){
  const pr = e[1];
  const inHole = h.filter(c => rank(c) === pr).length;
  const inBoard = b.filter(c => rank(c) === pr).length;
  if(inBoard >= 2) s = 0.55 + (hRanks[0]/14)*0.08;           // trips on board
  else if(inHole === 2) s = 0.75 + (pr/14)*0.15;             // set
  else {
   const kicker = hRanks.find(r => r !== pr) || 0;
   s = 0.68 + (pr/14)*0.12 + (kicker/14)*0.05;
  }
 }
 else if(cat === 4) s = 0.72 + (e[1]/14)*0.18;
 else if(cat === 5){
  s = 0.82 + (e[1]/14)*0.10;
  const scB = {};
  b.forEach(c => scB[c.s] = (scB[c.s]||0) + 1);
  if(Math.max(0, ...Object.values(scB)) >= 4) s = 0.72 + (hRanks[0]/14)*0.08;
 }
 else if(cat === 6) s = 0.88 + (e[1]/14)*0.10;
 else if(cat === 7) s = 0.96 + (e[1]/14)*0.04;
 else if(cat === 8) s = 1.0;
 else s = 0;

 if(b.length < 5 && cat < 5){
  // Flush draw
  const sc = {};
  all.forEach(c => sc[c.s] = (sc[c.s]||0) + 1);
  let fDraw = 0;
  for(const [su, n] of Object.entries(sc)){
   if(n === 4){
    const holeSuited = h.filter(c => c.s === su).length;
    if(holeSuited === 2) fDraw = Math.max(fDraw, 0.14);
    else if(holeSuited === 1) fDraw = Math.max(fDraw, 0.08);
    else fDraw = Math.max(fDraw, 0.03);
   }
  }
  s += fDraw;
  // Straight draws
  const sd = straightDrawQuality([...new Set(all.map(rank))]);
  if(sd === 2) s += 0.08;
  else if(sd === 1) s += 0.04;
 }
 return Math.min(1, s);
}

/* ---------- Observations (context-aware) ---------- */
PL.obs = [];
let obsG = null;
const OBS_KEYS = [
 "h","vp","pf",
 "foFacingBet","caFacingBet","raFacingBet",
 "foNoBet","caNoBet","raNoBet",
 "foSmall","foBig","caSmall","caBig",
 "foWet","foDry","caWet","caDry","raWet","raDry",
 "foIP","foOOP","caIP","caOOP","raIP","raOOP"
];
const ob = i => {
 if(!PL.obs[i]){
  const o = {};
  for(const k of OBS_KEYS) o[k] = 0;
  PL.obs[i] = o;
 }
 return PL.obs[i];
};
function model(i){
 const o = ob(i);
 const dtb = (a,b,pa,pb) => (a + pa) / (a + b + pb);
 return {
  n: o.h,
  vpip: (o.vp + 1.8) / (o.h + 6),
  pfr:  (o.pf + .9)  / (o.h + 6),
  ftb:      dtb(o.foFacingBet, o.caFacingBet, 2.25, 5),
  ftbBig:   dtb(o.foBig, o.caBig, 1.5, 4),
  ftbSmall: dtb(o.foSmall, o.caSmall, 1.5, 4),
  af:   (o.raFacingBet + 3) / (o.caFacingBet + 3),
  afIP: dtb(o.raIP, o.caIP, 1.5, 3) * 3,
  afOOP: dtb(o.raOOP, o.caOOP, 1.5, 3) * 3,
  wetAF: dtb(o.raWet, o.caWet, 1.5, 3) * 3,
  dryAF: dtb(o.raDry, o.caDry, 1.5, 3) * 3
 };
}
function learn(){
 for(const o of PL.obs){
  if(!o) continue;
  for(const k of OBS_KEYS) o[k] *= .97;
 }
 const seenH = new Set(), seenV = new Set(), seenR = new Set();
 let street = null, facingBet = false, facingBetSize = 0, potSize = 0;
 const log = G.actionLog || [];

 for(let idx = 0; idx < log.length; idx++){
  const a = log[idx];
  const o = ob(a.i);
  if(!seenH.has(a.i)){ seenH.add(a.i); o.h++; }
  if(a.street !== street){
   street = a.street;
   facingBet = false;
   facingBetSize = 0;
   potSize = a.pot || potSize;
  }
  const boardLen = street === "Preflop" ? 0 : street === "Flop" ? 3 : street === "Turn" ? 4 : 5;
  const wetness = wet(G.board.slice(0, boardLen)) > 0.5;
  const inStreet = log.filter(x => x.street === street);
  const myLast = inStreet.map((x,k) => x.i === a.i ? k : -1).filter(k => k >= 0).pop();
  const after = myLast != null ? inStreet.slice(myLast + 1) : [];
  const IP = after.filter(x => x.type !== "fold").length === 0;

  if(street === "Preflop"){
   if((a.type === "call" || a.type === "raise") && !seenV.has(a.i)){ seenV.add(a.i); o.vp++; }
   if(a.type === "raise" && !seenR.has(a.i)){ seenR.add(a.i); o.pf++; }
  } else {
   if(facingBet){
    if(a.type === "fold"){
     o.foFacingBet++;
     if(facingBetSize > potSize * 0.5) o.foBig++; else o.foSmall++;
    } else if(a.type === "call"){
     o.caFacingBet++;
     if(facingBetSize > potSize * 0.5) o.caBig++; else o.caSmall++;
    } else if(a.type === "raise"){
     o.raFacingBet++;
    }
   } else {
    if(a.type === "fold") o.foNoBet++;
    else if(a.type === "call") o.caNoBet++;
    else if(a.type === "raise") o.raNoBet++;
   }
   if(IP){
    if(a.type === "fold") o.foIP++; else if(a.type === "call") o.caIP++; else if(a.type === "raise") o.raIP++;
   } else {
    if(a.type === "fold") o.foOOP++; else if(a.type === "call") o.caOOP++; else if(a.type === "raise") o.raOOP++;
   }
   if(wetness){
    if(a.type === "fold") o.foWet++; else if(a.type === "call") o.caWet++; else if(a.type === "raise") o.raWet++;
   } else {
    if(a.type === "fold") o.foDry++; else if(a.type === "call") o.caDry++; else if(a.type === "raise") o.raDry++;
   }
  }
  if(a.type === "raise"){
   facingBet = true;
   facingBetSize = a.amount || 0;
   potSize = a.pot || potSize;
  }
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

// Detailed equity: {equity, se, ciLow, ciHigh, trials, attempts, exhaustions}
function rangeEquityDetailed(i, trials){
 const me = G.players[i];
 if(!me || me.hole.length < 2) return {equity:.5, se:0, ciLow:.5, ciHigh:.5, trials:0, attempts:0, exhaustions:0};
 const opps = activeIndices().filter(j => j !== i && !G.players[j].folded);
 if(!opps.length) return {equity:1, se:0, ciLow:1, ciHigh:1, trials:0, attempts:0, exhaustions:0};
 const targetTrials = trials || (G.board.length ? PL.trials.post : PL.trials.pre);
 const known = new Set([...me.hole, ...G.board].map(K));
 const d = makeDeck().filter(c => !known.has(K(c)));
 const M = d.length;
 const acc = opps.map(oppAccept);
 const sw = (a,b) => { const t=d[a]; d[a]=d[b]; d[b]=t; };
 let tot = 0, sumSq = 0, n = 0, attempts = 0, exhaustions = 0;
 const maxAttempts = targetTrials * 3;

 while(n < targetTrials && attempts < maxAttempts){
  attempts++;
  let m = M;
  const hs = [];
  let failed = false;
  for(const f of acc){
   let found = false;
   for(let at = 0; at < PL.MAX_ATTEMPTS; at++){
    const a = Math.random()*m|0;
    const b = Math.random()*(m-1)|0;
    const bb = b >= a ? b+1 : b;
    const h = [d[a], d[bb]];
    if(Math.random() < f(h, G.board)){
     // Swap used card at `a` to the end (m-1).
     sw(a, m-1);
     // After that swap, used card 2 sits at `bb` — unless bb === m-1, in
     // which case it was just displaced to position `a`.
     const bbPos = (bb === m-1) ? a : bb;
     if(bbPos !== m-2) sw(bbPos, m-2);
     m -= 2;
     hs.push(h);
     found = true;
     break;
    }
   }
   if(!found){ exhaustions++; failed = true; break; }
  }
  if(failed) continue;
  const run = G.board.slice();
  while(run.length < 5){
   const k = Math.random()*m|0;
   run.push(d[k]);
   sw(k, m-1);
   m--;
  }
  const mine = evaluate(me.hole.concat(run));
  let lose = false, ties = 0;
  for(const h of hs){
   const c = cmp(mine, evaluate(h.concat(run)));
   if(c < 0){ lose = true; break; }
   if(c === 0) ties++;
  }
  const eq = lose ? 0 : 1/(ties+1);
  tot += eq;
  sumSq += eq * eq;
  n++;
 }
 PL.stats.calls++;
 PL.stats.exhaustions += exhaustions;
 PL.stats.trials += n;
 const mean = n ? tot/n : .5;
 const variance = n > 1 ? Math.max(0, (sumSq - n*mean*mean) / (n - 1)) : 0;
 const se = Math.sqrt(variance / Math.max(1, n));
 const ciLow = Math.max(0, mean - 1.96*se);
 const ciHigh = Math.min(1, mean + 1.96*se);
 if(ciHigh - ciLow > 0.15) PL.stats.ciWide++;
 return {equity: mean, se, ciLow, ciHigh, trials: n, attempts, exhaustions};
}
function rangeEquity(i, trials){ return rangeEquityDetailed(i, trials).equity; }

/* ---------- Living personalities + frustration ---------- */
function style(i){
 const p = G.players[i];
 const b = $("personalityEnabled").checked ? p.personality : PERSONALITIES[8];
 const m = p.mind || (p.mind = {
  h:-1, start:null, tilt:0, conf:0,
  a:0, b:0, l:0, gear:0, left:0,
  frust:0, aggrThisHand:false, _escal:0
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
  if(prevH >= 0){
   const missed = G.hand - prevH - 1;
   if(m.aggrThisHand) m.frust = missed;
   else m.frust = (m.frust||0) + 1 + missed;
   if(m.frust > 12) m.frust = 12;
  }
  m.aggrThisHand = false;
  for(const k of ["a","b","l"]) m[k] = clamp(m[k]*.9 + (Math.random()-.5)*.16, -.3, .3);
  if(--m.left <= 0){
   m.gear = Math.random() < .4 ? (Math.random() < .5 ? 1 : -1) : 0;
   m.left = 8 + (Math.random()*20|0);
  }
  const escalMul = 0.5 + num(b.bluff) * 3;
  m._escal = Math.min(m.frust||0, 10) * 0.025 * escalMul;
 }
 m.a=num(m.a); m.b=num(m.b); m.l=num(m.l);
 m.tilt=num(m.tilt); m.conf=num(m.conf); m.gear=num(m.gear);
 const tight = clamp(1 - 2.2 * num(b.vpip), 0, 1) * 0.06;
 const S = {
  name: b.name,
  agg:   clamp(.2 + .65*b.agg + m.a + .18*m.tilt + .08*m.gear + .05*m.conf, .12, 1),
  bluff: clamp(.06 + .75*b.bluff + m.b + .2*m.tilt + .08*m.gear + (m._escal||0), .03, .92),
  call:  clamp(b.call + m.l*.5 + .1*m.tilt, .05, 1),
  vpip:  clamp(b.vpip + m.l*.25 + .12*m.tilt + .06*m.gear, .06, .95),
  overbet: b.overbet, trap: b.trap, tight: tight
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
const MIN_BET = () => Math.max(G.sb, G.bb * .5);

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
  const openMul = (0.9 + 0.3*S.agg) * (ch >= 12 ? 1.15 : ch >= 10 ? 1.05 : 1);
  const open = () => ["raise", commitTo(i, bb*((pos === "small blind" ? 3 : 2.2 + Math.random()*.7) * openMul + limpers))];
  if(ch >= thr){
   if(S.agg < .35 && S.call > .6 && !limpers && Math.random() < .5) return cc();
   return Math.random() < .78 + .2*S.agg ? open() : cc();
  }
  if(late && ch >= thr - 2.5 && Math.random() < S.bluff*.7 + .12) return open();
  if(limpers && pos !== "early position" && ch >= thr - 2 && Math.random() < S.agg*.5) return open();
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
  if(eq >= .72 + .03*(k-1) && spr > .6 && Math.random() < .4 + .55*S.agg
     && !(S.trap > .6 && !river && Math.random() < S.trap*.6)){
   return ["raise", raiseTo(i, eq > .86, S)];
  }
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
 const valueThr = .56 + .04*(k-1) - (S.agg - .5)*.12 - (ip ? .02 : 0) - station*.25 + S.tight;
 if(eq >= valueThr){
  if(S.trap > .6 && eq > .8 && !river && Math.random() < S.trap*.55) return ["check", 0];
  if(spr < 1.2 && eq > .6) return ["raise", p.streetBet + p.stack];
  if(Math.random() < .62 + .36*S.agg){
   let fr = (eq > .82 ? .66 + Math.random()*.34 : .4 + Math.random()*.3) + wt*.2;
   fr *= (0.85 + 0.35*S.agg);
   fr *= (ip ? 1.05 : 0.95);
   if(eq > .92) fr *= 1.10; else if(eq < .75) fr *= 0.90;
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
              * (0.9 + 0.3*S.agg + 0.3*S.bluff);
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

// NOTE: hero equity against modeled ranges (not vs. random hands).
// estimateEquity IS overridden so learning-mode teaching text uses the bots'
// opponent-range model. analysisEquity is intentionally NOT overridden here,
// so game.js v6's Analysis panel uses its own range-weighted-combo model
// (which matches the "Estimated range X%" it displays next to the equity).
estimateEquity = function(t){ return rangeEquity(0, t); };

/* ---------- Test suite ---------- */
PL.test = function(){
 const tests = [];
 const T = (name, fn) => tests.push({name, fn});
 const card = (r, s) => ({r, s});
 const close = (a, b, eps = .05) => Math.abs(a - b) < eps;

 T("shape: board pair + ace kicker > board pair + low kicker", () => {
  const board3 = [card("8","h"), card("8","s"), card("K","d")];
  const strong = shape([card("A","c"), card("Q","d")], board3);
  const weak = shape([card("5","c"), card("4","d")], board3);
  if(!(strong > weak)) throw new Error(`strong=${strong.toFixed(3)} weak=${weak.toFixed(3)}`);
 });
 T("shape: board-pair kicker hand > pure air on same board", () => {
  const board3 = [card("8","h"), card("8","s"), card("K","d")];
  const kickers = shape([card("A","c"), card("Q","d")], board3);
  const air = shape([card("3","c"), card("2","d")], board3);
  if(!(kickers > air)) throw new Error(`kickers=${kickers.toFixed(3)} air=${air.toFixed(3)}`);
 });
 T("shape: two pair from hole > two pair from board", () => {
  const holeTwoPair = shape([card("K","d"), card("Q","c")],
                            [card("K","h"), card("Q","s"), card("7","d")]);
  const boardTwoPair = shape([card("A","c"), card("5","d")],
                             [card("K","h"), card("K","s"), card("Q","d")]);
  if(!(holeTwoPair > boardTwoPair))
   throw new Error(`hole=${holeTwoPair.toFixed(3)} board=${boardTwoPair.toFixed(3)}`);
 });
 T("shape: overpair > top pair > underpair", () => {
  const board = [card("8","h"), card("6","s"), card("2","d")];
  const over  = shape([card("K","c"), card("K","d")], board);
  const top   = shape([card("8","c"), card("A","d")], board);
  const under = shape([card("5","c"), card("5","d")], board);
  if(!(over > top && top > under))
   throw new Error(`over=${over.toFixed(3)} top=${top.toFixed(3)} under=${under.toFixed(3)}`);
 });
 T("shape: flush draw bonus > gutshot > no draw (same made hand)", () => {
  const flushBoard = [card("8","h"), card("5","h"), card("2","h")];
  const gutBoard   = [card("8","h"), card("6","s"), card("5","c")];
  const dryBoard   = [card("8","h"), card("6","s"), card("2","c")];
  const f = shape([card("8","c"), card("K","h")], flushBoard);
  const g = shape([card("8","c"), card("7","d")], gutBoard);
  const d = shape([card("8","c"), card("K","d")], dryBoard);
  if(!(f > g && g > d))
   throw new Error(`f=${f.toFixed(3)} g=${g.toFixed(3)} d=${d.toFixed(3)}`);
 });
 T("straightDrawQuality: OESD vs gutshot vs none", () => {
  const oesd = straightDrawQuality([5,6,7,8]);
  const gut  = straightDrawQuality([5,6,7,9]);
  const none = straightDrawQuality([5,6,8,10]);
  if(oesd !== 2) throw new Error(`oesd=${oesd}`);
  if(gut !== 1) throw new Error(`gut=${gut}`);
  if(none !== 0) throw new Error(`none=${none}`);
 });
 T("straightDrawQuality: already-straight returns 0", () => {
  const s = straightDrawQuality([5,6,7,8,9]);
  if(s !== 0) throw new Error(`already-straight should be 0, got ${s}`);
 });
 T("rangeEquityDetailed returns a valid CI", () => {
  if(typeof G === "undefined" || !G.players || G.players.length === 0) return;
  const me = G.players.findIndex(p => p && p.hole && p.hole.length === 2);
  if(me < 0) return;
  const r = rangeEquityDetailed(me, 60);
  if(!(r.ciLow <= r.equity && r.equity <= r.ciHigh))
   throw new Error(`CI invalid: ${JSON.stringify(r)}`);
  if(r.se < 0 || r.se > 0.5) throw new Error(`SE out of range: ${r.se}`);
 });

 let passed = 0;
 for(const t of tests){
  try { t.fn(); passed++; }
  catch(e){ console.error("FAIL:", t.name, "—", e.message); }
 }
 console.log(`[bots] ${passed}/${tests.length} tests passed`);
 return passed === tests.length;
};

// Diagnostics
PL.mind = i => G.players[i] && G.players[i].mind;
PL.statsReset = () => { PL.stats = {calls:0, exhaustions:0, trials:0, ciWide:0}; };
PL.equityStats = () => ({
 ...PL.stats,
 exhaustionRate: PL.stats.calls ? PL.stats.exhaustions / PL.stats.calls : 0,
 ciWideRate: PL.stats.calls ? PL.stats.ciWide / PL.stats.calls : 0
});

Object.assign(PL, {
 chen, OPEN, shape, straightDrawQuality, wet,
 rangeEquity, rangeEquityDetailed, model, style
});
})();
