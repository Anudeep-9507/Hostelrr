const BED_CAPACITY_GRACE_THRESHOLD = 200;
const BED_CAPACITY_GRACE_BEDS = 50;

export function getBedCapacityLimit(configuredBeds: unknown): number | null {
  if (configuredBeds === undefined || configuredBeds === null || configuredBeds === '') return null;

  const totalBeds = Number(configuredBeds);
  if (!Number.isFinite(totalBeds)) return null;

  return totalBeds > BED_CAPACITY_GRACE_THRESHOLD
    ? totalBeds + BED_CAPACITY_GRACE_BEDS
    : totalBeds;
}
