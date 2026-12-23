export const backoffDelay = (attempt, baseMs, maxMs) =>
  Math.min(baseMs * 2 ** (attempt - 1), maxMs);
