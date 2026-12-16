import { GcsCacheHandler, FileCacheHandler } from '@pantheon-systems/nextjs-cache-handler'

// How long a request waits for init before it is served without it.
//
// 2000ms was measured on 0.11.0, not guessed: from 1265 INIT_OBSERVED samples on a
// Pantheon environment, p50=166 p90=427 p95=551 p99=825 max=1111, and none exceeded
// 2000ms. Those samples predate 0.14.x and are not evidence about it — re-measure by
// reading INIT_OBSERVED from the runtime log after the upgrade reaches a busy
// environment, and do not lower the bound below ~1200ms without doing so.
//
// WHY A BOUND AT ALL. Upstream awaits init on every get()/set() (base.js
// ensureInitialized), and init's GCS reads (build-meta.json) have no timeout. When
// they hang the site stops serving instead of serving uncached.
//
// WHAT THE BOUND NO LONGER RISKS. Past the bound, get() reads entries before init has
// finished checking the build. That used to serve the PREVIOUS build's pages, whose
// /_next/static/<buildId>/ assets no longer exist — the unstyled-page outages of
// 2026-09-04 and 2026-09-09 — so this subclass discarded route entries while init was
// pending. Upstream now stamps every route entry with the build that wrote it and
// treats an entry from any other build as a miss, independent of init, so giving up
// early costs latency and nothing else.
//
// A deploy's init still waits on a full CDN purge (bounded upstream at 10s) before it
// records the build, so on a deploy it can run past this bound. Requests then pay the
// bound once each and carry on; INIT_BOUND_EXCEEDED during the deploy minute is
// expected and means exactly that. Watch it on the first deploy to a busy environment.
//
// Overridable per environment via CACHE_INIT_TIMEOUT_MS, which saves a code change but
// not a build: the read happens at module load, and a --scope=web value belongs to the
// deployed build's environment, so only a rebuild applies a new one. No Terminus
// command acts on a running process — the log commands read but cannot change it.
// See DEPLOYMENT.md.
const INIT_TIMEOUT_MS = Number(process.env.CACHE_INIT_TIMEOUT_MS) || 2000

/**
 * Await `promise`, giving up after `ms`. Resolves true if the bound won.
 *
 * @param {Promise<unknown>} promise Promise to await.
 * @param {number} ms Bound in milliseconds.
 * @returns {Promise<boolean>} True when the bound elapsed first.
 */
