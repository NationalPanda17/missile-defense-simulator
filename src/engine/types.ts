// Core data model for the simulation. Pure data — no UI or DOM dependencies.

export type Domain = 'space' | 'air' | 'sea' | 'ground';
export const DOMAINS: Domain[] = ['space', 'air', 'sea', 'ground'];

export type RegionId = 'NAM' | 'SAM' | 'EUR' | 'AFR' | 'MDE' | 'IPA' | 'POL';
export const REGION_IDS: RegionId[] = ['NAM', 'SAM', 'EUR', 'AFR', 'MDE', 'IPA', 'POL'];

export type AssetRole = 'sensor' | 'comms' | 'support' | 'command' | 'defense'; // defense = tactical layer equipment

export type ThreatClass = 'slowDrone' | 'fastDrone' | 'cruise' | 'rocket' | 'ballistic' | 'hypersonic';
export type AssetStatus = 'operational' | 'degraded' | 'maintenance' | 'offline' | 'transit';

// Orbits (see space.ts)
export type OrbitRegime = 'LEO' | 'SSO' | 'MEO' | 'GEO' | 'HEO';
export type SpaceMission = 'warning' | 'tracking' | 'nav' | 'relay' | 'imaging';

export interface Orbit {
  regime: OrbitRegime;
  mission: SpaceMission;
  /** GEO: the longitude it is parked over. HEO: the longitude of its first apogee. */
  lon?: number;
  /** LEO and SSO: inclination, ascending-node longitude at the start and starting phase (0-1) of the orbit. */
  incl?: number;
  raan?: number;
  phase?: number;
  /** Propellant left, 0-100. Every manoeuvre spends some; none can be added in orbit. */
  fuel: number;
  /** GEO: drifting to a new slot. Off station (no mission, no coverage) until it arrives. */
  drift?: { fromLon: number; toLon: number; left: number; hours: number; at?: number };
  /** Destroyed (an anti-satellite strike). */
  destroyed?: boolean;
  /** A constellation flown as one asset (tracking layer, navigation): how many satellites it has. */
  size?: number;
}


export interface Asset {
  id: string;
  name: string;
  className: string;
  domain: Domain;
  role: AssetRole;
  region: RegionId; // home / assigned region
  coverage: RegionId[]; // regions this asset contributes to (satellites cover several)
  condition: number; // 0-100 material condition
  capability: number; // nominal contribution weight (fictional, abstract)
  status: AssetStatus;
  hoursToService: number; // hours until scheduled maintenance is due (negative = overdue)
  maintenanceRemaining: number; // hours left in maintenance / transit
  transitTo?: RegionId;
  transitRoute?: { from: [number, number]; to: [number, number]; hours: number }; // lon/lat, for smooth map movement
  upkeep: number; // credits per hour
  pos: [number, number]; // lon, lat for map placement
  history: number[]; // condition samples (every 6h)
  restoredAt?: number; // sim hour of last return to service
  /** Satellites: the orbit it flies and its mission (absent for older saves, which keep fixed coverage). */
  orbit?: Orbit;
}

export interface Region {
  id: RegionId;
  name: string;
  short: string;
  stability: number; // 0-100
  infrastructure: number; // 0-100 physical infrastructure resilience
  center: [number, number]; // lon, lat
  // Derived each tick:
  awareness: number;
  comms: number;
  readiness: number;
  threatLevel: number; // aggregated active event pressure
}

export type Severity = 1 | 2 | 3 | 4;
export const SEVERITY_LABEL: Record<Severity, string> = { 1: 'LOW', 2: 'MODERATE', 3: 'HIGH', 4: 'CRITICAL' };

export type EventCategory =
  | 'sensor'
  | 'comms'
  | 'satellite'
  | 'aircraft'
  | 'maritime'
  | 'ground'
  | 'logistics'
  | 'weather'
  | 'instability'
  | 'information'
  | 'personnel';

