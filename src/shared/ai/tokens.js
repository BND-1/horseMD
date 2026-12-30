// Tokens of a text, without the model's own tokenizer (every service has
// another): a Chinese character is 0.6 – 1 token, other text 3 – 4 characters
// a token (DeepSeek's and OpenAI's documentation).
const WIDE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/g
const count = (text, wide, other) => {
  const n = (String(text).match(WIDE) || []).length
  return Math.ceil(n * wide + (String(text).length - n) * other)
}
// Rather too many: what is sent has to fit.
export const tokensOf = (text) => count(text, 1, 0.35)
// Surely not fewer: what cannot fit.
export const tokensAtLeast = (text) => count(text, 0.5, 0.2)

// The beginning of a text that fits, cut at a line's end when one is near.
export function cutToTokens(text, tokens) {
  if (tokensOf(text) <= tokens) return text
  let [low, high] = [0, text.length]
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (tokensOf(text.slice(0, mid)) <= tokens) low = mid
    else high = mid - 1
  }
  const line = text.lastIndexOf('\n', low)
  const at = line > low * 0.8 ? line : low
  return text.slice(0, /[\ud800-\udbff]/.test(text[at - 1] || '') ? at - 1 : at)
}

// Lines of a stream (one JSON value each).
export function lineReader() {
  let rest = ''
  return {
    push(text) { const lines = (rest + text).split('\n'); rest = lines.pop(); return lines.filter((line) => line.trim()) },
    end() { const last = rest; rest = ''; return last.trim() ? [last] : [] }
  }
}
