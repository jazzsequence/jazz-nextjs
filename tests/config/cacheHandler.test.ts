import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { GcsCacheHandler } from '@pantheon-systems/nextjs-cache-handler'

// @ts-expect-error -- cacheHandler.mjs is plain ESM with no type declarations.
import { BoundedGcsCacheHandler, INIT_TIMEOUT_MS, observeInitDuration } from '../../cacheHandler.mjs'

/**
 * Covers the one thing this subclass still exists for: bounding the wait on init.
 *
 * On 2026-09-04 the live site stopped serving. Nothing in the suite touched the
 * cache handler, and nothing could have: next.config.ts gates it behind
 * NODE_ENV === production && PANTHEON_ENVIRONMENT, Playwright runs `next dev`,
 * and CACHE_BUCKET is unset locally. These tests do not close that gap — only a
 * production-representative environment can — but they pin the contracts so they
 * cannot regress silently.
 *
 * Methods are invoked via .call() on plain objects rather than real instances:
 * constructing GcsCacheHandler builds a GCS Storage client. That is safe because
 * each implementation touches only the fields stubbed here, and `super` binds
 * lexically to the class, so it still resolves through the prototype chain.
 */

describe('BoundedGcsCacheHandler — overrides only what upstream still leaves open', () => {
  // Written before the cleanup. @pantheon-systems/nextjs-cache-handler 0.12 to 0.14
  // took over what this subclass used to patch: tag-map writes are conditional and
  // shared across instances with exponential backoff and a maximum pending age;
  // route entries are stamped with the build that wrote them, and an entry from any
  // other build is a miss; a deploy records a cleanup job that deletes earlier
  // builds' entries in the background and prunes the tags map itself.
  //
  // Each override left behind is now actively wrong, not merely redundant. A
  // readCacheEntry() that mirrors the old body skips the build stamp, so it would
  // serve the previous build's pages; an invalidateRouteCache() that ignores its
  // `previous` argument cannot reach upstream's cleanup job; and a patched
  // doFlush() reads buffer fields upstream no longer has.
  //
  // Identity, not behaviour: any override, even one that calls super, is a place for
  // this to drift from upstream again. The only legitimate one is ensureInitialized().
  const inherited = [
    'get',
    'set',
    'readCacheEntry',
    'writeCacheEntry',
    'writeTagsMapping',
    'invalidateRouteCache',
    'revalidateTag',
    'onBuildCurrent',
    'onNewGeneration',
  ]

  it.each(inherited)('inherits %s from upstream unchanged', (name) => {
    expect(BoundedGcsCacheHandler.prototype[name]).toBe(GcsCacheHandler.prototype[name as keyof GcsCacheHandler])
  })

  it('overrides ensureInitialized, which is what the bound is for', () => {
    expect(BoundedGcsCacheHandler.prototype.ensureInitialized).not.toBe(GcsCacheHandler.prototype.ensureInitialized)
  })

  it.each(['widenTagsFlushInterval', 'hardenTagsFlush', 'pruneRouteKeysFromTagMap'])(
    'no longer defines %s, which patched structures upstream replaced',
    (name) => {
      expect(Object.prototype.hasOwnProperty.call(BoundedGcsCacheHandler.prototype, name)).toBe(false)
    }
  )
})

