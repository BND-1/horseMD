// Run `fn` right after the next frame is on its way to the screen: the frame
// callback runs before that frame is drawn, the message posted from it is the
// first thing after it. (Waiting for a second frame callback instead left the
// main thread idle for most of a frame.) `timeoutMs` is for callers that must
// go on in a window that gets no frames (covered, minimized). Returns a
// function that cancels it.
export function afterNextPaint(fn, { timeoutMs = 0 } = {}) {
  let done = false
  let timer = 0
  const cancel = () => {
    done = true
    cancelAnimationFrame(frame)
    clearTimeout(timer)
  }
  const run = () => {
    if (done) return
    cancel()
    fn()
  }
  const frame = requestAnimationFrame(() => {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => { channel.port1.close(); run() }
    channel.port2.postMessage(0)
  })
  if (timeoutMs) timer = setTimeout(run, timeoutMs)
  return cancel
}
