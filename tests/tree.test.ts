import { afterEach, describe, expect, it } from 'vitest';
import {
  CAMPAIGN_TREES, EQUIPMENT_MAP, STORIES, TACTICAL_CONFIG, TREE, applyCarry, carryOf, challengeOf, computeScore, createInitialState, execute, exportJSON, importJSON,
  treeNext, treeNodeOf, treeRecord, treeResult, treeStart, type ScenarioSettings, type SimState,
} from '../src/engine';

const HOLD = TREE.holdScore;
afterEach(() => { TREE.holdScore = HOLD; });

/** Play an operation to the end without giving an order. */
function play(settings: ScenarioSettings, during?: (s: SimState) => void): SimState {
  const s = createInitialState(settings);
  let guard = 0;
  while (s.status !== 'complete' && guard++ < 3000) {
    if (s.status === 'briefing') execute(s, { type: 'beginPhase' });
    during?.(s);
    execute(s, { type: 'advance', hours: 1 });
  }
  return s;
}
const first = () => treeStart('meridian', 'officer', 77)!;

describe('campaign tree: the shape of a war', () => {
  it('every road through a tree reaches an ending in the stated number of operations', () => {
    for (const tree of Object.values(CAMPAIGN_TREES)) {
      const walk = (id: string, depth: number) => {
        const n = tree.nodes[id];
        expect(n, id).toBeDefined();
        expect(n.act).toBe(depth);
        if (n.story) expect(STORIES[n.story]).toBeDefined();
        if (!n.next) { expect(depth).toBe(tree.acts); expect(n.ending?.held.title && n.ending.lost.title).toBeTruthy(); return; }
        expect(n.ending).toBeUndefined();
        walk(n.next.held, depth + 1);
        walk(n.next.lost, depth + 1);
      };
      walk(tree.start, 1);
    }
    expect(treeStart('nope', 'officer')).toBeNull();
  });

  it('starts as an ordinary campaign at the chosen difficulty, marked as the first operation', () => {
    const st = treeStart('meridian', 'commander', 5)!;
    expect(st.mode).toBe('campaign');
    expect(st.level).toBe('commander');
    expect(st.tree).toEqual({ id: 'meridian', node: 'open', path: [] });
    const s = createInitialState(st);
    expect(s.phases.length).toBe(4);
    expect(s.phases[0].situation).toContain('Meridian War');
    expect(s.phases[0].special[0]).toContain('operation 1 of 3');
    expect(s.tactical!.deployments).toEqual([]);
    expect(treeNext(s)).toBeNull(); // not fought yet
    expect(challengeOf(s)).toBeNull();
  });
});

describe('campaign tree: the result decides what comes next', () => {
  it('a lost operation leads down the harder road, a held one down the other', () => {
    const done = play(first());
    const lost = treeNext(done)!;
    expect(lost.step.held).toBe(false);
    expect(lost.step.score).toBeCloseTo(computeScore(done).total, 0);
    expect(lost.next!.node.id).toBe('winter');
    expect(lost.next!.settings.story).toBe('winter');
    expect(lost.next!.settings.enemy).toBe('fox');
    TREE.holdScore = 0;
    const held = treeNext(done)!;
    expect(held.step.held).toBe(true);
    expect(held.next!.node.id).toBe('islands');
    expect(held.next!.settings.tree!.path).toEqual([held.step]);
  });

  it('keeps the map but not the dice, and the difficulty, from one operation to the next', () => {
    const a = play(treeStart('meridian', 'recruit', 77)!);
    const n = treeNext(a)!.next!.settings;
    expect(n.mapSeed).toBe(77);
    expect(n.seed).not.toBe(77);
    expect(n.level).toBe('recruit');
    const b = createInitialState(n);
    const place = (s: SimState) => s.tactical!.sites.map((x) => [x.id, x.x, x.y, x.name]);
    expect(place(b)).toEqual(place(a));
    expect(b.tactical!.terrain).toEqual(a.tactical!.terrain);
    expect(b.tactical!.waves.map((w) => [w.region, w.atHour])).not.toEqual(createInitialState(treeStart('meridian', 'recruit', 77)!).tactical!.waves.map((w) => [w.region, w.atHour]));
  });

  it('the last operation ends the war, and the record averages every score', () => {
    let s = play(first());
    for (let i = 0; i < 2; i++) s = play(treeNext(s)!.next!.settings);
    expect(treeNodeOf(s.settings)!.act).toBe(3);
    const end = treeNext(s)!;
    expect(end.next).toBeUndefined();
    expect(end.ending!.title).toBe('Defeat');
    TREE.holdScore = 0;
    expect(treeNext(s)!.ending!.title).toBe('The Line Held');
    const rec = treeRecord(s)!;
    expect(rec.steps.map((x) => x.name)).toEqual(['Opening Moves', 'The Long Winter', 'Backs to the Wall']);
    expect(rec.average).toBeCloseTo(rec.steps.reduce((a, x) => a + x.score, 0) / 3, 1);
  });
});

