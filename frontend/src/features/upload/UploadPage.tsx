import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Check, FileText, Info, Trash2, UploadCloud } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '../../components/ui/Button'
import { PageHeader } from '../../components/ui/PageHeader'
import { useVenueFlowStore } from '../venues/stores/venueFlowStore'
import type { VenueType, VenueUploadDraft, VenueUploadWorkflow } from '../venues/types'
import { hasIndoorVenueDetails, venueTypeGroups, venueTypeLabel } from '../venues/venueTypeOptions'
import { MAX_BLUEPRINT_FILES, MAX_FILE_SIZE_BYTES, MAX_REFERENCE_PHOTOS, validateCustomVenueType, validateFiles, validateIndoorVenueMeasurements, validateUploadFile, toIndoorVenueMeasurements, type IndoorVenueFormValues } from './validation'

const steps = ['Venue details', 'Choose workflow', 'Your files', 'Confirm dimensions', 'Review project'] as const
const emptyIndoorForm: IndoorVenueFormValues = {
  ceilingHeight: '', numberOfFloorLevels: '', stageElevation: '', seatingElevation: '',
  balconyAvailability: '', structuralPillarsCount: '',
}
function fileReferences(files: File[]) {
  return files.map((file) => ({ name: file.name, contentType: file.type, sizeBytes: file.size, lastModified: file.lastModified }))
}

function FilePicker({
  label, description, accept, files, onFiles, onRemove, errors, inputId,
}: {
  label: string; description: string; accept: string; files: File[]
  onFiles: (files: File[]) => void; onRemove: (index: number) => void; errors: string[]; inputId: string
}) {
  const [dragging, setDragging] = useState(false)
  const imageUrls = useMemo(() => files.map((file) => file.type.startsWith('image/') ? URL.createObjectURL(file) : null), [files])
  useEffect(() => () => imageUrls.forEach((url) => url && URL.revokeObjectURL(url)), [imageUrls])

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
            {imageUrls[index] ? <img alt={`Preview of ${file.name}`} className="size-14 shrink-0 rounded-xl object-cover" src={imageUrls[index] ?? ''} /> : <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-xl bg-brand-cream text-brand-navy"><FileText size={19} /></span>}
            <span className="min-w-0 flex-1"><span className="block truncate text-xs font-bold text-brand-navy">{file.name}</span><span className="mt-1 block text-[11px] text-ink-subtle">{(file.size / 1024 / 1024).toFixed(2)} MB</span></span>
            <button aria-label={`Remove ${file.name}`} className="rounded-full p-2 text-ink-subtle transition-colors hover:bg-brand-coral/10 hover:text-status-red" onClick={() => onRemove(index)} type="button"><Trash2 aria-hidden="true" size={15} /></button>
          </li>
        ))}
      </ul>}
    </div>
  )
}