export type EventStatus =
  | 'reported' // known to command, awaiting decision
  | 'confirming' // independent confirmation tasked
  | 'responding' // management response underway
  | 'resolved'
  | 'escalated' // timer ran out, consequences applied
  | 'dismissed' // player dismissed as false/irrelevant
  | 'expired'; // false report that faded without action

export interface EffectSpec {
  kind:
    | 'assetDecay' // per hour condition loss on the target asset
    | 'stabilityDrift' // per hour stability change in region
    | 'infraDrift' // per hour infrastructure change in region
    | 'personnelDrift' // per hour personnel change (global)
    | 'creditsDrain' // per hour credits change (global)
    | 'commsPenalty' // flat comms penalty in region while active
    | 'awarenessPenalty' // flat awareness penalty in region while active
    | 'domainPenalty' // flat % availability penalty for a domain in region
    | 'globalCommsPenalty' // flat network penalty
    | 'maintenanceCostMult'; // multiplier on maintenance cost while active
  value: number;
  domain?: Domain;
}

export interface OneTimeEffects {
  stability?: number;
  infrastructure?: number;
  assetCondition?: number; // applied to target asset
  personnel?: number;
  credits?: number;
  resilience?: number;
}

export interface ResponseSpec {
  id: string;
  label: string;
  description: string;
  credits: number;
  personnel: number;
  crews: number;
  hours: number;
  baseSuccess: number; // 0-1
  domainDependency?: Domain; // success scaled by effectiveness of this domain
  networkDependent?: boolean; // success scaled by regional comms
  onSuccess: OneTimeEffects;
  passive?: boolean; // "accept/monitor" — no resolution, extends timer
  /** Satellites: propellant (0-100) the manoeuvre burns from the targeted satellite. */
  fuel?: number;
}

export interface GameEvent {
  id: string;
  templateId: string;
  category: EventCategory;
  title: string;
  narrative: string;
  severity: Severity;
  region: RegionId;
  domains: Domain[];
  assetId?: string;
  occurredAt: number; // sim hour
  reportedAt: number; // sim hour when command learned (delayed information)
  deadline: number; // sim hour when it escalates if unresolved
  status: EventStatus;
  confidence: number; // 0-100 reported confidence
  isGenuine: boolean; // hidden ground truth
  conflicting: boolean; // sources disagree on severity
  reportedSeverity: [Severity, Severity]; // range as reported
  effects: EffectSpec[];
  responseId?: string;
  responseStarted?: number;
  responseHours?: number;
  /** Success chance shown when the response was ordered; the roll uses it, so the odds never change underneath. */
  responseChance?: number;
  progress: number; // 0-100
  confirmProgress: number; // 0-100
  parentId?: string;
  outcome?: string;
  resolvedAt?: number;
  log: { t: number; text: string }[];
  spent: number; // credits spent on this event
  monitored?: boolean; // passive monitoring extension already used
  hiddenLive?: boolean; // dismissed but actually genuine — still develops out of sight
  global?: boolean; // affects all regions
  /** A confirmation the player tasked came back and found it genuine: the only reports that are certain. */
  confirmed?: boolean;
}

export interface Investment {
  id: string;
  label: string;
  description: string;
  category: 'infrastructure' | 'resilience' | 'maintenance' | 'personnel' | 'comms' | 'sensors' | 'recovery' | 'modernization' | 'research' | 'space';
  /** Can be done once per scenario (research). */
  once?: boolean;
  credits: number;
  personnel: number;
  hours: number; // project duration
  scope: 'global' | 'region' | 'domain';
}

export interface Project {
  id: string;
  investmentId: string;
  label: string;
  region?: RegionId;
  domain?: Domain;
  startedAt: number;
  hours: number;
  progress: number;
}

export type LogLevel = 'info' | 'warn' | 'crit' | 'success' | 'intel';
export interface LogEntry {
  t: number;
  level: LogLevel;
  text: string;
  region?: RegionId;
  eventId?: string;
}

