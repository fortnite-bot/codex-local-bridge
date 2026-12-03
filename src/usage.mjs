export function usageWindows(result) {
  const buckets = Object.entries(result?.rateLimitsByLimitId || {});
  const legacy = result?.rateLimits;
  if (legacy && !buckets.some(([id]) => id === (legacy.limitId || 'codex'))) {
    buckets.unshift([legacy.limitId || 'codex', legacy]);
  }
  const windows = [];
  for (const [id, bucket] of buckets) {
    for (const period of ['primary', 'secondary']) {
      const window = bucket?.[period];
      if (!Number.isFinite(window?.usedPercent) || window.usedPercent < 0 || window.usedPercent > 100) continue;
      const minutes = window.windowDurationMins;
      const reset = window.resetsAt;
      windows.push({
        label: bucket.limitName || (id === 'codex' ? 'Codex' : id),
        period, remainingPercent: 100 - window.usedPercent,
        minutes: Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null,
        resetsAt: Number.isSafeInteger(reset) && reset > 0 && reset <= 8.64e12 ? reset : null
      });
    }
  }
  return { windows };
}
