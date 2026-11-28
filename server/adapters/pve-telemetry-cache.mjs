// Memory is cheap to read; full disk/guest-filesystem collection is rate-limited.
export function createTelemetryCache(load, {now = () => Date.now(), memoryTtlMs = 4500,
  fullTtlMs = 25000, maxAgeMs = 120000} = {}) {
  const entries = new Map();
  const fresh = (sample, at) => sample && Number.isFinite(Date.parse(sample.checkedAt)) && Math.abs(at - Date.parse(sample.checkedAt)) <= maxAgeMs;
  const merge = (snapshot, full, at) => new Map([...snapshot].map(([id, sample]) => {
    const diskSample = full.get(id);
    const hasDisk = fresh(diskSample, at);
    return [id, {...sample,
      disk: hasDisk && diskSample.disk ? {...diskSample.disk, checkedAt: diskSample.disk.checkedAt || diskSample.checkedAt} : null,
      filesystem: hasDisk ? diskSample.filesystem || null : null,
    }];
  }));
  return {
    get(key, context) {
      let entry = entries.get(key);
      if (!entry) {
        if (entries.size >= 64) entries.delete(entries.keys().next().value);
        entry = {readAt: null, fullAttemptAt: null, full: new Map(), value: new Map(), inFlight: null};
        entries.set(key, entry);
      }
      const at = now();
      if (entry.inFlight) return entry.inFlight;
      if (entry.readAt !== null && at - entry.readAt < memoryTtlMs) return Promise.resolve(entry.value);
      entry.readAt = at;
      const full = entry.fullAttemptAt === null || at - entry.fullAttemptAt >= fullTtlMs;
      if (full) entry.fullAttemptAt = at; // Failed full reads also obey the disk rate limit.
      entry.inFlight = Promise.resolve().then(() => load(context, full ? 'guest-metrics' : 'guest-memory')).then((snapshot) => {
        if (!(snapshot instanceof Map)) throw Error('Telemetry unavailable');
        if (full) entry.full = snapshot;
        entry.value = merge(snapshot, entry.full, now());
        return entry.value;
      }).catch(() => {
        entry.value = new Map([...entry.value].filter(([, sample]) => fresh(sample, now())));
        return entry.value;
      }).finally(() => { entry.inFlight = null; });
      return entry.inFlight;
    },
  };
}