export type SpendCategory = 'response' | 'maintenance' | 'investment' | 'redeploy' | 'confirmation';
export interface CommandEntry {
  t: number;
  kind: string;
  text: string;
  credits: number;
  category: SpendCategory | 'control';
  eventId?: string;
  verdict?: 'good' | 'poor' | 'neutral'; // filled by AAR analysis
}

export interface HistorySample {
  t: number;
  readiness: number;
  network: number;
  stability: number;
  infoQuality: number;
  infrastructure: number;
  credits: number;
  domains: Record<Domain, number>;
  regions: Record<RegionId, number>;
  activeEvents: number;
}

export type GameMode = 'campaign' | 'sandbox' | 'crisis' | 'training';

export interface Objective {
  id: string;
  text: string;
  metric:
    | 'readiness'
    | 'network'
    | 'stability'
    | 'infrastructure'
    | 'maintenanceDone'
    | 'confirmations'
    | 'escalationsMax'
    | 'resolved'
    | 'falseDismissed'
    | 'credits'
    | 'readinessGain' // points gained since the phase began
    | 'infrastructureGain'
    | 'networkAvg' | 'stabilityAvg';
  target: number;
  /** Campaign only: the target at other difficulty levels (`target` is Officer's). Resolved when the run is built. */
  byLevel?: Partial<Record<CommandLevel, number>>;
  reward: number; // credits granted when met
}

export interface PhaseConfig {
  id: number;
  name: string;
  hours: number;
  eventRate: number; // expected events per hour (global)
  falseRate: number; // chance a report is spurious
  maxSeverity: Severity;
  delayedInfo: boolean;
  conflicting: boolean;
  chains: boolean;
  categories: EventCategory[];
  scripted: { atHour: number; templateId: string; region?: RegionId }[];
  grant: number; // credits granted at phase start
  objectives: Objective[];
  situation: string;
  special: string[];
}

export interface ObjectiveResult {
  phase: number;
  objectiveId: string;
  text: string;
  met: boolean;
  value: number;
}

export interface Counters {
  maintenanceDone: number;
  confirmations: number;
  escalations: number;
  resolved: number;
  failedResponses: number;
  falseDismissed: number; // correctly dismissed false reports
  genuineDismissed: number; // dismissed real events (bad)
  falseResponded: number; // spent resources on false reports
  responsesOnConfirmed: number;
  responsesTotal: number;
  assetFailures: number;
  wastedCredits: number;
  totalSpent: number;
  responseTimes: number[]; // hours between report and response
}

/** Campaign tactical-layer scenario. Multipliers apply on top of each phase's profile in TACTICAL_CONFIG.waves. */
export interface TacticalSettings {
  preset: string; // preset id, or 'custom'
  waveCount: number; // × waves per phase
  waveSize: number; // × threats per wave
  mix: Record<ThreatClass, number>; // × weight of each threat class
  surpriseRate: number; // chance each extra wave strikes outside the forecast
  forecastRegions: number; // regions named in each forecast
  decoys: number; // × false tracks
  budget: number; // extra starting credits (negative = less)
}

