import { createServer } from 'node:http'

/** Stands in for api.anthropic.com. `answer(body)` returns the content blocks and may wait. */
export async function fakeClaude(key, answer) {
  const requests = []
  const server = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    if (req.headers.authorization !== `Bearer ${key}`) {
      res.writeHead(401, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid key' } }))
    }
    const body = JSON.parse(text)
    requests.push({ body, beta: req.headers['anthropic-beta'] })
    const content = await answer(body)
    if (res.destroyed) return
    const stop_reason = content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'
    const usage = { input_tokens: 1, output_tokens: 1 }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    send({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage } })
    for (const [index, block] of content.entries()) {
      const [start, delta] = {
        text: () => [{ type: 'text', text: '' }, { type: 'text_delta', text: block.text }],
        thinking: () => [{ type: 'thinking', thinking: '', signature: '' }, { type: 'signature_delta', signature: block.signature }],
        tool_use: () => [{ ...block, input: {} }, { type: 'input_json_delta', partial_json: JSON.stringify(block.input) }],
      }[block.type]()
      send({ type: 'content_block_start', index, content_block: start })
      send({ type: 'content_block_delta', index, delta })
      send({ type: 'content_block_stop', index })
    }
    send({ type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage })
    send({ type: 'message_stop' })
    res.end()
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close() }
}
