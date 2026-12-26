import { parentPort, workerData } from 'node:worker_threads'
import { newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline } from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-singlefile-cjs-release-sync'

// No host callbacks or module loader. Only input strings and one JSON string
// cross the Wasm boundary. This worker is also terminated by a wall clock.
async function compute({ code, files }: { code: string; files: Record<string,string> }) {
  const engine = await newQuickJSWASMModuleFromVariant(variant)
  const runtime = engine.newRuntime()
  runtime.setMemoryLimit(48 * 1024 * 1024)
  runtime.setMaxStackSize(512 * 1024)
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 3000))
  try {
    const context = runtime.newContext()
    try {
      const source = 'JSON.stringify((function(files){"use strict";\n' + code +
        '\n})(JSON.parse(' + JSON.stringify(JSON.stringify(files)) + ')))'
      const reply = context.evalCode(source, 'workspace.js', { type: 'global' })
      if (reply.error) {
        // Do not dump arbitrary guest objects into the host.
        const message = context.getString(reply.error).slice(0, 320)
        reply.error.dispose()
        throw new Error(message || '计算失败')
      }
      try {
        if (context.typeof(reply.value) !== 'string') throw new Error('请返回 {result,files} 对象。')
        const output = context.getString(reply.value)
        if (output.length > 2_000_000) throw new Error('计算输出太大，请分批处理。')
        return output
      } finally { reply.value.dispose() }
    } finally { context.dispose() }
  } finally { runtime.dispose() }
}

void compute(workerData).then(
  json => parentPort!.postMessage({ json }),
  error => parentPort!.postMessage({ error: error instanceof Error ? error.message.slice(0, 360) : '执行失败' }),
)
