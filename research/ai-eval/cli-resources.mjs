import { availableParallelism } from 'node:os';
import { readFileSync } from 'node:fs';

function limit(path) {
  try { return readFileSync(path, 'utf8').trim(); }
  catch { return null; }
}
process.on('exit', () => {
  process.stderr.write(`REMIEL_BENCH ${JSON.stringify({
    peak_rss_bytes: process.resourceUsage().maxRSS * 1024,
    available_parallelism: availableParallelism(),
    cgroup_cpu_max: limit('/sys/fs/cgroup/cpu.max'),
    cgroup_memory_max: limit('/sys/fs/cgroup/memory.max'),
  })}\n`);
});