export interface ScenarioSettings {
  name: string;
  mode: GameMode;
  seed: number;
  startCredits: number;
  startPersonnel: number;
  crews: number;
  eventFrequency: number; // multiplier
  falseReportRate: number; // override for sandbox (0-1)
  durationHours: number;
  regionStability: Partial<Record<RegionId, number>>;
  regionInfrastructure: Partial<Record<RegionId, number>>;
  domainCondition: Partial<Record<Domain, number>>;
  tactical?: TacticalSettings; // campaign only; absent means the standard scenario
  lesson?: string; // training mode: Training Academy lesson id (see training.ts)
  level?: CommandLevel; // campaign difficulty; absent means 'officer' (the campaign as designed)
  waves?: boolean; // sandbox and crisis: turn the tactical layer (threat waves, Deploy defenses) on
  /** Sandbox: 'network' practises the network and infrastructure only (no attacks, no unrest, aircraft, ship or crew reports). */
  focus?: 'network';
  /** Campaign: a written scenario with its own story (see STORIES). */
  story?: string;
  /** A raid written by a player: the waves a custom battle sends, and where. */
  raid?: Raid;
  /** Campaign: the enemy commander faced (absent: the Planner, the campaign as designed). See ENEMY_STYLES. */
  enemy?: EnemyStyle;
  challenge?: { score: number; grade: string }; // played from a challenge link: the challenger's score (-1 if none)
  /** The seed the map (terrain and sites) is made from, when it differs from the game's seed: a war keeps one map. */
  mapSeed?: number;
  /** Campaign: one operation of a war (see tree.ts). */
  tree?: TreeProgress;
}

/** One finished operation of a war. */
export interface TreeStep { node: string; score: number; grade: string; held: boolean }

/** What one operation leaves for the next. */
export interface TreeCarry {
  /** Integrity of every site that is not whole (0: destroyed). */
  sites: Record<string, number>;
  veterans: { equipmentId: string; region: RegionId; x: number; y: number; kills: number; callsign?: string; loadout?: string }[];
  stability: Partial<Record<RegionId, number>>;
  infrastructure: Partial<Record<RegionId, number>>;
  condition: Partial<Record<Domain, number>>;
  credits: number;
  resilience: number;
  modernization: number;
  research?: string[];
  industry?: number;
}

/** Where a war stands: the tree, the operation being fought, the ones already fought and what they left. */
export interface TreeProgress { id: string; node: string; path: TreeStep[]; carry?: TreeCarry }

/** One wave of a player-written raid. Hours are from the start of the battle. Everything optional is an attack
 *  option the author paid points for (see TACTICAL_CONFIG.raid and raid.ts). */
export interface RaidWave {
  atHour: number;
  axis: ThreatAxis;
  tracks: Partial<Record<ThreatClass, number>>;
  /** Half the wave comes from this second side. */
  axis2?: ThreatAxis;
  /** The whole wave goes for this one site (absent: spread over the region's sites by their value). */
  target?: string;
  /** Some of its missiles and fast drones home on the defender's radars. */
  hunt?: boolean;
  /** How it flies in: straight, turning in flight, or along the valleys. */
  route?: 'direct' | 'turn' | 'valley';
  /** False tracks sent with it. */
  decoys?: number;
  /** Kept out of the defender's forecast. */
  hidden?: boolean;
}

export type RaidSize = 'skirmish' | 'standard' | 'major';

/** A raid written by a player. */
export interface Raid {
  region: RegionId;
  waves: RaidWave[];
  /** The author is watching the computer defend it. */
  attacker?: boolean;
  /** The map and weather it was written for (absent in older raid codes: a new map each time). */
  seed?: number;
  /** How big a fight it is: the attacker's points and the defender's credits. Absent means 'standard'. */
  size?: RaidSize;
  /** A radar band jammed for the whole battle. */
  jam?: string;
  /** Shown to the defender in the briefing. */
  name?: string;
  note?: string;
  /** Attack points held back: one more wave, written during the battle after seeing how the others did. */
  reserve?: number;
  /** Played from a pasted code, with no author at the keyboard: the game commits the reserve for them. */
  byCode?: boolean;
  /** A match between two players at one keyboard: which of them is defending this round. */
  defender?: 1 | 2;
}

export type CommandLevel = 'recruit' | 'officer' | 'commander';
export type EnemyStyle = 'planner' | 'swarm' | 'fox' | 'hunter';

// ── Tactical layer ─────────────────────────────────────────────────────
// Each region has a theater map (TACTICAL_CONFIG.theaterKm). Positions are km from the theater's top-left corner.

