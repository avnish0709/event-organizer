import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { ArrowRight, RefreshCw, Ruler, Sparkles } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import { PageHeader } from '../components/ui/PageHeader'
import { getConfirmedGeometry, getGeometryRevision, getLatestPhotographAnalysis, getLatestArchitecturalReview, getProject, listGeometryRevisions, type ArchitecturalReviewRevision, type GeometryDocument, type GeometryRevision, type PhotographAnalysisJob, type StoredProject } from '../features/upload/projectApi'
import { generateScene, getScene, getSceneRevision, listScenes, listSceneRevisions, saveSceneEdit } from '../features/studio/sceneApi'
import { useStudioStore } from '../features/studio/studioStore'
import type { SceneEditRequest, SceneGenerationRequest, SceneRevision, StageInput, VenueScene } from '../features/studio/types'

const inputClass = 'mt-1 w-full min-w-0 rounded-xl border border-brand-border bg-brand-white px-3 py-2.5 text-sm text-brand-navy focus:border-brand-coral focus:outline-none focus:ring-2 focus:ring-brand-coral/15'
const toMeters = (value: number, unit: 'm' | 'ft') => value * (unit === 'ft' ? 0.3048 : 1)
const indoorTypes = new Set(['theatre','auditorium','concert-hall','club-nightclub','banquet-hall','convention-centre','exhibition-hall','indoor-sports-arena','community-hall','conference-hall','arena','national-indoor-arenas'])
function cutawayView(scene: VenueScene, venueType: string): VenueScene {
  if (!indoorTypes.has(venueType)) return scene
  return { ...scene, objects: scene.objects.map((item) => ['wall','roof'].includes(item.kind) ? { ...item, visible: false } : item) }
}
type StageForm = Omit<StageInput, 'positionZM' | 'provenance'> & { positionZM: string }
const SceneEditor = lazy(() => import('../features/studio/SceneEditor').then((module) => ({ default: module.SceneEditor })))

