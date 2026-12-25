// The time everything in the scene lives by. Pausing stops it; the camera, the
// interface and performance budgets run on real time and carry on.
import { createPausableClock } from '../pause-clock.js';

export const sceneClock = createPausableClock({
  now: () => performance.now(),
  schedule: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id),
});
