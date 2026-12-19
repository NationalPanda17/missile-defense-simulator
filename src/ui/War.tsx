// A war fought as linked campaigns (see engine/tree.ts): the panel in the debrief that shows the road so far, what
// the operation just fought leaves behind, and the button that starts the next one.
import { ENEMY_STYLES, EQUIPMENT_MAP, TACTICAL_CONFIG, TREE, treeNext, treeNodeOf, treeOf, treeRecord, type SimState } from '../engine';
import { store } from '../store/simStore';
import { useUI } from './uiState';

export function WarPanel({ s }: { s: SimState }) {
  const ui = useUI();
  const tree = treeOf(s.settings);
  const node = treeNodeOf(s.settings);
  const record = treeRecord(s);
  if (!tree || !node || !record) return null;
  const after = treeNext(s); // null while the operation is still being fought
  const carry = after?.next?.settings.tree?.carry;
  const damaged = carry ? Object.values(carry.sites) : [];
  const destroyed = damaged.filter((v) => v <= 0).length;
  return (
    <div className="space-y-2 text-[12px]" data-war-panel>
      <ol className="flex flex-wrap gap-2" aria-label="Operations of this war">
        {Array.from({ length: tree.acts }, (_, i) => {
          const done = record.steps[i];
          const upNext = !done && i === record.steps.length;
          const current = upNext && !after;
          const next = upNext && after?.next ? after.next.node : undefined;
          return (
            <li key={i} className={`min-w-[9rem] flex-1 rounded border px-2 py-1.5 ${done ? (done.held ? 'border-ops-green/50' : 'border-ops-red/50') : current || next ? 'border-ops-cyan/60' : 'border-ops-line'}`}>
              <div className="label">Operation {i + 1}</div>
              <div className="font-sans font-semibold text-white">{done ? done.name : current ? node.name : next ? next.name : 'Not yet decided'}</div>
              <div className="text-[11px] text-ops-dim">
                {done ? <><span className={done.held ? 'text-ops-green' : 'text-ops-red'}>{done.held ? 'Held' : 'Lost ground'}</span> · score {done.score.toFixed(1)} · grade {done.grade}</> : current ? 'Being fought now' : next ? 'Next' : 'Depends on how the war goes'}
              </div>
            </li>
          );
        })}
      </ol>
      {!after && (
        <p className="leading-relaxed text-ops-dim">
          Finish this operation with a score of <b className="text-white">{TREE.holdScore}</b> or more to hold the line. How it ends decides the next operation, and what is lost here stays lost.
        </p>
      )}
      {after?.next && carry && (
        <div className="space-y-2 rounded border border-ops-cyan/40 p-2">
          <p className="leading-relaxed text-ops-text">
            {after.step.held
              ? <>You <b className="text-ops-green">held the line</b> (a score of {TREE.holdScore} or more).</>
              : <>You <b className="text-ops-red">lost ground</b> (a score below {TREE.holdScore}).</>}{' '}
            Next: <b className="text-white">{after.next.node.name}</b>, against {ENEMY_STYLES[after.next.node.enemy].name}, {ENEMY_STYLES[after.next.node.enemy].title}.
          </p>
          <div>
            <div className="label">What you take into it</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] leading-snug text-ops-text">
              <li>{damaged.length ? <>{damaged.length} damaged site{damaged.length === 1 ? '' : 's'}, with {Math.round(TREE.rebuild * 100)}% of the damage repaired{destroyed ? <>; <b className="text-ops-red">{destroyed} destroyed</b> and not rebuilt</> : null}.</> : 'Every site whole.'}</li>
              <li>{carry.veterans.length
                ? <>{carry.veterans.length} veteran unit{carry.veterans.length === 1 ? '' : 's'}, already in the field: {carry.veterans.map((v) => `${EQUIPMENT_MAP.get(v.equipmentId)?.name ?? v.equipmentId}${v.callsign ? ` “${v.callsign}”` : ''} (${v.kills} stopped)`).join(', ')}.</>
                : `No veteran units: none of your systems stopped ${Math.min(...TACTICAL_CONFIG.veteran.map((v) => v.kills))} threats or more.`}</li>
              <li>{carry.credits} credits on top of the usual budget{after.step.held ? '' : `, ${TREE.relief} of them emergency funding`}.</li>
              <li>Research, industry and network resilience are kept. Regions and domains start partly recovered from where this operation left them.</li>
            </ul>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn btn-primary px-4 py-2" data-war-next onClick={() => { store.newGame(after.next!.settings); ui.setView('theater'); }}>Begin {after.next.node.name} ▶</button>
            <span className="min-w-0 flex-1 basis-56 text-[11px] text-ops-dim">This report stays in your autosave until the next operation begins.</span>
          </div>
        </div>
      )}
      {after?.ending && (
        <div className={`rounded border p-2 ${after.step.held ? 'border-ops-green/50' : 'border-ops-amber/50'}`} data-war-ending>
          <div className="font-sans text-lg font-semibold uppercase tracking-widest text-white">{after.ending.title}</div>
          <p className="mt-1 leading-relaxed text-ops-text">{after.ending.text}</p>
          {record.average !== null && <p className="mt-1 text-[11px] text-ops-dim">Average score over the war: <b className="text-white">{record.average.toFixed(1)}</b>.</p>}
        </div>
      )}
    </div>
  );
}