export function StudioPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const projectIdParam = searchParams.get('projectId') ?? ''
  const [projectIdInput, setProjectIdInput] = useState(projectIdParam)
  const [project, setProject] = useState<StoredProject | null>(null)
  const [geometry, setGeometry] = useState<GeometryDocument | null>(null)
  const [geometryRevisions, setGeometryRevisions] = useState<GeometryRevision[]>([])
  const [photoJob, setPhotoJob] = useState<PhotographAnalysisJob | null>(null)
  const [architectureReview, setArchitectureReview] = useState<ArchitecturalReviewRevision | null>(null)
  const [scenes, setScenes] = useState<VenueScene[]>([])
  const [sceneRevisions, setSceneRevisions] = useState<SceneRevision[]>([])
  const [selectedPhotoAnnotations, setSelectedPhotoAnnotations] = useState<string[]>([])
  const [stage, setStage] = useState<StageForm>({ widthM: 8, depthM: 4, heightM: 1.2, positionXM: 0, positionZM: '', rotationYRadians: 0 })
  const [stageMeasured, setStageMeasured] = useState(false)
  const [structureHeight, setStructureHeight] = useState(5)
  const [structureMeasured, setStructureMeasured] = useState(false)
  const [seatRows, setSeatRows] = useState(8)
  const [seatsPerRow, setSeatsPerRow] = useState(16)
  const [aisleCount, setAisleCount] = useState(1)
  const [rowSpacing, setRowSpacing] = useState(0.85)
  const [seatSpacing, setSeatSpacing] = useState(0.55)
  const [rowRise, setRowRise] = useState(0)
  const [supportPillarCount, setSupportPillarCount] = useState(0)
  const [includeStadiumTiers, setIncludeStadiumTiers] = useState(false)
  const [stadiumFieldElementId, setStadiumFieldElementId] = useState('')
  const [stadiumOuterElementId, setStadiumOuterElementId] = useState('')
  const [stadiumWidth, setStadiumWidth] = useState(90)
  const [stadiumLength, setStadiumLength] = useState(90)
  const [stadiumBowlDepth, setStadiumBowlDepth] = useState(14)
  const [stadiumTierCount, setStadiumTierCount] = useState(3)
  const [stadiumTierHeight, setStadiumTierHeight] = useState(0.9)
  const [stadiumSectorCount, setStadiumSectorCount] = useState(8)
  const [stadiumRoof, setStadiumRoof] = useState(false)
  const [stadiumLights, setStadiumLights] = useState(false)
  const [loading, setLoading] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const scene = useStudioStore((state) => state.scene)
  const setScene = useStudioStore((state) => state.setScene)
  const clearScene = useStudioStore((state) => state.clear)
  const activeSceneHead = scene ? scenes.find((item) => item.sceneId === scene.sceneId) : undefined
  const viewingHistoricalRevision = Boolean(scene && activeSceneHead && scene.revisionId !== activeSceneHead.revisionId)

  const loadProject = async (projectId: string) => {
    const cleanId = projectId.trim()
    if (!cleanId) { setError('Enter a project ID from a completed upload.'); return }
    setLoading(true); setError(''); setNotice(''); setProject(null); setGeometry(null); setPhotoJob(null); setArchitectureReview(null); setScenes([]); clearScene()
    try {
      const loaded = await getProject(cleanId)
      if (loaded.status !== 'uploaded') throw new Error('This project has not completed its file uploads yet.')
      setProject(loaded)
      setProjectIdInput(cleanId)
      const next = new URLSearchParams(searchParams)
      next.set('projectId', cleanId)
      next.delete('sceneId')
      setSearchParams(next, { replace: true })
      const [confirmed, photo, storedScenes, revisions] = await Promise.allSettled([
        getConfirmedGeometry(cleanId), getLatestPhotographAnalysis(cleanId), listScenes(cleanId), listGeometryRevisions(cleanId),
      ])
      if (confirmed.status === 'fulfilled' && confirmed.value) {
        setGeometry(confirmed.value)
        setGeometryRevisions(revisions.status === 'fulfilled' ? revisions.value : [])
        const field = confirmed.value.elements.find((item) => ['playing_field', 'boundary'].includes(item.kind))
        const outer = confirmed.value.elements.find((item) => item.kind === 'stadium_boundary')
        setStadiumFieldElementId(field?.id ?? '')
        setStadiumOuterElementId(outer?.id ?? '')
      } else { setGeometry(null); setGeometryRevisions([]); setStadiumFieldElementId(''); setStadiumOuterElementId('') }
      if (photo.status === 'fulfilled' && photo.value?.status === 'awaiting_review') setPhotoJob(photo.value)
      if (photo.status === 'fulfilled' && photo.value?.status === 'awaiting_review') {
        try { setArchitectureReview(await getLatestArchitecturalReview(cleanId, photo.value.jobId)) }
        catch (reason) { setError(reason instanceof Error ? reason.message : 'Reviewed photograph architecture could not be loaded.') }
      }
      if (storedScenes.status === 'fulfilled') setScenes(storedScenes.value)
      const requestedSceneId = searchParams.get('sceneId')
      const initialScene = requestedSceneId ? storedScenes.status === 'fulfilled' ? storedScenes.value.find((item) => item.sceneId === requestedSceneId) : undefined : undefined
      const nextScene = initialScene ?? (storedScenes.status === 'fulfilled' ? storedScenes.value[0] : undefined)
      if (nextScene) {
        setScene(cutawayView(nextScene, loaded.type))
        setSceneRevisions(await listSceneRevisions(cleanId, nextScene.sceneId))
      }
      const unit = loaded.dimensions.unit
      const width = toMeters(loaded.dimensions.width, unit)
      const length = toMeters(loaded.dimensions.length, unit)
      setStadiumWidth(width)
      setStadiumLength(length)
      setStage({ widthM: Math.min(8, width * 0.25), depthM: Math.min(4, length * 0.12), heightM: 1.2, positionXM: 0, positionZM: '', rotationYRadians: 0 })
      const ceiling = loaded.indoorMeasurements?.ceilingHeight
      if (ceiling) { setStructureHeight(toMeters(ceiling, unit)); setStructureMeasured(true) }
      else { setStructureHeight(5); setStructureMeasured(false) }
      setIncludeStadiumTiers(['cricket-stadium', 'stadium'].includes(loaded.type))
      setNotice(nextScene ? `Opened saved scene revision ${nextScene.revision}.` : 'Project loaded. Review generation assumptions, then create an approximate scene.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Project and saved scene data could not be retrieved.')
    } finally { setLoading(false) }
  }

  useEffect(() => {
    if (!projectIdParam) return
    const task = window.setTimeout(() => { void loadProject(projectIdParam) }, 0)
    return () => window.clearTimeout(task)
    // URL-driven project changes are the only automatic reload trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIdParam])

  const annotationOptions = useMemo(() => photoJob?.annotations.filter((item) => item.reviewStatus !== 'rejected') ?? [], [photoJob])
  const generationBody = (mode: SceneGenerationRequest['mode'], stadiumReconstruction = false): SceneGenerationRequest => ({
    mode,
    ...(mode === 'confirmed_blueprint' && geometry?.revisionId ? { geometryRevisionId: geometry.revisionId } : {}),
    ...(architectureReview ? { photographAnalysisJobId: architectureReview.jobId, photographArchitectureReviewRevisionId: architectureReview.revisionId, photographAnnotationIds: selectedPhotoAnnotations } : selectedPhotoAnnotations.length && photoJob ? { photographAnalysisJobId: photoJob.jobId, photographAnnotationIds: selectedPhotoAnnotations } : { photographAnnotationIds: [] }),
    structureHeightM: structureHeight,
    structureHeightProvenance: structureMeasured ? 'user_provided_unverified' : 'assumed',
    stage: {
      ...stage, positionZM: stage.positionZM.trim() ? Number(stage.positionZM) : null,
      provenance: stageMeasured ? 'user_provided_unverified' : 'assumed',
    },
    seating: { rows: seatRows, seatsPerRow, aisleCount, rowSpacingM: rowSpacing, seatSpacingM: seatSpacing, rowRiseM: rowRise, pattern: includeStadiumTiers ? 'bowl' : 'rectangular' },
    supportPillarCount,
    includeStadiumTiers,
    ...(stadiumReconstruction && mode === 'confirmed_blueprint' && isStadium && stadiumFieldElementId ? {
      stadium: {
        playingFieldElementId: stadiumFieldElementId,
        ...(stadiumOuterElementId ? { outerBoundaryElementId: stadiumOuterElementId } : {}),
        outerWidthM: stadiumWidth, outerLengthM: stadiumLength, bowlDepthM: stadiumBowlDepth,
        tierCount: stadiumTierCount, tierHeightM: stadiumTierHeight, sectorCount: stadiumSectorCount,
        roofCanopy: stadiumRoof, floodlightTowers: stadiumLights,
      },
    } : {}),
  })
  const runGeneration = async (mode: SceneGenerationRequest['mode'], stadiumReconstruction = false) => {
    if (!project) return
    setGenerating(true); setError(''); setNotice('Generating scene from project inputs…')
    try {
      const generated = await generateScene(project.projectId, generationBody(mode, stadiumReconstruction))
      setScene(cutawayView(generated, project.type))
      setScenes((current) => [generated, ...current.filter((item) => item.sceneId !== generated.sceneId)])
      setSceneRevisions(await listSceneRevisions(project.projectId, generated.sceneId))
      const next = new URLSearchParams(searchParams); next.set('projectId', project.projectId); next.set('sceneId', generated.sceneId); setSearchParams(next, { replace: true })
      setNotice(`Scene generation completed and S3 revision ${generated.revision} was saved.`)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Scene generation failed. Review inputs and try again.'); setNotice('') }
    finally { setGenerating(false) }
  }

  const handleSave = async (current: VenueScene) => {
    const request: SceneEditRequest = { expectedRevisionId: current.revisionId, objects: current.objects, locks: current.locks, assumptions: current.assumptions, warnings: current.warnings }
    const saved = await saveSceneEdit(current.projectId, current.sceneId, request)
    setScene(saved)
    setScenes((items) => items.map((item) => item.sceneId === saved.sceneId ? saved : item))
    setSceneRevisions(await listSceneRevisions(saved.projectId, saved.sceneId))
    setNotice(`Scene changes saved as revision ${saved.revision}.`)
  }

  const openScene = async (sceneId: string) => {
    if (!project || !sceneId) return
    setError('')
    try {
      const opened = await getScene(project.projectId, sceneId)
      setScene(cutawayView(opened, project.type))
      setSceneRevisions(await listSceneRevisions(project.projectId, sceneId))
      const next = new URLSearchParams(searchParams); next.set('projectId', project.projectId); next.set('sceneId', sceneId); setSearchParams(next, { replace: true })
      setNotice(`Opened saved scene revision ${opened.revision}.`)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Saved scene could not be opened.') }
  }

  const openRevision = async (revisionId: string) => {
    if (!project || !scene || !revisionId) return
    setError('')
    try { setScene(cutawayView(await getSceneRevision(project.projectId, scene.sceneId, revisionId), project.type)); setNotice('Opened selected immutable scene revision.') }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Scene revision could not be opened.') }
  }

  const field = (label: string, value: number, change: (value: number) => void, min = 0, max = 10000, step = 0.1) => <label className="min-w-0 text-xs font-semibold text-brand-navy">{label}<input className={inputClass} max={max} min={min} onChange={(event) => change(Number(event.target.value))} step={step} type="number" value={value} /></label>
  const isStadium = Boolean(project && ['cricket-stadium', 'stadium'].includes(project.type))

  return <section className="mx-auto min-w-0 max-w-[90rem] px-[var(--space-page)] pb-24 pt-8 sm:py-12">
    <PageHeader description="Generate editable, approximate venue geometry from a confirmed blueprint revision or the measurements and structural parameters you provide." eyebrow="Design workspace" title="Venue Studio" />
    <p className="mt-3 max-w-3xl text-sm leading-6 text-ink-muted">The browser renders real Three.js meshes from a versioned scene. Procedural geometry is a planning draft, not photogrammetry, a survey, or a certified venue model.</p>
    <section aria-label="Open project" className="mt-6 rounded-2xl border border-brand-border bg-brand-white p-4 sm:p-5"><div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"><label className="min-w-0 text-xs font-bold text-brand-navy" htmlFor="studio-project-id">Completed venue project ID<input className={inputClass} id="studio-project-id" onChange={(event) => setProjectIdInput(event.target.value)} placeholder="Paste the ID from the upload success panel" value={projectIdInput} /></label><Button className="self-end" disabled={loading || !projectIdInput.trim()} onClick={() => void loadProject(projectIdInput)} variant="secondary">{loading ? 'Loading…' : 'Load project'} <RefreshCw aria-hidden="true" size={14} /></Button></div>
      {project && <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-brand-border pt-3"><p className="min-w-0 break-words text-sm font-bold text-brand-navy">{project.name} · {project.type} · {toMeters(project.dimensions.width, project.dimensions.unit).toFixed(2)} × {toMeters(project.dimensions.length, project.dimensions.unit).toFixed(2)} m</p><span className="text-xs text-ink-muted">Expected visitors: {project.expectedVisitors.toLocaleString()} · not a seat count</span></div>}
    </section>
    {error && <p aria-live="assertive" className="mt-4 rounded-xl border border-status-red/30 bg-status-red/5 p-3 text-sm text-status-red">{error}</p>}
    {notice && <p aria-live="polite" className="mt-4 rounded-xl border border-brand-border bg-brand-white p-3 text-sm text-brand-navy">{notice}</p>}

    {project && <>
      <section className="mt-5 grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="min-w-0 rounded-2xl border border-brand-border bg-brand-white p-4 sm:p-5"><div className="flex items-center gap-2"><Ruler aria-hidden="true" className="text-brand-coral" size={18} /><h2 className="font-display font-extrabold text-brand-navy">Review scene parameters</h2></div><p className="mt-1 text-xs leading-5 text-ink-muted">Stage and seating starter values are assumptions unless you mark values as based on your own measurement. Expected visitors do not set seat count.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">{field('Stage width (m)', stage.widthM, (value) => setStage({ ...stage, widthM: value }), 0.5, 300)}{field('Stage depth (m)', stage.depthM, (value) => setStage({ ...stage, depthM: value }), 0.5, 300)}{field('Stage height (m)', stage.heightM, (value) => setStage({ ...stage, heightM: value }), 0, 30)}</div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">{field('Stage X position (m)', stage.positionXM, (value) => setStage({ ...stage, positionXM: value }), -5000, 5000)}<label className="min-w-0 text-xs font-semibold text-brand-navy">Stage Z position (m)<input className={inputClass} onChange={(event) => setStage({ ...stage, positionZM: event.target.value })} placeholder="Auto at front edge" step="0.1" type="number" value={stage.positionZM} /></label>{field('Structure height (m)', structureHeight, setStructureHeight, 0.1, 100)}</div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2"><label className="flex min-h-10 items-center gap-2 text-xs text-ink-muted"><input checked={stageMeasured} onChange={(event) => setStageMeasured(event.target.checked)} type="checkbox" />Stage values are user-provided measurements</label><label className="flex min-h-10 items-center gap-2 text-xs text-ink-muted"><input checked={structureMeasured} onChange={(event) => setStructureMeasured(event.target.checked)} type="checkbox" />Structure height is a user-provided measurement</label></div>
          <div className="mt-4 grid gap-3 sm:grid-cols-4">{field('Seat rows', seatRows, setSeatRows, 0, 200, 1)}{field('Seats per row', seatsPerRow, setSeatsPerRow, 0, 200, 1)}{field('Aisle gaps per row', aisleCount, setAisleCount, 0, 20, 1)}{field('Row spacing (m)', rowSpacing, setRowSpacing, 0.55, 2)}</div>
          {project && ['theatre','auditorium','concert-hall','club-nightclub','banquet-hall','convention-centre','exhibition-hall','indoor-sports-arena','community-hall','conference-hall','arena','national-indoor-arenas'].includes(project.type) && <div className="mt-3 grid gap-3 sm:grid-cols-3">{field('Assumed row rise (m)', rowRise, setRowRise, 0, 0.5)}{field('Assumed support pillars', supportPillarCount, setSupportPillarCount, 0, 50, 1)}<p className="self-end pb-2 text-xs leading-5 text-ink-muted">Row rise and pillar positions are editable assumptions, never photo-measured facts.</p></div>}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">{field('Seat spacing (m)', seatSpacing, setSeatSpacing, 0.4, 1.5)}{isStadium && <label className="flex min-h-10 items-center gap-2 self-end pb-2 text-xs font-semibold text-brand-navy"><input checked={includeStadiumTiers} onChange={(event) => setIncludeStadiumTiers(event.target.checked)} type="checkbox" />Add assumed elliptical stadium seating tiers</label>}</div>
          {isStadium && <p className="mt-2 rounded-lg bg-brand-cream p-2.5 text-xs leading-5 text-brand-navy">A stadium project’s overall height is never used as a wall/tier height. The field proportions and optional seating bowl are labeled assumptions until reviewed.</p>}
          {isStadium && geometry && <div className="mt-4 rounded-xl border border-brand-border bg-brand-cream/70 p-3">
            <h3 className="text-sm font-extrabold text-brand-navy">Stadium blueprint reconstruction</h3>
            <p className="mt-1 text-xs leading-5 text-ink-muted">Choose confirmed horizontal blueprint regions. Tier elevations, radial aisle guides, roof and floodlights are procedural assumptions. Existing 2D revisions remain unchanged.</p>
            <label className="mt-3 block text-xs font-semibold text-brand-navy">Confirmed playing-field outline<select aria-label="Confirmed playing-field outline" className={inputClass} onChange={(event) => setStadiumFieldElementId(event.target.value)} value={stadiumFieldElementId}><option value="">Choose a confirmed field boundary</option>{geometry.elements.filter((item) => ['playing_field', 'boundary'].includes(item.kind) && item.geometry === 'Polygon').map((item) => <option key={item.id} value={item.id}>{item.label} · {item.kind.replaceAll('_', ' ')}</option>)}</select></label>
            <label className="mt-3 block text-xs font-semibold text-brand-navy">Optional confirmed outer outline<select aria-label="Optional confirmed outer stadium outline" className={inputClass} onChange={(event) => setStadiumOuterElementId(event.target.value)} value={stadiumOuterElementId}><option value="">Use estimated outer dimensions below</option>{geometry.elements.filter((item) => ['stadium_boundary', 'boundary'].includes(item.kind) && item.id !== stadiumFieldElementId && item.geometry === 'Polygon').map((item) => <option key={item.id} value={item.id}>{item.label} · {item.kind.replaceAll('_', ' ')}</option>)}</select></label>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">{field('Estimated outer width (m)', stadiumWidth, setStadiumWidth, 2, 10000)}{field('Estimated outer length (m)', stadiumLength, setStadiumLength, 2, 10000)}{field('Bowl depth (m)', stadiumBowlDepth, setStadiumBowlDepth, 2, 150)}{field('Tier count', stadiumTierCount, setStadiumTierCount, 1, 8, 1)}{field('Tier rise (m)', stadiumTierHeight, setStadiumTierHeight, 0.3, 3)}{field('Radial sectors', stadiumSectorCount, setStadiumSectorCount, 2, 24, 1)}</div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2"><label className="flex min-h-10 items-center gap-2 text-xs text-brand-navy"><input checked={stadiumRoof} onChange={(event) => setStadiumRoof(event.target.checked)} type="checkbox" />Add assumed roof canopy</label><label className="flex min-h-10 items-center gap-2 text-xs text-brand-navy"><input checked={stadiumLights} onChange={(event) => setStadiumLights(event.target.checked)} type="checkbox" />Add assumed floodlight towers</label></div>
            <p className="mt-2 text-[11px] leading-5 text-ink-muted">Outer dimensions begin from project metadata and remain unverified. The historical 71 m calibration and 291 m overall venue height are not treated as surveyed stadium elevation.</p>
          </div>}
          {geometryRevisions.length > 0 && <label className="mt-3 block text-xs font-semibold text-brand-navy">Confirmed blueprint source revision<select className={inputClass} onChange={(event) => { const selectedRevision = geometryRevisions.find((item) => item.revisionId === event.target.value); if (selectedRevision) void getGeometryRevision(project.projectId, selectedRevision.revisionId).then((loaded) => { setGeometry(loaded); setStadiumFieldElementId(loaded.elements.find((item) => ['playing_field', 'boundary'].includes(item.kind))?.id ?? ''); setStadiumOuterElementId(loaded.elements.find((item) => item.kind === 'stadium_boundary')?.id ?? '') }).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Geometry revision could not be loaded.')) }} value={geometry?.revisionId ?? ''}>{geometryRevisions.map((item) => <option key={item.revisionId} value={item.revisionId}>Revision {item.revisionNumber}{item.active ? ' · active' : ''}</option>)}</select></label>}
        </div>
        <div className="min-w-0 space-y-3 rounded-2xl border border-brand-border bg-brand-white p-4 sm:p-5"><div className="flex items-center gap-2"><Sparkles aria-hidden="true" className="text-brand-coral" size={18} /><h2 className="font-display font-extrabold text-brand-navy">Choose a real input workflow</h2></div><p className="text-xs leading-5 text-ink-muted">Both actions build actual meshes and save a private S3 scene revision after generation. No source files or prior geometry are modified.</p>
          <Button className="w-full justify-between" disabled={generating || !geometry?.revisionId} onClick={() => void runGeneration('confirmed_blueprint')} variant="primary">{generating ? 'Generating…' : 'Generate from confirmed blueprint'} <ArrowRight aria-hidden="true" size={15} /></Button>
          {isStadium && <Button className="w-full justify-between" disabled={generating || !geometry?.revisionId || !stadiumFieldElementId} onClick={() => void runGeneration('confirmed_blueprint', true)} variant="accent">{generating ? 'Generating…' : 'Generate complete approximate stadium'} <ArrowRight aria-hidden="true" size={15} /></Button>}
          {!geometry?.revisionId && <p className="text-[11px] leading-5 text-ink-muted">No confirmed geometry is available. Run blueprint analysis, calibrate, and confirm elements in the Upload page; or use the dimension-based workflow below.</p>}
          <Button className="w-full justify-between" disabled={generating} onClick={() => void runGeneration('dimensions')} variant="accent">Generate from dimensions <ArrowRight aria-hidden="true" size={15} /></Button>
          <div className="rounded-xl bg-brand-cream p-3"><p className="text-xs font-bold text-brand-navy">Reviewed photograph references</p>{photoJob ? <><p className="mt-1 text-[11px] leading-5 text-ink-muted">Saved annotations can be attached to this scene as provenance only; they do not create positions or dimensions.</p><div className="mt-2 max-h-32 space-y-1 overflow-y-auto">{annotationOptions.length ? annotationOptions.map((annotation) => <label className="flex min-h-9 items-center gap-2 break-words text-xs text-brand-navy" key={annotation.annotationId}><input checked={selectedPhotoAnnotations.includes(annotation.annotationId)} onChange={(event) => setSelectedPhotoAnnotations((current) => event.target.checked ? [...current, annotation.annotationId] : current.filter((id) => id !== annotation.annotationId))} type="checkbox" />{annotation.className} · {annotation.provenance} · {annotation.reviewStatus}</label>) : <p className="text-[11px] text-ink-muted">No saved, non-rejected annotations in the latest analysis.</p>}</div></> : <p className="mt-1 text-[11px] leading-5 text-ink-muted">No completed photo review found. Scene generation does not infer structure from uploaded photographs.</p>}</div>
        </div>
      </section>
      {scenes.length > 0 && <div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold text-brand-navy">Open saved scene<select className={inputClass} onChange={(event) => void openScene(event.target.value)} value={scene?.sceneId ?? ''}><option value="">Choose a saved scene</option>{scenes.map((item) => <option key={item.sceneId} value={item.sceneId}>Scene {item.sceneId.slice(0, 8)} · revision {item.revision} · {item.sourceMode.replaceAll('_', ' ')}</option>)}</select></label>{scene && <label className="text-xs font-semibold text-brand-navy">Open immutable revision<select className={inputClass} onChange={(event) => void openRevision(event.target.value)} value={scene.revisionId}>{sceneRevisions.map((item) => <option key={item.revisionId} value={item.revisionId}>Revision {item.revision}</option>)}</select></label>}</div>}
      {scene && <div className="mt-5"><Suspense fallback={<p className="rounded-xl border border-brand-border bg-brand-white p-4 text-sm text-brand-navy" role="status">Loading interactive scene editor…</p>}><SceneEditor onSave={handleSave} readOnly={viewingHistoricalRevision} /></Suspense></div>}
    </>}
    {!project && !loading && <div className="mt-5 rounded-2xl border border-brand-border bg-brand-white p-5"><p className="text-sm leading-6 text-ink-muted">Start with a project that has completed private file uploads. You can open it from Upload success or paste its project ID here.</p><Link className="mt-3 inline-flex items-center gap-2 text-sm font-bold text-brand-navy underline decoration-brand-coral underline-offset-4" to="/upload">Prepare venue inputs <ArrowRight aria-hidden="true" size={14} /></Link></div>}
    {project && geometry?.calibrationReference?.measurementReliability === 'legacy_unverified' && <p className="mt-4 rounded-xl border border-status-amber/30 bg-status-amber/5 p-3 text-xs leading-5 text-brand-navy">This blueprint’s historical calibration has no recorded measurement provenance. It remains legacy_unverified and is not treated as survey-verified.</p>}
    {project && <p className="mt-5 text-[10px] leading-5 text-ink-subtle">Generation inputs use project measurements in {project.dimensions.unit}; scene objects are converted to meters. The project’s expected visitor count is metadata only. Review object provenance, assumptions, and source links before editing or saving.</p>}
  </section>
}
