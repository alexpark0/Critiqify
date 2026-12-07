// Pure helpers for the retention function, shared with `npm test`.

export const DEFAULT_RETENTION_DAYS = 30;
export const EXPIRED_PAGE = 500;
export const REMOVE_BATCH = 100;
// Up to 20 pages of 500 recordings per run. Anything left goes the next day.
export const MAX_PAGES_PER_RUN = 20;

const DAY_MS = 24 * 60 * 60 * 1000;

/** RETENTION_DAYS from the environment, or 30 when unset or not a whole number of days from 1 to 3650. */
export function parseRetentionDays(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_RETENTION_DAYS;
  const days = Number(value);
  return Number.isInteger(days) && days >= 1 && days <= 3650 ? days : DEFAULT_RETENTION_DAYS;
}

export function retentionCutoff(now, days) {
  return new Date(now.getTime() - days * DAY_MS);
}

export function chunk(list, size) {
  const batches = [];
  for (let index = 0; index < list.length; index += size) batches.push(list.slice(index, index + size));
  return batches;
}