/** A real-world system placed in a region's theater. Backed by an Asset (role 'defense') for condition and upkeep. */
export interface Deployment {
  id: string;
  equipmentId: string; // key into EQUIPMENT
  assetId: string; // the Asset that carries condition, maintenance and upkeep
  region: RegionId;
  x: number;
  y: number;
  stock: number; // engagements left before resupply
  reloadRemaining?: number; // hours until a resupply completes
  reloadRounds?: number; // rounds that resupply brings (absent: a full magazine)
  transit?: { region: RegionId; x: number; y: number; remaining: number; hours?: number }; // emergency redeploy under way
  deployedAt: number; // sim hour
  /** Genuine threats this unit has stopped: its service record (absent in older saves). */
  kills?: number;
  /** The unit's callsign, given when it is fielded. */
  callsign?: string;
  /** Radar switched off: it sees nothing and cannot be hunted. */
  emcon?: boolean;
  /** Shoot and scoot: after firing in a wave it moves a short way, out of action while it does. */
  scoot?: boolean;
  /** Ships: steam toward each wave before it arrives. */
  patrol?: boolean;
  /** Interceptor load chosen in a briefing (see EquipmentSpec.loadouts; absent: the standard mix). */
  loadout?: string;
  /** Standing fire orders (absent: engage everything). */
  doctrine?: FireDoctrine;
}

/**
 * Fire doctrine, the one order a system follows during a fight:
 * - free: engage anything it can.
 * - missiles: hold fire against drones (and so against decoys, which look like drones); save rounds for missiles.
 * - backup: fire only after every other system in reach has had its shots.
 */
export type FireDoctrine = 'free' | 'missiles' | 'backup';

export type SiteType = 'city' | 'port' | 'power' | 'comms' | 'command';

/** A fictional place worth defending. */
export interface Site {
  id: string;
  name: string;
  region: RegionId;
  type: SiteType;
  x: number;
  y: number;
  importance: number; // relative value, also how often attacks target it
  integrity: number; // 0-100, lowered by threats that get through
}

export type ThreatAxis = 'north' | 'south' | 'east' | 'west';

export type TrackOutcome = 'stopped' | 'leaked' | 'decoyStopped' | 'decoyLeaked';

/** One incoming threat in a wave. Resolved in a single tick; the record lets the UI replay it. */
export interface Track {
  id: string;
  cls: ThreatClass;
  siteId: string;
  from: [number, number]; // entry point on the theater edge
  decoy: boolean; // a false track: draws fire, does no damage
  outcome?: TrackOutcome;
  stoppedBy?: string; // deployment id
  shots: number; // engagements fired at it
  damage?: number; // integrity lost by the target site
  launchAt?: number; // sim hour (fractional) it launches; it impacts at the wave's atHour
  stopAt?: number; // 0-1 along its path where it was stopped (for drawing the interception)
  cost?: number; // credits of interceptor rounds fired at it (absent in older saves)
  detected?: boolean; // seen by a sensor (or cued by airborne radar) before it arrived
  fired?: { dep: string; shots: number }[]; // systems that engaged it, in order
  /** Systems in the region that did not engage it: [deployment id, reason code] (see tactical.ts REASONS). Saves made
   *  before codes existed hold { dep, reason } with the reason written out. */
  why?: ([string, string] | { dep: string; reason: string })[];
  leak?: string; // older saves only: why it got through, written out (now built on demand by leakText)
  via?: [number, number]; // a turn point: the threat flies from → via → target, changing direction mid-flight
  /** Aimed at one of the defender's own systems instead of a site: that deployment's id, and where it stood. */
  depTarget?: string;
  aim?: [number, number];
  /** Practice range only: every shot's dice (the chance needed and the number rolled). */
  rolls?: { dep: string; need: number; roll: number; window: number; reaction: number; quality: number }[];
  /** Stopped by a later layer after an earlier one fired and missed. */
  handoff?: boolean;
  /** Flew in along a valley. */
  valley?: boolean;
  /** Real-world type within its class (see threats.ts); absent = the class's baseline. */
  variant?: string;
  /** Got through but landed wide of its target (unguided). */
  wide?: boolean;
  /** Radar band of the sharpest sensor that tracked it ('passive' for acoustic or RF sensors); absent if unseen. */
  band?: string;
  /** A decoy that a sharp radar recognised, so nothing fired at it. */
  rejected?: boolean;
  /** Lowest track quality (0-1) any system fired on: below 1 when it shot on another sensor's coarser track. */
  cueQ?: number;
}

