/* ZamboniBoyz Hockey. Read-only: this page only reads Fantrax's public league API. */
(function () {
"use strict";
const B = window.BOARD, META = B.meta;
const FX = "https://www.fantrax.com/fxea/general/";
const REPL = META.repl;
const CAP = { C: META.roster.C, W: META.roster.W, D: META.roster.D, G: META.roster.G };
const BENCH = META.roster.bench;
const POSNAME = { C: "Center", W: "Wing", D: "Defense", G: "Goalie" };
const POSPL = { C: "centers", W: "wingers", D: "defensemen", G: "goalies" };
const TIER = { 1: "Elite", 2: "Great", 3: "Very good", 4: "Solid", 5: "Depth", 6: "Waiver level" };
const OLD_DEFAULT = "bx8lngpymo5yu9nq";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const fmt = (x, d = 0) => (x == null || isNaN(x) ? "–" : Number(x).toFixed(d));
const sgn = (x) => (x == null || isNaN(x) ? "–" : (Math.round(x) > 0 ? "+" : Math.round(x) < 0 ? "−" : "") + Math.abs(Math.round(x)));

const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};

const TEAMS = {}; META.teams.forEach((t) => (TEAMS[t.id] = t));
const tname = (id) => (TEAMS[id] ? TEAMS[id].name : "Unknown team");
const tshort = (id) => (TEAMS[id] ? (TEAMS[id].name.length > 18 && TEAMS[id].short ? TEAMS[id].short : TEAMS[id].name) : "?");
const PL = new Map(); B.players.forEach((p) => PL.set(p.id, p));
let EXTRA = null; // Fantrax name list for rostered players who aren't on the board

// the draft is over: start everyone on the new default team once (the picker still switches teams)
function startTeam() {
  let t = LS.get("zb-team", "");
  if (!LS.get("zb-season", false)) { if (!t || t === OLD_DEFAULT) t = META.defaultTeam; LS.set("zb-season", true); LS.set("zb-team", t); }
  return TEAMS[t] ? t : META.defaultTeam;
}
const TABS = ["team", "trades", "adds", "board", "league", "how"];
function startTab() {  // everyone lands on My team once after the draft; after that the last tab is remembered
  if (!LS.get("zb-home1", false)) { LS.set("zb-home1", true); LS.set("zb-tab", "team"); return "team"; }
  const t = LS.get("zb-tab", "team"); return TABS.includes(t) ? t : "team";
}
// Calls the manager has made about a goalie's job, as season starts (the same thing the card's starts stepper sets).
// A browser's own setting wins; "Back to our N" on the card stores null, which turns a call off on that browser.
// 2026-11-17, Bort: treat Jacob Fowler as Montreal's starter. He had started 13 of their 21 games and 7 of the last 10;
// the model had him at 46% of the rest. 50 starts = 62% of Montreal's 81 games, about his share so far.
const GS_CALLS = { "068yz": 50 };
const S = {
  team: startTeam(),
  tab: startTab(),
  pos: "ALL", q: "", faOnly: LS.get("zb-fa", false), sort: "ros", show: 60, open: null,
  tmode: ["both", "me", "yes", "weak"].includes(LS.get("zb-tmode", "both")) ? LS.get("zb-tmode", "both") : "both", tteam: "ALL",
  hor: ["now", "both", "next", "later"].includes(LS.get("zb-hor2", "later")) ? LS.get("zb-hor2", "later") : "later",
  addMode: LS.get("zb-addmode", "ros"), addPos: "ALL", addOpen: null, addShow: 25, fkSeen: null, kHide: LS.get("zb-khide", {}),
  stars: LS.get("zb-stars", {}),
  gsOv: { ...GS_CALLS, ...LS.get("zb-gs", {}) },  // goalie id -> season starts (null = back to the model's number)
  leagueOpen: {},
  live: { owners: null, status: null, at: null, err: null, fails: 0 },
  lastSig: "",
};

/* ---------------- dates and schedule ---------------- */
const ET = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
let TD = { t: 0, v: "" };
const todayET = () => { const n = Date.now(); if (n - TD.t > 20000) TD = { t: n, v: ET.format(new Date(n)) }; return TD.v; };
const dLabel = (d, o) => new Date(d + "T12:00:00").toLocaleDateString([], o || { weekday: "short", month: "short", day: "numeric" });
// an injury return date after the last regular-season game means he's out for the season (the report's date is next year's)
const outForSeason = (p) => !!(p.ret && p.ret > META.sched.days[META.sched.days.length - 1][0]);
const backWhen = (p) => (outForSeason(p) ? "out for the season" : `back around ${dLabel(p.ret, { month: "short", day: "numeric" })}`);
const SCH = META.sched.teams;
const DAYS = META.sched.days.map(([d, idx]) => ({ d, teams: new Set(idx.map((i) => SCH[i])) }));
const SEASON_START = DAYS[0].d, SEASON_END = DAYS[DAYS.length - 1].d;
const PERIODS = META.periodDates.map(([n, s, e]) => ({ n, s: s.slice(0, 10), e: e.slice(0, 10) }));
function periodOf(d) {
  for (let i = 0; i < PERIODS.length; i++) {
    const p = PERIODS[i], last = i === PERIODS.length - 1;
    if (d >= p.s && (d < p.e || (last && d <= p.e))) return p;
  }
  return d < PERIODS[0].s ? PERIODS[0] : PERIODS[PERIODS.length - 1];
}
function daysIn(from, to) { return DAYS.filter((x) => x.d >= from && x.d <= to); }
function periodDays(p) { const last = p.n === PERIODS[PERIODS.length - 1].n; return DAYS.filter((x) => x.d >= p.s && (x.d < p.e || (last && x.d <= p.e))); }
function lastDayOf(p) { const ds = periodDays(p); return ds.length ? ds[ds.length - 1].d : p.s; }
function fromDay() { const t = todayET(); return t < SEASON_START ? SEASON_START : t; }
function opponentOf(team, n) {
  const m = META.matchups.find((x) => x[0] === n);
  if (!m) return null;
  for (const [a, h] of m[1]) { if (a === team) return h; if (h === team) return a; }
  return null;
}
const isPlayoffs = (n) => n >= META.firstPlayoff;
function agoText(t) {
  if (!t) return "never";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

/* ---------------- players ---------------- */
function player(id) {
  if (PL.has(id)) return PL.get(id);
  const x = EXTRA && EXTRA[id];
  const nm = x ? (x.name.includes(", ") ? x.name.split(", ").reverse().join(" ") : x.name) : "Player " + id;
  const pos = x ? ({ LW: "W", RW: "W" }[x.position] || x.position || "W") : "W";
  return { id, n: nm, t: x && x.team && x.team !== "(N/A)" ? x.team : "", pos, slot: pos, pts: null, val: null, tier: 6, ch: [], slotpts: {}, gm: 0, unknown: true };
}
function elig(p) {
  let e = EC.get(p.id);
  if (!e) { e = elig0(p); EC.set(p.id, e); }
  return e;
}
function elig0(p) {
  if (p.slot === "G") return ["G"];
  const k = Object.keys(p.slotpts || {});
  if (!k.length) return [p.slot];
  return k.sort((a, b) => (p.slotpts[b] - REPL[b]) - (p.slotpts[a] - REPL[a]));
}
function gsOf(p) { return S.gsOv[p.id] != null ? S.gsOv[p.id] : p.gs; }
// a starts setting as a share of his team's games (null when there's none)
function gsOvShare(q) { const v = S.gsOv[q.id]; return v != null && q.gm > 0 ? Math.min(0.9, v / q.gm) : null; }
function ptsOf(p) {
  if (p.slot === "G" && S.gsOv[p.id] != null && p.gpg) return (p.gppg * S.gsOv[p.id]) / p.gpg;
  return p.pts;
}
function ptsAt(p, s) {
  if (s === "G") return ptsOf(p);
  return p.slotpts && p.slotpts[s] != null ? p.slotpts[s] : p.pts;
}
// points per team game at a slot (0 before he's back from injury).
// MKT.on = score players the way the analysts see them (used for "would they see it as fair?")
const MKT = { on: false };
let LIVE = null; // docs/data/live.json: season-to-date updates written by the refresh job
function liveOf(p) { return (LIVE && LIVE.players && LIVE.players[p.id]) || null; }
// how far his projection has moved this season. For a player with two positions it's read at the one where he's worth
// the most against today's waiver level (Byfield's wing number was down 11% while his center number, where his
// faceoffs count and where a lineup uses him, was up 8%).
function liveMult(p) { const l = liveOf(p); if (!l || !l.m) return null; const ks = Object.keys(l.m); const v = (ks.length > 1 ? l.m[valSlot(p)] : null) ?? l.m[p.slot] ?? l.m[ks[0]]; return v == null ? null : v; }
// breakout chance: preseason model, updated by how much his projection has moved since (tested on 5 past seasons)
// Veterans beat their projection by 30% about as often as young players (build/breakout_age.py), but with about
// the same ice time and they keep less of it the season after, so for them it's called a big year, not a breakout.
function isVet(p) { const a = META.breakout.test.age; return !!(p.age && a && p.age >= a.old_age); }
function boWord(p) { return isVet(p) ? "Big year" : "Breakout"; }
function vetNote(p) {
  const a = META.breakout.test.age;
  return ` At ${p.age} that would be a big year, not a new level: in past seasons, veterans who did it got there with about the same ice time (+${fmt(a.dtoi_old, 1)} min a game, vs +${fmt(a.dtoi_young, 1)} for younger players) and kept about ${Math.round(100 * a.keep_old)}% of it the next season (${Math.round(100 * a.keep_young)}% for younger ones). Fine for a pickup this season; don't pay keeper prices for it.`;
}
const BOTITLE = (p) => `Chance he beats his projection by 30% or more and ends up worth a roster spot${isVet(p) ? ". At his age that's usually a big year, not a new level" : ""}`;
function boP(p) {
  if (!p.bo) return null;
  const p0 = Math.min(0.97, Math.max(0.01, p.bo[0]));
  const l = liveOf(p), m = liveMult(p);
  let z = Math.log(p0 / (1 - p0));
  // the breakout test was fitted on the per-game part of the update, so the playing-time part (l.av) is taken out
  if (l && m && l.n) z += META.breakout.chg * Math.log(m / (l.av || 1)) * (l.n / (l.n + 5));
  return 1 / (1 + Math.exp(-z));
}

/* ---------------- future keepers (2026-11-25) ---------------- */
// Bort: "I would like the website to really prioritize players that could become keepers ... It hit on a few but
// seems to notify way too late." Keeper chance = the chance a skater who isn't keeper-level yet is one next season:
// among the league's top 80 skaters by next season's points above waiver level (12 teams keep 6 skaters each, plus
// flex picks). Fit on nine past seasons (2016-17..2024-25, build/keeper_chance.py) on players who were below that
// line both before the season and the season before, at about 10 and 22 team games, blended by games played.
// What it learned: next season's projection moves too little early on; scoring above his projection matters more
// than the old update allowed, and much more for players new to the NHL; more power-play time, more ice time, being
// under 24, a high draft pick, playing every night and being a center all push the chance up. In that test, at
// about 10 games in, players at 25%+ became keeper-level 33% of the time (16 a season, about 7 times the usual rate
// in that group), and its top 20 each season caught 27% of the players who did, vs 24% for next season's
// projection after this season's update (the way the site ranked them before) and 21% for the preseason one.
const FKM = {
  top: 80, flag: 0.25,
  test: { g10: { flagN: 16, hit: 0.33, base: 0.047, top20: 0.274, top20old: 0.241, top20pre: 0.212 }, g22: { flagN: 18, hit: 0.37, top20: 0.292, top20old: 0.237 } },
  g10: { b: -1.2406, gap: 0.0215, pre_gap: -0.00253, dev: 0.30641, dtoi: 0.11504, dpp: 0.27029, agec: -0.10689, young: 0.45142, rookie: 0.59891, y_dev: -0.31775, r_dev: 0.46167, share: 0.69836, sC: 0.41622, sD: 0.00527, ldov: -0.24391 },
  g22: { b: -1.7581, gap: 0.00629, pre_gap: 0.01303, dev: 0.79876, dtoi: 0.09113, dpp: 0.2386, agec: -0.09164, young: 0.43876, rookie: 0.3711, y_dev: -0.11213, r_dev: 0.5826, share: 1.14687, sC: 0.53351, sD: 0.03215, ldov: -0.23029 },
};
// next season's value at slot s from the preseason projection alone (no update from this season)
function preNextAt(p, s) { return p.gm > 0 ? (ptsAt(p, s) / p.gm) * 82 * ageFAt(p, p.age || 28) - (REPL[s] || 0) : -999; }
// the keeper line: the 80th-best skater by that preseason number
function fkLine() {
  return memo("fkline", () => { const v = B.players.filter((p) => p.slot !== "G" && p.gm > 0 && !p.unknown).map((p) => preNextAt(p, p.slot)).sort((a, b) => b - a); return v[FKM.top - 1] ?? 40; });
}
function histGP(p) { return (p.hist || []).reduce((a, h) => a + (+h[2] || 0), 0); }
function lastSeasonAbove(p) { const h = (p.hist || []).slice(-1)[0]; return h ? (+h[13] || 0) - (REPL[p.slot] || 0) : -999; }  // last season's points above waiver level
function fkInputs(p) {
  if (!p || p.slot === "G" || p.unknown || !(p.gm > 0) || !(p.gp > 0) || !["C", "W", "D"].includes(p.slot)) return null;
  const l = liveOf(p); if (!l || !(l.n >= 3) || !(l.tg > 0)) return null;
  const L = fkLine(), s = p.slot, pre = preNextAt(p, s);
  if (pre >= L || lastSeasonAbove(p) >= L) return null;  // keeper-level already: not a future keeper
  const n = l.n, prior = ptsAt(p, s) / p.gp, sc = l.fps && l.fps[s] != null ? l.fps[s] : l.fp, early = sc / n;
  const age = p.age || 26, young = age < 24 ? 1 : 0, rookie = histGP(p) < 30 ? 1 : 0, dev = ((early - prior) * n) / (n + 10);
  const dv = LIVE && LIVE.dov ? LIVE.dov[p.id] : undefined;
  return { L, prior, early, n, tg: l.tg, dv, x: { gap: nextAt(p, s, 1) - L, pre_gap: pre - L, dev, dtoi: l.dtoi || 0, dpp: l.dpp || 0, agec: age - 26, young, rookie, y_dev: young * dev, r_dev: rookie * dev, share: Math.min(1, n / l.tg), sC: s === "C" ? 1 : 0, sD: s === "D" ? 1 : 0, ldov: Math.log(dv == null ? 49 : Math.min(250, Math.max(1, dv || 250))) } };
}
function fkChance(p) {
  if (!p) return null;
  return memo("fk|" + p.id, () => {
    const f = fkInputs(p); if (!f) return null;
    const z = (m) => Object.keys(f.x).reduce((t, k) => t + m[k] * f.x[k], m.b);
    const w = Math.min(1, Math.max(0, (f.tg - 10) / 12));
    return 1 / (1 + Math.exp(-((1 - w) * z(FKM.g10) + w * z(FKM.g22))));
  });
}
// what's pushing him up, in plain words
function fkWhy(p) {
  const f = fkInputs(p); if (!f) return [];
  const out = [], l = liveOf(p);
  if (f.prior > 0 && f.early >= f.prior * 1.12) out.push(`scoring ${Math.round(100 * (f.early / f.prior - 1))}% above his projection (${fmt(f.early, 1)} a game in ${f.n})`);
  if ((l.dpp || 0) >= 0.4) out.push(`about ${fmt(l.dpp, 1)} more power-play minutes a game than last season`);
  if ((l.dtoi || 0) >= 1) out.push(`about ${fmt(l.dtoi, 1)} more minutes a game overall`);
  if ((p.age || 30) < 24) out.push(`only ${p.age}`);
  if (f.x.rookie) out.push("new to the NHL, so this season says more about him");
  if (f.dv && f.dv <= 15) out.push(`drafted ${ordinal(f.dv)} overall`);
  if (f.x.share >= 0.95 && f.n >= 8) out.push("hasn't missed a game");
  return out;
}
// does he crack this team's 7 keepers if he gets there? He's compared with the weakest keeper he could replace (same
// position or the flex spot). If he becomes keeper-level, a typical player like that ends up about 30 points past
// the line (median in the test; 40 on average).
function fkFit(p, team) {
  const c = fkChance(p); if (c == null || !team) return null;
  const mine = owners()[p.id] === team;
  const worst = memo("fkworst|" + team + "|" + p.slot + "|" + ROV + "|" + (mine ? p.id : ""), () => {
    const k = keeperSet(rosterOf(team).filter((q) => q !== p)).keep;
    let w = null;
    for (const [id, s] of k.entries()) {
      if (s !== p.slot && s !== "X") continue;
      const q = player(id), v = s === "X" ? Math.max(...elig(q).map((x) => nextAt(q, x, 1))) : nextAt(q, s, 1);
      if (!w || v < w.v) w = { q, v, s };
    }
    return w;
  });
  const vHit = Math.max(nextAt(p, p.slot, 1), fkLine() + 30);
  return worst ? { worst, vHit, gain: vHit - worst.v, up: c * Math.max(0, vHit - worst.v) } : { worst: null, vHit, gain: vHit, up: c * vHit };
}
function fkPill(p) { const c = fkChance(p); return c != null && c >= FKM.flag ? `<span class="pill gold" title="Chance he's keeper-level next season (top 80 skaters in this league's scoring). In testing, players flagged this early made it about a third of the time.">Future keeper ${Math.round(100 * c)}%</span>` : ""; }
// What adding a free agent does to a team's 7 keepers right now (2026-11-28): next season's keeper total with him
// minus without him (g2: the season after), and the keeper he'd push out. Bort: "I want to know who to pick up that
// I could keep now and people that could potentially be great in the future to keep" (not trade targets).
function keepBase(team, yr) { return memo("knb|" + team + "|" + (yr || 1) + "|" + ROV + "|" + JSON.stringify(S.gsOv), () => keeperSet(rosterOf(team), yr)); }
function keepFloor(team) {
  return memo("knf|" + team + "|" + ROV + "|" + JSON.stringify(S.gsOv), () => {
    let lo = Infinity;
    for (const [id, s] of keepBase(team).keep.entries()) { const q = player(id); lo = Math.min(lo, s === "X" ? Math.max(...elig(q).map((x) => nextAt(q, x, 1))) : nextAt(q, s, 1)); }
    return lo;
  });
}
function keepNow(p, team) {
  return memo("kn|" + team + "|" + p.id + "|" + ROV + "|" + JSON.stringify(S.gsOv), () => {
    const R = rosterOf(team);
    if (R.includes(p) || p.unknown || nextVal(p) < keepFloor(team) - 0.5) return { g1: 0, g2: 0, slot: null, out: null };
    const b1 = keepBase(team), b2 = keepBase(team, 2), k1 = keeperSet(R.concat([p])), k2 = keeperSet(R.concat([p]), 2);
    const outId = k1.keep.has(p.id) ? [...b1.keep.keys()].find((id) => !k1.keep.has(id)) : null;
    return { g1: k1.v - b1.v, g2: k2.v - b2.v, slot: k1.keep.get(p.id) || null, out: outId ? player(outId) : null };
  });
}
// free agents who'd be one of this team's keepers if picked up today, best first
// players you've said you don't want (kept in this browser); Knies by default (Bort dropped him and doesn't want him back)
const KN_HIDE = { "05tur": 1 };
// players Bort said he's keeping no matter what the numbers say: never suggested as a drop (Jack Quinn)
const NO_DROP = { "05g42": 1 };
function kHidden(p) { return !!(S.kHide[p.id] ?? KN_HIDE[p.id]); }
function keepNowList(team) {
  return memo("knl|" + team + "|" + ROV + "|" + (LIVE ? LIVE.generated : "") + "|" + JSON.stringify(S.gsOv), () =>
    freeAgents().filter((p) => !p.unknown && p.slot !== "G" && !kHidden(p) && nextVal(p) >= keepFloor(team) - 0.5).map((p) => ({ p, k: keepNow(p, team) })).filter((x) => x.k.g1 >= 0.5).sort((a, b) => b.k.g1 - a.k.g1));
}
function keepNowText(p, k) {
  return `<b>He'd be one of your 7 keepers right now.</b> Next season he projects about ${fmt(nextVal(p))} points above waiver level${k.out ? `, so he'd replace ${esc(k.out.n)} and add about ${fmt(k.g1)} to your keepers` : `, adding about ${fmt(k.g1)} to your keepers`}${k.g2 >= 1 ? ` (${fmt(k.g2)} the season after)` : k.g2 <= -1 ? `, though by the season after ${esc(k.out ? k.out.n : "your current keeper")} should pass him again` : ""}.`;
}
function futureKeepers() {
  return memo("fklist|" + ROV + "|" + (LIVE ? LIVE.generated : ""), () => B.players.map((p) => ({ p, c: fkChance(p) })).filter((x) => x.c != null && x.c >= 0.1).sort((a, b) => b.c - a.c));
}
// first time each player was flagged (kept in this browser), so new ones can be called out
function fkNew(d) { return Date.parse(todayET()) - Date.parse(d) <= 3 * 864e5; }  // first flagged in the last 3 days
function fkSeen(list) {
  const seen = LS.get("zb-fk-seen", {}), today = todayET();
  let ch = false;
  for (const x of list) if (x.c >= FKM.flag && !seen[x.p.id]) { seen[x.p.id] = today; ch = true; }
  if (ch) LS.set("zb-fk-seen", seen);
  return seen;
}
function trendTag(p) {
  const l = liveOf(p), m = liveMult(p);
  if (!l || !m || !l.n || l.n < 3) return "";
  const why = [];
  if (l.dtoi >= 1) why.push(`+${l.dtoi.toFixed(1)} min ice time`);
  if (l.dpp >= 0.5) why.push(`+${l.dpp.toFixed(1)} min power play`);
  if (l.dtoi <= -1) why.push(`${l.dtoi.toFixed(1)} min ice time`);
  if (l.av >= 1.08) why.push("playing more games than expected");
  if (l.av <= 0.93) why.push("has missed more games than expected");
  if (m >= 1.08) return `<span class="pill good" title="${esc(why.join(", ") || "Scoring above his projection so far")}">Trending up ${Math.round(100 * (m - 1))}%</span>`;
  if (m <= 0.92) return `<span class="pill bad" title="${esc(why.join(", ") || "Scoring below his projection so far")}">Trending down ${Math.round(100 * (1 - m))}%</span>`;
  return "";
}
function outTag(p) { const l = liveOf(p); return l && l.out ? `<span class="pill bad" title="His team played ${l.out} games in the last 10 days and he played none">Not playing lately</span>` : ""; }
const RC = new Map(), EC = new Map();
function clearCaches() { MEMO.clear(); RC.clear(); EC.clear(); GL.clear(); NL.clear(); ORD.clear(); NM.clear(); MGC.clear(); GN.clear(); GSS.o = null; }
function rateAt(p, s) {
  const k = p.id + s + (MKT.on ? "m" : "");
  let r = RC.get(k);
  if (r === undefined) {
    const lv = LIVE && LIVE.players && LIVE.players[p.id];
    // a goalie's live number already has this season's share of starts in it (live.json "sh"), so a starts setting
    // replaces that share rather than stacking on it (before 2026-11-17 the two multiplied together)
    const ovs = s === "G" ? gsOvShare(p) : null, swap = ovs != null && lv && lv.sh > 0 && lv.m && lv.m.G != null;
    const x = swap ? p.pts : ptsAt(p, s);
    r = p.gm > 0 && x != null ? x / p.gm : 0;
    if (lv && lv.m && lv.m[s] != null) r *= lv.m[s];
    if (swap) r *= ovs / lv.sh;
    if (MKT.on && p.mk != null && p.pts > 0 && !p.rk) r *= p.mk / p.pts;
    RC.set(k, r);
  }
  return r;
}
function bestRate(p) { return Math.max(0, ...elig(p).map((s) => rateAt(p, s))); }
function plays(p, day) { return !!p.t && day.teams.has(p.t) && (!p.ret || day.d >= p.ret); }
const GL = new Map();
function gamesLeft(p, from) {
  const k = p.t + "|" + (p.ret || "") + "|" + from + (GBM.has(p.id) ? "|" + p.id : "");
  if (!GL.has(k)) GL.set(k, DAYS.reduce((a, x) => a + (x.d >= from && plays(p, x) ? gMult(p, x) : 0), 0));
  return GL.get(k);
}
function gamesIn(p, days) { return days.reduce((a, x) => a + (plays(p, x) ? 1 : 0), 0); }
// rest-of-season points (the whole season before it starts)
function rosAt(p, s) { return rateAt(p, s) * gamesLeft(p, fromDay()); }
function rosOf(p) { return p.slot === "G" ? rosAt(p, "G") : Math.max(0, ...elig(p).map((s) => rosAt(p, s))); }
// Waiver level right now: the average season projection of the three best free agents at each position (healthy
// ones, from the live Fantrax rosters). A player's value is how far he projects above that at his best position.
// (Next season's keeper and pick math keeps the preseason level, META.repl: that's what next year's waivers look like.)
let WLC = { own: null, live: null, v: null };
function seasonAt(p, s) {
  if (s === "G") return p.slot === "G" ? ptsOf(p) : null;
  if (p.slotpts && p.slotpts[s] != null) return p.slotpts[s];
  return p.slot === s ? p.pts : null;
}
function faPool(s) {
  const own = owners();
  return B.players.filter((p) => !own[p.id] && !p.nt && p.gm > 0 && !(hurt(p) && missedGames(p) > 10) && seasonAt(p, s) != null);
}
function waiverLevel() {
  const own = owners(), lv = LIVE ? LIVE.generated || "x" : "";
  if (WLC.v && WLC.own === own && WLC.live === lv) return WLC.v;
  const v = {};
  for (const s of ["C", "W", "D", "G"]) {
    const xs = faPool(s).map((p) => seasonAt(p, s)).sort((a, b) => b - a);
    v[s] = xs.length >= 3 ? (xs[0] + xs[1] + xs[2]) / 3 : REPL[s];
  }
  WLC = { own, live: lv, v };
  return v;
}
const WL = { get C() { return waiverLevel().C; }, get W() { return waiverLevel().W; }, get D() { return waiverLevel().D; }, get G() { return waiverLevel().G; } };
// his best position against today's waiver level, and how far above it he projects
function valSlot(p) {
  if (p.slot === "G") return "G";
  let best = null, bs = p.slot;
  for (const s of elig(p)) { const x = seasonAt(p, s); if (x != null && (best == null || x - WL[s] > best)) { best = x - WL[s]; bs = s; } }
  return bs;
}
function valOf(p) {
  if (p.val == null) return null;
  const s = valSlot(p), x = seasonAt(p, s);
  return x == null ? p.val : x - WL[s];
}
// where a free agent ranks among the free agents at a position (1 = best)
function faRank(p, s) { const x = seasonAt(p, s); return 1 + faPool(s).filter((q) => q !== p && seasonAt(q, s) > x).length; }
function tierOf(v) { return v == null ? 6 : v >= 120 ? 1 : v >= 80 ? 2 : v >= 50 ? 3 : v >= 20 ? 4 : v >= 0 ? 5 : 6; }
function face(p, cls = "face") {
  const ini = esc((p.n || "?").split(" ").map((w) => w[0]).slice(0, 2).join(""));
  if (!p.pid) return `<div class="${cls} ph" aria-hidden="true">${ini}</div>`;
  return `<img class="${cls}" loading="lazy" alt="" src="https://assets.nhle.com/mugs/nhl/latest/${p.pid}.png" onerror="this.outerHTML='<div class=&quot;${cls} ph&quot;>${ini}</div>'">`;
}
function ordinal(n) { const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" })[n % 10] || "th"; return n + s; }
function posBadge(p) { return `<span class="pos">${esc((p.pos || p.slot).replace(/,/g, "/"))}</span>`; }
function hurt(p) { return !!(p.ret && todayET() < p.ret); }
// ESPN's NHL injury report, pulled by the refresh job several times a day (live.json "inj"): status, expected return, body part.
// It sits on top of the preseason news list; players from that list who have played since are cleared ("back").
const INJWORD = { out: "Out", dtd: "Day-to-day", ir: "Injured reserve", ltir: "Long-term injured reserve", susp: "Suspended" };
const IR_SLOTS = 4;
function injOf(p) { return (LIVE && LIVE.inj && LIVE.inj[p.id]) || null; }
function dtd(p) { const x = injOf(p); return !!(x && x.s === "dtd" && (!p.ret0 || p.ret === x.ret)); }
function injWhat(p) { const x = injOf(p); return x ? `${INJWORD[x.s] || "Out"}${x.why && x.why !== "Undisclosed" ? `, ${x.why.toLowerCase()}` : ""}` : "Hurt"; }
function missedGames(p) { return p.ret ? DAYS.filter((d) => d.d >= fromDay() && d.d < p.ret && d.teams.has(p.t)).length : 0; }
function injTag(p, short) {
  const when = p.ret ? dLabel(p.ret, { month: "short", day: "numeric" }) : "";
  const x = injOf(p), word = x && x.s === "susp" ? "Suspended" : "Hurt";
  if (dtd(p)) return `<span class="pill gold" title="${esc(injWhat(p))}: may miss a game${hurt(p) && missedGames(p) ? ` (the report expects him back ${esc(when)})` : ""}. Check the news before starting him.">Day-to-day</span>`;
  if (hurt(p)) return `<span class="pill bad" title="${esc(injWhat(p))}${when ? (outForSeason(p) ? ". Out for the season" : `. Expected back around ${esc(when)}`) : ""}">${short ? word : outForSeason(p) ? `${word}: out for season` : `${word} until ${esc(when)}`}</span>`;
  return "";
}
// players who changed NHL teams after the board was built (live.json "tm": {id: team now}): move them, so their
// schedule, their goalie partners and the team shown are right. t0 keeps the team the projection was built for.
// season points so far; for a player who can play center or wing, both, because faceoff wins only count at center
function seasonPtsText(lv) {
  const f = lv.fps, ks = f ? Object.keys(f) : [];
  if (ks.length > 1 && Math.abs(f[ks[0]] - f[ks[1]]) >= Math.max(3, 0.1 * Math.max(f[ks[0]], f[ks[1]]))) {
    const hi = ks.slice().sort((a, b) => f[b] - f[a]);
    return `${fmt(f[hi[0]])} fantasy points as a ${POSNAME[hi[0]].toLowerCase()} (${fmt(f[hi[1]])} as a ${POSNAME[hi[1]].toLowerCase()}: faceoff wins only count at center, and wingers get more for goals and assists)`;
  }
  return `${fmt(lv.fp)} fantasy points`;
}
function applyTeams() {
  const tm = (LIVE && LIVE.tm) || {};
  for (const p of B.players) {
    if (p.t0 === undefined) p.t0 = p.t || "";
    p.t = tm[p.id] || p.t0;
  }
}
function applyInjuries() {
  const inj = (LIVE && LIVE.inj) || {}, back = new Set((LIVE && LIVE.back) || []);
  for (const p of B.players) {
    if (p.ret0 === undefined) p.ret0 = p.ret || null;
    let r = back.has(p.id) ? null : p.ret0;
    const x = inj[p.id];
    if (x && x.ret && (!r || x.ret > r)) r = x.ret;
    if (r) p.ret = r; else delete p.ret;
  }
  buildGoalieBoost();
}
// One goalie starts each game, so on any night a team's healthy goalies can't add up to more than about 97% of the
// starts (the rest is call-ups and emergencies). Each goalie's share is the refresh job's number (live.json "sh":
// preseason share moved toward who has actually been starting), or his preseason share if he hasn't played. Then:
//  - Everyone healthy and the shares add up to more than 97%: all are scaled down to fit. This happens when a goalie
//    comes back from injury: the ones who covered for him piled up starts they won't keep. (Tested on 63 past cases of
//    a goalie with a 30%+ share returning in the first half: without the cap both he and his stand-ins were projected
//    6 to 11 points of share too high; the cap removed about a third of that and lowered the error for both.)
//  - Someone is out: the healthy ones split what's left after whoever else is starting. "Whoever else" (a call-up who
//    isn't in this site's player list) starts from a small guess, GX0, and is corrected by who has really started
//    since the hurt goalie's last game (live.json "gst", the guess counting as GP games). So a third-stringer doesn't
//    inherit a starter's job when a call-up is playing, and a tandem partner doesn't get more than there is to give.
// Before 2026-11-11 the extra went on top of each goalie's own count of starts with only GP games of caution, which
// counted this season's starts a second time (Cam Talbot got 1.41x, more than a goalie who starts more often).
const GX0 = 0.08, GP = 4, GKS = 23.2, GCAP = 0.97;  // GKS: the old flat prior weight, only used if live.json has no "sh"
let GBM = new Map();
function goalieShare(q) {
  const ov = gsOvShare(q); if (ov != null) return ov;
  const sh = q.gs / q.gm, lv = liveOf(q);
  return lv && lv.sh != null ? lv.sh : lv && lv.tg ? (GKS * sh + (lv.gs || 0)) / (GKS + lv.tg) : sh;
}
// A goalie's share for anything past his return (next season's keeper value, how other managers see him): the refresh
// job counts every team game, so a goalie who got hurt has his missed games counted as starts he lost. While he's on the
// injury report he keeps his preseason share if that was higher (Shesterkin: 5 starts, then out for the season with a
// knee, was at 28% instead of 51%, which made him worth nothing next season). A goalie who won the net keeps his gain.
function gShareKeep(q) { const s = goalieShare(q), s0 = q.gm > 0 ? q.gs / q.gm : s; return gsOvShare(q) == null && hurt(q) && s0 > s ? s0 : s; }
function buildGoalieBoost() {
  GBM = new Map();
  const byTeam = {}, GST = (LIVE && LIVE.gst) || {};
  for (const p of B.players) if (p.slot === "G" && p.t && p.gm > 0 && p.gs > 0) (byTeam[p.t] = byTeam[p.t] || []).push(p);
  const t0 = todayET();
  for (const [t, gs] of Object.entries(byTeam)) {
    const base = new Map(gs.map((q) => [q.id, goalieShare(q)]));
    const games = GST[t] || [], mine = new Set(gs.map((g) => g.pid).filter(Boolean)), seenA = new Map();
    for (const day of DAYS) {
      if (day.d < t0 || !day.teams.has(t)) continue;
      const H = gs.filter((q) => plays(q, day)), A = gs.filter((q) => q.ret && day.d < q.ret);
      const sH = H.reduce((a, q) => a + base.get(q.id), 0), sA = A.reduce((a, q) => a + base.get(q.id), 0);
      if (!H.length || !(sH > 0)) continue;
      let scale = 1;
      // a goalie whose job has been set (starts stepper or a call) keeps his share; his healthy teammates get the rest
      const fx = H.filter((q) => gsOvShare(q) != null), sF = fx.reduce((a, q) => a + base.get(q.id), 0);
      if (fx.length) {
        const room = A.length ? GCAP - Math.min(GCAP, sA * GX0 / (sH + GX0)) : GCAP, sO = sH - sF;
        const kF = sF > room ? room / sF : 1, kO = sO > 0 ? Math.min(A.length ? 9 : 1, Math.max(0, room - sF * kF) / sO) : 1;
        for (const q of H) {
          const b = base.get(q.id); if (!(b > 0)) continue;
          const m = Math.min(fx.includes(q) ? kF : kO, 0.9 / b);
          if (Math.abs(m - 1) < 0.005) continue;
          if (!GBM.has(q.id)) GBM.set(q.id, new Map());
          GBM.get(q.id).set(day.d, m);
        }
        continue;
      }
      if (!A.length) { if (sH > GCAP) scale = GCAP / sH; }
      else {
        const ak = A.map((q) => q.id).join(",");
        let off = seenA.get(ak);
        if (off === undefined) {
          // who else has been starting since the hurt goalies' last start: anyone not in this team's list here
          const ap = new Set(A.map((g) => g.pid).filter(Boolean));
          let i0 = 0; games.forEach((g, i) => { if (ap.has(g[1])) i0 = i + 1; });
          const ev = games.slice(i0), n = ev.filter((g) => !mine.has(g[1])).length;
          const o0 = (sA * GX0) / (sH + GX0) + Math.max(0, 1 - sH - sA);
          off = (GP * o0 + n) / (GP + ev.length);
          seenA.set(ak, off);
        }
        scale = Math.max(0, GCAP - off) / sH;
      }
      for (const q of H) {
        const b = base.get(q.id); if (!(b > 0)) continue;
        const m = Math.min(scale, 0.9 / b);
        if (Math.abs(m - 1) < 0.005) continue;
        if (!GBM.has(q.id)) GBM.set(q.id, new Map());
        GBM.get(q.id).set(day.d, m);
      }
    }
  }
}
// goalies starting for an NHL team who aren't in this site's player list (call-ups): started 2+ of the team's last
// 8 games and at least 40% of them
function offBoardStarters() {
  const GST = (LIVE && LIVE.gst) || {}, NM = (LIVE && LIVE.gnm) || {}, onBoard = new Set(B.players.filter((p) => p.pid).map((p) => p.pid)), out = [];
  for (const [t, games] of Object.entries(GST)) {
    const last = games.slice(-8), cnt = {};
    for (const g of last) if (!onBoard.has(g[1])) cnt[g[1]] = (cnt[g[1]] || 0) + 1;
    for (const [pid, c] of Object.entries(cnt)) if (c >= 2 && c / last.length >= 0.4) out.push({ t, pid: +pid, n: NM[pid] || "Unknown goalie", c, of: last.length, streak: (() => { let k = 0; for (let i = games.length - 1; i >= 0 && games[i][1] === +pid; i--) k++; return k; })() });
  }
  return out.sort((a, b) => b.c / b.of - a.c / a.of);
}
// rough points per start for a goalie the site has no projection for: the median of the board's backups (10 to 35 projected starts)
function backupPPS() {
  const x = B.players.filter((p) => p.slot === "G" && p.gs >= 10 && p.gs <= 35 && p.pts > 0).map((p) => p.pts / p.gs).sort((a, b) => a - b);
  return x.length ? x[Math.floor(x.length / 2)] : 2;
}
// his Fantrax id (to see who owns him), matched by name and team in Fantrax's player list
function fxIdByName(name, team) {
  if (!EXTRA) return null;
  const k = fold(name).replace(/[^a-z ]/g, "").trim();
  let hit = null;
  for (const [id, x] of Object.entries(EXTRA)) {
    if (!x || !x.name) continue;
    const nm = fold(x.name.includes(", ") ? x.name.split(", ").reverse().join(" ") : x.name).replace(/[^a-z ]/g, "").trim();
    if (nm === k) { if (x.team === team) return id; hit = hit || id; }
  }
  return hit;
}
function offBoardBanner(mode) {
  const list = offBoardStarters();
  if (!list.length) return "";
  if (!EXTRA) { loadExtra(); }
  if (!EXTRA) return "";
  const pps = backupPPS(), own = owners();
  // only the ones you could actually get (free agents), or your own
  const avail = list.map((x) => { const fid = fxIdByName(x.n, x.t); return { ...x, fid, ow: fid ? own[fid] || null : null }; }).filter((x) => x.fid && (!x.ow || x.ow === S.team));
  if (!avail.length) return "";
  const items = avail.slice(0, 4).map((x) => {
    const ow = x.ow, share = x.c / x.of;
    const left = DAYS.filter((d) => d.d >= fromDay() && d.teams.has(x.t)).length, wk = windowDays("week").filter((d) => d.teams.has(x.t)).length;
    const est = pps * share * (mode === "week" ? wk : left);
    return `<li><b>${esc(x.n)}</b> (${esc(x.t)}) has started ${x.c} of his team's last ${x.of} games${x.streak >= 2 ? `, including the last ${x.streak}` : ""}. ${ow ? "He's on your team." : "<b>He's a free agent.</b>"} If he keeps that share, a rough guess is about <b>${Math.round(est)}</b> points ${mode === "week" ? "this week" : "over the rest of the season"} (using a typical backup's ${fmt(pps, 1)} points a start).</li>`;
  }).join("");
  return `<div class="banner soft offg"><b>Starting goalies this site can't project.</b> They're not in its player list (usually call-ups), so they're not in the list below. Worth a look in Fantrax:<ul>${items}</ul></div>`;
}
function gMult(p, day) { const m = GBM.get(p.id); return (m && day && m.get(day.d)) || 1; }
function rateOn(p, s, day) { return s === "G" ? rateAt(p, s) * gMult(p, day) : rateAt(p, s); }
function gamesW(p, days) { return days.reduce((a, x) => a + (plays(p, x) ? gMult(p, x) : 0), 0); }

/* ---------------- rosters ---------------- */
let OWN0 = null;
function owners() {
  if (S.live.owners) return S.live.owners;
  if (!OWN0) { OWN0 = {}; B.players.forEach((p) => { if (p.own) OWN0[p.id] = p.own; }); }
  return OWN0;
}
// rosters are rebuilt only when Fantrax sends a new ownership list (ROV counts the rebuilds)
let RO = { src: null, extra: null, map: new Map() }, ROV = 0;
function rosterOf(team) {
  const own = owners();
  if (RO.src !== own || RO.extra !== EXTRA) {
    const m = new Map();
    for (const [fid, t] of Object.entries(own)) { if (!m.has(t)) m.set(t, []); m.get(t).push(player(fid)); }
    RO = { src: own, extra: EXTRA, map: m }; ROV++;
  }
  return (RO.map.get(team) || []).slice();
}
function freeAgents() {
  const own = owners();
  return B.players.filter((p) => !own[p.id] && !p.nt && p.gm > 0);
}

/* ---------------- lineups ---------------- */
// best lineup for one night from the players who have a game: 2 C, 4 W, 4 D, 2 G.
// Forwards who can play C or W are placed by a small exact search.
function nightLineup(list, want, day) {
  const F = [], D = [], G = [];
  for (const p of list) {
    const e = elig(p);
    if (e.includes("G")) G.push(p);
    else if (e.includes("C") || e.includes("W")) F.push(p);
    else if (e.includes("D")) D.push(p);
  }
  let total = 0;
  const start = want ? new Map() : null;
  const pick = (arr, s, n) => {
    arr.map((p) => [p, rateOn(p, s, day)]).sort((a, b) => b[1] - a[1]).slice(0, n).forEach(([p, r]) => { total += r; if (start) start.set(p.id, s); });
  };
  pick(D, "D", CAP.D);
  // goalies: every one with a game is in the mix (see goalieNight); `gu` says how often each is really used
  const gn = goalieNight(G, day);
  total += gn.total;
  if (start) for (const id of gn.use.keys()) start.set(id, "G");
  // forwards: dp over (centers used, wingers used)
  const NC = CAP.C + 1, NW = CAP.W + 1;
  let dp = new Array(NC * NW).fill(-1); dp[0] = 0;
  const back = want ? [] : null;
  for (const p of F) {
    const e = elig(p), rc = e.includes("C") ? rateAt(p, "C") : -1, rw = e.includes("W") ? rateAt(p, "W") : -1;
    const nx = dp.slice(), ch = want ? new Array(NC * NW).fill(0) : null;
    for (let c = 0; c < NC; c++) for (let w = 0; w < NW; w++) {
      const v = dp[c * NW + w]; if (v < 0) continue;
      if (rc >= 0 && c + 1 < NC) { const k = (c + 1) * NW + w; if (v + rc > nx[k]) { nx[k] = v + rc; if (ch) ch[k] = 1; } }
      if (rw >= 0 && w + 1 < NW) { const k = c * NW + w + 1; if (v + rw > nx[k]) { nx[k] = v + rw; if (ch) ch[k] = 2; } }
    }
    if (back) back.push(ch);
    dp = nx;
  }
  let bi = 0; for (let k = 1; k < dp.length; k++) if (dp[k] > dp[bi]) bi = k;
  total += Math.max(0, dp[bi]);
  if (want) {
    let c = Math.floor(bi / NW), w = bi % NW;
    for (let i = F.length - 1; i >= 0; i--) {
      const x = back[i][c * NW + w];
      if (x === 1) { start.set(F[i].id, "C"); c--; } else if (x === 2) { start.set(F[i].id, "W"); w--; }
    }
  }
  return { total, start, gu: gn.use };
}
// Goalies aren't picked like skaters. A skater with a game plays, so the lineup is just the best ones. A goalie only
// scores when he starts, and you know who's starting before the lineup locks (a minute before each game), so each
// night you play whichever of your goalies got the net, up to 2. Each goalie with a game starts with chance
// (his share of his team's starts) and scores his points per start when he does; two goalies on the same NHL team
// can't both start. The night's goalie points are the average, over who ends up starting, of the best 2 starters.
// So a 3rd or 4th goalie counts nearly every time he starts: it's rare that 3 of them start on the same night.
// Before 2026-11-12 the 2 goalies with the most points per team game took the spots every night their teams played,
// as if you had to guess: a 4th goalie showed up in the lineup 0 nights and looked like a free drop.
function gStart(p, day) {
  const r = rateOn(p, "G", day);
  if (!(r > 0)) return [0, 0];
  let sh = goalieShare(p) * gMult(p, day);
  const ps = sh > 0 ? Math.min(GCAP, sh) : 1;
  return [ps, r / ps];
}
const GN = new Map();
function goalieNight(G, day) {
  if (!G.length) return GN0;
  let k = "";
  for (const p of G) k += p.id + (GBM.has(p.id) ? "@" + day.d : "") + ",";
  let out = GN.get(k);
  if (out) return out;
  const a = [];
  for (const p of G) { const [ps, v] = gStart(p, day); if (ps > 0) a.push({ p, ps, v }); }
  a.sort((x, y) => y.v - x.v || (x.p.id < y.p.id ? -1 : 1));
  let total = 0;
  const use = new Map();
  for (let i = 0; i < a.length; i++) {
    const g = a[i];
    // chance that fewer than 2 of the better goalies (on other NHL teams) start that night
    let room = 1;
    if (i) {
      const q = new Map();
      for (let j = 0; j < i; j++) if (a[j].p.t !== g.p.t) q.set(a[j].p.t, (q.get(a[j].p.t) || 0) + a[j].ps);
      const dp = new Array(CAP.G).fill(0); dp[0] = 1;
      for (const x of q.values()) { const y = Math.min(1, x); for (let c = CAP.G - 1; c >= 0; c--) dp[c] = dp[c] * (1 - y) + (c ? dp[c - 1] * y : 0); }
      room = dp.reduce((t, x) => t + x, 0);
    }
    const pu = g.ps * room;
    total += pu * g.v;
    use.set(g.p.id, { pu, pts: pu * g.v, ps: g.ps, v: g.v });
  }
  out = { total, use };
  if (GN.size > 200000) GN.clear();
  GN.set(k, out);
  return out;
}
const GN0 = { total: 0, use: new Map() };
// a night's best lineup depends only on who plays that night, so it's cached by that set of players:
// a trade only changes the nights the traded players have games
const NL = new Map();
function nightTotal(on, day) {
  let k = "";
  for (const p of on) k += p.id + (GBM.has(p.id) ? "@" + day.d : "") + ",";
  let v = NL.get(k);
  if (v === undefined) { v = nightLineup(on, false, day).total; if (NL.size > 400000) NL.clear(); NL.set(k, v); }
  return v;
}
// Roster limits, night by night. A team carries 18 players plus 4 IR spots, and only injured or suspended players
// can sit on IR. So on any day, the healthy players who count are the team's best (18 minus any injured players
// beyond the 4 IR spots); the rest would have to be cut. That stops a team with 23 names from getting credit for
// all of them when its injured players come back.
const CAPX = { off: false };
function keepVal(p) { const s = elig(p)[0]; return bestRate(p) - (REPL[s] || 0) / 82; }
// Who a team would cut when it's over the limit: the player whose loss costs its lineup the least, counting who'd
// fill in for him (a 5th winger's nights get covered by other wingers; a 3rd goalie's often can't be). Worked out
// greedily, one cut at a time, only for rosters that are ever over the limit. Cut players go to the end of the order.
const ORD = new Map();
function overLimit(roster, days) {
  const cap = META.roster.max, irs = (META.rules && META.rules.irSlots) || 4;
  for (const day of days) {
    let h = 0, hurtN = 0;
    for (const p of roster) { if (p.ret && day.d < p.ret) hurtN++; else h++; }
    if (h > cap - Math.max(0, hurtN - irs)) return true;
  }
  return false;
}
// each night: what every starter adds over the best bench player who could take his spot (cached by who plays)
const NM = new Map();
function nightMarg(on, day) {
  let k = "";
  for (const p of on) k += p.id + (GBM.has(p.id) ? "@" + day.d : "") + ",";
  let v = NM.get(k);
  if (!v) {
    v = [];
    const nl = nightLineup(on, true, day), bench = on.filter((p) => !nl.start.has(p.id));
    const Gs = nl.gu.size ? on.filter((p) => p.slot === "G") : null;
    for (const p of on) {
      const sl = nl.start.get(p.id); if (!sl) continue;
      // a goalie: the night's goalie points with him minus without him (the others pick up some of his starts)
      if (sl === "G") { v.push([p.id, goalieNight(Gs, day).total - goalieNight(Gs.filter((q) => q !== p), day).total]); continue; }
      let sub = 0;
      for (const q of bench) if (elig(q).includes(sl)) sub = Math.max(sub, rateOn(q, sl, day));
      v.push([p.id, rateOn(p, sl, day) - sub]);
    }
    if (NM.size > 200000) NM.clear();
    NM.set(k, v);
  }
  return v;
}
function marginals(list, days) {
  const L = list.slice().sort((a, b) => (a.id < b.id ? -1 : 1));
  const m = new Map(L.map((p) => [p.id, 0]));
  for (const day of days) {
    const on = L.filter((p) => plays(p, day));
    if (!on.length) continue;
    for (const [id, x] of nightMarg(on, day)) m.set(id, m.get(id) + x);
  }
  return m;
}
// Who gets cut, one at a time: take out the player the lineup misses least, then re-check everyone left, because once
// two spare goalies are gone the last backup is suddenly needed (ranking everyone once, by what each adds alone, cut a
// 3rd and a 4th goalie together and sometimes the 2nd with them). It's worked out on the roster being tested, not the
// team's real one, so a deal that sends away a starter makes his backup worth keeping. Players coming in (a trade or
// a pickup, the `keep` set) are never cut: a team adds someone to play him. Returns keep-priority by id; the first
// player cut ranks lowest, and players who never play in these days rank below everyone.
function cutOrder(list, days, keep) {
  const cap = META.roster.max, irs = (META.rules && META.rules.irSlots) || 4;
  let need = 0;
  for (const day of days) {
    let h = 0, hurtN = 0;
    for (const p of list) { if (p.ret && day.d < p.ret) hurtN++; else h++; }
    need = Math.max(need, h - (cap - Math.max(0, hurtN - irs)));
  }
  const last = days.length ? days[days.length - 1].d : "";
  const out = new Map();
  // goalies and skaters never take each other's lineup spots, so each group's numbers depend only on that group:
  // work them out separately and reuse them (a deal that only moves skaters doesn't redo the goalies, and vice versa)
  let G = [], K = [];
  for (const p of list) { if (p.ret && last && last < p.ret) out.set(p.id, -1000); else (p.slot === "G" ? G : K).push(p); }
  const steps = Math.max(0, Math.min(6, need + 1));
  let mG = groupMarg(G, days), mK = groupMarg(K, days);
  const low = (L, m) => { let lo = null; for (const p of L) { if (keep && keep.has(p.id)) continue; if (!lo || m.get(p.id) < m.get(lo.id) || (m.get(p.id) === m.get(lo.id) && p.id < lo.id)) lo = p; } return lo; };
  for (let k = 0; k < steps; k++) {
    const a = low(G, mG), b = low(K, mK);
    if (!a && !b) break;
    const isG = a && (!b || mG.get(a.id) < mK.get(b.id) || (mG.get(a.id) === mK.get(b.id) && a.id < b.id));
    const lo = isG ? a : b;
    out.set(lo.id, k - 100);
    if (isG) { G = G.filter((p) => p !== lo); if (k + 1 < steps) mG = groupMarg(G, days); }
    else { K = K.filter((p) => p !== lo); if (k + 1 < steps) mK = groupMarg(K, days); }
  }
  for (const p of G) out.set(p.id, mG.get(p.id) ?? 0);
  for (const p of K) out.set(p.id, mK.get(p.id) ?? 0);
  return out;
}
const MGC = new Map();
function groupMarg(L, days) {
  if (!L.length) return new Map();
  const key = L.map((p) => p.id).sort().join(",") + "|" + (days.length ? days[0].d + ":" + days.length : "");
  let m = MGC.get(key);
  if (!m) { m = marginals(L, days); if (MGC.size > 60000) MGC.clear(); MGC.set(key, m); }
  return m;
}
function rosterOrder(roster) {
  const key = roster.map((p) => p.id).sort().join(",");
  let R = ORD.get(key);
  if (R) return R;
  const byKeep = (a, b) => b[1] - a[1] || (a[0].id < b[0].id ? -1 : 1);
  if (!CAPX.off && roster.length > META.roster.max && overLimit(roster, rosDays())) {
    // the roster's own team is whoever owns most of it; anyone else on it is coming in and counts as kept
    const own = owners(), cnt = {};
    for (const p of roster) { const o = own[p.id]; if (o) cnt[o] = (cnt[o] || 0) + 1; }
    const home = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
    const keep = new Set(roster.filter((p) => own[p.id] !== home).map((p) => p.id));
    const co = cutOrder(roster, rosDays(), keep);
    R = roster.map((p) => [p, keep.has(p.id) ? Infinity : co.get(p.id) ?? 0]).sort(byKeep).map((x) => x[0]);
  }
  else R = roster.map((p) => [p, keepVal(p)]).sort(byKeep).map((x) => x[0]);
  if (ORD.size > 20000) ORD.clear();
  ORD.set(key, R);
  return R;
}
function activeOn(R, day) {
  const cap = META.roster.max, irs = (META.rules && META.rules.irSlots) || 4, on = [];
  if (CAPX.off) { for (const p of R) if (plays(p, day)) on.push(p); return on; }
  let hurtN = 0;
  for (const p of R) if (p.ret && day.d < p.ret) hurtN++;
  const room = cap - Math.max(0, hurtN - irs);
  let n = 0;
  for (const p of R) {
    if (p.ret && day.d < p.ret) continue;        // hurt: sits on IR (or takes a spot, counted above) and can't play
    if (++n > room) break;                       // over the limit: the team would have cut him
    if (p.t && day.teams.has(p.t)) on.push(p);
  }
  return on;
}
function rangeValue(roster, days) {
  let v = 0;
  const R = rosterOrder(roster);
  for (const day of days) {
    const on = activeOn(R, day);
    if (on.length) v += nightTotal(on, day);
  }
  return v;
}
// how many nights each player would actually be in the lineup, and the points he'd score in them
function lineupStarts(list, days) {
  return memo("starts|" + list.map((p) => p.id).sort().join(",") + "|" + days.length + "|" + (days[0] ? days[0].d : ""), () => {
    const out = new Map(), R = rosterOrder(list);
    for (const p of list) out.set(p.id, { n: 0, pts: 0, games: 0, cut: 0, by: {} });
    // a goalie's "games" are the games he's expected to start (his team's games times his share), and his nights
    // in the lineup are the starts you'd have a goalie spot for; both are rounded at the end
    for (const day of days) {
      const on = activeOn(R, day);
      for (const p of list) if (plays(p, day)) { const o = out.get(p.id), w = p.slot === "G" ? gStart(p, day)[0] : 1; o.games += w; if (!on.includes(p)) o.cut += w; }
      if (!on.length) continue;
      const nl = nightLineup(on, true, day);
      for (const p of on) {
        const sl = nl.start.get(p.id); if (!sl) continue;
        const o = out.get(p.id), u = sl === "G" ? nl.gu.get(p.id) : null;
        if (u) { o.n += u.pu; o.pts += u.pts; o.by.G = (o.by.G || 0) + u.pu; }
        else { o.n++; o.pts += rateOn(p, sl, day); o.by[sl] = (o.by[sl] || 0) + 1; }
      }
    }
    for (const p of list) if (p.slot === "G") { const o = out.get(p.id); const cr = o.games > 0 ? o.cut / o.games : 0; o.g = true; o.n = Math.round(o.n); o.games = Math.round(o.games); o.cut = Math.round(cr * o.games); if (o.by.G != null) o.by.G = Math.round(o.by.G); }
    return out;
  });
}
// season-shape lineup (who your regular starters are), by rest-of-season points
function fillLineup(list) {
  const slots = { C: [], W: [], D: [], G: [] }, bench = [];
  const sorted = list.slice().sort((a, b) => rosOf(b) - rosOf(a));
  for (const p of sorted) {
    const opts = elig(p).slice().sort((a, b) => (rosAt(p, b) - REPL[b]) - (rosAt(p, a) - REPL[a]));
    const s = opts.find((x) => slots[x] && slots[x].length < CAP[x]);
    if (s) slots[s].push({ p, s }); else bench.push(p);
  }
  for (const open of ["C", "W"]) {
    if (slots[open].length >= CAP[open]) continue;
    const other = open === "C" ? "W" : "C";
    const mover = slots[other].find((x) => elig(x.p).includes(open));
    const filler = bench.find((b) => elig(b).includes(other));
    if (mover && filler) {
      slots[other].splice(slots[other].indexOf(mover), 1); slots[open].push({ p: mover.p, s: open });
      bench.splice(bench.indexOf(filler), 1); slots[other].push({ p: filler, s: other });
    }
  }
  const needs = {};
  for (const s of ["C", "W", "D", "G"]) needs[s] = CAP[s] - slots[s].length;
  return { slots, bench, needs };
}

/* ---------------- pickups ---------------- */
const MEMO = new Map();
function memo(key, fn) { if (!MEMO.has(key)) MEMO.set(key, fn()); return MEMO.get(key); }
function rosterKey(team) { return team + ":" + rosterOf(team).map((p) => p.id).sort().join(","); }
function windowDays(mode) {
  const from = fromDay();
  if (mode === "week") { const p = periodOf(from); return daysIn(from, lastDayOf(p)); }
  return daysIn(from, SEASON_END);
}
// an open roster spot (a player on IR, or fewer than 18 active): the first pickup needs no drop until the
// IR player whose return fills the roster again comes back
function openSpot(roster) {
  const open = META.roster.max - activeCount(roster);
  if (open <= 0) return null;
  const back = roster.filter((p) => onIR(p.id)).map((p) => ({ p, d: hurt(p) ? p.ret : fromDay() })).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  const closer = back[open - 1] || null;
  if (closer && closer.d <= fromDay()) return null;
  return { open, until: closer ? closer.d : null, who: closer ? closer.p : null };
}
// what adding p is worth over these days. With an open spot: free until the IR player is back, then he
// replaces your weakest player (or gets dropped again if he's not better than any of them).
// Every drop candidate is kept as an option (best first), so the card can show what each choice does.
function addGain(roster, p, days, drops, os, bases) {
  if (!os) {
    const opts = drops.map((d) => ({ g: rangeValue(roster.filter((x) => x !== d.p).concat([p]), days) - bases.all, drop: d.p, dc: d.c })).sort((a, b) => b.g - a.g);
    return opts.length ? { ...opts[0], opts } : null;
  }
  const g1 = bases.pre.length ? rangeValue(roster.concat([p]), bases.pre) - bases.preV : 0;
  if (!bases.post.length) return { g: g1, drop: null, dc: 0, free: true, opts: [] };
  const opts = [{ g: g1, drop: p, dc: 0 }].concat(drops.map((d) => ({ g: g1 + rangeValue(roster.filter((x) => x !== d.p).concat([p]), bases.post) - bases.postV, drop: d.p, dc: d.c }))).sort((a, b) => b.g - a.g);
  return { ...opts[0], free: true, opts };
}
function gainBases(roster, days, os, all) {
  if (!os) return { all };
  const pre = days.filter((d) => !os.until || d.d < os.until), post = os.until ? days.filter((d) => d.d >= os.until) : [];
  return { pre, post, preV: pre.length ? rangeValue(roster, pre) : 0, postV: post.length ? rangeValue(roster, post) : 0 };
}
function pickups(team, mode) {
  return memo("adds|" + mode + "|" + S.hor + "|" + rosterKey(team) + "|" + fromDay() + "|" + JSON.stringify(S.gsOv) + "|" + JSON.stringify(S.live.status && rosterOf(team).map((p) => onIR(p.id) ? 1 : 0)), () => {
    const roster = rosterOf(team);
    const rosDays = windowDays("ros");
    const days = windowDays(mode);
    const baseRos = rangeValue(roster, rosDays);
    // drop candidates are always the players who add the least over the rest of the season,
    // so a one-week stream never costs you a regular (players on IR can't be the drop)
    const contrib = roster.map((p) => ({ p, c: baseRos - rangeValue(roster.filter((x) => x !== p), rosDays) })).sort((a, b) => a.c - b.c);
    // never suggest dropping one of your 7 keepers unless only this season counts (2026-11-28: it kept offering
    // Martone, a keeper, as the drop)
    const kept = horW() / Math.max(0.1, horN()) >= 0.5 ? new Map(keepBase(team).keep) : new Map();
    for (const id of Object.keys(NO_DROP)) if (team === S.team) kept.set(id, "you");  // players you said you're keeping
    const drops = contrib.filter((x) => !onIR(x.p.id) && !kept.has(x.p.id)).slice(0, 4);
    const base = mode === "ros" ? baseRos : rangeValue(roster, days);
    const os = openSpot(roster);
    const bases = gainBases(roster, days, os, base), rosBases = mode === "ros" ? bases : gainBases(roster, rosDays, os, baseRos);
    const fa = freeAgents().filter((p) => !kHidden(p)).map((p) => ({ p, e: bestRate(p) * gamesW(p, days) })).filter((x) => x.e > 0);
    const pool = [];
    for (const s of ["C", "W", "D", "G"]) pool.push(...fa.filter((x) => elig(x.p)[0] === s).sort((a, b) => b.e - a.e).slice(0, s === "G" ? 20 : 40));
    // future keepers ride along even when they don't help this season yet (2026-11-25)
    for (const x of fa) if (!pool.includes(x) && ((fkChance(x.p) || 0) >= 0.15 || (x.p.slot !== "G" && keepNow(x.p, team).g1 >= 0.5))) pool.push(x);
    // how much next season counts against this one ("What counts for you"): 4x when building for later
    const kw = mode === "ros" ? horW() / Math.max(0.1, horN()) : 0;
    const out = [];
    for (const { p } of pool) {
      const best = addGain(roster, p, days, drops, os, bases);
      const item = { p, gain: best.g, drop: best.drop, dropC: best.dc, games: gamesIn(p, days), free: !!best.free, opts: best.opts || [] };
      // upside: you can drop him if the breakout doesn't come, so part of a breakout's extra points counts
      const bp = boP(p);
      item.up = mode === "ros" && bp ? 0.25 * bp * META.breakout.uplift * Math.min(1, item.games / 82) : 0;
      // keeper upside: his chance of being keeper-level next season times what that adds over the weakest keeper
      // he'd replace, in next-season points, weighted by how much next season counts for you
      // keeper value: a sure gain if he'd make your keepers today, or his chance of getting there times what that adds
      const kn = kw && p.slot !== "G" ? keepNow(p, team) : null, fk = kw ? fkFit(p, team) : null;
      item.kn = kn && kn.g1 >= 0.5 ? kn : null;
      item.kup = kw ? Math.max(item.kn ? item.kn.g1 : 0, fk ? fk.up : 0) * kw : 0;
      item.up += item.kup;
      out.push(item);
    }
    out.sort((a, b) => b.gain + b.up - (a.gain + a.up));
    if (mode === "week") {  // what the swap does to the rest of your season
      for (const x of out.slice(0, 40)) x.rosDelta = os ? addGain(roster, x.p, rosDays, drops, os, rosBases).g : rangeValue(roster.filter((y) => y !== x.drop).concat([x.p]), rosDays) - baseRos;
    }
    return { list: out, base, contrib: contrib.filter((x) => !onIR(x.p.id) && !kept.has(x.p.id)), days, os, rosDays, baseRos, rosBases, drops };
  });
}

/* ---------------- team shape: where your points come from ---------------- */
const SLOTS = ["C", "W", "D", "G"];
function shapeOf(list, days) {
  const out = { C: 0, W: 0, D: 0, G: 0, total: 0 };
  const R = rosterOrder(list);
  for (const day of days) {
    const on = activeOn(R, day);
    if (!on.length) continue;
    const nl = nightLineup(on, true, day);
    for (const p of on) { const s = nl.start.get(p.id); if (s) { const r = s === "G" ? nl.gu.get(p.id).pts : rateOn(p, s, day); out[s] += r; out.total += r; } }
  }
  return out;
}
function rosDays() { return memo("rosdays|" + fromDay(), () => windowDays("ros")); }
function teamShape(team) { return memo("shape|" + rosterKey(team) + "|" + fromDay() + JSON.stringify(S.gsOv), () => shapeOf(rosterOf(team), rosDays())); }
function leagueShapes() {
  const all = META.teams.map((t) => ({ id: t.id, sh: teamShape(t.id) }));
  const rank = {};
  for (const s of [...SLOTS, "total"]) {
    const sorted = all.slice().sort((a, b) => b.sh[s] - a.sh[s]);
    sorted.forEach((x, i) => { (rank[x.id] = rank[x.id] || {})[s] = i + 1; });
  }
  const avg = {}; for (const s of [...SLOTS, "total"]) avg[s] = all.reduce((a, x) => a + x.sh[s], 0) / all.length;
  return { all, rank, avg };
}

/* ---------------- trades ---------------- */
const onIR = (id) => !!(S.live.status && S.live.status[id] === "INJURED_RESERVE");
function vOf(list) {
  const k = "v|" + (MKT.on ? "m|" : "") + list.map((p) => p.id).sort().join(",");
  return memo(k, () => rangeValue(list, rosDays()));
}
function activeCount(list) { return list.filter((p) => !onIR(p.id)).length; }
// for trades: a player on IR who's back within two weeks (or already healthy) still needs his roster spot
function soonBack(p) { if (!onIR(p.id) || !hurt(p)) return onIR(p.id); const d = new Date(fromDay() + "T12:00:00"); d.setDate(d.getDate() + 14); return p.ret <= d.toISOString().slice(0, 10); }
function tradeCount(list) { return list.filter((p) => !onIR(p.id) || soonBack(p)).length; }
// what a roster looks like after a trade: extra bodies are cut (least useful first), a freed spot takes the team's best free agent
function afterTrade(team, roster, out, inn) {
  const outIds = new Set(out.map((p) => p.id));
  let r = roster.filter((p) => !outIds.has(p.id)).concat(inn);
  const cap = Math.max(META.roster.max, tradeCount(roster));
  const dropped = [];
  let extra = tradeCount(r) - cap;
  while (extra-- > 0) {
    const cands = r.filter((p) => !inn.includes(p) && !onIR(p.id)).sort((a, b) => bestRate(a) * gamesLeft(a, fromDay()) + nextVal(a) - bestRate(b) * gamesLeft(b, fromDay()) - nextVal(b)).slice(0, 4);
    let best = null;
    const w = horW();
    for (const c of cands) { const rr = r.filter((x) => x !== c), v = horN() * vOf(rr) + w * keeperSet(rr).v + (horW2() ? horW2() * keeperSet(rr, 2).v : 0); if (!best || v > best.v) best = { c, v }; }
    if (!best) break;
    r = r.filter((x) => x !== best.c); dropped.push(best.c);
  }
  let added = null;
  if (tradeCount(r) < cap && inn.length < out.length) {
    const fa = faFor(team, roster);
    if (fa) { r = r.concat([fa]); added = fa; }
  }
  return { v: vOf(r), r, dropped, added };
}
// best free agent for a team that has an open spot (computed once per team)
function faFor(team, roster) {
  return memo("fa|" + (MKT.on ? "m|" : "") + roster.map((p) => p.id).sort().join(","), () => {
    const base = vOf(roster);
    const pool = [];
    const ids = new Set(roster.map((p) => p.id)), fa = freeAgents().filter((p) => !ids.has(p.id));
    for (const s of SLOTS) pool.push(...fa.filter((p) => elig(p)[0] === s).sort((a, b) => rosOf(b) - rosOf(a)).slice(0, 4));
    let best = null;
    for (const p of pool) { const g = vOf(roster.concat([p])) - base; if (!best || g > best.g) best = { p, g }; }
    return best && best.g > 0 ? best.p : null;
  });
}
// Every team's roster after the free-agent swaps it could make today (its least useful non-keeper for a better
// free agent, up to three times; each free agent goes to one team). Trades are judged against this, so nobody pays in
// a trade for what the waiver wire gives away (a team carrying 5 goalies doesn't "need" any winger you offer).
function effAll() {
  rosterOf(S.team);
  return memo("eff|" + ROV + "|" + fromDay() + "|" + GS_SIG() + "|" + (LIVE ? LIVE.generated : "") + "|" + [...(S.live.status ? Object.entries(S.live.status).filter(([, v]) => v === "INJURED_RESERVE").map(([k]) => k) : [])].join(), () => {
    const teams = META.teams.map((t) => t.id), eff = {}, swaps = {};
    teams.forEach((t) => { eff[t] = rosterOf(t); swaps[t] = []; });
    const fa = freeAgents(), pool = [];
    for (const s of SLOTS) pool.push(...fa.filter((p) => elig(p)[0] === s && !hurt(p)).sort((a, b) => rosOf(b) - rosOf(a)).slice(0, 6));
    const taken = new Set();
    for (let round = 0; round < 3; round++) {
      const opts = [];
      for (const t of teams) {
        const R = eff[t], v0 = vOf(R), keep = keeperSet(rosterOf(t)).keep;
        const weak = R.filter((p) => !onIR(p.id) && !keep.has(p.id) && !swaps[t].some((x) => x.add === p)).map((p) => ({ p, c: v0 - vOf(R.filter((x) => x !== p)) })).sort((a, b) => a.c - b.c).slice(0, 2);
        let best = null;
        for (const f of pool) { if (taken.has(f.id)) continue; for (const d of weak) { const g = vOf(R.filter((x) => x !== d.p).concat([f])) - v0; if (g > 8 && (!best || g > best.g)) best = { t, f, d: d.p, g }; } }
        if (best) opts.push(best);
      }
      opts.sort((a, b) => b.g - a.g);
      for (const o of opts) { if (taken.has(o.f.id)) continue; taken.add(o.f.id); eff[o.t] = eff[o.t].filter((x) => x !== o.d).concat([o.f]); swaps[o.t].push({ drop: o.d, add: o.f, g: o.g }); }
    }
    return { eff, swaps };
  });
}
function effRoster(team) { return effAll().eff[team].slice(); }
function effShape(team) { return memo("effshape|" + effRoster(team).map((p) => p.id).sort().join(","), () => shapeOf(effRoster(team), rosDays())); }
const isMine = (p) => owners()[p.id] === S.team;
/* ---------------- next season: keepers and 2027 picks ---------------- */
// Keeper league (rulebook): each team keeps 1 C, 2 W, 2 D, 1 G and 1 more skater, then drafts 11 rounds.
// The draft goes worst-to-best by this season's final standings, the same order every round, with a
// lottery among the 5 non-playoff teams for round 1 only. 2027 picks can be traded.
// Next season's value of a player = his points per team game x 82 x an age factor (measured on 11 past
// seasons in this league's scoring), minus waiver level at his position.
const KR = META.rules || { keepers: { C: 1, W: 2, D: 2, G: 1, X: 1 }, draftRounds: 11, lottery: [30, 25, 20, 15, 10], playoffTeams: 7 };
const HOR = {
  now: { n: 1, w: 0.15, w2: 0, label: "This season", tip: "Mostly this season's points. Next season barely counts: for a team going all in now." },
  both: { n: 1, w: 0.5, w2: 0, label: "Both seasons", tip: "This season's points, plus next season's (keepers and 2027 picks) at half weight, because a lot changes in a year." },
  next: { n: 1, w: 1, w2: 0, label: "Next season", tip: "Next season counts as much as this one." },
  later: { n: 0.25, w: 1, w2: 0.75, label: "Build for later", tip: "For building a team that wins in the years ahead: this season's points count a quarter, next season's keepers and picks fully, and the season after at three-quarters. Deals that help now but cost you later are left out." },
};
function horW() { return (HOR[S.hor] || HOR.both).w; }
function horN() { return (HOR[S.hor] || HOR.both).n; }
function horW2() { return (HOR[S.hor] || HOR.both).w2; }
function ageF(p) { return ageFAt(p, p.age || 28); }
// the same one-year age factor at any age (the season after next applies it twice: rougher)
function ageFAt(p, a) {
  const K = META.keeperAge || {};
  if (p.slot === "G") { const g = K.goalie || {}; return a <= 25 ? g["<=25"] ?? 1 : a <= 28 ? g["26-28"] ?? 0.9 : a <= 31 ? g["29-31"] ?? 0.9 : a <= 34 ? g["32-34"] ?? 0.75 : g["35+"] ?? 0.6; }
  const c = K.coef || [0, 0, 1], x = Math.min(37, Math.max(19, a));
  return Math.min(1.1, Math.max(0.6, c[0] * x * x + c[1] * x + c[2]));
}
// next season's points above waiver level if he plays slot s
function nextAt(p, s, yr) {
  const a = p.age || 28, f = yr === 2 ? ageFAt(p, a) * ageFAt(p, a + 1) : ageFAt(p, a);
  const g = s === "G" && p.gs > 0 && goalieShare(p) > 0 ? gShareKeep(p) / goalieShare(p) : 1;
  return rateAt(p, s) * g * 82 * f - (REPL[s] || 0);
}
function nextVal(p) { return p.unknown ? 0 : Math.max(0, ...elig(p).map((s) => nextAt(p, s))); }
// the keeper group a roster would carry into next season: 1 C, 2 W, 2 D, 1 G + 1 extra skater, best total
function keeperSet(list, yr) {
  return memo("k|" + (yr === 2 ? "y2|" : "") + (MKT.on ? "m|" : "") + list.map((p) => p.id).sort().join(","), () => {
    const out = { v: 0, keep: new Map() };
    const gs = list.filter((p) => p.slot === "G").map((p) => ({ p, v: Math.max(0, nextAt(p, "G", yr)) })).sort((a, b) => b.v - a.v);
    if (gs[0]) { out.v += gs[0].v; out.keep.set(gs[0].p.id, "G"); }
    const sk = list.filter((p) => p.slot !== "G" && !p.unknown).map((p) => {
      const e = elig(p), o = { p, C: e.includes("C") ? Math.max(0, nextAt(p, "C", yr)) : -1, W: e.includes("W") ? Math.max(0, nextAt(p, "W", yr)) : -1, D: e.includes("D") ? Math.max(0, nextAt(p, "D", yr)) : -1 };
      o.X = Math.max(o.C, o.W, o.D); return o;
    }).sort((a, b) => b.X - a.X).slice(0, 16);
    const NS = 36, ix = (c, w, d, x) => ((c * 3 + w) * 3 + d) * 2 + x;
    let dp = new Array(NS).fill(-1); dp[0] = 0;
    const back = [];
    for (const o of sk) {
      const nx = dp.slice(), ch = new Array(NS).fill(null);
      for (let c = 0; c < 2; c++) for (let w = 0; w < 3; w++) for (let d = 0; d < 3; d++) for (let x = 0; x < 2; x++) {
        const k0 = ix(c, w, d, x), v = dp[k0]; if (v < 0) continue;
        const put = (s, k) => { if (o[s] >= 0 && v + o[s] > nx[k]) { nx[k] = v + o[s]; ch[k] = [s, k0]; } };
        if (c < 1) put("C", ix(c + 1, w, d, x));
        if (w < 2) put("W", ix(c, w + 1, d, x));
        if (d < 2) put("D", ix(c, w, d + 1, x));
        if (x < 1) put("X", ix(c, w, d, x + 1));
      }
      back.push(ch); dp = nx;
    }
    let bk = 0; for (let k = 1; k < NS; k++) if (dp[k] > dp[bk]) bk = k;
    out.v += Math.max(0, dp[bk]);
    for (let i = sk.length - 1, k = bk; i >= 0; i--) { const c = back[i][k]; if (c) { out.keep.set(sk[i].p.id, c[0]); k = c[1]; } }
    return out;
  });
}
function keeperOf(p, team) { return keeperSet(rosterOf(team)).keep.get(p.id) || null; }

// 2027 picks (Fantrax getDraftPicks): who holds each one, and what it's worth
let PICKS = null;      // [{ k, y, r, orig, own }]
let PTS_FOR = {}, PTS_SIG = "";      // points so far this season, from the standings
let GSS = { o: null, s: "" };
function GS_SIG() { if (GSS.o !== S.gsOv) GSS = { o: S.gsOv, s: JSON.stringify(S.gsOv) }; return GSS.s; }
function picksOf(team) { return (PICKS || []).filter((x) => x.own === team).sort((a, b) => a.r - b.r || (a.orig < b.orig ? -1 : 1)); }
function pickByKey(k) { return (PICKS || []).find((x) => x.k === k) || null; }
function pickSig() { return PICKS ? PICKS.map((x) => x.k + ">" + x.own).join(",") : ""; }
function fracLeft() { return Math.max(0.02, rosDays().length / DAYS.length); }
function curveV(n) { const c = META.pickCurve || { A: 98.5, b: 0.0083, c: -30.4 }; return Math.max(0, c.A * Math.exp(-c.b * n) + c.c); }
// where each team's picks are likely to land: 4,000 simulated final standings, then the rulebook's order
function slotDist() {
  rosterOf(S.team);
  return memo("slots|" + ROV + "|" + fromDay() + "|" + PTS_SIG + "|" + GS_SIG(), () => {
    const T = META.teams.map((t) => ({ id: t.id, m: teamShape(t.id).total + (PTS_FOR[t.id] || 0) }));
    const n = T.length, np = n - (KR.playoffTeams || 7), lot = KR.lottery || [30, 25, 20, 15, 10], N = 4000, f = Math.sqrt(fracLeft());
    const r1 = {}, rest = {};
    T.forEach((x) => { r1[x.id] = new Array(n).fill(0); rest[x.id] = new Array(n).fill(0); x.sd = 0.07 * x.m * f + 15; });
    let seed = 20260929;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const gauss = () => { let u = 0; while (!u) u = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd()); };
    for (let s = 0; s < N; s++) {
      const sim = T.map((x) => ({ id: x.id, v: x.m + gauss() * x.sd })).sort((a, b) => a.v - b.v);   // worst first
      sim.forEach((x, i) => rest[x.id][i]++);
      const pool = sim.slice(0, np).map((x, i) => ({ id: x.id, w: lot[i] || 1 }));
      for (let slot = 0; pool.length; slot++) {
        let u = rnd() * pool.reduce((a, b) => a + b.w, 0), j = 0;
        while (j < pool.length - 1 && (u -= pool[j].w) > 0) j++;
        r1[pool[j].id][slot]++; pool.splice(j, 1);
      }
      for (let i = np; i < n; i++) r1[sim[i].id][i]++;
    }
    for (const id in r1) { r1[id] = r1[id].map((c) => c / N); rest[id] = rest[id].map((c) => c / N); }
    return { r1, rest, pv: new Map() };
  });
}
function pickDist(pk) { const d = slotDist(); return (pk.r === 1 ? d.r1 : d.rest)[pk.orig] || null; }
// each team's chance to make the playoffs, from the same simulated standings that place the picks
function playoffOdds(team) {
  const r = slotDist().rest[team]; if (!r) return 0.5;
  const np = KR.playoffTeams || 7; let p = 0;
  for (let i = r.length - np; i < r.length; i++) p += r[i];
  return Math.max(0, Math.min(1, p));
}
// How another team weighs this season against next (2026-11-17). A team in the race plays for now; a team out of
// it plays for next year. Before, every other team was judged as a contender (this season + half of next), so the
// site kept offering a last-place team a 32-year-old for its top-5 pick. A sure playoff team: this season x1, next
// x0.5 (as before). A team with no chance: this season x0.15, next x1.
function teamW(team) { const p = playoffOdds(team); return { now: 0.15 + 0.85 * p, next: 0.5 + 0.5 * (1 - p), p }; }
function pickValue(pk) {
  const d = slotDist();
  if (!d.pv.has(pk.k)) {
    const P = pickDist(pk);
    let v = 0;
    if (P) P.forEach((q, s) => (v += q * curveV((pk.r - 1) * 12 + s + 1))); else v = curveV((pk.r - 1) * 12 + 6.5);
    d.pv.set(pk.k, v);
  }
  return d.pv.get(pk.k);
}
function pickSpot(pk) { const P = pickDist(pk); return P ? P.reduce((a, q, s) => a + q * (s + 1), 0) : 6.5; }
function pickName(pk, short) {
  const at = Math.round((pk.r - 1) * 12 + pickSpot(pk));
  if (short) return `R${pk.r} · ~#${at}`;
  return `2027 round ${pk.r}${pk.orig !== pk.own ? ` (${tshort(pk.orig)}'s)` : ""}`;
}
// a team can only use 11 picks (18 players minus 7 keepers), so extra picks only count if they beat the worst
function picksTotal(list) { const v = list.map(pickValue).sort((a, b) => b - a); let t = 0; for (let i = 0; i < Math.min(v.length, KR.draftRounds || 11); i++) t += v[i]; return t; }

// how the other manager is likely to see a deal: name value, with stars worth more than the sum of lesser players.
// The analysts' view of each player in this league's scoring above waiver level (what's left of this season,
// plus half of next season's, since it's a keeper league), to the power 1.5. Picks count half their value.
function mvalBase(p) {
  const x = p.mk != null && !p.rk ? p.mk : p.pts, r = REPL[p.slot] || 0;
  const now = Math.max(0, (x || 0) - r) * fracLeft();
  const nx = p.gm > 0 ? Math.max(0, ((x || 0) / p.gm) * 82 * ageF(p) - r) : 0;
  return now + 0.5 * nx;
}
function mval(p) { return Math.pow(mvalBase(p), 1.5); }
function mvalPick(pk) { return Math.pow(0.5 * pickValue(pk), 1.5); }
function nameSum(ps, pk) { return ps.reduce((t, p) => t + mval(p), 0) + (pk || []).reduce((t, k) => t + mvalPick(k), 0); }
function nameRatio(give, get, pg, pr) { // what they receive over what they send
  const a = nameSum(give, pg), b = nameSum(get, pr);
  return b > 0 ? a / b : a > 0 ? 9 : 1;
}
// one trade, both teams: this season (night-by-night lineups) + next season (keeper groups and picks)
function evalTrade(me, them, give, get, pg, pr) {
  pg = pg || []; pr = pr || [];
  const A = effRoster(me), Bt = effRoster(them);
  const a = afterTrade(me, A, give, get), b = afterTrade(them, Bt, get, give);
  const nowMe = a.v - vOf(A), nowThem = b.v - vOf(Bt);
  const kMe = keeperSet(a.r).v - keeperSet(A).v, kThem = keeperSet(b.r).v - keeperSet(Bt).v;
  let pMe = 0, pThem = 0;
  if (pg.length || pr.length) {
    const PA = picksOf(me), PB = picksOf(them);
    pMe = picksTotal(PA.filter((x) => !pg.includes(x)).concat(pr)) - picksTotal(PA);
    pThem = picksTotal(PB.filter((x) => !pr.includes(x)).concat(pg)) - picksTotal(PB);
  }
  const w = horW(), wn = horN(), w2 = horW2();
  // the season after (keepers with two years of aging): only when building for later
  const k2Me = w2 ? keeperSet(a.r, 2).v - keeperSet(A, 2).v : 0, k2Them = keeperSet(b.r, 2).v - keeperSet(Bt, 2).v;
  // the other team weighs this season and next by its own playoff chances (teamW), whatever horizon you picked, and
  // counts its keepers' value the season after at half of next season's weight (a keeper league: youth lasts)
  const tw = teamW(them), totThem = tw.now * nowThem + tw.next * (kThem + pThem + 0.5 * k2Them);
  return { me: wn * nowMe + w * (kMe + pMe) + w2 * k2Me, them: totThem, nowMe, nowThem, nxMe: kMe + pMe, nxThem: kThem + pThem, kMe, kThem, pMe, pThem, k2Me, k2Them, a, b };
}
function tradeView(me, them, give, get, pg, pr) { return { ...evalTrade(me, them, give, get, pg, pr), ratio: lookRatio(give, get, pg, pr, them) }; }
function mkDeal(team, give, get, pg, pr, r, ratio) {
  return { team, give, get, pg: pg || [], pr: pr || [], ratio, me: r.me, them: r.them, nowMe: r.nowMe, nowThem: r.nowThem, nxMe: r.nxMe, nxThem: r.nxThem, kMe: r.kMe, kThem: r.kThem, pMe: r.pMe, pThem: r.pThem, k2Me: r.k2Me, k2Them: r.k2Them, a: r.a, b: r.b, dropMe: r.a.dropped, addMe: r.a.added, dropThem: r.b.dropped, addThem: r.b.added };
}
// the commissioner test, one way: the other team must get at least 80% of what it sends by name value.
// You may sell below market (the card says so); suggestions never ask them to overpay.
const FAIR = 0.8;
function dealKey(d) { return d.team + "|" + d.give.map((p) => p.id).sort() + "|" + d.get.map((p) => p.id).sort() + "|" + d.pg.map((k) => k.k).sort() + "|" + d.pr.map((k) => k.k).sort(); }
function tick() { return new Promise((r) => setTimeout(r, 0)); }
// search: one-for-one, two-for-one, one-for-two, and deals with 2027 picks, with every other team
function tradeSearch(me, onProgress) {
  const key = "deals|" + S.hor + "|" + rosterKey(me) + "|" + META.teams.map((t) => rosterKey(t.id)).join(";") + JSON.stringify(S.gsOv) + fromDay() + pickSig();
  if (MEMO.has(key)) return Promise.resolve(MEMO.get(key));
  const A = effRoster(me), vA = vOf(A);
  const others = META.teams.filter((t) => t.id !== me);
  const found = [];
  const contrib = (list, v0) => list.filter((p) => !onIR(p.id)).map((p) => ({ p, c: v0 - vOf(list.filter((x) => x !== p)) })).sort((a, b) => a.c - b.c);
  const myC = contrib(A, vA);
  const myWorst = myC[0] && myC[0].p;
  const myPicks = picksOf(me).slice().sort((a, b) => pickValue(b) - pickValue(a));
  let i = 0;
  return new Promise((resolve) => {
    const step = () => {
      const T = others[i];
      if (!T) {
        for (const d of found) d.likely = d.them >= 0 && d.ratio >= 1.0;
        MEMO.set(key, found);
        resolve(found);
        return;
      }
      if (onProgress) onProgress(i, others.length, T);
      const Bt = effRoster(T.id), vB = vOf(Bt);
      const thC = contrib(Bt, vB);
      const thWorst = thC[0] && thC[0].p;
      const w = horW();
      // their players who'd help me, and my players who'd help them (this season and as keepers)
      const targets = Bt.filter((q) => !onIR(q.id) && owners()[q.id] === T.id).sort((a, b) => horN() * rosOf(b) + w * nextVal(b) - horN() * rosOf(a) - w * nextVal(a)).slice(0, 12)
        .map((q) => ({ q, g: evalTrade(me, T.id, myWorst ? [myWorst] : [], [q]).me })).filter((x) => x.g > 3).sort((a, b) => b.g - a.g).slice(0, 6).map((x) => x.q);
      const offers = A.filter((p) => !onIR(p.id) && isMine(p))
        .map((p) => ({ p, g: evalTrade(me, T.id, [p], thWorst ? [thWorst] : []).them })).filter((x) => x.g > 3).sort((a, b) => b.g - a.g).slice(0, 7).map((x) => x.p);
      const theirPicks = picksOf(T.id).slice().sort((a, b) => pickValue(b) - pickValue(a)).slice(0, 4);
      const tryDeal = (give, get, pg, pr) => {
        const ratio = lookRatio(give, get, pg, pr, T.id);
        if (ratio < FAIR || ratio > 2.2) return;   // they'd be overpaying, or you'd be giving far too much
        const r = evalTrade(me, T.id, give, get, pg, pr);
        if (r.me > 3) found.push(mkDeal(T.id, give, get, pg, pr, r, ratio));
      };
      for (const p of offers) for (const q of targets) tryDeal([p], [q]);
      const o5 = offers.slice(0, 5), t4 = targets.slice(0, 4), t5 = targets.slice(0, 5), o4 = offers.slice(0, 4);
      for (let x = 0; x < o5.length; x++) for (let y = x + 1; y < o5.length; y++) for (const q of t4) tryDeal([o5[x], o5[y]], [q]);
      for (const p of o4) for (let x = 0; x < t5.length; x++) for (let y = x + 1; y < t5.length; y++) tryDeal([p], [t5[x], t5[y]]);
      // picks: sell a player for a pick, buy with a pick, or add a pick to even a swap
      for (const p of o5) for (const k of theirPicks) tryDeal([p], [], [], [k]);
      for (const q of t4) for (const k of myPicks.slice(0, 5)) tryDeal([], [q], [k], []);
      for (const p of o4) for (const q of t4) for (const k of myPicks.slice(0, 3)) tryDeal([p], [q], [k], []);
      for (const p of o4) for (const q of t4) for (const k of theirPicks.slice(0, 3)) tryDeal([p], [q], [], [k]);
      i++;
      setTimeout(step, 0);
    };
    setTimeout(step, 0);
  });
}
// plain-English reasons: which parts of each lineup get better or worse
// the same pool of deals, sorted for different goals
const TMODES = {
  both: { label: "Best for both", tip: "Deals that help both teams the most. The easiest ones to get done." },
  me: { label: "Best for me", tip: "The biggest boost for you that still looks fair enough to propose." },
  yes: { label: "Easiest yes", tip: "Deals they're most likely to accept: they gain by our numbers and in name value." },
  weak: { label: "Fix weak spot", tip: "Deals that bring in a player at your weakest position." },
};
function weakestSlot(team) { const r = leagueShapes().rank[team] || {}; return SLOTS.slice().sort((a, b) => (r[b] || 0) - (r[a] || 0))[0]; }
// building for later: leave out deals that cost you next season and the season after combined
function laterOK(d) { return !horW2() || (d.nxMe || 0) + (d.k2Me || 0) >= -3; }
function nAssets(d) { return d.give.length + d.get.length + (d.pg || []).length + (d.pr || []).length; }
function pickDeals(all, mode, teamF, limit, exempt) {
  const weak = weakestSlot(S.team);
  let L = all.filter((d) => d.me >= 5 && (!teamF || teamF === "ALL" || d.team === teamF) && laterOK(d));
  const extra = (d) => 4 * (nAssets(d) - 2);
  if (mode === "both") { L = L.filter((d) => d.them >= 3 && d.ratio >= 0.9); L.sort((a, b) => Math.min(b.me, b.them) - extra(b) - (Math.min(a.me, a.them) - extra(a))); }
  else if (mode === "yes") { L = L.filter((d) => d.them >= 3 && d.ratio >= 1.0); const y = (d) => Math.min(d.them, 60) + 60 * Math.min(d.ratio - 1, 0.5) + 0.2 * d.me - extra(d); L.sort((a, b) => y(b) - y(a)); }
  else if (mode === "weak") { L = L.filter((d) => d.them >= -15 && d.ratio >= FAIR && d.get.some((p) => elig(p).includes(weak))); L.sort((a, b) => b.me - extra(b) - (a.me - extra(a))); }
  else { L = L.filter((d) => d.them >= -15 && d.ratio >= FAIR); L.sort((a, b) => b.me - extra(b) + (b.likely ? 8 : 0) - (a.me - extra(a) + (a.likely ? 8 : 0))); }
  const perTeam = {}, perPl = {}, out = [], seen = new Set();
  for (const d of L) {
    const ids = d.give.concat(d.get).map((p) => p.id).concat((d.pg || []).concat(d.pr || []).map((k) => k.k));
    const dk = dealKey(d); if (seen.has(dk)) continue;
    if (!teamF || teamF === "ALL") { if ((perTeam[d.team] || 0) >= 2) continue; }
    if (ids.some((id) => id !== exempt && (perPl[id] || 0) >= 2)) continue;
    seen.add(dk); perTeam[d.team] = (perTeam[d.team] || 0) + 1; ids.forEach((id) => (perPl[id] = (perPl[id] || 0) + 1));
    out.push(d);
    if (out.length >= (limit || 10)) break;
  }
  return out;
}
function tradeReasons(me, them, d) {
  const days = rosDays();
  const s0 = effShape(me), s1 = shapeOf(d.a ? d.a.r : afterTrade(me, effRoster(me), d.give, d.get).r, days);
  const t0 = effShape(them), t1 = shapeOf(d.b ? d.b.r : afterTrade(them, effRoster(them), d.get, d.give).r, days);
  const word = { C: "centers", W: "wingers", D: "defensemen", G: "goalies" };
  const lines = (a, b, who) => SLOTS.map((s) => [s, b[s] - a[s]]).filter(([, x]) => Math.abs(x) >= 6).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))
    .map(([s, x]) => `${who} ${word[s]} ${x > 0 ? "get better" : "get worse"} this season (${sgn(x)})`);
  const dm = SLOTS.map((s) => [s, s1[s] - s0[s]]), dt = SLOTS.map((s) => [s, t1[s] - t0[s]]);
  const up = dm.filter(([, x]) => x >= 6).sort((a, b) => b[1] - a[1])[0], down = dm.filter(([, x]) => x <= -6).sort((a, b) => a[1] - b[1])[0];
  const tup = dt.filter(([, x]) => x >= 6).sort((a, b) => b[1] - a[1])[0];
  let lead = "";
  if (up && down) lead = `You turn depth at ${word[down[0]]} into help at ${word[up[0]]}.`;
  else if (up) lead = `Your ${word[up[0]]} get better without hurting anything else much.`;
  else if ((d.nxMe || 0) + (d.k2Me || 0) >= 6 && (d.nowMe || 0) < 0) lead = horW2() ? "You give up a little this season for more in the seasons ahead." : "You give up a little this season for more next season.";
  if (tup) lead += ` They get help at ${word[tup[0]]}, which is why they might say yes.`;
  return { me: lines(s0, s1, "Your"), them: lines(t0, t1, "Their"), lead: lead.trim() };
}
// who enters and leaves each keeper group (next season)
function keeperMoves(me, them, d) {
  const out = [];
  const A = effRoster(me), Bt = effRoster(them);
  const a = d.a ? d.a.r : afterTrade(me, A, d.give, d.get).r, b = d.b ? d.b.r : afterTrade(them, Bt, d.get, d.give).r;
  const diff = (k0, k1, who) => {
    const inn = [...k1.keys()].filter((id) => !k0.has(id)).map(player), outp = [...k0.keys()].filter((id) => !k1.has(id)).map(player);
    if (inn.length || outp.length) out.push(`${who} keepers next season: ${inn.length ? `${inn.map((p) => p.n).join(", ")} in` : ""}${inn.length && outp.length ? ", " : ""}${outp.length ? `${outp.map((p) => p.n).join(", ")} out` : ""}.`);
  };
  diff(keeperSet(A).keep, keeperSet(a).keep, "Your");
  diff(keeperSet(Bt).keep, keeperSet(b).keep, "Their");
  return out;
}

/* ---------------- status strip ---------------- */
function renderStrip() {
  const el = $("#clock");
  const t = todayET(), p = periodOf(fromDay());
  const opp = opponentOf(S.team, p.n);
  let main;
  if (t < SEASON_START) {
    const days = Math.round((new Date(SEASON_START + "T12:00:00") - new Date(t + "T12:00:00")) / 864e5);
    main = `<span class="big">Season starts in ${days} day${days === 1 ? "" : "s"}</span><span class="small">${esc(dLabel(SEASON_START))}${opp ? ` · week 1 vs <b>${esc(tname(opp))}</b>` : ""}</span>`;
  } else if (t > SEASON_END) {
    main = `<span class="big">Season over</span>`;
  } else {
    main = `<span class="big">${isPlayoffs(p.n) ? "Playoffs · " : ""}Week ${p.n}</span><span class="small">${esc(dLabel(p.s, { month: "short", day: "numeric" }))} to ${esc(dLabel(lastDayOf(p), { month: "short", day: "numeric" }))}${opp ? ` · vs <b>${esc(tname(opp))}</b>` : ""}</span>`;
  }
  const L = S.live;
  let cls = "live", txt;
  if (L.err && !L.at) { cls += " err"; txt = "Can't reach Fantrax"; }
  else if (L.err) { cls += " err"; txt = `Fantrax slow · ${agoText(L.at)}`; }
  else if (L.at) { cls += " ok"; txt = `${L.src === "refresh" ? "Rosters from Fantrax" : "Rosters live"} · ${agoText(L.at)}${LIVE && LIVE.generated ? ` · ${LIVE.started ? "stats and injuries" : "injuries"} ${agoText(Date.parse(LIVE.injAt || LIVE.generated))}` : ""}`; }
  else { cls += " busy"; txt = "Connecting…"; }
  el.innerHTML = `<div class="main">${main}</div><div class="mine"><button class="${cls}" id="liveBtn" title="Check Fantrax now">${txt}</button></div>`;
  $("#liveBtn").onclick = () => { loadLive(); sync(true); };
}

/* ---------------- my team ---------------- */
function renderTeam() {
  const el = $("#tab-team");
  const roster = rosterOf(S.team);
  const from = fromDay(), per = periodOf(from);
  const wk = daysIn(from, lastDayOf(per));
  const opp = opponentOf(S.team, per.n);
  const myWk = rangeValue(roster, wk);
  const oppWk = opp ? rangeValue(rosterOf(opp), wk) : null;
  const started = todayET() > per.s;
  const LSH = leagueShapes();
  const rk = LSH.rank[S.team] || {};
  const mine = LSH.all.find((x) => x.id === S.team).sh;
  const lu = fillLineup(roster);
  const games = roster.reduce((a, p) => a + gamesIn(p, wk), 0), oppGames = opp ? rosterOf(opp).reduce((a, p) => a + gamesIn(p, wk), 0) : 0;
  const word = { C: "centers", W: "wingers", D: "defensemen", G: "goalies" };
  const weak = SLOTS.slice().sort((a, b) => rk[b] - rk[a]).filter((s) => rk[s] >= 7).slice(0, 2);
  const strong = SLOTS.filter((s) => rk[s] <= 4);
  const inj = roster.filter((p) => hurt(p) && !dtd(p));

  // the next night any of your players has a game
  const night = DAYS.find((x) => x.d >= todayET() && roster.some((p) => plays(p, x)));
  let lineupHTML = "";
  if (night) {
    const on = roster.filter((p) => plays(p, night));
    const nl = nightLineup(on, true, night);
    const bySlot = { C: [], W: [], D: [], G: [] };
    for (const p of on) { const s = nl.start.get(p.id); if (s) bySlot[s].push(p); }
    bySlot.G.sort((a, b) => nl.gu.get(b.id).v - nl.gu.get(a.id).v);
    const sit = on.filter((p) => !nl.start.has(p.id));
    const hurtOut = roster.filter((p) => !plays(p, night) && night.teams.has(p.t) && p.ret && night.d < p.ret);
    const off = roster.filter((p) => !plays(p, night) && !hurtOut.includes(p));
    // goalies: everyone with a game is listed, best first; you play the ones who are confirmed to start
    const goalLine = () => { const L = bySlot.G; return `<div class="lgrp"><div class="lh">${POSNAME.G}<small>${L.length} with a game · up to ${CAP.G} can play</small></div>${L.map((p, i) => { const u = nl.gu.get(p.id); return `<button class="lp gl" data-open="${esc(p.id)}">${face(p)}<span>${esc(p.n)}<small>if he starts (${Math.round(100 * u.ps)}% chance): about ${fmt(u.v, 1)} pts${L.length > CAP.G && i >= CAP.G ? `, and only if fewer than ${CAP.G} above him start` : ""}</small></span><b class="num">${fmt(u.pts, 1)}</b></button>`; }).join("")}${!L.length ? `<div class="lp empty"><span>None of your goalies' teams play this night</span></div>` : ""}</div>`; };
    const slotLine = (s) => { if (s === "G") return goalLine(); const n = CAP[s] - bySlot[s].length; return `<div class="lgrp"><div class="lh">${POSNAME[s]}<small>${bySlot[s].length} of ${CAP[s]}${n ? ` · ${n} empty` : ""}</small></div>${bySlot[s].map((p) => `<button class="lp" data-open="${esc(p.id)}">${face(p)}<span>${esc(p.n)}${s !== p.slot ? `<small>put him in a ${s} spot</small>` : ""}${dtd(p) ? `<small class="bad">day-to-day: make sure he's playing</small>` : ""}</span><b class="num">${fmt(rateOn(p, s, night), 1)}</b></button>`).join("")}${!bySlot[s].length ? `<div class="lp empty"><span>None of your ${POSPL[s]} play this night</span></div>` : ""}</div>`; };
    const empties = SLOTS.reduce((a, s) => a + Math.max(0, CAP[s] - bySlot[s].length), 0);
    lineupHTML = `<div class="tonight" id="tonight">
      <div class="th2"><div><div class="k">Set your lineup for</div><div class="d">${esc(dLabel(night.d, { weekday: "long", month: "short", day: "numeric" }))}</div></div><div class="tp"><b class="num">${fmt(nl.total, 1)}</b><small>expected pts</small></div></div>
      <p class="note">In Fantrax, put these players in your starting spots. Numbers are expected points that night (for a goalie, that already counts the chance he sits).</p>
      <div class="lgrid">${SLOTS.map(slotLine).join("")}</div>
      <div class="benchline">${sit.length ? `<div><b>Bench these (they play, but your starters are better):</b> ${sit.map((p) => esc(p.n)).join(", ")}</div>` : ""}${hurtOut.length ? `<div class="bad"><b>Hurt, leave out:</b> ${hurtOut.map((p) => `${esc(p.n)} (${esc(backWhen(p))})`).join(", ")}</div>` : ""}${off.length ? `<div><b>No game this night:</b> ${off.map((p) => esc(p.n)).join(", ")}</div>` : ""}${empties >= 3 ? `<div>${empties} starting spots are empty that night. A free agent who plays then is free points: see <button class="linkbtn" data-tab="adds">Pickups → This week</button>.</div>` : ""}</div>
      <p class="note">Goalies only score if they actually start, and you can find out before your lineup locks (a minute before each game). Starters are usually confirmed the morning of the game: check <a href="https://www.dailyfaceoff.com/starting-goalies/" target="_blank" rel="noopener">Daily Faceoff's starting goalies</a>, play the ones who are starting (the higher ones on this list if more than ${CAP.G} are) and bench the ones who are sitting.</p>
    </div>`;
  }

  // to-do list (the trade line fills in when the search finishes)
  const todo = [];
  if (night) todo.push(`<li><b>Set your lineup for ${esc(dLabel(night.d, { weekday: "long" }))}.</b> It's worked out for you below. Do it again each game day: only players with a game can score. <button class="linkbtn" data-scroll="tonight">Show me</button></li>`);
  todo.push(`<li id="todoTrade"><b>Trade for help at ${esc(weak.length ? word[weak[0]] : "your weakest spot")}.</b> <span class="note">Looking for fair deals…</span></li>`);
  // best pickup whose drop isn't a player the analysts rate much higher (shop those in trades instead); each pickup's
  // drop options are checked, not just its best one
  const okOpts = (x) => (x.opts && x.opts.length ? x.opts : [{ g: x.gain, drop: x.drop }]).filter((z) => !(z.drop && z.drop !== x.p && analystsBacked(z.drop)));
  const addPick = pickups(S.team, "ros").list.map((x) => { const ok = okOpts(x); return ok.length ? { ...x, drop: ok[0].drop, gain: ok[0].g, alt: ok[1] && ok[1].drop !== x.p && ok[1].g >= 5 ? ok[1] : null } : null; })
    .filter((x) => x && x.gain >= 5).sort((a, b) => b.gain + b.up - (a.gain + a.up))[0];
  const os = pickups(S.team, "ros").os;
  if (addPick && addPick.free) {
    const back = os && os.until ? ` until he's back around ${esc(dLabel(os.until, { month: "short", day: "numeric" }))}` : "";
    const then = addPick.drop && addPick.drop !== addPick.p ? ` When he's back, drop ${esc(addPick.drop.n)}.` : addPick.drop === addPick.p ? ` When he's back, drop ${esc(addPick.p.n)} again.` : "";
    todo.push(`<li><b>Pick up ${esc(addPick.p.n)}</b> (${esc(addPick.p.t)}). ${os && os.who ? `${esc(os.who.n)} is on IR, so you` : "You"} have an open roster spot and don't need to drop anyone${back}.${then} About ${sgn(addPick.gain)} points for the rest of the season.${addPick.kn ? ` He'd also be one of your 7 keepers right now.` : ""} <button class="linkbtn" data-tab="adds">All pickups</button></li>`);
  } else if (addPick) {
    todo.push(`<li><b>Pick up ${esc(addPick.p.n)}</b> (${esc(addPick.p.t)}) and drop ${esc(addPick.drop.n)}: about ${sgn(addPick.gain)} points for the rest of the season.${addPick.alt ? ` Dropping ${esc(addPick.alt.drop.n)} instead: ${sgn(addPick.alt.g)}.` : ""}${addPick.kn ? ` He'd also be one of your 7 keepers right now (about ${fmt(addPick.kn.g1)} more next season than ${addPick.kn.out ? esc(addPick.kn.out.n) : "your current group"}).` : (addPick.kup || 0) >= 3 && fkChance(addPick.p) != null ? ` He's also a future keeper: a ${Math.round(100 * fkChance(addPick.p))}% chance he's keeper-level next season.` : ""} <button class="linkbtn" data-tab="adds">All pickups</button></li>`);
  }
  const stash = breakouts(S.team)[0];
  if (stash && stash.b >= 0.22) todo.push(`<li><b>Keep an eye on ${esc(stash.p.n)}</b> (${esc(stash.p.t)}): the best ${isVet(stash.p) ? "big-year" : "breakout"} bet on waivers, a ${Math.round(100 * stash.b)}% chance he beats his projection by 30% or more and ends up worth a roster spot (${Math.round(100 * stash.p.bo[1])}% is typical for a player projected like him). Worth a bench spot if you have a weak one. <button class="linkbtn" data-bo="1">Breakout list</button></li>`);
  // keepers from waivers (2026-11-28): a free agent who'd make your 7 keepers today, and the best one to stash who
  // could get there by next season and beat one of yours. No trade targets: Bort wants pickups, not trades.
  // "New" for 3 days after a player is first flagged in this browser.
  {
    const fks = futureKeepers(); S.fkSeen = fkSeen(fks);
    const own = owners();
    const kn = keepNowList(S.team).filter((x) => x.k.g1 >= 3 && !(addPick && addPick.p === x.p))[0];
    if (kn) todo.push(`<li><b>Pick up ${esc(kn.p.n)} to keep</b> (${esc(kn.p.t)}${kn.p.age ? `, ${kn.p.age}` : ""}): he'd be one of your 7 keepers right now, about ${fmt(kn.k.g1)} more next season than ${kn.k.out ? esc(kn.k.out.n) : "your current group"}. <button class="linkbtn" data-fk="1">Keepers on waivers</button></li>`);
    const why1 = (p) => { const w = fkWhy(p).slice(0, 2); return w.length ? ` (${esc(w.join(", "))})` : ""; };
    const fa = fks.filter((x) => !own[x.p.id] && !kHidden(x.p) && x.c >= FKM.flag && !(addPick && addPick.p === x.p) && !(kn && kn.p === x.p)).map((x) => ({ ...x, f: fkFit(x.p, S.team) })).filter((x) => x.f && x.f.gain > 5).sort((a, b) => b.f.up - a.f.up)[0];
    if (fa) todo.push(`<li><b>${fkNew(S.fkSeen[fa.p.id]) ? "New: " : ""}Stash ${esc(fa.p.n)}</b> (${esc(fa.p.t)}${fa.p.age ? `, ${fa.p.age}` : ""}), a free agent with a <b>${Math.round(100 * fa.c)}%</b> chance of being keeper-level next season${why1(fa.p)}.${fa.f.worst ? ` If he gets there he'd beat ${esc(fa.f.worst.q.n)} as your ${FKW[fa.f.worst.s]} keeper.` : ""} <button class="linkbtn" data-fk="1">Keepers on waivers</button></li>`);
  }
  const chip = roster.filter(analystsBacked).sort((a, b) => mval(b) - mval(a))[0];
  if (chip) todo.push(`<li><b>Shop ${esc(chip.n)} in trades.</b> The experts rank him ${ordinal(chip.mr)} among ${POSPL[chip.slot]}, but our numbers have him ${ordinal(chip.orank)} for this league's scoring, so other managers will likely value him more than he helps you. Use him to get what you need. <button class="linkbtn" data-shopid="${esc(chip.id)}">Find trades for him</button></li>`);
  todo.push(`<li><b>Check goalies each game day.</b> A goalie who doesn't start scores nothing, so play the ones who are confirmed to start and sit the rest. That's why a 3rd or 4th goalie is worth having: he plays for you nearly every time he starts.</li>`);
  // injuries go first: they come from the injury report, checked several times a day
  const injTodo = [], irUsed = roster.filter((p) => onIR(p.id)).length;
  for (const p of inj) {
    const n = missedGames(p), bw = esc(backWhen(p)), what = esc(injWhat(p).toLowerCase()), hs = injOf(p) && injOf(p).s === "susp" ? "suspended" : "hurt", wp = hs === "suspended" ? "" : what + ", ";
    const miss = n ? `, misses about ${n} game${n === 1 ? "" : "s"}` : ", shouldn't miss any games";
    if (onIR(p.id)) injTodo.push(`<li class="bad"><b>${esc(p.n)} is ${hs} and on your IR</b> (${wp}${bw}${miss}). He's left out of your lineups ${outForSeason(p) ? "all season" : "until then"}.</li>`);
    else if (n >= 2 && irUsed < IR_SLOTS) injTodo.push(`<li class="bad"><b>Move ${esc(p.n)} to IR in Fantrax</b> (${wp}${bw}${miss}). That opens a roster spot, so you can pick someone up without dropping anyone. He's already left out of your lineups here.</li>`);
    else injTodo.push(`<li class="bad"><b>${esc(p.n)} is ${hs}</b> (${wp}${bw}${miss}). Keep him on your bench ${outForSeason(p) ? "" : "until then"}; he's already left out of your lineups here.</li>`.replace(" ;", ";"));
  }
  for (const p of roster.filter(dtd)) { const x = injOf(p), n = missedGames(p); injTodo.push(`<li><b>${esc(p.n)} is day-to-day</b>${x.why && x.why !== "Undisclosed" ? ` (${esc(x.why.toLowerCase())})` : ""}. ${n ? `The report expects him to miss about ${n} game${n === 1 ? "" : "s"}, so he's left out of your lineups until ${esc(dLabel(p.ret, { month: "short", day: "numeric" }))}. ` : ""}Check the news before his next game and bench him if he's ruled out.</li>`); }
  const easy = pickups(S.team, "ros").contrib[0];
  for (const p of roster.filter((q) => onIR(q.id) && !hurt(q) && !dtd(q))) injTodo.push(`<li><b>${esc(p.n)} is on your IR but isn't on the injury report anymore.</b> Once he's cleared, move him back to your active roster. You'll need to drop someone to make room${easy ? `: your easiest drop is ${esc(easy.p.n)}` : ""}.</li>`);
  todo.unshift(...injTodo);

  const shapeRows = SLOTS.map((s) => {
    const r = rk[s], pct = Math.min(100, (100 * mine[s]) / Math.max(...LSH.all.map((x) => x.sh[s])));
    const tone = r <= 4 ? "good" : r >= 9 ? "bad" : "";
    return `<div class="shp"><span>${POSNAME[s] === "Defense" ? "Defense" : POSPL[s][0].toUpperCase() + POSPL[s].slice(1)}</span><span class="t"><i class="${tone}" style="width:${pct}%"></i></span><b class="${tone}">${ordinal(r)}</b></div>`;
  }).join("");

  const dayRows = wk.map((day) => {
    const on = roster.filter((p) => plays(p, day));
    const nl = nightLineup(on, true, day);
    const sit = on.filter((p) => !nl.start.has(p.id));
    const cnt = { C: 0, W: 0, D: 0, G: 0 };
    for (const s of nl.start.values()) cnt[s]++;
    const empty = SLOTS.filter((s) => cnt[s] < CAP[s]).map((s) => `${CAP[s] - cnt[s]} ${s}`);
    return `<div class="day ${day.d === todayET() ? "today" : ""}"><div class="dd"><b>${esc(dLabel(day.d, { weekday: "short" }))}</b><span>${esc(dLabel(day.d, { month: "short", day: "numeric" }))}</span></div>
      <div class="di"><div><b>${on.length}</b> playing · <span class="num">${fmt(nl.total, 1)}</span> pts</div>
      ${sit.length ? `<div class="sit">Bench: ${sit.map((p) => esc(p.n)).join(", ")}</div>` : ""}
      ${empty.length && on.length ? `<div class="gap">Empty spots: ${empty.join(", ")}</div>` : ""}${!on.length ? `<div class="gap">Nobody plays</div>` : ""}</div></div>`;
  }).join("");

  const ST = lineupStarts(roster, rosDays());
  const slotRow = (x, s) => rowMini(x.p, rosAt(x.p, s), s, ST.get(x.p.id));
  const grp = (s, label) => `<div class="slotgrp"><h3>${label}<small>${lu.slots[s].length} of ${CAP[s]}</small></h3>${lu.slots[s].map((x) => slotRow(x, s)).join("")}${Array.from({ length: Math.max(0, lu.needs[s]) }, () => `<div class="slot open"><div class="open-ic"></div><div class="nm">Open spot<small>check Pickups</small></div><b></b></div>`).join("")}</div>`;
  const summary = `Projected <b>${ordinal(rk.total)} of 12</b> for the season.${weak.length ? ` Weakest spot: <b>${word[weak[0]]}</b> (${ordinal(rk[weak[0]])} in the league)${weak[1] ? `, then ${word[weak[1]]} (${ordinal(rk[weak[1]])})` : ""}.` : ""}${strong.length ? ` You're strong at ${strong.map((s) => word[s]).join(" and ")}.` : ""} The list below is how to climb.`;
  el.innerHTML = `
    <div class="lede"><h2>${esc(tname(S.team))}</h2><p>${summary}</p></div>
    <div class="todo"><h3>What to do</h3><ol>${todo.join("")}</ol></div>
    ${opp ? `<div class="matchup">
      <div class="mh"><span>${isPlayoffs(per.n) ? "Playoffs · " : ""}Week ${per.n} matchup · ${esc(dLabel(per.s, { month: "short", day: "numeric" }))} to ${esc(dLabel(lastDayOf(per), { month: "short", day: "numeric" }))}</span><span>${started ? "rest of week" : "projected"}</span></div>
      <div class="side me"><div class="tn">${esc(tname(S.team))}<small>${games} player-games</small></div><b class="num">${fmt(myWk)}</b><div class="mbar"><i style="width:${(100 * myWk) / Math.max(myWk, oppWk, 1)}%"></i></div></div>
      <div class="side"><div class="tn">${esc(tname(opp))}<small>${oppGames} player-games</small></div><b class="num">${fmt(oppWk)}</b><div class="mbar"><i style="width:${(100 * oppWk) / Math.max(myWk, oppWk, 1)}%"></i></div></div>
      <div class="mf">Whoever scores more points this week wins. ${myWk >= oppWk ? `You're projected to win by about <b>${fmt(myWk - oppWk)}</b>.` : `You're projected to lose by about <b>${fmt(oppWk - myWk)}</b>. A pickup whose team plays a lot this week can close it (Pickups → This week).`}</div>
    </div>` : ""}
    ${lineupHTML}
    <div class="shape"><h3>Where you stand</h3><p class="note">Your rank in the league at each position for the rest of the season (1st is best).</p>${shapeRows}<div class="shp tot"><span>Overall</span><span></span><b>${ordinal(rk.total)}</b></div></div>
    <h3 class="sectitle">This week, night by night</h3>
    <div class="days">${dayRows || '<div class="empty">No games left this week.</div>'}</div>
    <h3 class="sectitle">Your roster</h3>
    <p class="note" style="margin:-2px 0 10px">Your usual starters and bench. Points are what each player should score for you the rest of the season, counting only the nights he'd actually be in your lineup (a bench player on a busy night scores nothing). A goalie counts every time he starts and you have a goalie spot for him, even a 3rd or 4th one listed on the bench here. Tap a player for the full story.</p>
    <div class="rink">
      ${grp("C", "Centers")}${grp("W", "Wingers")}${grp("D", "Defense")}${grp("G", "Goalies")}
      <div class="slotgrp"><h3>Bench<small>${lu.bench.length} of ${BENCH}</small></h3>${lu.bench.map((p) => rowMini(p, rosOf(p), null, ST.get(p.id))).join("")}</div>
    </div>`;
  el.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
  el.querySelectorAll("[data-open]").forEach((b) => (b.onclick = () => openPlayer(b.dataset.open)));
  el.querySelectorAll("[data-shopid]").forEach((b) => (b.onclick = () => shopPlayer(b.dataset.shopid)));
  el.querySelectorAll("[data-bo]").forEach((b) => (b.onclick = () => { S.addMode = "bo"; LS.set("zb-addmode", "bo"); setTab("adds"); }));
  el.querySelectorAll("[data-fk]").forEach((b) => (b.onclick = () => { S.addMode = "fk"; LS.set("zb-addmode", "fk"); setTab("adds"); }));
  el.querySelectorAll("[data-scroll]").forEach((b) => (b.onclick = () => { const t = document.getElementById(b.dataset.scroll); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); }));
  const team = S.team;
  tradeSearch(team).then((all) => {
    const li = $("#todoTrade");
    if (!li || S.team !== team) return;
    const d = pickDeals(all, "both")[0] || pickDeals(all, "me")[0];
    li.innerHTML = d ? `<b>Propose a trade to ${esc(tname(d.team))}:</b> give ${d.give.map((p) => esc(p.n)).concat((d.pg || []).map((k) => esc(pickName(k)))).join(" + ")}, get ${d.get.map((p) => esc(p.n)).concat((d.pr || []).map((k) => esc(pickName(k)))).join(" + ")}. About ${sgn(d.me)} for you (${splitLine(d, "me")})${d.them >= 1 ? `, and it helps them too (${sgn(d.them)})` : d.them > -1 ? `, and it's about even for them` : ""}. <button class="linkbtn" data-tab="trades">All trade ideas</button>`
      : `<b>Trades:</b> no deal found that clearly helps both teams right now. <button class="linkbtn" data-tab="trades">Try the trade checker</button>`;
    li.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
  });
}
function backNames(team) {
  const L = rosterOf(team).filter((q) => hurt(q)).map((q) => q.n.split(" ").slice(-1)[0]);
  return L.length ? L.join(" and ") : "your injured players";
}
function startsText(st, p) {
  if (!st || !st.games) return "";
  if (st.cut >= st.games * 0.9) return p && hurt(p) ? "you'll be over the roster limit when he's back, and he'd be the one to cut" : `the one to cut when ${esc(backNames(S.team))} ${backNames(S.team).includes(" and ") ? "come" : "comes"} back (18-man limit)`;
  return st.g ? `in your lineup for about ${st.n} of his ${st.games} expected starts` : `in the lineup ${st.n} of ${st.games} games`;
}
function rowMini(p, pts, s, st) {
  const flags = [];
  { const it = injTag(p, true); if (it) flags.push(it); }
  const sub = [s && s !== p.slot ? `as ${s}` : "", esc(p.t), st ? startsText(st, p) : ""].filter(Boolean).join(" · ");
  return `<button class="slot" data-open="${esc(p.id)}">${face(p)}<div class="nm">${esc(p.n)}<small>${sub}</small> ${flags.join(" ")}</div><b class="num">${fmt(st ? st.pts : pts)}</b></button>`;
}
function openPlayer(id) {
  S.open = id; S.q = player(id).n; S.pos = "ALL"; S.faOnly = false;
  setTab("board");
  const c = document.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
  if (c) c.scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ---------------- pickups tab ---------------- */
// free agents most likely to break out, each tested in your lineup like any pickup
function breakouts(team) {
  return memo("bo|" + S.hor + "|" + rosterKey(team) + "|" + fromDay() + "|" + (LIVE ? LIVE.generated : ""), () => {
    const roster = rosterOf(team), days = windowDays("ros");
    const base = rangeValue(roster, days);
    const kept = horW() / Math.max(0.1, horN()) >= 0.5 ? new Map(keepBase(team).keep) : new Map();
    for (const id of Object.keys(NO_DROP)) if (team === S.team) kept.set(id, "you");
    const drops = roster.filter((p) => !onIR(p.id) && !kept.has(p.id)).map((p) => ({ p, c: base - rangeValue(roster.filter((x) => x !== p), days) })).sort((a, b) => a.c - b.c).slice(0, 4);
    const os = openSpot(roster), bases = gainBases(roster, days, os, base);
    // ranked by upside: how much more likely than a typical player projected like him (projection alone already shows the rest)
    const cands = freeAgents().filter((p) => p.bo).map((p) => ({ p, b: boP(p) })).filter((x) => x.b >= 0.2).sort((a, b) => (b.b - b.p.bo[1]) - (a.b - a.p.bo[1])).slice(0, 30);
    return cands.map(({ p, b }) => {
      const best = addGain(roster, p, days, drops, os, bases);
      return { p, b, gain: best.g, drop: best.drop, free: !!best.free, games: gamesIn(p, days), up: 0.25 * b * META.breakout.uplift * Math.min(1, gamesIn(p, days) / 82) };
    });
  });
}
function boCard(x, rank) {
  const p = x.p, open = S.addOpen === p.id;
  const tags = [];
  tags.push(`<span class="tag">Typical for his projection: <b>${Math.round(100 * p.bo[1])}%</b></span>`);
  { const fp = fkPill(p); if (fp) tags.push(fp); }
  if (x.free) tags.push(x.gain >= 1 ? `<span class="tag">Fits your open roster spot: <b class="gainv">${sgn(x.gain)}</b> pts</span>` : `<span class="tag">Only helps while your open spot lasts: watch him</span>`);
  else tags.push(x.gain >= 1 ? `<span class="tag">Already better than ${esc(x.drop.n)}: <b class="gainv">${sgn(x.gain)}</b> pts</span>`
    : `<span class="tag" title="Adding him now in place of ${esc(x.drop.n)} would cost about ${Math.round(-x.gain)} points unless he breaks out">Not better than your weakest player yet: watch him</span>`);
  const tt = trendTag(p); if (tt) tags.push(tt);
  const ot = outTag(p); if (ot) tags.push(ot);
  { const it = injTag(p); if (it) tags.push(it); }
  tags.push(starBtn(p));
  const why = (p.bw || []).map((t) => `<li class="good">${esc(t)}</li>`).join("");
  return `<div class="card" data-id="${esc(p.id)}" style="--tc:var(--t${tierOf(valOf(p))})">
    <button class="row" data-atoggle="${esc(p.id)}" aria-expanded="${open}">
      <div class="rank">${rank}</div>${face(p)}
      <div class="who"><div class="nm">${esc(p.n)}</div><div class="mt">${posBadge(p)}<span>${esc(p.t)}${p.age ? ` · ${p.age}` : ""}</span></div></div>
      <div class="bigpts"><div class="p">${Math.round(100 * x.b)}%</div><div class="l">${isVet(p) ? "big-year" : "breakout"} chance</div></div>
    </button>
    <div class="subrow">${tags.join("")}</div>
    ${why ? `<ul class="why bwhy">${why}</ul>` : ""}
    ${open ? detailHTML(p) : ""}
  </div>`;
}
function renderAdds() {
  const el = $("#tab-adds");
  const mode = S.addMode;
  if (mode === "bo") return renderBreakouts(el);
  if (mode === "fk") return renderFutureKeepers(el);
  const res = pickups(S.team, mode);
  const per = periodOf(fromDay());
  let rows = res.list;
  if (S.addPos !== "ALL") rows = rows.filter((x) => elig(x.p).includes(S.addPos));
  // players who help now, plus future keepers worth a stash when next season counts for you (2026-11-25)
  const good = rows.filter((x) => x.gain >= 1 || (x.kup || 0) >= 3);
  const chips = [["ALL", "All"], ["C", "C"], ["W", "W"], ["D", "D"], ["G", "G"]];
  const drops = res.contrib.slice(0, 4);
  el.innerHTML = `
    <div class="lede"><h2>Pickups</h2><p>Free agents (players nobody owns) who'd make <b>${esc(tname(S.team))}</b> better, and who to drop for each. Each one is tested in your real lineup night by night, so games and crowded positions count. There's no weekly limit, but each claim costs $2 ($4 for a goalie or on a Sunday) and each drop $1. Use <b>This week</b> to chase a close matchup.</p></div>
    <div class="controls">
      <div class="chips" role="group" aria-label="Time frame"><button data-mode="ros" aria-pressed="${mode === "ros"}">Rest of season</button><button data-mode="week" aria-pressed="${mode === "week"}">This week${per ? ` (wk ${per.n})` : ""}</button><button data-mode="bo" aria-pressed="${mode === "bo"}">Breakouts</button><button data-mode="fk" aria-pressed="${mode === "fk"}">Keepers</button></div>
      <div class="chips" role="group" aria-label="Position">${chips.map(([k, l]) => `<button data-apos="${k}" aria-pressed="${S.addPos === k}">${l}</button>`).join("")}</div>
    </div>
    ${res.os ? `<div class="banner"><b>You have an open roster spot</b>${res.os.who ? ` because ${esc(res.os.who.n)} is on IR` : ""}, so your next pickup doesn't need a drop${res.os.until ? ` until he's back (around ${esc(dLabel(res.os.until, { month: "short", day: "numeric" }))}). After that you'll have to drop someone, and the points below already count that` : ""}.</div>` : ""}
    <div class="banner soft"><b>Easiest to drop right now:</b> ${drops.map((d) => `${esc(d.p.n)} (adds ${fmt(d.c)})`).join(", ")}. That's how many points each adds to your lineup over the rest of the season once your other players are counted, so these are the only players suggested as drops.</div>
    ${S.addPos === "ALL" || S.addPos === "G" ? offBoardBanner(mode) : ""}
    ${mode === "ros" ? notTopBanner(res, good) : ""}
    <div class="list" id="addList">${good.slice(0, S.addShow).map((x, i) => addCard(x, i + 1, mode, res.list)).join("") || `<div class="empty">No free agent beats your current roster ${mode === "week" ? "this week" : "right now"}. Check back as news comes in.</div>`}</div>
    <button class="more" id="addMore" ${good.length > S.addShow ? "" : "hidden"}>Show more</button>`;
  el.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { S.addMode = b.dataset.mode; LS.set("zb-addmode", S.addMode); S.addShow = 25; renderAdds(); }));
  el.querySelectorAll("[data-apos]").forEach((b) => (b.onclick = () => { S.addPos = b.dataset.apos; S.addShow = 25; renderAdds(); }));
  $("#addMore").onclick = () => { S.addShow += 25; renderAdds(); };
  { const wn = el.querySelector(".whynot"); if (wn) wn.addEventListener("toggle", () => (S.whyOpen = wn.open)); }
  $("#addList").onclick = (e) => {
    const sh = e.target.closest("[data-shop]"); if (sh) { shopPlayer(sh.dataset.shop); return; }
    const sm = e.target.closest(".dcmp > summary");
    if (sm) { e.preventDefault(); const id = sm.parentElement.dataset.dcmp, m = S.dcmp || (S.dcmp = {}); m[id] = !m[id]; renderAdds(); return; }
    const ds = e.target.closest("[data-dsel]");
    if (ds) { const [pid, did] = ds.dataset.dsel.split("|"); (S.dropSel || (S.dropSel = {}))[pid] = did; renderAdds(); return; }
    const b = e.target.closest("[data-atoggle],[data-star]"); if (!b) return;
    if (b.dataset.star) { toggleStar(b.dataset.star); renderAdds(); return; }
    S.addOpen = S.addOpen === b.dataset.atoggle ? null : b.dataset.atoggle; renderAdds();
  };
}
function renderBreakouts(el) {
  const list = breakouts(S.team).filter((x) => S.addPos === "ALL" || elig(x.p).includes(S.addPos));
  const chips = [["ALL", "All"], ["C", "C"], ["W", "W"], ["D", "D"]];
  const t = META.breakout.test;
  el.innerHTML = `
    <div class="lede"><h2>Pickups</h2><p>Free agents with the most <b>breakout</b> upside: players with the best chance to <b>beat their projection by 30% or more</b> and end up worth a roster spot, ranked by how much that chance beats what's typical for a player projected like them. For players 30 and up it's called a big year: it happens about as often, but it rarely lasts. Stash one on your bench when you have a spare spot; if it doesn't happen, drop him.</p></div>
    <div class="controls">
      <div class="chips" role="group" aria-label="Time frame"><button data-mode="ros" aria-pressed="false">Rest of season</button><button data-mode="week" aria-pressed="false">This week</button><button data-mode="bo" aria-pressed="true">Breakouts</button><button data-mode="fk" aria-pressed="false">Keepers</button></div>
      <div class="chips" role="group" aria-label="Position">${chips.map(([k, l]) => `<button data-apos="${k}" aria-pressed="${S.addPos === k}">${l}</button>`).join("")}</div>
    </div>
    <div class="banner soft">${LIVE && LIVE.started ? `Chances update with this season's stats ${LIVE.generated ? `(last checked ${agoText(Date.parse(LIVE.generated))})` : ""}: more ice time or a bigger power-play role pushes a player up. In testing, about 20 games in, players at 40% or more broke out ${Math.round(100 * t.ins.g20.flag)}% of the time.` : `Chances come from last season's ice time, games missed, on-ice numbers, age and where the analysts rank him, and move with this season's stats once games start. Nobody is a sure thing yet: in testing, the top 30 each year broke out ${Math.round(100 * t.top30)}% of the time, about double the ${Math.round(100 * t.base_rate)}% for everyone else near waiver level.`}</div>
    <div class="list" id="addList">${list.map((x, i) => boCard(x, i + 1)).join("") || `<div class="empty">No breakout candidates on waivers right now.</div>`}</div>`;
  el.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { S.addMode = b.dataset.mode; LS.set("zb-addmode", S.addMode); S.addShow = 25; renderAdds(); }));
  el.querySelectorAll("[data-apos]").forEach((b) => (b.onclick = () => { S.addPos = b.dataset.apos; renderAdds(); }));
  $("#addList").onclick = (e) => {
    const b = e.target.closest("[data-atoggle],[data-star]"); if (!b) return;
    if (b.dataset.star) { toggleStar(b.dataset.star); renderAdds(); return; }
    S.addOpen = S.addOpen === b.dataset.atoggle ? null : b.dataset.atoggle; renderAdds();
  };
}
// a drop the analysts would argue with: they rank him well above where our stats do
function analystsBacked(p) { return !!(p && p.mr && p.orank && p.mr + 12 <= p.orank && !p.rk); }
// Why a pickup helps your team in particular: how many of his games would make your lineup, at which position, and
// whose starts he'd take. A player who projects below the best free agents can still help most, by playing two
// positions or by filling nights your lineup is short.
const lastName = (p) => p.n.split(" ").slice(-1)[0];
function forYou(x, mode, list) {
  const p = x.p, R = rosterOf(S.team), days = pickups(S.team, mode).days;
  const drop = x.drop && x.drop !== p ? x.drop : null;
  const R2 = (drop && !x.free ? R.filter((q) => q !== drop) : R).concat([p]);
  const st0 = lineupStarts(R, days), st = lineupStarts(R2, days), o = st.get(p.id);
  if (!o || !o.games) return "";
  const gk = p.slot === "G";
  if (!o.n) return gk ? `He's expected to start about ${o.games} game${o.games === 1 ? "" : "s"}${mode === "week" ? " this week" : ""}, and your other goalies would have the spots on those nights: he's only a fill-in if someone gets hurt.` : `In your lineup on none of his ${o.games} games${mode === "week" ? " this week" : ""}: he's only a fill-in if someone gets hurt.`;
  const by = Object.entries(o.by).sort((a, b) => b[1] - a[1]);
  const where = gk ? "" : by.length > 1 ? ` (${by.map(([sl, n]) => `${n} at ${POSNAME[sl].toLowerCase()}`).join(", ")})` : ` at ${POSNAME[by[0][0]].toLowerCase()}`;
  // starts he takes: all of the dropped player's, and whatever the others lose (with an open spot nobody leaves until later)
  const gone = drop && !x.free ? drop : null, n0 = (q) => (st0.get(q.id) ? st0.get(q.id).n : 0), n1 = (q) => (st.get(q.id) ? st.get(q.id).n : 0);
  const c0 = (q) => (st0.get(q.id) ? st0.get(q.id).cut : 0), c1 = (q) => (st.get(q.id) ? st.get(q.id).cut : 0);
  // a goalie only takes other goalies' starts and a skater other skaters' nights; anyone can be the one pushed off the roster
  const lostAll = R.map((q) => ({ q, n: q === gone ? n0(q) : n0(q) - n1(q), cut: q !== gone && c1(q) - c0(q) >= 3 })).filter((z) => z.n > 0).sort((a, b) => b.n - a.n);
  const lost = lostAll.filter((z) => (z.q.slot === "G") === gk);
  const takenN = lost.reduce((t, z) => t + z.n, 0);
  // a player pushed off the roster (over the 18-player limit once injured players return) isn't "replaced" in the lineup
  const cutz = lostAll.find((z) => z.cut && z.n >= 3);
  const took = lost.filter((z) => z.n >= 3 && !z.cut).slice(0, 2).map((z, i) => `${esc(lastName(z.q))} (${z.q === gone ? "your drop, " : ""}${z.n}${i && z.q !== gone ? "" : " nights"})`);
  let txt = gk ? `He's expected to start about ${o.games} game${o.games === 1 ? "" : "s"}${mode === "week" ? " this week" : ""}, and you'd have a goalie spot for about <b>${o.n}</b> of them (you see who's starting before your lineup locks)` : `In your lineup about <b>${o.n}</b> of his ${o.games} games${mode === "week" ? " this week" : ""}${where}`;
  if (gk) {
    const sits = lost.filter((z) => z.q !== gone && !z.cut && z.n >= 2).slice(0, 2).map((z) => `${esc(lastName(z.q))} about ${z.n}`);
    txt += gone && gone.slot === "G" && n0(gone) >= 2 ? `. He'd take over the ${n0(gone)} starts ${esc(lastName(gone))} (your drop) plays for you now` : "";
    txt += sits.length ? `. Your other goalies would sit a few more of their starts (${sits.join(", ")})` : "";
  } else {
    txt += took.length ? `, mostly in place of ${took.join(" and ")}` : "";
    txt += o.n - takenN >= 3 ? `${took.length ? ", plus" : ","} filling ${o.n - takenN} nights your lineup has an empty spot now` : "";
  }
  txt += ".";
  if (cutz) txt += ` Keeping him means you're over the 18-player limit once your injured players are back, so ${esc(cutz.q.n)} would be the one to cut (he'd lose ${cutz.n} ${cutz.q.slot === "G" ? "starts" : "nights"}).`;
  const v = valOf(p), vs = valSlot(p);
  if (v != null && v < -1 && !gk) {
    const flex = by.length > 1 && by[1][1] >= 0.2 * o.n;
    if (flex) txt += ` He projects fewer season points than the best free-agent ${POSPL[vs]}, but he can play ${by.map(([sl]) => POSNAME[sl].toLowerCase()).join(" or ")}, so he fills whichever spot is open each night.`;
  }
  return txt;
}
// "Why not just grab the best free agent?": for each position where the best free agent on paper isn't near the top
// of your list, the reason he helps you less.
function notTopBanner(res, good) {
  const R = rosterOf(S.team), days = res.days, st0 = lineupStarts(R, days), items = [];
  for (const s of SLOTS) {
    if (S.addPos !== "ALL" && S.addPos !== s) continue;
    const top = faPool(s).sort((a, b) => seasonAt(b, s) - seasonAt(a, s))[0];
    const tx = top ? res.list.find((y) => y.p === top) : null;
    if (!tx || good.slice(0, 3).includes(tx) || tx.gain >= 5) continue;
    items.push(whyNotTop(top, tx, s, R, days, st0));
  }
  return items.length ? `<details class="banner soft whynot"${S.whyOpen ? " open" : ""}><summary><b>Why not just grab the best free agent?</b></summary><p>Points gained only counts the nights a player would actually be in your lineup, and what he scores over the player he'd replace.</p><ul>${items.map((t) => `<li>${t}</li>`).join("")}</ul></details>` : "";
}
// Why the best free agent at a position (by season points) helps this team less: he'd sit on most of his nights,
// or he'd replace a player on the same NHL team (same nights) who scores about as much a game.
function whyNotTop(top, tx, vs, R, days, st0) {
  const d = tx.drop && tx.drop !== top && !tx.free ? tx.drop : null;
  const R2 = (d ? R.filter((q) => q !== d) : R).concat([top]), st1 = lineupStarts(R2, days), st = st1.get(top.id);
  const n0 = (q) => (st0.get(q.id) ? st0.get(q.id).n : 0), n1 = (q) => (st1.get(q.id) ? st1.get(q.id).n : 0);
  const main = R.map((q) => ({ q, n: q === d ? n0(q) : n0(q) - n1(q) })).filter((z) => z.n > 0).sort((x, y) => y.n - x.n)[0];
  const pre = `<b>${esc(top.n)}</b>, the best free-agent ${({ C: "center", W: "winger", D: "defenseman", G: "goalie" })[vs]} on paper:`;
  const end = `${d ? `Swapping him in for ${esc(lastName(d))} comes out` : "He adds"} <b>${sgn(tx.gain)}</b> for you.`;
  const mate = R.find((q) => q !== top && q.t && q.t === top.t && elig(q).includes(vs) && n0(q) > 0);
  if (mate) {
    const a = rateAt(top, vs), b = rateAt(mate, vs), close = Math.abs(a - b) <= 0.1 * Math.max(a, b);
    return `${pre} he plays for the same team as ${esc(mate.n)} (${esc(top.t)}), so his games land on the same nights${close ? `, and ${esc(lastName(mate))} scores about as much a game (${fmt(b, 1)} vs ${fmt(a, 1)})` : ""}. ${end}`;
  }
  if (st && st.games && st.n < 0.8 * st.games) return st.g ? `${pre} you'd only have a goalie spot for about ${st.n} of his ${st.games} expected starts, because your better goalies start on a lot of the same nights. ${end}` : `${pre} he'd only make your lineup about ${st.n} of his ${st.games} games because your ${POSPL[vs]} are already full on most of his nights. ${end}`;
  if (main) return `${pre} he'd mostly take ${esc(lastName(main.q))}'s nights, and ${esc(lastName(main.q))} scores about as much a game (${fmt(rateAt(main.q, vs), 1)} vs ${fmt(rateAt(top, vs), 1)}). ${end}`;
  return `${pre} ${end}`;
}
// Drop options on a pickup card: every drop candidate with what it does (best first). The one the manager taps
// drives the big number, the tags and the "in your lineup" line.
function chosenOpt(x) {
  const sel = S.dropSel || (S.dropSel = {}), id = sel[x.p.id];
  return (id && x.opts.find((o) => o.drop && o.drop.id === id)) || x.opts[0] || { g: x.gain, drop: x.drop, dc: x.dropC };
}
// next season: how the best 7 keepers change if he comes in and d goes (dropping him again later changes nothing)
function optNext(p, d) {
  if (!d || d === p) return 0;
  const R = rosterOf(S.team);
  return keeperSet(R.filter((q) => q !== d).concat([p])).v - keeperSet(R).v;
}
// in "This week" mode: what a swap does over the rest of the season
function optRos(x, o) {
  const res = pickups(S.team, "week");
  return memo("optros|" + rosterKey(S.team) + "|" + fromDay() + "|" + x.p.id + "|" + (o.drop ? o.drop.id : "-"), () => {
    const R = rosterOf(S.team), p = x.p;
    if (res.os) {
      const b = res.rosBases, g1 = b.pre.length ? rangeValue(R.concat([p]), b.pre) - b.preV : 0;
      if (!b.post.length || !o.drop || o.drop === p) return g1;
      return g1 + rangeValue(R.filter((q) => q !== o.drop).concat([p]), b.post) - b.postV;
    }
    return rangeValue(R.filter((q) => q !== o.drop).concat([p]), res.rosDays) - res.baseRos;
  });
}
// Why each drop option comes out the way it does: a ledger of every player whose points change (the pickup's nights,
// the dropped player's nights, teammates who sit more or less, and anyone pushed off the roster once injured players
// return), plus what it does to your best 7 keepers next season and the season after.
function dropLedger(x, z, mode) {
  const res = pickups(S.team, mode), R = rosterOf(S.team), p = x.p, days = res.days, os = res.os;
  return memo("ledger|" + mode + "|" + rosterKey(S.team) + "|" + fromDay() + "|" + p.id + "|" + (z.drop ? z.drop.id : "-"), () => {
    const segs = [];
    if (os) {
      const pre = days.filter((d) => !os.until || d.d < os.until), post = os.until ? days.filter((d) => d.d >= os.until) : [];
      if (pre.length) segs.push([R.concat([p]), pre]);
      if (post.length && z.drop && z.drop !== p) segs.push([R.filter((q) => q !== z.drop).concat([p]), post]);
    } else segs.push([R.filter((q) => q !== z.drop).concat([p]), days]);
    const L = new Map(), add = (q, k, v) => { const e = L.get(q.id) || { q, n: 0, pts: 0, cut: 0 }; e[k] += v; L.set(q.id, e); };
    for (const [R2, ds] of segs) {
      const a = lineupStarts(R, ds), b = lineupStarts(R2, ds);
      for (const q of new Set(R.concat(R2))) {
        const A = a.get(q.id) || { n: 0, pts: 0, cut: 0 }, B = b.get(q.id) || { n: 0, pts: 0, cut: 0 };
        add(q, "n", B.n - A.n); add(q, "pts", B.pts - A.pts); add(q, "cut", (B.cut || 0) - (A.cut || 0));
      }
    }
    const before = lineupStarts(R, days);
    const rows = [...L.values()].filter((e) => Math.abs(e.pts) >= 1.5 || e.q === p || e.q === z.drop).sort((a, b) => (b.q === p) - (a.q === p) || (b.q === z.drop) - (a.q === z.drop) || Math.abs(b.pts) - Math.abs(a.pts));
    const gone = z.drop && z.drop !== p ? z.drop : null, R2 = gone ? R.filter((q) => q !== gone).concat([p]) : R;
    const k0 = keeperSet(R), k1 = keeperSet(R2), j0 = keeperSet(R, 2), j1 = keeperSet(R2, 2);
    return { rows, before, ny: k1.v - k0.v, ny2: j1.v - j0.v, kin: [...k1.keep.keys()].filter((id) => !k0.keep.has(id)), kout: [...k0.keep.keys()].filter((id) => !k1.keep.has(id)) };
  });
}
function ledgerText(x, z, mode) {
  const p = x.p, Lg = dropLedger(x, z, mode), d = z.drop && z.drop !== x.p ? z.drop : null, parts = [];
  const nm = (q) => esc(lastName(q)), wk = mode === "week" ? " this week" : "";
  for (const e of Lg.rows) {
    const v = `<b>${sgn(e.pts)}</b>`;
    if (e.q === p) parts.push(p.slot === "G" ? `${v} ${nm(p)} is in your net for about ${e.n} start${e.n === 1 ? "" : "s"}${wk}` : `${v} ${nm(p)} plays ${e.n} of his games${wk} for you`);
    else if (e.q === d) {
      const b = Lg.before.get(d.id);
      parts.push(b && b.n ? `${v} ${nm(d)}'s ${-e.n} ${d.slot === "G" ? "starts" : "nights"}${wk} are gone` : `${nm(d)} wasn't playing for you${wk}${b && b.cut >= 3 ? " (he was already the one to cut once your injured players are back, so you'll still be a player over then)" : ""}`);
    } else if (e.cut >= 3 && e.pts < 0) parts.push(`${v} ${nm(e.q)} would have to be cut once your injured players are back`);
    else if (e.q.slot === "G") parts.push(e.pts < 0 ? `${v} ${nm(e.q)} sits ${-e.n >= 1 ? `about ${-e.n} more of his starts` : "a start here and there"}` : `${v} ${nm(e.q)} gets a goalie spot for ${e.n >= 1 ? `about ${e.n} more of his starts` : "a start here and there"}`);
    else if (!e.n) parts.push(`${v} ${nm(e.q)} plays the same nights, some of them at ${e.pts < 0 ? "a spot where he scores less" : "a spot where he scores more"}`);
    else if (e.pts < 0) parts.push(`${v} ${nm(e.q)} sits ${-e.n} more night${e.n === -1 ? "" : "s"}`);
    else parts.push(`${v} ${nm(e.q)} plays ${e.n} more night${e.n === 1 ? "" : "s"}`);
  }
  let t = `<ul class="lg">${parts.map((x) => `<li>${x}</li>`).join("")}</ul>`;
  if (d && analystsBacked(d)) t += ` Analysts rate ${nm(d)} much higher than our numbers do, so try trading him first.`;
  const name = (id) => { const q = PL.get(id); return q ? esc(lastName(q)) : "?"; };
  if (Lg.kout.length || Lg.kin.length) t += ` Keepers: ${Lg.kin.length ? `${Lg.kin.map(name).join(", ")} would join your best 7` : ""}${Lg.kin.length && Lg.kout.length ? " in place of " : ""}${Lg.kout.length ? `${Lg.kout.map(name).join(", ")}${Lg.kin.length ? "" : " would drop out of your best 7"}` : ""}.`;
  else t += ` Your best 7 keepers don't change.`;
  return t;
}
function dropCompareHTML(x, o, mode) {
  if (!x.opts || x.opts.length < 2) return "";
  const open = !!(S.dcmp && S.dcmp[x.p.id]);
  let body = "";
  if (open) {
    body = x.opts.map((z) => {
      const Lg = dropLedger(x, z, mode), again = z.drop === x.p, ros = mode === "week" ? optRos(x, z) : null;
      const cell = (lab, v, tip) => `<span class="dnum${v >= 0.5 ? " up" : v <= -0.5 ? " dn" : ""}" title="${esc(tip)}"><small>${lab}</small><b>${sgn(v)}</b></span>`;
      return `<li class="${z === o ? "on" : ""}"><div class="dhead"><b>${again ? "Drop him again later" : `Drop ${esc(z.drop.n)}`}</b>${z === x.opts[0] ? ` <span class="pill good">best now</span>` : ""}</div>
        <div class="dnums">${cell(mode === "week" ? "This week" : "This season", z.g, "Points your lineup gains over the time frame you picked")}${ros != null ? cell("Rest of season", ros, "Over the whole rest of the season") : ""}${cell("Next season", Lg.ny, "Change in your best 7 keepers' points above waiver level next season")}${cell("Season after", Lg.ny2, "Same for the season after next, aging him two years: rougher")}</div>
        <div class="lgx">${ledgerText(x, z, mode)}</div></li>`;
    }).join("");
  }
  return `<details class="dcmp"${open ? " open" : ""} data-dcmp="${esc(x.p.id)}"><summary>Why these numbers? Compare the drops${mode === "week" ? "" : " (this season, next season, the season after)"}</summary>${open ? `<ul>${body}</ul><p class="note">Next season and the season after count only your best 7 keepers (1 C, 2 W, 2 D, 1 G, 1 more skater), as points above waiver level. The season after is rougher: it ages everyone two years.</p>` : ""}</details>`;
}
function dropOptsHTML(x, o, mode) {
  const p = x.p;
  if (!x.opts || x.opts.length < 2) return "";
  const btn = (z) => {
    const nx = optNext(p, z.drop), ros = mode === "week" ? optRos(x, z) : null, again = z.drop === p;
    const title = `${again ? "Pick him up now and drop him again when your IR player is back" : `Drop ${z.drop.n}`}: ${sgn(z.g)} ${mode === "week" ? "this week" : "over the rest of the season"}${ros != null ? `, ${sgn(ros)} over the rest of the season` : ""}${Math.abs(nx) >= 1 ? `, ${sgn(nx)} to your best 7 keepers next season` : ""}${!again && analystsBacked(z.drop) ? ". Analysts rank him much higher than our stats do, so try trading him first" : ""}.`;
    return `<button class="dopt" data-dsel="${esc(p.id)}|${esc(z.drop.id)}" aria-pressed="${z === o}" title="${esc(title)}">${esc(again ? "him again" : lastName(z.drop))} <b>${sgn(z.g)}</b>${ros != null ? ` <small>season ${sgn(ros)}</small>` : ""}${Math.abs(nx) >= 3 ? ` <small class="${nx < 0 ? "neg" : "pos"}">next yr ${sgn(nx)}</small>` : ""}</button>`;
  };
  return `<div class="dopts" role="group" aria-label="Who to drop"><span class="dl">${x.free ? "When he's back, drop" : "Drop"}:</span>${x.opts.map(btn).join("")}</div>`;
}
function addCard(x0, rank, mode, list) {
  const o = chosenOpt(x0), x = { ...x0, drop: o.drop, gain: o.g, dropC: o.dc };
  const p = x.p, open = S.addOpen === p.id;
  const tags = [];
  if (x.free) {
    const os = pickups(S.team, "ros").os;
    tags.push(`<span class="tag good" title="You have an open roster spot">No drop needed${os && os.who ? ` until ${esc(os.who.n.split(" ").slice(-1)[0])} is back` : ""}</span>`);
    if (x0.opts.length >= 2) { /* the options row says who */ }
    else if (x.drop && x.drop !== p) tags.push(`<span class="tag">Then drop <b>${esc(x.drop.n)}</b></span>`);
    else if (x.drop === p) tags.push(`<span class="tag" title="Once the roster is full again he isn't better than anyone you have">Then drop him again</span>`);
  } else if (x0.opts.length < 2) tags.push(`<span class="tag">Drop <b>${esc(x.drop.n)}</b></span>`);
  if (x.drop && x.drop !== p && analystsBacked(x.drop)) tags.push(`<button class="pill gold pbtn" data-shop="${esc(x.drop.id)}" title="Analysts rank him much higher than our stats do">Analysts like ${esc(x.drop.n.split(" ").slice(-1)[0])}: find a trade first →</button>`);
  tags.push(`<span class="tag">${x.games} game${x.games === 1 ? "" : "s"} ${mode === "week" ? "this week" : "left"}</span>`);
  { const rd = mode === "week" && x.drop !== undefined && x0.opts.length ? optRos(x0, o) : x.rosDelta; if (rd != null) tags.push(`<span class="tag ${rd >= 0 ? "good" : "bad"}" title="What this swap does to your team over the whole rest of the season">Rest of season <b>${sgn(rd)}</b></span>`); }
  { const it = injTag(p); if (it) tags.push(it); }
  if (p.rk) tags.push(`<span class="pill gold">Rookie</span>`);
  if (p.mr && p.orank && p.mr + 8 <= p.orank) tags.push(`<span class="pill good" title="Analysts rank him higher than our stats do">Analysts like him</span>`);
  if (x.up - (x.kup || 0) >= 1.5) tags.push(`<span class="tag" title="Ranked with a small bonus for breakout upside: a quarter of the extra points a breakout usually brings, times his chance">Upside <b>+${Math.round(x.up - (x.kup || 0))}</b></span>`);
  if (x.kn) tags.push(`<span class="pill good" title="Next season he'd be one of your 7 keepers if you picked him up today">Keeper now${x.kn.out ? `: beats ${esc(x.kn.out.n.split(" ").slice(-1)[0])}` : ""}</span>`);
  else if ((x.kup || 0) >= 1.5) tags.push(`<span class="tag good" title="Ranked with a bonus for his chance of being keeper-level next season, times what that would add over the weakest keeper he'd replace, weighted by how much next season counts for you (What counts for you, on the Trades tab)">Keeper upside <b>+${Math.round(x.kup)}</b></span>`);
  { const fp = fkPill(p); if (fp) tags.push(fp); }
  const bp = boP(p); if (bp && bp >= 0.2) tags.push(`<span class="pill gold" title="${esc(BOTITLE(p))}">${boWord(p)} ${Math.round(100 * bp)}%</span>`);
  const tt = trendTag(p); if (tt) tags.push(tt);
  const ot = outTag(p); if (ot) tags.push(ot);
  tags.push(starBtn(p));
  const fy = forYou(x, mode, list);
  return `<div class="card" data-id="${esc(p.id)}" style="--tc:var(--t${tierOf(valOf(p))})">
    <button class="row" data-atoggle="${esc(p.id)}" aria-expanded="${open}">
      <div class="rank">${rank}</div>${face(p)}
      <div class="who"><div class="nm">${esc(p.n)}</div><div class="mt">${posBadge(p)}<span>${esc(p.t)}${p.age ? ` · ${p.age}` : ""}</span></div></div>
      <div class="bigpts"><div class="p gainv">${sgn(x.gain)}</div><div class="l">pts ${mode === "week" ? "this wk" : "gained"}</div></div>
    </button>
    <div class="subrow">${tags.join("")}</div>
    ${dropOptsHTML(x0, o, mode)}
    ${dropCompareHTML(x0, o, mode)}
    ${fy || x.kn || (x.kup || 0) >= 3 ? `<ul class="why bwhy">${fy ? `<li class="info">${fy}</li>` : ""}${x.kn ? `<li class="good">${keepNowText(p, x.kn)}</li>` : (x.kup || 0) >= 3 ? `<li class="good">${fkStashText(p, x.gain)}</li>` : ""}</ul>` : ""}
    ${open ? detailHTML(p) : ""}
  </div>`;
}
// why a future keeper is worth a roster spot even when he doesn't help this season
function fkStashText(p, gain) {
  const c = fkChance(p), f = fkFit(p, S.team), w = fkWhy(p);
  return `<b>${Math.round(100 * c)}% chance he's keeper-level next season</b>${w.length ? ` (${esc(w.slice(0, 3).join(", "))})` : ""}.${f && f.worst ? ` If he gets there he'd beat ${esc(f.worst.q.n)} as your ${FKW[f.worst.s]} keeper.` : ""}${gain < 1 ? ` He ${gain <= -1 ? `costs about ${Math.round(-gain)} points` : "doesn't add much"} this season, so it's a stash for later.` : ""}`;
}

/* ---------------- keepers on waivers (2026-11-25, refocused 2026-11-28) ---------------- */
// Two lists of free agents: ones who'd make your 7 keepers if you picked them up today, and ones who could get there
// by next season (keeper chance). Bort didn't want trade targets here, just pickups.
const FKW = { C: "center", W: "winger", D: "defenseman", X: "flex" };
function kCardHead(p, rank, big, lbl, isNew) {
  const open = S.addOpen === p.id;
  return `<button class="row" data-atoggle="${esc(p.id)}" aria-expanded="${open}">
      <div class="rank">${rank}</div>${face(p)}
      <div class="who"><div class="nm">${esc(p.n)}${isNew ? ` <span class="pill gold">New</span>` : ""}</div><div class="mt">${posBadge(p)}<span>${esc(p.t)}${p.age ? ` · ${p.age}` : ""}</span></div></div>
      <div class="bigpts"><div class="p">${big}</div><div class="l">${lbl}</div></div>
    </button>`;
}
function kTags(p) {
  const tags = [];
  { const it = injTag(p); if (it) tags.push(it); }
  const tt = trendTag(p); if (tt) tags.push(tt);
  const ad = pickups(S.team, "ros").list.find((y) => y.p === p);
  if (ad) tags.push(`<span class="tag ${ad.gain >= 1 ? "good" : ""}" title="What picking him up does over the rest of this season, after the drop">This season <b>${sgn(ad.gain)}</b>${ad.drop && ad.drop !== p ? ` (drop ${esc(ad.drop.n.split(" ").slice(-1)[0])})` : ""}</span>`);
  tags.push(starBtn(p));
  tags.push(`<button class="pill pbtn" data-khide="${esc(p.id)}" title="Take him off the pickup lists (the clear button at the bottom of the page brings hidden players back)">Not interested</button>`);
  return tags;
}
function kNowCard(x, rank) {
  const p = x.p, k = x.k, tags = kTags(p);
  if (k.g2 >= 1) tags.unshift(`<span class="tag good">Season after: <b>+${fmt(k.g2)}</b></span>`);
  return `<div class="card" data-id="${esc(p.id)}" style="--tc:var(--t${tierOf(valOf(p))})">
    ${kCardHead(p, rank, "+" + fmt(k.g1), "keeper pts next yr")}
    <div class="subrow">${tags.join("")}</div>
    <ul class="why bwhy"><li class="good">${keepNowText(p, k)}</li></ul>
    ${S.addOpen === p.id ? detailHTML(p) : ""}
  </div>`;
}
function kFutCard(x, rank) {
  const p = x.p, f = x.f, tags = kTags(p);
  if (f && f.worst) tags.unshift(f.gain > 5 ? `<span class="tag good" title="If he becomes keeper-level, a typical player like that ends up about ${Math.round(f.vHit)} points above waiver level next season">If he hits: beats ${esc(f.worst.q.n)} (${Math.round(f.worst.v)}) as your ${FKW[f.worst.s]} keeper</span>`
    : `<span class="tag" title="Even if he gets there, your keepers at his position are better">Blocked by ${esc(f.worst.q.n)} (${Math.round(f.worst.v)})</span>`);
  const why = fkWhy(p).map((t) => `<li class="good">${esc(t[0].toUpperCase() + t.slice(1))}</li>`).join("");
  const seen = S.fkSeen && S.fkSeen[p.id], isNew = seen && fkNew(seen) && x.c >= FKM.flag;
  return `<div class="card" data-id="${esc(p.id)}" style="--tc:var(--t${tierOf(valOf(p))})">
    ${kCardHead(p, rank, Math.round(100 * x.c) + "%", "keeper chance", isNew)}
    <div class="subrow">${tags.join("")}</div>
    ${why ? `<ul class="why bwhy">${why}</ul>` : ""}
    ${S.addOpen === p.id ? detailHTML(p) : ""}
  </div>`;
}
function renderFutureKeepers(el) {
  const own = owners(), pos = (p) => S.addPos === "ALL" || elig(p).includes(S.addPos);
  const all = futureKeepers(); S.fkSeen = fkSeen(all);
  const now = keepNowList(S.team).filter((x) => pos(x.p)).slice(0, 12), nowIds = new Set(now.map((x) => x.p.id));
  // closest misses when nobody beats your keepers: next season's value vs the weakest keeper he could replace
  const close = now.length ? [] : freeAgents().filter((p) => !p.unknown && p.slot !== "G" && pos(p)).map((p) => ({ p, v: nextVal(p) })).sort((a, b) => b.v - a.v).slice(0, 3);
  const fut = all.filter((x) => !own[x.p.id] && !nowIds.has(x.p.id) && !kHidden(x.p) && x.c >= 0.12 && pos(x.p)).map((x) => ({ ...x, f: fkFit(x.p, S.team) }))
    .sort((a, b) => (b.f ? b.f.up : 0) - (a.f ? a.f.up : 0) || b.c - a.c).slice(0, 25);
  const kb = keepBase(S.team), kl = [...kb.keep.entries()].map(([id, sl]) => { const q = player(id); return `${esc(q.n.split(" ").slice(-1)[0])} ${sl === "X" ? "(flex)" : ""} ${fmt(sl === "X" ? Math.max(...elig(q).map((z) => nextAt(q, z, 1))) : nextAt(q, sl, 1))}`.replace("  ", " "); });
  const chips = [["ALL", "All"], ["C", "C"], ["W", "W"], ["D", "D"]];
  const t = FKM.test;
  el.innerHTML = `
    <div class="lede"><h2>Pickups</h2><p><b>Keepers on waivers.</b> Free agents worth one of your 7 keeper spots: first the ones who'd make your keepers <b>if you picked them up today</b>, then the ones who <b>could get there by next season</b>, ranked by their chance times what they'd add over the keeper they'd replace.</p></div>
    <div class="controls">
      <div class="chips" role="group" aria-label="Time frame"><button data-mode="ros" aria-pressed="false">Rest of season</button><button data-mode="week" aria-pressed="false">This week</button><button data-mode="bo" aria-pressed="false">Breakouts</button><button data-mode="fk" aria-pressed="true">Keepers</button></div>
      <div class="chips" role="group" aria-label="Position">${chips.map(([k, l]) => `<button data-apos="${k}" aria-pressed="${S.addPos === k}">${l}</button>`).join("")}</div>
    </div>
    <div class="banner soft"><b>Your keepers today</b> (next season's points above waiver level): ${kl.join(", ")}.</div>
    <h3 class="sectitle">Keep now</h3>
    <div class="list" id="addList">${now.map((x, i) => kNowCard(x, i + 1)).join("") || `<div class="empty">No free agent beats your keepers right now.${close.length ? ` Closest: ${close.map((c) => `${esc(c.p.n)} (${fmt(c.v)})`).join(", ")}.` : ""}</div>`}
    <h3 class="sectitle">Could become keepers</h3>
    <div class="banner soft">The chance he's among the league's top 80 skaters next season, from what he's shown so far: scoring above his projection, a bigger power-play or overall role, age, being new to the NHL, draft slot and playing every night. In testing on nine past seasons, players at ${Math.round(100 * FKM.flag)}% or more this early made it about ${Math.round(100 * t.g10.hit)}% of the time, so treat them as stashes, not sure things.${LIVE && LIVE.generated ? ` Updated ${agoText(Date.parse(LIVE.generated))}.` : ""}</div>
    ${fut.map((x, i) => kFutCard(x, i + 1)).join("") || `<div class="empty">Nobody on waivers stands out right now.</div>`}</div>`;
  el.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { S.addMode = b.dataset.mode; LS.set("zb-addmode", S.addMode); S.addShow = 25; renderAdds(); }));
  el.querySelectorAll("[data-apos]").forEach((b) => (b.onclick = () => { S.addPos = b.dataset.apos === "G" ? "ALL" : b.dataset.apos; renderAdds(); }));
  $("#addList").onclick = (e) => {
    const h = e.target.closest("[data-khide]"); if (h) { S.kHide[h.dataset.khide] = 1; LS.set("zb-khide", S.kHide); clearCaches(); renderAdds(); return; }
    const b = e.target.closest("[data-atoggle],[data-star]"); if (!b) return;
    if (b.dataset.star) { toggleStar(b.dataset.star); renderAdds(); return; }
    S.addOpen = S.addOpen === b.dataset.atoggle ? null : b.dataset.atoggle; renderAdds();
  };
}

/* ---------------- trades tab ---------------- */
function plist(ps, pks) {
  const a = ps.map((p) => `<span class="tpl">${face(p, "face sm")}<span><b>${esc(p.n)}</b><small>${esc((p.pos || p.slot).replace(/,/g, "/"))} · ${esc(p.t)}${p.age ? ` · ${p.age}` : ""}${hurt(p) ? " · hurt" : ""}</small></span></span>`).join("");
  const b = (pks || []).map((k) => `<span class="tpl"><span class="face sm ph pkf" aria-hidden="true">R${k.r}</span><span><b>${esc(pickName(k))}</b><small>around pick #${Math.round((k.r - 1) * 12 + pickSpot(k))} · worth ${fmt(pickValue(k))} next season</small></span></span>`).join("");
  return a + b || `<span class="note">Nothing</span>`;
}
function mkLine(d) {
  const x = d.ratio;
  if (x == null) return "";
  const how = "how they'd see these players (the experts' rankings moved toward this season's points, and whether they're playing for this year or next)";
  if (x >= 1.3) return `By ${how}, they get a lot more than they give: you're paying above market. Fine if the fit is right, but you could ask for more.`;
  if (x >= 1.1) return `By ${how}, they get more than they give, so it should look good to them.`;
  if (x >= 0.9) return `By ${how}, it's about even, so it should look fair to them.`;
  return `By ${how}, they give up a little more, so they may ask for a small extra.`;
}
function splitLine(d, who) {
  const now = who === "me" ? d.nowMe : d.nowThem, nx = who === "me" ? d.nxMe : d.nxThem;
  if (now == null) return "";
  const k2 = who === "me" ? d.k2Me : d.k2Them;
  return `this season ${sgn(now)} · next season ${sgn(nx)}${horW2() && k2 != null ? ` · season after ${sgn(k2)}` : ""}`;
}
function dealNotes(d) {
  const notes = [];
  const own = owners();
  const dm = (d.dropMe || []).filter((p) => own[p.id] === S.team), dt = (d.dropThem || []).filter((p) => own[p.id] === d.team);
  if (dm.length) notes.push(`You'd need to drop ${dm.map((p) => esc(p.n)).join(", ")} to stay at ${META.roster.max}.`);
  if (d.addMe) notes.push(`You'd have an open roster spot: pick up ${esc(d.addMe.n)} (${esc(d.addMe.t)}). That's counted in your number.`);
  if (dt.length) notes.push(`They'd have to drop ${dt.map((p) => esc(p.n)).join(", ")}.`);
  keeperMoves(S.team, d.team, d).forEach((t) => notes.push(esc(t)));
  for (const k of d.pr || []) notes.push(`${esc(pickName(k))}: ${esc(tname(k.orig))} ${pickSpot(k) <= 5.5 ? "projects near the bottom, so it should be an early pick" : pickSpot(k) >= 8.5 ? "projects near the top, so it should be a late pick" : "projects mid-pack"} (around #${Math.round((k.r - 1) * 12 + pickSpot(k))}). Picks come from next season's draft, which goes worst to best.`);
  for (const p of d.get) if (hurt(p)) notes.push(`${esc(p.n)} is hurt until about ${esc(dLabel(p.ret, { month: "short", day: "numeric" }))}; his number already leaves out the games he misses.`);
  for (const p of d.get) if (p.age >= 32 && nextVal(p) < rosOf(p) * 0.5) notes.push(`${esc(p.n)} is ${p.age}: players his age usually lose about ${Math.round(100 * (1 - ageF(p)))}% of their value by next season, so he's mostly a this-season piece.`);
  for (const p of d.give) if (p.age && p.age <= 23 && keeperOf(p, S.team)) notes.push(`${esc(p.n)} is ${p.age} and one of your keepers; players his age usually get a bit better next season.`);
  if (d.ratio >= 1.3) notes.push("You're selling below market. It still helps you, but another team might pay more.");
  { const tw = teamW(d.team), pc = Math.round(100 * tw.p);
    if (pc <= 25) notes.push(`${esc(tname(d.team))} ${pc <= 3 ? "is out of the playoff race" : `is about ${pc}% to make the playoffs`}, so they're playing for next season: this year's points count for little to them, and picks and young keepers for a lot.`);
    else if (pc >= 80) notes.push(`${esc(tname(d.team))} is about ${pc}% to make the playoffs, so they're playing to win now.`); }
  notes.push(mkLine(d));
  return notes;
}
function dealCard(d, i, key) {
  key = key || "deals";
  const open = S.tradeOpen === key + ":" + i;
  let body = "";
  if (open) {
    const r = tradeReasons(S.team, d.team, d);
    body = `<div class="dbody">${r.lead ? `<p class="lead">${esc(r.lead)}</p>` : ""}<ul class="why">${r.me.map((t) => `<li class="${/better/.test(t) ? "good" : "bad"}">${esc(t)}</li>`).join("")}${r.them.map((t) => `<li class="info">${esc(t)}</li>`).join("")}${dealNotes(d).map((t) => `<li class="info">${t}</li>`).join("")}</ul>
      <button class="btn" data-load="${key}:${i}">Open in the deal desk</button></div>`;
  }
  const pill = d.me < 0 ? ["bad", "Doesn't help you"] : d.likely ? ["good", "Likely yes"] : d.them >= 3 && d.ratio >= 0.9 ? ["good", "Good for both"] : d.them >= 0 ? ["gold", "They may want a bit more"] : ["gold", "Better for you"];
  return `<div class="deal ${d.likely ? "likely" : ""}">
    <button class="dh" data-deal="${key}:${i}" aria-expanded="${open}">
      <div class="dt"><span>Trade with <b>${esc(tname(d.team))}</b></span><span class="pill ${pill[0]}">${pill[1]}</span></div>
      <div class="sides"><div><div class="k">You give</div>${plist(d.give, d.pg)}</div><div class="arrow">⇄</div><div><div class="k">You get</div>${plist(d.get, d.pr)}</div></div>
      <div class="dn"><span>You <b class="${d.me >= 0 ? "gainv" : "lossv"}">${sgn(d.me)}</b></span><span>Them <b class="${d.them >= 0 ? "gainv" : "lossv"}">${sgn(d.them)}</b></span><span class="tog">${open ? "Hide" : "Why?"}</span></div>
      <div class="dsplit">You: ${splitLine(d, "me")} · Them: ${splitLine(d, "them")}</div>
    </button>${body}</div>`;
}
function deskState() { if (!S.dk) S.dk = { team: "", m: new Set(), t: new Set(), pm: new Set(), pt: new Set(), sort: "me" }; return S.dk; }
let DKTOK = 0;
function renderTrades() {
  const el = $("#tab-trades");
  const dk = deskState();
  if (dk.team === S.team) dk.team = "";
  const teamsOpt = META.teams.filter((t) => t.id !== S.team).sort((a, b) => a.name.localeCompare(b.name));
  el.innerHTML = `
    <div class="lede"><h2>Trades</h2><p>Every deal is tested night by night in both teams' real lineups for the rest of this season, and for next season through the 7 keepers each team would carry and its 2027 picks. Tap players below to shop one, price one, or test a whole deal.</p></div>
    <div class="hor"><span class="k">What counts for you</span><div class="chips" role="group" aria-label="What counts">${Object.entries(HOR).map(([k, h]) => `<button data-hor="${k}" aria-pressed="${S.hor === k}">${h.label}</button>`).join("")}</div><p class="note">${esc(HOR[S.hor].tip)}</p></div>
    <section class="desk" id="desk">
      <div class="deskbar">
        <select class="sel" id="dkTeam" aria-label="Trade partner"><option value="">Trade with… (all teams)</option>${teamsOpt.map((t) => `<option value="${t.id}" ${t.id === dk.team ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
        <div class="dkfind"><input id="dkFind" type="search" placeholder="Find any player" autocomplete="off" aria-label="Find any player"><div id="dkHits" class="dkhits" hidden></div></div>
      </div>
      <p class="note dkhelp">Tap one of yours to see who'd pay the most for him. Tap one of theirs to see what he'd cost. Tap both sides to test a trade. <b>K</b> marks each team's keepers for next season; numbers are points left this season and next season's value.</p>
      <div class="dkcols"><div class="dkcol" id="dkMine"></div><div class="dkcol" id="dkTheirs"></div></div>
      <div id="dkOut"></div>
    </section>
    <div class="dktray" id="dkTray" hidden></div>
    <h3 class="sectitle">Deals worth proposing</h3>
    <div class="tctl">
      <div class="chips" role="group" aria-label="Sort deals">${Object.entries(TMODES).map(([k, m]) => `<button data-tmode="${k}" aria-pressed="${S.tmode === k}">${k === "weak" ? `Fix ${POSPL[weakestSlot(S.team)]}` : m.label}</button>`).join("")}</div>
      <select class="sel" id="tteam" aria-label="Trade partner"><option value="ALL">All teams</option>${teamsOpt.map((t) => `<option value="${t.id}" ${t.id === S.tteam ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
    </div>
    <p class="note" id="tmodeTip" style="margin:-4px 0 10px">${esc(S.tmode === "weak" ? `Deals that bring in ${POSPL[weakestSlot(S.team)]}, your weakest position.` : TMODES[S.tmode].tip)}</p>
    <div id="dealsBox"><div class="empty" id="dealProg">Looking for fair deals across the league…</div></div>
    <h3 class="sectitle">Market gaps</h3>
    <p class="note" style="margin:-2px 0 10px">Where the experts and this league's scoring disagree. Other managers mostly go by the experts, so these are your edges.</p>
    <div id="gapsBox"></div>`;
  el.querySelectorAll("[data-hor]").forEach((b) => (b.onclick = () => { S.hor = b.dataset.hor; LS.set("zb-hor2", S.hor); S.tradeOpen = null; renderTrades(); }));
  el.querySelectorAll("[data-tmode]").forEach((b) => (b.onclick = () => { S.tmode = b.dataset.tmode; LS.set("zb-tmode", S.tmode); S.tradeOpen = null; renderTrades(); }));
  $("#tteam").onchange = (e) => { S.tteam = e.target.value; S.tradeOpen = null; renderDealList(); };
  $("#dkTeam").onchange = (e) => { dk.team = e.target.value; dk.t.clear(); dk.pt.clear(); renderDesk(); };
  const find = $("#dkFind"), hits = $("#dkHits");
  find.oninput = () => {
    const q = fold(find.value.trim());
    if (q.length < 2) { hits.hidden = true; return; }
    const own = owners();
    const L = B.players.filter((p) => fold(p.n).includes(q)).sort((a, b) => (own[b.id] ? 1 : 0) - (own[a.id] ? 1 : 0) || (b.pts || 0) - (a.pts || 0)).slice(0, 8);
    hits.innerHTML = L.map((p) => `<button data-hit="${esc(p.id)}">${face(p, "face sm")}<span>${esc(p.n)}<small>${esc(p.t || "")} · ${own[p.id] ? esc(own[p.id] === S.team ? "your team" : tname(own[p.id])) : "free agent"}</small></span></button>`).join("") || `<div class="note" style="padding:8px">No match</div>`;
    hits.hidden = false;
  };
  hits.onclick = (e) => { const b = e.target.closest("[data-hit]"); if (!b) return; hits.hidden = true; find.value = ""; deskPick(b.dataset.hit, true); };
  $("#desk").onclick = (e) => {
    const r = e.target.closest("[data-dk]"), k = e.target.closest("[data-pk]"), ev = e.target.closest("[data-even]"), ld = e.target.closest("[data-load]"), dl = e.target.closest("[data-deal]"), ds = e.target.closest("[data-dksort]"), nd = e.target.closest("[data-need]");
    const wy = e.target.closest("[data-way]");
    if (wy) { const x = (S.dkWays || [])[+wy.dataset.way]; if (!x) return; dk.m = new Set(x.give.map((p) => p.id)); dk.t = new Set(x.get.map((p) => p.id)); dk.pm = new Set(x.pg.map((q) => q.k)); dk.pt = new Set(x.pr.map((q) => q.k)); S.tradeOpen = null; renderDesk(); const o = $("#dkOut"); if (o) o.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    if (r) { const set = r.dataset.dk === "m" ? dk.m : dk.t; if (set.has(r.dataset.id)) set.delete(r.dataset.id); else if (set.size < 4) set.add(r.dataset.id); else toast("Up to 4 players a side"); renderDesk(); return; }
    if (k) { const set = k.dataset.pk === "pm" ? dk.pm : dk.pt; if (set.has(k.dataset.k)) set.delete(k.dataset.k); else if (set.size < 3) set.add(k.dataset.k); else toast("Up to 3 picks a side"); renderDesk(); return; }
    if (ev) { const [side, id] = ev.dataset.even.split("|"); ({ m: dk.m, t: dk.t, pm: dk.pm, pt: dk.pt })[side].add(id); renderDesk(); return; }
    if (nd) { dk.team = nd.dataset.need; renderDesk(); return; }
    if (ds) { dk.sort = ds.dataset.dksort; renderDeskOut(true); return; }
    if (ld) { loadDeal(ld.dataset.load); return; }
    if (dl) { S.tradeOpen = S.tradeOpen === dl.dataset.deal ? null : dl.dataset.deal; renderDeskOut(true); return; }
  };
  $("#dealsBox").onclick = (e) => {
    const ld = e.target.closest("[data-load]"); if (ld) { loadDeal(ld.dataset.load); return; }
    const b = e.target.closest("[data-deal]"); if (!b) return;
    S.tradeOpen = S.tradeOpen === b.dataset.deal ? null : b.dataset.deal;
    renderDealList();
  };
  $("#gapsBox").onclick = (e) => { const b = e.target.closest("[data-pickid]"); if (b) deskPick(b.dataset.pickid, true); };
  renderDesk();
  renderGaps();
  const team = S.team;
  tradeSearch(team, (i, n, T) => { const pg = $("#dealProg"); if (pg) pg.textContent = `Looking for fair deals… checking ${T.name} (${i + 1} of ${n})`; }).then((all) => {
    if (S.team !== team || S.tab !== "trades") return;
    S.dealPool = all;
    renderDealList();
  });
}
function renderDealList() {
  const box = $("#dealsBox"); if (!box || !S.dealPool) return;
  S.deals = pickDeals(S.dealPool, S.tmode, S.tteam);
  const who = S.tteam && S.tteam !== "ALL" ? ` with ${esc(tname(S.tteam))}` : "";
  box.innerHTML = S.deals.length ? `<div class="deals">${S.deals.map((d, i) => dealCard(d, i, "deals")).join("")}</div>`
    : `<div class="empty">No deal${who} fits "${esc(S.tmode === "weak" ? "Fix weak spot" : TMODES[S.tmode].label)}" right now. Try another view, or build your own in the deal desk above.</div>`;
}
function loadDeal(ref) {
  const [k, j] = ref.split(":");
  const d = (k === "desk" ? S.deskDeals : S.deals || [])[+j]; if (!d) return;
  const dk = deskState();
  dk.team = d.team; dk.m = new Set(d.give.map((p) => p.id)); dk.t = new Set(d.get.map((p) => p.id)); dk.pm = new Set((d.pg || []).map((x) => x.k)); dk.pt = new Set((d.pr || []).map((x) => x.k));
  S.tradeOpen = null;
  const sel = $("#dkTeam"); if (sel) sel.value = d.team;
  renderDesk();
  const x = $("#desk"); if (x) x.scrollIntoView({ behavior: "smooth", block: "start" });
}
// jump to the desk with a player picked (his team becomes the partner if he isn't yours)
function deskPick(id, stay) {
  const dk = deskState(), own = owners()[id];
  if (!own) { toast("He's a free agent: add him from Pickups instead"); return; }
  if (own === S.team) { dk.m = new Set([id]); dk.pm.clear(); dk.t.clear(); dk.pt.clear(); }
  else { dk.team = own; dk.t = new Set([id]); dk.pt.clear(); dk.m.clear(); dk.pm.clear(); }
  S.tradeOpen = null;
  if (S.tab !== "trades") { setTab("trades"); } else { const sel = $("#dkTeam"); if (sel) sel.value = dk.team; renderDesk(); }
  setTimeout(() => { const x = $("#desk"); if (x) x.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60);
}
function shopPlayer(id) { deskPick(id); }
function dkRow(p, side, team) {
  const dk = deskState(), set = side === "m" ? dk.m : dk.t, on = set.has(p.id), kp = keeperOf(p, team), it = injTag(p, true);
  return `<button class="dkr ${on ? "on" : ""}" data-dk="${side}" data-id="${esc(p.id)}" aria-pressed="${on}">${face(p, "face sm")}<span class="nm">${esc(p.n)} ${it}<small>${esc((p.pos || p.slot).replace(/,/g, "/"))} · ${esc(p.t || "")}${p.age ? ` · ${p.age}` : ""}${onIR(p.id) ? " · on IR" : ""}</small></span>${kp ? `<span class="kp" title="One of this team's 7 keepers for next season (${esc(kp === "X" ? "extra skater" : POSNAME[kp].toLowerCase())})">K</span>` : `<span></span>`}<span class="nums"><b>${fmt(rosOf(p))}</b><small>${fmt(nextVal(p))}</small></span></button>`;
}
function pickRow(pks, side) {
  if (!PICKS) return `<div class="pkrow note">2027 picks load from Fantrax…</div>`;
  if (!pks.length) return `<div class="pkrow note">No 2027 picks left.</div>`;
  const set = side === "pm" ? deskState().pm : deskState().pt;
  return `<div class="pkrow"><div class="k">2027 picks <span class="note">(value next season)</span></div><div class="pkchips">${pks.map((k) => `<button class="pkc ${set.has(k.k) ? "on" : ""}" data-pk="${side}" data-k="${esc(k.k)}" aria-pressed="${set.has(k.k)}" title="${esc(pickName(k))}: around pick #${Math.round((k.r - 1) * 12 + pickSpot(k))}, worth about ${fmt(pickValue(k))} next season">R${k.r}${k.orig !== k.own ? `<small>${esc(tshort(k.orig))}</small>` : ""}<i>${fmt(pickValue(k))}</i></button>`).join("")}</div></div>`;
}
function renderDesk() {
  const dk = deskState(), me = S.team;
  const colHead = (name, sub) => `<h4>${esc(name)}<small>${sub}</small></h4><div class="dkhead"><span>Player</span><span></span><span>Left · Next</span></div>`;
  const byKeep = (team) => (a, b) => (keeperOf(b, team) ? 1 : 0) - (keeperOf(a, team) ? 1 : 0) || rosOf(b) - rosOf(a);
  const mine = rosterOf(me).sort(byKeep(me));
  const m = $("#dkMine"); if (!m) return;
  m.innerHTML = colHead(tname(me), "you") + `<div class="dklist">${mine.map((p) => dkRow(p, "m", me)).join("")}</div>` + pickRow(picksOf(me), "pm");
  const t = $("#dkTheirs");
  if (dk.team) {
    const theirs = rosterOf(dk.team).sort(byKeep(dk.team));
    t.innerHTML = colHead(tname(dk.team), "them") + `<div class="dklist">${theirs.map((p) => dkRow(p, "t", dk.team)).join("")}</div>` + pickRow(picksOf(dk.team), "pt");
  } else t.innerHTML = `<h4>Their team<small>pick one above</small></h4><div class="empty">Pick a team above or search for a player to see a roster here. To shop one of your players to the whole league, just tap him.</div>`;
  renderTray();
  renderDeskOut();
}
function renderTray() {
  const tr = $("#dkTray"); if (!tr) return;
  const dk = deskState();
  const n = dk.m.size + dk.t.size + dk.pm.size + dk.pt.size;
  document.body.classList.toggle("trayup", !!n);
  if (!n) { tr.hidden = true; return; }
  const nm = (id) => esc(player(id).n.split(" ").slice(-1)[0]);
  const pk = (k) => { const x = pickByKey(k); return x ? `R${x.r}` : "pick"; };
  const give = [...dk.m].map(nm).concat([...dk.pm].map(pk)), get = [...dk.t].map(nm).concat([...dk.pt].map(pk));
  tr.innerHTML = `<div class="trin"><span><b>Give</b> ${give.join(", ") || "–"}</span><span><b>Get</b> ${get.join(", ") || "–"}</span><button class="btn" id="dkClear">Clear</button><button class="btn primary" id="dkGo">See it</button></div>`;
  tr.hidden = false;
  $("#dkClear").onclick = () => { dk.m.clear(); dk.t.clear(); dk.pm.clear(); dk.pt.clear(); renderDesk(); };
  $("#dkGo").onclick = () => { const o = $("#dkOut"); if (o) o.scrollIntoView({ behavior: "smooth", block: "start" }); };
}
function dkSel() {
  const dk = deskState();
  return { give: [...dk.m].map(player), get: [...dk.t].map(player), pg: [...dk.pm].map(pickByKey).filter(Boolean), pr: [...dk.pt].map(pickByKey).filter(Boolean) };
}
function renderDeskOut(keep) {
  const box = $("#dkOut"); if (!box) return;
  const tok = ++DKTOK, dk = deskState(), { give, get, pg, pr } = dkSel();
  const mineSide = give.length + pg.length, theirSide = get.length + pr.length;
  if (!mineSide && !theirSide) { box.innerHTML = ""; return; }
  if (mineSide && theirSide) { if (!dk.team) { box.innerHTML = ""; return; } deskAnalyze(box, give, get, pg, pr); return; }
  if (keep && S.deskRes && S.deskRes.tok0 === S.deskSig) { drawSearch(box, S.deskRes); return; }
  S.deskSig = [S.team, dk.team, [...dk.m], [...dk.pm], [...dk.t], [...dk.pt], S.hor].join("|");
  if (mineSide) deskSell(box, tok, give, pg); else deskBuy(box, tok, get, pr);
}
// sell: every team's best packages for your selection (players and/or picks)
async function deskSell(box, tok, give, pg) {
  const me = S.team, dk = deskState(), sig = S.deskSig;
  const teams = dk.team ? [dk.team] : META.teams.filter((t) => t.id !== me).map((t) => t.id);
  const sets = [{ g: give, p: pg }];
  if (give.length + pg.length > 1) { give.forEach((x) => sets.push({ g: [x], p: [] })); pg.forEach((k) => sets.push({ g: [], p: [k] })); }
  const what = give.map((p) => p.n).concat(pg.map((k) => pickName(k))).join(" + ");
  box.innerHTML = `<div class="empty" id="dkProg">Asking every team what they'd pay for ${esc(what)}…</div>`;
  const res = [], need = [];
  for (let i = 0; i < teams.length; i++) {
    const T = teams[i];
    if (tok !== DKTOK) return;
    const prog = $("#dkProg"); if (prog) prog.textContent = `Asking ${tname(T)} (${i + 1} of ${teams.length}) what they'd pay for ${what}…`;
    await tick(); if (tok !== DKTOK) return;
    const free = evalTrade(me, T, give, [], pg, []);
    // their players worth asking for: best by this season + next (as weighted), plus their best at your weakest spot
    const w = horW(), weak = weakestSlot(me);
    const Bt = rosterOf(T).filter((q) => !onIR(q.id)).sort((a, b) => horN() * rosOf(b) + w * nextVal(b) - horN() * rosOf(a) - w * nextVal(a));
    const s10 = Bt.slice(0, 9), wk = Bt.find((q) => elig(q).includes(weak) && !s10.includes(q));
    if (wk) s10.push(wk);
    const s5 = s10.slice(0, 5);
    const pk = picksOf(T).slice().sort((a, b) => pickValue(b) - pickValue(a));
    const pkgs = [];
    for (const q of s10) pkgs.push({ g: [q], p: [] });
    for (let a = 0; a < s5.length; a++) for (let b = a + 1; b < s5.length; b++) pkgs.push({ g: [s5[a], s5[b]], p: [] });
    for (const k of pk) pkgs.push({ g: [], p: [k] });
    for (let a = 0; a < Math.min(4, pk.length); a++) for (let b = a + 1; b < Math.min(4, pk.length); b++) pkgs.push({ g: [], p: [pk[a], pk[b]] });
    for (const q of s10.slice(0, 4)) for (const k of pk.slice(0, 3)) pkgs.push({ g: [q], p: [k] });
    let best = null;
    for (let si = 0; si < sets.length; si++) for (const pkg of pkgs) {
      const st = sets[si];
      const ratio = lookRatio(st.g, pkg.g, st.p, pkg.p, T);
      if (ratio < FAIR) continue;
      const r = evalTrade(me, T, st.g, pkg.g, st.p, pkg.p);
      if (r.them < 3) continue;
      const d = mkDeal(T, st.g, pkg.g, st.p, pkg.p, r, ratio); d.set = si;
      res.push(d);
      if (st === sets[0] && (!best || d.me > best.me)) best = d;
    }
    need.push({ T, add: free.them, free, best });
  }
  if (tok !== DKTOK) return;
  const out = { tok0: sig, kind: "sell", what, res, need, single: give.length === 1 && !pg.length ? give[0] : null, sets: sets.map((x) => x.g.map((p) => p.n.split(" ").slice(-1)[0]).concat(x.p.map((k) => pickName(k, true))).join(" + ")) };
  S.deskRes = out;
  drawSearch(box, out);
}
// buy: packages from your roster that their team would take for your selection
async function deskBuy(box, tok, get, pr) {
  const me = S.team, dk = deskState(), T = dk.team, sig = S.deskSig;
  if (!T) { box.innerHTML = ""; return; }
  const sets = [{ g: get, p: pr }];
  if (get.length + pr.length > 1) { get.forEach((x) => sets.push({ g: [x], p: [] })); pr.forEach((k) => sets.push({ g: [], p: [k] })); }
  const what = get.map((p) => p.n).concat(pr.map((k) => pickName(k))).join(" + ");
  box.innerHTML = `<div class="empty" id="dkProg">Working out what ${esc(tname(T))} would take for ${esc(what)}…</div>`;
  await tick(); if (tok !== DKTOK) return;
  const mine = rosterOf(me).filter((p) => !onIR(p.id));
  const attractive = mine.map((p) => ({ p, g: evalTrade(me, T, [p], []).them })).sort((a, b) => b.g - a.g);
  const o10 = attractive.slice(0, 10).map((x) => x.p), o6 = o10.slice(0, 6);
  const mp = picksOf(me).slice().sort((a, b) => pickValue(a) - pickValue(b));
  const pkgs = [];
  for (const p of o10) pkgs.push({ g: [p], p: [] });
  for (let a = 0; a < o6.length; a++) for (let b = a + 1; b < o6.length; b++) pkgs.push({ g: [o6[a], o6[b]], p: [] });
  for (const k of mp) pkgs.push({ g: [], p: [k] });
  for (let a = 0; a < Math.min(6, mp.length); a++) for (let b = a + 1; b < Math.min(6, mp.length); b++) pkgs.push({ g: [], p: [mp[a], mp[b]] });
  for (const p of o6) for (const k of mp.slice(0, 5)) pkgs.push({ g: [p], p: [k] });
  // getting two or more costs more: also try three of your players, and two plus a pick (only for the combined ask)
  const big = [];
  if (sets[0].g.length + sets[0].p.length > 1) {
    const o5 = o6.slice(0, 5);
    for (let a = 0; a < o5.length; a++) for (let b = a + 1; b < o5.length; b++) { for (let c = b + 1; c < o5.length; c++) big.push({ g: [o5[a], o5[b], o5[c]], p: [] }); for (const k of mp.slice(0, 3)) big.push({ g: [o5[a], o5[b]], p: [k] }); }
  }
  const res = [];
  let n = 0;
  for (let si = 0; si < sets.length; si++) for (const pkg of (si === 0 ? pkgs.concat(big) : pkgs)) {
    const st = sets[si];
    if (++n % 40 === 0) { await tick(); if (tok !== DKTOK) return; }
    const ratio = lookRatio(pkg.g, st.g, pkg.p, st.p, T);
    if (ratio < FAIR) continue;
    const r = evalTrade(me, T, pkg.g, st.g, pkg.p, st.p);
    if (r.them < 3) continue;
    const d = mkDeal(T, pkg.g, st.g, pkg.p, st.p, r, ratio); d.set = si;
    res.push(d);
  }
  if (tok !== DKTOK) return;
  const ctx = evalTrade(me, T, [], get, [], pr);
  const out = { tok0: sig, kind: "buy", what, res, ctx, T, get, sets: sets.map((x) => x.g.map((p) => p.n.split(" ").slice(-1)[0]).concat(x.p.map((k) => pickName(k, true))).join(" + ")) };
  S.deskRes = out;
  drawSearch(box, out);
}
function dedupe(L) { const seen = new Set(); return L.filter((d) => { const k = dealKey(d); if (seen.has(k)) return false; seen.add(k); return true; }); }
function drawSearch(box, R) {
  const dk = deskState();
  const sortBtns = `<div class="chips" role="group" aria-label="Sort"><button data-dksort="me" aria-pressed="${dk.sort === "me"}">Best for me</button><button data-dksort="both" aria-pressed="${dk.sort === "both"}">Fair to both</button></div>`;
  let L = dedupe(R.res.slice()).filter(laterOK);
  if (dk.sort === "both") L.sort((a, b) => Math.min(b.me, b.them) - 4 * (nAssets(b) - 2) - (Math.min(a.me, a.them) - 4 * (nAssets(a) - 2)));
  else L.sort((a, b) => b.me - a.me || b.them - a.them);
  // at most two a team when shopping to the whole league
  if (R.kind === "sell" && !dk.team) { const per = {}; L = L.filter((d) => (per[d.team] = (per[d.team] || 0) + 1) <= 2); }
  const good = L.filter((d) => d.me >= 3);
  let shown = (good.length ? good : L).slice(0, 8), groups = null;
  // two or more selected: deals for all of them together first, then each one on its own
  if (R.sets && R.sets.length > 1) {
    groups = R.sets.map((label, si) => {
      const Ls = L.filter((d) => d.set === si), g = Ls.filter((d) => d.me >= 3);
      return { label, si, good: g.length, list: (g.length ? g : Ls).slice(0, si === 0 ? 5 : 3) };
    });
    shown = groups.flatMap((g) => g.list);
  }
  S.deskDeals = shown;
  let head = "";
  if (R.kind === "sell" && R.single) {
    const p = R.single;
    const rows = R.need.filter((x) => x.add >= 3).sort((a, b) => (b.best ? b.best.me : -999) - (a.best ? a.best.me : -999) || b.add - a.add);
    head = `<div class="need"><div class="nh"><b>Who needs ${esc(p.n)}</b><span class="note">What he'd add to each team (this season plus next, as you've set it), where he'd fit, and the most they'd give that still helps both of you.</span></div>
      ${rows.length ? `<div class="nlist">${rows.map((x) => {
        const fit = needFit(p, x.T, x.free);
        return `<button class="nrow" data-need="${x.T}"><span class="nt"><b>${esc(tname(x.T))}</b><small>${esc(fit)}</small></span><span class="na"><small>adds</small><b class="num">${sgn(x.add)}</b></span><span class="nb"><small>best they'd give</small>${x.best ? `<b>${plistText(x.best.get, x.best.pr)}</b><small>you ${sgn(x.best.me)} · them ${sgn(x.best.them)}</small>` : `<span class="note">nothing fair</span>`}</span></button>`;
      }).join("")}</div><p class="note" style="margin:6px 0 0">Tap a team to see all its offers. "Adds" already counts the free agents each team could pick up instead, so it's what he's really worth to them.</p>` : `<p class="note">No team gains much from him once you count what they could get off waivers for free.</p>`}</div>`;
  } else if (R.kind === "buy") {
    const c = R.ctx, ins = (R.get || []).filter((p) => c.a.r.includes(p)), st = lineupStarts(c.a.r, rosDays());
    const plays = ins.map((p) => { const o = st.get(p.id); return o && o.games ? `${esc(p.n.split(" ").slice(-1)[0])} would be in your lineup about ${o.n} of his ${o.games} ${o.g ? "expected starts" : "games"}` : ""; }).filter(Boolean).join("; ");
    const room = c.a.dropped.length ? `; to make room you'd drop ${c.a.dropped.map((p) => esc(p.n)).join(" and ")}` : "";
    const cost = c.them >= 0
      ? `${esc(tname(R.T))} barely needs ${(R.get || []).length > 1 ? "them" : "him"}: losing ${(R.get || []).length > 1 ? "them" : "him"} costs them nothing by our numbers (${sgn(c.them)}, since they'd fill the spot off waivers), so don't overpay.`
      : `Losing ${(R.get || []).length > 1 ? "them" : "him"} costs ${esc(tname(R.T))} about <b>${-Math.round(c.them)}</b>, so that's roughly what they'll want back.`;
    head = `<div class="need"><div class="nh"><b>${esc(R.what)}</b><span class="note">Adds <b class="${c.me >= 0 ? "gainv" : "lossv"}">${sgn(c.me)}</b> to you if ${(R.get || []).length > 1 ? "they" : "he"} came free (${splitLine(c, "me")}). ${plays ? plays + room + "." : ""} ${cost}</span></div></div>`;
  }
  const lead = R.kind === "sell"
    ? (good.length ? `Best returns for ${esc(R.what)}${dk.team ? ` from ${esc(tname(dk.team))}` : ""}. Every one helps them too and passes the name-value check.` : L.length ? `Nothing fair makes your team better, so keeping ${esc(R.what)} is the better move. The closest offers:` : `No team would pay a fair price for ${esc(R.what)} right now.`)
    : (good.length ? `Packages ${esc(tname(R.T))} should take for ${esc(R.what)}, cheapest for you first. Each one helps them and is fair by name value.` : L.length ? `Every package they'd take makes your team worse: they'd want more than ${R.sets && R.sets.length > 1 ? "these players are" : "he's"} worth to you. The closest ones:` : `${esc(tname(R.T))} wouldn't take anything fair from your roster for ${esc(R.what)}.`);
  let body = shown.length ? `<div class="deals">${shown.map((d, i) => dealCard(d, i, "desk")).join("")}</div>` : "";
  if (groups) {
    let i0 = 0;
    body = groups.map((g) => {
      const h = `<h4 class="dgh">${g.si === 0 ? `All together: ${esc(g.label)}` : `Just ${esc(g.label)}`}</h4>`;
      const cards = g.list.map((d, j) => dealCard(d, i0 + j, "desk")).join(""); i0 += g.list.length;
      const note = !g.list.length ? `<p class="note">Nothing fair ${g.si === 0 ? "for all of them together" : "for him alone"}.</p>` : !g.good ? `<p class="note">None of these help you; the closest:</p>` : "";
      return h + note + (cards ? `<div class="deals">${cards}</div>` : "");
    }).join("");
  }
  box.innerHTML = `${head}<div class="dkres"><div class="dkresh"><p class="note">${lead}</p>${shown.length ? sortBtns : ""}</div>${body}</div>`;
}
function plistText(ps, pks) { return ps.map((p) => esc(p.n)).concat((pks || []).map((k) => esc(pickName(k, true)))).join(" + "); }
function needFit(p, T, r) {
  const k0 = keeperSet(rosterOf(T)).keep, k1 = keeperSet(r.b.r).keep;
  const bits = [];
  if (k1.has(p.id)) { const outp = [...k0.keys()].filter((id) => !k1.has(id)).map(player); bits.push(`keeper${outp.length ? `, bumps ${outp.map((x) => x.n.split(" ").slice(-1)[0]).join(", ")}` : ""}`); }
  const lu = fillLineup(rosterOf(T));
  const s = elig(p)[0], starters = (lu.slots[s] || []).map((x) => x.p);
  const worst = starters.slice().sort((a, b) => rosAt(a, s) - rosAt(b, s))[0];
  if (lu.needs[s] > 0) bits.unshift(`fills an open ${s} spot`);
  else if (!starters.length || (worst && rosAt(p, s) > rosAt(worst, s) + 5)) bits.unshift(`starts at ${s}${worst ? ` over ${worst.n.split(" ").slice(-1)[0]}` : ""}`);
  else if (r.nowThem >= 15) bits.unshift("fills in on busy nights");
  return bits.join("; ") || "depth";
}
// the exact deal on the desk
function deskAnalyze(box, give, get, pg, pr) {
  const me = S.team, T = deskState().team;
  const v = tradeView(me, T, give, get, pg, pr);
  const d = mkDeal(T, give, get, pg, pr, v, v.ratio);
  let verdict, tone;
  if (v.me >= 5 && v.them >= 3 && v.ratio >= 0.9) { verdict = "Good for both teams. Worth proposing."; tone = "good"; }
  else if (v.me >= 5 && v.them >= 3) { verdict = "Good for both teams, but by name value they give up more, so expect them to ask for a bit extra."; tone = "good"; }
  else if (v.me >= 5 && v.ratio >= 1) { verdict = "Good for you. By our numbers it doesn't help them, but by name value they win, so they might take it."; tone = "good"; }
  else if (v.me >= 5) { verdict = "Good for you, but it doesn't help them, so they'll probably say no."; tone = "good"; }
  else if (v.me > -5) { verdict = "About even for you. Only do it if you like what you're getting."; tone = ""; }
  else { verdict = `This makes your team worse by about ${Math.round(-v.me)}. Pass, unless they add more.`; tone = "bad"; }
  const row = (label, a, b) => `<tr><td>${label}</td><td class="num ${a >= 0 ? "gainv" : "lossv"}">${sgn(a)}</td><td class="num ${b >= 0 ? "gainv" : "lossv"}">${sgn(b)}</td></tr>`;
  const r = tradeReasons(me, T, d);
  const ev = evenIt(d);
  box.innerHTML = `<div class="verdict ${tone}"><b>${verdict}</b>
    <div class="sides"><div><div class="k">You give</div>${plist(give, pg)}</div><div class="arrow">⇄</div><div><div class="k">You get</div>${plist(get, pr)}</div></div>
    <div class="tablewrap"><table class="ledger"><thead><tr><th></th><th>${esc(tname(me))}</th><th>${esc(tname(T))}</th></tr></thead><tbody>
      ${row("This season (lineups, night by night)", v.nowMe, v.nowThem)}
      ${row("Next season: keepers", v.kMe, v.kThem)}
      ${row("Next season: 2027 picks", v.pMe, v.pThem)}
      ${horW2() ? row("Season after: keepers", v.k2Me, v.k2Them) : ""}
      <tr class="tot"><td>Total (${S.hor === "both" ? "next season at half weight" : S.hor === "now" ? "next season barely counts" : S.hor === "later" ? "this season at a quarter, next season fully, the season after at three-quarters; theirs counted the usual way" : "both seasons count fully"})</td><td class="num ${v.me >= 0 ? "gainv" : "lossv"}">${sgn(v.me)}</td><td class="num ${v.them >= 0 ? "gainv" : "lossv"}">${sgn(v.them)}</td></tr>
    </tbody></table></div>
    ${r.lead ? `<p class="lead">${esc(r.lead)}</p>` : ""}<ul class="why">${r.me.map((t) => `<li class="${/better/.test(t) ? "good" : "bad"}">${esc(t)}</li>`).join("")}${r.them.map((t) => `<li class="info">${esc(t)}</li>`).join("")}${dealNotes(d).map((t) => `<li class="info">${t}</li>`).join("")}</ul>
    ${ev.length ? `<div class="even"><b>To even it</b><span class="note">One more piece from the side that's ahead, to bring the two gains together:</span>${ev.map((x) => `<button class="evn" data-even="${x.side}|${esc(x.id)}"><span>${x.side === "m" || x.side === "pm" ? "You add" : "They add"} <b>${esc(x.label)}</b></span><span>You ${sgn(x.me)} · Them ${sgn(x.them)}</span></button>`).join("")}</div>` : ""}
  </div>
  <div class="ways" id="dkWays"><div class="note">Working out ways to make it happen…</div></div>`;
  deskWays(give, get, pg, pr, DKTOK);
}
function evenIt(d) {
  const gap = d.me - d.them; if (Math.abs(gap) < 12) return [];
  const me = S.team, T = d.team, opts = [];
  const tryIt = (side, id, label, give, get, pg, pr) => {
    const r = evalTrade(me, T, give, get, pg, pr);
    if (r.me < 0 || r.them < 0) return;
    const ratio = lookRatio(give, get, pg, pr, T);
    if (ratio < FAIR) return;
    opts.push({ side, id, label, me: r.me, them: r.them, gap: Math.abs(r.me - r.them) });
  };
  if (gap > 0) {
    for (const p of rosterOf(me)) if (!onIR(p.id) && !d.give.includes(p)) tryIt("m", p.id, p.n, d.give.concat([p]), d.get, d.pg, d.pr);
    for (const k of picksOf(me)) if (!d.pg.includes(k)) tryIt("pm", k.k, pickName(k), d.give, d.get, d.pg.concat([k]), d.pr);
  } else {
    for (const q of rosterOf(T)) if (!onIR(q.id) && !d.get.includes(q)) tryIt("t", q.id, q.n, d.give, d.get.concat([q]), d.pg, d.pr);
    for (const k of picksOf(T)) if (!d.pr.includes(k)) tryIt("pt", k.k, pickName(k), d.give, d.get, d.pg, d.pr.concat([k]));
  }
  return opts.filter((o) => o.gap < Math.abs(gap)).sort((a, b) => a.gap - b.gap).slice(0, 3);
}
// ---------- ways to make it happen ----------
// How a deal looks to a typical manager: the experts' preseason value blended with this season's points per game
// (up to half weight by 10 games), so a hot start looks bigger and a cold one smaller, the way most people judge.
// Our own numbers still decide what's good for you; this only guesses what they'll accept.
// Both the experts' number and this season's pace are season totals at the games he was expected to play. Before
// 2026-11-17 neither moved with playing time, so Jacob Fowler (projected for 23 starts, now Montreal's starter with
// 94 points in 13) looked like nothing to other managers: his total stayed under a full-time starter's waiver level.
// Now both are scaled by how much more or less he's playing than the board expected (a goalie's share of starts,
// a skater's playing-time factor from the refresh job).
function playScale(p) {
  const l = liveOf(p);
  if (p.slot === "G") return p.gs > 0 && p.gm > 0 && l && l.sh != null ? Math.min(2.5, gShareKeep(p) / (p.gs / p.gm)) : 1;
  return (l && l.av) || 1;
}
function lookParts(p) {
  const g = playScale(p), l = liveOf(p), base = (p.mk != null && !p.rk ? p.mk : p.pts) || 0, a = p.age || 28;
  let best = null;
  // a two-position player is seen at the position where he's worth most (Byfield: as a center, not a wing)
  for (const s of p.slot === "G" ? ["G"] : elig(p)) {
    const sp = p.slotpts && p.slotpts[s] != null && p.pts > 0 ? p.slotpts[s] / p.pts : 1, r = REPL[s] || 0;
    let x = base * sp * g;
    const fp = l && l.n >= 3 ? (l.fps && l.fps[s] != null ? l.fps[s] : l.fp) : null;
    if (fp != null && p.gp > 0) { const w = Math.min(0.5, l.n / 20); x = (1 - w) * x + w * (fp / l.n) * p.gp * g; }
    const now = Math.max(0, x - r) * fracLeft();
    const nx = p.gm > 0 ? Math.max(0, (x / p.gm) * 82 * ageF(p) - r) : 0;
    const nx2 = p.gm > 0 ? Math.max(0, (x / p.gm) * 82 * ageFAt(p, a) * ageFAt(p, a + 1) - r) : 0;
    if (!best || now + 0.5 * (nx + 0.5 * nx2) > best[0] + 0.5 * (best[1] + 0.5 * best[2])) best = [now, nx, nx2];
  }
  return best || [0, 0, 0];
}
function lookBase(p) { return lookFor(p, { now: 1, next: 0.5 }); }
// How a deal looks to the other manager (2026-11-17: this is now the fairness check everywhere; it replaced the
// preseason-only name value). Each player is the experts' preseason number moved toward this season's pace, above
// waiver level; this season and next are weighed the way that team would (teamW); picks count at that team's
// next-season weight; then everything to the power 1.5 so stars count for more than the sum of lesser players.
// On the league's three in-season trades the side that gave more by this measure still got 80-84% (Hail Satan took
// Montour for Harley + Dostal, Bald Machine took Knight + a 6th for Toews), while the old preseason name value had
// those same trades at 2.7x, 4.1x and 0.17x.
// a keeper league: the season after counts too, at half of next season's weight (a 22-year-old keeps his value,
// a 33-year-old doesn't)
const LOOKX = 1.5;  // star premium: 1.5 and 1.75 fit the league's real trades best (1, 2 and 2.5 were worse)
function lookFor(p, w) { const [now, nx, nx2] = lookParts(p); return w.now * now + w.next * (nx + 0.5 * nx2); }
function lookSum(ps, pk, team) {
  const w = team ? teamW(team) : { now: 1, next: 0.5 };
  // a pick is a player for next season and, if he's good, the season after too (same half weight as a player's)
  return ps.reduce((t, p) => t + Math.pow(lookFor(p, w), LOOKX), 0) + (pk || []).reduce((t, k) => t + Math.pow(w.next * 1.5 * pickValue(k), LOOKX), 0);
}
function lookRatio(give, get, pg, pr, team) { const a = lookSum(give, pg, team), b = lookSum(get, pr, team); return b > 0 ? a / b : a > 0 ? 9 : 1; }
function lookWord(x) { return x >= 1.05 ? ["good", "Looks like a win for them"] : x >= 0.85 ? ["good", "Looks fair to them"] : x >= 0.7 ? ["gold", "Looks a bit light to them"] : ["bad", "Looks light to them"]; }
function paceNote(p) {
  const l = liveOf(p); if (!l || !l.n || l.n < 5 || !p.gp) return "";
  const proj = (p.slotpts && p.slotpts[p.slot] != null ? p.slotpts[p.slot] : p.pts) / p.gp, pace = l.fp / l.n;
  if (!(proj > 0)) return "";
  if (pace >= 1.25 * proj) return `hot start (${pace.toFixed(1)} a game vs ${proj.toFixed(1)} expected), so he looks better than he is`;
  if (pace <= 0.75 * proj) return `cold start (${pace.toFixed(1)} a game vs ${proj.toFixed(1)} expected), so he looks worse than he is`;
  return "";
}
function pieceNotes(ps, st, mine) {
  const out = [];
  for (const p of ps) {
    const bits = [], o = st && st.get(p.id);
    if (mine && o && o.games && o.n / o.games < 0.7) bits.push(`only in your lineup ${o.n} of ${o.games} games, so he costs you little`);
    const pn = paceNote(p); if (pn) bits.push(pn);
    if (p.age >= 31) bits.push(`${p.age}, little value after this season`);
    if (bits.length) out.push(`${p.n.split(" ").slice(-1)[0]}: ${bits.join("; ")}`);
  }
  return out;
}
async function deskWays(give, get, pg, pr, tok) {
  const me = S.team, T = deskState().team;
  const box0 = $("#dkWays"); if (!box0 || !T) return;
  const myR = rosterOf(me), keep = keeperSet(myR).keep, st = lineupStarts(myR, rosDays());
  const ev = (g, t, a, b, x) => { const r = evalTrade(me, T, g, t, a, b); return { give: g, get: t, pg: a, pr: b, me: r.me, now: r.nowMe, nx: r.nxMe, k2: r.k2Me, them: r.them, look: lookRatio(g, t, a, b, T), ...x }; };
  const base = ev(give, get, pg, pr, { kind: "base" });
  const cand = myR.filter((p) => !onIR(p.id) && !give.includes(p) && !keep.has(p.id));
  const picks = picksOf(me).filter((k) => !pg.includes(k)).sort((a, b) => pickValue(a) - pickValue(b)).slice(0, 3);
  const L = [];
  let n = 0;
  const step = async () => { if (++n % 3 === 0) { await tick(); if (tok !== DKTOK) throw new Error("stale"); } };
  try {
    await tick(); if (tok !== DKTOK) return;
    if (give.length + pg.length < 4) {
      for (const p of cand) { await step(); L.push(ev(give.concat([p]), get, pg, pr, { kind: "add", add: [p] })); }
      if (pg.length < 3) for (const k of picks) { await step(); L.push(ev(give, get, pg.concat([k]), pr, { kind: "add", addPk: [k] })); }
    }
    // two extra pieces: pairs of the add-ons that look best to them and still help you
    if (give.length + pg.length <= 2) {
      const singles = L.filter((x) => x.add && x.me >= 3).sort((a, b) => b.look - a.look).slice(0, 4);
      for (let i = 0; i < singles.length; i++) for (let j = i + 1; j < singles.length; j++) { await step(); const a = singles[i].add[0], b = singles[j].add[0]; L.push(ev(give.concat([a, b]), get, pg, pr, { kind: "add", add: [a, b] })); }
    }
    // swaps: one of yours out, someone else in
    const byLook = cand.slice().sort((a, b) => lookBase(b) - lookBase(a)).slice(0, 6);
    for (const g0 of give) for (const p of byLook) { await step(); L.push(ev(give.filter((x) => x !== g0).concat([p]), get, pg, pr, { kind: "swap", out: g0, add: [p] })); }
    // it already looks good to them: ask for one more of theirs
    if (base.look >= 0.95 && get.length + pr.length < 4) {
      for (const q of rosterOf(T).filter((q) => !onIR(q.id) && !get.includes(q)).sort((a, b) => rosOf(b) - rosOf(a)).slice(0, 8)) { await step(); L.push(ev(give, get.concat([q]), pg, pr, { kind: "ask", ask: q })); }
    }
  } catch (e) { return; }
  if (tok !== DKTOK) return;
  const box = $("#dkWays"); if (!box) return;
  const key = (x) => [x.give.map((p) => p.id).sort(), x.get.map((p) => p.id).sort(), x.pg.map((k) => k.k).sort(), x.pr.map((k) => k.k).sort()].join("|");
  const all = [base].concat(L).filter((x) => x.me >= 3 && (!horW2() || x.nx + x.k2 >= -3));
  const best = (xs, f) => xs.reduce((a, b) => (a == null || f(b) > f(a) ? b : a), null);
  const picked = [], used = new Set();
  const take = (x, label, why) => { if (!x || used.has(key(x))) return null; used.add(key(x)); picked.push({ ...x, label, why }); return x; };
  const lw = base.look, fairNow = base.me >= 3 && base.look >= 0.85 && (!horW2() || base.nx + base.k2 >= -3);
  if (fairNow) {
    take(base, "Offer it as is", "It already looks fair to them and it helps you.");
    take(best(L.filter((x) => x.kind === "ask" && x.look >= 0.85 && x.me >= base.me + 5), (x) => x.me), "Ask for more", "It already looks good to them, so try getting one more piece.");
    L.filter((x) => x.kind === "add" && x.add && x.add.length === 1 && x.me >= base.me + 8 && x.look >= 0.85 && (!horW2() || x.nx + x.k2 >= -3)).sort((a, b) => b.me - a.me).slice(0, 1)
      .forEach((x) => take(x, "Also helps you", `Adding ${x.add[0].n.split(" ").slice(-1)[0]} makes it even better for you (one less player to carry, so you can pick up a free agent).`));
    L.filter((x) => x.kind === "swap" && x.me >= base.me && x.look >= 0.85 && (!horW2() || x.nx + x.k2 >= -3)).sort((a, b) => b.me - a.me).slice(0, 2).forEach((x) => take(x, "Another way", `Swap ${x.out.n.split(" ").slice(-1)[0]} for someone else.`));
  } else {
  // 1. start here: the best for you that won't look silly to them
  const floor = Math.max(0.6, Math.min(lw, 0.85));
  let open = best(all.filter((x) => x.look >= floor && x.kind !== "ask"), (x) => x.me) || best(all, (x) => x.look);
  if (open) take(open, open.kind === "base" ? "Offer it as is" : "Start here", open.kind === "base" ? "The deal on the desk is already the best opener." : "The most you keep while it still looks reasonable to them.");
  // 2. if they want more: a real step up in how it looks
  const up = open && best(all.filter((x) => x.look >= open.look + 0.08 && x.kind !== "ask" && !used.has(key(x))), (x) => x.me);
  take(up, "If they want more", "A step up in what it looks like to them, still clearly good for you.");
  // 3. free sweeteners on top of the opener: barely cost you, make it look bigger
  const ref = open || base, sw = [];
  if (ref.give.length + ref.pg.length < 4) {
    try {
      for (const p of cand.filter((p) => !ref.give.includes(p))) { await step(); sw.push(ev(ref.give.concat([p]), ref.get, ref.pg, ref.pr, { kind: "add", add: [p] })); }
    } catch (e) { return; }
    if (tok !== DKTOK) return;
  }
  sw.filter((x) => x.me >= ref.me - 5 && x.look >= ref.look + 0.02 && (!horW2() || x.nx + x.k2 >= -3)).sort((a, b) => b.look - a.look).slice(0, 2)
    .forEach((x) => take(x, "Free sweetener", `Add ${x.add[0].n.split(" ").slice(-1)[0]} if they want a little more: it barely changes your number.`));
  // 4. the most you'd give
  const top = open ? open.me : base.me;
  const ceil = best(all.filter((x) => x.me >= Math.max(10, 0.3 * top) && x.kind !== "ask" && !used.has(key(x))), (x) => x.look);
  if (ceil && ceil.look > (up || open || base).look + 0.03) take(ceil, "The most I'd give", "Looks the fairest to them while still helping you. Don't go past this.");
  // 5. ask for more when they're already winning on looks
  take(best(L.filter((x) => x.kind === "ask" && x.look >= 0.85 && x.me >= base.me + 5), (x) => x.me), "Ask for more", "It already looks good to them, so try getting one more piece.");
  // 6. other ways: swaps that work
  L.filter((x) => x.kind === "swap" && x.me >= 3 && x.look >= Math.min(0.85, lw) && (!horW2() || x.nx + x.k2 >= -3)).sort((a, b) => b.me - a.me).slice(0, 2).forEach((x) => take(x, "Another way", `Swap ${x.out.n.split(" ").slice(-1)[0]} for someone else.`));
  }
  const reach = picked.length ? Math.max(...picked.map((x) => x.look)) : 0;
  S.dkWays = picked;
  const lookTxt = (x) => { const w = lookWord(x.look); return `<span class="pill ${w[0]}" title="About ${Math.round(100 * Math.min(x.look, 2))}% of what they give up, judged by the experts' rankings and this season's points">${w[1]}</span>`; };
  const bw = lookWord(base.look);
  const keepers = myR.filter((p) => keep.has(p.id) && !give.includes(p)).map((p) => p.n.split(" ").slice(-1)[0]);
  const rows = picked.map((x, i) => {
    const notes = x.ask ? pieceNotes([x.ask], null, false) : pieceNotes(x.add || [], st, true);
    return `<button class="wayr" data-way="${i}"><span class="wl"><b>${esc(x.label)}</b><small>${esc(x.why)}</small></span>
      <span class="wd">You give <b>${plistText(x.give, x.pg)}</b> for <b>${plistText(x.get, x.pr)}</b>${notes.length ? `<small>${notes.map(esc).join(" · ")}</small>` : ""}</span>
      <span class="wn"><span>You <b class="${x.me >= 0 ? "gainv" : "lossv"}">${sgn(x.me)}</b></span><small>this season ${sgn(x.now)} · next ${sgn(x.nx)}${horW2() ? ` · after ${sgn(x.k2)}` : ""}</small>${lookTxt(x)}</span></button>`;
  }).join("");
  const ctxNotes = pieceNotes(give, st, false).concat(pieceNotes(get, null, false));
  box.innerHTML = `<div class="wh"><b>Ways to make it happen</b><span class="note">As it stands it <b>${esc(bw[1].replace(/^Looks/, "looks"))}</b> (by the experts' rankings plus this season's points, the way most managers judge).${ctxNotes.length ? ` ${esc(ctxNotes.join(". "))}.` : ""} Tap one to load it.</span></div>
    ${rows || `<p class="note">${base.me < 3 ? "Nothing from your non-keepers makes this deal good for you. Try asking for a different player." : "Nothing better to suggest: the deal on the desk is the one to offer."}</p>`}
    ${picked.length && reach < 0.6 ? `<p class="note">Nothing from your non-keepers gets close to what he's worth in their eyes. It would take one of your keepers, or a different target.</p>` : ""}
    ${keepers.length ? `<p class="note wk">Keep out of it: ${esc(keepers.join(", "))}. They're your keepers, worth more to you next season than any sweetener here.</p>` : ""}
    ${base.them < -20 ? `<p class="note">By our numbers this costs them about ${Math.round(-base.them)}, so a sharp manager will push back. The labels above are about how it looks, not what's fair.</p>` : ""}`;
}
// the same deal plus pieces from your side only (their side unchanged)
function sameBut(x, ref) { const ids = (a) => a.map((p) => p.id).sort().join(","); return ids(x.get) === ids(ref.get) && x.give.length >= ref.give.length && ref.give.every((p) => x.give.includes(p)); }
// where the experts and this league's scoring disagree
function renderGaps() {
  const box = $("#gapsBox"); if (!box) return;
  const own = owners();
  const mine = rosterOf(S.team).filter((p) => p.mr && p.orank && !p.rk && p.mr + 10 <= p.orank).sort((a, b) => (b.orank - b.mr) - (a.orank - a.mr)).slice(0, 6);
  const buy = B.players.filter((p) => own[p.id] && own[p.id] !== S.team && p.mr && p.orank && !p.rk && p.orank + 12 <= p.mr && (p.val ?? 0) > 10).sort((a, b) => (b.mr - b.orank) - (a.mr - a.orank)).slice(0, 8);
  const row = (p, sell) => `<div class="gap"><div class="gl">${face(p, "face sm")}<div><b>${esc(p.n)}</b><small>${esc((p.pos || p.slot).replace(/,/g, "/"))} · ${esc(p.t)}${sell ? "" : ` · ${esc(tname(own[p.id]))}`}</small></div></div><div class="gr"><span>Experts: ${ordinal(p.mr)} ${esc(p.slot)}</span><span>Here: <b>${ordinal(p.orank)} ${esc(p.slot)}</b></span><span class="note">${esc(gapWhy(p, sell))}</span><button class="btn" data-pickid="${esc(p.id)}">${sell ? "Shop him" : "Price him"}</button></div></div>`;
  box.innerHTML = `<div class="gaps"><div><h4>Sell high: yours the experts like more</h4>${mine.map((p) => row(p, true)).join("") || `<p class="note">None of your players are rated much higher by the experts than by this league's scoring.</p>`}</div>
    <div><h4>Buy low: theirs the experts underrate</h4>${buy.map((p) => row(p, false)).join("") || `<p class="note">Nothing big right now.</p>`}</div></div>`;
}
function gapWhy(p, sell) {
  const L = p.line || {}, gp = p.gp || 1, bits = [];
  const fo = (L.fow || 0) * 0.25, per = (0.25 * ((L.hit || 0) + (L.blk || 0)) + 0.5 * (L.pim || 0));
  if (sell) {
    if ((L.sog || 0) / gp > 2.6) bits.push("a shooter, and shots score nothing here");
    if (p.slot === "W" && per < 25) bits.push("few hits or blocks");
    if (p.age >= 31) bits.push(`${p.age}, fading next season`);
    return bits.join("; ") || "scores less in this league's points than in standard formats";
  }
  if (p.slot === "C" && fo > 120) bits.push(`about ${Math.round(fo)} points from faceoffs`);
  if (per > 45) bits.push(`about ${Math.round(per)} points from hits, blocks and penalty minutes`);
  if (p.slot === "D" && (L.a || 0) > 25) bits.push("assists are worth 4 for defensemen");
  return bits.join("; ") || "this league's scoring suits him";
}

/* ---------------- players tab ---------------- */
function boardShell() {
  const el = $("#tab-board");
  el.innerHTML = `
    <div class="lede"><h2>Players</h2><p>Every player's projection for this league's scoring, blended with ${META.experts.n} analyst sources. Tap anyone for the full story.</p></div>
    <div class="controls">
      <div class="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input id="q" type="search" placeholder="Find a player or team" autocomplete="off" aria-label="Find a player"><button class="clr" id="qclr" aria-label="Clear search" hidden>×</button></div>
      <div class="chips" id="posChips" role="group" aria-label="Position"></div>
      <select class="sel" id="sortSel" aria-label="Sort by">
        <option value="ros">Most points, rest of season</option><option value="val">Most value</option><option value="week">Most points this week</option><option value="exp">Analysts' favorites</option>
      </select>
      <label class="chk"><input type="checkbox" id="faOnly"> Free agents only</label>
    </div>
    <div class="list" id="list"></div>
    <button class="more" id="more" hidden>Show more</button>`;
  $("#q").addEventListener("input", (e) => { S.q = e.target.value; S.show = 60; $("#qclr").hidden = !S.q; renderBoardList(); });
  $("#qclr").onclick = () => { S.q = ""; $("#q").value = ""; $("#qclr").hidden = true; renderBoardList(); $("#q").focus(); };
  $("#sortSel").onchange = (e) => { S.sort = e.target.value; S.show = 60; renderBoardList(); };
  $("#faOnly").onchange = (e) => { S.faOnly = e.target.checked; LS.set("zb-fa", S.faOnly); S.show = 60; renderBoardList(); };
  $("#more").onclick = () => { S.show += 60; renderBoardList(); };
  $("#list").addEventListener("click", onListClick);
}
function renderBoard() {
  const chips = [["ALL", "All"], ["C", "C"], ["W", "W"], ["D", "D"], ["G", "G"], ["STAR", "★"]];
  $("#posChips").innerHTML = chips.map(([k, l]) => `<button data-pos="${k}" aria-pressed="${S.pos === k}" ${k === "STAR" ? 'aria-label="Starred players"' : ""}>${l}</button>`).join("");
  $("#posChips").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; S.pos = b.dataset.pos; S.show = 60; renderBoard(); };
  $("#sortSel").value = S.sort;
  $("#faOnly").checked = S.faOnly;
  $("#q").value = S.q; $("#qclr").hidden = !S.q;
  renderBoardList();
}
function renderBoardList() {
  const own = owners();
  const q = fold(S.q).trim();
  const key = S.pos === "ALL" || S.pos === "STAR" ? "ALL" : S.pos;
  let rows = B.players.slice();
  if (S.faOnly && !q) rows = rows.filter((p) => !own[p.id]);
  if (S.pos === "STAR") rows = rows.filter((p) => S.stars[p.id]);
  else if (key !== "ALL") rows = rows.filter((p) => elig(p).includes(key));
  if (q) rows = rows.filter((p) => fold(p.n).includes(q) || fold(p.t) === q);
  const wk = windowDays("week");
  const ros = (p) => (key === "ALL" ? rosOf(p) : rosAt(p, key));
  const sorters = {
    ros: (a, b) => ros(b) - ros(a),
    val: (a, b) => (valOf(b) ?? -999) - (valOf(a) ?? -999),
    week: (a, b) => bestRate(b) * gamesIn(b, wk) - bestRate(a) * gamesIn(a, wk),
    exp: (a, b) => (a.mr ?? 999) - (b.mr ?? 999) || ros(b) - ros(a),
  };
  rows.sort(sorters[S.sort] || sorters.ros);
  const list = $("#list");
  if (!rows.length) {
    list.innerHTML = `<div class="empty">${S.pos === "STAR" ? "No starred players yet. Tap the star on any player to build a watch list." : q ? "No player matches that search." : "Nobody here."}</div>`;
    $("#more").hidden = true; return;
  }
  list.innerHTML = rows.slice(0, S.show).map((p, i) => cardHTML(p, i + 1, key, own[p.id], wk)).join("");
  $("#more").hidden = rows.length <= S.show;
  $("#more").textContent = `Show more (${rows.length - S.show} left)`;
}
function starBtn(p) {
  const star = !!S.stars[p.id];
  return `<button class="star" data-star="${esc(p.id)}" aria-pressed="${star}" aria-label="${star ? "Remove from" : "Add to"} watch list"><svg viewBox="0 0 24 24" fill="${star ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg></button>`;
}
function cardHTML(p, rank, key, owner, wk) {
  const v = valOf(p), tier = tierOf(v), mine = owner === S.team, open = S.open === p.id;
  const tags = [];
  tags.push(owner ? `<span class="tag ${mine ? "warn" : ""}"><b>${mine ? "Your team" : esc(tshort(owner))}</b></span>` : `<span class="tag good"><b>Free agent</b></span>`);
  if (v != null) tags.push(`<span class="tag ${v >= 0 ? "good" : "bad"}" title="Season points above the best player usually on waivers at his position"><b>${sgn(v)}</b> value</span>`);
  const g = gamesIn(p, wk);
  tags.push(`<span class="tag">${g} game${g === 1 ? "" : "s"} this week</span>`);
  if (p.mr) tags.push(`<span class="tag" title="Where the analyst consensus ranks him among ${POSPL[p.slot]}">Analysts: <b>${ordinal(p.mr)} ${esc(p.slot)}</b></span>`);
  { const it = injTag(p); if (it) tags.push(it); }
  if (p.rk) tags.push(`<span class="pill gold">Rookie</span>`);
  { const fp = fkPill(p); if (fp) tags.push(fp); }
  const bp2 = boP(p); if (bp2 && bp2 >= 0.2) tags.push(`<span class="pill gold" title="${esc(BOTITLE(p))}">${boWord(p)} ${Math.round(100 * bp2)}%</span>`);
  const tt2 = trendTag(p); if (tt2) tags.push(tt2);
  const ot2 = outTag(p); if (ot2) tags.push(ot2);
  if (p.nt) tags.push(`<span class="pill bad">No NHL contract</span>`);
  if (p.slot === "G" && S.gsOv[p.id] != null) tags.push(GS_CALLS[p.id] === S.gsOv[p.id] ? `<span class="pill gold" title="You told us to treat him as the starter: ${S.gsOv[p.id]} starts a season, ${Math.round(100 * gsOvShare(p))}% of his team's games. 'Back to our ${fmt(p.gs)}' on his card turns it off.">Starter (your call)</span>` : `<span class="pill gold">Your starts: ${S.gsOv[p.id]}</span>`);
  tags.push(starBtn(p));
  const shown = key === "ALL" ? rosOf(p) : rosAt(p, key);
  return `<div class="card ${mine ? "mineP" : ""}" data-id="${esc(p.id)}" style="--tc:var(--t${tier})">
    <button class="row" data-toggle="${esc(p.id)}" aria-expanded="${open}">
      <div class="rank">${rank}</div>${face(p)}
      <div class="who"><div class="nm">${esc(p.n)}</div>
        <div class="mt">${posBadge(p)}<span>${esc(p.t || "No team")}${p.age ? ` · ${p.age}` : ""}</span><span class="pill tier">${TIER[tier]}</span></div></div>
      <div class="bigpts"><div class="p">${fmt(shown)}</div><div class="l">${todayET() < SEASON_START ? "season pts" : "pts left"}</div></div>
    </button>
    <div class="subrow">${tags.join("")}</div>
    ${open ? detailHTML(p) : ""}
  </div>`;
}
function detailHTML(p) {
  const parts = [];
  // the starts note was written before the season; once games are in, say so (the line above it has today's number)
  const why = (p.ch || []).map(([tone, txt]) => `<li class="${tone}">${esc(p.slot === "G" && liveOf(p) && liveOf(p).tg ? txt.replace(/^We project about (\d+) starts for him\.$/, "Before the season we projected about $1 starts for him over the whole season.") : txt)}</li>`).join("");
  const v = valOf(p);
  let lead = "";
  if (v != null) {
    const vs = valSlot(p), pl = POSPL[vs], nv = Math.round(Math.abs(v));
    if (!owners()[p.id]) {
      const rk = faRank(p, vs);
      lead = `<li class="info">The <b>${ordinal(rk)}</b>-best free-agent ${({ C: "center", W: "winger", D: "defenseman", G: "goalie" })[vs]} by season projection${rk > 3 && nv ? `, about ${nv} points behind the top three` : ""}.</li>`;
    } else lead = `<li class="info">${nv < 1 ? `About the same season points as the best free-agent ${pl} right now.` : `About <b>${nv}</b> ${v > 0 ? "more" : "fewer"} season points than the best free-agent ${pl} right now${v < 0 ? ", so there's a free agent who projects better" : ""}.`}</li>`;
  }
  if (p.mp != null && p.mk != null && !p.rk) {
    const pn = POSNAME[p.slot].toLowerCase();
    const w = p.wx != null ? Math.round(100 * (1 - p.wx)) : null;
    lead += `<li class="info">Our stats say <b>${fmt(p.mp)}</b> points. The analysts' consensus (${p.mr ? ordinal(p.mr) + " " + pn : "unranked"}) works out to about <b>${fmt(p.mk)}</b> in this scoring. His number, <b>${fmt(p.pts)}</b>, is ${w != null ? `${w}% ours` : "a blend"}${p.slot === "G" && S.gsOv[p.id] != null ? ` (that's at our ${fmt(p.gs)} starts; with ${GS_CALLS[p.id] === S.gsOv[p.id] ? "your call that he's the starter" : "your setting"}, ${fmt(S.gsOv[p.id])} starts, it would be about ${fmt(ptsOf(p))} over a full season)` : ""}.</li>`;
  }
  const bpd = boP(p);
  if (bpd != null) lead += `<li class="good">${isVet(p) ? "Big-year" : "Breakout"} chance: <b>${Math.round(100 * bpd)}%</b> that he beats his projection by 30% or more and ends up worth a roster spot (typical for a player projected like him: ${Math.round(100 * p.bo[1])}%).${isVet(p) ? vetNote(p) : ""}${p.bw && p.bw.length ? " Why: " + p.bw.map(esc).join("; ") + "." : ""}</li>`;
  { const c = fkChance(p);
    if (c != null && c >= 0.05) { const w = fkWhy(p); lead += `<li class="good">Keeper chance: <b>${Math.round(100 * c)}%</b> that he's keeper-level next season (top 80 skaters in this league's scoring), from what he's shown so far${w.length ? ": " + esc(w.join("; ")) : ""}. In testing, players at ${Math.round(100 * FKM.flag)}% or more this early made it about a third of the time.</li>`; } }
  const lv = liveOf(p);
  if (p.t0 !== undefined && p.t !== p.t0) lead += `<li class="info">He's with ${esc(p.t)} now${p.t0 ? ` (traded from ${esc(p.t0)})` : ""}. His schedule here follows ${esc(p.t)}; his projection was built before the move, and it shifts as he plays.</li>`;
  if (lv && lv.n) lead += `<li class="info">This season so far: ${lv.n} game${lv.n === 1 ? "" : "s"}, ${seasonPtsText(lv)}${lv.toi ? `, ${fmt(lv.toi, 1)} min a game` : ""}${lv.pp ? ` (${fmt(lv.pp, 1)} on the power play)` : ""}. His projection has moved ${sgn(100 * ((liveMult(p) || 1) - 1))}% since the season started.${lv.av && p.gp && p.gm ? ` Part of that is playing time: the projection expected him in about ${Math.round((100 * p.gp) / p.gm)}% of his team's games, and he's played ${lv.n} of ${lv.tg}.` : ""}</li>`;
  const ij = injOf(p);
  if (hurt(p) || dtd(p)) lead = `<li class="bad">${esc(injWhat(p))}${hurt(p) && !(dtd(p) && !missedGames(p)) ? `: ${outForSeason(p) ? "<b>out for the season</b>" : `expected back around <b>${esc(dLabel(p.ret, { month: "short", day: "numeric" }))}</b>`}${missedGames(p) ? `, so he misses about ${missedGames(p)} of his team's games` : ""}` : ": he might miss a game"}.${ij ? ` From ESPN's NHL injury report (${esc(dLabel(ij.d, { month: "short", day: "numeric" }))}), checked several times a day; every projection on this site already counts it.` : ""}</li>` + lead;
  if (!p.unknown && p.gm > 0 && owners()[p.id]) {
    const ow = owners()[p.id], st = lineupStarts(rosterOf(ow), rosDays()).get(p.id);
    if (st && st.games) lead += `<li class="info">${st.cut >= st.games * 0.9 ? (ow === S.team ? `When ${esc(backNames(ow))} ${backNames(ow).includes(" and ") ? "come" : "comes"} back you'll be over the 18-player limit, and he's the player your lineup would miss least, so he's the one to drop or trade.` : `${esc(tname(ow))} will be over the roster limit once its injured players return, and he's the player it would miss least, so he'd likely be cut.`) : st.g ? `He's expected to start about <b>${st.games}</b> more game${st.games === 1 ? "" : "s"}, and ${ow === S.team ? "you'd" : esc(tname(ow)) + " would"} have a goalie spot for about <b>${st.n}</b> of them (${Math.round(st.pts)} points). You see who's starting before the lineup locks, so a goalie only sits when more than ${CAP.G} of ${ow === S.team ? "yours" : "theirs"} start the same night.` : `In ${ow === S.team ? "your" : esc(tname(ow)) + "'s"} lineup about <b>${st.n}</b> of his ${st.games} remaining games (${Math.round(st.pts)} points); the other nights he'd sit behind better players at his position.`}</li>`;
  }
  if (!p.unknown && p.gm > 0) {
    const nv = nextVal(p), af = ageF(p), ow = owners()[p.id], kp = ow ? keeperOf(p, ow) : null;
    lead += `<li class="info">Next season: ${nv >= 1 ? `about <b>${fmt(nv)}</b> points above waiver level.` : "projects at or below waiver level, so he's not a keeper."} ${p.age ? `Players ${p.age} years old usually ${af >= 1.005 ? `gain about ${Math.round(100 * (af - 1))}%` : af <= 0.995 ? `lose about ${Math.round(100 * (1 - af))}%` : "hold steady"} a year in this league's scoring.` : ""}${kp ? ` He's one of ${ow === S.team ? "your" : esc(tname(ow)) + "'s"} 7 keepers.` : ow ? ` He's not in ${ow === S.team ? "your" : esc(tname(ow)) + "'s"} best 7 keepers.` : ""}</li>`;
  }
  if (lv && lv.out) lead += `<li class="bad">His team has played ${lv.out} games in the last 10 days and he hasn't played in any. He may be hurt or scratched: check the news before starting him.</li>`;
  if (p.unknown) lead = `<li class="info">Not in this site's player list, so there's no projection for him.</li>`;
  parts.push(`<div><h4>Why</h4><ul class="why">${lead}${why}</ul></div>`);
  if (p.brk) {
    const vals = Object.entries(p.brk);
    const mx = Math.max(1, ...vals.map(([, x]) => Math.abs(x)));
    const scale = p.slot === "G" && S.gsOv[p.id] != null ? ptsOf(p) / p.pts : 1;
    parts.push(`<div><h4>Where his ${fmt(ptsOf(p))} season points come from</h4><div class="brk">${vals.map(([k, x]) => {
      const y = x * scale;
      return `<div class="r"><span>${esc(k)}</span><span class="t"><i class="${y < 0 ? "neg" : ""}" style="left:0;width:${(100 * Math.abs(x)) / mx}%"></i></span><b>${sgn(y)}</b></div>`;
    }).join("")}</div>${p.slot !== "G" && Object.keys(p.slotpts).length > 1 ? `<p class="note" style="margin:8px 0 0">${Object.entries(p.slotpts).map(([s, x]) => `As a ${POSNAME[s].toLowerCase()}: ${fmt(x)} pts`).join(" · ")}. This league pays wingers and defensemen more per goal and assist, and pays centers for faceoffs.</p>` : ""}</div>`);
  }
  if (p.line) {
    const L = p.line, r = p.slot === "G" ? ptsOf(p) / p.pts : 1;
    const kv = p.slot === "G"
      ? [["Starts", fmt(gsOf(p))], ["Wins", fmt(L.w * r)], ["Saves", fmt(L.sv * r)], ["Goals against", fmt(L.ga * r)], ["Shutouts", fmt(L.so * r, 1)], ["Save %", L.svp ? L.svp.toFixed(3).replace(/^0/, "") : "–"]]
      : [["Games", fmt(p.gp)], ["Goals", fmt(L.g)], ["Assists", fmt(L.a)], ["Plus/minus", sgn(L.pm)], ["Penalty minutes", fmt(L.pim)], ["Hits", fmt(L.hit)], ["Blocked shots", fmt(L.blk)], ["Faceoff wins", fmt(L.fow)], ["Shots on goal", fmt(L.sog)], ["Ice time a game", L.toi ? `${fmt(L.toi, 1)} min` : "–"], ["Power-play time", L.pptoi ? `${fmt(L.pptoi, 1)} min` : "–"]];
    parts.push(`<div><h4>2026-27 projection</h4><div class="kv">${kv.map(([a, b]) => `<span>${a}</span><span>${b}</span>`).join("")}</div></div>`);
  }
  if (p.hist && p.hist.length) {
    const G = p.slot === "G";
    const head = G ? ["Season", "Team", "Fantasy pts", "GP", "Starts", "W", "Saves", "GA", "SO", "Save %"]
      : ["Season", "Team", "Fantasy pts", "GP", "G", "A", "+/-", "PIM", "Hits", "Blocks", "FO wins", "Ice time", "PP time", "Shots"];
    const body = p.hist.map((h0) => {
      const h = [h0[0], h0[1], h0[h0.length - 1], ...h0.slice(2, -1)];
      return `<tr>${h.map((x, i) => {
        let y = x;
        if (G && i === 9 && x != null) y = x.toFixed(3).replace(/^0/, "");
        if (!G && i === 6) y = sgn(x);
        return `<td class="${i === 2 ? "hl" : ""}">${esc(y ?? "–")}</td>`;
      }).join("")}</tr>`;
    }).join("");
    parts.push(`<div class="histwrap"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`);
  }
  const acts = [];
  if (p.slot === "G" && p.gpg) {
    acts.push(`<span class="note">Know the depth chart better? Set his season starts:</span><span class="stepper"><button data-gs="${esc(p.id)}" data-d="-5" aria-label="5 fewer starts">−</button><span>${fmt(gsOf(p))}</span><button data-gs="${esc(p.id)}" data-d="5" aria-label="5 more starts">+</button></span>`);
    if (S.gsOv[p.id] != null) acts.push(`<button class="btn" data-gsreset="${esc(p.id)}">Back to our ${fmt(p.gs)}</button>`);
  }
  const ow2 = owners()[p.id];
  if (ow2 === S.team) acts.unshift(`<button class="btn primary" data-shop="${esc(p.id)}">Shop ${esc(p.n.split(" ").slice(-1)[0])}: who'd pay most</button>`);
  else if (ow2) acts.unshift(`<button class="btn primary" data-shop="${esc(p.id)}">Trade for ${esc(p.n.split(" ").slice(-1)[0])}: see his price</button>`);
  if (acts.length) parts.push(`<div class="acts">${acts.join("")}</div>`);
  return `<div class="detail">${parts.join("")}</div>`;
}
function toggleStar(id) { if (S.stars[id]) delete S.stars[id]; else S.stars[id] = 1; LS.set("zb-stars", S.stars); }
function onListClick(e) {
  const sh = e.target.closest("[data-shop]"); if (sh) { shopPlayer(sh.dataset.shop); return; }
  const tg = e.target.closest("[data-toggle],[data-star],[data-gs],[data-gsreset]");
  if (!tg) return;
  const d = tg.dataset;
  if (d.toggle) { S.open = S.open === d.toggle ? null : d.toggle; renderBoardList(); return; }
  if (d.star) { toggleStar(d.star); renderBoardList(); return; }
  if (d.gs) {
    const p = PL.get(d.gs); const cur = gsOf(p);
    S.gsOv[d.gs] = Math.max(0, Math.min(84, Math.round((cur + Number(d.d)) / 5) * 5)); LS.set("zb-gs", S.gsOv); buildGoalieBoost(); clearCaches(); renderBoardList(); return;
  }
  if (d.gsreset) { if (GS_CALLS[d.gsreset] != null) S.gsOv[d.gsreset] = null; else delete S.gsOv[d.gsreset]; LS.set("zb-gs", S.gsOv); buildGoalieBoost(); clearCaches(); renderBoardList(); }
}

/* ---------------- league ---------------- */
function renderLeague() {
  const from = fromDay(), per = periodOf(from);
  const wk = daysIn(from, lastDayOf(per));
  const rows = META.teams.map((t) => {
    const r = rosterOf(t.id);
    return { t, r, v: memo("ros|" + rosterKey(t.id) + "|" + from + JSON.stringify(S.gsOv), () => rangeValue(r, daysIn(from, SEASON_END))), w: rangeValue(r, wk) };
  }).sort((a, b) => b.v - a.v);
  const W = {}; rows.forEach((x) => (W[x.t.id] = x.w));
  const mx = Math.max(...rows.map((x) => x.v), 1);
  const m = META.matchups.find((x) => x[0] === per.n);
  const el = $("#tab-league");
  el.innerHTML = `<div class="lede"><h2>League</h2><p>This week's matchups and every team's projected points for the rest of the season. Each team sets its best lineup every night (${CAP.C} C, ${CAP.W} W, ${CAP.D} D, ${CAP.G} G), so a player only counts on nights he'd actually start. Rosters are held to the league limit: ${META.roster.max} players plus 4 IR spots for injured players, so when a team's injured players come back, its weakest players are left out as if cut. Tap a team to see how many games each player would start.</p></div>
  ${m ? `<h3 class="sectitle">${isPlayoffs(per.n) ? "Playoffs · " : ""}Week ${per.n}${todayET() > per.s ? " · rest of week" : ""}</h3>
  <div class="mups">${m[1].map(([a, h]) => {
    const fav = W[a] >= W[h] ? a : h;
    return `<div class="mup ${a === S.team || h === S.team ? "me" : ""}"><div class="${fav === a ? "fav" : ""}"><span>${esc(tname(a))}</span><b class="num">${fmt(W[a])}</b></div><div class="${fav === h ? "fav" : ""}"><span>${esc(tname(h))}</span><b class="num">${fmt(W[h])}</b></div></div>`;
  }).join("")}</div>` : ""}
  <h3 class="sectitle">Rest of season</h3>
  <div class="teams">${rows.map((x, i) => {
    const open = !!S.leagueOpen[x.t.id];
    const lines = [];
    if (open) {
      const ST = lineupStarts(x.r, daysIn(from, SEASON_END));
      for (const p of x.r) {
        const st = ST.get(p.id) || { n: 0, pts: 0, games: 0, by: {} };
        const s = Object.entries(st.by).sort((a, b) => b[1] - a[1])[0];
        lines.push([s ? s[0] : onIR(p.id) ? "IR" : "BN", p, st.pts, st]);
      }
      lines.sort((a, b) => b[2] - a[2]);
    }
    const irN = x.r.filter((p) => onIR(p.id)).length;
    return `<div class="tcard ${x.t.id === S.team ? "me" : ""}">
      <button class="th" data-team="${x.t.id}" aria-expanded="${open}"><div class="rk">${i + 1}</div>
        <div><div class="tn">${esc(x.t.name)}</div><div class="ts">${x.r.length - irN} players${irN ? ` + ${irN} on IR` : ""} · ${x.r.filter(hurt).length} hurt</div></div>
        <div class="tp"><b>${fmt(x.v)}</b><small>proj pts</small></div></button>
      <div class="meter"><i style="width:${(100 * x.v) / mx}%"></i></div>
      ${open ? `<div class="body"><div class="mini mhead"><span></span><span>Player · nights in the lineup</span><b>Pts</b></div>${lines.map(([s, p, pts, st]) => `<div class="mini"><span class="pos">${s}</span><span>${esc(p.n)} <span class="note">${esc(p.t)}${hurt(p) ? " · hurt" : ""} · ${st.games ? (st.cut >= st.games * 0.9 ? "would be cut" : `${st.n} of ${st.games}${st.g ? " starts" : ""}`) : "no games"}</span></span><b>${fmt(pts)}</b></div>`).join("")}</div>` : ""}
    </div>`;
  }).join("")}</div>`;
  el.querySelectorAll("[data-team]").forEach((b) => (b.onclick = () => { S.leagueOpen[b.dataset.team] = !S.leagueOpen[b.dataset.team]; renderLeague(); }));
}

/* ---------------- how it works ---------------- */
// ---- Help: how this league differs, from the league's own rules and this site's data
function deepDive() {
  const N = { C: 24, W: 48, D: 48, G: 24 };
  const top = (s) => B.players.filter((p) => p.slot === s && p.brk && p.pts > 0).sort((a, b) => b.pts - a.pts).slice(0, N[s]);
  const share = (s, keys) => { const L = top(s); let t = 0, x = 0; for (const p of L) { const b = p.brk; t += Object.values(b).reduce((a, v) => a + Math.max(0, v), 0); for (const k of keys) x += Math.max(0, b[k] || 0); } return t ? Math.round((100 * x) / t) : 0; };
  const skRow = (s, label) => `<tr><td>${label}</td><td>${share(s, ["Goals", "Hat tricks"])}%</td><td>${share(s, ["Assists"])}%</td><td>${s === "C" ? share(s, ["Faceoff wins"]) + "%" : "–"}</td><td>${share(s, ["Hits", "Blocks", "Penalty minutes"])}%</td><td>${share(s, ["Plus/minus"])}%</td></tr>`;
  const G = top("G"); const gsum = (k) => G.reduce((a, p) => a + (p.brk[k] || 0), 0) / Math.max(1, G.length);
  const gW = gsum("Wins"), gS = gsum("Saves"), gA = gsum("Goals against"), gO = gsum("Shutouts");
  const K = META.keeperAge || {}, c = K.coef || [0, 0, 1];
  const af = (a) => Math.min(1.1, Math.max(0.6, c[0] * a * a + c[1] * a + c[2]));
  const pc = META.pickCurve || {}, byR = pc.byRound || {};
  // your 2027 picks, from the simulated standings
  let mine = "";
  if (PICKS) {
    const d = slotDist(), P1 = d.r1[S.team] || [], Pr = d.rest[S.team] || [];
    const own = picksOf(S.team), r1 = own.find((k) => k.r === 1 && k.orig === S.team);
    const top5 = P1.slice(0, 5).reduce((a, b) => a + b, 0), ex = Pr.reduce((a, q, s) => a + q * (s + 1), 0);
    mine = `<p>Right now <b>${esc(tname(S.team))}</b> projects to pick about <b>${ordinal(Math.round(ex))}</b> in each of rounds 2 to 11${r1 ? `, and its own first-rounder has a <b>${Math.round(100 * top5)}%</b> chance of landing in the top 5 (the lottery included)` : ""}. You hold ${own.length} of your 2027 picks${own.some((k) => k.orig !== S.team) ? `, including ${own.filter((k) => k.orig !== S.team).map((k) => esc(pickName(k))).join(", ")}` : ""}.</p>`;
  }
  // where the experts disagree with this league's scoring, with real examples
  const ex = (f, n) => B.players.filter((p) => p.mr && p.orank && !p.rk && f(p)).sort((a, b) => Math.abs(b.mr - b.orank) - Math.abs(a.mr - a.orank)).slice(0, n || 3)
    .map((p) => `${esc(p.n)} (experts ${ordinal(p.mr)} ${p.slot}, here ${ordinal(p.orank)})`).join(", ");
  const L = (p) => p.line || {};
  const shooters = ex((p) => p.slot === "W" && p.mr + 20 <= p.orank && (L(p).sog || 0) / (p.gp || 1) > 2.6);
  const faceoff = ex((p) => p.slot === "C" && p.orank + 10 <= p.mr && (L(p).fow || 0) * 0.25 > 120);
  const physical = ex((p) => p.slot !== "G" && p.orank + 20 <= p.mr && (0.25 * ((L(p).hit || 0) + (L(p).blk || 0)) + 0.5 * (L(p).pim || 0)) > 50);
  const dmen = ex((p) => p.slot === "D" && p.orank + 12 <= p.mr);
  const R = META.rules || {};
  return `
  <h3 id="deep">This league vs a normal league: the deep dive</h3>
  <p>Most fantasy advice (expert rankings, "who to draft" lists, trade value charts) is written for the default Yahoo or ESPN setup. This league changes the math in six big ways. Everything below comes from the league's rulebook, its Fantrax settings and this site's projections.</p>
  <h4>1. What each stat is worth</h4>
  <div class="tablewrap"><table><thead><tr><th>Stat</th><th>Here</th><th>Most leagues</th></tr></thead><tbody>
    <tr><td>Goal / assist</td><td>C 3 / 2 · W 3.5 / 2.5 · D 4 / 4</td><td>Same for every position</td></tr>
    <tr><td>Shots on goal</td><td>Nothing</td><td>Usually count</td></tr>
    <tr><td>Power-play points</td><td>Nothing extra</td><td>Usually count</td></tr>
    <tr><td>Faceoff wins</td><td>0.25 each (centers only)</td><td>Often not counted</td></tr>
    <tr><td>Hits, blocked shots</td><td>0.25 each</td><td>Sometimes</td></tr>
    <tr><td>Penalty minutes</td><td>0.5 a minute</td><td>Sometimes</td></tr>
    <tr><td>Goalies</td><td>Win 3, save 0.25, goal against −1, shutout 4</td><td>Often save % and goals-against average</td></tr>
  </tbody></table></div>
  <p>So the experts overrate players whose value is shots and power-play points, and underrate faceoff centers, physical players and defensemen who pile up assists.</p>
  <h4>2. Where a starter's points actually come from</h4>
  <p>Average split for the players who'd start in a 12-team league (top 24 centers, 48 wingers, 48 defensemen), from this season's projections:</p>
  <div class="tablewrap"><table><thead><tr><th>Position</th><th>Goals</th><th>Assists</th><th>Faceoffs</th><th>Hits, blocks, PIM</th><th>+/−</th></tr></thead><tbody>
    ${skRow("C", "Center")}${skRow("W", "Wing")}${skRow("D", "Defense")}
  </tbody></table></div>
  <p>Faceoffs are a huge slice of a center's points, and a center who doesn't take them (many play wing on their NHL line) loses that edge. For defensemen, assists carry the load because every one is worth 4. The top 24 goalies average about <b>${Math.round(gS)}</b> points from saves, <b>${Math.round(gW)}</b> from wins, <b>${Math.round(gO)}</b> from shutouts, and lose about <b>${Math.round(-gA)}</b> to goals allowed, so a busy goalie on a bad team can still score: starts and shots faced matter more than save percentage.</p>
  <h4>3. It's a keeper league, so next season counts</h4>
  <p>Every team keeps exactly 7 players: ${R.keepers ? `${R.keepers.C} center, ${R.keepers.W} wingers, ${R.keepers.D} defensemen, ${R.keepers.G} goalie and ${R.keepers.X} more skater` : "1 center, 2 wingers, 2 defensemen, 1 goalie and 1 more skater"}. Everything else goes back into an 11-round draft. So a player is worth this season's points <i>plus</i> whatever he'd add as one of your 7 keepers next year. How players age in this league's scoring, measured on 11 past seasons (next season's points compared with this season's, retirements and injuries included):</p>
  <div class="tablewrap"><table><thead><tr><th>Age now</th>${[21, 24, 27, 30, 33, 36].map((a) => `<th>${a}</th>`).join("")}</tr></thead><tbody><tr><td>Next season vs this one</td>${[21, 24, 27, 30, 33, 36].map((a) => `<td>${sgn(100 * (af(a) - 1))}%</td>`).join("")}</tr></tbody></table></div>
  <p>Goalies drop faster (about ${Math.round(100 * (1 - ((K.goalie || {})["26-28"] || 0.89)))}% a year even in their prime, because starting jobs change hands). In testing, adding the age effect made next-season projections noticeably better at ranking players${K.test ? ` (average miss ${K.test.proj} to ${K.test["proj*f"]} points)` : ""}. The Trades tab counts this for every player and shows each team's likely 7 keepers with a <b>K</b>.</p>
  <h4>4. Draft picks are real currency</h4>
  <p>The 2027 draft goes <b>worst team to best, in the same order every round</b> (no snake), with a lottery for round 1 only among the 5 teams that miss the playoffs (odds ${(R.lottery || [30, 25, 20, 15, 10]).join(", ")}% from last place up). That means a bad team's picks are early in <i>all 11 rounds</i>. What this year's picks were worth, by round (projected season points above waiver level, average of the 12 picks):</p>
  <div class="tablewrap"><table><thead><tr><th>Round</th>${Object.keys(byR).map((r) => `<th>${r}</th>`).join("")}</tr></thead><tbody><tr><td>Value</td>${Object.values(byR).map((v) => `<td>${Math.round(v)}</td>`).join("")}</tr></tbody></table></div>
  <p>Rounds 2 to 4 are nearly as good as each other, and after round 8 a pick is close to a free agent. The site values each 2027 pick by simulating the final standings 4,000 times (with the lottery) to see where it's likely to land. A team can only use 11 picks, so a 12th only counts if it beats their worst one.</p>
  ${mine}
  <h4>5. Rules that change strategy</h4>
  <ul>
    <li><b>No pickups in the playoffs</b> (weeks 23 to 25), except replacing an injured player at the same position. Your roster on March 8 is basically your playoff roster, so depth matters more than in most leagues.</li>
    <li><b>Trade deadline: Feb 23.</b> Trades resume after the final. There's no veto; the commissioner can send a trade to a vote, and only a unanimous vote reverses it.</li>
    <li><b>Pickups cost money:</b> $2 a claim, $4 for a goalie or any add on a Sunday, $1 a drop, $1 per player or pick in a trade. Streaming goalies costs double.</li>
    <li><b>IR is only for injured or suspended players</b>, and there are 4 IR spots that don't count toward your 18.</li>
    <li><b>Seven of 12 teams make the playoffs</b> (1st gets a bye), so a slow start is fixable. Standings tiebreaker is total points, and the regular-season points leader gets $100 (the President's Trophy).</li>
    <li><b>Rule changes need a two-thirds vote</b> after a week-long poll (that's the bar for the +/− and shots-on-goal polls).</li>
  </ul>
  <h4>6. Where the experts are wrong here (your trade edge)</h4>
  <ul>
    ${shooters ? `<li><b>Shooters on wing</b> the experts love but who score less here: ${shooters}.</li>` : ""}
    ${faceoff ? `<li><b>Faceoff centers</b> the experts underrate: ${faceoff}.</li>` : ""}
    ${physical ? `<li><b>Physical players</b> worth far more here: ${physical}.</li>` : ""}
    ${dmen ? `<li><b>Defensemen</b> who rank higher here: ${dmen}.</li>` : ""}
  </ul>
  <p>Other managers mostly go by expert rankings, so sell the first group and buy the others. <button class="linkbtn" data-tab="trades">Trades → Market gaps</button> lists the ones on real rosters right now.</p>`;
}
function renderHow() {
  const sc = META.scoring, bt = META.backtest, ex = META.expTest;
  const el = $("#tab-how");
  const row = (k, c, w, d) => `<tr><td>${k}</td><td>${c}</td><td>${w}</td><td>${d}</td></tr>`;
  el.innerHTML = `<div class="prose">
  <div class="lede"><h2>Help</h2><p>Hockey in plain English, how this league differs from a normal one, then how this site's numbers are made and how much to trust them. <button class="linkbtn" id="toDeep">Jump to the league deep dive</button></p></div>
  <h3>Hockey in two minutes</h3>
  <ul>
    <li>Each team has six players on the ice: a <b>goalie (G)</b> who stops shots, two <b>defensemen (D)</b> who guard their own net, and three forwards: a <b>center (C)</b> in the middle and two <b>wingers (W)</b> on the sides. Players rotate in short shifts.</li>
    <li>An NHL team plays about 3 or 4 games a week, 84 games a season. <b>Your players only score on nights their team plays.</b></li>
  </ul>
  <h3>Your job in this league</h3>
  <ol>
    <li><b>Set your lineup every game day.</b> Fill ${CAP.C} C, ${CAP.W} W, ${CAP.D} D and ${CAP.G} G spots with players who play that night; the ${BENCH} on your bench score nothing. My team works it out for you.</li>
    <li><b>Win your weekly matchup.</b> Each week (Monday to Sunday) you face one team. Most total points wins.</li>
    <li><b>Improve the roster.</b> Free-agent pickups any time in the regular season ($2 a claim, $4 for a goalie or on a Sunday, $1 a drop), and trades until the Feb 23 deadline. Pickups and Trades show the best moves.</li>
  </ol>
  <h3>How players score here</h3>
  <ul>
    <li><b>Goals and assists</b> (an assist is a pass that leads to a goal): worth more for wingers and much more for defensemen, 4 points each.</li>
    <li><b>Faceoff wins</b> (centers only): every stoppage restarts with a puck drop between two centers. A busy center wins 8 to 12 a game, a quarter point each, so they add up.</li>
    <li><b>Hits and blocked shots</b>: a quarter point each. Tough, physical players pile these up.</li>
    <li><b>Penalty minutes</b>: half a point a minute. <b>Plus/minus</b>: +1 when you're on the ice for a goal by your team, −1 for one against.</li>
    <li><b>Goalies</b>: 3 for a win, a quarter point per save, −1 per goal allowed, 4 for a shutout. Only the goalie who starts gets anything, which is why starts matter so much.</li>
  </ul>
  <p><b>What wins here:</b> defensemen who score, centers who take lots of faceoffs, physical players who hit and block, and goalies who start most nights.</p>
  <h3>Which positions matter most</h3>
  <p>What counts is how much better a player is than what you could get for free on waivers at the same position. Season points above the best free agents at each position right now (the average of the top three nobody owns):</p>
  <div class="tablewrap"><table><thead><tr><th>Position</th><th>Best</th><th>12th best</th><th>24th best</th><th>You start</th></tr></thead><tbody>${posValueRows()}</tbody></table></div>
  <ol>
    <li><b>Defensemen are the most valuable.</b> Every goal and assist is worth 4 points, so a scoring defenseman scores like a top forward, and there are few of them: the gap from the best to the 12th best is the biggest of any position. Assists are most of a defenseman's points, so the ones who run the power play are gold. You start 4.</li>
    <li><b>Elite centers are next.</b> Centers score the most raw points because faceoff wins are about 40% of their total. But the center you can grab on waivers is also good, so only the top dozen or so really set you apart, and you only start 2. A center who rarely takes faceoffs loses most of that edge.</li>
    <li><b>Wingers are the deepest position.</b> The 24th-best winger is still well above waiver level and lots of them look alike. They're the easiest to find in trades and on waivers, so don't pay a premium except for true stars. You start 4.</li>
    <li><b>Goalies</b> have the smallest gap between a top starter and a waiver goalie over a season. What matters is starts: a goalie only scores when he plays. With 2 goalie spots a night, carry 3 so both spots are filled on most nights.</li>
  </ol>
  ${deepDive()}
  <h3>Breakouts and in-season updates</h3>
  <ul>
    <li><b>Breakout</b> means a player beats his own projection by 30% or more <i>and</i> ends the season worth a roster spot (at or above waiver level). Chances are given for skaters projected from 40 points up to a little above waiver level. Before the season they come from last season's ice time, games missed, on-ice numbers, age and where the analysts rank him. Tested on nine past seasons, the top 30 each year broke out ${Math.round(100 * META.breakout.test.top30)}% of the time, about double the ${Math.round(100 * META.breakout.test.base_rate)}% for everyone else in that range, and nobody is much better than 1 in 4 before games start. What stands out is big minutes, his team scoring with him on the ice, and analysts rating him above our numbers.</li>
    <li><b>Age:</b> unlike baseball, veterans do this about as often as young players (${Math.round(100 * META.breakout.test.age.rate_old)}% of players 30 and up vs ${Math.round(100 * META.breakout.test.age.rate_young)}% of younger ones in that range), because a hockey season swings a lot with linemates, assists, plus/minus and games played. What differs is what it means. Younger players usually got there with a bigger job (${Math.round(100 * META.breakout.test.age.role_young)}% gained 1.5+ minutes a night or more power-play time, vs ${Math.round(100 * META.breakout.test.age.role_old)}% of veterans), and veterans kept less of it the next season (${Math.round(100 * META.breakout.test.age.keep_old)}% vs ${Math.round(100 * META.breakout.test.age.keep_young)}%). So for players 30 and up the site calls it a <b>big year</b>: worth a pickup, not a keeper price.</li>
    <li><b>Once games start</b>, a refresh job pulls this season's stats from the NHL several times a day and moves every projection. How fast depends on the stat, tested on five past seasons: faceoffs and hits settle within a couple of weeks; goals barely count early because hot shooting streaks don't last. More ice time or a bigger power-play role adds on top. Breakout chances move with it: in testing, about 10 games in, players the update put at 40% or more broke out ${Math.round(100 * META.breakout.test.ins.g10.flag)}% of the time (${Math.round(100 * META.breakout.test.ins.g20.flag)}% by 20 games), while simply chasing a hot start (scoring 30% above his projection) worked ${Math.round(100 * META.breakout.test.ins.g10.hot)}% of the time (${Math.round(100 * META.breakout.test.ins.g20.hot)}% by 20 games).</li>
    <li><b>Pickups</b> give a small bonus for breakout upside (a quarter of the extra points a breakout usually brings, since you can drop him if it doesn't happen), so between two similar free agents the one with more upside ranks first.</li>
    <li><b>Keepers on waivers</b> (Pickups → Keepers): free agents worth one of your 7 keeper spots. <b>Keep now</b> lists the ones who'd make your keepers if you picked them up today (next season's keeper total with him minus without him, and who he'd replace). <b>Could become keepers</b> lists the ones with a real chance of getting there by next season: the chance a skater who isn't keeper-level yet will be among the league's top 80 skaters next season, about where teams draw the line with 7 keepers each. That chance was fit on nine past seasons on players who were below the line before the season and the season before, checked at about 10 and 22 games. Next season's projection moves too slowly early on, so it looks at more: scoring above his projection (it counts more for players new to the NHL), more power-play and overall ice time, age (under 24 helps), draft position, playing every night, and position (centers do it more often). About 10 games in, players at ${Math.round(100 * FKM.flag)}% or more made it ${Math.round(100 * FKM.test.g10.hit)}% of the time, around 7 times the usual rate, and its top 20 each season caught ${Math.round(100 * FKM.test.g10.top20)}% of the players who did, vs ${Math.round(100 * FKM.test.g10.top20old)}% for next season's projection after this season's update. That list is ranked by the chance times what he'd add over the keeper he'd replace, so a winger who'd beat your weakest keeper ranks above a center stuck behind better ones. Pickups add a <b>keeper bonus</b> too: the sure gain for a keeper-now player, or the chance times the gain for a future one, weighted by how much next season counts for you, so with "Build for later" these can outrank a pickup who only helps this season. A gold "Future keeper" tag marks players at 25% or more anywhere in the site. "Not interested" takes a player off the pickup lists. Unless only this season counts for you, pickups never suggest dropping one of your 7 keepers. Goalies aren't covered: their value is mostly about who starts.</li>
    <li><b>Who's getting the net:</b> each goalie's share of starts begins at the preseason guess and moves toward who has actually been starting, with recent games counting most (each game further back counts about 9% less, so the last two or three weeks matter most). A goalie who hasn't played at all loses share too. Tested on 11 past seasons, this beat a plain season-to-date update at 7 of 8 checkpoints. It still moves more slowly than a hot streak looks on purpose: backups who had started 4 of their team's last 5 around this point went on to make about half the starts the rest of the way, not all of them.</li>
    <li><b>Goalies in your lineup:</b> a skater with a game plays, but a goalie only scores when he starts, and you can see who's starting before your lineup locks (a minute before each game). So the site doesn't just hand your 2 goalie spots to your 2 best goalies. Each night, every goalie of yours with a game has a chance to start (his share of his team's starts), and you play whichever ones do, up to 2. A 3rd or 4th goalie counts nearly every time he starts, because it's rare that 3 of yours start on the same night. Before Nov 12 the site gave the spots to the 2 best goalies every night, so extra goalies looked like free drops.</li>
    <li><b>Hurt goalies and crowded nets:</b> one goalie starts each game, so a team's healthy goalies can't add up to more than about 97% of its starts. When a goalie is out, the healthy ones split what's left after whoever else is starting (the refresh job records every team's starting goalie, game by game, so a call-up who's getting the net counts). When everyone is healthy and their shares add up to more than that, usually because a goalie just came back and his stand-ins piled up starts, all of them are scaled down to fit. Call-ups who are starting but aren't in this site's player list show up at the top of Pickups if they're free agents.</li>
    <li><b>Playing time:</b> every projection assumes a number of games. Once the season starts that moves with what he's actually played, quickly when he's playing more than expected (a rookie projected for 36 games who has played all 17) and slowly when he's playing less (a regular back from an injury mostly plays from here, but a bit less than planned). It's only done for players who are in the lineup now; the injury report covers the rest. Tested on five past seasons, it cut the miss on rest-of-season games played by about a fifth.</li>
    <li><b>Trades in the real NHL:</b> the refresh job checks every player's current team, so a traded player moves to his new team's schedule here and goalies are grouped with their real partners. His card says when he's moved.</li>
    <li><b>Not playing lately</b> means his team played 3 or more games in the last 10 days and he didn't play: usually an injury or healthy scratch.</li>
  </ul>
  <h3>Words you'll see</h3>
  <ul>
    <li><b>Power play (PP1, PP2):</b> when the other team has a player in the penalty box. The top unit (PP1) gets the best scoring chances.</li>
    <li><b>Top line / 3rd line:</b> forwards play in groups of three. The top line plays the most and scores the most.</li>
    <li><b>Starter vs backup goalie:</b> starters play roughly 55 to 65 games; backups play the rest.</li>
    <li><b>IR (injured reserve):</b> 4 extra roster spots for injured players that don't count toward your 18.</li>
    <li><b>Keepers:</b> each team keeps 7 players for next season (1 C, 2 W, 2 D, 1 G and 1 more skater). The Trades tab marks each team's likely keepers with a K.</li>
  </ul>
  <h3>This league's scoring</h3>
  <p>Head-to-head points, one matchup a week. ${META.firstPlayoff - 1} regular-season weeks, then ${META.playoffTeams} teams make the playoffs (the last round runs two weeks). Lineups: ${CAP.C} centers, ${CAP.W} wingers, ${CAP.D} defensemen, ${CAP.G} goalies, and ${BENCH} bench spots, set every day.</p>
  <div class="tablewrap"><table><thead><tr><th>Skater stat</th><th>Center</th><th>Wing</th><th>Defense</th></tr></thead><tbody>
    ${row("Goal", sc.C.g, sc.W.g, sc.D.g)}${row("Assist", sc.C.a, sc.W.a, sc.D.a)}${row("Faceoff win", sc.C.fow, sc.W.fow, sc.D.fow)}
    ${row("Hat trick (bonus)", sc.common.ht, sc.common.ht, sc.common.ht)}${row("Plus/minus", sc.common.pm, sc.common.pm, sc.common.pm)}${row("Penalty minute", sc.common.pim, sc.common.pim, sc.common.pim)}
    ${row("Hit", sc.common.hit, sc.common.hit, sc.common.hit)}${row("Blocked shot", sc.common.blk, sc.common.blk, sc.common.blk)}
  </tbody></table></div>
  <div class="tablewrap"><table><thead><tr><th>Goalie stat</th><th>Points</th></tr></thead><tbody>
    <tr><td>Win</td><td>${sc.goalie.w}</td></tr><tr><td>Save</td><td>${sc.goalie.sv}</td></tr><tr><td>Goal against</td><td>${sc.goalie.ga}</td></tr><tr><td>Shutout</td><td>${sc.goalie.so}</td></tr><tr><td>Goal / assist</td><td>${sc.goalie.g} / ${sc.goalie.a}</td></tr>
  </tbody></table></div>
  <p><b>What that means:</b> defensemen get 4 points for every goal and assist. Centers who take lots of faceoffs pile up points (a heavy-faceoff center wins 700+ a season, about 175 points). Shots on goal and power-play points aren't scored. Goalies earn about 5 points a game, so starts matter most.</p>

  <h3>Projected points</h3>
  <p>Built in two steps from the NHL's own stats, going back to 2010-11.</p>
  <ul>
    <li><b>Step 1, a base projection</b> from the last three seasons: recent seasons count most, goals come from shot volume times career finishing, small samples get pulled toward a typical player, and age matters (still improving at 23 and under, slipping after 30).</li>
    <li><b>Step 2, a learning model</b> trained on 13 seasons of "what we projected vs. what happened." It catches shooting luck, ice time and power-play time, and unrepeatable on-ice scoring rates.</li>
    <li><b>Goalies:</b> starts come from recent workload and how many goalies on his team want the same net. Then totals are pulled toward the middle, because top projected goalies kept coming in lower in testing.</li>
  </ul>

  <h3>The ${META.experts.n} analyst sources</h3>
  <p>On top of our stats, every player's number is pulled toward a consensus of these sources: ${META.experts.sources.map(esc).join("; ")}. The consensus sets <i>who</i> is better than whom at each position. Our model still decides how much each position is worth in this league's scoring, because none of those rankings use this league's rules (faceoffs, hits and 4-point defensemen).</p>
  <p><b>How far each player moves toward the analysts was tested, not guessed.</b> We lined up four seasons of preseason expert rankings (2022-23 to 2025-26: Daily Faceoff, Razzball, The Hockey News, FantraxHQ, theScore and a multi-site consensus) against what actually happened in this league's scoring. "Rank match" is 1 for a perfect ranking; "miss" is the average season-total miss in points.</p>
  <div class="tablewrap"><table><thead><tr><th>4 past seasons</th><th>Rank match</th><th>Miss</th></tr></thead><tbody>
    <tr><td>Skaters: analysts</td><td>${ex.cons.rho}</td><td>${ex.cons.mae}</td></tr>
    <tr><td>Skaters: our model</td><td>${ex.model.rho}</td><td>${ex.model.mae}</td></tr>
    <tr><td>Skaters: blend used here</td><td class="hl">${ex.blend.rho}</td><td class="hl">${ex.blend.mae}</td></tr>
    <tr><td>Goalies: analysts</td><td>${ex.goalies.cons.rho}</td><td>${ex.goalies.cons.mae}</td></tr>
    <tr><td>Goalies: our model</td><td>${ex.goalies.model.rho}</td><td>${ex.goalies.model.mae}</td></tr>
    <tr><td>Goalies: blend used here</td><td class="hl">${ex.goalies.blend.rho}</td><td class="hl">${ex.goalies.blend.mae}</td></tr>
  </tbody></table></div>
  <p>So the analysts add something, but less than you'd think for this league: their rankings are built for category leagues. The pull is bigger where they know more than stats can:</p>
  <ul>
    <li><b>Young players, short track records and players on new teams:</b> 35% of the way toward the analysts.</li>
    <li><b>Most other skaters:</b> 20%.</li>
    <li><b>Centers:</b> 5%. Their faceoff points are invisible to category rankings, and in testing the analysts' view of centers added almost nothing.</li>
    <li><b>Goalies:</b> 65%. Analysts know depth charts and new starters, and for goalies they beat our stats (best mix was mostly analysts).</li>
    <li><b>Rookies:</b> 60%. There's little NHL data to go on.</li>
  </ul>
  <p>Each player's card shows our number, the analysts' number and the blend.</p>

  <h3>The 84-game season and injuries</h3>
  <p>The NHL plays 84 games this season, but Fantrax's last week ends ${esc(dLabel(SEASON_END, { month: "long", day: "numeric" }))}, so each team has 80 to 82 games that count here. Every projection uses the real schedule. Hurt players lose the games their team plays before their expected return, and a hurt goalie's starts go to his teammates. The list starts from camp news as of ${esc(META.newsAsOf)} and is updated several times a day from ESPN's NHL injury report (status, body part and expected return), so lineups, pickups, trades and the matchup adjust on their own when someone gets hurt or comes back. Camp news on each card (lines, power-play units, new teams) comes from beat writers and fantasy analysts, with the source named.</p>

  <h3>My team, trades and pickups</h3>
  <ul>
    <li><b>Night by night.</b> Every night, your best lineup is picked from the players who have a game, respecting ${CAP.C} C, ${CAP.W} W, ${CAP.D} D and ${CAP.G} G. On busy nights some good players sit; on quiet nights slots stay empty. That's why games played and roster balance matter as much as raw points.</li>
    <li><b>Roster limits.</b> A team can carry ${META.roster.max} players plus 4 IR spots, and only injured or suspended players can sit on IR. So on any night, only a team's best ${META.roster.max} healthy players count (fewer if it has more than 4 injured). When a team's injured players come back, its weakest players drop out of the projection as if cut. A team listing 23 names doesn't get credit for 23.</li>
    <li><b>Starts, not just games.</b> A player's value to a team is the points he scores on nights he'd actually be in its lineup. On busy nights some good players sit, so a deep team's 5th center might start only half his games. My team and League show each player's projected starts.</li>
    <li><b>The matchup</b> is the same calculation for both teams over this week's schedule. Goalies are counted at their chance of starting, so it assumes you don't know the starter in advance.</li>
    <li><b>Pickups</b> test every good free agent in your real lineup against your easiest drops, over the rest of the season or just this week. "Easiest to drop" means the player whose removal costs your lineup the fewest points.</li>
    <li><b>Trades</b> are judged two ways at once. <i>This season:</i> the rest of the season is replayed night by night for both rosters, with a team that ends up a player short picking up its best free agent and a team with one too many dropping its least useful player. <i>Next season:</i> the 7 keepers each team would carry (1 C, 2 W, 2 D, 1 G, 1 more skater) using next season's projection with the age effect, plus the 2027 picks it holds, each valued at where it's likely to land. "What counts for you" sets how much next season weighs (half, by default). Every team is first given the free-agent pickups it could make anyway, so a trade only gets credit for what waivers can't give. The <b>deal desk</b> tries single players, pairs, picks, and player-plus-pick packages from every team. The <b>name-value check</b> is one way: the other team must get at least 80% of what it gives by the experts' view (stars worth more than two lesser players, value to the power 1.5), so nothing suggested asks them to overpay; you're told when you'd be selling below market. <b>To even it</b> suggests the one extra player or pick that brings both sides' gains closest together. <b>Ways to make it happen</b> (under any deal you set up) tries adding one or two of your non-keepers or a late pick, swapping a piece, or asking for more, and picks an opener, a step up if they want more, free sweeteners, and the most you should give. "How it looks to them" blends the experts' preseason value with this season's points per game (up to half weight after 10 games), because most managers judge by both: a hot start makes your player look bigger, a cold start makes theirs look smaller.</li>
    <li><b>Where you stand</b> ranks each position by the points your starters there are projected to score the rest of the season.</li>
    <li><b>Rosters, standings and draft picks come from Fantrax.</b> Fantrax's open data feed started requiring an API key in December 2026, so they're now read from the league's public Fantrax pages by the refresh job, about every hour from late morning to evening (Eastern) and every three hours overnight. A pickup or drop shows up after the next refresh; the time next to "Rosters from Fantrax" at the top says how fresh they are.</li>
    <li><b>Injuries.</b> When one of your players gets hurt, he's left out of your lineups until his expected return and the to-do list tells you what to do (move him to IR, who to pick up). A player on IR opens a roster spot: pickups then need no drop until he's back, and the points shown count the drop you'll have to make when he returns. The site never changes anything in Fantrax; you make the moves there.</li>
  </ul>

  <h3>How accurate is it?</h3>
  <p>Every number below comes from projecting past seasons using only the seasons before them, then checking against what happened, in this league's scoring. Lower "miss" is better; for "ranking agreement," 1 would be perfect.</p>
  <div class="tablewrap"><table><thead><tr><th></th><th>This model</th><th>Step 1 only</th><th>Last season again</th></tr></thead><tbody>
    <tr><td>Skaters: points-per-game miss</td><td class="hl">${bt.skaters.model.ppg}</td><td>${bt.skaters.v1.ppg}</td><td>${bt.skaters.naive.ppg}</td></tr>
    <tr><td>Skaters: season-total miss, top 300</td><td class="hl">${bt.skaters.model.tot}</td><td>${bt.skaters.v1.tot}</td><td>${bt.skaters.naive.tot}</td></tr>
    <tr><td>Skaters: ranking agreement, top 300</td><td class="hl">${bt.skaters.model.rho}</td><td>${bt.skaters.v1.rho}</td><td>${bt.skaters.naive.rho}</td></tr>
    <tr><td>Goalies: points-per-game miss</td><td class="hl">${bt.goalies.model.ppg}</td><td>${bt.goalies.v1.ppg}</td><td>${bt.goalies.naive.ppg}</td></tr>
    <tr><td>Goalies: season-total miss, top 60</td><td class="hl">${bt.goalies.model.tot}</td><td>${bt.goalies.v1.tot}</td><td>${bt.goalies.naive.tot}</td></tr>
  </tbody></table></div>
  <p>Skaters were tested on ${bt.skaters.n_seasons} seasons (${esc(bt.seasons)}) and goalies on ${bt.goalies.n_seasons}. Hockey is noisy: a typical top-300 skater's season total is still off by about ${Math.round(bt.skaters.model.tot)} points, mostly from injuries and role changes nobody sees coming.</p>

  <h3>What it doesn't know</h3>
  <ul>
    <li>Nightly starting goalies and late scratches.</li>
    <li>Line and power-play changes after ${esc(META.newsAsOf)} until they show up in ice time, and NHL trades after that date.</li>
    <li>Exact return dates. The injury report's dates are estimates; a player still listed after his date is treated as out one more day at a time.</li>
    <li>Three-team trades, and 2028 picks (Fantrax only allows trading one draft ahead).</li>
  </ul>
  </div>`;
  const td = $("#toDeep"); if (td) td.onclick = () => { const x = document.getElementById("deep"); if (x) x.scrollIntoView({ behavior: "smooth", block: "start" }); };
  el.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
}

function posValueRows() {
  return SLOTS.map((s) => {
    const xs = B.players.filter((p) => (s === "G" ? p.slot === "G" : p.slotpts && p.slotpts[s] != null) && p.pts).map((p) => (s === "G" ? p.pts : p.slotpts[s])).sort((a, b) => b - a);
    const v = (k) => (xs.length >= k ? sgn(xs[k - 1] - WL[s]) : "–");
    return `<tr><td>${POSNAME[s]}</td><td>${v(1)}</td><td>${v(12)}</td><td>${v(24)}</td><td>${CAP[s]}</td></tr>`;
  }).join("");
}

/* ---------------- tabs, theme, toast ---------------- */
function setTab(t) {
  if (t !== "trades") document.body.classList.remove("trayup");
  if (!TABS.includes(t)) t = "team";
  S.tab = t; LS.set("zb-tab", t);
  document.querySelectorAll("nav.tabs button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === t));
  document.querySelectorAll("main > section").forEach((s) => (s.hidden = s.id !== "tab-" + t));
  renderTab();
  window.scrollTo({ top: 0 });
}
function renderTab() {
  if (S.tab === "team") renderTeam();
  else if (S.tab === "trades") renderTrades();
  else if (S.tab === "adds") renderAdds();
  else if (S.tab === "board") renderBoard();
  else if (S.tab === "league") renderLeague();
  else if (S.tab === "how") renderHow();
}
function renderAll() { renderStrip(); renderTab(); }
let toastTimer = null;
function toast(msg) {
  const t = $("#toast");
  $("#toastMsg").textContent = msg; $("#toastBtn").hidden = true;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 5000);
}
function initTheme() {
  const saved = LS.get("zb-theme", null);
  if (saved) document.documentElement.dataset.theme = saved;
  $("#themeBtn").onclick = () => {
    const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
    const nx = cur === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = nx; LS.set("zb-theme", nx);
  };
}

/* ---------------- live rosters ---------------- */
async function fx(ep, qs) {
  const r = await fetch(`${FX}${ep}?${qs || "leagueId=" + META.leagueId}`, { cache: "no-store" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}
let syncing = false;
// Fantrax's external API (fxea) started answering "This API requires an API key" in December 2026. Rosters, picks and
// standings now also come from the refresh job (live.json "fx", read from Fantrax's public league pages, about hourly
// in the daytime). The site still tries fxea first in case it opens up again; once it says a key is needed it stops
// asking for the rest of the visit and uses the refresh copy.
let FX_LOCKED = false;
function applyFx(rr, dp, st, at, src) {
  const own = {}, status = {};
  for (const [tid, t] of Object.entries(rr.rosters)) {
    for (const it of t.rosterItems || []) { own[it.id] = tid; status[it.id] = it.status; }
    if (t.teamName && TEAMS[tid] && TEAMS[tid].name !== t.teamName) TEAMS[tid].name = t.teamName;   // managers rename teams
  }
  if (dp && Array.isArray(dp.futureDraftPicks) && dp.futureDraftPicks.length) {
    const yr = Math.min(...dp.futureDraftPicks.map((x) => x.year));
    const nx = dp.futureDraftPicks.filter((x) => x.year === yr).map((x) => ({ k: x.year + ":" + x.originalOwnerTeamId + ":" + x.round, y: x.year, r: x.round, orig: x.originalOwnerTeamId, own: x.currentOwnerTeamId }))
      .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
    if (JSON.stringify(nx) !== JSON.stringify(PICKS)) { PICKS = nx; clearCaches(); }
  }
  if (Array.isArray(st) && st.length) { const pf = {}; st.forEach((x) => { if (x.teamId) pf[x.teamId] = x.totalPointsFor || 0; }); if (JSON.stringify(pf) !== PTS_SIG) { PTS_FOR = pf; PTS_SIG = JSON.stringify(pf); clearCaches(); } }
  if (JSON.stringify(own) !== JSON.stringify(S.live.owners || {}) || JSON.stringify(status) !== JSON.stringify(S.live.status || {})) clearCaches();
  S.live.owners = own; S.live.status = status;
  S.live.at = at; S.live.src = src; S.live.err = null; S.live.fails = 0;
  if (Object.keys(own).some((id) => !PL.has(id)) && !EXTRA) {
    if (LIVE && LIVE.fx && LIVE.fx.players) { EXTRA = LIVE.fx.players; S.lastSig = ""; } else loadExtra();
  }
}
function applyFxCopy() {
  const f = LIVE && LIVE.fx;
  if (!f || !f.rosters || !Object.keys(f.rosters).length) return false;
  applyFx({ rosters: f.rosters }, f.picks, f.standings, Date.parse(f.at) || Date.now(), "refresh");
  return true;
}
async function sync() {
  if (syncing) return;
  syncing = true;
  try {
    if (FX_LOCKED) throw new Error("key");
    const [rr, dp, st] = await Promise.all([fx("getTeamRosters"), fx("getDraftPicks").catch(() => null), fx("getStandings").catch(() => null)]);
    if (rr && rr.error && /API key/i.test(rr.error.message || "")) { FX_LOCKED = true; throw new Error("key"); }
    if (!rr || !rr.rosters) throw new Error("no rosters");
    applyFx(rr, dp && dp.futureDraftPicks ? dp : null, Array.isArray(st) ? st : null, Date.now(), "fantrax");
  } catch (e) {
    if (!applyFxCopy()) { S.live.err = String(e.message || e); S.live.fails++; }
  } finally {
    syncing = false;
  }
  afterSync();
}
async function loadLive() {
  liveAt = Date.now();
  for (const url of [META.live.raw + "?t=" + Math.floor(Date.now() / 300000), META.live.local + "?t=" + Math.floor(Date.now() / 300000)]) {
    try {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) continue;
      const d = await r.json();
      if (!d || !d.players) continue;
      if (!LIVE || d.generated !== LIVE.generated) { LIVE = d; applyTeams(); applyInjuries(); if (S.live.src !== "fantrax") applyFxCopy(); clearCaches(); S.lastSig = ""; afterSync(); }
      return;
    } catch (e) { /* try the next copy */ }
  }
}
setInterval(loadLive, 30 * 60 * 1000);
let liveAt = 0;
document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - liveAt > 10 * 60 * 1000) loadLive(); });
let extraLoading = false;
async function loadExtra() {
  if (extraLoading || EXTRA) return;
  extraLoading = true;
  try { EXTRA = await fx("getPlayerIds", "sport=NHL"); S.lastSig = ""; afterSync(); } catch (e) { /* names only */ } finally { extraLoading = false; }
}
function afterSync() {
  renderStrip();
  const ts = $("#teamSel");
  if (ts) for (const o of ts.options) { const t = TEAMS[o.value]; if (t && o.textContent !== t.name) o.textContent = t.name; }
  const sig = [JSON.stringify(S.live.owners), JSON.stringify(S.live.status), S.team, !!EXTRA, todayET(), LIVE ? LIVE.generated : "", pickSig(), JSON.stringify(PTS_FOR), META.teams.map((t) => t.name).join()].join("|");
  if (sig !== S.lastSig) {
    const first = !S.lastSig;
    S.lastSig = sig;
    const ae = document.activeElement;
    if (!(ae && ae.id === "q") || first) renderTab(); else renderBoardList();
  }
  schedule();
}
let timer = null;
function schedule() {
  clearTimeout(timer);
  if (document.hidden) return;
  let ms = 3 * 60 * 1000;
  if (S.live.fails) ms = Math.min(5 * 60 * 1000, 15000 * 2 ** Math.min(S.live.fails, 4));
  timer = setTimeout(sync, ms);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); else clearTimeout(timer); });
setInterval(renderStrip, 30000);

let resetArmed = 0;
function confirmReset() {
  if (Date.now() - resetArmed < 4000) { resetArmed = 0; return true; }
  resetArmed = Date.now(); toast("Tap again to clear your stars and goalie starts"); return false;
}

/* ---------------- boot ---------------- */
function init() {
  initTheme();
  const sel = $("#teamSel");
  sel.innerHTML = META.teams.slice().sort((a, b) => a.name.localeCompare(b.name)).map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("");
  sel.value = S.team;
  sel.onchange = () => { S.team = sel.value; LS.set("zb-team", S.team); S.lastSig = ""; S.addOpen = null; clearCaches(); renderAll(); };
  document.querySelectorAll("nav.tabs button").forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
  $("#subline").textContent = `${META.season} · projections ${new Date(META.built).toLocaleDateString([], { month: "short", day: "numeric" })} · news ${dLabel(META.newsAsOf, { month: "short", day: "numeric" })}`;
  $("#foot").innerHTML = `Stats and schedule from the NHL. League and rosters from Fantrax (read-only). Injury statuses from ESPN's NHL injury report. Analyst rankings from ${META.experts.n} public sources, blended; no lists are reproduced here. Not affiliated with the NHL or Fantrax. <button class="btn" id="resetBtn" style="margin-left:6px;padding:4px 10px;font-size:12.5px">Clear my stars, goalie starts and hidden players</button>`;
  $("#resetBtn").onclick = () => {
    if (!confirmReset()) return;
    S.stars = {}; S.gsOv = { ...GS_CALLS }; S.kHide = {}; LS.set("zb-stars", {}); LS.set("zb-gs", {}); LS.set("zb-khide", {});
    buildGoalieBoost(); clearCaches(); S.lastSig = ""; renderAll(); toast("Cleared stars, goalie starts and hidden players");
  };
  boardShell();
  const hash = location.hash.replace("#", "");
  if (TABS.includes(hash)) S.tab = hash;
  setTab(S.tab);
  renderStrip();
  sync();
  loadLive();
}
init();
})();
