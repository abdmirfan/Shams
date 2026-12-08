/**
 * Time-sliced work on the UI thread, for jobs that need the live scene and
 * are too small to send to a worker but can grow past the 100 ms freeze
 * limit on big models (standing rule, docs/ladybug-parity.md section 11).
 *
 * Write the job as a generator that `yield`s every few thousand items:
 *   function* job(): Generator<void, Result> { for (...) { ...; if ((i & 1023) === 0) yield; } return result; }
 * runToEnd(job()) runs it in one go (tests, tools); runSliced(job()) runs it
 * in slices of about `budgetMs`, giving the browser a turn between slices.
 */
export function runToEnd<T>(gen: Generator<void, T>): T {
  for (;;) {
    const r = gen.next();
    if (r.done) return r.value;
  }
}

const yieldTask = () => new Promise<void>((res) => setTimeout(res, 0));

export async function runSliced<T>(gen: Generator<void, T>, opts: { budgetMs?: number; signal?: AbortSignal } = {}): Promise<T> {
  const budget = opts.budgetMs ?? 25;
  for (;;) {
    const t0 = performance.now();
    while (performance.now() - t0 < budget) {
      const r = gen.next();
      if (r.done) return r.value;
    }
    await yieldTask();
    if (opts.signal?.aborted) throw new DOMException("cancelled", "AbortError");
  }
}
