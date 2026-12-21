import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, LoaderCircle, Plus, Trash2 } from 'lucide-react'
import { screenToBlueprintPoint } from './blueprintCoordinates'
import { measurementReliabilityLabels } from './measurementReliability'
import {
  confirmBlueprintGeometry, getBlueprintAnalysis, getBlueprintAnalysisPreview, startBlueprintAnalysis,
  getGeometryRevision, listGeometryRevisions, restoreGeometryRevision,
  type BlueprintAnalysisJob, type BlueprintCandidate, type GeometryDocument, type GeometryRevision, type MeasurementReliability, type PixelPoint, type StoredAsset, type StructuralGeometryKind,
} from './projectApi'

type Props = { projectId: string; blueprints: StoredAsset[]; unit: 'm' | 'ft' }
type AddKind = 'wall' | 'region' | null
const types: BlueprintCandidate['kind'][] = ['line_candidate', 'boundary_candidate', 'structural_candidate', 'measurement_annotation', 'wall', 'boundary', 'pillar', 'stage', 'seating_area', 'opening', 'playing_field', 'stadium_boundary', 'seating_bowl', 'seating_level', 'sector', 'aisle', 'entrance']
const structuralTypes: StructuralGeometryKind[] = ['wall', 'boundary', 'pillar', 'stage', 'seating_area', 'opening', 'playing_field', 'stadium_boundary', 'seating_bowl', 'seating_level', 'sector', 'aisle', 'entrance']
const makeId = () => globalThis.crypto?.randomUUID?.() ?? 'manual-' + Date.now() + '-' + Math.random().toString(36).slice(2)
const makeRequestId = () => globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (digit) => {
  const random = Math.floor(Math.random() * 16)
  return (digit === 'x' ? random : (random & 0x3) | 0x8).toString(16)
})
const reviewDraftKey = (projectId: string, jobId: string) => `event-organizer:blueprint-review:${projectId}:${jobId}`
const lastReviewJobKey = (projectId: string) => `event-organizer:blueprint-review:last-job:${projectId}`

type ReviewDraft = {
  projectId: string
  jobId: string
  assetId: string
  pageNumber: number
  selectedIds: string[]
  edited: Record<string, BlueprintCandidate>
  manualCandidates: BlueprintCandidate[]
  deletedIds: string[]
  calibration: { firstPoint?: PixelPoint; secondPoint?: PixelPoint }
  distanceMeters: string
  calibrationMode: 'reference_points' | 'verified_segment'
  measurementReliability: MeasurementReliability
  sourceDescription: string
  referenceElementId: string
  confirmationId: string | null
  unit: 'm' | 'ft'
}

