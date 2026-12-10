const BED_CAPACITY_GRACE_TIERS = [
  { threshold: 200, graceBeds: 100 },
  { threshold: 150, graceBeds: 50 },
  { threshold: 100, graceBeds: 25 },
  { threshold: 50, graceBeds: 10 },
] as const;

export function getBedCapacityLimit(configuredBeds: unknown): number | null {
  if (configuredBeds === undefined || configuredBeds === null || configuredBeds === '') return null;

  const totalBeds = Number(configuredBeds);
  if (!Number.isFinite(totalBeds)) return null;

  const graceBeds = BED_CAPACITY_GRACE_TIERS.find(tier => totalBeds >= tier.threshold)?.graceBeds ?? 0;
  return totalBeds + graceBeds;
}
