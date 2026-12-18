import { TimelineStore } from '../../src/engine/node/timeline.mjs';

const [sidecarDir, marker, rawCount] = process.argv.slice(2);
const count = Number(rawCount);
const store = new TimelineStore(sidecarDir);
const at = '2026-12-02T03:00:00.000Z';
const events = Array.from({ length: count }, (_, index) => ({
  at,
  kind: 'wrongbook',
  op: 'add',
  entryId: `${marker}-${index}`,
  lecture: 'l3',
  blockId: 'l3-ex-2',
  label: '例3.2',
  summary: `并发事件 ${marker}-${index}`,
  snapshot: { id: `${marker}-${index}` },
  source: 'service',
  revision: index + 1,
}));
const written = store.append(events);
if (process.env.MLP_NX01_DEBUG) console.log(JSON.stringify(written.map((event) => [event.id, event.entryId])));
if (process.env.MLP_NX01_DEBUG_READ) {
  console.log('READBACK', JSON.stringify(store.readEvents().events.map((event) => event.entryId)));
}
