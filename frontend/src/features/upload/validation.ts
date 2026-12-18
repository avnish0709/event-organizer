import type { IndoorVenueMeasurements, VenueType } from '../venues/types'
import { hasIndoorVenueDetails } from '../venues/venueTypeOptions'

export const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024
export const MAX_BLUEPRINT_FILES = 4
export const MAX_REFERENCE_PHOTOS = 10

const blueprintTypes = new Map([
  ['application/pdf', '.pdf'],
  ['image/png', '.png'],
  ['image/jpeg', '.jpg, .jpeg'],
])
const photoTypes = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg, .jpeg'],
])

export type FileValidationResult = { valid: true } | { valid: false; reason: string }

export function validateUploadFile(file: File, purpose: 'blueprint' | 'photo'): FileValidationResult {
  const accepted = purpose === 'blueprint' ? blueprintTypes : photoTypes
  const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? ''
  const allowedExtensions = accepted.get(file.type)?.split(',').map((item) => item.trim()) ?? []
  if (!allowedExtensions.includes(extension)) {
    return { valid: false, reason: purpose === 'blueprint'
      ? 'Blueprints must be PDF, PNG, or JPEG files.'
      : 'Reference photos must be PNG or JPEG files.' }
  }
  if (file.size <= 0) return { valid: false, reason: `${file.name} is empty.` }
  if (file.size > MAX_FILE_SIZE_BYTES) return { valid: false, reason: `${file.name} exceeds the 20 MB per-file limit.` }
  return { valid: true }
}

export function validateFiles(blueprints: File[], photos: File[], workflow: 'blueprint' | 'photos-only'): string[] {
  const errors: string[] = []
  if (blueprints.length > MAX_BLUEPRINT_FILES) errors.push(`Choose no more than ${MAX_BLUEPRINT_FILES} blueprint files.`)
  if (photos.length > MAX_REFERENCE_PHOTOS) errors.push(`Choose no more than ${MAX_REFERENCE_PHOTOS} reference photos.`)
  if (workflow === 'blueprint' && blueprints.length === 0) errors.push('Add at least one blueprint file for this workflow.')
  if (workflow === 'blueprint' && photos.length === 0) errors.push('Add at least one reference photo with the blueprint workflow.')
  if (workflow === 'photos-only' && photos.length < 2) errors.push('Add at least two reference photos for the photo-only workflow.')
  return errors
}
export type IndoorVenueFormValues = {
  ceilingHeight: string
  numberOfFloorLevels: string
  stageElevation: string
  seatingElevation: string
  balconyAvailability: '' | 'available' | 'not-available'
  structuralPillarsCount: string
}

export function validateCustomVenueType(type: VenueType, customVenueType: string): string[] {
  return type === 'custom' && customVenueType.trim().length === 0
    ? ['Specify the custom venue type.']
    : []
}

export function validateIndoorVenueMeasurements(type: VenueType, values: IndoorVenueFormValues): string[] {
  if (!hasIndoorVenueDetails(type)) return []
  const errors: string[] = []
  if (values.ceilingHeight && (!Number.isFinite(Number(values.ceilingHeight)) || Number(values.ceilingHeight) <= 0)) errors.push('Ceiling height must be greater than zero when provided.')
  if (values.numberOfFloorLevels && (!Number.isInteger(Number(values.numberOfFloorLevels)) || Number(values.numberOfFloorLevels) < 1)) errors.push('Number of floor levels must be a positive whole number when provided.')
  if (values.stageElevation && (!Number.isFinite(Number(values.stageElevation)) || Number(values.stageElevation) < 0)) errors.push('Stage elevation must be zero or greater when provided.')
  if (values.seatingElevation && (!Number.isFinite(Number(values.seatingElevation)) || Number(values.seatingElevation) < 0)) errors.push('Seating elevation must be zero or greater when provided.')
  if (values.structuralPillarsCount && (!Number.isInteger(Number(values.structuralPillarsCount)) || Number(values.structuralPillarsCount) < 0)) errors.push('Known structural pillar count must be a whole number of zero or more.')
  return errors
}

export function toIndoorVenueMeasurements(type: VenueType, values: IndoorVenueFormValues): IndoorVenueMeasurements | undefined {
  if (!hasIndoorVenueDetails(type)) return undefined
  const details: IndoorVenueMeasurements = {}
  if (values.ceilingHeight) details.ceilingHeight = Number(values.ceilingHeight)
  if (values.numberOfFloorLevels) details.numberOfFloorLevels = Number(values.numberOfFloorLevels)
  if (values.stageElevation) details.stageElevation = Number(values.stageElevation)
  if (values.seatingElevation) details.seatingElevation = Number(values.seatingElevation)
  if (values.balconyAvailability) details.balconyAvailability = values.balconyAvailability
  if (values.structuralPillarsCount) details.structuralPillarsCount = Number(values.structuralPillarsCount)
  return Object.keys(details).length > 0 ? details : undefined
}
