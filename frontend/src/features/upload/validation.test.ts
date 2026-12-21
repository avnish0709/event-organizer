import { describe, expect, it } from 'vitest'
import { MAX_FILE_SIZE_BYTES, toIndoorVenueMeasurements, validateCustomVenueType, validateFiles, validateIndoorVenueMeasurements, validateUploadFile, type IndoorVenueFormValues } from './validation'

function file(name: string, type: string, size = 100) {
  return new File([new Uint8Array(size)], name, { type, lastModified: 1 })
}

describe('venue upload file validation', () => {
  it('leaves format verification to the decoding backend and accepts mislabeled client metadata', () => {
    expect(validateUploadFile(file('plan.pdf', 'application/pdf'), 'blueprint').valid).toBe(true)
    expect(validateUploadFile(file('plan.png', 'image/png'), 'blueprint').valid).toBe(true)
    expect(validateUploadFile(file('plan.jpg', 'image/jpeg'), 'blueprint').valid).toBe(true)
    expect(validateUploadFile(file('photo.webp', 'image/webp'), 'photo').valid).toBe(true)
    expect(validateUploadFile(file('photo.jpeg', 'image/webp'), 'photo').valid).toBe(true)
    expect(validateUploadFile(file('renamed.bin', 'application/octet-stream'), 'photo').valid).toBe(true)
  })

  it('accepts multiple photos and enforces a per-file size limit', () => {
    const photos = [file('one.jpg', 'image/jpeg'), file('two.png', 'image/png')]
    expect(validateFiles([file('plan.pdf', 'application/pdf')], photos, 'blueprint')).toEqual([])
    expect(validateFiles([], photos, 'photos-only')).toEqual([])
    expect(validateUploadFile(file('large.jpg', 'image/jpeg', MAX_FILE_SIZE_BYTES + 1), 'photo').valid).toBe(false)
    expect(validateFiles([], [photos[0]!], 'photos-only')).toContain('Add at least two reference photos for the photo-only workflow.')
  })
})

describe('extended venue classification', () => {
  const blankIndoorFields: IndoorVenueFormValues = {
    ceilingHeight: '', numberOfFloorLevels: '', stageElevation: '', seatingElevation: '',
    balconyAvailability: '', structuralPillarsCount: '',
  }

  it('requires a description only for Other / custom', () => {
    expect(validateCustomVenueType('custom', '  ')).toContain('Specify the custom venue type.')
    expect(validateCustomVenueType('custom', 'Converted warehouse')).toEqual([])
    expect(validateCustomVenueType('theatre', '')).toEqual([])
  })

  it('keeps indoor measurements optional, conditional, and user-entered', () => {
    expect(validateIndoorVenueMeasurements('theatre', blankIndoorFields)).toEqual([])
    expect(validateIndoorVenueMeasurements('open-air-event-ground', { ...blankIndoorFields, ceilingHeight: '-4' })).toEqual([])
    expect(toIndoorVenueMeasurements('theatre', blankIndoorFields)).toBeUndefined()
  })

  it('validates and serializes only explicit indoor measurements', () => {
    const values: IndoorVenueFormValues = {
      ...blankIndoorFields,
      ceilingHeight: '12',
      numberOfFloorLevels: '2',
      stageElevation: '0.5',
      seatingElevation: '0',
      balconyAvailability: 'available',
      structuralPillarsCount: '8',
    }
    expect(validateIndoorVenueMeasurements('hybrid', values)).toEqual([])
    expect(toIndoorVenueMeasurements('hybrid', values)).toEqual({
      ceilingHeight: 12,
      numberOfFloorLevels: 2,
      stageElevation: 0.5,
      seatingElevation: 0,
      balconyAvailability: 'available',
      structuralPillarsCount: 8,
    })
    expect(validateIndoorVenueMeasurements('theatre', { ...values, numberOfFloorLevels: '1.5' })).toContain('Number of floor levels must be a positive whole number when provided.')
  })
})