export interface ThreatWave {
  id: string;
  /** What space did for this wave: the satellites that warned of it, tracked it and imaged its launch area. */
  space?: { warned?: string; tracked?: string; imaged?: string; nav?: number };
  region: RegionId;
  phaseIndex: number;
  atHour: number; // sim hour the wave arrives (impact)
  launchAt?: number; // sim hour the wave launches and its outcome is decided; absent in older saves (= atHour)
  applied?: boolean; // false while damage is pending impact; absent in older saves (applied with resolution)
  axis: ThreatAxis;
  forecast: boolean; // whether the briefing forecast this region
  conditions?: { night: boolean; storm: boolean }; // weather and daylight when it launched
  /** A second approach: part of the wave comes from this side as well. */
  axis2?: ThreatAxis;
  /** Missiles timed to arrive just behind a drone wave sent to empty the magazines. */
  follow?: boolean;
  /** Player-written raids: the number of false tracks sent with it (absent: worked out from the region's awareness). */
  decoys?: number;
  /** Player-written raids: the share of its missiles that go for the defender's radars. */
  hunt?: number;
  tracks: Track[];
  resolved: boolean;
}

export interface TacticalStats {
  tracks: number; // genuine tracks
  stopped: number;
  leaked: number;
  decoysEngaged: number; // decoys that drew at least one shot
  systemsHit?: number; // strikes that landed on the defender's own systems (absent in older saves)
  decoysSpotted?: number; // decoys a sharp radar recognised, so nothing fired (absent in older saves)
  shots: number;
  siteDamage: number; // total integrity lost across sites
}

/** A region's theater terrain (see terrain.ts). */
export interface TheaterTerrain {
  coast: 'north' | 'south' | 'east' | 'west';
  coastline: [number, number][];
  sea: [number, number][]; // polygon
  massifs: { x: number; y: number; r: number }[];
  /** Valleys: corridors low fliers use to come in unseen. From the map edge (a) to the valley's inner end (b). */
  valleys?: { a: [number, number]; b: [number, number]; w: number; side: ThreatAxis }[];
  /** City centres, for the rule that buildings block line-of-fire weapons placed among them. */
  cities?: [number, number][];
}

/** Tactical layer state. Optional on SimState so saves from before the tactical layer still load. */
/** Commander only: how the enemy adapted this phase to what it saw in earlier ones (see adaptation.ts). */
export interface EnemyPlan {
  phaseIndex: number;
  mix: Record<ThreatClass, number>; // multipliers on the phase's weapon mix
  target: Partial<Record<RegionId, number>>; // added forecast weight
  axis: Partial<Record<RegionId, ThreatAxis>>; // preferred approach per region
  doubleTap?: RegionId; // a region whose magazines ran low: two waves close together
  decoys: number; // decoy multiplier
  variants?: Record<string, number>; // × weight of threat variants it switched to (absent in older saves)
  jam?: string; // radar band it jams this phase: the one the defense leaned on most (absent in older saves)
  learned: string[]; // what it noticed, for the debrief
  intel: { text: string; accurate: boolean; actual?: string }; // actual: what was really true, when intel was wrong
}

