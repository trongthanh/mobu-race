// Pausing on a fake clock: nothing the race waits for may move while it is paused,
// and everything must carry on afterwards exactly where it stopped.
import assert from 'node:assert';
import { createGameLogic } from '../src/game-logic.js';

let now = 1e6, nextId = 1;
const jobs = new Map(), sent = [];
const add = (fn, ms, every) => { jobs.set(nextId, { fn, at: now + ms, every }); return nextId++; };
const peers = new Set();
const logic = createGameLogic({
  send: (peer, msg) => sent.push({ peer, ...msg, at: now }),
  broadcast: (msg) => sent.push({ ...msg, at: now }),
  addPeer: (p) => peers.add(p), removePeer: (p) => peers.delete(p),
  schedule: (fn, ms) => add(fn, ms), clearSchedule: (id) => jobs.delete(id),
  scheduleInterval: (fn, ms) => add(fn, ms, ms), clearScheduleInterval: (id) => jobs.delete(id),
  now: () => now, uuid: () => `u${nextId++}`,
});
function advance(ms) {
  const end = now + ms;
  for (;;) {
    const [id, job] = [...jobs].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at)[0] ?? [];
    if (!job) break;
    now = job.at;
    if (job.every) job.at += job.every; else jobs.delete(id);
    job.fn();
  }
  now = end;
}
const last = (type) => sent.findLast((m) => m.type === type);
const count = (type) => sent.filter((m) => m.type === type).length;
const host = {}, guest = {};
const say = (msg, peer = host) => logic.handleMessage(peer, msg);
const stage = () => logic.getState().state;

logic.connect(host); logic.connect(guest);
say({ type: 'setup', names: ['A', 'B', 'C'], timeSec: 10 });
say({ type: 'pause', paused: true }, guest);
assert.equal(count('paused'), 0, 'guests cannot pause');

// Creating and starting a race end a pause left over from the stage before.
say({ type: 'pause', paused: true }); say({ type: 'pause', paused: true });
assert.equal(count('paused'), 1, 'pausing twice is announced once');
say({ type: 'create' }); assert.equal(last('paused').paused, false);
say({ type: 'pause', paused: true });
say({ type: 'start' }); assert.equal(last('paused').paused, false);

// Countdown: held at 2, with 400 ms left before 1.
advance(1600); assert.equal(last('countdown').seconds, 2);
say({ type: 'pause', paused: true }); advance(60000);
assert.equal(last('countdown').seconds, 2); assert.equal(stage(), 'countdown');
say({ type: 'pause', paused: false });
advance(399); assert.equal(last('countdown').seconds, 2);
advance(1); assert.equal(last('countdown').seconds, 1);
advance(1000); assert.equal(stage(), 'racing');

// Race: two pauses; leaders stay quiet and a newcomer sees the frozen moment.
const start = last('race_start');
advance(3000); say({ type: 'pause', paused: true });
assert.equal(last('paused').elapsed, 3);
const leaders = count('leader'); advance(120000);
assert.equal(count('leader'), leaders); assert.equal(stage(), 'racing');
const late = {}; logic.connect(late);
const welcome = sent.findLast((m) => m.type === 'welcome');
assert.equal(welcome.paused, true); assert.equal(welcome.race.elapsed, 3);
say({ type: 'pause', paused: false });
advance(2000); say({ type: 'pause', paused: true }); assert.equal(last('paused').elapsed, 5);
advance(5000);
logic.disconnect(host); // the next host can let it run again
say({ type: 'pause', paused: false }, guest); assert.equal(last('paused').paused, false);
advance(20000); assert.equal(stage(), 'finished');
const lastFinish = Math.max(...Object.values(start.plan).map((k) => k.at(-1)[0]));
assert.ok(Math.abs(last('race_finish').at - start.at - 125000 - lastFinish * 1000 - 600) < 1, 'results are late by exactly the pauses');
assert.ok(last('race_finish').results.every((r) => r.finishTime !== null));

// A pause does not outlive the visitors.
say({ type: 'pause', paused: true }, guest);
logic.disconnect(guest); logic.disconnect(late);
const fresh = {}; logic.connect(fresh);
assert.equal(sent.findLast((m) => m.type === 'welcome').paused, false);
assert.equal(jobs.size, 0, 'no timers left behind');
console.log('pause-check PASS');
