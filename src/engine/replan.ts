// The computer defender during a raid it is defending (the author is watching): the orders a player would give
// once the fight is on. It uses only what a defender sees: launch warnings, what earlier waves did, and the
// notice that a reserve has been committed. Every order goes through execute(), at the player's prices.
import { TACTICAL_CONFIG } from './config';
import { EQUIPMENT_MAP, isEffector } from './equipment';
import { execute } from './actions';
import {
  alertActive, alertCost, canEngageClass, engageRange, incomingWaves, inCity, isUnlimited, placementError, redeployCost, redeployHours,
  resupplyCost, resupplyRounds, spotNear, warningHours,
} from './tactical';
import type { Deployment, SimState, Site, ThreatClass } from './types';

/** Is the computer defending this battle? Only a raid its author sent against the computer. */
export const computerDefends = (s: SimState) => !!s.settings.raid?.attacker && !!s.tactical?.enabled;

/** How the computer's orders are marked in the log. */
export const COMPUTER_SAYS = 'Computer defender: ';

/** The computer's orders so far, oldest first, for the author's debrief. */
export const computerOrders = (s: SimState): { t: number; text: string }[] =>
  s.log.filter((l) => l.text.startsWith(COMPUTER_SAYS)).map((l) => ({ t: l.t, text: l.text.slice(COMPUTER_SAYS.length) }));

/** The most systems the computer moves in one battle and after one wave, and how close to a site a system must already be to stay put. */
export const REPLAN = { maxMoves: 6, perLook: 3, closeKm: 20 };

/** A reserve wave has been committed and has not launched yet: the defender has been told one is forming. */
const reserveForming = (s: SimState) => !!s.tactical?.reserveSpent && s.tactical.waves.some((w) => !w.forecast && !w.resolved && w === s.tactical!.waves[s.tactical!.waves.length - 1]);

/**
 * A system that has sat out every wave so far, and the hard-hit site it could have defended: the move the computer
 * would make. Null when every system has fired, nothing got through, or the idle systems could not have helped.
 */
export function replanMove(s: SimState, skipSites: string[] = []): { dep: Deployment; site: Site; x: number; y: number } | null {
  const t = s.tactical;
  const raid = s.settings.raid;
  if (!t || !raid) return null;
  const landed = t.waves.filter((w) => w.applied);
  if (!landed.length) return null;
  // What got through, by site, and which kinds of threat did it.
  const lost = new Map<string, { damage: number; classes: Set<ThreatClass> }>();
  const fired = new Set<string>();
  for (const w of landed) for (const tr of w.tracks) {
    for (const f of tr.fired ?? []) fired.add(f.dep);
    if (tr.decoy || tr.depTarget || tr.outcome !== 'leaked') continue;
    const e = lost.get(tr.siteId) ?? { damage: 0, classes: new Set<ThreatClass>() };
    e.damage += tr.damage ?? TACTICAL_CONFIG.threatDamage[tr.cls];
    e.classes.add(tr.cls);
    lost.set(tr.siteId, e);
  }
  const worst = [...lost.entries()].sort((a, b) => b[1].damage - a[1].damage);
  const terrain = t.terrain?.[raid.region];
  for (const [siteId, hit] of worst) {
    const site = t.sites.find((x) => x.id === siteId);
    if (!site || site.integrity <= 0 || skipSites.includes(site.id)) continue;
    const idle = t.deployments.filter((d) => {
      const spec = EQUIPMENT_MAP.get(d.equipmentId)!;
      if (d.region !== raid.region || d.transit || fired.has(d.id) || !isEffector(spec)) return false;
      if (!isUnlimited(spec) && d.stock <= 0) return false;
      if (![...hit.classes].some((c) => canEngageClass(spec, c))) return false;
      // Already beside the site, or reaching it comfortably: moving it would change nothing.
      const dist = Math.hypot(d.x - site.x, d.y - site.y);
      return dist > REPLAN.closeKm && dist > engageRange(terrain, d, spec) * 0.5;
    }).sort((a, b) => Math.hypot(b.x - site.x, b.y - site.y) - Math.hypot(a.x - site.x, a.y - site.y) || a.id.localeCompare(b.id));
    for (const dep of idle) {
      const spec = EQUIPMENT_MAP.get(dep.equipmentId)!;
      for (let a = 0; a < 8; a++) {
        const r = TACTICAL_CONFIG.urban.km + 3;
        const q = spotNear(s, spec, raid.region, site.x + Math.cos((a / 8) * Math.PI * 2) * r, site.y + Math.sin((a / 8) * Math.PI * 2) * r);
        if (!q || inCity(terrain, spec, q[0], q[1]) || placementError(s, spec, raid.region, q[0], q[1])) continue;
        if (t.deployments.some((d) => d !== dep && Math.hypot(d.x - q[0], d.y - q[1]) < 3)) continue;
        return { dep, site, x: q[0], y: q[1] };
      }
    }
  }
  return null;
}

