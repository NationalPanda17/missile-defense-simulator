// Campaign trees: a war fought as a chain of linked campaigns. How one operation ends decides which comes next, and
// the next one starts from what the last one left: damaged sites stay damaged, destroyed ones stay destroyed, and
// the units that earned a service record come along. Everything here is fictional.
import { ENEMY_STYLES, STORIES, TACTICAL_CONFIG } from './config';
import { EQUIPMENT_MAP, equipmentUpkeep } from './equipment';
import { TACTICAL_PRESETS } from './scenarios';
import { computeScore } from './scoring';
import { addDeployment, placementError, spotNear, veteranOf } from './tactical';
import { hash01 } from './weather';
import { defaultSettings, withLevel } from './world';
import { DOMAINS, REGION_IDS } from './types';
import type { CommandLevel, Domain, EnemyStyle, RegionId, ScenarioSettings, SimState, TreeCarry, TreeProgress, TreeStep } from './types';

/** The rules of carrying a war from one operation to the next. */
export const TREE = {
  /** The final score that counts as holding the line. Below it, the war goes the harder way. */
  holdScore: 65,
  /** Share of a damaged site's lost integrity that is rebuilt between operations. A destroyed site is not rebuilt. */
  rebuild: 0.5,
  /** Share of the way regions and domains drift back toward their usual state between operations. */
  recover: 0.6,
  /** Usual stability, infrastructure and asset condition (what a fresh campaign starts near). */
  usual: { stability: 72, infrastructure: 74, condition: 84 },
  /** The lowest average condition a domain starts the next operation with. */
  minCondition: 55,
  /** Units with a service record that come along, at most (the ones with the most threats stopped). */
  maxVeterans: 6,
  /** Share of the credits left at the end that are carried, and the most that can be. */
  creditShare: 0.25, maxCredits: 400,
  /** Emergency funding released when an operation is lost, so the harder road can still be walked. */
  relief: 300,
};

export interface TreeNode {
  id: string;
  name: string;
  act: number;
  /** How the operation opens: added to its first briefing. */
  text: string;
  story?: string;
  preset?: string;
  enemy: EnemyStyle;
  /** The operations that follow, or (for a last operation) how the war ends. */
  next?: { held: string; lost: string };
  ending?: { held: { title: string; text: string }; lost: { title: string; text: string } };
}

export interface CampaignTree { id: string; name: string; blurb: string; acts: number; start: string; nodes: Record<string, TreeNode> }

export const CAMPAIGN_TREES: Record<string, CampaignTree> = {
  meridian: {
    id: 'meridian', name: 'The Meridian War', acts: 3, start: 'open',
    blurb: 'Three linked campaigns. How each one ends decides the next, and what you lose stays lost: damaged sites, worn regions and spent stockpiles carry over, and so do the units that earned a service record.',
    nodes: {
      open: {
        id: 'open', name: 'Opening Moves', act: 1, enemy: 'planner',
        text: 'The Meridian War has begun. Marshal Venn opens it by the book: a mixed threat against the regions his planners think are weakest. How the network stands at the end of this operation decides where the war goes next.',
        next: { held: 'islands', lost: 'winter' },
      },
      islands: {
        id: 'islands', name: 'The Island Chain', act: 2, enemy: 'swarm', story: 'islands',
        text: 'Venn’s opening failed, and the war has been handed to General Halvard. He will not try to outfight the network: he means to bury the coastal chain in drones until its magazines are empty.',
        next: { held: 'last', lost: 'wall' },
      },
      winter: {
        id: 'winter', name: 'The Long Winter', act: 2, enemy: 'fox', story: 'winter',
        text: 'The opening went the enemy’s way, and Admiral Sorrel has been sent north to finish it before the thaw. The network he faces is the one the first operation left: whatever was not rebuilt is still down.',
        next: { held: 'last', lost: 'wall' },
      },
      last: {
        id: 'last', name: 'The Last Throw', act: 3, enemy: 'hunter', preset: 'high-arc',
        text: 'The enemy has one offensive left and Colonel Drax has been given it: fewer, heavier waves of ballistic missiles, and strikes on your radars to open the way for them. Hold through this and the war ends.',
        ending: {
          held: { title: 'Victory', text: 'The last offensive broke on the network and there was nothing behind it. The war ends on your terms, and the units that fought it all the way through will be remembered for it.' },
          lost: { title: 'Armistice', text: 'The last offensive did real damage, but it was the last. Both sides stop where they stand. The network is still there, and so is the bill for rebuilding it.' },
        },
      },
      wall: {
        id: 'wall', name: 'Backs to the Wall', act: 3, enemy: 'hunter', preset: 'long-night',
        text: 'The war has gone badly, and Colonel Drax means to end it by exhaustion: twice as many raids, heavy with cruise missiles, over three regions at once, and strikes on your radars to keep the gaps open. What is left of the network has to outlast him. Magazines and resupply will decide it.',
        ending: {
          held: { title: 'The Line Held', text: 'Against the odds the network held at the end. The enemy has spent what he had and the war closes in a stalemate that, after how it began, counts as a rescue.' },
          lost: { title: 'Defeat', text: 'The network could not be held together. The war ends on the enemy’s terms. The record shows where it was lost: read it, and fight it again.' },
        },
      },
    },
  },
};

