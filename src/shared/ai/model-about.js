// What a service says about a model (user request 2026-12-30: ask the service
// which settings a model has, and offer those): how much it can hold and which
// depths of reasoning it takes. Field names from each service's documentation
// (2026-12-30). Many services list names only (OpenAI, MiniMax, StepFun …):
// then nothing is known, and the user chooses.
//
// → { context, output, levels, applies }, each only when known.
// `levels`: [] = it takes none. `applies`: the context without a choice, where
// that is not the model's own (Ollama: 0 = the program decides).
import { THINKING_LEVELS } from './thinking.js'

const size = (...values) => values.map(Number).find((value) => Number.isFinite(value) && value > 0) || 0
const NAMES = { none: 'off', false: 'off', off: 'off', disabled: 'off', true: 'on', on: 'on', enabled: 'on' }
const inOrder = (values) => {
  const levels = new Set(values.map((value) => NAMES[value] ?? String(value)))
  return THINKING_LEVELS.filter((level) => level && levels.has(level))
}
const STANDARD = ['off', 'low', 'medium', 'high', 'max']

function levelsOf(service, raw) {
  // Claude
  const { effort, thinking } = raw.capabilities && typeof raw.capabilities === 'object' && !Array.isArray(raw.capabilities) ? raw.capabilities : {}
  if (effort && typeof effort === 'object') {
    if (!effort.supported) return []
    return inOrder([...Object.keys(effort).filter((name) => effort[name]?.supported === true), ...(thinking?.types?.disabled?.supported ? ['off'] : [])])
  }
  // DeepSeek: off is not in its list, and is another field.
  if (Array.isArray(raw.effort?.supported_levels)) return raw.effort.supported_levels.length ? inOrder(['off', ...raw.effort.supported_levels]) : []
  // Mistral: null = unknown.
  if (Array.isArray(raw.reasoning_efforts)) return inOrder(raw.reasoning_efforts)
  if (raw.capabilities?.reasoning === false) return []
  // OpenRouter: null = every effort, no field = on and off only.
  if (service === 'openrouter') {
    if (!raw.reasoning) return Array.isArray(raw.supported_parameters) && !raw.supported_parameters.includes('reasoning') ? [] : undefined
    const { mandatory, supported_efforts: efforts } = raw.reasoning
    const all = Array.isArray(efforts) ? [...efforts, 'off'] : efforts === null ? STANDARD : ['off', 'on']
    const levels = inOrder(all).filter((level) => !(mandatory && level === 'off'))
    return levels.length === 1 && levels[0] === 'on' ? [] : levels
  }
  // Kimi, Gemini: whether, not how much.
  if (raw.supports_reasoning === false || raw.thinking === false) return []
  return undefined
}

const tidy = ({ context, output, levels, applies }) => ({
  ...(context ? { context } : {}), ...(output ? { output } : {}), ...(levels ? { levels } : {}), ...(applies !== undefined ? { applies } : {})
})

// One entry of a list of models.
export const aboutModel = (service, raw) => tidy({
  context: size(raw.max_input_tokens, raw.context_window, raw.context_length, raw.max_context_length, raw.max_model_len, raw.inputTokenLimit),
  output: size(raw.max_output_tokens, raw.outputTokenLimit, raw.top_provider?.max_completion_tokens, service === 'claude' ? raw.max_tokens : 0),
  levels: levelsOf(service, raw)
})

// Ollama's POST /api/show.
export function aboutOllama(raw) {
  const [, context] = Object.entries(raw.model_info || {}).find(([name]) => name.endsWith('.context_length')) || []
  const values = raw.thinking?.values
  const levels = Array.isArray(values) ? (values.length > 1 ? inOrder(values) : []) : Array.isArray(raw.capabilities) && !raw.capabilities.includes('thinking') ? [] : undefined
  return tidy({ context: size(context), levels, applies: size(/^num_ctx\s+(\d+)/m.exec(raw.parameters || '')?.[1]) })
}

// LM Studio's GET /api/v1/models: a loaded model holds what it was loaded with.
export function aboutLmStudio(list, model) {
  const raw = (Array.isArray(list?.models) ? list.models : []).find((item) => item.key === model || item.loaded_instances?.some((each) => each.id === model))
  if (!raw) return {}
  const loaded = raw.loaded_instances?.find((each) => each.id === model) || raw.loaded_instances?.[0]
  return tidy({ context: size(loaded?.config?.context_length, raw.max_context_length) })
}

// The depth that is sent: one the model does not have is as if none was chosen.
export const levelFor = (level, about) => (level && (!about?.levels || about.levels.includes(level)) ? level : '')
export const levelsFor = (about) => ['', ...(about?.levels || STANDARD)]

const K = 1024
const STEPS = [8, 16, 32, 64, 128, 256, 512, 1024].map((n) => n * K)
export const contextSize = (value) => (Number.isInteger(value) && value >= 1024 && value <= 100_000_000 ? value : 0)
// What can be chosen: less than the model holds, which is the default; all of
// it too where the default is another.
export const contextSteps = (about) => [0, ...STEPS.filter((step) => !about?.context || step < about.context || (about.applies !== undefined && step === about.context))]
// How much goes along at most; 0 = not known.
export const contextLimit = (chosen, about) => (contextSize(chosen) ? Math.min(chosen, about?.context || Infinity) : about?.applies ?? about?.context ?? 0)

export const tokenCount = (n) => (n >= 1_000_000 ? `${Math.floor(n / 100_000) / 10}M` : `${n % 1000 && n % K === 0 ? n / K : Math.round(n / 1000)}K`)
