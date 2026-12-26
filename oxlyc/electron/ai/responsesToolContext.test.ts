import { afterEach, expect, it, vi } from 'vitest'
import { ResponsesToolContext } from './responsesToolContext'

afterEach(() => vi.unstubAllGlobals())

it('keeps only the opaque context for calls retained in the current stateless turn', async () => {
  const call = { type: 'function_call', call_id: 'one' }
  const context = { type: 'reasoning', encrypted_content: 'opaque', summary: [] }
  const output = [{ ...context, summary: [{ text: 'ignore' }] }, call]
  const event = 'data: ' + JSON.stringify({ type: 'response.completed', response: { output } }) + '\r\n\r\n'
  const bodies: object[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)))
    if (bodies.length > 1) return new Response('ok')
    return new Response(new ReadableStream({ start(controller) {
      for (const piece of [event.slice(0, 7), event.slice(7, 38), event.slice(38)])
        controller.enqueue(new TextEncoder().encode(piece))
      controller.close()
    } }), { headers: { 'content-type': 'text/event-stream' } })
  })
  const first = new ResponsesToolContext()
  const request = (turn: ResponsesToolContext, input: object[]) =>
    turn.send('https://api.openai.com/v1/responses', {}, { input, store: false, stream: true, tools: [{}] })
  expect(await (await request(first, [])).text()).toBe(event)
  await request(first, [call])
  await request(new ResponsesToolContext(), [call])
  await request(first, [])
  await request(first, [call])
  expect(bodies).toMatchObject([{ input: [] }, { input: [context, call] }, { input: [call] }, { input: [] }, { input: [call] }])
  expect(JSON.stringify(bodies)).not.toContain('ignore')
})