/**
 * Hourly, before the hour's launches: the computer defender's orders.
 * - A launch is expected, or a reserve is forming: top up every magazine that is not full, cheapest first.
 * - A launch is an hour away, or a reserve is forming: raise the alert.
 * - A wave has landed and no launch is close: move systems that never fired to the sites where most got through.
 */
export function computerReplan(s: SimState) {
  const t = s.tactical;
  const raid = s.settings.raid;
  if (!t || !raid || !computerDefends(s) || s.status !== 'running') return;
  const region = raid.region;
  const say = (text: string) => { s.log.push({ t: s.hour, level: 'info', text: `${COMPUTER_SAYS}${text}`, region }); };
  const reserve = reserveForming(s);
  const incoming = incomingWaves(s);
  const soon = incoming.filter((x) => !x.launched);

  if (reserve || soon.length) {
    const low = t.deployments.filter((d) => {
      const spec = EQUIPMENT_MAP.get(d.equipmentId)!;
      return d.region === region && !d.transit && d.reloadRemaining === undefined && isEffector(spec) && !isUnlimited(spec) && d.stock < spec.magazine && resupplyRounds(s, d) > 0;
    }).sort((a, b) => resupplyCost(a, resupplyRounds(s, a), s) - resupplyCost(b, resupplyRounds(s, b), s));
    let n = 0;
    for (const d of low) if (execute(s, { type: 'resupply', deploymentId: d.id }).ok) n++;
    if (n) say(`${reserve ? 'a reserve is forming' : 'a launch is expected'}, so it topped up ${n} magazine${n === 1 ? '' : 's'}.`);
  }

  if ((reserve || soon.some((x) => x.launchIn <= 1)) && !alertActive(s, region) && s.credits >= alertCost(s, region)) {
    if (execute(s, { type: 'raiseAlert', region }).ok) say(reserve ? 'it raised the alert against your reserve.' : 'it raised the alert for the launch.');
  }

  // Moving takes a system out of action for a few hours, so only between waves, and only a system that has not
  // fired a shot: if the next wave comes sooner than expected, nothing that was working is missing.
  // Nothing moves while a wave is in the air.
  const memo = (t.computer ??= { looked: [], moves: 0 });
  const last = [...t.waves].filter((w) => w.applied).sort((a, b) => b.atHour - a.atHour)[0];
  const hours = TACTICAL_CONFIG.emergencyRedeploy.sameRegionHours;
  if (last && !reserve && !incoming.length && warningHours(s, region) > hours && memo.moves < REPLAN.maxMoves && !memo.looked.includes(last.id)) {
    memo.looked.push(last.id); // one look per wave, whether or not it moves anything
    const sent: string[] = [];
    for (let i = 0; i < REPLAN.perLook && memo.moves < REPLAN.maxMoves; i++) {
      const m = replanMove(s, sent);
      if (!m || s.credits < redeployCost(region, region)) break;
      sent.push(m.site.id);
      const spec = EQUIPMENT_MAP.get(m.dep.equipmentId)!;
      if (!execute(s, { type: 'emergencyRedeploy', deploymentId: m.dep.id, region, x: m.x, y: m.y }).ok) continue;
      memo.moves += 1;
      say(`its ${spec.name} had not fired a shot, so it is moving to ${m.site.name}, where threats got through (${redeployHours(spec, region, region)}h).`);
    }
  }
}
