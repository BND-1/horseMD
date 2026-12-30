// How deep a model thinks before it answers (user request 2026-12-30). One
// choice for the user; every service has its own words for it, taken from its
// documentation (2026-12-30). What a model does not take differs from model to
// model, and answers with an error at once: so there is a list of bodies to
// try, the exact one first (ai-service.js), and the last resort is the model's
// own way.
export const THINKING_LEVELS = Object.freeze(['', 'off', 'on', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
export const thinkingLevel = (value) => (THINKING_LEVELS.includes(value) ? value : '')

const EFFORTS = { on: ['medium', 'high'], minimal: ['minimal', 'low'], low: ['low'], medium: ['medium', 'high'], high: ['high'], xhigh: ['xhigh', 'max', 'high'], max: ['max', 'xhigh', 'high'] }
const effort = (value) => ({ reasoning_effort: value })
// `least`: not off, but as little as the model can.
const least = (body) => ({ body, least: true })
const exact = (body) => ({ body })

// OpenAI's own field, which most services take.
const byEffort = (efforts) => (level) => (level === 'off'
  ? [exact(effort('none')), least(effort('minimal')), least(effort('low'))]
  : efforts[level].map((value) => exact(effort(value))))

// `thinking: { type }` beside it. Older models have only the switch, newer ones only the effort.
const bySwitch = (efforts) => (level) => (level === 'off'
  ? [exact({ thinking: { type: 'disabled' } }), exact(effort('none')), least(effort('low'))]
  : [
      ...(level === 'on' ? [exact({ thinking: { type: 'enabled' } })] : []),
      ...efforts[level].flatMap((value) => [exact({ thinking: { type: 'enabled' }, ...effort(value) }), exact(effort(value))]),
      exact({ thinking: { type: 'enabled' } })
    ])

// `enable_thinking` with a number of tokens; no number = as many as the model may.
const BUDGET = { minimal: 1024, low: 1024, medium: 4096, high: 16384 }
const byBudget = (max) => (efforts) => (level) => (level === 'off'
  ? [exact({ enable_thinking: false }), exact(effort('none')), least(effort('low'))]
  : [
      exact({ enable_thinking: true, ...(BUDGET[level] ? { thinking_budget: BUDGET[level] } : max && level !== 'on' ? { thinking_budget: max } : {}) }),
      ...efforts[level].map((value) => exact(effort(value))),
      exact({ enable_thinking: true })
    ])

const openRouter = (efforts) => (level) => (level === 'off'
  ? [exact({ reasoning: { effort: 'none' } }), least({ reasoning: { effort: 'low' } })]
  : level === 'on' ? [exact({ reasoning: { enabled: true } })] : efforts[level].map((value) => exact({ reasoning: { effort: value } })))

// Claude: the effort, with its thoughts as a summary. Models from before
// adaptive thinking take neither.
const claude = (efforts) => (level) => (level === 'off'
  ? [exact({ thinking: { type: 'disabled' } }), least({ output_config: { effort: 'low' } })]
  : efforts[level].filter((value) => value !== 'minimal').flatMap((value) => [
      exact({ thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: value } }),
      exact({ output_config: { effort: value } })
    ]))

// Ollama's own address (main/ai/ai-service.js, a context length was chosen).
const ollamaOwn = (level) => (level === 'off' ? [exact({ think: false })] : level === 'on' ? [exact({ think: true })] : [exact({ think: level }), exact({ think: true })])

const NO_MEDIUM = { ...EFFORTS, medium: ['high'] }
const TO_HIGH = { ...EFFORTS, xhigh: ['high'], max: ['high'] }
const BY_SERVICE = {
  deepseek: [bySwitch, NO_MEDIUM],
  kimi: [bySwitch],
  zhipu: [bySwitch, NO_MEDIUM],
  doubao: [bySwitch],
  hunyuan: [bySwitch, TO_HIGH],
  minimax: [bySwitch],
  qwen: [byBudget()],
  qianfan: [byBudget()],
  siliconflow: [byBudget(32768)],
  openrouter: [openRouter],
  claude: [claude],
  // An effort it does not know is passed over without a word.
  ollama: [byEffort, TO_HIGH]
}
// LM Studio's OpenAI address takes no such setting.
const NONE = new Set(['lmstudio'])
export const canSetThinking = (service) => Boolean(service) && !NONE.has(service)

// → [{ body, least? }]: what to add to the request, best first; [] for the
// model's own way. `known`: the service named this level for the model.
export function thinkingBodies(service, level, { known = false, own = false } = {}) {
  if (!thinkingLevel(level) || !canSetThinking(service)) return []
  const [words, efforts] = BY_SERVICE[service] || [byEffort]
  const seen = new Set()
  return (own ? ollamaOwn(level) : words(known ? EFFORTS : efforts || EFFORTS)(level)).filter(({ body }) => {
    const key = JSON.stringify(body)
    return !seen.has(key) && seen.add(key)
  })
}
