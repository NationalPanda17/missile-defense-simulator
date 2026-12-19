import { describe, expect, it } from 'vitest';
import {
  EQUIPMENT_MAP, RAID_HEDGE, REPLAN, isEffector, proposeDefense, advance, alertActive, autoReserveWave, computerDefends, computerDefense, computerOrders, createInitialState, defaultSettings, execute,
  exportJSON, importJSON, raidSettings, replanMove, reserveProblem, type Raid, type SimState,
} from '../src/engine';

const raid = (over: Partial<Raid> = {}): Raid => ({
  region: 'AFR', seed: 12, attacker: true, reserve: 240,
  waves: [{ atHour: 6, axis: 'west', tracks: { rocket: 20, slowDrone: 10 } }, { atHour: 16, axis: 'west', tracks: { fastDrone: 8 } }],
  ...over,
});
function start(r: Raid): SimState {
  const s = createInitialState(raidSettings(r, defaultSettings('training')));
  for (const p of computerDefense(s, r.region)) execute(s, { type: 'deploy', equipmentId: p.equipmentId, region: r.region, x: p.x, y: p.y });
  execute(s, { type: 'setAutoResupply', region: r.region, on: true });
  execute(s, { type: 'beginPhase' });
  return s;
}
/** Play to the end, sending the reserve as soon as every written wave has landed. */
function play(s: SimState, each?: (s: SimState) => void) {
  for (let i = 0; i < 400 && s.status === 'running'; i++) {
    const t = s.tactical!;
    if (s.settings.raid?.reserve && !t.reserveSpent && t.waves.every((w) => w.applied)) {
      const w = autoReserveWave(s);
      if (w && !reserveProblem(s, w)) execute(s, { type: 'commitReserve', wave: w });
    }
    advance(s, 1);
    each?.(s);
  }
  return s;
}

describe('the computer defender re-plans during a raid', () => {
  it('only acts when the computer is the defender', () => {
    expect(computerDefends(start(raid()))).toBe(true);
    const human = play(start(raid({ attacker: undefined, defender: 2 })));
    expect(computerDefends(human)).toBe(false);
    expect(computerOrders(human)).toEqual([]);
    expect(human.commands.some((c) => c.kind === 'alert' || c.kind === 'redeploy')).toBe(false);
    const code = play(start(raid({ attacker: undefined, byCode: true })));
    expect(computerOrders(code)).toEqual([]);
  });

  it('raises the alert before each launch, so it is in force when the wave is decided', () => {
    const s = start(raid());
    const alertAtLaunch: boolean[] = [];
    const seen = new Set<string>();
    play(s, (x) => { for (const w of x.tactical!.waves) if (w.resolved && !seen.has(w.id)) { seen.add(w.id); alertAtLaunch.push(alertActive(x, 'AFR')); } });
    expect(alertAtLaunch.length).toBe(3); // two written waves and the reserve
    expect(alertAtLaunch.every(Boolean)).toBe(true);
    expect(computerOrders(s).some((o) => o.text.includes('alert for the launch'))).toBe(true);
  });

  it('answers a committed reserve before it launches: alert up and magazines topped up', () => {
    // A single early wave, so no alert is still running from an earlier launch when the reserve is committed.
    const s = start(raid({ waves: [{ atHour: 6, axis: 'west', tracks: { rocket: 20, slowDrone: 10 } }] }));
    while (!s.tactical!.waves.every((w) => w.applied)) advance(s, 1);
    while (alertActive(s, 'AFR')) advance(s, 1);
    // Fire off some rounds' worth: a magazine that is not full but above the half that automatic resupply waits for.
    const dep = s.tactical!.deployments.find((d) => isEffector(EQUIPMENT_MAP.get(d.equipmentId)!) && !d.transit && d.reloadRemaining === undefined && EQUIPMENT_MAP.get(d.equipmentId)!.magazine < 900)!;
    const mag = EQUIPMENT_MAP.get(dep.equipmentId)!.magazine;
    dep.stock = Math.ceil(mag * 0.75);
    const w = autoReserveWave(s)!;
    expect(execute(s, { type: 'commitReserve', wave: w }).ok).toBe(true);
    const reserve = s.tactical!.waves[s.tactical!.waves.length - 1];
    expect(reserve.forecast).toBe(false);
    advance(s, 1); // the hour the reserve launches
    expect(reserve.resolved).toBe(true);
    expect(alertActive(s, 'AFR')).toBe(true);
    expect(dep.reloadRemaining !== undefined || dep.stock === mag).toBe(true);
    const orders = computerOrders(s).filter((o) => o.text.includes('reserve'));
    expect(orders.some((o) => o.text.includes('alert'))).toBe(true);
    expect(orders.some((o) => o.text.includes('topped up'))).toBe(true);
  });

  it('moves only systems that never fired, toward a site where threats got through, and never with a wave in the air', () => {
    const s = start(raid());
    const before = new Map(s.tactical!.deployments.map((d) => [d.id, [d.x, d.y]]));
    let movedInFlight = false;
    const firedBeforeMove = new Set<string>();
    play(s, (x) => {
      const t = x.tactical!;
      const flying = t.waves.some((w) => w.resolved && w.applied === false);
      for (const d of t.deployments) {
        if (!d.transit || d.transit.remaining !== d.transit.hours! - 1) continue; // ordered this hour
        if (flying) movedInFlight = true;
        if (t.waves.some((w) => w.applied && w.tracks.some((tr) => tr.fired?.some((f) => f.dep === d.id)))) firedBeforeMove.add(d.id);
      }
    });
    const moved = s.tactical!.deployments.filter((d) => { const b = before.get(d.id)!; return b[0] !== d.x || b[1] !== d.y; });
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.length).toBeLessThanOrEqual(REPLAN.maxMoves);
    expect(s.tactical!.computer!.moves).toBe(moved.length);
    expect(movedInFlight).toBe(false);
    expect([...firedBeforeMove]).toEqual([]);
    expect(moved.every((d) => isEffector(EQUIPMENT_MAP.get(d.equipmentId)!))).toBe(true);
    expect(computerOrders(s).filter((o) => o.text.includes('is moving to')).length).toBe(moved.length);
  });

  it('proposes no move before a wave has landed or when nothing got through', () => {
    const s = start(raid());
    expect(replanMove(s)).toBeNull();
    const quiet = start(raid({ reserve: undefined, waves: [{ atHour: 6, axis: 'west', tracks: { slowDrone: 1 } }] }));
    play(quiet);
    if (quiet.tactical!.waves[0].tracks.every((x) => x.outcome === 'stopped')) expect(quiet.tactical!.computer?.moves ?? 0).toBe(0);
  });

  it('pays the player’s prices and never overdraws', () => {
    const s = start(raid());
    let low = Infinity;
    play(s, (x) => { low = Math.min(low, x.credits); });
    expect(low).toBeGreaterThanOrEqual(0);
    const alerts = s.commands.filter((c) => c.kind === 'alert');
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts.every((c) => c.credits > 0)).toBe(true);
  });

  it('is deterministic and survives a save in the middle of the battle', () => {
    const a = play(start(raid()));
    const b = play(start(raid()));
    expect(computerOrders(a)).toEqual(computerOrders(b));
    const c = start(raid());
    for (let i = 0; i < 9; i++) advance(c, 1);
    const d = play(importJSON(exportJSON(c))!);
    expect(computerOrders(d)).toEqual(computerOrders(a));
    expect(d.tactical!.stats).toEqual(a.tactical!.stats);
  });
});