export function BlueprintAnalysisPanel({ projectId, blueprints, unit }: Props) {
  const [assetId, setAssetId] = useState(blueprints[0]?.assetId ?? '')
  const [pageNumber, setPageNumber] = useState(1)
  const [job, setJob] = useState<BlueprintAnalysisJob | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [edited, setEdited] = useState<Record<string, BlueprintCandidate>>({})
  const [manualCandidates, setManualCandidates] = useState<BlueprintCandidate[]>([])
  const [activeId, setActiveId] = useState('')
  const [calibration, setCalibration] = useState<{ firstPoint?: PixelPoint; secondPoint?: PixelPoint }>({})
  const [distanceMeters, setDistanceMeters] = useState('')
  const [calibrationMode, setCalibrationMode] = useState<'reference_points' | 'verified_segment'>('reference_points')
  const [measurementReliability, setMeasurementReliability] = useState<MeasurementReliability>('user_provided_unverified')
  const [sourceDescription, setSourceDescription] = useState('')
  const [referenceElementId, setReferenceElementId] = useState('')
  const [pointMode, setPointMode] = useState<'first' | 'second' | null>(null)
  const [addKind, setAddKind] = useState<AddKind>(null)
  const [newPoints, setNewPoints] = useState<PixelPoint[]>([])
  const [dragging, setDragging] = useState<{ id: string; index: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [confirmationId, setConfirmationId] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [pageIndex, setPageIndex] = useState(0)
  const [filter, setFilter] = useState('')
  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set())
  const [revisionList, setRevisionList] = useState<GeometryRevision[]>([])
  const [savedDocument, setSavedDocument] = useState<GeometryDocument | null>(null)
  const [revisionLoading, setRevisionLoading] = useState(false)
  const [zoom, setZoom] = useState(1)
  const svgRef = useRef<SVGSVGElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const candidates = useMemo(() => [...(job?.candidates ?? []), ...manualCandidates].filter((item) => !deletedIds.has(item.id)).map((item) => edited[item.id] ?? item), [deletedIds, edited, job?.candidates, manualCandidates])
  const filteredCandidates = useMemo(() => candidates.filter((item) => `${item.label} ${item.kind}`.toLowerCase().includes(filter.toLowerCase())), [candidates, filter])
  const pageSize = 40
  const pageCount = Math.max(1, Math.ceil(filteredCandidates.length / pageSize))
  const currentPageIndex = Math.min(pageIndex, pageCount - 1)
  const visibleCandidates = filteredCandidates.slice(currentPageIndex * pageSize, (currentPageIndex + 1) * pageSize)
  const selectedCount = candidates.filter((item) => selected.has(item.id)).length
  const activeCandidate = candidates.find((item) => item.id === activeId)

  const loadGeometry = async (geometry: GeometryDocument) => {
    if (!geometry.analysisJobId) throw new Error('This saved revision has no linked analysis job and cannot restore its original overlay.')
    const loadedJob = await getBlueprintAnalysis(projectId, geometry.analysisJobId)
    const originals = new Set(loadedJob.candidates.map((item) => item.id))
    const restoredCandidates: BlueprintCandidate[] = geometry.elements.map((item) => ({
      id: item.id, kind: item.kind === 'other' ? 'structural_candidate' : item.kind, label: item.label, pixelGeometry: item.geometry,
      pixelCoordinates: item.coordinates.map((point) => ({ x: point.x / geometry.metersPerPixel, y: point.z / geometry.metersPerPixel })),
      confidence: item.confidence, uncertaintyPixels: item.uncertaintyMeters / geometry.metersPerPixel,
      detectionMethod: 'manual', verificationStatus: 'unverified', sourceAssetId: item.sourceAssetId, sourcePage: item.sourcePage,
    }))
    const elementIds = new Set(restoredCandidates.map((item) => item.id))
    setJob(loadedJob)
    setManualCandidates(restoredCandidates.filter((item) => !originals.has(item.id)))
    setEdited(Object.fromEntries(restoredCandidates.map((item) => [item.id, item])))
    setSelected(elementIds)
    setDeletedIds(new Set())
    setPageNumber(geometry.sourcePage)
    setAssetId(geometry.sourceAssetId)
    const reference = geometry.calibrationReference
    if (reference) {
      setCalibrationMode(reference.mode)
      setMeasurementReliability(reference.measurementReliability ?? 'legacy_unverified')
      setSourceDescription(reference.sourceDescription ?? '')
      setReferenceElementId(reference.referenceElementId ?? '')
      if (reference.mode === 'reference_points' && reference.firstPoint && reference.secondPoint) setCalibration({ firstPoint: reference.firstPoint, secondPoint: reference.secondPoint })
      setDistanceMeters(String(reference.distanceMeters / (unit === 'ft' ? 0.3048 : 1)))
    }
    setSavedDocument(geometry)
    setSaved(true)
    setPreviewUrl('')
  }

  useEffect(() => {
    let cancelled = false
    void listGeometryRevisions(projectId).then(async (items) => {
      if (cancelled) return
      setRevisionList(items)
      const active = items.find((item) => item.active)
      if (active) {
        const geometry = await getGeometryRevision(projectId, active.revisionId)
        if (!cancelled) await loadGeometry(geometry)
        return
      }
      const lastJobId = window.sessionStorage.getItem(lastReviewJobKey(projectId))
      if (!lastJobId) return
      const lastJob = await getBlueprintAnalysis(projectId, lastJobId)
      if (!cancelled) {
        setJob(lastJob)
        setAssetId(lastJob.assetId)
        setPageNumber(lastJob.pageNumber)
      }
    }).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Saved geometry revisions could not be loaded.'))
    return () => { cancelled = true }
  // Loading once on mount; saved geometry is authoritative for the selected project.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])

  useEffect(() => {
    if (!job) return
    try { window.sessionStorage.setItem(lastReviewJobKey(projectId), job.jobId) }
    catch { queueMicrotask(() => setError('The browser could not remember which analysis to reopen. Keep this review tab open until you save its geometry.')) }
  }, [job, projectId])

  useEffect(() => {
    if (!job || job.status !== 'awaiting_confirmation' || (saved && savedDocument?.analysisJobId === job.jobId)) return
    const key = reviewDraftKey(projectId, job.jobId)
    try {
      const raw = window.sessionStorage.getItem(key)
      if (!raw) return
      const draft = JSON.parse(raw) as ReviewDraft
      if (!Array.isArray(draft.selectedIds) || !Array.isArray(draft.manualCandidates) || !Array.isArray(draft.deletedIds) || typeof draft.edited !== 'object' || !draft.edited) throw new Error('Malformed geometry review draft')
      if (draft.projectId !== projectId || draft.jobId !== job.jobId || draft.assetId !== job.assetId || draft.pageNumber !== job.pageNumber) return
      const savedMeters = Number(draft.distanceMeters) * (draft.unit === 'ft' ? 0.3048 : 1)
      const distance = savedMeters / (unit === 'ft' ? 0.3048 : 1)
      queueMicrotask(() => {
        setSelected(new Set(draft.selectedIds))
        setEdited(draft.edited)
        setManualCandidates(draft.manualCandidates)
        setDeletedIds(new Set(draft.deletedIds))
        setCalibration(draft.calibration)
        setDistanceMeters(draft.distanceMeters ? String(distance) : '')
        setCalibrationMode(draft.calibrationMode)
        setMeasurementReliability(draft.measurementReliability ?? 'user_provided_unverified')
        setSourceDescription(draft.sourceDescription ?? '')
        setReferenceElementId(draft.referenceElementId)
        setConfirmationId(draft.confirmationId)
        setSaved(false)
      })
    } catch {
      queueMicrotask(() => setError('Your in-progress geometry review could not be restored from this browser tab. The saved project is unchanged; enter calibration and selections again before saving.'))
    }
  }, [job, projectId, saved, savedDocument?.analysisJobId, unit])

  useEffect(() => {
    if (!job || job.status !== 'awaiting_confirmation') return
    const key = reviewDraftKey(projectId, job.jobId)
    if (saved && savedDocument?.analysisJobId === job.jobId) {
      window.sessionStorage.removeItem(key)
      return
    }
    const draft: ReviewDraft = {
      projectId,
      jobId: job.jobId,
      assetId: job.assetId,
      pageNumber: job.pageNumber,
      selectedIds: [...selected],
      edited,
      manualCandidates,
      deletedIds: [...deletedIds],
      calibration,
      distanceMeters,
      calibrationMode,
      measurementReliability,
      sourceDescription,
      referenceElementId,
      confirmationId,
      unit,
    }
    try { window.sessionStorage.setItem(key, JSON.stringify(draft)) }
    catch { queueMicrotask(() => setError('The browser could not preserve this unsaved review. Keep this tab open or export your corrections before navigating away.')) }
  }, [job, projectId, selected, edited, manualCandidates, deletedIds, calibration, distanceMeters, calibrationMode, measurementReliability, sourceDescription, referenceElementId, confirmationId, unit, saved, savedDocument?.analysisJobId])

  const chooseRevision = async (revisionId: string) => {
    if (!revisionId) return
    setRevisionLoading(true); setError('')
    try { await loadGeometry(await getGeometryRevision(projectId, revisionId)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Geometry revision could not be loaded.') }
    finally { setRevisionLoading(false) }
  }

  const restoreRevision = async () => {
    if (!savedDocument?.revisionId) return
    setRevisionLoading(true); setError('')
    try { setSavedDocument(await restoreGeometryRevision(projectId, savedDocument.revisionId)); setRevisionList(await listGeometryRevisions(projectId)); setSaved(true) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Geometry revision could not be restored.') }
    finally { setRevisionLoading(false) }
  }

  useEffect(() => {
    if (!job || (job.status !== 'queued' && job.status !== 'processing')) return
    const timer = window.setTimeout(() => {
      void getBlueprintAnalysis(projectId, job.jobId).then(setJob).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Analysis status could not be refreshed.'))
    }, 800)
    return () => window.clearTimeout(timer)
  }, [job, projectId])

  useEffect(() => {
    if (!job || job.status !== 'awaiting_confirmation') return
    let url = ''
    void getBlueprintAnalysisPreview(projectId, job.jobId).then((blob) => {
      url = URL.createObjectURL(blob)
      setPreviewUrl(url)
    }).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'The source preview could not be loaded.'))
    return () => { if (url) URL.revokeObjectURL(url) }
  }, [job, projectId])

  const startAnalysis = async () => {
    if (!assetId) return
    setBusy(true); setError(''); setSaved(false); setSavedDocument(null); setJob(null); setPreviewUrl(''); setEdited({}); setManualCandidates([]); setSelected(new Set()); setDeletedIds(new Set()); setCalibration({}); setMeasurementReliability('user_provided_unverified'); setSourceDescription(''); setPageIndex(0)
    try { setJob(await startBlueprintAnalysis(projectId, assetId, pageNumber)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Blueprint analysis could not be started.') }
    finally { setBusy(false) }
  }

  const canvasPoint = (event: { clientX: number; clientY: number }) => {
    if (!svgRef.current || !job?.imageWidth || !job.imageHeight) return null
    return screenToBlueprintPoint(event.clientX, event.clientY, svgRef.current.getBoundingClientRect(), job.imageWidth, job.imageHeight)
  }

  const panViewport = (axis: 'x' | 'y', amount: number) => viewportRef.current?.scrollBy?.({ left: axis === 'x' ? amount : 0, top: axis === 'y' ? amount : 0, behavior: 'smooth' })
  const resetViewport = () => { setZoom(1); if (viewportRef.current) { viewportRef.current.scrollLeft = 0; viewportRef.current.scrollTop = 0 } }

  const setCandidatePoint = (id: string, index: number, point: PixelPoint) => {
    const base = edited[id] ?? job?.candidates.find((item) => item.id === id)
    if (!base) return
    const coordinates = base.pixelCoordinates.map((current, i) => i === index ? point : current)
    if (base.pixelGeometry === 'Polygon') {
      if (index === 0) coordinates[coordinates.length - 1] = point
      if (index === coordinates.length - 1) coordinates[0] = point
    }
    setEdited((current) => ({ ...current, [id]: { ...base, pixelCoordinates: coordinates } }))
    setSaved(false)
  }

  const addManual = (kind: 'wall' | 'region', points: PixelPoint[]) => {
    if (!job || points.length < (kind === 'wall' ? 2 : 3)) return
    const id = makeId()
    const coords = kind === 'region' && (points[0].x !== points.at(-1)?.x || points[0].y !== points.at(-1)?.y) ? [...points, points[0]] : points
    const candidate: BlueprintCandidate = {
      id, kind: kind === 'wall' ? 'wall' : 'boundary', label: kind === 'wall' ? 'User added line' : 'User added region',
      pixelGeometry: kind === 'wall' ? 'LineString' : 'Polygon', pixelCoordinates: coords,
      confidence: 1, uncertaintyPixels: 1, detectionMethod: 'manual', verificationStatus: 'unverified', sourceAssetId: job.assetId, sourcePage: job.pageNumber,
    }
    setEdited((current) => ({ ...current, [id]: candidate }))
    setManualCandidates((current) => [...current, candidate])
    setSelected((current) => new Set(current).add(id))
    setActiveId(id); setNewPoints([]); setAddKind(null)
    setSaved(false)
  }

  const handleCanvas = (event: React.MouseEvent<SVGSVGElement>) => {
    if (dragging) return
    const point = canvasPoint(event)
    if (!point) return
    if (pointMode) {
      setCalibration((current) => ({ ...current, [pointMode === 'first' ? 'firstPoint' : 'secondPoint']: point })); setSaved(false)
      setPointMode(pointMode === 'first' ? 'second' : null)
    } else if (addKind) {
      const next = [...newPoints, point]
      setNewPoints(next)
      if (addKind === 'wall' && next.length === 2) addManual('wall', next)
    }
  }

  const saveConfirmed = async () => {
    if (!job || (calibrationMode === 'reference_points' && (!calibration.firstPoint || !calibration.secondPoint)) || (calibrationMode === 'verified_segment' && !referenceElementId) || !Number.isFinite(Number(distanceMeters)) || Number(distanceMeters) <= 0) {
      setError(calibrationMode === 'reference_points' ? 'Select two reference points on the blueprint and enter their measured distance.' : 'Select a corrected wall or boundary line and enter its measured length.')
      return
    }
    const elements = candidates.filter((item) => selected.has(item.id)).map((item) => ({
      ...item,
      verificationStatus: edited[item.id] || !job.candidates.some((candidate) => candidate.id === item.id) ? 'corrected' as const : 'confirmed' as const,
    }))
    setSaving(true); setError(''); setSaved(false); setSaveFailed(false)
    if (elements.some((item) => ['line_candidate', 'boundary_candidate', 'structural_candidate', 'measurement_annotation'].includes(item.kind))) {
      setSaving(false)
      setError('Some selected candidates are still unclassified. Use “Classify selected as” or choose a structural type on each selected row before saving.')
      return
    }
    const operationId = confirmationId ?? makeRequestId()
    setConfirmationId(operationId)
    try {
      const savedGeometry = await confirmBlueprintGeometry(projectId, job.jobId, {
        confirmationId: operationId,
        analysisJobId: job.jobId,
        calibration: calibrationMode === 'reference_points'
          ? { mode: calibrationMode, firstPoint: calibration.firstPoint, secondPoint: calibration.secondPoint, distanceMeters: Number(distanceMeters) * (unit === 'ft' ? 0.3048 : 1), measurementReliability, sourceDescription }
          : { mode: calibrationMode, referenceElementId, distanceMeters: Number(distanceMeters) * (unit === 'ft' ? 0.3048 : 1), measurementReliability, sourceDescription },
        elements,
      })
      setSavedDocument(savedGeometry)
      setSaved(true)
      setConfirmationId(null)
      try {
        setRevisionList(await listGeometryRevisions(projectId))
      } catch {
        setError(`Geometry was saved as revision ${savedGeometry.revisionNumber ?? ''}, but revision history could not be refreshed. Your geometry is safe. Retry loading the revision list.`)
      }
    } catch (reason) {
      setSaveFailed(true)
      setError(reason instanceof Error ? reason.message : 'Confirmed geometry could not be saved. Your review is preserved in this browser tab; retry the save.')
    }
    finally { setSaving(false) }
  }

  const classifySelected = (kind: StructuralGeometryKind) => {
    setEdited((current) => {
      const next = { ...current }
      for (const candidate of candidates) {
        if (selected.has(candidate.id)) next[candidate.id] = { ...(current[candidate.id] ?? candidate), kind }
      }
      return next
    })
    setSaved(false)
    setError('')
  }

  const refreshRevisionList = async () => {
    setRevisionLoading(true)
    try { setRevisionList(await listGeometryRevisions(projectId)); setError('') }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Saved geometry revisions could not be loaded.') }
    finally { setRevisionLoading(false) }
  }

  return <section className="mt-6 min-w-0 rounded-card border border-brand-border bg-brand-white p-4 shadow-card sm:p-6" aria-labelledby="blueprint-review-title">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 max-w-2xl">
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-brand-coral">Phase 6.1 · Blueprint review</p>
        <h2 id="blueprint-review-title" className="mt-1 font-display text-xl font-extrabold text-brand-navy">Analyze a stored blueprint</h2>
        <p className="mt-2 text-sm leading-6 text-ink-muted">OpenCV proposes lines and shapes from the actual private file. Candidates are unverified. You set scale, correct the overlay, then confirm what belongs in the plan.</p>
      </div>
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <label className="min-w-0 text-xs font-semibold text-ink-muted">Blueprint<select className="mt-1 block min-h-11 w-full max-w-[15rem] rounded-xl border border-brand-border bg-brand-cream px-3 py-2 text-sm text-brand-navy" value={assetId} onChange={(event) => { setAssetId(event.target.value); setJob(null); setPreviewUrl('') }}>{blueprints.map((item) => <option key={item.assetId} value={item.assetId}>{item.filename}</option>)}</select></label>
        <label className="text-xs font-semibold text-ink-muted">PDF page<input aria-label="PDF page number" className="mt-1 block w-20 rounded-xl border border-brand-border bg-brand-cream px-3 py-2 text-sm text-brand-navy" min={1} max={20} type="number" value={pageNumber} onChange={(event) => setPageNumber(Math.min(20, Math.max(1, Number(event.target.value) || 1)))} /></label>
        <button className="inline-flex min-h-11 items-center gap-2 rounded-full bg-brand-navy px-4 text-sm font-bold text-brand-cream transition hover:bg-brand-navy/90 disabled:opacity-60" disabled={busy || !assetId} onClick={() => void startAnalysis()} type="button">{busy ? <LoaderCircle className="animate-spin" size={15} /> : <RotateIcon />} {job ? 'Analyze again' : 'Analyze blueprint'}</button>
      </div>
    </div>

    {revisionList.length > 0 && <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-brand-border bg-brand-cream/50 p-3">
      <label className="text-xs font-semibold text-ink-muted">Saved geometry revision<select aria-label="Saved geometry revision" className="ml-2 rounded-lg border border-brand-border bg-brand-white px-2 py-1.5 text-xs text-brand-navy" value={savedDocument?.revisionId ?? ''} onChange={(event) => void chooseRevision(event.target.value)}>{revisionList.map((item) => <option key={item.revisionId} value={item.revisionId}>Revision {item.revisionNumber}{item.active ? ' · active' : ''}</option>)}</select></label>
      <button className="rounded-full border border-brand-navy/20 bg-brand-white px-3 py-1.5 text-xs font-bold text-brand-navy disabled:opacity-50" disabled={!savedDocument || savedDocument.revisionId === revisionList.find((item) => item.active)?.revisionId || revisionLoading} onClick={() => void restoreRevision()} type="button">Restore selected revision</button>
      {savedDocument && <span className="break-words text-xs text-ink-subtle">Revision {savedDocument.revisionNumber} · {measurementReliabilityLabels[savedDocument.calibrationReference?.measurementReliability ?? 'legacy_unverified']}{!saved ? ' · current edits are unsaved' : ''}</span>}
    </div>}

    {job && <div className="mt-5 flex flex-wrap items-center gap-2 text-xs"><span aria-live="polite" className={'rounded-full px-3 py-1.5 font-bold ' + (job.status === 'failed' ? 'bg-status-red/10 text-status-red' : job.status === 'awaiting_confirmation' ? 'bg-status-green-soft text-status-green' : 'bg-amber-100 text-amber-800')}>{job.status === 'queued' ? 'Queued' : job.status === 'processing' ? 'Processing actual blueprint' : job.status === 'failed' ? 'Analysis failed' : 'Ready for your review'}</span>{(job.status === 'queued' || job.status === 'processing') && <LoaderCircle className="animate-spin text-brand-coral" size={15} />}{job.pageCount && <span className="text-ink-subtle">Page {job.pageNumber} of {job.pageCount} · {job.candidates.length} candidates</span>}</div>}
    {job?.processingSteps.length ? <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-subtle">{job.processingSteps.map((step) => <li key={step}>{step}</li>)}</ul> : null}
    {job?.labelObservations?.length ? <details className="mt-3 rounded-lg border border-brand-border bg-brand-cream/50 p-3"><summary className="cursor-pointer text-xs font-bold text-brand-navy">PDF text observations ({job.labelObservations.length}) · text boxes are not structure footprints</summary><ul className="mt-2 flex flex-wrap gap-2">{job.labelObservations.slice(0, 40).map((item) => <li className="rounded-full border border-brand-border bg-brand-white px-2.5 py-1 text-[11px] text-ink-muted" key={item.id}>{item.text}</li>)}</ul></details> : null}
    {job?.status === 'failed' && <p className="mt-4 rounded-xl border border-status-red/20 bg-status-red/5 p-3 text-sm text-status-red" role="alert">{job.error ?? 'Analysis failed. Review the file and retry.'}</p>}

    {job?.status === 'awaiting_confirmation' && previewUrl && job.imageWidth && job.imageHeight && <div className="mt-5 grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(19rem,1fr)]">
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h3 className="font-display font-extrabold text-brand-navy">Original blueprint with detected overlay</h3><span className="text-xs text-ink-subtle">{selectedCount} items selected</span></div>
        <div aria-label="Blueprint viewer controls" className="mb-2 flex flex-wrap items-center gap-1 rounded-xl border border-brand-border bg-brand-white p-1">
          <button aria-label="Zoom out" className="min-h-11 min-w-11 rounded-lg font-bold text-brand-navy hover:bg-brand-cream disabled:opacity-40" disabled={zoom <= 1} onClick={() => setZoom((value) => Math.max(1, value / 1.25))} type="button">−</button>
          <button aria-label="Zoom in" className="min-h-11 min-w-11 rounded-lg font-bold text-brand-navy hover:bg-brand-cream" onClick={() => setZoom((value) => Math.min(4, value * 1.25))} type="button">+</button>
          <button aria-label="Pan left" className="min-h-11 min-w-11 rounded-lg font-bold text-brand-navy hover:bg-brand-cream" onClick={() => panViewport('x', -80)} type="button">←</button>
          <button aria-label="Pan right" className="min-h-11 min-w-11 rounded-lg font-bold text-brand-navy hover:bg-brand-cream" onClick={() => panViewport('x', 80)} type="button">→</button>
          <button aria-label="Pan up" className="min-h-11 min-w-11 rounded-lg font-bold text-brand-navy hover:bg-brand-cream" onClick={() => panViewport('y', -80)} type="button">↑</button>
          <button aria-label="Pan down" className="min-h-11 min-w-11 rounded-lg font-bold text-brand-navy hover:bg-brand-cream" onClick={() => panViewport('y', 80)} type="button">↓</button>
          <button className="min-h-11 rounded-lg px-3 text-xs font-bold text-brand-navy hover:bg-brand-cream" onClick={resetViewport} type="button">Reset view</button>
          <span className="ml-auto px-2 text-xs text-ink-subtle">{Math.round(zoom * 100)}%</span>
        </div>
        <div className="max-h-[min(62dvh,42rem)] overflow-auto rounded-xl border border-brand-border bg-brand-cream" ref={viewportRef}>
          <div className="relative" style={{ width: `${zoom * 100}%` }}>
          <img alt="Original blueprint page read from private project storage" className="block h-auto w-full" src={previewUrl} />
          <svg ref={svgRef} aria-label="Geometry overlay. Click to set scale or add points; drag selected vertices to correct geometry." className={`absolute inset-0 h-full w-full ${pointMode || addKind || activeId || dragging ? 'touch-none' : 'touch-pan-y'}`} onClick={handleCanvas} onPointerMove={(event) => { if (dragging) { event.preventDefault(); const p = canvasPoint(event); if (p) setCandidatePoint(dragging.id, dragging.index, p) } }} onPointerUp={() => setDragging(null)} onPointerCancel={() => setDragging(null)} role="img" viewBox={'0 0 ' + job.imageWidth + ' ' + job.imageHeight} xmlns="http://www.w3.org/2000/svg">
          {candidates.map((item) => {
              const points = item.pixelCoordinates.map((point) => point.x + ',' + point.y).join(' ')
              const active = selected.has(item.id)
              const stroke = active ? '#FF6B5B' : '#14213D80'
              const shape = item.pixelGeometry === 'LineString'
                ? <polyline points={points} fill="none" stroke={stroke} strokeWidth={active ? 3 : 2} vectorEffect="non-scaling-stroke" />
                : <polygon points={points} fill={active ? '#FF6B5B22' : '#14213D0D'} stroke={stroke} strokeWidth={active ? 3 : 2} vectorEffect="non-scaling-stroke" />
              return <g key={item.id} opacity={active ? 0.95 : 0.5} onClick={(event) => { event.stopPropagation(); setActiveId(item.id) }}>{shape}{activeId === item.id && item.pixelCoordinates.map((point, index) => <circle key={item.id + '-' + index} aria-label={`Move ${item.label} vertex ${index + 1}`} role="button" tabIndex={0} cx={point.x} cy={point.y} r={12} fill="#14213D" stroke="#FFFAF3" strokeWidth={2} vectorEffect="non-scaling-stroke" onKeyDown={(event) => { const step = event.shiftKey ? 10 : 1; const delta = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } }[event.key]; if (delta) { event.preventDefault(); setCandidatePoint(item.id, index, { x: Math.max(0, Math.min(job.imageWidth ?? 20_000, point.x + delta.x)), y: Math.max(0, Math.min(job.imageHeight ?? 20_000, point.y + delta.y)) }) } }} onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); setDragging({ id: item.id, index }); const svg = event.currentTarget.ownerSVGElement; if (svg && 'setPointerCapture' in svg) svg.setPointerCapture(event.pointerId) }} />)}</g>
            })}
            {newPoints.map((point, index) => <circle key={'draft-' + index} cx={point.x} cy={point.y} r={5} fill="#14213D" vectorEffect="non-scaling-stroke" />)}
            {[calibration.firstPoint, calibration.secondPoint].filter((point): point is PixelPoint => Boolean(point)).map((point, index) => <g key={'scale-' + index}><circle cx={point.x} cy={point.y} r={9} fill="#FF6B5B" stroke="#14213D" strokeWidth={2} vectorEffect="non-scaling-stroke" /><text x={point.x + 12} y={point.y - 10} fill="#14213D" fontSize={18} fontWeight={700}>{index === 0 ? 'A' : 'B'}</text></g>)}
          </svg>
          </div>
        </div>
        <p className="mt-2 text-xs leading-5 text-ink-subtle">Coral shapes are selected. Drag navy handles to correct their points. Confidence is a heuristic ranking, not survey accuracy.</p>
      </div>

      <div className="min-w-0 space-y-4">
        <div className="rounded-xl border border-brand-border bg-brand-cream/50 p-4">
          <h3 className="font-display font-extrabold text-brand-navy">Set plan scale</h3>
          <label className="mt-1 block text-xs font-semibold text-ink-muted">Calibration method<select className="mt-1 w-full rounded-lg border border-brand-border bg-brand-white px-3 py-2 text-sm text-brand-navy" value={calibrationMode} onChange={(event) => { setCalibrationMode(event.target.value as typeof calibrationMode); setSaved(false) }}><option value="reference_points">Two measured reference points</option><option value="verified_segment">Known length on a corrected wall or boundary</option></select></label>
          {calibrationMode === 'reference_points' ? <><p className="mt-2 text-xs leading-5 text-ink-muted">Select two points whose real distance you know, such as endpoints of a printed dimension line. Enter coordinates below for keyboard access.</p>
            <div className="mt-3 flex flex-wrap gap-2"><button className="min-h-11 rounded-full border border-brand-border bg-brand-white px-4 py-2 text-sm font-bold text-brand-navy" onClick={() => setPointMode('first')} type="button">{calibration.firstPoint ? 'Replace point A' : 'Set point A'}</button><button className="min-h-11 rounded-full border border-brand-border bg-brand-white px-4 py-2 text-sm font-bold text-brand-navy" disabled={!calibration.firstPoint} onClick={() => setPointMode('second')} type="button">{calibration.secondPoint ? 'Replace point B' : 'Set point B'}</button></div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">{(['firstPoint', 'secondPoint'] as const).map((key, pointIndex) => <fieldset key={key} className="grid min-w-0 grid-cols-2 gap-2 rounded-lg border border-brand-border bg-brand-white p-3"><legend className="px-1 text-xs font-bold text-brand-navy">Point {pointIndex ? 'B' : 'A'} coordinates (px)</legend>{(['x', 'y'] as const).map((axis) => <label key={axis} className="min-w-0 text-xs font-semibold text-ink-muted">{axis.toUpperCase()}<input aria-label={`Calibration point ${pointIndex ? 'B' : 'A'} ${axis.toUpperCase()}`} className="mt-1 min-h-11 w-full rounded-lg border border-brand-border bg-brand-white px-3 py-2 text-sm text-brand-navy" max={axis === 'x' ? job.imageWidth ?? 20_000 : job.imageHeight ?? 20_000} min="0" type="number" value={calibration[key]?.[axis] ?? ''} onChange={(event) => { setCalibration((current) => ({ ...current, [key]: { ...(current[key] ?? { x: 0, y: 0 }), [axis]: Number(event.target.value) } })); setSaved(false) }} /></label>)}</fieldset>)}</div>
          </> : <><label className="mt-2 block text-xs font-semibold text-ink-muted">Corrected line<select aria-label="Known dimension line" className="mt-1 w-full rounded-lg border border-brand-border bg-brand-white px-3 py-2 text-sm text-brand-navy" value={referenceElementId} onChange={(event) => setReferenceElementId(event.target.value)}><option value="">Choose a corrected wall or boundary line</option>{candidates.filter((item) => item.pixelGeometry === 'LineString' && ['wall', 'boundary'].includes(item.kind)).map((item) => <option key={item.id} value={item.id}>{item.label} · {item.id.slice(0, 8)}</option>)}</select></label><p className="mt-2 text-xs text-ink-subtle">A project dimension is used only when explicitly assigned to this corrected line; venue length or width is never assumed to span the page.</p></>}
          <label className="mt-3 block text-xs font-semibold text-ink-muted">{calibrationMode === 'reference_points' ? 'Measured distance' : 'Known segment length'} ({unit === 'ft' ? 'feet' : 'metres'})<input className="mt-1 w-full rounded-lg border border-brand-border bg-brand-white px-3 py-2 text-sm text-brand-navy" min="0.01" step="any" type="number" value={distanceMeters} onChange={(event) => { setDistanceMeters(event.target.value); setSaved(false) }} /></label>
          <label className="mt-3 block text-xs font-semibold text-ink-muted">Measurement reliability<select aria-label="Measurement reliability" className="mt-1 min-h-11 w-full rounded-lg border border-brand-border bg-brand-white px-3 py-2 text-sm text-brand-navy" value={measurementReliability} onChange={(event) => { setMeasurementReliability(event.target.value as MeasurementReliability); setSaved(false) }}>{measurementReliability === 'legacy_unverified' && <option value="legacy_unverified">{measurementReliabilityLabels.legacy_unverified}</option>}{Object.entries(measurementReliabilityLabels).filter(([value]) => value !== 'legacy_unverified').map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><span className="mt-1 block font-normal leading-5 text-ink-subtle">This records the source quality you report; it is not an independent survey or certification. Legacy values stay unverified until you reclassify them.</span></label>
          <label className="mt-3 block text-xs font-semibold text-ink-muted">Measurement source or note (optional)<input aria-label="Measurement source or note" className="mt-1 min-h-11 w-full rounded-lg border border-brand-border bg-brand-white px-3 py-2 text-sm text-brand-navy" maxLength={240} placeholder="e.g. plan dimension, tape measure, functional test" value={sourceDescription} onChange={(event) => { setSourceDescription(event.target.value); setSaved(false) }} /></label>
          <p className="mt-2 text-[11px] text-ink-subtle">A distorted or skewed scan may need multiple references or manual correction. This phase applies uniform scale only.</p>
        </div>

        <div className="rounded-xl border border-brand-border bg-brand-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-display font-extrabold text-brand-navy">Review candidates</h3><button className="text-xs font-bold text-brand-navy underline" onClick={() => setSelected((current) => new Set([...current, ...visibleCandidates.filter((item) => item.confidence >= 0.38).map((item) => item.id)]))} type="button">Select likely on this page</button></div>
          <label className="mt-2 block text-xs text-ink-muted">Filter candidates<input aria-label="Filter candidates" className="mt-1 w-full rounded-lg border border-brand-border bg-brand-cream px-3 py-2 text-xs text-brand-navy" value={filter} onChange={(event) => { setFilter(event.target.value); setPageIndex(0) }} placeholder="Type or label" /></label>
          {selectedCount > 0 && <label className="mt-2 block text-xs font-semibold text-ink-muted">Classify selected as<select aria-label="Classify selected geometry as" className="mt-1 w-full rounded-lg border border-brand-border bg-brand-white px-3 py-2 text-xs text-brand-navy" defaultValue="" onChange={(event) => { if (event.target.value) classifySelected(event.target.value as StructuralGeometryKind); event.target.value = '' }}><option value="">Choose a structural type for {selectedCount} selected</option>{structuralTypes.map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select><span className="mt-1 block font-normal text-ink-subtle">This applies your explicit classification to each selected item.</span></label>}
          <div className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
            {!candidates.length && <p className="text-xs leading-5 text-ink-subtle">No geometry was detected. Nothing has been invented. You may add a line or region manually.</p>}
            {visibleCandidates.map((item) => <div className="min-w-0 rounded-lg border border-brand-border bg-brand-cream/40 p-2.5" key={item.id}>
              <div className="flex min-w-0 items-start gap-2"><label className="grid size-11 shrink-0 place-items-center rounded-lg" title={`Include ${item.label}`}><input aria-label={'Include ' + item.label} checked={selected.has(item.id)} className="size-5 accent-brand-coral" onChange={() => { setSelected((current) => { const next = new Set(current); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next }); setSaved(false) }} type="checkbox" /></label><button className="min-h-11 min-w-0 flex-1 whitespace-normal break-words py-2 text-left text-xs font-semibold leading-5 text-brand-navy" onClick={() => setActiveId(item.id)} type="button">{item.label} · {Math.round(item.confidence * 100)}% heuristic</button><button aria-label={'Remove ' + item.label} className="grid size-11 shrink-0 place-items-center rounded-lg text-status-red hover:bg-status-red/10" onClick={() => { setDeletedIds((current) => new Set(current).add(item.id)); setSelected((current) => { const next = new Set(current); next.delete(item.id); return next }); setSaved(false); if (activeId === item.id) setActiveId('') }} type="button"><Trash2 size={17} /></button></div>
              <div className="mt-2 grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(7rem,.8fr)]"><label className="min-w-0 text-xs font-semibold text-ink-muted">Corrected label<input aria-label={'Correct label for ' + item.label} className="mt-1 min-h-11 w-full min-w-0 rounded-lg border border-brand-border bg-brand-white px-3 py-2 text-sm text-brand-navy" value={item.label} onFocus={() => setActiveId(item.id)} onChange={(event) => { setEdited((current) => ({ ...current, [item.id]: { ...item, label: event.target.value } })); setSaved(false) }} /></label><label className="min-w-0 text-xs font-semibold text-ink-muted">Classification<select aria-label={'Correct type for ' + item.label} className="mt-1 min-h-11 w-full min-w-0 rounded-lg border border-brand-border bg-brand-white px-3 py-2 text-sm text-brand-navy" value={item.kind} onFocus={() => setActiveId(item.id)} onChange={(event) => { setEdited((current) => ({ ...current, [item.id]: { ...item, kind: event.target.value as BlueprintCandidate['kind'] } })); setSaved(false) }}>{types.map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select></label></div>
            </div>)}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><button className="min-h-11 rounded-full border border-brand-border px-4 py-2 text-sm font-bold text-brand-navy disabled:opacity-40" disabled={currentPageIndex === 0} onClick={() => setPageIndex((value) => Math.max(0, value - 1))} type="button">Previous</button><span aria-live="polite" className="order-first w-full break-words text-xs text-ink-subtle sm:order-none sm:w-auto">Page {currentPageIndex + 1} of {pageCount} · {selectedCount} selected · {filteredCandidates.length} candidates</span><button className="min-h-11 rounded-full border border-brand-border px-4 py-2 text-sm font-bold text-brand-navy disabled:opacity-40" disabled={currentPageIndex + 1 >= pageCount} onClick={() => setPageIndex((value) => Math.min(pageCount - 1, value + 1))} type="button">Next</button></div>
          </div>
          {activeCandidate && <div className="mt-3 rounded-lg border border-brand-border bg-brand-cream/50 p-3">
            <h4 className="text-xs font-bold text-brand-navy">Correct vertex coordinates (source pixels)</h4>
            <div className="mt-2 grid max-h-48 min-w-0 gap-2 overflow-y-auto sm:grid-cols-2">{activeCandidate.pixelCoordinates.slice(0, 30).map((point, index) => <fieldset className="grid min-w-0 grid-cols-2 gap-2 rounded-lg bg-brand-white p-2" key={activeCandidate.id + '-coordinate-' + index}><legend className="col-span-2 text-xs font-semibold text-ink-subtle">Point {index + 1}</legend><label className="min-w-0 text-xs font-semibold text-ink-muted">X<input aria-label={'Point ' + (index + 1) + ' X'} className="mt-1 min-h-11 w-full rounded-lg border border-brand-border bg-brand-white px-2 py-2 text-sm text-brand-navy" max={job?.imageWidth ?? 20_000} min={0} type="number" value={point.x.toFixed(1)} onChange={(event) => setCandidatePoint(activeCandidate.id, index, { ...point, x: Number(event.target.value) })} /></label><label className="min-w-0 text-xs font-semibold text-ink-muted">Y<input aria-label={'Point ' + (index + 1) + ' Y'} className="mt-1 min-h-11 w-full rounded-lg border border-brand-border bg-brand-white px-2 py-2 text-sm text-brand-navy" max={job?.imageHeight ?? 20_000} min={0} type="number" value={point.y.toFixed(1)} onChange={(event) => setCandidatePoint(activeCandidate.id, index, { ...point, y: Number(event.target.value) })} /></label></fieldset>)}</div>
            {activeCandidate.pixelCoordinates.length > 30 && <p className="mt-2 text-[10px] text-ink-subtle">The overlay handles remain available for the remaining vertices.</p>}
          </div>}
          <div className="mt-3 flex flex-wrap gap-2"><button className="inline-flex min-h-11 items-center gap-1 rounded-full border border-brand-border px-4 py-2 text-sm font-bold text-brand-navy" onClick={() => { setAddKind('wall'); setNewPoints([]); setPointMode(null) }} type="button"><Plus size={15} /> Add line</button><button className="inline-flex min-h-11 items-center gap-1 rounded-full border border-brand-border px-4 py-2 text-sm font-bold text-brand-navy" onClick={() => { setAddKind('region'); setNewPoints([]); setPointMode(null) }} type="button"><Plus size={15} /> Add region</button>{addKind === 'region' && newPoints.length >= 3 && <button className="min-h-11 rounded-full bg-brand-navy px-4 py-2 text-sm font-bold text-brand-cream" onClick={() => addManual('region', newPoints)} type="button">Finish region</button>}{(addKind || pointMode) && <button className="min-h-11 px-3 py-2 text-sm font-bold text-ink-muted underline" onClick={() => { setAddKind(null); setPointMode(null); setNewPoints([]) }} type="button">Cancel</button>}</div>
        </div>
        <div className="flex min-w-0 flex-col items-stretch gap-3 rounded-xl bg-brand-navy p-4 text-brand-cream sm:flex-row sm:items-center sm:justify-between"><p className="min-w-0 text-sm leading-5">Only selected, explicitly classified items are saved as confirmed geometry. Calibration and unsaved edits are preserved for this browser tab.</p><button className="inline-flex min-h-12 w-full shrink-0 items-center justify-center gap-2 rounded-full bg-brand-coral px-4 py-3 text-sm font-bold text-brand-navy disabled:opacity-50 sm:w-auto" disabled={saving || selectedCount === 0} onClick={() => void saveConfirmed()} type="button">{saving ? <LoaderCircle className="animate-spin" size={15} /> : <Check size={15} />}{saving ? 'Saving…' : saveFailed ? 'Retry saving geometry' : 'Confirm and save'}</button></div>
      </div>
    </div>}
    {saved && <p className="mt-4 rounded-xl border border-status-green/20 bg-status-green-soft p-3 text-sm font-semibold text-status-green" role="status">Confirmed geometry was saved in the project’s private S3 storage as revision {savedDocument?.revisionNumber ?? ''}.</p>}
    {saved && error.includes('revision history could not be refreshed') && <button className="mt-2 rounded-full border border-brand-navy/20 px-3 py-2 text-xs font-bold text-brand-navy disabled:opacity-50" disabled={revisionLoading} onClick={() => void refreshRevisionList()} type="button">Retry loading revisions</button>}
    {error && <div className="mt-4 flex items-start gap-2 rounded-xl border border-status-red/20 bg-status-red/5 p-3 text-sm text-status-red" role="alert"><AlertTriangle className="mt-0.5 shrink-0" size={16} /><span>{error}</span></div>}
  </section>
}

function RotateIcon() {
  return <span aria-hidden="true" className="text-base leading-none">↻</span>
}