describe('fault injection — must be structurally impossible on live', () => {
  // Written before the implementation. CACHE_INIT_FAULT=hang replaces initPromise
  // with one that never settles. That is exactly right on a PR environment and
  // catastrophic on live: every instance would sit permanently past the bound with
  // page entries suppressed, so the whole site would render uncached for the life of
  // every process — an origin-load failure rather than the stale-asset one this used
  // to cause, and no less catastrophic.
  //
  // A console.warn is a notice, not a control. And the timing makes it worse: on
  // pr-109, ~30 minutes elapsed between setting the flag and seeing it take effect,
  // and clearing it had not confirmed at last check. That interval covers a rebuild
  // — a secret reaches a running app no other way — rather than anything propagating
  // on its own. A switch that is slow and unreliable to turn OFF must be prevented
  // from applying where it would hurt.
  it('is inert on live even when the flag is set', async () => {
    const { resolveInitFault } = await import('../../cacheHandler.mjs')
    expect(resolveInitFault({ PANTHEON_ENVIRONMENT: 'live', CACHE_INIT_FAULT: 'hang' })).toBe('')
  })

  it('activates on a non-live environment', async () => {
    const { resolveInitFault } = await import('../../cacheHandler.mjs')
    expect(resolveInitFault({ PANTHEON_ENVIRONMENT: 'pr-109', CACHE_INIT_FAULT: 'hang' })).toBe(
      'hang'
    )
  })

  it('is inert when the flag is unset', async () => {
    const { resolveInitFault } = await import('../../cacheHandler.mjs')
    expect(resolveInitFault({ PANTHEON_ENVIRONMENT: 'dev' })).toBe('')
  })

  it('fails safe when the environment is unknown', async () => {
    // An unset PANTHEON_ENVIRONMENT must not be treated as "not live" by accident;
    // it should still require an explicit non-live environment to arm.
    const { resolveInitFault } = await import('../../cacheHandler.mjs')
    expect(resolveInitFault({ CACHE_INIT_FAULT: 'hang' })).toBe('')
  })
})

describe('observeInitDuration() — what INIT_OBSERVED actually reports', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function lastInfo(): string {
    const calls = (console.warn as unknown as { mock: { calls: string[][] } }).mock.calls
    return calls[calls.length - 1][0]
  }

  it('logs at warn level, because Pantheon drops info-level output', async () => {
    // Regression guard for a bug that only appeared in production. This used
    // console.info, which passes every local test and emits nothing on Pantheon:
    // pr-109 showed zero INIT_OBSERVED lines and zero of upstream's own
    // log.info('Initializing cache handler'), while warn/error came through fine.
    // A measurement you cannot read is not a measurement.
    const initPromise = Promise.resolve()

    observeInitDuration(initPromise, Date.now(), () => 0)
    await initPromise
    await vi.advanceTimersByTimeAsync(0)

    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('INIT_OBSERVED'))
    expect(console.info).not.toHaveBeenCalled()
  })

  it('reports the REAL init duration, not the bound and not a request wait', async () => {
    // The bug this exists to prevent: with a 100ms bound against an init genuinely
    // taking 500ms, the old implementation reported durationMs=100 — exactly the
    // bound, and exactly the number you would then use to justify the bound.
    let settle: () => void
    const initPromise = new Promise<void>((resolve) => {
      settle = resolve
    })

    observeInitDuration(initPromise, Date.now(), () => 0)

    await vi.advanceTimersByTimeAsync(500)
    settle!()
    await initPromise

    expect(lastInfo()).toContain('durationMs=500')
  })

  it('fires even when no request ever waited on init', async () => {
    // The second failure mode: the old code returned early on timeout, so on a
    // low-traffic environment with a slow init — precisely a PR environment — it
    // logged nothing at all. The measurement must not depend on traffic.
    const initPromise = Promise.resolve()

    observeInitDuration(initPromise, Date.now(), () => 0)
    await initPromise
    await vi.advanceTimersByTimeAsync(0)

    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('INIT_OBSERVED'))
  })

  it('reports how many requests hit the bound while init was still running', async () => {
    let waiting = 0
    const initPromise = Promise.resolve()

    observeInitDuration(initPromise, Date.now(), () => waiting)
    waiting = 7
    await initPromise
    await vi.advanceTimersByTimeAsync(0)

    // Read at settle time, not capture time — otherwise it always reports zero.
    expect(lastInfo()).toContain('boundExceededWhileWaiting=7')
  })

  it('does nothing when there is no init promise', () => {
    observeInitDuration(null, Date.now(), () => 0)
    observeInitDuration(undefined, Date.now(), () => 0)

    expect(console.info).not.toHaveBeenCalled()
  })
})

