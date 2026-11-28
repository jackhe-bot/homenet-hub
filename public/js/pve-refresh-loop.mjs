// One request at a time. Cadence follows page visibility; teardown owns timers.
export function createPollingLoop({request, isVisible = () => true, visibilityTarget = null,
  foregroundMs = 5000, backgroundMs = 30000, onError = () => {},
  now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout}) {
  let active = false, timer = null, inFlight = null, generation = 0;
  const cadence = () => isVisible() ? foregroundMs : backgroundMs;
  const cancelTimer = () => { if (timer !== null) clearTimer(timer); timer = null; };
  const schedule = (delay) => {
    cancelTimer();
    if (active) timer = setTimer(() => { timer = null; tick(); }, Math.max(0, delay));
  };
  const tick = () => {
    if (!active) return Promise.resolve();
    if (inFlight) return inFlight;
    const token = generation, startedAt = now();
    inFlight = Promise.resolve().then(request).catch(onError).finally(() => {
      inFlight = null;
      if (active && token === generation) schedule(Math.max(0, cadence() - (now() - startedAt)));
    });
    return inFlight;
  };
  const onVisibility = () => {
    if (!active) return;
    cancelTimer();
    if (isVisible()) tick();
    else if (!inFlight) schedule(backgroundMs);
  };
  return {
    start({immediate = false} = {}) {
      if (active) return;
      active = true; generation++;
      visibilityTarget?.addEventListener('visibilitychange', onVisibility);
      if (immediate) tick(); else schedule(cadence());
    },
    stop() {
      active = false; generation++; cancelTimer();
      visibilityTarget?.removeEventListener('visibilitychange', onVisibility);
    },
    refreshNow: tick,
  };
}

// Automatic ticks join an existing request. Explicit refreshes after writes or
// host switches collapse into one follow-up so an older response cannot win.
export function createRefreshQueue(run) {
  let active = null, pending = null, stopped = false;
  return {
    request(options = {}) {
      if (stopped) return Promise.resolve();
      if (active) {
        if (!options.automatic) pending = options;
        return active;
      }
      active = (async () => {
        let next = options, result;
        do {
          pending = null;
          result = await run(next);
          next = pending;
        } while (next && !stopped);
        return result;
      })().finally(() => { active = null; });
      return active;
    },
    stop() { stopped = true; pending = null; },
  };
}