export const treeOf = (settings: Pick<ScenarioSettings, 'tree'>): CampaignTree | undefined => (settings.tree ? CAMPAIGN_TREES[settings.tree.id] : undefined);
export const treeNodeOf = (settings: Pick<ScenarioSettings, 'tree'>): TreeNode | undefined => treeOf(settings)?.nodes[settings.tree!.node];

/** Settings for one operation of a war. The map is the same for every operation; everything random is not. */
function nodeSettings(tree: CampaignTree, node: TreeNode, level: CommandLevel, mapSeed: number, progress: TreeProgress): ScenarioSettings {
  const base = defaultSettings('campaign');
  const preset = TACTICAL_PRESETS.find((p) => p.id === node.preset);
  const step = progress.path.length;
  return withLevel({
    ...base, name: `${tree.name} · ${node.name}`, mapSeed, seed: step === 0 ? mapSeed : Math.floor(hash01(mapSeed, step, 0x7e) * 1e9),
    enemy: node.enemy, ...(node.story ? { story: node.story } : {}), ...(preset ? { tactical: { ...preset.settings } } : {}),
    tree: progress,
  }, level);
}

/** The first operation of a war. */
export function treeStart(treeId: string, level: CommandLevel, seed = Math.floor(Math.random() * 1e9)): ScenarioSettings | null {
  const tree = CAMPAIGN_TREES[treeId];
  if (!tree) return null;
  return nodeSettings(tree, tree.nodes[tree.start], level, seed, { id: tree.id, node: tree.start, path: [] });
}

/** How a finished operation went: its score, and whether the line held. */
export function treeResult(s: SimState): TreeStep | null {
  const node = treeNodeOf(s.settings);
  if (!node || s.status !== 'complete') return null;
  const sc = computeScore(s);
  return { node: node.id, score: Math.round(sc.total * 10) / 10, grade: sc.grade, held: sc.total >= TREE.holdScore };
}

const toward = (v: number, usual: number) => Math.round(v + (usual - v) * TREE.recover);

/** What a finished operation leaves for the next one. */
export function carryOf(s: SimState): TreeCarry {
  const t = s.tactical;
  const sites: Record<string, number> = {};
  for (const x of t?.sites ?? []) {
    if (x.integrity >= 100) continue;
    sites[x.id] = x.integrity <= 0 ? 0 : Math.round(x.integrity + (100 - x.integrity) * TREE.rebuild);
  }
  const veterans = (t?.deployments ?? [])
    .filter((d) => veteranOf(d) && s.assets.some((a) => a.id === d.assetId))
    .sort((a, b) => (b.kills ?? 0) - (a.kills ?? 0) || a.id.localeCompare(b.id))
    .slice(0, TREE.maxVeterans)
    .map((d) => ({ equipmentId: d.equipmentId, region: d.transit?.region ?? d.region, x: d.transit?.x ?? d.x, y: d.transit?.y ?? d.y, kills: d.kills ?? 0, ...(d.callsign ? { callsign: d.callsign } : {}), ...(d.loadout ? { loadout: d.loadout } : {}) }));
  const stability: Partial<Record<RegionId, number>> = {};
  const infrastructure: Partial<Record<RegionId, number>> = {};
  for (const r of REGION_IDS) {
    stability[r] = toward(s.regions[r].stability, TREE.usual.stability);
    infrastructure[r] = toward(s.regions[r].infrastructure, TREE.usual.infrastructure);
  }
  const condition: Partial<Record<Domain, number>> = {};
  for (const d of DOMAINS) {
    const own = s.assets.filter((a) => a.domain === d && a.role !== 'defense');
    if (own.length) condition[d] = Math.max(TREE.minCondition, toward(own.reduce((a, x) => a + x.condition, 0) / own.length, TREE.usual.condition));
  }
  return {
    sites, veterans, stability, infrastructure, condition,
    credits: Math.min(TREE.maxCredits, Math.max(0, Math.round(s.credits * TREE.creditShare))) + (treeResult(s)?.held === false ? TREE.relief : 0),
    resilience: s.resilience, modernization: s.modernization,
    ...(s.research?.length ? { research: [...s.research] } : {}), ...(s.industry ? { industry: s.industry } : {}),
  };
}

/** What follows a finished operation: the next one's settings, or the war's ending. Null while it is still being fought. */
export function treeNext(s: SimState): { step: TreeStep; next?: { node: TreeNode; settings: ScenarioSettings }; ending?: { title: string; text: string } } | null {
  const tree = treeOf(s.settings);
  const node = treeNodeOf(s.settings);
  const step = treeResult(s);
  if (!tree || !node || !step) return null;
  if (!node.next) return { step, ending: node.ending?.[step.held ? 'held' : 'lost'] };
  const next = tree.nodes[step.held ? node.next.held : node.next.lost];
  const carry = carryOf(s);
  const progress: TreeProgress = { id: tree.id, node: next.id, path: [...s.settings.tree!.path, step], carry };
  const settings = nodeSettings(tree, next, s.settings.level ?? 'officer', s.settings.mapSeed ?? s.settings.seed, progress);
  return {
    step,
    next: {
      node: next,
      settings: {
        ...settings, startCredits: settings.startCredits + carry.credits,
        regionStability: carry.stability, regionInfrastructure: carry.infrastructure, domainCondition: carry.condition,
      },
    },
  };
}

