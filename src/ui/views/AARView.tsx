import { useEffect, useState } from 'react';
import {
  DOMAINS, EQUIPMENT_MAP, adaptiveEnemy, REGION_IDS, TEMPLATE_MAP, computeScore, costExchange, suggestFixes, isActive, lessonOf, lessonsLearned, starsFor, tacticalReport,
  type CommandEntry, type GameEvent, type ScoreKey, type SimState,
} from '../../engine';
import { RaidDebrief } from '../RaidDesigner';
import { WarPanel } from '../War';
import { treeOf } from '../../engine';
import { Bar, Chip, DOMAIN_COLOR, DOMAIN_LABEL, LineChart, Panel, SEVERITY_WORD, Stat, TONE_TEXT, tone } from '../components/ui';
import { useUI } from '../uiState';
import { MissionReplay } from './MissionReplay';
import { ChallengePanel } from '../Challenge';
import { WaveBreakdown } from './WaveBreakdown';
import { DispatchCard } from '../Dispatch';

const LABELS: Record<ScoreKey, string> = {
  readiness: 'Global readiness', network: 'Network reliability', stability: 'Regional stability', response: 'Event response',
  infrastructure: 'Infrastructure preservation', efficiency: 'Resource efficiency', information: 'Information quality', recovery: 'Recovery performance',
  protection: 'Threat protection',
};
const SHORT: Record<ScoreKey, string> = {
  readiness: 'Readiness', network: 'Network', stability: 'Stability', response: 'Response', infrastructure: 'Infrastructure',
  efficiency: 'Efficiency', information: 'Info quality', recovery: 'Recovery', protection: 'Protection',
};

/** Is the truth about a report known to the player yet? Only once it has run its course (or the scenario is over). */
const truthKnown = (s: SimState, e: GameEvent) =>
  s.status === 'complete' || e.status === 'resolved' || e.status === 'escalated' || e.status === 'expired' || (e.status === 'dismissed' && !e.hiddenLive);

function verdict(s: SimState, c: CommandEntry): { tone: 'green' | 'red' | 'dim' | 'amber'; text: string } {
  const e = c.eventId ? s.events.find((x) => x.id === c.eventId) : undefined;
  if (c.kind === 'respond' && e) {
    if (!e.isGenuine && e.status !== 'responding' && truthKnown(s, e)) return { tone: 'red', text: 'Spent on a spurious report' };
    if (e.status === 'resolved') return { tone: 'green', text: 'Resolved the event' };
    if (e.status === 'escalated') return { tone: 'red', text: 'Event still escalated' };
    return { tone: 'dim', text: 'In progress' };
  }
  if (c.kind === 'dismiss' && e) return !truthKnown(s, e) ? { tone: 'dim', text: 'Dismissed; outcome not yet known' } : e.isGenuine ? { tone: 'red', text: 'Dismissed a genuine event' } : { tone: 'green', text: 'Correctly dismissed' };
  if (c.kind === 'confirm' && e) return e.status === 'confirming' ? { tone: 'dim', text: 'Pending' } : e.isGenuine ? { tone: 'green', text: 'Confirmed genuine' } : e.status === 'expired' ? { tone: 'green', text: 'Exposed spurious report' } : { tone: 'dim', text: 'Pending' };
  if (c.kind === 'monitor' && e) return e.status === 'escalated' ? { tone: 'amber', text: 'Delayed action; escalated' } : { tone: 'dim', text: 'Bought time' };
  if (c.kind === 'invest') return { tone: 'green', text: 'Long-term investment' };
  if (c.kind === 'maintain') return { tone: 'green', text: 'Preventive upkeep' };
  if (c.kind === 'deploy') return { tone: 'green', text: 'Tactical deployment' };
  if (c.kind === 'resupply') return { tone: 'green', text: 'Kept magazines full' };
  if (c.kind === 'alert') return { tone: 'dim', text: 'Raised readiness for a wave' };
  return { tone: 'dim', text: '' };
}