export function UploadPage() {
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
    setter(merged.slice(0, maxFiles))
    setFileErrors((value) => ({ ...value, [kind === 'blueprint' ? 'blueprints' : 'photos']: errors }))
    setDraft(null)
  }

  const removeFile = (kind: 'blueprint' | 'photo', index: number) => {
    const setter = kind === 'blueprint' ? setBlueprints : setPhotos
    const current = kind === 'blueprint' ? blueprints : photos
    setter(current.filter((_, itemIndex) => itemIndex !== index))
    setFileErrors((value) => ({ ...value, [kind === 'blueprint' ? 'blueprints' : 'photos']: [] }))
    setDraft(null)
  }

  const getStepErrors = (step: number) => {
    const errors: string[] = []
    if (step === 0) {
      if (name.trim().length < 2) errors.push('Enter a venue name with at least two characters.')
      if (!Number.isInteger(Number(expectedVisitors)) || Number(expectedVisitors) <= 0) errors.push('Enter an expected visitor count as a positive whole number.')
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

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const invalidStep = [0, 2, 3].find((step) => getStepErrors(step).length > 0)
    const allErrors = invalidStep === undefined ? [] : getStepErrors(invalidStep)
    setFormErrors(allErrors)
    if (invalidStep !== undefined) {
      setActiveStep(invalidStep)
      return
    }
    const indoorDetails = toIndoorVenueMeasurements(type, indoorForm)
    setDraft({
      name: name.trim(), type, ...(type === 'custom' ? { customVenueType: customVenueType.trim() } : {}),
      dimensions: { length: Number(length), width: Number(width), ...(height ? { height: Number(height) } : {}), unit },
      ...(indoorDetails ? { indoorMeasurements: indoorDetails } : {}),
      expectedVisitors: Number(expectedVisitors), workflow, blueprints: fileReferences(blueprints), referencePhotos: fileReferences(photos),
      localFiles: { blueprints, referencePhotos: photos }, uploadState: 'local-only',
    })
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
    <div className="mx-auto max-w-[90rem] px-[var(--space-page)] py-8 sm:py-12">
      <Link className="inline-flex items-center gap-2 text-sm font-semibold text-ink-muted hover:text-brand-navy" to="/"><ArrowLeft aria-hidden="true" size={16} /> Back to overview</Link>
      <div className="mt-6"><PageHeader description="A few measured details will help prepare your project. This process does not reconstruct geometry or upload files." eyebrow="New venue project" title="Let’s set the scene." /></div>

      {selectedVenue && <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-card border border-brand-border bg-brand-white px-4 py-3 text-sm text-ink-muted"><span>Using <strong className="text-brand-navy">{selectedVenue.name}</strong> as a name and type reference. Add your own measurements.</span><button className="text-xs font-bold text-brand-navy underline decoration-brand-coral underline-offset-4" onClick={() => { clearVenue(); setName(''); setType('open-air-event-ground'); setCustomVenueType(''); setIndoorForm(emptyIndoorForm); setDraft(null) }} type="button">Clear reference</button></div>}

      <ol aria-label="Project setup steps" className="mt-8 grid grid-cols-5 gap-1 sm:gap-3">
        {steps.map((step, index) => {
          const complete = index < activeStep
          const current = index === activeStep
          return <li key={step} className="min-w-0"><button aria-current={current ? 'step' : undefined} className="group w-full text-left disabled:cursor-default" disabled={index > activeStep} onClick={() => { setActiveStep(index); setFormErrors([]) }} type="button"><span className={`mx-auto grid size-8 place-items-center rounded-full border text-xs font-extrabold transition-colors sm:mx-0 sm:size-9 ${complete ? 'border-brand-navy bg-brand-navy text-brand-cream' : current ? 'border-brand-coral bg-brand-coral text-brand-navy' : 'border-brand-border bg-brand-white text-ink-subtle'}`}>{complete ? <Check aria-hidden="true" size={15} /> : `0${index + 1}`}</span><span className={`mt-2 hidden text-[10px] font-bold leading-4 sm:block ${current ? 'text-brand-navy' : 'text-ink-subtle'}`}>{step}</span></button></li>
        })}
      </ol>
      <div aria-hidden="true" className="mt-3 h-1 overflow-hidden rounded-full bg-brand-border"><div className="h-full rounded-full bg-brand-coral transition-all" style={{ width: `${((activeStep + 1) / steps.length) * 100}%` }} /></div>
      <form className="mt-5" onSubmit={submit} noValidate>
        <section aria-labelledby="active-step-title" className="min-h-[340px] rounded-panel border border-brand-border bg-brand-white p-5 shadow-card sm:min-h-[390px] sm:p-8">
          <div className="mb-6 border-b border-brand-border pb-5"><p className="text-[10px] font-bold uppercase tracking-[0.15em] text-brand-coral">Step {activeStep + 1} of {steps.length}</p><h2 className="mt-1 font-display text-xl font-extrabold text-brand-navy sm:text-2xl" id="active-step-title">{steps[activeStep]}</h2></div>

          {activeStep === 0 && <div className="max-w-2xl space-y-5">
            <p className="text-sm leading-6 text-ink-muted">Tell us what you are planning. Venue type only classifies your project; it does not create or infer venue geometry.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-semibold text-brand-navy" htmlFor="venue-name">Venue name<input autoComplete="organization" className={fieldClass} id="venue-name" maxLength={120} onChange={(event) => { setName(event.target.value); setDraft(null) }} placeholder="e.g. Riverside Grounds" value={name} /></label>
              <label className="text-sm font-semibold text-brand-navy" htmlFor="venue-type">Venue type<select className={fieldClass} id="venue-type" onChange={(event) => { const nextType = event.target.value as VenueType; setType(nextType); if (nextType !== 'custom') setCustomVenueType(''); setDraft(null); setFormErrors([]) }} value={type}>
                {venueTypeGroups.map((group) => <optgroup key={group.label} label={group.label}>{group.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</optgroup>)}
              </select></label>
            </div>
            {type === 'custom' && <label className="block max-w-md text-sm font-semibold text-brand-navy" htmlFor="custom-venue-type">Specify the venue type <span className="text-status-red" aria-hidden="true">*</span><input aria-required="true" className={fieldClass} id="custom-venue-type" maxLength={100} onChange={(event) => { setCustomVenueType(event.target.value); setDraft(null) }} placeholder="e.g. converted warehouse" required value={customVenueType} /></label>}
            <label className="block max-w-xs text-sm font-semibold text-brand-navy" htmlFor="visitors">Expected visitors<input className={fieldClass} id="visitors" min="1" onChange={(event) => { setExpectedVisitors(event.target.value); setDraft(null) }} placeholder="Your estimate" step="1" type="number" value={expectedVisitors} /></label>
          </div>}

          {activeStep === 1 && <fieldset><legend className="text-sm font-semibold text-ink-muted">Choose the source material you have. You can change this selection later.</legend><div className="mt-5 grid max-w-4xl gap-4 md:grid-cols-2">{([
            ['blueprint', 'Blueprint + photographs', 'Include a PDF, PNG or JPEG plan, at least one site photo and your measurements.', 'A plan can help orient the project, but it does not guarantee an accurate reconstruction.'],
            ['photos-only', 'No blueprint', 'Use two or more photos from different angles, plus your measured dimensions.', 'A few photos cannot reveal hidden structure or reliable scale on their own.'],
          ] as const).map(([value, title, description, note]) => <label className={`cursor-pointer rounded-card border p-5 transition-colors ${workflow === value ? 'border-brand-coral bg-brand-coral/5 shadow-sm' : 'border-brand-border bg-brand-cream/45 hover:border-brand-navy/30'}`} key={value}><span className="flex items-start gap-3"><input checked={workflow === value} className="mt-1 accent-brand-coral" name="workflow" onChange={() => { setWorkflow(value); if (value === 'photos-only') { setBlueprints([]); setFileErrors((errors) => ({ ...errors, blueprints: [] })) } setDraft(null); setFormErrors([]) }} type="radio" value={value} /><span><span className="block font-display font-extrabold text-brand-navy">{title}</span><span className="mt-2 block text-sm leading-6 text-ink-muted">{description}</span><span className="mt-4 block border-t border-brand-border pt-3 text-xs leading-5 text-ink-subtle">{note}</span></span></span></label>)}</div></fieldset>}

          {activeStep === 2 && <div className="max-w-3xl space-y-6">{workflow === 'blueprint' && <FilePicker accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" description={`PDF, PNG, or JPEG · up to ${MAX_BLUEPRINT_FILES} files · ${MAX_FILE_SIZE_BYTES / 1024 / 1024} MB each`} errors={fileErrors.blueprints} files={blueprints} inputId="blueprint-files" label="Blueprint files" onFiles={(items) => addFiles('blueprint', items)} onRemove={(index) => removeFile('blueprint', index)} />}<FilePicker accept=".png,.jpg,.jpeg,image/png,image/jpeg" description={`PNG or JPEG · up to ${MAX_REFERENCE_PHOTOS} photos · ${MAX_FILE_SIZE_BYTES / 1024 / 1024} MB each`} errors={fileErrors.photos} files={photos} inputId="reference-photos" label={`Reference photographs${workflow === 'blueprint' ? '' : ' · at least 2'}`} onFiles={(items) => addFiles('photo', items)} onRemove={(index) => removeFile('photo', index)} /><p className="flex items-start gap-2.5 rounded-xl bg-brand-cream px-3.5 py-3 text-xs leading-5 text-ink-muted"><Info aria-hidden="true" className="mt-0.5 shrink-0 text-brand-coral" size={15} />Files stay in this browser tab. Choosing them does not send them to the backend or AWS.</p></div>}

          {activeStep === 3 && <div className="max-w-3xl space-y-7">
            <div>
              <p className="mb-5 max-w-2xl text-sm leading-6 text-ink-muted">Enter dimensions from a plan or a measurement you trust. Values are saved with the unit you choose and are not inferred from the photographs.</p>
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><span className="text-sm font-bold text-brand-navy">Measured venue dimensions</span><label className="text-xs font-bold text-ink-muted" htmlFor="measurement-unit">Units<select aria-label="Measurement units" className="ml-2 rounded-full border border-brand-border bg-brand-cream px-3 py-2 text-sm text-brand-navy" id="measurement-unit" onChange={(event) => { setUnit(event.target.value as 'm' | 'ft'); setDraft(null) }} value={unit}><option value="m">Meters</option><option value="ft">Feet</option></select></label></div>
              <div className="grid gap-4 sm:grid-cols-3"><label className="text-sm font-semibold text-brand-navy" htmlFor="length">Length<input className={fieldClass} id="length" min="0.01" onChange={(event) => { setLength(event.target.value); setDraft(null) }} placeholder="Required" step="any" type="number" value={length} /></label><label className="text-sm font-semibold text-brand-navy" htmlFor="width">Width<input className={fieldClass} id="width" min="0.01" onChange={(event) => { setWidth(event.target.value); setDraft(null) }} placeholder="Required" step="any" type="number" value={width} /></label><label className="text-sm font-semibold text-brand-navy" htmlFor="height">Height <span className="font-normal text-ink-subtle">(when applicable)</span><input className={fieldClass} id="height" min="0.01" onChange={(event) => { setHeight(event.target.value); setDraft(null) }} placeholder="Optional" step="any" type="number" value={height} /></label></div>
              <p className="mt-4 text-xs text-ink-subtle">Photographs and venue category do not provide verified dimensions.</p>
            </div>
            {hasIndoorVenueDetails(type) && <fieldset className="rounded-card border border-brand-border bg-brand-cream/45 p-4 sm:p-5">
              <legend className="px-2 font-display text-sm font-extrabold text-brand-navy">Optional indoor-area details</legend>
              <p className="mb-4 text-xs leading-5 text-ink-muted">Only add details you have measured or confirmed. Leave unavailable or irrelevant fields blank. Elevations and heights use {unit === 'm' ? 'meters' : 'feet'}.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-semibold text-brand-navy" htmlFor="ceiling-height">Ceiling height<input className={fieldClass} id="ceiling-height" min="0.01" onChange={(event) => { setIndoorForm((current) => ({ ...current, ceilingHeight: event.target.value })); setDraft(null) }} placeholder="Optional" step="any" type="number" value={indoorForm.ceilingHeight} /></label>
                <label className="text-sm font-semibold text-brand-navy" htmlFor="floor-levels">Number of floor levels<input className={fieldClass} id="floor-levels" min="1" onChange={(event) => { setIndoorForm((current) => ({ ...current, numberOfFloorLevels: event.target.value })); setDraft(null) }} placeholder="Optional" step="1" type="number" value={indoorForm.numberOfFloorLevels} /></label>
                <label className="text-sm font-semibold text-brand-navy" htmlFor="stage-elevation">Stage elevation<input className={fieldClass} id="stage-elevation" min="0" onChange={(event) => { setIndoorForm((current) => ({ ...current, stageElevation: event.target.value })); setDraft(null) }} placeholder="Optional" step="any" type="number" value={indoorForm.stageElevation} /></label>
                <label className="text-sm font-semibold text-brand-navy" htmlFor="seating-elevation">Seating elevation<input className={fieldClass} id="seating-elevation" min="0" onChange={(event) => { setIndoorForm((current) => ({ ...current, seatingElevation: event.target.value })); setDraft(null) }} placeholder="Optional" step="any" type="number" value={indoorForm.seatingElevation} /></label>
                <label className="text-sm font-semibold text-brand-navy" htmlFor="balcony-availability">Balcony availability<select className={fieldClass} id="balcony-availability" onChange={(event) => { setIndoorForm((current) => ({ ...current, balconyAvailability: event.target.value as IndoorVenueFormValues['balconyAvailability'] })); setDraft(null) }} value={indoorForm.balconyAvailability}><option value="">Not recorded</option><option value="available">Available</option><option value="not-available">Not available</option></select></label>
                <label className="text-sm font-semibold text-brand-navy" htmlFor="structural-pillars">Known structural pillar count<input className={fieldClass} id="structural-pillars" min="0" onChange={(event) => { setIndoorForm((current) => ({ ...current, structuralPillarsCount: event.target.value })); setDraft(null) }} placeholder="Optional" step="1" type="number" value={indoorForm.structuralPillarsCount} /></label>
              </div>
            </fieldset>}
          </div>}

          {activeStep === 4 && <div className="max-w-3xl"><p className="text-sm leading-6 text-ink-muted">Check the information before preparing a local draft.</p><dl className="mt-5 grid gap-3 sm:grid-cols-2">{[
            ['Venue', name.trim() || 'Not entered'], ['Venue type', venueTypeDisplay], ['Expected visitors', expectedVisitors || 'Not entered'], ['Input workflow', workflow === 'blueprint' ? 'Blueprint + photographs' : 'Photographs without blueprint'], ['Dimensions', length && width ? `${length} × ${width} ${unit}${height ? ` · ${height} ${unit} high` : ''}` : 'Not entered'], ['Indoor-area details', indoorMeasurementSummary || (hasIndoorVenueDetails(type) ? 'No optional details provided' : 'Not applicable')], ['Blueprint files', `${blueprints.length} selected`], ['Reference photographs', `${selectedPhotoCount} selected`],
          ].map(([label, value]) => <div className="rounded-xl border border-brand-border bg-brand-cream/55 p-3.5" key={label}><dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-subtle">{label}</dt><dd className="mt-1 text-sm font-bold text-brand-navy">{value}</dd></div>)}</dl><p className="mt-5 rounded-xl bg-brand-cream px-4 py-3 text-xs leading-5 text-ink-muted">Preparing the draft keeps the selected files and details in this browser only. It does not upload files, reconstruct a venue, or create a 3D model.</p></div>}

          {formErrors.length > 0 && <div aria-live="assertive" className="mt-6 rounded-xl border border-status-red/25 bg-status-red/5 p-4 text-sm text-status-red"><p className="font-bold">Please review</p><ul className="mt-2 list-inside list-disc space-y-1">{formErrors.map((error) => <li key={error}>{error}</li>)}</ul></div>}
        </section>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><Button disabled={activeStep === 0} onClick={() => { setActiveStep((step) => Math.max(0, step - 1)); setFormErrors([]) }} variant="secondary"><ArrowLeft aria-hidden="true" size={15} /> Previous</Button>{activeStep < steps.length - 1 ? <Button onClick={advance}>Continue <ArrowRight aria-hidden="true" size={15} /></Button> : <Button type="submit" variant="accent">Prepare local draft <Check aria-hidden="true" size={16} /></Button>}</div>
      </form>

      {draft && <section aria-live="polite" className="mt-6 rounded-card border border-status-green/25 bg-status-green-soft p-5"><h2 className="font-display font-extrabold text-status-green">Your local project draft is ready</h2><p className="mt-2 text-sm leading-6 text-ink-muted">{draft.name} · {draft.customVenueType ?? venueTypeLabel(draft.type)} · {draft.dimensions.length} × {draft.dimensions.width} {draft.dimensions.unit}{draft.dimensions.height ? ` · ${draft.dimensions.height} ${draft.dimensions.unit} high` : ''} · {draft.expectedVisitors.toLocaleString()} expected visitors</p>{draft.indoorMeasurements && <p className="mt-1 text-xs text-ink-muted">Indoor-area measurements: {[draft.indoorMeasurements.ceilingHeight !== undefined && `ceiling ${draft.indoorMeasurements.ceilingHeight} ${draft.dimensions.unit}`, draft.indoorMeasurements.numberOfFloorLevels !== undefined && `${draft.indoorMeasurements.numberOfFloorLevels} floor levels`, draft.indoorMeasurements.stageElevation !== undefined && `stage elevation ${draft.indoorMeasurements.stageElevation} ${draft.dimensions.unit}`, draft.indoorMeasurements.seatingElevation !== undefined && `seating elevation ${draft.indoorMeasurements.seatingElevation} ${draft.dimensions.unit}`, draft.indoorMeasurements.balconyAvailability && `balcony ${draft.indoorMeasurements.balconyAvailability}`, draft.indoorMeasurements.structuralPillarsCount !== undefined && `${draft.indoorMeasurements.structuralPillarsCount} known structural pillars`].filter(Boolean).join(' · ')}</p>}<p className="mt-1 text-xs text-ink-muted">{draft.blueprints.length} blueprint file(s) · {draft.referencePhotos.length} photograph(s). Files have not been uploaded or sent to AWS.</p></section>}
    </div>
  )
}