/** The war so far, with the average score of the operations fought. */
export function treeRecord(s: SimState): { steps: (TreeStep & { name: string; act: number })[]; average: number | null } | null {
  const tree = treeOf(s.settings);
  if (!tree) return null;
  const now = treeResult(s);
  const steps = [...s.settings.tree!.path, ...(now ? [now] : [])].map((x) => ({ ...x, name: tree.nodes[x.node]?.name ?? x.node, act: tree.nodes[x.node]?.act ?? 0 }));
  return { steps, average: steps.length ? Math.round((steps.reduce((a, x) => a + x.score, 0) / steps.length) * 10) / 10 : null };
}

/**
 * Start an operation from what the last one left (called while a new game is being built, before its first waves
 * are scheduled). Anything in the carry that no longer fits the game is skipped rather than trusted.
 */
export function applyCarry(s: SimState) {
  const carry = s.settings.tree?.carry;
  const t = s.tactical;
  if (!carry || !t) return;
  for (const x of t.sites) {
    const v = carry.sites?.[x.id];
    if (typeof v === 'number' && Number.isFinite(v)) x.integrity = Math.max(0, Math.min(100, v));
  }
  if (Number.isFinite(carry.resilience)) s.resilience = Math.max(s.resilience, Math.min(100, carry.resilience));
  if (Number.isFinite(carry.modernization)) s.modernization = Math.max(0, Math.min(30, carry.modernization));
  if (Array.isArray(carry.research)) s.research = carry.research.filter((x) => typeof x === 'string');
  if (typeof carry.industry === 'number' && Number.isFinite(carry.industry)) s.industry = Math.max(0, carry.industry);
  if (!t.enabled) return;
  // Veterans keep their ground, unless this operation is fought elsewhere: then they are moved to the front.
  const front = s.settings.story ? STORIES[s.settings.story]?.regions : undefined;
  let moved = 0;
  for (const v of (carry.veterans ?? []).slice(0, TREE.maxVeterans)) {
    const spec = EQUIPMENT_MAP.get(v.equipmentId);
    if (!spec || !REGION_IDS.includes(v.region)) continue;
    let region = v.region;
    let at: [number, number] | null = [v.x, v.y];
    if (front?.length && !front.includes(region)) {
      region = front[moved++ % front.length];
      const site = t.sites.filter((x) => x.region === region && x.integrity > 0).sort((a, b) => b.importance - a.importance)[0];
      at = site ? [site.x + TACTICAL_CONFIG.urban.km + 2, site.y] : null;
    }
    if (!at) continue;
    const p = placementError(s, spec, region, at[0], at[1]) ? spotNear(s, spec, region, at[0], at[1]) : at;
    if (!p) continue;
    const d = addDeployment(s, spec, region, Math.round(p[0]), Math.round(p[1]), equipmentUpkeep(spec));
    d.kills = Math.max(0, Math.floor(v.kills));
    if (v.callsign) d.callsign = String(v.callsign).slice(0, 24);
    if (v.loadout && spec.loadouts?.some((l) => l.id === v.loadout)) d.loadout = v.loadout;
  }
}

/** One paragraph for the first briefing of a later operation: what came along and what did not. */
export function carryText(settings: ScenarioSettings): string {
  const c = settings.tree?.carry;
  if (!c) return '';
  const damaged = Object.values(c.sites ?? {});
  const destroyed = damaged.filter((v) => v <= 0).length;
  const parts: string[] = [];
  if (damaged.length) parts.push(`${damaged.length} site${damaged.length === 1 ? ' is' : 's are'} still damaged from the last operation${destroyed ? ` (${destroyed} destroyed and not rebuilt)` : ''}`);
  else parts.push('every site came through the last operation whole');
  if (c.veterans?.length) parts.push(`${c.veterans.length} veteran unit${c.veterans.length === 1 ? '' : 's'} came with you and ${c.veterans.length === 1 ? 'is' : 'are'} already in the field`);
  if (c.credits > 0) parts.push(`${c.credits} credits were carried over${c.credits > TREE.maxCredits || settings.tree!.path.at(-1)?.held === false ? `, ${TREE.relief} of them emergency funding` : ''}`);
  if (c.research?.length) parts.push('your research is kept');
  const text = parts.join('; ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/** Who the war is being fought against in this operation, for the start screen and the guide. */
export const treeEnemies = (tree: CampaignTree) => [...new Set(Object.values(tree.nodes).map((n) => ENEMY_STYLES[n.enemy].name))];