describe('campaign tree: what carries over', () => {
  it('what is lost stays lost: damage is half repaired, destroyed sites are not rebuilt', () => {
    const done = play(first());
    const sites = done.tactical!.sites;
    expect(sites.some((x) => x.integrity < 100)).toBe(true); // nothing was defended
    sites[0].integrity = 0;
    sites[1].integrity = 40;
    sites[2].integrity = 100;
    const carry = carryOf(done);
    expect(carry.sites[sites[0].id]).toBe(0);
    expect(carry.sites[sites[1].id]).toBe(Math.round(40 + 60 * TREE.rebuild));
    expect(carry.sites[sites[2].id]).toBeUndefined();
    const next = createInitialState(treeNext(done)!.next!.settings);
    const at = (id: string) => next.tactical!.sites.find((x) => x.id === id)!.integrity;
    expect(at(sites[0].id)).toBe(0);
    expect(at(sites[1].id)).toBe(Math.round(40 + 60 * TREE.rebuild));
    expect(at(sites[2].id)).toBe(100);
    expect(next.phases[0].situation).toContain('destroyed and not rebuilt');
    // No wave of the next operation is aimed at a site that no longer exists.
    expect(next.tactical!.waves.every((w) => w.tracks.every((tr) => tr.siteId !== sites[0].id))).toBe(true);
  });

  it('regions and domains start partly recovered, not fresh', () => {
    const done = play(first());
    done.regions.EUR.stability = 30;
    done.regions.EUR.infrastructure = 20;
    const n = treeNext(done)!.next!.settings;
    expect(n.regionStability.EUR).toBe(Math.round(30 + (TREE.usual.stability - 30) * TREE.recover));
    expect(n.regionInfrastructure.EUR).toBe(Math.round(20 + (TREE.usual.infrastructure - 20) * TREE.recover));
    const next = createInitialState(n);
    expect(next.regions.EUR.stability).toBe(n.regionStability.EUR);
    for (const v of Object.values(n.domainCondition)) expect(v).toBeGreaterThanOrEqual(TREE.minCondition);
  });

  it('veterans come along with their record, at no cost, and only the best of them', () => {
    const settings = first();
    const s = createInitialState(settings);
    const site = s.tactical!.sites.find((x) => x.region === 'EUR')!;
    for (let i = 0; i < TREE.maxVeterans + 3; i++) {
      const r = execute(s, { type: 'deploy', equipmentId: 'skynex', region: 'EUR', x: site.x + 8 + i * 4, y: site.y + 8 });
      expect(r.ok, r.message).toBe(true);
    }
    const deps = s.tactical!.deployments;
    const vet = TACTICAL_CONFIG.veteran[TACTICAL_CONFIG.veteran.length - 1].kills;
    deps.forEach((d, i) => { d.kills = i === 0 ? vet - 1 : vet + i; });
    deps[1].callsign = 'Old Guard';
    let guard = 0;
    while (s.status !== 'complete' && guard++ < 3000) { if (s.status === 'briefing') execute(s, { type: 'beginPhase' }); execute(s, { type: 'advance', hours: 1 }); }
    const carry = carryOf(s);
    expect(carry.veterans.length).toBe(TREE.maxVeterans);
    expect(carry.veterans.every((v) => v.kills >= vet)).toBe(true);
    expect(carry.veterans[0].kills).toBeGreaterThanOrEqual(carry.veterans[1].kills);
    // Down the road fought in the north, EUR is at the front: they keep their ground.
    const n = treeNext(s)!.next!;
    expect(n.node.id).toBe('winter');
    const next = createInitialState(n.settings);
    expect(next.tactical!.deployments.length).toBe(TREE.maxVeterans);
    expect(next.credits).toBe(n.settings.startCredits);
    for (const d of next.tactical!.deployments) {
      expect(d.region).toBe('EUR');
      expect(d.kills).toBeGreaterThanOrEqual(vet);
      expect(d.stock).toBe(EQUIPMENT_MAP.get(d.equipmentId)!.magazine);
      expect(next.assets.some((a) => a.id === d.assetId)).toBe(true);
    }
    expect(next.phases[0].situation).toContain(`${TREE.maxVeterans} veteran units came with you`);
    // Down the other road the fight is elsewhere: they are moved to the front.
    TREE.holdScore = 0;
    const other = treeNext(s)!.next!;
    expect(other.node.id).toBe('islands');
    const moved = createInitialState(other.settings);
    expect(moved.tactical!.deployments.length).toBe(TREE.maxVeterans);
    expect(moved.tactical!.deployments.every((d) => STORIES.islands.regions.includes(d.region))).toBe(true);
  });

  it('carries a share of the credits, emergency funding after a loss, and research', () => {
    const done = play(first());
    done.credits = 10_000;
    done.research = ['r_reload'];
    done.resilience = 60;
    const lost = treeNext(done)!.next!.settings;
    expect(lost.tree!.carry!.credits).toBe(TREE.maxCredits + TREE.relief);
    TREE.holdScore = 0;
    const held = treeNext(done)!.next!.settings;
    expect(held.tree!.carry!.credits).toBe(TREE.maxCredits);
    done.credits = 100;
    expect(treeNext(done)!.next!.settings.tree!.carry!.credits).toBe(Math.round(100 * TREE.creditShare));
    const next = createInitialState(held);
    expect(next.research).toEqual(['r_reload']);
    expect(next.resilience).toBe(60);
  });

  it('skips anything in a carry that does not fit the game', () => {
    const settings = treeNext(play(first()))!.next!.settings;
    const bad = { ...settings, tree: { ...settings.tree!, carry: { ...settings.tree!.carry!, sites: { nowhere: 5, [`x`]: NaN } as Record<string, number>, veterans: [
      { equipmentId: 'death-star', region: 'EUR', x: 10, y: 10, kills: 99 },
      { equipmentId: 'skynex', region: 'XXX', x: 10, y: 10, kills: 99 },
      { equipmentId: 'skynex', region: 'EUR', x: -5000, y: 9e9, kills: 12.7 },
    ] as never, resilience: 9999, research: [1, 'r_reload'] as never } } };
    const s = createInitialState(bad);
    expect(s.tactical!.deployments.length).toBeLessThanOrEqual(1);
    expect(s.tactical!.deployments.every((d) => d.equipmentId === 'skynex' && d.region === 'EUR' && Number.isInteger(d.kills))).toBe(true);
    expect(s.resilience).toBeLessThanOrEqual(100);
    expect(s.research).toEqual(['r_reload']);
    const none = createInitialState({ ...settings, tree: { ...settings.tree!, carry: undefined } });
    applyCarry(none);
    expect(none.tactical!.deployments).toEqual([]);
  });
});

describe('campaign tree: saving and replaying', () => {
  it('plays the same war the same way, and a save in the middle of it keeps its place', () => {
    const a = play(first());
    const b = play(first());
    expect(treeResult(a)).toEqual(treeResult(b));
    expect(treeNext(a)!.next!.settings).toEqual(treeNext(b)!.next!.settings);
    const second = createInitialState(treeNext(a)!.next!.settings);
    const loaded = importJSON(exportJSON(second))!;
    expect(loaded.settings.tree).toEqual(second.settings.tree);
    expect(treeRecord(loaded)!.steps.length).toBe(1);
    // A finished operation saved and loaded still offers the same next one.
    const again = importJSON(exportJSON(a))!;
    expect(treeNext(again)!.next!.settings).toEqual(treeNext(a)!.next!.settings);
  });

  it('leaves ordinary campaigns exactly as they were', () => {
    const s = createInitialState({ ...first(), tree: undefined, mapSeed: undefined });
    expect(treeNext(s)).toBeNull();
    expect(treeRecord(s)).toBeNull();
    expect(s.phases[0].special.some((x) => x.includes('operation'))).toBe(false);
  });
});
