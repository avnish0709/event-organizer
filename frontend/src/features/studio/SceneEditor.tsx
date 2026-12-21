import { useState } from 'react'
import { Box, Eye, EyeOff, LockKeyhole, Plus, RotateCcw, Save, UnlockKeyhole, Trash2 } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import type { SceneObject, VenueScene } from './types'
import { useStudioStore } from './studioStore'
import { TopDownPlan, VenueCanvas } from './SceneViews'

type Props = { onSave: (scene: VenueScene) => Promise<void>; readOnly?: boolean }
type ViewMode = 'plan' | 'orbit' | 'split'
type CameraPreset = 'exterior' | 'interior' | 'top' | 'audience'
const fieldClass = 'mt-1 min-h-10 w-full rounded-lg border border-brand-border bg-brand-white px-2.5 text-sm text-brand-navy focus:border-brand-coral focus:outline-none focus:ring-2 focus:ring-brand-coral/15'

function makeManualObject(scene: VenueScene, kind: 'wall' | 'pillar' | 'stage' | 'seating_region'): SceneObject {
  const objectId = crypto.randomUUID()
  const height = scene.venueDimensions.ceilingHeightM ?? 5
  const pillar = kind === 'pillar'
  const stage = kind === 'stage'
  const seating = kind === 'seating_region'
  return {
    objectId, kind, label: pillar ? 'Manually added pillar' : stage ? 'Manually added stage' : seating ? 'Manually added seating region' : 'Manually added wall',
    position: { x: 0, y: seating ? 0.15 : stage ? 0.6 : height / 2, z: stage ? -scene.venueDimensions.lengthM / 2 + 2.5 : seating ? 6 : 0 }, rotation: { x: 0, y: 0, z: 0 },
    dimensions: pillar ? { x: 0.5, y: height, z: 0.5 } : stage ? { x: 8, y: 1.2, z: 4 } : seating ? { x: 8, y: 0.3, z: 8 } : { x: 4, y: height, z: 0.2 },
    shape: seating ? 'seating_grid' : 'box', footprint: [], material: { color: pillar ? '#b7ad9d' : stage ? '#634746' : seating ? '#687e91' : '#ded5c8', roughness: 0.78, metalness: 0 },
    visible: true, locked: false, seatingLayout: seating ? { rows: 8, seatsPerRow: 14, aisleCount: 1, rowSpacingM: 0.85, seatSpacingM: 0.55, pattern: 'rectangular' } : null, provenance: 'manual', measurementReliability: 'manual_generated',
    sourceReferences: { blueprintRevisionId: null, blueprintElementId: null, blueprintAssetId: null, blueprintPage: null, photographAnalysisJobId: null, photographAnnotationIds: [] },
  }
}

