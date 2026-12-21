import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Check, FileText, Info, Trash2, UploadCloud } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { Button } from '../../components/ui/Button'
import { PageHeader } from '../../components/ui/PageHeader'
import { useVenueFlowStore } from '../venues/stores/venueFlowStore'
import { BlueprintAnalysisPanel } from './BlueprintAnalysisPanel'
import { PhotographAnalysisPanel } from './PhotographAnalysisPanel'
import { useLocationDraft } from '../locations/locationStore'
import type { VenueType, VenueUploadDraft, VenueUploadWorkflow } from '../venues/types'
import { hasIndoorVenueDetails, venueTypeGroups, venueTypeLabel } from '../venues/venueTypeOptions'
import { completeProject, createProject, getProject, UploadApiError, uploadProjectFile, type StoredProject } from './projectApi'
import { BLUEPRINT_ACCEPT, MAX_BLUEPRINT_FILES, MAX_FILE_SIZE_BYTES, MAX_REFERENCE_PHOTOS, PHOTO_ACCEPT, validateCustomVenueType, validateFiles, validateIndoorVenueMeasurements, validateUploadFile, toIndoorVenueMeasurements, type IndoorVenueFormValues } from './validation'

const steps = ['Venue details', 'Choose workflow', 'Your files', 'Confirm dimensions', 'Review project'] as const
const emptyIndoorForm: IndoorVenueFormValues = {
  ceilingHeight: '', numberOfFloorLevels: '', stageElevation: '', seatingElevation: '',
  balconyAvailability: '', structuralPillarsCount: '',
}
function fileReferences(files: File[]) {
  return files.map((file) => ({ name: file.name, contentType: file.type, sizeBytes: file.size, lastModified: file.lastModified }))
}

export function FileImagePreview({ file }: { file: File }) {
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null)
  useEffect(() => {
    const nextUrl = URL.createObjectURL(file)
    let active = true
    queueMicrotask(() => { if (active) setPreview({ file, url: nextUrl }) })
    return () => { active = false; URL.revokeObjectURL(nextUrl) }
  }, [file])
  return preview?.file === file ? <img alt={`Preview of ${file.name}`} className="size-14 shrink-0 rounded-xl object-cover" src={preview.url} /> : <span aria-hidden="true" className="size-14 shrink-0 rounded-xl bg-brand-cream" />
}