async function raceAgainstBound(promise, ms) {
  let timer
  let timedOut = false
  try {
    await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(() => {
          timedOut = true
          resolve()
        }, ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
  return timedOut
}

/**
 * CACHE_INIT_FAULT=hang makes init never settle, so an environment can demonstrate
 * the bound instead of waiting for GCS to fail.
 *
 * ALLOWLISTED, not blocklisted, and that asymmetry is the whole point. A hung init
 * on live would leave every instance permanently past the bound, so every request
 * would pay it for the life of every process. A console.warn is a notice, not a
 * control.
 *
 * Arming requires an explicitly non-live PANTHEON_ENVIRONMENT, so an unset or
 * unrecognised environment stays inert rather than being treated as "not live".
 * Observed on pr-109: ~30 minutes elapsed between setting the flag and seeing it take
 * effect, and clearing it had not confirmed at last check. That elapsed time is not
 * evidence of anything propagating on its own — a secret reaches a running app only
 * through a rebuild (see DEPLOYMENT.md, "Tunable without a code change"), so the
 * interval covers whatever rebuild occurred. What matters here is only that the
 * switch is slow and unreliable to turn OFF, so it must be structurally prevented
 * from applying where it would do damage.
 */
function resolveInitFault(env = process.env) {
  const requested = env.CACHE_INIT_FAULT || ''
  if (!requested) {
    return ''
  }
  const environment = env.PANTHEON_ENVIRONMENT || ''
  if (!environment || environment === 'live') {
    return ''
  }
  return requested
}

const INIT_FAULT = resolveInitFault()

/**
 * Report real wall-clock init duration, once.
 *
 * Must be anchored to the promise, not to a request. Timing from inside
 * ensureInitialized() measures how long one REQUEST waited, which converges on
 * INIT_TIMEOUT_MS — the number you would then calibrate the bound from. It also
 * never fires when the request times out, which is the case that matters most.
 */
function observeInitDuration(initPromise, startedAt, getWaitCount) {
  if (!initPromise) {
    return
  }
  // Side-effect only: do not reassign this.initPromise. The fast path depends on
  // super nulling that exact object. Never rejects — super wraps it in .catch().
  //
  // console.warn, not console.info: Pantheon's runtime log drops info-level output.
  // Verified on pr-109 — zero INIT_OBSERVED lines, and zero of upstream's own
  // log.info('Initializing cache handler'), while 117 warn/error lines came through.
  // An unreadable measurement is the same as no measurement.
  initPromise.then(() => {
    console.warn(
      `[BoundedGcsCacheHandler] INIT_OBSERVED durationMs=${Date.now() - startedAt} ` +
        `bound=${INIT_TIMEOUT_MS}ms boundExceededWhileWaiting=${getWaitCount()}`
    )
  })
}

/**
 * GcsCacheHandler that bounds the wait on initialise. Nothing else.
 *
 * Everything this class used to patch is upstream's now (0.12 to 0.14): tag-map
 * writes are conditional, shared across instances, and back off with a maximum
 * pending age; route entries are stamped with their build; a deploy's cleanup of
 * earlier builds and of the tags map runs in the background under its own lock.
 * Overriding any of that again would bypass upstream's own guarantees — a mirrored
 * readCacheEntry() would skip the build stamp — so tests pin that every method but
 * ensureInitialized() is inherited unchanged.
 *
 * One known loss against the old subclass: upstream's readCacheEntry() still ends in
 * a bare `catch { return null }`, so a failing GCS read is indistinguishable from a
 * miss, and it cannot be made visible from here without copying the build-stamp check
 * that upstream does not export.
 */
class BoundedGcsCacheHandler extends GcsCacheHandler {
  constructor(...args) {
    super(...args)

    this.boundExceededCount = 0

    // Captured before the fault swap below, so this times the real init.
    observeInitDuration(this.initPromise, Date.now(), () => this.boundExceededCount)

    if (INIT_FAULT === 'hang') {
      console.warn(
        '[BoundedGcsCacheHandler] FAULT INJECTION ACTIVE (CACHE_INIT_FAULT=hang): ' +
          'init will never settle. This is a deliberate test of the timeout bound. ' +
          'Unset CACHE_INIT_FAULT for normal operation.'
      )
      this.initPromise = new Promise(() => {})
    }
  }

  /**
   * Bound the wait on init.
   *
   * Two things this does NOT do. Promise.race does not cancel the loser and super
   * only nulls initPromise after its own await resolves, so while init is pending
   * EVERY request pays the full bound, not just the first. And past the bound the
   * request is served without init having finished the build check, which is safe
   * only because upstream's route entries carry their build (see the bound's
   * comment above).
   *
   * INIT_BOUND_EXCEEDED is the signal that the bound fired at all.
   */
  async ensureInitialized() {
    if (!this.initPromise) {
      return
    }

    // Invoked exactly once: it is awaited by the race, never raced a second time.
    const timedOut = await raceAgainstBound(super.ensureInitialized(), INIT_TIMEOUT_MS)

    if (timedOut) {
      this.boundExceededCount += 1
      // Throttled: every request pays the bound while init is pending, so one line
      // per request would bury the signal.
      const n = this.boundExceededCount
      if (n === 1 || n === 10 || n === 100 || n % 1000 === 0) {
        console.warn(
          `[BoundedGcsCacheHandler] INIT_BOUND_EXCEEDED count=${n} bound=${INIT_TIMEOUT_MS}ms — ` +
            'serving without completed init. Route entries from other builds still miss ' +
            '(upstream stamps them), so expect render latency, not stale assets.'
        )
      }
    }
  }
}

// Mirrors upstream shouldUseGcs('auto'). Inlined because createCacheHandler()
// returns the unbounded GcsCacheHandler; will not track upstream changes.
const CacheHandler = process.env.CACHE_BUCKET ? BoundedGcsCacheHandler : FileCacheHandler

export { resolveInitFault, BoundedGcsCacheHandler, INIT_TIMEOUT_MS, INIT_FAULT, observeInitDuration }
export default CacheHandler
