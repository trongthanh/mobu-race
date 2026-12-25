// Long jobs in short turns, so the page keeps painting and answering clicks.
/** Let the browser paint and handle input before carrying on. */
export const breathe = (ms = 0) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Run a generator to its end, pausing whenever `budget` ms have been spent. */
export async function inSlices(steps, budget = 10) {
  let until = performance.now() + budget;
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
    if (performance.now() > until) { await breathe(); until = performance.now() + budget; }
  }
}