type UploadFileStatus = { state: 'uploading' | 'uploaded' | 'failed'; progress: number; error?: string; statusCode?: number }
function createIdempotencyKey() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function FilePicker({
  label, description, accept, files, onFiles, onRemove, errors, inputId, fileStatus,
}: {
  label: string; description: string; accept: string; files: File[]
  onFiles: (files: File[]) => void; onRemove: (index: number) => void; errors: string[]; inputId: string
  fileStatus?: (file: File) => UploadFileStatus | undefined
}) {
  const [dragging, setDragging] = useState(false)

  const acceptFiles = (incoming: FileList | File[]) => onFiles(Array.from(incoming))
  return (
    <div>
      <label className="mb-2 block text-sm font-bold text-brand-navy" htmlFor={inputId}>{label}</label>
      <div
        className={`rounded-panel border-2 border-dashed p-6 transition-colors sm:p-8 ${dragging ? 'border-brand-coral bg-brand-coral/5' : 'border-brand-border bg-brand-cream/70'}`}
        onDragEnter={(event) => { event.preventDefault(); setDragging(true) }}
        onDragLeave={(event) => { event.preventDefault(); setDragging(false) }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => { event.preventDefault(); setDragging(false); acceptFiles(event.dataTransfer.files) }}
      >
        <div className="flex flex-col items-center text-center">
          <span aria-hidden="true" className="grid size-12 place-items-center rounded-2xl bg-brand-navy text-brand-cream"><UploadCloud size={21} /></span>
          <p className="mt-4 font-display text-base font-extrabold text-brand-navy">Drag files here, or browse</p>
          <p className="mt-1.5 max-w-md text-xs leading-5 text-ink-muted">{description}</p>
          <input
            accept={accept}
            className="sr-only"
            id={inputId}
            multiple
            onChange={(event) => { if (event.currentTarget.files) acceptFiles(event.currentTarget.files); event.currentTarget.value = '' }}
            type="file"
          />
          <label className="mt-4 cursor-pointer rounded-full border border-brand-navy/20 bg-brand-white px-4 py-2.5 text-xs font-bold text-brand-navy transition-colors hover:border-brand-coral focus-within:outline" htmlFor={inputId}>Browse files</label>
        </div>
      </div>
      {errors.length > 0 && <ul aria-live="polite" className="mt-2 space-y-1 text-xs font-semibold text-status-red">{errors.map((error) => <li key={error}>{error}</li>)}</ul>}
      {files.length > 0 && <ul aria-label={`${label} selected`} className="mt-4 grid gap-2 sm:grid-cols-2">
        {files.map((file, index) => (
          <li className="flex min-w-0 items-center gap-3 rounded-card border border-brand-border bg-brand-white p-2.5" key={`${file.name}-${file.lastModified}-${index}`}>
            {file.type.startsWith('image/') ? <FileImagePreview file={file} /> : <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-xl bg-brand-cream text-brand-navy"><FileText size={19} /></span>}
            <span className="min-w-0 flex-1"><span className="block break-words text-xs font-bold text-brand-navy">{file.name}</span><span className="mt-1 block text-[11px] text-ink-subtle">{(file.size / 1024 / 1024).toFixed(2)} MB</span>{fileStatus?.(file) && <span aria-live="polite" className={`mt-1 block break-words text-[11px] font-semibold ${fileStatus(file)?.state === 'failed' ? 'text-status-red' : fileStatus(file)?.state === 'uploaded' ? 'text-status-green' : 'text-ink-muted'}`}>{fileStatus(file)?.state === 'uploading' ? `Uploading ${fileStatus(file)?.progress}%` : fileStatus(file)?.state === 'uploaded' ? 'Stored in private S3' : `Upload failed: ${fileStatus(file)?.error}`}</span>}</span>
            <button aria-label={`Remove ${file.name}`} className="rounded-full p-2 text-ink-subtle transition-colors hover:bg-brand-coral/10 hover:text-status-red" onClick={() => onRemove(index)} type="button"><Trash2 aria-hidden="true" size={15} /></button>
          </li>
        ))}
      </ul>}
    </div>
  )
}

export function UploadPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedProjectId = searchParams.get('projectId')
  const locationVenue = useLocationDraft((state) => state.venue)
  const locationDimensions = useLocationDraft((state) => state.dimensions)
  const locationFootprint = useLocationDraft((state) => state.footprint)
  const locationDraft = useMemo(() => locationVenue ? { venue: locationVenue, dimensions: locationDimensions, footprint: locationFootprint } : null, [locationDimensions, locationFootprint, locationVenue])
  const clearLocationDraft = useLocationDraft((state) => state.clear)
  const selectedVenue = useVenueFlowStore((state) => state.selectedVenue)
  const selectedVenueType = useVenueFlowStore((state) => state.selectedVenueType)
  const clearVenue = useVenueFlowStore((state) => state.clearSelectedVenue)
  const [activeStep, setActiveStep] = useState(0)
  const [workflow, setWorkflow] = useState<VenueUploadWorkflow>('blueprint')
  const [name, setName] = useState(selectedVenue?.name ?? '')
  const [type, setType] = useState<VenueType>(selectedVenueType ?? 'open-air-event-ground')
  const [customVenueType, setCustomVenueType] = useState('')
  const [length, setLength] = useState('')
  const [width, setWidth] = useState('')
  const [height, setHeight] = useState('')
  const [indoorForm, setIndoorForm] = useState<IndoorVenueFormValues>(emptyIndoorForm)
  const [unit, setUnit] = useState<'m' | 'ft'>('m')
  const [expectedVisitors, setExpectedVisitors] = useState('')
  const [blueprints, setBlueprints] = useState<File[]>([])
  const [photos, setPhotos] = useState<File[]>([])
  const [fileErrors, setFileErrors] = useState<{ blueprints: string[]; photos: string[] }>({ blueprints: [], photos: [] })
  const [formErrors, setFormErrors] = useState<string[]>([])
  const [draft, setDraft] = useState<VenueUploadDraft | null>(null)
  const [storedProject, setStoredProject] = useState<StoredProject | null>(null)
  const storedPhotographs = useMemo(() => storedProject?.assets.filter((asset) => asset.purpose === 'photograph') ?? [], [storedProject])
  const storedBlueprints = useMemo(() => storedProject?.assets.filter((asset) => asset.purpose === 'blueprint') ?? [], [storedProject])
  const [fileStatuses, setFileStatuses] = useState<Record<string, UploadFileStatus>>({})
  const [fileKeys, setFileKeys] = useState<Map<File, string>>(() => new Map())
  const [submissionBusy, setSubmissionBusy] = useState(false)
  const [submissionError, setSubmissionError] = useState('')
  const createKeyRef = useRef(createIdempotencyKey())
  const projectIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (searchParams.get('fromLocation') !== '1' || !locationDraft) return
    setName(locationDraft.venue.name)
    setLength(String(locationDraft.dimensions?.length ?? ''))
    setWidth(String(locationDraft.dimensions?.width ?? ''))
    setUnit('m')
    setWorkflow('photos-only')
    setActiveStep(0)
  }, [locationDraft, searchParams])

  useEffect(() => {
    if (!requestedProjectId) return
    if (projectIdRef.current === requestedProjectId) return
    let cancelled = false
    setSubmissionBusy(true)
    setSubmissionError('')
    void getProject(requestedProjectId).then((project) => {
      if (cancelled) return
      projectIdRef.current = project.projectId
      setName(project.name); setType(project.type); setCustomVenueType(project.customVenueType ?? '')
      setLength(String(project.dimensions.length)); setWidth(String(project.dimensions.width)); setHeight(project.dimensions.height === undefined ? '' : String(project.dimensions.height))
      setUnit(project.dimensions.unit); setExpectedVisitors(String(project.expectedVisitors)); setWorkflow(project.workflow)
      setIndoorForm({
        ceilingHeight: project.indoorMeasurements?.ceilingHeight?.toString() ?? '',
        numberOfFloorLevels: project.indoorMeasurements?.numberOfFloorLevels?.toString() ?? '',
        stageElevation: project.indoorMeasurements?.stageElevation?.toString() ?? '',
        seatingElevation: project.indoorMeasurements?.seatingElevation?.toString() ?? '',
        balconyAvailability: project.indoorMeasurements?.balconyAvailability ?? '',
        structuralPillarsCount: project.indoorMeasurements?.structuralPillarsCount?.toString() ?? '',
      })
      const blueprintsRef = project.assets.filter((asset) => asset.purpose === 'blueprint').map((asset) => ({ name: asset.filename, contentType: asset.contentType, sizeBytes: asset.sizeBytes, lastModified: 0 }))
      const photosRef = project.assets.filter((asset) => asset.purpose === 'photograph').map((asset) => ({ name: asset.filename, contentType: asset.contentType, sizeBytes: asset.sizeBytes, lastModified: 0 }))
      setDraft({ ...project, blueprints: blueprintsRef, referencePhotos: photosRef, localFiles: { blueprints: [], referencePhotos: [] }, uploadState: 'uploaded' })
      setStoredProject(project)
      setActiveStep(4)
    }).catch((error: unknown) => setSubmissionError(error instanceof Error ? error.message : 'Saved project could not be loaded.'))
      .finally(() => { if (!cancelled) setSubmissionBusy(false) })
    return () => { cancelled = true }
  }, [requestedProjectId])
  const invalidateDraft = () => {
    setDraft(null)
    if (!projectIdRef.current) createKeyRef.current = createIdempotencyKey()
  }
  const getFileKey = (file: File) => fileKeys.get(file) ?? `${file.name}:${file.size}:${file.lastModified}`
  const getFileStatus = (file: File) => fileStatuses[getFileKey(file)]

  const addFiles = (kind: 'blueprint' | 'photo', incoming: File[]) => {
    const errors: string[] = []
    const valid = incoming.filter((file) => {
      const result = validateUploadFile(file, kind)
      if (!result.valid) errors.push(result.reason)
      return result.valid
    })
    const setter = kind === 'blueprint' ? setBlueprints : setPhotos
    const current = kind === 'blueprint' ? blueprints : photos
    const maxFiles = kind === 'blueprint' ? MAX_BLUEPRINT_FILES : MAX_REFERENCE_PHOTOS
    const merged = [...current, ...valid]
    if (merged.length > maxFiles) errors.push(`You can select at most ${maxFiles} ${kind === 'blueprint' ? 'blueprint files' : 'reference photos'}.`)
    const accepted = merged.slice(0, maxFiles)
    setter(accepted)
    setFileKeys((currentKeys) => {
      const next = new Map(currentKeys)
      for (const file of accepted) if (!next.has(file)) next.set(file, createIdempotencyKey())
      return next
    })
    setFileErrors((value) => ({ ...value, [kind === 'blueprint' ? 'blueprints' : 'photos']: errors }))
    invalidateDraft()
  }

  const removeFile = (kind: 'blueprint' | 'photo', index: number) => {
    const setter = kind === 'blueprint' ? setBlueprints : setPhotos
    const current = kind === 'blueprint' ? blueprints : photos
    const nextFiles = current.filter((_, itemIndex) => itemIndex !== index)
    const removed = current[index]
    setter(nextFiles)
    if (removed) {
      const removedKey = getFileKey(removed)
      setFileKeys((keys) => { const next = new Map(keys); next.delete(removed); return next })
      setFileStatuses((statuses) => { const next = { ...statuses }; delete next[removedKey]; return next })
    }
    setFileErrors((value) => ({ ...value, [kind === 'blueprint' ? 'blueprints' : 'photos']: [] }))
    invalidateDraft()
  }

  const replaceFailedPhoto = (failedFile: File, replacement: File) => {
    const failedStatus = getFileStatus(failedFile)
    if (!failedStatus || failedStatus.state !== 'failed' || ![400, 413, 415, 422].includes(failedStatus.statusCode ?? 0)) return
    const validation = validateUploadFile(replacement, 'photo')
    if (!validation.valid) {
      setSubmissionError(validation.reason)
      return
    }
    const index = photos.indexOf(failedFile)
    if (index < 0) return
    const updatedPhotos = photos.map((photo, photoIndex) => photoIndex === index ? replacement : photo)
    const failedKey = getFileKey(failedFile)
    const replacementKey = createIdempotencyKey()
    setPhotos(updatedPhotos)
    setFileKeys((keys) => {
      const next = new Map(keys)
      next.delete(failedFile)
      next.set(replacement, replacementKey)
      return next
    })
    setFileStatuses((statuses) => {
      const next = { ...statuses }
      delete next[failedKey]
      return next
    })
    setDraft((current) => current ? {
      ...current,
      referencePhotos: fileReferences(updatedPhotos),
      localFiles: { ...current.localFiles, referencePhotos: updatedPhotos },
      uploadState: 'failed',
    } : current)
    setSubmissionError('')
  }

  const getStepErrors = (step: number) => {
    const errors: string[] = []
    if (step === 0) {
      if (name.trim().length < 2) errors.push('Enter a venue name with at least two characters.')
      if (!Number.isInteger(Number(expectedVisitors)) || Number(expectedVisitors) <= 0 || Number(expectedVisitors) > 1_000_000) errors.push('Enter an expected visitor count between 1 and 1,000,000.')
      errors.push(...validateCustomVenueType(type, customVenueType))
    }
    if (step === 2) errors.push(...validateFiles(blueprints, photos, workflow))
    if (step === 3) {
      if (!Number.isFinite(Number(length)) || Number(length) <= 0) errors.push('Enter a length greater than zero.')
      if (!Number.isFinite(Number(width)) || Number(width) <= 0) errors.push('Enter a width greater than zero.')
      if (height && (!Number.isFinite(Number(height)) || Number(height) <= 0)) errors.push('Height must be greater than zero when provided.')
      errors.push(...validateIndoorVenueMeasurements(type, indoorForm))
    }
    return errors
  }

  const validateStep = (step: number) => {
    const errors = getStepErrors(step)
    setFormErrors(errors)
    return errors.length === 0
  }

  const advance = () => {
    if (!validateStep(activeStep)) return
    setActiveStep((step) => Math.min(step + 1, steps.length - 1))
  }

  const uploadDraft = async (projectDraft: VenueUploadDraft) => {
    setSubmissionBusy(true)
    setSubmissionError('')
    try {
      const { localFiles } = projectDraft
      const metadata = {
        name: projectDraft.name,
        type: projectDraft.type,
        ...(projectDraft.customVenueType ? { customVenueType: projectDraft.customVenueType } : {}),
        dimensions: projectDraft.dimensions,
        ...(projectDraft.indoorMeasurements ? { indoorMeasurements: projectDraft.indoorMeasurements } : {}),
        expectedVisitors: projectDraft.expectedVisitors,
        workflow: projectDraft.workflow,
        ...(searchParams.get('fromLocation') === '1' && locationDraft?.venue.provider === 'openstreetmap' ? { locationIdentity: { provider: 'openstreetmap' as const, providerId: locationDraft.venue.providerId, name: locationDraft.venue.name, address: locationDraft.venue.address, latitude: locationDraft.venue.latitude, longitude: locationDraft.venue.longitude } } : {}),
        ...(searchParams.get('fromLocation') === '1' && locationDraft?.footprint ? { locationSource: { provider: locationDraft.footprint.provider, providerId: locationDraft.footprint.providerId, latitude: locationDraft.venue.latitude, longitude: locationDraft.venue.longitude, sourceUrl: locationDraft.footprint.sourceUrl, boundaryCoordinatesM: locationDraft.footprint.coordinatesM, boundaryPolygonsM: locationDraft.footprint.polygonsM, areaM2: locationDraft.footprint.areaM2, perimeterM: locationDraft.footprint.perimeterM, reliability: locationDraft.footprint.reliability } } : {}),
      }
      const remoteProjectId = projectDraft.projectId ?? (await createProject(metadata, createKeyRef.current)).projectId
      projectIdRef.current = remoteProjectId
      setDraft({ ...projectDraft, projectId: remoteProjectId, uploadState: 'uploading' })

      const files = [
        ...localFiles.blueprints.map((file) => ({ file, purpose: 'blueprint' as const, key: getFileKey(file) })),
        ...localFiles.referencePhotos.map((file) => ({ file, purpose: 'photograph' as const, key: getFileKey(file) })),
      ]
      const failures: string[] = []
      for (const { file, purpose, key } of files) {
        if (fileStatuses[key]?.state === 'uploaded') continue
        setFileStatuses((state) => ({ ...state, [key]: { state: 'uploading', progress: 0 } }))
        try {
          await uploadProjectFile(remoteProjectId, purpose, file, key, (progress) => {
            setFileStatuses((state) => ({ ...state, [key]: { state: 'uploading', progress } }))
          })
          setFileStatuses((state) => ({ ...state, [key]: { state: 'uploaded', progress: 100 } }))
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Upload failed. Retry this file.'
          failures.push(`${file.name}: ${message}`)
          setFileStatuses((state) => ({ ...state, [key]: { state: 'failed', progress: 0, error: message, ...(error instanceof UploadApiError ? { statusCode: error.statusCode } : {}) } }))
        }
      }
      if (failures.length) {
        setSubmissionError(failures.join(' '))
        setDraft((current) => current ? { ...current, uploadState: 'failed' } : current)
        return
      }
      const completed = await completeProject(remoteProjectId)
      const confirmed: StoredProject = await getProject(remoteProjectId)
      if (confirmed.status !== 'uploaded' || confirmed.assets.length !== files.length || completed.status !== 'uploaded') {
        throw new Error('The backend did not confirm that all project files and metadata were saved.')
      }
      setDraft((current) => current ? { ...current, uploadState: 'uploaded', projectId: confirmed.projectId } : current)
      setStoredProject(confirmed)
      setSearchParams((current) => { const next = new URLSearchParams(current); next.set('projectId', confirmed.projectId); return next }, { replace: true })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The project could not be saved. Retry the submission.'
      setSubmissionError(message)
      setDraft((current) => current ? { ...current, uploadState: 'failed', ...(projectIdRef.current ? { projectId: projectIdRef.current } : {}) } : current)
    } finally {
      setSubmissionBusy(false)
    }
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submissionBusy || draft?.uploadState === 'uploaded') return
    if (draft?.uploadState === 'failed') {
      void uploadDraft(draft)
      return
    }
    const invalidStep = [0, 2, 3].find((step) => getStepErrors(step).length > 0)
    const allErrors = invalidStep === undefined ? [] : getStepErrors(invalidStep)
    setFormErrors(allErrors)
    if (invalidStep !== undefined) {
      setActiveStep(invalidStep)
      return
    }
    const indoorDetails = toIndoorVenueMeasurements(type, indoorForm)
    const projectDraft: VenueUploadDraft = {
      name: name.trim(), type, ...(type === 'custom' ? { customVenueType: customVenueType.trim() } : {}),
      dimensions: { length: Number(length), width: Number(width), ...(height ? { height: Number(height) } : {}), unit },
      ...(indoorDetails ? { indoorMeasurements: indoorDetails } : {}),
      expectedVisitors: Number(expectedVisitors), workflow, blueprints: fileReferences(blueprints), referencePhotos: fileReferences(photos),
      localFiles: { blueprints, referencePhotos: photos }, uploadState: 'uploading',
    }
    setDraft(projectDraft)
    void uploadDraft(projectDraft)
  }

  const fieldClass = 'mt-1.5 w-full rounded-xl border border-brand-border bg-brand-white px-4 py-3 text-sm text-brand-navy outline-none placeholder:text-ink-subtle focus:border-brand-coral focus:ring-2 focus:ring-brand-coral/15'
  const selectedPhotoCount = photos.length
  const indoorMeasurements = toIndoorVenueMeasurements(type, indoorForm)
  const indoorMeasurementSummary = indoorMeasurements ? [
    indoorMeasurements.ceilingHeight !== undefined && `Ceiling height ${indoorMeasurements.ceilingHeight} ${unit}`,
    indoorMeasurements.numberOfFloorLevels !== undefined && `${indoorMeasurements.numberOfFloorLevels} floor levels`,
    indoorMeasurements.stageElevation !== undefined && `Stage elevation ${indoorMeasurements.stageElevation} ${unit}`,
    indoorMeasurements.seatingElevation !== undefined && `Seating elevation ${indoorMeasurements.seatingElevation} ${unit}`,
    indoorMeasurements.balconyAvailability && `Balcony ${indoorMeasurements.balconyAvailability === 'available' ? 'available' : 'not available'}`,
    indoorMeasurements.structuralPillarsCount !== undefined && `${indoorMeasurements.structuralPillarsCount} known structural pillars`,
  ].filter(Boolean).join(' · ') : ''
  const venueTypeDisplay = type === 'custom' && customVenueType.trim()
    ? `Other / custom — ${customVenueType.trim()}`
    : venueTypeLabel(type)

  return (
    <div className="mx-auto min-w-0 max-w-[90rem] px-[var(--space-page)] pb-28 pt-8 sm:py-12">
      <Link className="inline-flex items-center gap-2 text-sm font-semibold text-ink-muted hover:text-brand-navy" to="/"><ArrowLeft aria-hidden="true" size={16} /> Back to overview</Link>
      <div className="mt-6"><PageHeader description="Add your venue details and reference files. Files are checked and stored privately; this process does not reconstruct venue geometry." eyebrow="New venue project" title="Let’s set the scene." /></div>

      {locationDraft && searchParams.get('fromLocation') === '1' && <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-card border border-brand-border bg-brand-white p-4 text-xs"><p><strong>{locationDraft.venue.name}</strong> was selected from location search. Estimated bounds are prefilled for review; choose the venue category and verify dimensions before continuing.</p><button className="font-bold underline decoration-brand-coral underline-offset-4" onClick={() => { clearLocationDraft(); setSearchParams({}) }} type="button">Clear location selection</button></div>}

      {selectedVenue && <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-card border border-brand-border bg-brand-white px-4 py-3 text-sm text-ink-muted"><span>Using <strong className="text-brand-navy">{selectedVenue.name}</strong> as a name and type reference. Add your own measurements.</span><button className="text-xs font-bold text-brand-navy underline decoration-brand-coral underline-offset-4" onClick={() => { clearVenue(); setName(''); setType('open-air-event-ground'); setCustomVenueType(''); setIndoorForm(emptyIndoorForm); invalidateDraft() }} type="button">Clear reference</button></div>}

      <ol aria-label="Project setup steps" className="mt-8 grid grid-cols-5 gap-1 sm:gap-3">
        {steps.map((step, index) => {
          const complete = index < activeStep
          const current = index === activeStep
          return <li key={step} className="min-w-0"><button aria-current={current ? 'step' : undefined} className="group w-full text-left disabled:cursor-default" disabled={index > activeStep || Boolean(draft?.projectId)} onClick={() => { setActiveStep(index); setFormErrors([]) }} type="button"><span className={`mx-auto grid size-8 place-items-center rounded-full border text-xs font-extrabold transition-colors sm:mx-0 sm:size-9 ${complete ? 'border-brand-navy bg-brand-navy text-brand-cream' : current ? 'border-brand-coral bg-brand-coral text-brand-navy' : 'border-brand-border bg-brand-white text-ink-subtle'}`}>{complete ? <Check aria-hidden="true" size={15} /> : `0${index + 1}`}</span><span className={`mt-2 hidden text-[10px] font-bold leading-4 sm:block ${current ? 'text-brand-navy' : 'text-ink-subtle'}`}>{step}</span></button></li>
        })}
      </ol>
      <div aria-hidden="true" className="mt-3 h-1 overflow-hidden rounded-full bg-brand-border"><div className="h-full rounded-full bg-brand-coral transition-all" style={{ width: `${((activeStep + 1) / steps.length) * 100}%` }} /></div>
      <form className="mt-5" onSubmit={submit} noValidate>
        <section aria-labelledby="active-step-title" className="min-h-[340px] rounded-panel border border-brand-border bg-brand-white p-5 shadow-card sm:min-h-[390px] sm:p-8">
          <div className="mb-6 border-b border-brand-border pb-5"><p className="text-[10px] font-bold uppercase tracking-[0.15em] text-brand-coral">Step {activeStep + 1} of {steps.length}</p><h2 className="mt-1 font-display text-xl font-extrabold text-brand-navy sm:text-2xl" id="active-step-title">{steps[activeStep]}</h2></div>

          {activeStep === 0 && <div className="max-w-2xl space-y-5">
            <p className="text-sm leading-6 text-ink-muted">Tell us what you are planning. Venue type only classifies your project; it does not create or infer venue geometry.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-semibold text-brand-navy" htmlFor="venue-name">Venue name<input autoComplete="organization" className={fieldClass} id="venue-name" maxLength={120} onChange={(event) => { setName(event.target.value); invalidateDraft() }} placeholder="e.g. Riverside Grounds" value={name} /></label>
              <label className="text-sm font-semibold text-brand-navy" htmlFor="venue-type">Venue type<select className={fieldClass} id="venue-type" onChange={(event) => { const nextType = event.target.value as VenueType; setType(nextType); if (nextType !== 'custom') setCustomVenueType(''); invalidateDraft(); setFormErrors([]) }} value={type}>
                {venueTypeGroups.map((group) => <optgroup key={group.label} label={group.label}>{group.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</optgroup>)}
              </select></label>
            </div>
            {type === 'custom' && <label className="block max-w-md text-sm font-semibold text-brand-navy" htmlFor="custom-venue-type">Specify the venue type <span className="text-status-red" aria-hidden="true">*</span><input aria-required="true" className={fieldClass} id="custom-venue-type" maxLength={100} onChange={(event) => { setCustomVenueType(event.target.value); invalidateDraft() }} placeholder="e.g. converted warehouse" required value={customVenueType} /></label>}
              <label className="block max-w-xs text-sm font-semibold text-brand-navy" htmlFor="visitors">Expected visitors<input className={fieldClass} id="visitors" max="1000000" min="1" onChange={(event) => { setExpectedVisitors(event.target.value); invalidateDraft() }} placeholder="Your estimate" step="1" type="number" value={expectedVisitors} /></label>
          </div>}

          {activeStep === 1 && <fieldset><legend className="text-sm font-semibold text-ink-muted">Choose the source material you have. You can change this selection later.</legend><div className="mt-5 grid max-w-4xl gap-4 md:grid-cols-2">{([
            ['blueprint', 'Blueprint + photographs', 'Include a PDF, PNG or JPEG plan, at least one JPEG, PNG or WebP site photo, and your measurements.', 'A plan can help orient the project, but it does not guarantee an accurate reconstruction.'],
            ['photos-only', 'No blueprint', 'Use two or more JPEG, PNG or WebP photos from different angles, plus your measured dimensions.', 'A few photos cannot reveal hidden structure or reliable scale on their own.'],
          ] as const).map(([value, title, description, note]) => <label className={`cursor-pointer rounded-card border p-5 transition-colors ${workflow === value ? 'border-brand-coral bg-brand-coral/5 shadow-sm' : 'border-brand-border bg-brand-cream/45 hover:border-brand-navy/30'}`} key={value}><span className="flex items-start gap-3"><input checked={workflow === value} className="mt-1 accent-brand-coral" name="workflow" onChange={() => { setWorkflow(value); if (value === 'photos-only') { setBlueprints([]); setFileErrors((errors) => ({ ...errors, blueprints: [] })) } invalidateDraft(); setFormErrors([]) }} type="radio" value={value} /><span><span className="block font-display font-extrabold text-brand-navy">{title}</span><span className="mt-2 block text-sm leading-6 text-ink-muted">{description}</span><span className="mt-4 block border-t border-brand-border pt-3 text-xs leading-5 text-ink-subtle">{note}</span></span></span></label>)}</div></fieldset>}

          {activeStep === 2 && <div className="max-w-3xl space-y-6">{workflow === 'blueprint' && <FilePicker accept={BLUEPRINT_ACCEPT} description={`PDF, PNG, or JPEG · up to ${MAX_BLUEPRINT_FILES} files · ${MAX_FILE_SIZE_BYTES / 1024 / 1024} MB each`} errors={fileErrors.blueprints} files={blueprints} inputId="blueprint-files" label="Blueprint files" onFiles={(items) => addFiles('blueprint', items)} onRemove={(index) => removeFile('blueprint', index)} fileStatus={getFileStatus} />}<FilePicker accept={PHOTO_ACCEPT} description={`JPEG, PNG, or WebP · up to ${MAX_REFERENCE_PHOTOS} photos · ${MAX_FILE_SIZE_BYTES / 1024 / 1024} MB each`} errors={fileErrors.photos} files={photos} inputId="reference-photos" label={`Reference photographs${workflow === 'blueprint' ? '' : ' · at least 2'}`} onFiles={(items) => addFiles('photo', items)} onRemove={(index) => removeFile('photo', index)} fileStatus={getFileStatus} /><p className="flex items-start gap-2.5 rounded-xl bg-brand-cream px-3.5 py-3 text-xs leading-5 text-ink-muted"><Info aria-hidden="true" className="mt-0.5 shrink-0 text-brand-coral" size={15} />On submission, files are sent to the local API and saved in the configured private S3 bucket. The API checks actual file content, so mislabeled extensions are normalized where supported.</p></div>}

          {activeStep === 3 && <div className="max-w-3xl space-y-7">
            <div>
              <p className="mb-5 max-w-2xl text-sm leading-6 text-ink-muted">Enter dimensions from a plan or a measurement you trust. Values are saved with the unit you choose and are not inferred from the photographs.</p>
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><span className="text-sm font-bold text-brand-navy">Measured venue dimensions</span><label className="text-xs font-bold text-ink-muted" htmlFor="measurement-unit">Units<select aria-label="Measurement units" className="ml-2 rounded-full border border-brand-border bg-brand-cream px-3 py-2 text-sm text-brand-navy" id="measurement-unit" onChange={(event) => { setUnit(event.target.value as 'm' | 'ft'); invalidateDraft() }} value={unit}><option value="m">Meters</option><option value="ft">Feet</option></select></label></div>
              <div className="grid gap-4 sm:grid-cols-3"><label className="text-sm font-semibold text-brand-navy" htmlFor="length">Length<input className={fieldClass} id="length" min="0.01" onChange={(event) => { setLength(event.target.value); invalidateDraft() }} placeholder="Required" step="any" type="number" value={length} /></label><label className="text-sm font-semibold text-brand-navy" htmlFor="width">Width<input className={fieldClass} id="width" min="0.01" onChange={(event) => { setWidth(event.target.value); invalidateDraft() }} placeholder="Required" step="any" type="number" value={width} /></label><label className="text-sm font-semibold text-brand-navy" htmlFor="height">Height <span className="font-normal text-ink-subtle">(when applicable)</span><input className={fieldClass} id="height" min="0.01" onChange={(event) => { setHeight(event.target.value); invalidateDraft() }} placeholder="Optional" step="any" type="number" value={height} /></label></div>
              <p className="mt-4 text-xs text-ink-subtle">Photographs and venue category do not provide verified dimensions.</p>
            </div>
            {hasIndoorVenueDetails(type) && <fieldset className="rounded-card border border-brand-border bg-brand-cream/45 p-4 sm:p-5">
              <legend className="px-2 font-display text-sm font-extrabold text-brand-navy">Optional indoor-area details</legend>
              <p className="mb-4 text-xs leading-5 text-ink-muted">Only add details you have measured or confirmed. Leave unavailable or irrelevant fields blank. Elevations and heights use {unit === 'm' ? 'meters' : 'feet'}.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-semibold text-brand-navy" htmlFor="ceiling-height">Ceiling height<input className={fieldClass} id="ceiling-height" min="0.01" onChange={(event) => { setIndoorForm((current) => ({ ...current, ceilingHeight: event.target.value })); invalidateDraft() }} placeholder="Optional" step="any" type="number" value={indoorForm.ceilingHeight} /></label>
                <label className="text-sm font-semibold text-brand-navy" htmlFor="floor-levels">Number of floor levels<input className={fieldClass} id="floor-levels" min="1" onChange={(event) => { setIndoorForm((current) => ({ ...current, numberOfFloorLevels: event.target.value })); invalidateDraft() }} placeholder="Optional" step="1" type="number" value={indoorForm.numberOfFloorLevels} /></label>
                <label className="text-sm font-semibold text-brand-navy" htmlFor="stage-elevation">Stage elevation<input className={fieldClass} id="stage-elevation" min="0" onChange={(event) => { setIndoorForm((current) => ({ ...current, stageElevation: event.target.value })); invalidateDraft() }} placeholder="Optional" step="any" type="number" value={indoorForm.stageElevation} /></label>
                <label className="text-sm font-semibold text-brand-navy" htmlFor="seating-elevation">Seating elevation<input className={fieldClass} id="seating-elevation" min="0" onChange={(event) => { setIndoorForm((current) => ({ ...current, seatingElevation: event.target.value })); invalidateDraft() }} placeholder="Optional" step="any" type="number" value={indoorForm.seatingElevation} /></label>
                <label className="text-sm font-semibold text-brand-navy" htmlFor="balcony-availability">Balcony availability<select className={fieldClass} id="balcony-availability" onChange={(event) => { setIndoorForm((current) => ({ ...current, balconyAvailability: event.target.value as IndoorVenueFormValues['balconyAvailability'] })); invalidateDraft() }} value={indoorForm.balconyAvailability}><option value="">Not recorded</option><option value="available">Available</option><option value="not-available">Not available</option></select></label>
                <label className="text-sm font-semibold text-brand-navy" htmlFor="structural-pillars">Known structural pillar count<input className={fieldClass} id="structural-pillars" min="0" onChange={(event) => { setIndoorForm((current) => ({ ...current, structuralPillarsCount: event.target.value })); invalidateDraft() }} placeholder="Optional" step="1" type="number" value={indoorForm.structuralPillarsCount} /></label>
              </div>
            </fieldset>}
          </div>}

          {activeStep === 4 && <div className="max-w-3xl"><p className="text-sm leading-6 text-ink-muted">{storedProject ? 'This project and its files were retrieved from the backend. Geometry revisions are available below.' : 'Review the project details and selected files before sending them to the backend for private S3 storage.'}</p><dl className="mt-5 grid gap-3 sm:grid-cols-2">{[
            ['Venue', name.trim() || 'Not entered'], ['Venue type', venueTypeDisplay], ['Expected visitors', expectedVisitors || 'Not entered'], ['Input workflow', workflow === 'blueprint' ? 'Blueprint + photographs' : 'Photographs without blueprint'], ['Dimensions', length && width ? `${length} × ${width} ${unit}${height ? ` · ${height} ${unit} high` : ''}` : 'Not entered'], ['Indoor-area details', indoorMeasurementSummary || (hasIndoorVenueDetails(type) ? 'No optional details provided' : 'Not applicable')], ['Blueprint files', `${storedProject?.assets.filter((asset) => asset.purpose === 'blueprint').length ?? blueprints.length} stored/selected`], ['Reference photographs', `${storedProject?.assets.filter((asset) => asset.purpose === 'photograph').length ?? selectedPhotoCount} stored/selected`],
          ].map(([label, value]) => <div className="rounded-xl border border-brand-border bg-brand-cream/55 p-3.5" key={label}><dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-subtle">{label}</dt><dd className="mt-1 text-sm font-bold text-brand-navy">{value}</dd></div>)}</dl>
            <div aria-label="Individual file upload status" className="mt-4 space-y-2">
              {[...blueprints.map((file) => ({ file, purpose: 'blueprint' as const })), ...photos.map((file) => ({ file, purpose: 'photograph' as const }))].map(({ file, purpose }) => {
                const status = getFileStatus(file)
                const canReplace = purpose === 'photograph' && status?.state === 'failed' && [400, 413, 415, 422].includes(status.statusCode ?? 0)
                return <div className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-border bg-brand-cream/45 px-3.5 py-3" key={getFileKey(file)}>
                  <span className="min-w-0 flex-1 break-words text-xs font-bold text-brand-navy">{file.name}</span>
                  <span aria-live="polite" className={`text-xs font-semibold ${status?.state === 'uploaded' ? 'text-status-green' : status?.state === 'failed' ? 'text-status-red' : 'text-ink-muted'}`}>
                    {!status ? 'Ready to upload' : status.state === 'uploaded' ? 'Stored in private S3' : status.state === 'failed' ? `Failed: ${status.error}` : `Uploading ${status.progress}%`}
                  </span>
                  {status?.state === 'uploading' && <progress aria-label={`Upload progress for ${file.name}`} className="h-2 w-24 accent-brand-coral" max="100" value={status.progress} />}
                  {status?.state === 'failed' && !status.statusCode && purpose === 'photograph' && <span className="w-full text-xs text-ink-muted">Retry this same photo first; the server response was not received.</span>}
                  {canReplace && <label className="cursor-pointer rounded-full border border-brand-navy/20 bg-brand-white px-3 py-2 text-xs font-bold text-brand-navy hover:border-brand-coral">Replace failed photo<input aria-label={`Replace ${file.name}`} accept={PHOTO_ACCEPT} className="sr-only" onChange={(event) => { const replacement = event.currentTarget.files?.[0]; if (replacement) replaceFailedPhoto(file, replacement); event.currentTarget.value = '' }} type="file" /></label>}
                </div>
              })}
            </div>
            <p className="mt-5 rounded-xl bg-brand-cream px-4 py-3 text-xs leading-5 text-ink-muted">Your files remain private in S3. Upload completion does not reconstruct venue geometry or create a 3D model.</p></div>}

          {formErrors.length > 0 && <div aria-live="assertive" className="mt-6 rounded-xl border border-status-red/25 bg-status-red/5 p-4 text-sm text-status-red"><p className="font-bold">Please review</p><ul className="mt-2 list-inside list-disc space-y-1">{formErrors.map((error) => <li key={error}>{error}</li>)}</ul></div>}
        </section>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><Button disabled={activeStep === 0 || submissionBusy || Boolean(draft?.projectId)} onClick={() => { setActiveStep((step) => Math.max(0, step - 1)); setFormErrors([]) }} variant="secondary"><ArrowLeft aria-hidden="true" size={15} /> Previous</Button>{activeStep < steps.length - 1 ? <Button disabled={submissionBusy || Boolean(draft?.projectId)} onClick={advance}>Continue <ArrowRight aria-hidden="true" size={15} /></Button> : <Button disabled={submissionBusy || draft?.uploadState === 'uploaded'} type="submit" variant="accent">{submissionBusy ? 'Saving project…' : draft?.uploadState === 'failed' ? 'Retry failed uploads' : draft?.uploadState === 'uploaded' ? 'Project saved' : 'Create project and upload'} <Check aria-hidden="true" size={16} /></Button>}</div>
      </form>

      {submissionError && <div aria-live="assertive" className="mt-5 rounded-card border border-status-red/25 bg-status-red/5 p-4 text-sm text-status-red"><strong>Project upload needs attention.</strong> {submissionError}</div>}
      {draft?.uploadState === 'uploaded' && <section aria-live="polite" className="mt-6 rounded-card border border-status-green/25 bg-status-green-soft p-5"><h2 className="font-display font-extrabold text-status-green">Project and files saved to private S3</h2><p className="mt-2 text-sm leading-6 text-ink-muted">{draft.name} · {draft.customVenueType ?? venueTypeLabel(draft.type)} · {draft.dimensions.length} × {draft.dimensions.width} {draft.dimensions.unit}{draft.dimensions.height ? ` · ${draft.dimensions.height} ${draft.dimensions.unit} high` : ''} · {draft.expectedVisitors.toLocaleString()} expected visitors</p>{draft.indoorMeasurements && <p className="mt-1 text-xs text-ink-muted">Indoor-area measurements: {[draft.indoorMeasurements.ceilingHeight !== undefined && `ceiling ${draft.indoorMeasurements.ceilingHeight} ${draft.dimensions.unit}`, draft.indoorMeasurements.numberOfFloorLevels !== undefined && `${draft.indoorMeasurements.numberOfFloorLevels} floor levels`, draft.indoorMeasurements.stageElevation !== undefined && `stage elevation ${draft.indoorMeasurements.stageElevation} ${draft.dimensions.unit}`, draft.indoorMeasurements.seatingElevation !== undefined && `seating elevation ${draft.indoorMeasurements.seatingElevation} ${draft.dimensions.unit}`, draft.indoorMeasurements.balconyAvailability && `balcony ${draft.indoorMeasurements.balconyAvailability}`, draft.indoorMeasurements.structuralPillarsCount !== undefined && `${draft.indoorMeasurements.structuralPillarsCount} known structural pillars`].filter(Boolean).join(' · ')}</p>}<p className="mt-1 text-xs text-ink-muted">{draft.blueprints.length} blueprint file(s) · {draft.referencePhotos.length} photograph(s) · Project ID {draft.projectId}</p>{draft.projectId && <Link className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full bg-brand-coral px-4 py-2 text-sm font-extrabold text-brand-navy transition hover:brightness-95" to={`/studio?projectId=${encodeURIComponent(draft.projectId)}`}>Generate or open venue model <ArrowRight aria-hidden="true" size={15} /></Link>}</section>}
      {storedProject?.assets.length ? <ul aria-label="Files stored in this project" className="mt-3 flex flex-wrap gap-2">{storedProject.assets.map((asset) => <li className="rounded-full border border-status-green/20 bg-brand-white px-3 py-1 text-xs text-brand-navy" key={asset.assetId}>{asset.filename}</li>)}</ul> : null}
      {draft?.uploadState === 'uploaded' && storedProject && storedProject.workflow === 'blueprint' && <BlueprintAnalysisPanel projectId={storedProject.projectId} unit={draft.dimensions.unit} blueprints={storedBlueprints} />}
      {draft?.uploadState === 'uploaded' && storedProject && <PhotographAnalysisPanel projectId={storedProject.projectId} photographs={storedPhotographs} blueprints={storedBlueprints} />}
    </div>
  )
}
