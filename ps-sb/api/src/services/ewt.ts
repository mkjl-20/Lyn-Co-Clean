export const DEFAULT_SERVICE_DURATION_MINUTES = 30;

export function estimateWaitFromWorkload(
  workloadMinutes: number,
  capacity: number,
  modelWaitMinutes: number | null = null,
) {
  if (!Number.isFinite(workloadMinutes) || !Number.isFinite(capacity) || capacity < 0) {
    throw new Error("Wait workload and capacity must be finite; capacity cannot be negative.");
  }
  if (modelWaitMinutes !== null && !Number.isFinite(modelWaitMinutes)) {
    throw new Error("Model wait estimate must be finite.");
  }

  const workloadWait = Math.max(0, workloadMinutes) / Math.max(1, capacity);
  if (modelWaitMinutes === null) return workloadWait;

  const mlrWait = Math.max(0, modelWaitMinutes);
  // MA-based workload estimate contributes 60%; the trained MLR contributes 40%.
  return workloadWait * 0.6 + mlrWait * 0.4;
}

export function combineMovingAverageAndMlr(
  movingAverageMinutes: number,
  mlrMinutes: number | null,
) {
  if (!Number.isFinite(movingAverageMinutes) || movingAverageMinutes < 0) {
    throw new Error("Moving-average wait must be finite and cannot be negative.");
  }
  if (mlrMinutes !== null && (!Number.isFinite(mlrMinutes) || mlrMinutes < 0)) {
    throw new Error("MLR wait estimate must be finite and cannot be negative.");
  }
  if (mlrMinutes === null) return movingAverageMinutes;
  return movingAverageMinutes * 0.6 + mlrMinutes * 0.4;
}

export function resolveServiceDurationFallback(
  queuedDuration: unknown,
  catalogDuration: unknown,
) {
  const queuedMinutes = typeof queuedDuration === "number" ? queuedDuration : Number(queuedDuration);
  if (Number.isFinite(queuedMinutes) && queuedMinutes > 0) return queuedMinutes;

  const catalogMinutes = typeof catalogDuration === "number" ? catalogDuration : Number(catalogDuration);
  return Number.isFinite(catalogMinutes) && catalogMinutes > 0
    ? catalogMinutes
    : DEFAULT_SERVICE_DURATION_MINUTES;
}