export interface TacticalState {
  enabled: boolean; // campaign only
  rng: number; // own RNG stream, so the management simulation stays reproducible on its own
  nextId: number;
  /** Player-written raids: the reserve wave has been sent. */
  reserveSpent?: boolean;
  /** A raid the computer defends: the landed waves it has already re-planned after (see replan.ts). */
  computer?: { looked: string[]; moves: number };
  sites: Site[];
  terrain?: Record<RegionId, TheaterTerrain>; // absent in saves made before terrain existed
  deployments: Deployment[];
  waves: ThreatWave[];
  forecast: RegionId[]; // regions the current briefing warns about
  alerts?: { region: RegionId; until: number }[]; // raised alerts (sim hour they end)
  enemy?: EnemyPlan[]; // Commander: the enemy's plan for each phase after the first
  stockpile?: Record<string, number>; // national reserve of interceptor rounds per equipment type (Officer/Commander)
  stats: TacticalStats;
  /** Regions where systems are resupplied automatically after they fire (absent: none). */
  autoResupply?: RegionId[];
  /** Sites the repair crews work on first, in order (absent: most important first). */
  repairFirst?: string[];
  /** Resupply is free in this region for this phase (a reinforcement choice). */
  freeResupply?: { region: RegionId; phaseIndex: number };
  /** Practice range: keep each shot's dice on the track. Never set in a real game. */
  recordRolls?: boolean;
}

export interface SimState {
  version: number;
  campaignId?: string; // stable id of this scenario run (used by the persistence service)
  settings: ScenarioSettings;
  hour: number; // simulation hour since start
  startDate: number; // epoch ms of fictional start date
  rng: number;
  paused: boolean;
  speed: 0.5 | 1 | 2 | 4 | 8;
  turnBased: boolean;
  status: 'briefing' | 'running' | 'complete';
  phaseIndex: number;
  phaseStartHour: number;
  phases: PhaseConfig[];

  credits: number;
  personnel: number;
  personnelMax: number;
  crews: number;
  crewsBusy: number;
  resilience: number; // 0-100 network resilience investment level
  modernization: number; // 0-30 capability bonus %
  /** Defense industry level, 0-3: bigger stockpiles and cheaper rounds (absent: 0). */
  industry?: number;
  /** The region reinforced before each phase (phase index → region). */
  branches?: Record<number, RegionId>;
  /** Research programmes completed (investment ids; absent in older saves). */
  research?: string[];
  /** Space: which satellites helped in the fight, the enemy's anti-satellite strikes, and the debris they left. */
  space?: { credit?: Record<string, number>; strikes?: { phase: number; hour: number; target?: string; why?: number }[]; debrisUntil?: number };
  logistics: number; // 0-100 logistics capacity

  regions: Record<RegionId, Region>;
  assets: Asset[];
  events: GameEvent[];
  projects: Project[];
  log: LogEntry[];
  commands: CommandEntry[];
  history: HistorySample[];
  objectiveResults: ObjectiveResult[];
  achievements: string[];
  counters: Counters;
  spendByCategory: Record<SpendCategory, number>;
  nextId: number;
  difficulty: number; // adaptive director multiplier

  tactical?: TacticalState; // absent in saves made before the tactical layer
  reserveLost?: number; // credits reclaimed from unspent reserves (absent in older saves)

  // Derived metrics (recomputed each tick)
  metrics: Metrics;
  baseline: { infrastructure: number; readiness: number };
  /** Metrics when the current phase began, for objectives that measure improvement (absent in older saves). */
  phaseStart?: { readiness: number; infrastructure: number };
  minReadiness: number;
}

export interface Metrics {
  globalReadiness: number;
  network: number;
  sensorAvailability: number;
  infrastructure: number;
  stability: number;
  infoQuality: number;
  domainRaw: Record<Domain, number>;
  domainEffective: Record<Domain, number>;
  maintenanceBacklog: number;
  alert: AlertLevel;
}

export type AlertLevel = 'NORMAL' | 'ELEVATED' | 'HIGH' | 'SEVERE';