export function AARView({ s }: { s: SimState }) {
  const ui = useUI();
  const score = computeScore(s);
  const lessons = lessonsLearned(s);
  const final = s.status === 'complete';
  const major = s.events.filter((e) => e.reportedAt <= s.hour && (e.severity >= 3 || e.status === 'escalated' || e.global));
  const unresolved = s.events.filter((e) => (isActive(e) && e.reportedAt <= s.hour) || (final && e.hiddenLive));
  const degraded = s.assets.filter((a) => a.status === 'offline' || a.status === 'degraded');
  const decisions = s.commands.filter((c) => c.category !== 'control');
  const spendTotal = Object.values(s.spendByCategory).reduce((a, b) => a + b, 0);
  const tactical = tacticalReport(s);
  const tStats = s.tactical?.stats;
  const drill = lessonOf(s)?.drill;
  const drillScore = drill ? drill.score(s) : 0;
  const drillStars = drill ? starsFor(drill, drillScore) : 0;
  const [showReplay, setShowReplay] = useState(false);

  return (
    // One fixed-width column below xl: the charts size themselves to their panel, so a column sized by its content
    // could never get narrower again and the text beside them was cut off.
    <div className="grid grid-cols-1 gap-2 xl:grid-cols-3">
      <Panel className="xl:col-span-3" title={final ? 'After-Action Review · Final Report' : 'After-Action Review · Interim Report'} right={<button className="btn" onClick={() => window.print()}>Print</button>}>
        <div className="flex flex-wrap items-center gap-6">
          {drill ? (
            // A drill is scored on its own goal; the management score below is context, not the result.
            <div className="text-center">
              <div className="label">{s.settings.raid ? 'Defense score' : 'Drill score'}</div>
              <div className="font-sans text-6xl font-bold leading-none text-ops-cyan">{drillScore}</div>
              <div className="text-2xl text-ops-amber" aria-label={`${drillStars} of 3 stars`}>{'★'.repeat(drillStars)}<span className="text-ops-line">{'★'.repeat(3 - drillStars)}</span></div>
              <div className="mt-1 max-w-[12rem] text-[10px] text-ops-dim">{drill.goal} Management score: {score.total.toFixed(1)}.</div>
            </div>
          ) : (
            <div className="text-center">
              <div className="label">Final score</div>
              <div className="font-sans text-6xl font-bold leading-none text-ops-cyan">{score.total.toFixed(1)}</div>
              <div className="font-sans text-2xl font-bold text-white">GRADE {score.grade}</div>
            </div>
          )}
          <div className="grid min-w-[16rem] flex-1 grid-cols-2 gap-x-6 gap-y-2 md:grid-cols-3">
            {(Object.keys(score.weights) as ScoreKey[]).map((k) => (
              <div key={k}>
                <div className="flex justify-between gap-1 text-[10px]"><span className="label truncate tracking-[0.06em]" title={`${LABELS[k]}: ${Math.round(score.weights[k]! * 100)}% of the score`}>{SHORT[k]} · {Math.round(score.weights[k]! * 100)}%</span><span className={`shrink-0 tabular-nums ${TONE_TEXT[tone(score.components[k]!)]}`}>{Math.round(score.components[k]!)}</span></div>
                <Bar value={score.components[k]!} height={5} />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Duration" value={`${s.hour}h`} />
            <Stat label="Objective bonus" value={`+${score.objectiveBonus}`} t="green" />
            <Stat label="Resolved" value={s.counters.resolved} t="green" />
            <Stat label="Escalated" value={s.counters.escalations} t={s.counters.escalations > 3 ? 'red' : 'amber'} />
          </div>
        </div>
        <div className="mt-3"><ChallengePanel s={s} /></div>
        {!final && <p className="mt-2 text-[10px] text-ops-dim">Interim report — the scenario is still running. A final report is produced when the last phase ends.</p>}
      </Panel>

      {s.settings.raid && <Panel className="xl:col-span-3" title="The raid, from the attacker’s side"><RaidDebrief s={s} score={drillScore} /></Panel>}
      {treeOf(s.settings) && <Panel className="xl:col-span-3" title={treeOf(s.settings)!.name}><WarPanel s={s} /></Panel>}
      {s.phases.some((_, i) => i < s.phaseIndex || final) && s.settings.mode !== 'training' && (
        <Panel className="xl:col-span-3" title="In the news" bodyClass="p-3 grid gap-3 lg:grid-cols-2">
          {s.phases.map((p, i) => <DispatchCard key={p.id} s={s} phaseIndex={i} compact />)}
        </Panel>
      )}
      <Panel className="xl:col-span-2" title="Readiness, Network & Stability">
        <LineChart series={[
          { name: 'Readiness', color: '#34d399', data: s.history.map((h) => h.readiness) },
          { name: 'Network', color: '#38d6f5', data: s.history.map((h) => h.network) },
          { name: 'Stability', color: '#f5b13d', data: s.history.map((h) => h.stability) },
          { name: 'Info quality', color: '#a78bfa', data: s.history.map((h) => h.infoQuality) },
        ]} height={170} />
      </Panel>
      <Panel title="Lessons Learned">
        <ul className="space-y-2">
          {lessons.map((l, i) => (
            <li key={i} className="flex gap-2 text-[11px] leading-relaxed"><span className={l.tone === 'good' ? 'text-ops-green' : l.tone === 'poor' ? 'text-ops-red' : 'text-ops-dim'}>{l.tone === 'good' ? '▲' : l.tone === 'poor' ? '▼' : '■'}</span><span>{l.text}</span></li>
          ))}
        </ul>
      </Panel>

      {s.tactical?.waves.some((w) => w.resolved) && (showReplay ? <MissionReplay s={s} /> : (
        // The replay draws a full theater map: build it only when asked, so the report itself opens instantly.
        <Panel className="xl:col-span-3" title="Mission Replay">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ops-dim">
            <span>Play the run back on each region’s map, with every wave and decision on a timeline.</span>
            <button className="btn btn-primary" onClick={() => setShowReplay(true)}>▶ Open the replay</button>
          </div>
        </Panel>
      ))}

      {tactical && (
        <Panel className="xl:col-span-3" title="Tactical Defense">
          <div className="grid gap-4 md:grid-cols-[13rem_minmax(0,1fr)]">
            <div className="grid grid-cols-2 content-start gap-3">
              <Stat label="Threats" value={tStats!.tracks} />
              <Stat label="Stopped" value={tactical.stopRate === null ? '—' : `${Math.round(tactical.stopRate * 100)}%`} t={tactical.stopRate === null ? undefined : tone(tactical.stopRate * 100)} />
              <Stat label="Got through" value={tStats!.leaked} t={tStats!.leaked ? 'red' : 'green'} />
              <Stat label="Site damage" value={tStats!.siteDamage} t={tStats!.siteDamage ? 'amber' : 'green'} />
              <Stat label="Shots" value={tStats!.shots} />
              <Stat label="Decoys hit" value={tStats!.decoysEngaged} t={tStats!.decoysEngaged >= 5 ? 'amber' : undefined} sub="wasted shots" />
              <Stat label="Surprise waves" value={tactical.surpriseWaves} />
              <Stat label="Unopposed" value={tactical.undefendedForecastWaves} t={tactical.undefendedForecastWaves ? 'red' : 'green'} sub="forecast waves, no shots" />
            </div>
            <div className="min-w-0">
              <div className="label mb-1">By region</div>
              <div className="overflow-x-auto">
              <table className="table-ops w-full">
                <thead><tr><th>Region</th><th>Deployed</th><th>Waves</th><th>Stopped</th><th>Damage</th></tr></thead>
                <tbody>
                  {tactical.byRegion.filter((r) => r.waves || r.deployments).map((r) => (
                    <tr key={r.region}>
                      <td className="text-white">{s.regions[r.region].short}</td><td>{r.deployments}</td><td>{r.waves}</td>
                      <td className={r.tracks ? TONE_TEXT[tone((r.stopped / r.tracks) * 100)] : ''}>{r.tracks ? `${r.stopped}/${r.tracks}` : '—'}</td>
                      <td className={r.damage ? 'text-ops-red' : ''}>{r.damage || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              <div className="label mb-1 mt-3">By phase</div>
              <div className="flex flex-wrap gap-2">
                {tactical.byPhase.filter((p) => p.waves).map((p) => (
                  <Chip key={p.phase} t={tone(p.tracks ? (p.stopped / p.tracks) * 100 : 0)}>Phase {p.phase}: {p.stopped}/{p.tracks}</Chip>
                ))}
              </div>
            </div>
          </div>
          <FixSuggestions s={s} />
          <EnemyAdaptation s={s} />
          <SpaceReport s={s} />
          <CostExchange s={s} />
          <WaveBreakdowns s={s} />
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div className="min-w-0">
              <div className="label mb-1">Most effective systems</div>
              {tactical.kills.length ? (
                <ul className="space-y-1">
                  {tactical.kills.slice(0, 6).map((k) => (
                    <li key={k.equipmentId} className="flex justify-between gap-2"><span className="truncate text-white">{EQUIPMENT_MAP.get(k.equipmentId)?.name ?? k.equipmentId}</span><span className="text-ops-green">{k.kills} stopped</span></li>
                  ))}
                </ul>
              ) : <div className="text-ops-dim">No threats stopped yet.</div>}
            </div>
            <div className="min-w-0">
              <div className="label mb-1">Damaged sites</div>
              {tactical.damagedSites.length ? (
                <ul className="max-h-36 space-y-0.5 overflow-y-auto">
                  {tactical.damagedSites.slice(0, 10).map((x) => (
                    <li key={`${x.region}${x.name}`} className="flex justify-between gap-2 text-[11px]"><span className="truncate">{x.name} <span className="text-ops-dim">· {x.region}</span></span><span className={TONE_TEXT[tone(x.integrity)]}>{Math.round(x.integrity)}%</span></li>
                  ))}
                </ul>
              ) : <div className="text-ops-dim">No sites damaged.</div>}
            </div>
          </div>
        </Panel>
      )}

      <Panel className="xl:col-span-2" title="Domain Performance">
        <LineChart series={DOMAINS.map((d) => ({ name: DOMAIN_LABEL[d], color: DOMAIN_COLOR[d], data: s.history.map((h) => h.domains[d]) }))} height={150} />
        <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-4">
          {DOMAINS.map((d) => {
            const avg = s.history.length ? s.history.reduce((x, h) => x + h.domains[d], 0) / s.history.length : 0;
            return <Stat key={d} label={`${DOMAIN_LABEL[d]} avg`} value={Math.round(avg)} t={tone(avg)} sub={`now ${Math.round(s.metrics.domainEffective[d])}`} />;
          })}
        </div>
      </Panel>
      <Panel title="Regional Performance" bodyClass="p-0">
        <table className="table-ops w-full">
          <thead><tr><th>Region</th><th>Avg rdy</th><th>Stab</th><th>Infra</th><th>Events</th></tr></thead>
          <tbody>
            {REGION_IDS.map((id) => {
              const avg = s.history.length ? s.history.reduce((x, h) => x + h.regions[id], 0) / s.history.length : 0;
              const r = s.regions[id];
              const n = s.events.filter((e) => e.region === id && e.reportedAt <= s.hour && (!truthKnown(s, e) || e.isGenuine)).length;
              return <tr key={id}><td className="text-white">{r.short}</td><td className={TONE_TEXT[tone(avg)]}>{Math.round(avg)}</td><td className={TONE_TEXT[tone(r.stability)]}>{Math.round(r.stability)}</td><td className={TONE_TEXT[tone(r.infrastructure)]}>{Math.round(r.infrastructure)}</td><td>{n}</td></tr>;
            })}
          </tbody>
        </table>
      </Panel>

      <Panel className="xl:col-span-2" title="Major reports, in order" bodyClass="p-0 max-h-80 overflow-y-auto">
        <table className="table-ops w-full">
          <tbody>
            {major.map((e) => (
              <tr key={e.id} className="cursor-pointer" onClick={() => ui.openEvent(e.id)}>
                <td className="w-16 text-ops-dim">T+{e.reportedAt}h</td>
                <td><Chip t={e.severity >= 3 ? 'red' : 'amber'}>{SEVERITY_WORD[e.severity]}</Chip></td>
                <td className="text-white">{e.title}</td>
                <td>{e.global ? 'All regions' : s.regions[e.region].short}</td>
                <td className={e.status === 'resolved' ? 'text-ops-green' : e.status === 'escalated' ? 'text-ops-red' : 'text-ops-dim'}>{e.status.toUpperCase()}{e.resolvedAt !== undefined ? ` T+${e.resolvedAt}h` : ''}</td>
                <td className="text-[10px] text-ops-dim">{!truthKnown(s, e) || e.isGenuine ? '' : 'spurious'}</td>
              </tr>
            ))}
            {!major.length && <tr><td className="text-ops-dim">No major events recorded.</td></tr>}
          </tbody>
        </table>
      </Panel>
      <Panel title="Resource Expenditure">
        {(Object.keys(s.spendByCategory) as (keyof typeof s.spendByCategory)[]).map((k) => (
          <div key={k} className="mb-1.5"><div className="flex justify-between text-[11px]"><span className="capitalize">{k}</span><span>{Math.round(s.spendByCategory[k])} cr</span></div><Bar value={spendTotal ? (s.spendByCategory[k] / spendTotal) * 100 : 0} color="#a78bfa" height={4} /></div>
        ))}
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Stat label="Total spent" value={Math.round(spendTotal)} />
          <Stat label="Wasted" value={Math.round(s.counters.wastedCredits)} t={s.counters.wastedCredits > 0 ? 'red' : 'green'} />
          <Stat label="Reserve" value={Math.round(s.credits)} />
          <Stat label="Failed responses" value={s.counters.failedResponses} t={s.counters.failedResponses ? 'amber' : 'green'} />
        </div>
      </Panel>

      <Panel className="xl:col-span-2" title="Decisions Made" bodyClass="p-0 max-h-80 overflow-y-auto">
        <table className="table-ops w-full">
          <thead><tr><th>Time</th><th>Decision</th><th>Cost</th><th>Assessment</th></tr></thead>
          <tbody>
            {[...decisions].reverse().map((c, i) => {
              const v = verdict(s, c);
              return <tr key={i}><td className="w-16 text-ops-dim">T+{c.t}h</td><td>{c.text}</td><td className="text-right tabular-nums">{c.credits || ''}</td><td className={TONE_TEXT[v.tone]}>{v.text}</td></tr>;
            })}
            {!decisions.length && <tr><td colSpan={4} className="text-ops-dim">No decisions recorded.</td></tr>}
          </tbody>
        </table>
      </Panel>
      <Panel title="Unresolved Issues & Recovery">
        <div className="mb-2 grid grid-cols-2 gap-2">
          <Stat label="Lowest readiness" value={Math.round(s.minReadiness === 100 ? s.metrics.globalReadiness : s.minReadiness)} t="amber" />
          <Stat label="Current readiness" value={Math.round(s.metrics.globalReadiness)} t={tone(s.metrics.globalReadiness)} sub={`baseline ${Math.round(s.baseline.readiness)}`} />
        </div>
        <div className="label mb-1">Open reports ({unresolved.length})</div>
        {unresolved.slice(0, 8).map((e) => <div key={e.id} className="text-[11px]"><button className="text-ops-amber hover:underline" onClick={() => ui.openEvent(e.id)}>{e.id}</button> {e.title} <span className="text-ops-dim">{TEMPLATE_MAP.get(e.templateId)?.category}</span></div>)}
        {!unresolved.length && <div className="text-ops-dim">None.</div>}
        <div className="label mb-1 mt-2">Degraded / offline assets ({degraded.length})</div>
        {degraded.slice(0, 8).map((a) => <div key={a.id} className="text-[11px]"><button className="text-white hover:underline" onClick={() => ui.openAsset(a.id)}>{a.name}</button> <span className="text-ops-dim">{Math.round(a.condition)}%</span></div>)}
        {!degraded.length && <div className="text-ops-dim">None.</div>}
      </Panel>
    </div>
  );
}

/** Per wave: interceptor credits spent against the attacker cost of what was stopped. */
/** What the satellites did: waves they warned of, tracked or imaged, and what the enemy did to them. */
function SpaceReport({ s }: { s: SimState }) {
  const waves = (s.tactical?.waves ?? []).filter((w) => w.resolved && w.space);
  const strikes = (s.space?.strikes ?? []).filter((x) => x.target);
  if (!waves.length && !strikes.length) return null;
  const count = (k: 'warned' | 'tracked' | 'imaged') => waves.filter((w) => w.space?.[k]).length;
  const top = Object.entries(s.space?.credit ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const name = (id: string) => s.assets.find((a) => a.id === id)?.name ?? id;
  return (
    <div className="mt-4">
      <div className="label mb-1">Space</div>
      <p className="text-[11px]">
        Satellites gave launch warning for {count('warned')} wave{count('warned') === 1 ? '' : 's'}, tracked {count('tracked')} from orbit and had imaged the launch area of {count('imaged')}.
        {top.length > 0 && <> Most useful: {top.map(([id, n]) => `${name(id)} (${n})`).join(', ')}.</>}
      </p>
      {strikes.map((x, i) => (
        <p key={i} className="text-[11px] text-ops-red">
          Phase {x.phase + 1}: an anti-satellite strike hit {name(x.target!)}{x.why ? `, chosen because it had helped you in ${x.why} wave${x.why === 1 ? '' : 's'}` : ''}.
        </p>
      ))}
    </div>
  );
}

/** Commander: how the enemy adapted each phase, and whether the briefing's intel called it. */
function EnemyAdaptation({ s }: { s: SimState }) {
  const plans = s.tactical?.enemy ?? [];
  if (!adaptiveEnemy(s) || !plans.length) return null;
  return (
    <div className="mt-4">
      <div className="label mb-1">How the enemy adapted</div>
      <ul className="space-y-2 text-[11px]">
        {plans.map((p) => (
          <li key={p.phaseIndex}>
            <div className="text-white">Phase {p.phaseIndex + 1}</div>
            <ul className="ml-3 list-disc text-ops-dim">{p.learned.map((x, i) => <li key={i}>{x}</li>)}</ul>
            <div className={p.intel.accurate ? 'text-ops-green' : 'text-ops-amber'}>
              Intel {p.intel.accurate ? 'called it' : 'got it wrong'}: “{p.intel.text}”{p.intel.actual ? ` ${p.intel.actual}` : ''}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CostExchange({ s }: { s: SimState }) {
  const rows = costExchange(s);
  if (!rows.length) return null;
  const sum = (k: keyof (typeof rows)[number]) => rows.reduce((a, r) => a + (r[k] as number), 0);
  const spent = sum('spent');
  const value = sum('valueStopped');
  const ratio = (sp: number, v: number) => (v > 0 ? `${(sp / v).toFixed(1)}×` : sp > 0 ? '—' : '0');
  return (
    <div className="mt-4 min-w-0">
      <div className="label mb-1">Cost exchange</div>
      <p className="mb-1 text-[11px] text-ops-dim">
        Interceptor rounds spent (at resupply prices) against the rough attacker cost of what they stopped.
        {value > 0 && <> Overall you spent <b className="text-white">{Math.round(spent)}</b> credits to stop threats worth <b className="text-white">{Math.round(value)}</b>: {ratio(spent, value)} the attacker’s cost{spent > value * 3 ? '. Expensive interceptors on cheap drones drive this up; guns, Coyote and jamming are cheaper per kill.' : '.'}</>}
      </p>
      <div className="overflow-x-auto">
        <table className="table-ops w-full">
          <thead><tr><th>Wave</th><th>Region</th><th>Stopped</th><th>Spent</th><th>On decoys</th><th>Worth stopped</th><th>Exchange</th><th>Damage</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.waveId}>
                <td className="text-white">T+{r.atHour}h</td>
                <td>{s.regions[r.region].short}</td>
                <td className={TONE_TEXT[tone(r.threats ? (r.stopped / r.threats) * 100 : 0)]}>{r.stopped}/{r.threats}</td>
                <td className="tabular-nums">{r.spent}</td>
                <td className={`tabular-nums ${r.wasted ? 'text-ops-amber' : ''}`}>{r.wasted || '—'}{r.decoysEngaged ? ` (${r.decoysEngaged})` : ''}</td>
                <td className="tabular-nums">{r.valueStopped}</td>
                <td className="tabular-nums">{ratio(r.spent, r.valueStopped)}</td>
                <td className={r.damageTaken ? 'text-ops-red' : ''}>{r.damageTaken || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Every wave, expandable to what happened to each threat and why. */
function WaveBreakdowns({ s }: { s: SimState }) {
  const waves = (s.tactical?.waves ?? []).filter((w) => w.resolved).sort((a, b) => a.atHour - b.atHour);
  if (!waves.length) return null;
  return (
    <div className="mt-4 min-w-0">
      <div className="label mb-1">What happened to each threat</div>
      <div className="space-y-1">
        {waves.map((w) => {
          const real = w.tracks.filter((x) => !x.decoy);
          const stopped = real.filter((x) => x.outcome === 'stopped').length;
          return (
            <details key={w.id} className="rounded border border-ops-line px-2 py-1">
              <summary className="cursor-pointer text-[11px]">
                <span className="text-white">T+{w.atHour}h · {s.regions[w.region].name}</span>{' '}
                <span className={TONE_TEXT[tone(real.length ? (stopped / real.length) * 100 : 0)]}>{stopped}/{real.length} stopped</span>
                {!w.forecast && <span className="text-ops-amber"> · surprise</span>}
              </summary>
              <div className="pt-1"><WaveBreakdown s={s} wave={w} /></div>
            </details>
          );
        })}
      </div>
    </div>
  );
}

/** Specific, tested advice: a system that would have stopped more of what got through, found by replaying the waves. */
function FixSuggestions({ s }: { s: SimState }) {
  const key = `${s.hour}:${s.tactical?.waves.filter((w) => w.resolved).length}`;
  // Replaying waves takes a moment on a phone: show the report first, then work this out.
  const [fixes, setFixes] = useState<ReturnType<typeof suggestFixes> | null>(null);
  useEffect(() => {
    setFixes(null);
    const id = window.setTimeout(() => setFixes(suggestFixes(s)), 60);
    return () => window.clearTimeout(id);
  }, [key]);
  if (!fixes?.length) return null;
  return (
    <div className="mt-4 min-w-0">
      <div className="label mb-1">What would have helped</div>
      <ul className="space-y-1.5 text-[11px]">
        {fixes.map((f) => (
          <li key={f.region} className="flex gap-2 rounded border border-ops-cyan/30 bg-ops-cyan/5 p-2 leading-relaxed">
            <span className="text-ops-cyan" aria-hidden>▲</span><span>{f.text}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[10px] text-ops-dim">Found by replaying each region’s actual waves with a few affordable systems added beside the site hit hardest, and comparing.</p>
    </div>
  );
}