export function SceneEditor({ onSave, readOnly = false }: Props) {
  const scene = useStudioStore((state) => state.scene)
  const selectedId = useStudioStore((state) => state.selectedObjectId)
  const dirty = useStudioStore((state) => state.dirty)
  const updateObject = useStudioStore((state) => state.updateObject)
  const addObject = useStudioStore((state) => state.addObject)
  const removeObject = useStudioStore((state) => state.removeObject)
  const selectObject = useStudioStore((state) => state.selectObject)
  const setLocks = useStudioStore((state) => state.setLocks)
  const [view, setView] = useState<ViewMode>('split')
  const indoor = ['theatre','auditorium','concert-hall','club-nightclub','banquet-hall','convention-centre','exhibition-hall','indoor-sports-arena','community-hall','conference-hall','arena','national-indoor-arenas'].includes(scene?.venueType ?? '')
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>(() => indoor ? 'interior' : 'exterior')
  const [resetKey, setResetKey] = useState(0)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const selected = scene?.objects.find((item) => item.objectId === selectedId) ?? null
  if (!scene) return null
  const isLocked = (object: SceneObject) => readOnly || object.locked || (object.kind === 'stage' ? scene.locks.stage : object.kind === 'seating_region' ? scene.locks.seating : scene.locks.structure)
  const editVector = (key: 'position' | 'rotation' | 'dimensions', axis: 'x' | 'y' | 'z', value: number) => {
    if (!selected) return
    updateObject(selected.objectId, { [key]: { ...selected[key], [axis]: value } })
  }
  const save = async () => {
    setSaveError('')
    setSaving(true)
    try { await onSave(scene) } catch (error) { setSaveError(error instanceof Error ? error.message : 'Scene changes could not be saved. Your edits remain in the browser.') }
    finally { setSaving(false) }
  }
  const lockButton = (name: 'structure' | 'stage' | 'seating', label: string) => {
    const locked = scene.locks[name]
    return <button aria-pressed={locked} className={`inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-xs font-bold ${locked ? 'border-brand-navy bg-brand-navy text-brand-cream' : 'border-brand-border bg-brand-white text-brand-navy'}`} key={name} onClick={() => setLocks({ ...scene.locks, [name]: !locked })} type="button">{locked ? <LockKeyhole aria-hidden="true" size={14} /> : <UnlockKeyhole aria-hidden="true" size={14} />}{label} {locked ? 'locked' : 'unlocked'}</button>
  }
  const toggleKind = (kind: SceneObject['kind'], visible: boolean) => scene.objects.filter((object) => object.kind === kind && object.visible !== visible).forEach((object) => updateObject(object.objectId, { visible }))
  const kindVisible = (kind: SceneObject['kind']) => scene.objects.some((object) => object.kind === kind && object.visible)
  return <section aria-label="Venue scene editor" className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-border bg-brand-white p-3 sm:p-4">
      <div className="min-w-0"><p className="text-xs font-bold text-brand-navy">{scene.sourceMode === 'confirmed_blueprint' ? `Blueprint revision ${scene.sourceBlueprintRevisionId}` : 'Generated from supplied dimensions'} · scene revision {scene.revision}</p><p className="mt-1 text-[11px] leading-5 text-ink-muted">Approximate procedural planning geometry · {scene.generatedSeatCount.toLocaleString()} generated seats · {scene.expectedVisitors.toLocaleString()} expected visitors (separate project value)</p></div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Scene view"><button aria-pressed={view === 'plan'} className={`min-h-10 rounded-full px-3 text-xs font-bold ${view === 'plan' ? 'bg-brand-navy text-brand-cream' : 'border border-brand-border text-brand-navy'}`} onClick={() => setView('plan')} type="button">2D plan</button><button aria-pressed={view === 'orbit'} className={`min-h-10 rounded-full px-3 text-xs font-bold ${view === 'orbit' ? 'bg-brand-navy text-brand-cream' : 'border border-brand-border text-brand-navy'}`} onClick={() => setView('orbit')} type="button">3D orbit</button><button aria-pressed={view === 'split'} className={`hidden min-h-10 rounded-full px-3 text-xs font-bold lg:inline-flex ${view === 'split' ? 'bg-brand-navy text-brand-cream' : 'border border-brand-border text-brand-navy'}`} onClick={() => setView('split')} type="button">Split view</button></div>
    </div>
    {readOnly && <p role="status" className="rounded-xl border border-status-amber/30 bg-status-amber/5 p-3 text-sm text-brand-navy">Viewing an immutable historical revision. Open the latest revision to make and save changes.</p>}
    {scene.assumptions.length > 0 && <aside className="rounded-xl border border-status-amber/30 bg-status-amber/5 p-3 text-xs leading-5 text-brand-navy"><strong>Assumptions to review:</strong><ul className="mt-1 list-inside list-disc">{scene.assumptions.map((item) => <li key={item}>{item}</li>)}</ul></aside>}
    {scene.warnings.length > 0 && <aside className="rounded-xl border border-brand-border bg-brand-white p-3 text-xs leading-5 text-ink-muted"><strong className="text-brand-navy">Scene notes:</strong><ul className="mt-1 list-inside list-disc">{scene.warnings.map((item) => <li key={item}>{item}</li>)}</ul></aside>}
    <div className={`grid min-w-0 gap-4 ${view === 'split' ? 'lg:grid-cols-2' : 'grid-cols-1'}`}>
      {(view === 'plan' || view === 'split') && <article className="min-w-0 rounded-2xl border border-brand-border bg-brand-white p-2 sm:p-3"><div className="mb-2 flex items-center justify-between px-2"><h2 className="font-display text-sm font-extrabold text-brand-navy">2D top-down plan</h2><span className="text-[10px] text-ink-muted">X right · Z down · meters</span></div><TopDownPlan scene={scene} selectedId={selectedId} onSelect={selectObject} /></article>}
      {(view === 'orbit' || view === 'split') && <article className="min-w-0 rounded-2xl border border-brand-border bg-brand-white p-2 sm:p-3"><div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-2"><h2 className="font-display text-sm font-extrabold text-brand-navy">Interactive 3D view</h2><button aria-label="Reset 3D camera" className="grid size-10 place-items-center rounded-full border border-brand-border text-brand-navy hover:bg-brand-cream" onClick={() => setResetKey((value) => value + 1)} type="button"><RotateCcw aria-hidden="true" size={15} /></button></div><div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="3D camera view">{([['exterior','Exterior orbit'],['interior','Interior perspective'],['top','Top view'],['audience','Audience view']] as const).map(([preset,label])=><button aria-pressed={cameraPreset===preset} className={`min-h-9 rounded-full px-3 text-[11px] font-bold ${cameraPreset===preset?'bg-brand-navy text-brand-cream':'border border-brand-border text-brand-navy'}`} key={preset} onClick={()=>{setCameraPreset(preset);setResetKey(value=>value+1)}} type="button">{label}</button>)}</div>{indoor&&<div className="mb-2 flex flex-wrap gap-2"><button aria-pressed={kindVisible('roof')} className="min-h-9 rounded-full border border-brand-border px-3 text-[11px] font-bold text-brand-navy disabled:opacity-50" disabled={readOnly||scene.locks.structure} onClick={()=>toggleKind('roof',!kindVisible('roof'))} type="button">{kindVisible('roof')?'Hide ceiling':'Show ceiling'}</button><button aria-pressed={kindVisible('wall')} className="min-h-9 rounded-full border border-brand-border px-3 text-[11px] font-bold text-brand-navy disabled:opacity-50" disabled={readOnly||scene.locks.structure} onClick={()=>toggleKind('wall',!kindVisible('wall'))} type="button">{kindVisible('wall')?'Hide walls':'Show walls'}</button></div>}<div className="h-[440px] overflow-hidden rounded-2xl border border-brand-border sm:h-[540px]"><VenueCanvas cameraPreset={cameraPreset} scene={scene} selectedId={selectedId} onSelect={selectObject} resetKey={resetKey} /></div><p className="mt-2 px-2 text-[10px] leading-4 text-ink-muted">Drag to orbit · right-drag to pan · wheel/pinch to zoom. Lighting is for visualization only.</p></article>}
    </div>
    <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <section className="min-w-0 rounded-2xl border border-brand-border bg-brand-white p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-display font-extrabold text-brand-navy">Scene objects</h2><p className="mt-1 text-xs text-ink-muted">Select in either view or from this list; both views use the same scene.</p></div>{!readOnly && <div className="flex flex-wrap gap-2"><button className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-brand-navy/20 px-3 text-xs font-bold text-brand-navy disabled:opacity-40" disabled={scene.locks.structure} onClick={() => addObject(makeManualObject(scene, 'wall'))} type="button"><Plus aria-hidden="true" size={14} /> Add wall</button><button className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-brand-navy/20 px-3 text-xs font-bold text-brand-navy disabled:opacity-40" disabled={scene.locks.structure} onClick={() => addObject(makeManualObject(scene, 'pillar'))} type="button"><Plus aria-hidden="true" size={14} /> Add pillar</button><button className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-brand-navy/20 px-3 text-xs font-bold text-brand-navy disabled:opacity-40" disabled={scene.locks.stage} onClick={() => addObject(makeManualObject(scene, 'stage'))} type="button"><Plus aria-hidden="true" size={14} /> Add stage</button><button className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-brand-navy/20 px-3 text-xs font-bold text-brand-navy disabled:opacity-40" disabled={scene.locks.seating} onClick={() => addObject(makeManualObject(scene, 'seating_region'))} type="button"><Plus aria-hidden="true" size={14} /> Add seats</button></div>}</div>
        <div className="mt-3 flex flex-wrap gap-2">{!readOnly && <>{lockButton('structure', 'Structure')}{lockButton('stage', 'Stage')}{lockButton('seating', 'Seating')}</>}</div>
        <div className="mt-3 max-h-72 space-y-1 overflow-y-auto rounded-xl border border-brand-border bg-brand-cream/40 p-2" role="listbox" aria-label="Scene objects">{scene.objects.map((object) => <button aria-selected={object.objectId === selectedId} className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-3 text-left text-xs ${object.objectId === selectedId ? 'bg-brand-navy font-bold text-brand-cream' : 'text-brand-navy hover:bg-brand-white'}`} key={object.objectId} onClick={() => selectObject(object.objectId)} role="option" type="button"><span className="min-w-0 break-words">{object.label}</span><span className="shrink-0 text-[10px] opacity-75">{object.kind.replaceAll('_', ' ')}</span></button>)}</div>
      </section>
      <section className="min-w-0 rounded-2xl border border-brand-border bg-brand-white p-4"><h2 className="font-display font-extrabold text-brand-navy">Object properties</h2>{selected ? <><div className="mt-2 flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><p className="break-words text-sm font-bold text-brand-navy">{selected.label}</p><p className="mt-1 break-words text-[10px] text-ink-muted">{selected.provenance.replaceAll('_', ' ')} · {selected.measurementReliability.replaceAll('_', ' ')}</p></div><button aria-label={`Toggle visibility for ${selected.label}`} aria-pressed={selected.visible} className="grid size-10 shrink-0 place-items-center rounded-lg border border-brand-border text-brand-navy" disabled={isLocked(selected)} onClick={() => updateObject(selected.objectId, { visible: !selected.visible })} type="button">{selected.visible ? <Eye aria-hidden="true" size={15} /> : <EyeOff aria-hidden="true" size={15} />}</button></div>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">{(['x', 'y', 'z'] as const).map((axis) => <label className="text-[10px] font-semibold text-ink-muted" key={`position-${axis}`}>Position {axis.toUpperCase()} (m)<input aria-label={`Position ${axis.toUpperCase()}`} className={fieldClass} disabled={isLocked(selected)} max="5000" min="-5000" onChange={(event) => editVector('position', axis, Number(event.target.value))} step="0.1" type="number" value={selected.position[axis]} /></label>)}</div>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">{(['x', 'y', 'z'] as const).map((axis) => <label className="text-[10px] font-semibold text-ink-muted" key={`dimensions-${axis}`}>Size {axis.toUpperCase()} (m)<input aria-label={`Size ${axis.toUpperCase()}`} className={fieldClass} disabled={isLocked(selected)} max="10000" min="0.01" onChange={(event) => editVector('dimensions', axis, Number(event.target.value))} step="0.1" type="number" value={selected.dimensions[axis]} /></label>)}</div>
          <label className="mt-2 block max-w-40 text-[10px] font-semibold text-ink-muted">Rotation Y (degrees)<input aria-label="Rotation Y degrees" className={fieldClass} disabled={isLocked(selected)} onChange={(event) => editVector('rotation', 'y', Number(event.target.value) * Math.PI / 180)} step="1" type="number" value={Math.round(selected.rotation.y * 180 / Math.PI)} /></label>
          <label className="mt-3 inline-flex min-h-10 items-center gap-3 text-xs font-semibold text-brand-navy">Object material colour<input aria-label="Object material colour" className="size-10 cursor-pointer rounded border border-brand-border bg-brand-white p-1 disabled:cursor-not-allowed" disabled={isLocked(selected)} onChange={(event) => updateObject(selected.objectId, { material: { ...selected.material, color: event.target.value } })} type="color" value={selected.material.color} /></label>
          <div className="mt-2 grid max-w-md gap-2 sm:grid-cols-2"><label className="text-[10px] font-semibold text-ink-muted">Material roughness<input aria-label="Material roughness" className={fieldClass} disabled={isLocked(selected)} max="1" min="0" onChange={(event) => updateObject(selected.objectId, { material: { ...selected.material, roughness: Number(event.target.value) } })} step="0.05" type="number" value={selected.material.roughness} /></label><label className="text-[10px] font-semibold text-ink-muted">Material metalness<input aria-label="Material metalness" className={fieldClass} disabled={isLocked(selected)} max="1" min="0" onChange={(event) => updateObject(selected.objectId, { material: { ...selected.material, metalness: Number(event.target.value) } })} step="0.05" type="number" value={selected.material.metalness} /></label></div>
          <p className="mt-2 text-[10px] text-ink-muted">Blueprint source: {selected.sourceReferences.blueprintElementId ? `element ${selected.sourceReferences.blueprintElementId} · page ${selected.sourceReferences.blueprintPage}` : 'none'}{selected.sourceReferences.photographAnnotationIds.length ? ` · ${selected.sourceReferences.photographAnnotationIds.length} photo annotation reference(s)` : ''}</p>
          {isLocked(selected) ? <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-bold text-status-amber"><LockKeyhole aria-hidden="true" size={14} /> Unlock this object category to edit.</p> : <button className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-full border border-status-red/30 px-3 text-xs font-bold text-status-red" onClick={() => removeObject(selected.objectId)} type="button"><Trash2 aria-hidden="true" size={14} /> Remove object</button>}
        </> : <p className="mt-3 text-sm text-ink-muted">Select an object in either view or in the object list.</p>}
      </section>
    </div>
    {saveError && <p aria-live="assertive" className="rounded-xl border border-status-red/30 bg-status-red/5 p-3 text-sm text-status-red">{saveError}</p>}
    {!readOnly && <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-border bg-brand-white p-3"><p aria-live="polite" className="text-xs font-semibold text-ink-muted">{dirty ? 'Unsaved local edits' : `Saved scene revision ${scene.revision}`}</p><Button disabled={!dirty || saving} onClick={() => void save()} variant="accent">{saving ? 'Saving scene…' : 'Save scene revision'} <Save aria-hidden="true" size={15} /></Button></div>}
    <p className="inline-flex items-center gap-2 text-[10px] leading-5 text-ink-subtle"><Box aria-hidden="true" size={13} /> Approximate planning geometry. Generated seating capacity is based on the visible procedural seat layout, not expected visitors.</p>
  </section>
}
