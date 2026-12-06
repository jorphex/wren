export const ACTIVITY_ALERT_MAX_AGE_MS = 120_000

export function isRecentActivityBlock(time: number, now = Date.now()) {
  return Number.isSafeInteger(time) && time > 0 && time <= now && now - time <= ACTIVITY_ALERT_MAX_AGE_MS
}
