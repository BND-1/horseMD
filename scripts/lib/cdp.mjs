export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function connectCdp({
  port = Number(process.env.CDP_PORT || 9222),
  attempts = 40,
  intervalMs = 250,
  // Which page target (several windows): default the first page.
  match = () => true
} = {}) {
  const base = `http://127.0.0.1:${port}`
  let targets = []
  for (let i = 0; i < attempts; i += 1) {
    try {
      targets = await (await fetch(`${base}/json/list`)).json()
      if (targets.some((target) => target.type === 'page' && match(target))) break
    } catch {}
    await sleep(intervalMs)
  }

  const page = targets.find((target) => target.type === 'page' && match(target))
  if (!page) throw new Error(`No Electron page found on CDP port ${port}`)

  const ws = new WebSocket(page.webSocketDebuggerUrl)
  const pending = new Map()
  let id = 0
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    // The page's process died: nothing that waits for it is ever answered
    // (the nightly run of 2026-12-20 stood still for 13 hours).
    if (message.method === 'Inspector.targetCrashed') {
      for (const { reject, what } of pending.values()) reject(new Error(`The page crashed while running ${what}`))
      pending.clear()
      return
    }
    if (!message.id || !pending.has(message.id)) return
    const request = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) {
      request.reject(new Error(`CDP ${message.error.code}: ${message.error.message}`))
      return
    }
    request.resolve(message)
  })
  ws.addEventListener('close', () => {
    // What was still waiting: a window that closes before it answers.
    for (const { reject, what } of pending.values()) reject(new Error(`CDP connection closed while waiting for ${what}`))
    pending.clear()
  })
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const callId = ++id
    pending.set(callId, { resolve, reject, what: `${method} ${String(params.expression || '').slice(0, 200)}` })
    ws.send(JSON.stringify({ id: callId, method, params }))
  })
  await send('Inspector.enable')
  const evaluate = async (expression) => {
    const response = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    })
    if (response.result?.exceptionDetails) {
      throw new Error(response.result.exceptionDetails.exception?.description ||
        response.result.exceptionDetails.text || 'CDP evaluation failed')
    }
    return response.result?.result?.value
  }

  return { ws, send, evaluate }
}
