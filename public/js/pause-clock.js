// A clock that can be stopped, with timers that stop along with it. Shared by the
// browser and, through src/game-logic.js, by both servers.

/** @param now current time in ms  @param schedule setTimeout  @param clear clearTimeout */
export function createPausableClock({ now, schedule, clear }) {
  let lost = 0, stoppedAt = null; // ms spent paused; when the current pause began
  const jobs = new Set();
  const time = () => (stoppedAt ?? now()) - lost;
  const arm = (job) => {
    job.timer = schedule(() => { jobs.delete(job); job.fn(); }, Math.max(0, job.due - time()));
  };
  return {
    now: time,
    get paused() { return stoppedAt !== null; },
    /** setTimeout on this clock. Returns a handle for cancel(). */
    after(fn, ms) {
      const job = { fn, due: time() + ms, timer: null };
      jobs.add(job);
      if (stoppedAt === null) arm(job);
      return job;
    },
    cancel(job) {
      if (jobs.delete(job) && job.timer !== null) clear(job.timer);
    },
    pause() {
      if (stoppedAt !== null) return;
      stoppedAt = now();
      for (const job of jobs) { clear(job.timer); job.timer = null; }
    },
    resume() {
      if (stoppedAt === null) return;
      lost += now() - stoppedAt; stoppedAt = null;
      for (const job of jobs) arm(job);
    },
  };
}
