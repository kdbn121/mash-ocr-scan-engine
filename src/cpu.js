// How many processor cores does this program really get? Shared hosting often shows many cores but
// allows the time of only one. Too many threads then wait for each other and a scan takes far longer.
import os from 'node:os';
import { Worker } from 'node:worker_threads';

/** Keeps up to `max` threads busy for a moment and compares processor time with clock time. */
export async function realCores(max = 4, ms = 400) {
  const n = Math.min(max, os.availableParallelism());
  if (n < 2) return 1;
  const code = "const{parentPort:p,workerData:ms}=require('node:worker_threads');p.once('message',()=>{const e=performance.now()+ms;while(performance.now()<e);p.postMessage(1)});p.postMessage(0)";
  const ws = []; try {
    for (let i = 0; i < n; i++) ws.push(new Worker(code, { eval: true, workerData: ms }));
    const next = (w) => new Promise((ok, no) => { w.once('message', ok); w.once('error', no); });
    await Promise.all(ws.map(next));
    const cpu = process.cpuUsage(), t = performance.now(), done = Promise.all(ws.map(next)); ws.forEach((w) => w.postMessage(0)); await done;
    const used = process.cpuUsage(cpu); return Math.max(1, Math.min(n, Math.round((used.user + used.system) / 1000 / (performance.now() - t) - 0.2)));
  } catch { return 1; } finally { await Promise.all(ws.map((w) => w.terminate().catch(() => {}))); }
}
