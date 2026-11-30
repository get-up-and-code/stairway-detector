export async function register() {
  if(process.env.STAIRWAY_STORAGE!=='postgres'&&!process.env.VERCEL&&process.env.STAIRWAY_WORKERS!=='off'&&process.env.NEXT_RUNTIME==='nodejs'&&process.env.NEXT_PHASE!=='phase-production-build'&&!process.argv.includes('build')) {
    const {startForwardWorker}=await import('./lib/forward-monitor.mjs');
    startForwardWorker();
    const {startPaperWorker}=await import('./lib/paper-worker.mjs');
    startPaperWorker();
  }
}