describe('the computer defender hedges its opening', () => {
  const quiet = (over: Partial<Raid> = {}): Raid => ({ region: 'EUR', seed: 4242, attacker: true, waves: [{ atHour: 8, axis: 'north', tracks: { cruise: 8 } }], ...over });
  const fresh = (r: Raid) => createInitialState(raidSettings(r, defaultSettings('training')));

  it('buys what the forecast calls for first, then cover the forecast does not ask for, within its share', () => {
    const s = fresh(quiet());
    const plain = proposeDefense(s, 'EUR', s.credits - 150);
    const hedged = computerDefense(s, 'EUR');
    // Everything the forecast alone would buy is still bought, in the same places.
    expect(hedged.filter((p) => plain.some((q) => q.equipmentId === p.equipmentId && q.x === p.x && q.y === p.y)).length).toBe(plain.length);
    const extra = hedged.filter((p) => !plain.some((q) => q.equipmentId === p.equipmentId && q.x === p.x && q.y === p.y));
    expect(extra.length).toBeGreaterThan(0);
    expect(extra.reduce((a, p) => a + p.cost, 0)).toBeLessThanOrEqual(Math.round(s.credits * RAID_HEDGE));
    // A raid of cruise missiles alone: the forecast asks for no rocket defense, the hedge buys some.
    expect(plain.some((p) => p.equipmentId === 'iron-dome')).toBe(false);
    expect(extra.some((p) => p.equipmentId === 'iron-dome' || p.equipmentId === 'skynex')).toBe(true);
    expect(hedged.reduce((a, p) => a + p.cost, 0)).toBeLessThan(s.credits - 150 + 1);
  });

  it('makes a wave of something the forecast hid cost the attacker more', () => {
    const raid = quiet({ waves: [{ atHour: 8, axis: 'north', tracks: { cruise: 4 } }, { atHour: 14, axis: 'south', tracks: { rocket: 30, slowDrone: 20 }, hidden: true }] });
    const run = (hedge: boolean) => {
      let through = 0;
      for (const seed of [11, 222, 3333, 44, 555]) {
        const s = fresh({ ...raid, seed });
        const plan = hedge ? computerDefense(s, 'EUR') : proposeDefense(s, 'EUR', s.credits - 150);
        for (const p of plan) execute(s, { type: 'deploy', equipmentId: p.equipmentId, region: 'EUR', x: p.x, y: p.y });
        execute(s, { type: 'beginPhase' });
        for (let i = 0; i < 400 && s.status === 'running'; i++) advance(s, 1);
        through += s.tactical!.waves[1].tracks.filter((x) => !x.decoy && x.outcome === 'leaked').length;
      }
      return through;
    };
    expect(run(true)).toBeLessThan(run(false));
  });

  it('leaves the defense proposed to a player in a campaign as it was', () => {
    const s = createInitialState(defaultSettings('campaign', { seed: 7 }));
    const region = s.tactical!.forecast[0];
    expect(proposeDefense(s, region, 600)).toEqual(proposeDefense(s, region, 600, 0));
    expect(computerDefense(s, region)).toEqual(proposeDefense(s, region, s.credits - 150));
  });
});

