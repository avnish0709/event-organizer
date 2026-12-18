export type VenueCategory = 'stadium' | 'open-air' | 'garden'

export type OutdoorVenueType =
  | 'cricket-stadium'
  | 'open-air-event-ground'
  | 'garden-lawns'
  | 'amphitheatre'
  | 'racecourse'
  | 'sports-ground'
  | 'festival-grounds'

export type IndoorVenueType =
  | 'theatre'
  | 'auditorium'
  | 'concert-hall'
  | 'club-nightclub'
  | 'banquet-hall'
  | 'convention-centre'
  | 'exhibition-hall'
  | 'indoor-sports-arena'
  | 'community-hall'
  | 'conference-hall'
  | 'arena'
  | 'national-indoor-arenas'

/** Legacy catalogue categories remain accepted for saved draft compatibility. */
export type LegacyVenueType = VenueCategory
export type VenueType = OutdoorVenueType | IndoorVenueType | 'hybrid' | 'custom' | LegacyVenueType
export type IndoorVenueTypeDetail = 'available' | 'not-available'

/** Optional values explicitly supplied by the user; elevations/heights use the project's selected unit. */
export type IndoorVenueMeasurements = {
  ceilingHeight?: number
  numberOfFloorLevels?: number
  stageElevation?: number
  seatingElevation?: number
  balconyAvailability?: IndoorVenueTypeDetail
  structuralPillarsCount?: number
}

export type VenuePhoto = {
  src: string
  alt: string
  author: string
  license: string
  sourceUrl: string
  representative: boolean
}

export type VenueReference = {
  id: string
  name: string
  city: string
  state: string
  category: VenueCategory
  description: string
  photo: VenuePhoto
  venueSourceUrl: string
  templateLabel: 'Approximate template'
}

export type MeasurementUnit = 'm' | 'ft'
export type VenueUploadWorkflow = 'blueprint' | 'photos-only'

export type VenueDimensionsInput = {
  length: number
  width: number
  height?: number
  unit: MeasurementUnit
}

export type VenueUploadFileReference = {
  name: string
  contentType: string
  sizeBytes: number
  lastModified: number
}

/** Metadata shape for the later API boundary; this phase does not upload files. */
export type VenueUploadRequest = {
  name: string
  /** Includes legacy catalogue category values to keep older drafts readable. */
  type: VenueType
  customVenueType?: string
  dimensions: VenueDimensionsInput
  indoorMeasurements?: IndoorVenueMeasurements
  expectedVisitors: number
  workflow: VenueUploadWorkflow
  blueprints: VenueUploadFileReference[]
  referencePhotos: VenueUploadFileReference[]
}

/** In-memory browser draft retaining the user's local File objects for later integration. */
export type VenueUploadDraft = VenueUploadRequest & {
  localFiles: {
    blueprints: File[]
    referencePhotos: File[]
  }
  uploadState: 'local-only'
}
