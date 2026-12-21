export type MeasurementReliability = 'verified_measurement' | 'user_provided_unverified' | 'assumed_or_estimated' | 'synthetic_test' | 'legacy_unverified'

export const measurementReliabilityLabels: Record<MeasurementReliability, string> = {
  verified_measurement: 'User-verified measurement (not certified)',
  user_provided_unverified: 'User-provided, not independently verified',
  assumed_or_estimated: 'Assumed or estimated',
  synthetic_test: 'Synthetic test value',
  legacy_unverified: 'Legacy measurement · reliability not recorded',
}
