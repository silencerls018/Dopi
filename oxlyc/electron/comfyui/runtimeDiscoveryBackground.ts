import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { RuntimeDiscovery, RuntimeDiscoveryOptions } from './runtimeDiscovery';

// Filesystem/launcher inspection includes synchronous reads. Keep it off Electron's UI/main thread.
export function discoverRuntimesInBackground(settings: string, options: Pick<RuntimeDiscoveryOptions, 'home' | 'roots' | 'platformHints'> = {}): Promise<RuntimeDiscovery> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(`const {parentPort,workerData}=require('node:worker_threads');
      require(workerData.module).discoverRuntimes({...workerData.options,settings:workerData.settings})
        .then(value=>parentPort.postMessage(value)).catch(error=>{throw error});`,
    { eval: true, workerData: { module: path.join(__dirname, 'runtimeDiscovery.js'), settings, options } });
    let finished = false;
    const timer = setTimeout(() => { void worker.terminate(); finish(new Error('扫描超时，已保留已有环境；可直接添加安装目录')); }, 90_000);
    const finish = (error?: Error, value?: RuntimeDiscovery) => {
      if (finished) return; finished = true; clearTimeout(timer);
      if (error) reject(error); else resolve(value!);
    };
    worker.once('message', value => finish(undefined, value));
    worker.once('error', error => finish(error));
    worker.once('exit', () => { if (!finished) finish(new Error('环境扫描提前结束，已有环境记录未改动')); });
  });
}