describe('BoundedGcsCacheHandler.ensureInitialized() — blast-radius bound', () => {
  const ensureInitialized = BoundedGcsCacheHandler.prototype.ensureInitialized

  function makeCtx(initPromise: Promise<void> | null) {
    return { initPromise, boundExceededCount: 0, initOutcomeLogged: false }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('returns immediately when there is no init in flight', async () => {
    const ctx = makeCtx(null)

    await ensureInitialized.call(ctx)

    // No timer armed on the hot path — one per cache read would leak handles.
    expect(vi.getTimerCount()).toBe(0)
  })

  it('resolves as soon as init settles, without waiting for the bound', async () => {
    const ctx = makeCtx(Promise.resolve())

    // No timer advance: if this needed the bound to elapse, it would hang here.
    await ensureInitialized.call(ctx)

    expect(ctx.initPromise).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not report init duration from the request path', async () => {
    // Regression guard. This used to log INIT_OBSERVED from inside here, timing
    // from when a REQUEST started waiting — so it reported the wait, not the init,
    // and converged on the bound. Measuring the thing you calibrate against with a
    // number derived from that same thing is circular. It belongs on the promise.
    const ctx = makeCtx(Promise.resolve())

    await ensureInitialized.call(ctx)

    expect(console.warn).not.toHaveBeenCalledWith(expect.stringContaining('INIT_OBSERVED'))
  })

  it('gives up at the bound when init never settles, and says so', async () => {
    // The outage shape: init awaiting GCS that is not answering.
    const ctx = makeCtx(new Promise<void>(() => {}))
    let settled = false

    const pending = ensureInitialized.call(ctx).then(() => {
      settled = true
    })

    await vi.advanceTimersByTimeAsync(INIT_TIMEOUT_MS - 1)
    expect(settled).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    await pending

    expect(settled).toBe(true)
    expect(ctx.boundExceededCount).toBe(1)
    // Without this line firing in production we would have no idea the bound had
    // ever engaged — the blind spot that made the original failure invisible.
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('INIT_BOUND_EXCEEDED'))
  })

  it('makes every request pay the bound while init is still pending', async () => {
    // Pinning a limitation, not a feature. Promise.race does not cancel the loser,
    // and the inherited implementation only nulls initPromise after ITS await
    // resolves — which never happens here. So this is not "2s once, then fine".
    const ctx = makeCtx(new Promise<void>(() => {}))

    const first = ensureInitialized.call(ctx)
    await vi.advanceTimersByTimeAsync(INIT_TIMEOUT_MS)
    await first

    expect(ctx.initPromise).not.toBeNull()

    let secondSettled = false
    const second = ensureInitialized.call(ctx).then(() => {
      secondSettled = true
    })

    await vi.advanceTimersByTimeAsync(INIT_TIMEOUT_MS - 1)
    expect(secondSettled).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    await second

    expect(secondSettled).toBe(true)
    expect(ctx.boundExceededCount).toBe(2)
  })

  it('throttles the bound-exceeded warning instead of logging per request', async () => {
    // Every request pays the bound while init is pending, so an unthrottled log
    // would emit once per request and bury the signal it exists to provide.
    const ctx = makeCtx(new Promise<void>(() => {}))

    for (let i = 0; i < 5; i += 1) {
      const p = ensureInitialized.call(ctx)
      await vi.advanceTimersByTimeAsync(INIT_TIMEOUT_MS)
      await p
    }

    expect(ctx.boundExceededCount).toBe(5)
    expect(console.warn).toHaveBeenCalledTimes(1)
  })

  it('recovers: once init settles, later calls are immediate', async () => {
    // The half the docblock leans on. After a timeout the init promise is still
    // pending; when it eventually settles, initPromise must clear so requests stop
    // paying the bound. Without this the "degraded, not broken" claim is unproven.
    let release: () => void
    const ctx = makeCtx(
      new Promise<void>((resolve) => {
        release = resolve
      })
    )

    const first = ensureInitialized.call(ctx)
    await vi.advanceTimersByTimeAsync(INIT_TIMEOUT_MS)
    await first
    expect(ctx.boundExceededCount).toBe(1)

    release!()
    await ensureInitialized.call(ctx)

    expect(ctx.initPromise).toBeNull()
    expect(ctx.boundExceededCount).toBe(1)

    // And a subsequent call short-circuits without arming a timer at all.
    await ensureInitialized.call(ctx)
    expect(vi.getTimerCount()).toBe(0)
  })
})
