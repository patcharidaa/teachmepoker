/* Pocket Lab — Simplified GTO Engine (v3).
   Load AFTER bots.js and BEFORE tracker.js.
*/
(function(){
"use strict";
const PL = window.PL = window.PL || {};
if(PL.GTO) return;
const R = RANKS;
const clamp = (x,a,b) => Math.max(a, Math.min(b, x));
const pct = x => Math.round(x*100) + "%";

/* ============ HAND KEY ============ */
function handKey(c1, c2){
  const r1 = rank(c1), r2 = rank(c2);
  const hi = Math.max(r1, r2), lo = Math.min(r1, r2);
  const hK = R[hi-2], lK = R[lo-2];
  if(hi === lo) return hK + hK;
  return hK + lK + (c1.s === c2.s ? "s" : "o");
}

/* ============ RANGE EXPANDER ============ */
function expandRange(spec){
  const set = new Set();
  for(const raw of spec.split(",")){
    const part = raw.trim();
    if(!part) continue;
    const m = part.match(/^([2-9TJQKA])([2-9TJQKA])?([so])?([+\-])?$/);
    if(!m) continue;
    const [, r1, r2, suit, op] = m;
    if(!r2){
      const start = RANK_INDEX[r1];
      const end = op === "+" ? 12 : start;
      for(let i = start; i <= end; i++) set.add(R[i] + R[i]);
    } else {
      const hiIdx = RANK_INDEX[r1], loIdx = RANK_INDEX[r2];
      if(hiIdx < loIdx) continue;
      const suits = suit === "s" ? ["s"] : suit === "o" ? ["o"] : ["s","o"];
      if(op === "+"){
        for(let lo = loIdx; lo < hiIdx; lo++)
          for(const s of suits) set.add(r1 + R[lo] + s);
      } else if(op === "-"){
        for(let lo = loIdx; lo >= 0; lo--)
          for(const s of suits) set.add(r1 + R[lo] + s);
      } else {
        for(const s of suits) set.add(r1 + r2 + s);
      }
    }
  }
  return set;
}

/* ============ PREFLOP CHARTS ============ */
const RFI = {
  UTG: expandRange("55+, ATs+, A5s-A2s, KTs+, QTs+, JTs, ATo+, KJo+"),
  MP:  expandRange("44+, A9s+, A5s-A2s, KTs+, QTs+, JTs, T9s, ATo+, KJo+"),
  CO:  expandRange("22+, A2s+, K9s+, Q9s+, J9s+, T8s+, 98s, 87s, 76s, A9o+, KTo+, QJo"),
  BTN: expandRange("22+, A2s+, K2s+, Q5s+, J7s+, T7s+, 97s+, 87s, 76s, 65s, 54s, A2o+, K9o+, Q9o+, J9o+, T9o, 98o"),
  SB:  expandRange("22+, A2s+, K2s+, Q4s+, J6s+, T6s+, 96s+, 86s+, 75s+, 65s, 54s, A2o+, K7o+, Q8o+, J8o+, T8o+, 98o"),
  BB_vs_steal: expandRange("22+, A2s+, K2s+, Q4s+, J6s+, T6s+, 96s+, 86s+, 75s+, 65s, 54s, A2o+, K7o+, Q8o+, J8o+, T8o+, 98o"),
};
const THREE_BET = expandRange("QQ+, AKs, AKo, AQs, A5s-A4s, KQs");
const FOUR_BET  = expandRange("KK+, AKs, AKo, A5s-A4s");
const CALL_3BET_IP  = expandRange("TT-JJ, AQs+, KQs, QJs, JTs");
const CALL_3BET_OOP = expandRange("QQ+, AKs, AKo, AQs");

function toChartPos(label){
  if(!label) return "MP";
  if(label.includes("small") && label.includes("button")) return "BTN";
  if(label === "small blind") return "SB";
  if(label === "big blind") return "BB";
  if(label === "button") return "BTN";
  if(label === "cutoff") return "CO";
  if(label === "middle position") return "MP";
  if(label === "early position") return "UTG";
  return "MP";
}

/* ============ PURE PREFLOP ============ */
function preflopGTOPure(hole, posLabel, raises, limpers, toCall, bb){
  const key = handKey(hole[0], hole[1]);
  const pos = toChartPos(posLabel);
  let facing;
  if(raises >= 2) facing = "three_bet";
  else if(raises === 1) facing = "one_raise";
  else if(limpers > 0) facing = "limpers";
  else if(pos === "BB" && toCall === 0) facing = "none";
  else facing = "none";

  if(facing === "none"){
    if(pos === "BB"){
      return RFI.BTN.has(key)
        ? { raise: 0.5, check: 0.5, sizing: "3x" }
        : { check: 1 };
    }
    const chart = RFI[pos] || RFI.MP;
    if(chart.has(key)){
      const sizeMap = { UTG: 2.2, MP: 2.2, CO: 2.3, BTN: 2.3, SB: 3.0 };
      return { raise: 1, call: 0, fold: 0, sizing: (sizeMap[pos] || 2.2) + "x",
               reasoning: `standard RFI from ${pos}` };
    }
    return { fold: 1, reasoning: `${key} outside ${pos} RFI range` };
  }
  if(facing === "limpers"){
    const chart = RFI[pos] || RFI.MP;
    if(chart.has(key)){
      return { raise: 0.90, call: 0.05, fold: 0.05, sizing: "3.5x + 1bb/limper",
               reasoning: "isolate limpers" };
    }
    if(pos === "SB" && toCall <= bb * 0.5){
      return { call: 0.70, fold: 0.30, reasoning: "complete small blind" };
    }
    return { fold: 1, reasoning: `${key} outside isolation range` };
  }
  if(facing === "one_raise"){
    if(THREE_BET.has(key)){
      const ip = pos === "BTN" || pos === "CO";
      return { raise: 0.85, call: 0.10, fold: 0.05, sizing: ip ? "3x" : "3.5x",
               reasoning: `${key} in 3-bet range` };
    }
    const callRange = pos === "BB" ? RFI.BB_vs_steal
      : pos === "SB" ? RFI.SB
      : pos === "BTN" ? RFI.CO
      : pos === "CO" ? RFI.MP
      : RFI.UTG;
    if(callRange.has(key)){
      return { call: 0.80, raise: 0.10, fold: 0.10, reasoning: "call vs open" };
    }
    return { fold: 0.90, call: 0.10, reasoning: `${key} below call threshold` };
  }
  if(facing === "three_bet"){
    if(FOUR_BET.has(key)){
      return { raise: 0.75, call: 0.25, reasoning: `${key} in 4-bet range` };
    }
    const ip = pos === "BTN" || pos === "CO";
    const callRange = ip ? CALL_3BET_IP : CALL_3BET_OOP;
    if(callRange.has(key)){
      return { raise: 0.10, call: 0.80, fold: 0.10, reasoning: "call 3-bet" };
    }
    return { fold: 0.95, call: 0.05, reasoning: `${key} folds to 3-bet` };
  }
  return { fold: 1 };
}

/* ============ BOARD / DRAW / SIZING HELPERS ============ */
function analyzeBoard(board){
  if(board.length < 3) return { wet: 0, paired: false, monotone: false, connected: false, high: 0, boardSize: board.length };
  const ranks = board.map(rank);
  const high = Math.max(...ranks);
  const rankCounts = {};
  ranks.forEach(r => rankCounts[r] = (rankCounts[r] || 0) + 1);
  const paired = Object.values(rankCounts).some(c => c >= 2);
  const suitCounts = {};
  board.forEach(c => suitCounts[c.s] = (suitCounts[c.s] || 0) + 1);
  const monotone = Object.values(suitCounts).some(c => c >= 3);
  const sorted = [...new Set(ranks)].sort((a,b) => a-b);
  let connected = false;
  for(let i = 0; i+2 < sorted.length; i++) if(sorted[i+2] - sorted[i] <= 4) connected = true;
  let wet = 0;
  if(monotone) wet += 0.5;
  else if(Object.values(suitCounts).some(c => c === 2)) wet += 0.15;
  if(connected) wet += 0.35;
  if(paired) wet -= 0.15;
  wet = clamp(wet, 0, 1);
  return { wet, paired, monotone, connected, high, boardSize: board.length };
}
function detectDraw(hole, board){
  if(board.length >= 5) return false;
  const all = [...hole, ...board];
  const sc = {};
  all.forEach(c => sc[c.s] = (sc[c.s] || 0) + 1);
  if(Object.values(sc).some(c => c === 4)) return true;
  const rs = [...new Set(all.map(rank))].sort((a,b) => a-b);
  for(let i = 0; i+3 < rs.length; i++) if(rs[i+3] - rs[i] <= 4) return true;
  return false;
}
function cbetFrequency(texture, ip, madeCat, hasDraw){
  let base;
  if(texture.paired) base = 0.70;
  else if(texture.monotone) base = 0.35;
  else if(texture.connected) base = 0.45;
  else if(texture.high >= 14) base = 0.72;
  else if(texture.high >= 13) base = 0.68;
  else if(texture.high >= 12) base = 0.60;
  else base = 0.58;
  if(ip) base += 0.05;
  if(madeCat >= 3) base = Math.max(base, 0.75);
  if(madeCat === 0 && !hasDraw) base -= 0.10;
  if(hasDraw) base += 0.05;
  return clamp(base, 0.15, 0.85);
}
function optimalSizing(texture, madeCat, ip){
  if(madeCat >= 6) return "overbet";
  if(madeCat >= 4) return texture.wet > 0.6 ? "pot" : "75%";
  if(madeCat >= 2) return texture.wet > 0.6 ? "75%" : "50%";
  if(madeCat === 1) return texture.wet > 0.6 ? "50%" : "33%";
  return texture.wet > 0.6 ? "66%" : "33%";
}
function riverStrategy(eq, madeCat, texture){
  if(eq > 0.75) return { bet: 0.85, check: 0.15, sizing: madeCat >= 6 ? "overbet" : "75%", role: "value" };
  if(eq > 0.5)  return { bet: 0.35, check: 0.65, sizing: "50%", role: "thin_value" };
  if(eq > 0.3)  return { bet: 0.10, check: 0.90, sizing: "50%", role: "check" };
  return { bet: 0.40, check: 0.60, sizing: "75%", role: "bluff" };
}

/* ============ PURE POSTFLOP ============ */
function postflopGTOPure(hole, board, pot, toCall, isIP, isAggressor, street, equity, numOpps){
  const texture = analyzeBoard(board);
  const madeCat = evaluate([...hole, ...board])[0];
  const hasDraw = detectDraw(hole, board);

  if(toCall > 0){
    const betSize = toCall;
    const potBefore = Math.max(1, pot - betSize);
    const mdf = potBefore / (potBefore + betSize);
    const odds = betSize / (pot + betSize);
    let strategy;
    if(madeCat >= 3) strategy = { raise: 0.30, call: 0.65, fold: 0.05 };
    else if(madeCat >= 2) strategy = { raise: 0.10, call: 0.75, fold: 0.15 };
    else if(madeCat === 1) strategy = { raise: 0.05, call: 0.55, fold: 0.40 };
    else if(hasDraw) strategy = { raise: 0.15, call: 0.55, fold: 0.30 };
    else strategy = { raise: 0.05, call: 0.15, fold: 0.80 };
    if(equity > odds + 0.15){
      strategy.call = Math.min(1, strategy.call + 0.15);
      strategy.fold = Math.max(0, strategy.fold - 0.15);
    } else if(equity < odds - 0.10){
      strategy.fold = Math.min(1, strategy.fold + 0.20);
      strategy.call = Math.max(0, strategy.call - 0.20);
    }
    return { ...strategy, mdf, odds, equity, madeCategory: madeCat, street,
             role: madeCat >= 3 ? "strong" : madeCat >= 1 ? "medium" : hasDraw ? "draw" : "air",
             sizing: strategy.raise >= 0.2 ? "3.5x" : null,
             reasoning: `MDF ${pct(mdf)}, need ${pct(odds)}, have ${pct(equity)}` };
  }
  if(street === "River"){
    const r = riverStrategy(equity, madeCat, texture);
    return { ...r, equity, madeCategory: madeCat, street,
             reasoning: `${r.role} · eq ${pct(equity)} · ${texture.wet > 0.6 ? "wet" : "dry"} board` };
  }
  const freq = isAggressor
    ? cbetFrequency(texture, isIP, madeCat, hasDraw)
    : 0.35 + (madeCat >= 2 ? 0.30 : 0) + (hasDraw ? 0.15 : 0);
  const sizing = optimalSizing(texture, madeCat, isIP);
  return { bet: freq, check: 1 - freq, sizing, equity, madeCategory: madeCat, street,
           role: madeCat >= 3 ? "value" : madeCat >= 1 ? "thin_value" : hasDraw ? "semi_bluff" : "air",
           reasoning: `${isAggressor ? "c-bet" : "probe"} ${pct(freq)} · ${sizing} · eq ${pct(equity)}` };
}

/* ============ LIVE HELPERS ============ */
function heroIsIP(i){
  const ids = activeIndices().filter(j => !G.players[j].folded && !G.players[j].eliminated);
  if(ids.length <= 1) return true;
  return ids[ids.length - 1] === i;
}
function lastPreflopRaiser(){
  const r = [...(G.actionLog || [])].reverse().find(a => a.street === "Preflop" && a.type === "raise");
  return r ? r.i : -1;
}

/* ============ LIVE PREFLOP / POSTFLOP ============ */
function preflopGTO(i){
  const p = G.players[i];
  const log = (G.actionLog || []).filter(a => a.street === "Preflop");
  const raises = log.filter(a => a.type === "raise").length;
  const limpers = log.filter(a => a.type === "call").length;
  return preflopGTOPure(p.hole, positionLabel(i), raises, limpers, callAmount(i), G.bb);
}
function postflopGTO(i){
  const p = G.players[i];
  const eq = PL.rangeEquity ? PL.rangeEquity(i, 200) : 0.5;
  const opps = activeIndices().filter(j => j !== i && !G.players[j].folded && !G.players[j].eliminated);
  return postflopGTOPure(
    p.hole, G.board, G.pot, callAmount(i),
    heroIsIP(i), lastPreflopRaiser() === i, G.street, eq, opps.length
  );
}
function analyze(i = 0){
  return G.street === "Preflop" ? preflopGTO(i) : postflopGTO(i);
}

/* ============ RECORDED-HAND PATH (for Hand History review) ============ */
function analyzeRecorded(h, d){
  if(!h || !d || !h.hole) return null;
  const hole = h.hole.map(s => ({r: s[0], s: s[1]}));
  const board = (d.bd || []).map(s => ({r: s[0], s: s[1]}));
  const bb = h.bb || 1;

  if(d.s === "Preflop"){
    const preActs = (h.acts || []).slice(0, d.ix).filter(a => a.s === "Preflop");
    const raises = preActs.filter(a => a.t === "raise").length;
    const limpers = preActs.filter(a => a.t === "call").length;
    return preflopGTOPure(hole, d.pos || "", raises, limpers, d.tc || 0, bb);
  }

  const preActs = (h.acts || []).slice(0, d.ix).filter(a => a.s === "Preflop");
  const lastPreRaise = preActs.filter(a => a.t === "raise").pop();
  const isAggressor = !!(lastPreRaise && lastPreRaise.i === 0);
  const isIP = ["button", "cutoff", "small blind / button"].includes(d.pos || "");
  const equity = d.eq != null ? d.eq : 0.5;
  return postflopGTOPure(hole, board, d.pot || 0, d.tc || 0, isIP, isAggressor, d.s, equity, d.k || 1);
}

/* ============ GRADING / FORMATTING ============ */
function grade(choice, spot){
  if(!spot) return "unknown";
  const weights = { fold: spot.fold||0, call: spot.call||0, check: spot.check||0, raise: spot.raise||0, bet: spot.bet||0 };
  const w = weights[choice] || 0;
  if(w >= 0.5) return "aligned";
  if(w >= 0.2) return "marginal";
  return "deviates";
}
function gradeLabel(g){
  return g === "aligned" ? "✓ GTO-aligned" : g === "marginal" ? "⚠ Close" : g === "deviates" ? "✗ Deviates" : "";
}
function formatStrategy(spot){
  if(!spot) return "";
  const out = [];
  if(spot.raise) out.push(`Raise ${pct(spot.raise)}`);
  if(spot.bet) out.push(`Bet ${pct(spot.bet)}`);
  if(spot.call) out.push(`Call ${pct(spot.call)}`);
  if(spot.check) out.push(`Check ${pct(spot.check)}`);
  if(spot.fold) out.push(`Fold ${pct(spot.fold)}`);
  let s = out.join(" · ");
  if(spot.sizing) s += ` (${spot.sizing})`;
  return s;
}

/* ============ RENDERED CARD FOR REVIEW ============ */
function reviewCardHTML(h, d){
  let spot;
  try { spot = analyzeRecorded(h, d); } catch(e) { return ""; }
  if(!spot) return "";
  const isBet = d.t === "raise" && d.s !== "Preflop" && d.tc === 0;
  const choice = isBet ? "bet" : d.t;
  const g = grade(choice, spot);
  if(g === "unknown") return "";
  const cls = g === "aligned" ? "ok" : g === "marginal" ? "warn" : "bad";
  const color = cls === "ok" ? "#3fb950" : cls === "warn" ? "#d29922" : "#f85149";
  const gradeText = gradeLabel(g);
  const stratText = formatStrategy(spot);
  const nm = isBet ? "bet" : d.t;
  let extra = "";
  if(spot.mdf){
    extra = `<br><span class="mut">MDF ${Math.round(spot.mdf*100)}% · Pot odds ${Math.round(spot.odds*100)}% · Equity ${Math.round(spot.equity*100)}%</span>`;
  } else if(spot.equity != null && d.s !== "Preflop"){
    extra = `<br><span class="mut">Equity vs range: ${Math.round(spot.equity*100)}%</span>`;
  }
  return `<div class="pcard gto-review" style="border-color:${color}">` +
    `<b>📐 GTO · ${d.s}</b><br>` +
    `<b style="color:${color}">${gradeText}</b> — you chose <b>${nm}</b>. GTO: ${stratText}` +
    (spot.reasoning ? `<br><span class="mut">${spot.reasoning}</span>` : "") +
    extra +
  `</div>`;
}

/* ============ FULL REVIEW ANALYSIS PANEL ============ */
function reviewAnalysisPanelHTML(h, d){
  if(!h || !d || !h.hole) return "";
  const hole  = h.hole.map(s => ({r: s[0], s: s[1]}));
  const board = (d.bd || []).map(s => ({r: s[0], s: s[1]}));
  const street = d.s || "?";
  const pos    = d.pos || "";
  const pot    = d.pot || 0;
  const toCall = d.tc || 0;
  const eq     = d.eq != null ? d.eq : null;
  const odds   = toCall ? toCall / (pot + toCall) : 0;

  let handName = "", hasDraw = false;
  if(board.length >= 3){
    const e = evaluate([...hole, ...board]);
    handName = ["High card","Pair","Two pair","Three of a kind","Straight","Flush","Full house","Four of a kind","Straight flush"][e[0]];
    if(board.length < 5) hasDraw = detectDraw(hole, board);
  }

  const prevActs = (h.acts || []).slice(0, d.ix).filter(a => a.i !== 0);
  let lastOpp = null;
  for(let i = prevActs.length - 1; i >= 0; i--){
    if(prevActs[i].t !== "fold"){ lastOpp = prevActs[i]; break; }
  }

  let oppRead;
  if(!lastOpp){
    oppRead = `<span class="analysis-muted">No opponent action yet. The read starts with position and personality-adjusted starting ranges.</span>`;
  } else {
    const oppName = h.names[lastOpp.i] || "Opponent";
    const oppPers = h.pers[lastOpp.i] || "";
    const nm = oppName + (oppPers ? ` (${oppPers})` : "");
    let actDesc, interp;
    if(lastOpp.t === "raise"){
      actDesc = `raised to ${money(lastOpp.a)}`;
      interp  = "The raise concentrates their range toward stronger made hands and credible draws, but aggressive personalities retain more bluffs.";
    } else if(lastOpp.t === "call"){
      actDesc = `called ${money(lastOpp.a)}`;
      interp  = "The call removes many very weak hands while retaining pairs, draws and medium-strength holdings.";
    } else if(lastOpp.t === "check"){
      actDesc = "checked";
      interp  = "The check keeps a broad range; it is not evidence that the player has nothing.";
    } else {
      actDesc = lastOpp.t;
      interp  = "";
    }
    oppRead = `<b>${nm} ${actDesc}.</b> ${interp}`;
  }

  let spot = null;
  try { spot = analyzeRecorded(h, d); } catch(e) { spot = null; }

  let probs = null, sizingText = "", reasoning = "";
  if(spot){
    probs = {};
    if(spot.raise) probs.raise = spot.raise;
    if(spot.bet)   probs.bet   = spot.bet;
    if(spot.call)  probs.call  = spot.call;
    if(spot.check) probs.check = spot.check;
    if(spot.fold)  probs.fold  = spot.fold;
    if(spot.sizing)    sizingText = spot.sizing;
    if(spot.reasoning) reasoning  = spot.reasoning;
  }

  const probRows = probs && Object.keys(probs).length
    ? Object.entries(probs)
        .sort((a,b) => b[1] - a[1])
        .map(([k,v]) => `<div class="prob-row"><span>${k[0].toUpperCase()+k.slice(1)}</span><div class="prob-track"><div class="prob-fill" style="width:${Math.round(v*100)}%"></div></div><strong>${pct(v)}</strong></div>`)
        .join("")
    : `<span class="analysis-muted">No GTO recommendation available for this spot.</span>`;

  let bestActionHTML = "";
  if(probs && Object.keys(probs).length){
    const best = Object.entries(probs).sort((a,b) => b[1] - a[1])[0];
    const k = best[0];
    let label = k[0].toUpperCase() + k.slice(1);
    if(k === "bet" && street === "Preflop") label = "Raise";
    if(k === "raise" && street !== "Preflop" && !toCall) label = "Bet";
    if(sizingText) label += ` (${sizingText})`;
    bestActionHTML = `<div class="analysis-optimal">Highest-weight action: ${label} · ${pct(best[1])}</div>`;
  }

  const situationParts = [pos || "unknown position"];
  if(handName) situationParts.push(handName);
  if(hasDraw)  situationParts.push("flush / straight potential");
  situationParts.push(`Pot ${money(pot)}`);
  if(toCall)   situationParts.push(`Call ${money(toCall)}`);

  const eqDisplay = eq != null ? pct(eq) : "–";
  const needText  = toCall ? `You need <b>${pct(odds)}</b> equity to call.` : "No call is required.";

  return `<div class="analysis-head"><b>📡 GTO Analysis</b><span class="analysis-muted">${street} · range-weighted</span></div>` +
    `<div class="analysis-card"><b>What the table sees</b><br>${oppRead}<br><br><b>Your situation</b><br>${situationParts.join(" · ")}</div>` +
    `<div class="analysis-grid">` +
      `<div class="analysis-card"><b>Estimated equity</b><div style="font-size:25px;font-weight:800">${eqDisplay}</div>${needText}</div>` +
      `<div class="analysis-card"><b>Recommended action mix</b>${probRows}</div>` +
    `</div>` +
    `<div class="analysis-card">${bestActionHTML}` +
      (reasoning ? `<div class="analysis-note">${reasoning}</div>` : "") +
      `<div class="analysis-muted">GTO heuristic: range-weighted action mix. Not a full solver — treats reads, position and texture via simplified lookup tables.</div>` +
    `</div>`;
}

/* ============ LIVE UI (unchanged behavior) ============ */
function injectGTOCard(){
  if(!G.players?.[0]?.hole?.length) return;
  const mode = $("mode")?.value;
  if(mode !== "analysis" && mode !== "learning") return;
  const target = mode === "analysis" ? $("analysisBox") : $("learningBox");
  if(!target) return;
  const spot = analyze(0);
  if(!spot) return;
  const card = document.createElement("div");
  card.className = "gto-card";
  card.innerHTML =
    `<div class="gto-header"><b>📐 GTO Strategy</b><span>${G.street}</span></div>` +
    `<div class="gto-action">${formatStrategy(spot)}</div>` +
    (spot.reasoning ? `<div class="gto-reason">${spot.reasoning}</div>` : "") +
    (spot.mdf ? `<div class="gto-mdf">MDF ${pct(spot.mdf)} · Pot odds ${pct(spot.odds)} · Equity ${pct(spot.equity)}</div>` : "") +
    (spot.equity != null && !spot.mdf ? `<div class="gto-mdf">Equity vs range: ${pct(spot.equity)}</div>` : "");
  target.insertBefore(card, target.firstChild);
}
function showVerdict(choice, spot){
  const mode = $("mode")?.value;
  if(mode !== "analysis" && mode !== "learning") return;
  const target = mode === "analysis" ? $("analysisBox") : $("learningBox");
  if(!target) return;
  const g = grade(choice, spot);
  const cls = g === "aligned" ? "ok" : g === "marginal" ? "warn" : "bad";
  const div = document.createElement("div");
  div.className = `gto-verdict ${cls}`;
  div.innerHTML = `<b>${gradeLabel(g)}</b> — you chose <b>${choice}</b>. GTO: ${formatStrategy(spot)}`;
  target.insertBefore(div, target.firstChild);
}
function choiceKey(type, spot){
  if(type === "fold" || type === "check" || type === "call") return type;
  if(type === "raise"){
    if("raise" in spot) return "raise";
    if("bet" in spot) return "bet";
    return "raise";
  }
  return type;
}

/* Wrap showDecision (live card) */
const _sd = showDecision;
showDecision = function(){
  _sd.apply(this, arguments);
  try { injectGTOCard(); } catch(e) {}
};

/* Wrap takeAction (live verdict, Learning/Analysis only) */
const _ta = takeAction;
takeAction = function(i, type, target){
  const isHero = (i === 0 && G.actionable && G.turn === 0);
  const spot = isHero ? analyze(0) : null;
  const logLen = G.actionLog?.length || 0;
  const result = _ta.apply(this, arguments);
  if(spot && (G.actionLog?.length || 0) > logLen){
    const la = G.actionLog[G.actionLog.length - 1];
    const choice = choiceKey(la.type, spot);
    try { showVerdict(choice, spot); } catch(e) {}
  }
  return result;
};

/* ============ PUBLIC API ============ */
PL.GTO = {
  analyze, preflopGTO, postflopGTO,
  preflopGTOPure, postflopGTOPure,
  analyzeRecorded, reviewCardHTML, reviewAnalysisPanelHTML,
  grade, gradeLabel, formatStrategy,
  mdf: (bet, pot) => pot / (pot + bet),
  alpha: (bet, pot) => bet / (pot + bet),
  bluffRatio: (bet, pot) => bet / pot,
  handKey, expandRange, analyzeBoard,
  RFI, THREE_BET, FOUR_BET,
};

/* CSS: live card styles */
const css = document.createElement("style");
css.textContent = `
  .gto-card { margin: 8px 0; padding: 8px 10px; border: 1px solid rgba(96,165,250,.4); border-radius: 8px; background: rgba(96,165,250,.08); font-size: 13px; }
  .gto-header { display: flex; justify-content: space-between; margin-bottom: 4px; }
  .gto-header b { color: #60a5fa; }
  .gto-header span { opacity: .7; }
  .gto-action { font-weight: 700; font-size: 14px; margin: 4px 0; }
  .gto-reason, .gto-mdf { font-size: 12px; opacity: .85; }
  .gto-verdict { margin: 6px 0; padding: 6px 10px; border-radius: 6px; font-size: 13px; }
  .gto-verdict.ok { background: rgba(63,185,80,.15); color: #3fb950; }
  .gto-verdict.warn { background: rgba(210,153,34,.15); color: #d29922; }
  .gto-verdict.bad { background: rgba(248,81,73,.15); color: #f85149; }
  .gto-review { margin-top: 8px; }
  .gto-review .mut { opacity: .75; font-size: 12px; }
`;
document.head.appendChild(css);

/* CSS: review analysis panel styles (scoped to .pls review overlay) */
const css2 = document.createElement("style");
css2.textContent = `
  .pls .analysis-head { display: flex; justify-content: space-between; align-items: baseline; margin: 10px 0 6px; font-size: 14px; }
  .pls .analysis-head b { font-weight: 700; }
  .pls .analysis-card { border: 1px solid rgba(255,255,255,.14); border-radius: 10px; padding: 10px 12px; margin: 6px 0; font-size: 13px; line-height: 1.5; }
  .pls .analysis-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  @media (max-width: 600px){ .pls .analysis-grid { grid-template-columns: 1fr; } }
  .pls .analysis-optimal { font-weight: 700; margin-bottom: 6px; }
  .pls .analysis-muted { opacity: .72; font-size: 12px; }
  .pls .analysis-note { font-size: 12px; opacity: .85; margin: 4px 0; padding: 4px 6px; background: rgba(255,255,255,.04); border-radius: 4px; }
  .pls .prob-row { display: flex; align-items: center; gap: 8px; font-size: 12px; margin: 4px 0; }
  .pls .prob-row span { min-width: 46px; }
  .pls .prob-track { flex: 1; height: 6px; background: rgba(255,255,255,.1); border-radius: 3px; overflow: hidden; }
  .pls .prob-fill { height: 100%; background: #60a5fa; }
  .pls .prob-row strong { min-width: 36px; text-align: right; }
`;
document.head.appendChild(css2);
})();
