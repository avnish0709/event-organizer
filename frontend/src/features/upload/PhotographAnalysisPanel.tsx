import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, ImagePlus, LoaderCircle, RefreshCw, Save, X } from 'lucide-react'
import {
  getConfirmedGeometry, getLatestPhotographAnalysis, getPhotographAnalysis, getPhotographAnalysisPreview,
  getPhotographMatchPreview, getStoredPhotographSource, retryPhotographAnalysis, savePhotographAnnotations,
  startPhotographAnalysis, type GeometryDocument, type PhotographAnalysisJob, type PhotographAnnotation,
  type PhotographDetection, type StoredAsset, type ReviewedArchitectureProfile, type ArchitecturalReviewRevision,
  getLatestArchitecturalReview, saveArchitecturalReview as saveReviewedArchitecture,
} from './projectApi'

type Props = { projectId: string; photographs: StoredAsset[]; blueprints: StoredAsset[] }
type DraftBox = { x1: number; y1: number; x2: number; y2: number }
const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`

function statusLabel(status: PhotographAnalysisJob['status'] | PhotographAnalysisJob['assetResults'][number]['status']) {
  return ({ queued: 'Queued', processing: 'Processing actual photograph', awaiting_review: 'Ready for your review', complete: 'Analysis complete', failed: 'Analysis failed' } as const)[status]
}

export function PhotographAnalysisPanel({ projectId, photographs, blueprints }: Props) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(photographs.map((photo) => photo.assetId)))
  const [job, setJob] = useState<PhotographAnalysisJob | null>(null)
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({})
  const [matchUrls, setMatchUrls] = useState<Record<string, string>>({})
  const [focusedAssetId, setFocusedAssetId] = useState(photographs[0]?.assetId ?? '')
  const [annotations, setAnnotations] = useState<PhotographAnnotation[]>([])
  const [geometry, setGeometry] = useState<GeometryDocument | null>(null)
  const [associationId, setAssociationId] = useState('')
  const [manualMode, setManualMode] = useState(false)
  const [manualClass, setManualClass] = useState('Manual venue feature')
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null)
  const [draftBox, setDraftBox] = useState<DraftBox | null>(null)
  const [editedClasses, setEditedClasses] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [showMatches, setShowMatches] = useState(false)
  const [architectureReview, setArchitectureReview] = useState<ArchitecturalReviewRevision | null>(null)
  const [architectureProfile, setArchitectureProfile] = useState<Omit<ReviewedArchitectureProfile, 'observations' | 'viewpoints' | 'sourceAssetIds'>>({
    stageWidthM: 8, stageDepthM: 4, stageHeightM: 1, stageXM: 0, stageZM: 0, stageShape: 'rectangular',
    seatingRows: 10, seatsPerRow: 16, aisleCount: 2, rowSpacingM: 0.9, seatSpacingM: 0.55, rowRiseM: 0.12,
    tierCount: 1, balconyCount: 0, ceilingShape: 'flat', wallColor: '#DED5C8', floorColor: '#9BAF8C', stageColor: '#634746', seatingColor: '#687E91',
  })
  const [viewpoints, setViewpoints] = useState<Record<string, ReviewedArchitectureProfile['viewpoints'][number]['viewpoint']>>({})
  const svgRef = useRef<SVGSVGElement>(null)
  const requestIdRef = useRef(uid())
  const currentJobRef = useRef<PhotographAnalysisJob | null>(null)
  const objectUrlsRef = useRef(new Set<string>())
  const focusedAsset = photographs.find((photo) => photo.assetId === focusedAssetId) ?? photographs[0]
  const result = job?.assetResults.find((item) => item.assetId === focusedAsset?.assetId) ?? null
  const sourceWidth = result?.sourceWidth ?? 0
  const sourceHeight = result?.sourceHeight ?? 0
  const relevantDetections = result?.detections ?? []
  const geometryOptions = useMemo(() => geometry?.elements ?? [], [geometry])

  const rememberUrl = useCallback((url: string) => { objectUrlsRef.current.add(url); return url }, [])
  const replaceUrl = useCallback((assetId: string, url: string) => setPreviewUrls((current) => {
    const previous = current[assetId]
    if (previous?.startsWith('blob:')) { URL.revokeObjectURL(previous); objectUrlsRef.current.delete(previous) }
    return { ...current, [assetId]: rememberUrl(url) }
  }), [rememberUrl])

  useEffect(() => {
    let active = true
    void Promise.all(photographs.map(async (photo) => {
      try {
        const blob = await getStoredPhotographSource(projectId, photo.assetId)
        if (active && currentJobRef.current?.assetResults.find((item) => item.assetId === photo.assetId)?.status !== 'complete') replaceUrl(photo.assetId, URL.createObjectURL(blob))
      } catch { /* A per-photo error is shown after analysis or when that image is selected. */ }
    }))
    void getLatestPhotographAnalysis(projectId).then((latest) => {
      if (active && latest) {
        currentJobRef.current = latest
        setJob(latest)
        setAnnotations(latest.annotations)
        setFocusedAssetId((current) => latest.assetResults.some((item) => item.assetId === current) ? current : latest.assetResults[0]?.assetId ?? '')
        sessionStorage.setItem(`event-organizer-photo-analysis:${projectId}`, latest.jobId)
        void getLatestArchitecturalReview(projectId, latest.jobId).then((saved) => { if (active && saved) { setArchitectureReview(saved); setArchitectureProfile(saved.profile); setViewpoints(Object.fromEntries(saved.profile.viewpoints.map((item) => [item.sourceAssetId, item.viewpoint]))) } }).catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'Saved architectural review could not be restored.') })
      }
    }).catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'Saved photograph analysis could not be restored.') })
    void getConfirmedGeometry(projectId).then((document) => { if (active) setGeometry(document) }).catch(() => { /* Photo-only projects have no blueprint geometry. */ })
    return () => { active = false }
  }, [projectId, photographs, replaceUrl])

  useEffect(() => () => {
    for (const url of objectUrlsRef.current) URL.revokeObjectURL(url)
    objectUrlsRef.current.clear()
  }, [])

  useEffect(() => {
    if (!job || (job.status !== 'queued' && job.status !== 'processing')) return
    let active = true
    const timer = window.setTimeout(() => {
      void getPhotographAnalysis(projectId, job.jobId).then((fresh) => {
        if (!active) return
        currentJobRef.current = fresh
        setJob(fresh)
        if (fresh.status === 'awaiting_review') setAnnotations(fresh.annotations)
      }).catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'Analysis status could not be refreshed.') })
    }, 900)
    return () => { active = false; window.clearTimeout(timer) }
  }, [job, projectId])

  useEffect(() => {
    const jobId = job?.jobId
    if (!jobId || job?.status !== 'awaiting_review') return
    const current = currentJobRef.current
    if (!current) return
    let active = true
    for (const item of current.assetResults) {
      if (item.status !== 'complete' || !item.analysisPreviewUrl) continue
      void getPhotographAnalysisPreview(projectId, jobId, item.assetId).then((blob) => {
        if (active) replaceUrl(item.assetId, URL.createObjectURL(blob))
      }).catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'Analysis preview could not be loaded.') })
    }
    return () => { active = false }
  }, [job?.jobId, job?.status, projectId, replaceUrl])

  const runAnalysis = async (retry = false) => {
    const ids = [...selected]
    if (!ids.length && !retry) { setError('Select at least one stored photograph.'); return }
    setBusy(true); setError(''); setNotice('')
    try {
      const next = retry && job ? await retryPhotographAnalysis(projectId, job.jobId) : await startPhotographAnalysis(projectId, ids)
      currentJobRef.current = next
      setJob(next)
      setFocusedAssetId(next.assetResults[0]?.assetId ?? '')
      sessionStorage.setItem(`event-organizer-photo-analysis:${projectId}`, next.jobId)
      if (!retry) setAnnotations(next.annotations)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Photograph analysis could not start. Retry the request.') }
    finally { setBusy(false) }
  }

  const markDetection = (detection: PhotographDetection, reviewStatus: 'accepted' | 'rejected' | 'edited') => {
    const annotation: PhotographAnnotation = {
      annotationId: detection.detectionId, sourceAssetId: detection.sourceAssetId,
      className: editedClasses[detection.detectionId]?.trim() || detection.className,
      boundingBox: detection.boundingBox, provenance: 'detector', detectionId: detection.detectionId,
      confidence: detection.confidence, reviewStatus,
      confirmedBlueprintElementId: associationId || null,
    }
    setAnnotations((current) => [...current.filter((item) => item.annotationId !== annotation.annotationId), annotation])
  }

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!manualMode || !result?.sourceWidth || !result.sourceHeight || !svgRef.current) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const rect = svgRef.current.getBoundingClientRect()
    const x = Math.max(0, Math.min(result.sourceWidth, (event.clientX - rect.left) * result.sourceWidth / rect.width))
    const y = Math.max(0, Math.min(result.sourceHeight, (event.clientY - rect.top) * result.sourceHeight / rect.height))
    setDragStart({ x, y }); setDraftBox({ x1: x, y1: y, x2: x, y2: y })
  }
  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!dragStart || !result?.sourceWidth || !result.sourceHeight || !svgRef.current) return
    const rect = svgRef.current.getBoundingClientRect()
    const x = Math.max(0, Math.min(result.sourceWidth, (event.clientX - rect.left) * result.sourceWidth / rect.width))
    const y = Math.max(0, Math.min(result.sourceHeight, (event.clientY - rect.top) * result.sourceHeight / rect.height))
    setDraftBox({ x1: Math.min(x, dragStart.x), y1: Math.min(y, dragStart.y), x2: Math.max(x, dragStart.x), y2: Math.max(y, dragStart.y) })
  }
  const onPointerUp = () => {
    if (draftBox && draftBox.x2 - draftBox.x1 > 5 && draftBox.y2 - draftBox.y1 > 5 && focusedAsset) {
      setAnnotations((current) => [...current, {
        annotationId: uid(), sourceAssetId: focusedAsset.assetId, className: manualClass,
        boundingBox: draftBox, provenance: 'manual', detectionId: null, confidence: null,
        reviewStatus: 'manual', confirmedBlueprintElementId: associationId || null,
      }])
    }
    setDragStart(null); setDraftBox(null); setManualMode(false)
  }

  const saveReview = async () => {
    if (!job) return
    setSaving(true); setError(''); setNotice('')
    try {
      const saved = await savePhotographAnnotations(projectId, job.jobId, requestIdRef.current, annotations)
      requestIdRef.current = uid()
      currentJobRef.current = saved
      setJob(saved); setAnnotations(saved.annotations); setNotice(`Review saved privately (revision ${saved.annotationRevision}).`)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Reviewed annotations could not be saved. Your edits remain on screen; retry save.') }
    finally { setSaving(false) }
  }

  const loadMatchPreview = async (pairId: string) => {
    if (!job) return
    try { const blob = await getPhotographMatchPreview(projectId, job.jobId, pairId); setMatchUrls((current) => ({ ...current, [pairId]: rememberUrl(URL.createObjectURL(blob)) })) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'The feature-match preview could not be loaded.') }
  }

  const saveArchitecture = async () => {
    if (!job || job.status !== 'awaiting_review') return
    const ready = job.assetResults.filter((item) => item.status === 'complete')
    if (!ready.length) { setError('At least one analyzed photograph is required.'); return }
    setSaving(true); setError(''); setNotice('')
    const sourceAssetIds = ready.map((item) => item.assetId)
    const observations = annotations.filter((item) => item.reviewStatus !== 'rejected' && sourceAssetIds.includes(item.sourceAssetId)).map((item) => ({
      observationId: item.annotationId, feature: (/stage/i.test(item.className) ? 'stage' : /seat|audience/i.test(item.className) ? 'seating' : /balcony/i.test(item.className) ? 'balcony' : /roof|ceiling/i.test(item.className) ? 'ceiling' : /wall/i.test(item.className) ? 'wall' : /pillar/i.test(item.className) ? 'pillar' : /entrance|aisle/i.test(item.className) ? 'aisle' : 'other') as ReviewedArchitectureProfile['observations'][number]['feature'],
      description: item.className, sourceAssetIds: [item.sourceAssetId],
      evidence: `${item.provenance === 'manual' ? 'User-drawn image region' : 'Reviewed model box'} at pixels ${Math.round(item.boundingBox.x1)},${Math.round(item.boundingBox.y1)}–${Math.round(item.boundingBox.x2)},${Math.round(item.boundingBox.y2)}.`,
      confidence: item.confidence ?? 0.5, uncertainty: 'Image-space location only; physical position, size and hidden structure are unknown.', provenance: 'manual_review' as const,
      reviewStatus: item.reviewStatus === 'rejected' ? 'rejected' as const : item.reviewStatus === 'edited' ? 'corrected' as const : 'accepted' as const,
    }))
    const profile: ReviewedArchitectureProfile = { ...architectureProfile, sourceAssetIds, observations,
      viewpoints: ready.map((item) => ({ sourceAssetId: item.assetId, viewpoint: viewpoints[item.assetId] ?? 'unknown', reviewed: Boolean(viewpoints[item.assetId] && viewpoints[item.assetId] !== 'unknown') })) }
    try {
      const saved = await saveReviewedArchitecture(projectId, job.jobId, uid(), profile)
      setArchitectureReview(saved); setNotice(`Reviewed architectural profile saved privately as revision ${saved.revision}. Generate a scene in Studio using this review.`)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Architectural review could not be saved. Your settings remain here; retry save.') }
    finally { setSaving(false) }
  }

  if (!photographs.length) return null
  return <section aria-labelledby="photograph-analysis-title" className="mt-6 min-w-0 rounded-card border border-brand-border bg-brand-white p-4 shadow-card sm:p-6">
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 max-w-3xl"><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-brand-coral">Phase 6.2 · Photograph review</p><h2 id="photograph-analysis-title" className="mt-1 font-display text-xl font-extrabold text-brand-navy">Analyze reference photographs</h2><p className="mt-2 text-sm leading-6 text-ink-muted">Analysis reads actual private project photos. Model boxes, pixel palette, edges and overlap values are evidence hints. You must review and confirm a separate architectural profile before these choices change scene geometry. Photos do not establish metric dimensions.</p></div>
      <div className="flex flex-wrap gap-2"><button className="inline-flex min-h-11 items-center gap-2 rounded-full bg-brand-navy px-4 text-sm font-bold text-brand-cream hover:bg-brand-navy/90 disabled:opacity-60" disabled={busy || saving || selected.size === 0} onClick={() => void runAnalysis()} type="button">{busy || job?.status === 'processing' || job?.status === 'queued' ? <LoaderCircle aria-hidden="true" className="animate-spin" size={15} /> : <ImagePlus aria-hidden="true" size={15} />} {job ? 'Analyze selected photographs' : 'Analyze photographs'}</button>{job?.assetResults.some((item) => item.status === 'failed') && <button className="inline-flex min-h-11 items-center gap-2 rounded-full border border-brand-coral px-4 text-sm font-bold text-brand-navy hover:bg-brand-coral/10" disabled={busy} onClick={() => void runAnalysis(true)} type="button"><RefreshCw aria-hidden="true" size={15} /> Retry failed photos</button>}</div>
    </div>
    <p className="mt-2 break-all text-xs text-ink-subtle">Detector: TorchVision SSDLite320 MobileNetV3 COCO · 320 px input · no venue-specific structure classes. CPU inference; CUDA is selected when a CUDA PyTorch build and compatible GPU are available.</p>
    {job && <div className="mt-4 flex flex-wrap items-center gap-2 text-xs"><span aria-live="polite" className={'rounded-full px-3 py-1.5 font-bold ' + (job.status === 'failed' ? 'bg-status-red/10 text-status-red' : job.status === 'awaiting_review' ? 'bg-status-green-soft text-status-green' : 'bg-amber-100 text-amber-800')}>{statusLabel(job.status)}</span><span className="break-all text-ink-subtle">{job.assetResults.filter((item) => item.status === 'complete').length}/{job.assetResults.length} photos complete · {job.modelVersion}</span></div>}
    {error && <p className="mt-3 flex items-start gap-2 break-words rounded-xl border border-status-red/20 bg-status-red/5 p-3 text-sm text-status-red" role="alert"><AlertTriangle aria-hidden="true" className="mt-0.5 shrink-0" size={16} />{error}</p>}
    {notice && <p className="mt-3 rounded-xl border border-status-green/20 bg-status-green-soft p-3 text-sm text-status-green" role="status">{notice}</p>}

    <div className="mt-4 grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(19rem,.85fr)]">
      <div className="min-w-0">
        <h3 className="font-display font-extrabold text-brand-navy">Stored photographs</h3>
        <div className="mt-2 grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3">
          {photographs.map((photo) => {
            const item = job?.assetResults.find((entry) => entry.assetId === photo.assetId)
            return <label className={`min-w-0 cursor-pointer overflow-hidden rounded-xl border p-2 text-xs ${focusedAsset?.assetId === photo.assetId ? 'border-brand-coral bg-brand-coral/5' : 'border-brand-border bg-brand-cream/40'}`} key={photo.assetId}>
              <input aria-label={`Analyze ${photo.filename}`} checked={selected.has(photo.assetId)} className="mr-2 size-4 align-middle accent-brand-coral" onChange={() => setSelected((current) => { const next = new Set(current); if (next.has(photo.assetId)) next.delete(photo.assetId); else next.add(photo.assetId); return next })} type="checkbox" />
              <button className="inline min-w-0 max-w-[calc(100%-2rem)] break-words text-left font-semibold text-brand-navy underline decoration-brand-border underline-offset-2" onClick={(event) => { event.preventDefault(); setFocusedAssetId(photo.assetId) }} type="button">{photo.filename}</button>
              {previewUrls[photo.assetId] ? <img alt={`Private project photograph ${photo.filename}`} className="mt-2 aspect-[4/3] w-full rounded-lg bg-brand-cream object-cover" src={previewUrls[photo.assetId]} /> : <span className="mt-2 grid aspect-[4/3] w-full place-items-center rounded-lg bg-brand-cream text-ink-subtle"><LoaderCircle aria-label="Loading private photo" className="animate-spin" size={18} /></span>}
              <span className="mt-2 block break-words text-ink-muted">{item ? statusLabel(item.status) : `${Math.round(photo.sizeBytes / 1024)} KB · stored privately`}</span>
            </label>
          })}
        </div>
      </div>

      <div className="min-w-0 rounded-xl border border-brand-border bg-brand-cream/50 p-3 sm:p-4">
        {focusedAsset ? <>
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h3 className="break-words font-display font-extrabold text-brand-navy">{focusedAsset.filename}</h3><p className="break-words text-xs text-ink-subtle">{result?.sourceWidth && result.sourceHeight ? `${result.sourceWidth} × ${result.sourceHeight} source pixels` : 'Source size is measured from the stored image'}{result?.processingDurationMs !== null && result?.processingDurationMs !== undefined ? ` · ${result.processingDurationMs} ms` : ''}</p></div>{result?.status === 'failed' && <span className="text-xs font-bold text-status-red">Failed</span>}</div>
          {result?.quality && <div className="mt-3 rounded-lg border border-brand-border bg-brand-white p-3"><div className="flex items-center justify-between gap-2"><h4 className="text-xs font-bold text-brand-navy">Image quality</h4><span className="text-xs font-bold text-brand-navy">Heuristic {Math.round(result.quality.suitabilityScore * 100)}%</span></div><p className="mt-1 text-[11px] leading-5 text-ink-muted">Brightness {result.quality.brightnessMean.toFixed(0)}/255 · contrast {result.quality.contrastStdDev.toFixed(0)} · Laplacian variance {result.quality.laplacianVariance.toFixed(1)}</p><p className="mt-1 text-[11px] leading-5 text-ink-muted">ORB found {result.quality.orbKeypointCount} keypoints · feature-match suitability heuristic {Math.round(result.quality.featureMatchingSuitability * 100)}%</p>{result.quality.warnings.map((warning) => <p className="mt-1 flex items-start gap-1.5 break-words text-[11px] leading-5 text-amber-800" key={warning}><AlertTriangle aria-hidden="true" className="mt-1 shrink-0" size={12} />{warning}</p>)}</div>}
          {result?.visualSummary && <div className="mt-3 rounded-lg border border-brand-border bg-brand-white p-3"><h4 className="text-xs font-bold text-brand-navy">Measured visual properties</h4><div className="mt-2 flex flex-wrap gap-2">{result.visualSummary.dominantColors.map((color) => <button aria-label={`Use sampled color ${color} as stage color`} className="size-8 rounded-full border border-brand-border" key={color} onClick={() => setArchitectureProfile((current) => ({ ...current, stageColor: color }))} style={{ backgroundColor: color }} title={`${color} · choose as stage color`} type="button" />)}</div><p className="mt-2 text-[11px] leading-5 text-ink-muted">Palette samples are computed from source pixels. Canny edge density {result.visualSummary.cannyEdgeDensity.toFixed(3)} · Hough segments {result.visualSummary.houghLineCount}. These statistics do not identify architectural structures.</p></div>}
          {result?.status === 'failed' && <p className="mt-3 break-words text-sm text-status-red" role="alert">{result.error ?? 'This photograph failed. Use Retry failed photos to try again.'}</p>}
          {previewUrls[focusedAsset.assetId] && result?.status === 'complete' && sourceWidth > 0 && sourceHeight > 0 && <div className="relative mt-3 overflow-hidden rounded-lg border border-brand-border bg-brand-white"><img alt={`Photograph source with object detection overlay: ${focusedAsset.filename}`} className="block h-auto w-full" src={previewUrls[focusedAsset.assetId]} /><svg aria-hidden="true" className={`absolute inset-0 h-full w-full ${manualMode ? 'touch-none cursor-crosshair' : 'pointer-events-none'}`} ref={svgRef} viewBox={`0 0 ${sourceWidth} ${sourceHeight}`} preserveAspectRatio="none" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}>{relevantDetections.map((detection) => { const box = detection.boundingBox; return <g key={detection.detectionId}><rect x={box.x1} y={box.y1} width={box.x2 - box.x1} height={box.y2 - box.y1} fill="none" stroke="#FF6B5B" strokeWidth={Math.max(sourceWidth / 500, 2)} vectorEffect="non-scaling-stroke" /><text x={box.x1 + 4} y={Math.max(16, box.y1 + 16)} fill="#14213D" fontSize={Math.max(sourceWidth / 80, 14)} paintOrder="stroke" stroke="#F4EDE0" strokeWidth={Math.max(sourceWidth / 400, 3)}>{detection.className} {Math.round(detection.confidence * 100)}%</text></g> })}{draftBox && <rect x={draftBox.x1} y={draftBox.y1} width={draftBox.x2 - draftBox.x1} height={draftBox.y2 - draftBox.y1} fill="#FF6B5B33" stroke="#FF6B5B" strokeWidth="3" />}</svg></div>}
          {result?.status === 'complete' && <p className="mt-2 text-xs text-ink-subtle">Boxes align to the EXIF-corrected source image. Model confidence is separate from the heuristic quality score. These predictions are not venue-structure measurements.</p>}
          {result?.status === 'complete' && <>
            <label className="mt-3 block text-xs font-semibold text-ink-muted">Optional association with confirmed blueprint element<select aria-label="Associate annotations with confirmed blueprint element" className="mt-1 min-h-11 w-full rounded-lg border border-brand-border bg-brand-white px-3 py-2 text-sm text-brand-navy" value={associationId} onChange={(event) => setAssociationId(event.target.value)}><option value="">No geometry association</option>{geometryOptions.map((item) => <option key={item.id} value={item.id}>{item.label} · {item.kind}</option>)}</select></label>
            <div className="mt-3 flex flex-wrap items-center gap-2"><label className="text-xs font-semibold text-brand-navy">Manual evidence label<select aria-label="Manual photograph evidence label" className="ml-2 min-h-10 max-w-64 rounded-lg border border-brand-border bg-brand-white px-2 text-xs" value={manualClass} onChange={(event) => setManualClass(event.target.value)}>{['Manual venue feature','Stage','Audience seating','Balcony','Roof or ceiling','Wall','Pillar','Entrance','Other architectural feature'].map((label) => <option key={label}>{label}</option>)}</select></label><button className={`min-h-11 rounded-full px-4 text-xs font-bold ${manualMode ? 'bg-brand-coral text-brand-navy' : 'border border-brand-navy/20 bg-brand-white text-brand-navy'}`} onClick={() => setManualMode((value) => !value)} type="button">{manualMode ? 'Draw a box on the image…' : 'Add manual annotation'}</button>{manualMode && <span className="text-xs text-ink-muted">Drag over the photo to mark user-reviewed evidence; this does not create metric geometry.</span>}</div>
            <div className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
              <h4 className="text-xs font-bold text-brand-navy">Object detections ({relevantDetections.length})</h4>
              {!relevantDetections.length && <p className="text-xs leading-5 text-ink-muted">The pretrained detector returned no supported class at its confidence threshold. No venue structures were invented.</p>}
              {relevantDetections.map((detection) => { const saved = annotations.find((item) => item.detectionId === detection.detectionId); return <article className="min-w-0 rounded-lg border border-brand-border bg-brand-white p-2.5" key={detection.detectionId}><div className="flex min-w-0 flex-wrap items-center justify-between gap-2"><p className="min-w-0 break-words text-xs font-bold text-brand-navy">{editedClasses[detection.detectionId] || detection.className} · {Math.round(detection.confidence * 100)}% model confidence</p>{saved && <span className="text-[10px] font-bold text-status-green">{saved.reviewStatus}</span>}</div><p className="mt-1 break-words text-[10px] text-ink-subtle">x {detection.boundingBox.x1.toFixed(1)}–{detection.boundingBox.x2.toFixed(1)}, y {detection.boundingBox.y1.toFixed(1)}–{detection.boundingBox.y2.toFixed(1)} · {detection.modelName}</p><div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]"><label className="min-w-0 text-[10px] font-semibold text-ink-muted">Correct class<input aria-label={`Correct class for ${detection.className}`} className="mt-1 min-h-10 w-full min-w-0 rounded-lg border border-brand-border bg-brand-cream px-2 text-xs text-brand-navy" value={editedClasses[detection.detectionId] ?? detection.className} onChange={(event) => setEditedClasses((current) => ({ ...current, [detection.detectionId]: event.target.value }))} /></label><div className="flex flex-wrap items-end gap-1"><button aria-label={`Accept ${detection.className}`} className="grid size-10 place-items-center rounded-lg bg-status-green-soft text-status-green" onClick={() => markDetection(detection, editedClasses[detection.detectionId]?.trim() ? 'edited' : 'accepted')} type="button"><Check aria-hidden="true" size={16} /></button><button aria-label={`Reject ${detection.className}`} className="grid size-10 place-items-center rounded-lg bg-status-red/5 text-status-red" onClick={() => markDetection(detection, 'rejected')} type="button"><X aria-hidden="true" size={16} /></button></div></div></article> })}
              {annotations.filter((item) => item.sourceAssetId === focusedAsset.assetId && item.provenance === 'manual').map((item) => <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-brand-border bg-brand-white p-2 text-xs" key={item.annotationId}><span className="min-w-0 break-words text-brand-navy">{item.className} · manual · {item.reviewStatus}</span><button aria-label={`Remove ${item.className}`} className="grid size-10 shrink-0 place-items-center rounded-lg text-status-red" onClick={() => setAnnotations((current) => current.filter((entry) => entry.annotationId !== item.annotationId))} type="button"><X aria-hidden="true" size={15} /></button></div>)}
            </div>
            <button className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-brand-coral px-4 text-sm font-extrabold text-brand-navy disabled:opacity-60" disabled={saving || !job} onClick={() => void saveReview()} type="button">{saving ? <LoaderCircle aria-hidden="true" className="animate-spin" size={15} /> : <Save aria-hidden="true" size={15} />} Save reviewed annotations privately</button>
          </>}
        </> : <p className="text-sm text-ink-muted">Select a stored photograph to inspect it. Start analysis to get measured quality indicators, model predictions, and feature matches.</p>}
      </div>
    </div>

    {job?.status === 'awaiting_review' && <section aria-labelledby="architecture-review-title" className="mt-5 rounded-xl border border-brand-border bg-brand-cream/50 p-3 sm:p-4">
      <p className="text-[10px] font-bold uppercase tracking-wider text-brand-coral">Human review required</p><h3 id="architecture-review-title" className="mt-1 font-display font-extrabold text-brand-navy">Photograph-guided interior profile</h3>
      <p className="mt-1 text-xs leading-5 text-ink-muted">Measured pixel colours and edge statistics are suggestions only. Confirm arrangement controls below; no physical measurement is inferred from a photo. The saved profile changes actual scene meshes, seat distribution and materials.</p>
      <div className="mt-3 grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {([['stageWidthM','Stage width (m)',0.5,300,0.5],['stageDepthM','Stage depth (m)',0.5,300,0.5],['stageHeightM','Stage rise (m)',0.1,30,0.1],['stageXM','Stage center X (m)',-5000,5000,0.5],['stageZM','Stage center Z (m)',-5000,5000,0.5],['seatingRows','Seat rows',0,200,1],['seatsPerRow','Seats per row',0,200,1],['aisleCount','Aisles per row',0,20,1],['rowSpacingM','Row spacing (m)',0.55,2,0.05],['seatSpacingM','Seat spacing (m)',0.4,1.5,0.05],['rowRiseM','Approx. row rise (m)',0,0.5,0.02],['tierCount','Tier count',1,6,1],['balconyCount','Balcony levels',0,3,1]] as const).map(([key,label,min,max,step]) => <label className="min-w-0 text-[11px] font-semibold text-brand-navy" key={key}>{label}<input aria-label={label} className="mt-1 min-h-10 w-full min-w-0 rounded-lg border border-brand-border bg-brand-white px-2 text-sm" max={max} min={min} step={step} type="number" value={architectureProfile[key]} onChange={(event) => setArchitectureProfile((current) => ({ ...current, [key]: Number(event.target.value) }))} /></label>)}
        <label className="min-w-0 text-[11px] font-semibold text-brand-navy">Stage shape<select aria-label="Stage shape" className="mt-1 min-h-10 w-full rounded-lg border border-brand-border bg-brand-white px-2 text-xs" value={architectureProfile.stageShape} onChange={(event) => setArchitectureProfile((current) => ({ ...current, stageShape: event.target.value as 'rectangular' | 'elliptical' }))}><option value="rectangular">Rectangular</option><option value="elliptical">Elliptical</option></select></label>
        <label className="min-w-0 text-[11px] font-semibold text-brand-navy">Ceiling configuration<select aria-label="Ceiling configuration" className="mt-1 min-h-10 w-full rounded-lg border border-brand-border bg-brand-white px-2 text-xs" value={architectureProfile.ceilingShape} onChange={(event) => setArchitectureProfile((current) => ({ ...current, ceilingShape: event.target.value as 'flat' | 'vaulted' | 'none' }))}><option value="flat">Flat</option><option value="vaulted">Approximate vaulted</option><option value="none">No ceiling mesh</option></select></label>
        {([['wallColor','Wall / pillar colour'],['floorColor','Floor colour'],['stageColor','Stage colour'],['seatingColor','Seat colour']] as const).map(([key,label]) => <label className="min-w-0 text-[11px] font-semibold text-brand-navy" key={key}>{label}<input aria-label={label} className="mt-1 block h-10 w-full rounded-lg border border-brand-border bg-brand-white p-1" type="color" value={architectureProfile[key]} onChange={(event) => setArchitectureProfile((current) => ({ ...current, [key]: event.target.value.toUpperCase() }))} /></label>)}
      </div>
      <h4 className="mt-4 text-xs font-bold text-brand-navy">Classify each photograph viewpoint</h4><div className="mt-2 grid min-w-0 gap-2 sm:grid-cols-2">{job.assetResults.filter((item) => item.status === 'complete').map((item) => { const photo = photographs.find((entry) => entry.assetId === item.assetId); return <label className="min-w-0 text-[11px] font-semibold text-brand-navy" key={item.assetId}>{photo?.filename ?? item.assetId}<select aria-label={`Viewpoint for ${photo?.filename ?? item.assetId}`} className="mt-1 min-h-10 w-full rounded-lg border border-brand-border bg-brand-white px-2 text-xs" value={viewpoints[item.assetId] ?? 'unknown'} onChange={(event) => setViewpoints((current) => ({ ...current, [item.assetId]: event.target.value as ReviewedArchitectureProfile['viewpoints'][number]['viewpoint'] }))}>{['unknown','front','rear','side','stage_facing_audience','audience_facing_stage','balcony','exterior'].map((value) => <option key={value} value={value}>{value.replaceAll('_',' ')}</option>)}</select><span className="mt-1 block text-[10px] text-ink-subtle">{item.visualSummary?.houghLineCount ?? 0} Hough line segments · edge density {item.visualSummary?.cannyEdgeDensity.toFixed(3) ?? '—'} · pixel palette only</span></label> })}</div>
      <div className="mt-3 rounded-lg border border-brand-border bg-brand-white p-3"><h4 className="text-xs font-bold text-brand-navy">Reviewed visual evidence</h4>{annotations.filter((item) => item.reviewStatus !== 'rejected').length ? <ul className="mt-2 space-y-1">{annotations.filter((item) => item.reviewStatus !== 'rejected').map((item) => <li className="break-words text-[11px] text-ink-muted" key={item.annotationId}>{item.className} · {photographs.find((photo) => photo.assetId === item.sourceAssetId)?.filename} · {item.provenance === 'manual' ? 'user annotation' : 'reviewed COCO box; not an architectural detector'}</li>)}</ul> : <p className="mt-1 text-[11px] text-ink-muted">No region observations accepted yet. Draw boxes in the photo panel and save annotations; you may still confirm the global layout settings.</p>}</div>
      {architectureReview && <p className="mt-2 text-xs text-status-green" role="status">Saved profile revision {architectureReview.revision} is available to Studio.</p>}
      <button className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-brand-coral px-4 text-sm font-extrabold text-brand-navy disabled:opacity-60" disabled={saving || job.assetResults.every((item) => item.status !== 'complete')} onClick={() => void saveArchitecture()} type="button">{saving ? <LoaderCircle aria-hidden="true" className="animate-spin" size={15} /> : <Save aria-hidden="true" size={15} />} Save reviewed architecture privately</button>
    </section>}
    {job?.status === 'awaiting_review' && <div className="mt-5 rounded-xl border border-brand-border bg-brand-cream/50 p-3 sm:p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-display font-extrabold text-brand-navy">Pairwise feature evidence</h3><p className="mt-1 text-xs leading-5 text-ink-muted">OpenCV ORB descriptors with Hamming matching and RANSAC inlier checks. These are possible-overlap hints only, not camera poses or a 3D reconstruction.</p></div><button className="min-h-10 rounded-full border border-brand-navy/20 bg-brand-white px-3 text-xs font-bold text-brand-navy" onClick={() => setShowMatches((value) => !value)} type="button">{showMatches ? 'Hide matches' : `Show matches (${job.matches.length})`}</button></div>{showMatches && <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">{job.matches.map((pair) => <article className="min-w-0 rounded-lg border border-brand-border bg-brand-white p-3" key={pair.pairId}><p className="break-words text-xs font-bold text-brand-navy">{photographs.find((item) => item.assetId === pair.firstAssetId)?.filename} ↔ {photographs.find((item) => item.assetId === pair.secondAssetId)?.filename}</p><p className="mt-1 text-[11px] text-ink-muted">{pair.status.replaceAll('_', ' ')} · {pair.inlierCount} RANSAC inliers · perceptual similarity {Math.round(pair.perceptualSimilarity * 100)}%{pair.nearDuplicate ? ' · possible duplicate' : ''}</p>{pair.previewPath && <button className="mt-2 min-h-10 text-xs font-bold text-brand-navy underline" onClick={() => void loadMatchPreview(pair.pairId)} type="button">{matchUrls[pair.pairId] ? 'Preview loaded below' : 'Load visual match preview'}</button>}{matchUrls[pair.pairId] && <img alt="OpenCV feature correspondences between two photographs" className="mt-2 h-auto w-full rounded-lg" src={matchUrls[pair.pairId]} />}</article>)}{job.omittedPairCount > 0 && <p className="text-xs text-ink-subtle">Analysis capped pair comparisons at 12; {job.omittedPairCount} pairs were not processed.</p>}</div>}</div>}
    <p className="mt-4 break-words text-[11px] leading-5 text-ink-subtle">{blueprints.length ? 'Blueprint analysis remains a separate Phase 6.1 workflow.' : 'Photo-only workflow: no blueprint is required.'} The COCO detector supports person, chair, bench, couch, potted plant, dining table, and TV in this interface. Pillars, stages, speakers, lighting, trusses and entrances are not detector classes; annotate them manually if visible. No metric coordinates or venue geometry are inferred.</p>
  </section>
}
