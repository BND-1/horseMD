// The texts HorseMD sends to AI and Agents for the user, and the user's own
// versions of them (Settings › 提示词, settings.aiPrompts; user request
// 2026-12-27). Only what differs from the ready-made text is kept, so those
// follow the language and later versions. Read live: useSharedPrefs sets them,
// menus, cards and the terminal ask when they need one.
export const PROMPT_MAX = 8000
export const NAME_MAX = 24
const OWN_MAX = 50

export const REWRITE_ACTIONS = ['polish', 'spoken', 'shorter', 'longer', 'fix', 'english', 'chinese']

const text = (value, max = PROMPT_MAX) => (typeof value === 'string' && value.trim() ? value.slice(0, max) : '')
function normalizeList(raw) {
  const changed = {}
  for (const [id, entry] of Object.entries(raw?.changed && typeof raw.changed === 'object' ? raw.changed : {})) {
    if (!/^[a-z]{1,24}$/.test(id) || !entry || typeof entry !== 'object') continue
    const item = { ...(text(entry.name, NAME_MAX) && { name: text(entry.name, NAME_MAX) }), ...(text(entry.prompt) && { prompt: text(entry.prompt) }), ...(entry.hidden === true && { hidden: true }) }
    if (Object.keys(item).length) changed[id] = item
  }
  const own = (Array.isArray(raw?.own) ? raw.own : [])
    .filter((item) => /^own-[\w-]{1,60}$/.test(item?.id || ''))
    .slice(0, OWN_MAX)
    .map((item) => ({ id: item.id, name: text(item.name, NAME_MAX), prompt: text(item.prompt), ...(item.hidden === true && { hidden: true }) }))
  return { changed, own }
}
export const normalizePrompts = (raw) => ({
  notes: text(raw?.notes), selection: text(raw?.selection), review: text(raw?.review), chatNotes: text(raw?.chatNotes), compact: text(raw?.compact),
  chatRules: text(raw?.chatRules), rewriteRules: text(raw?.rewriteRules),
  chat: normalizeList(raw?.chat), rewrite: normalizeList(raw?.rewrite)
})

let current = normalizePrompts(null)
export const setPrompts = (prompts) => { current = prompts || normalizePrompts(null) }
export const getPrompts = () => current

// What stands in braces in a text → what it is replaced by. Both languages'
// names work, whatever the interface is set to.
const TOKENS = { file: ['文件', 'file'], notes: ['批注', 'notes'], text: ['文字', 'text'], target: ['对象', 'target'], content: ['内容', 'content'] }

// In one pass: what is filled in is never searched for more. `must`: the part
// the text is about; a text that forgot it gets it at the end.
export function fillTemplate(template, values, must = '') {
  const names = new Map(Object.keys(values).flatMap((key) => TOKENS[key].map((name) => [name, key])))
  let used = false
  const filled = String(template).replace(/\{([^{}\s]{1,8})\}/g, (whole, name) => {
    const key = names.get(name.toLowerCase())
    if (!key) return whole
    used ||= key === must
    return values[key]
  })
  return must && !used ? `${filled.trimEnd()}\n${values[must]}` : filled
}

// A ready-made text as Settings shows it: its braces in the interface's language.
export const inLanguage = (template, t) => template.replace(/\{([a-z]+)\}/g, (whole, name) => (TOKENS[name] ? `{${t(`pr.token.${name}`)}}` : whole))

// t() with values that may hold `$` or braces themselves.
export const phrase = (t, key, values) => t(key).replace(/\{([a-z]+)\}/g, (whole, name) => (name in values ? values[name] : whole))

export const firstLine = (prompt) => prompt.trim().split('\n')[0]
export const isWhole = (item) => Boolean(item.name.trim() && item.prompt.trim())

// 右键 › AI 改写: the user's own first.
export function rewriteActions(t, { rewrite } = current) {
  return [
    ...rewrite.own.filter((item) => isWhole(item) && !item.hidden).map(({ id, name, prompt }) => ({ id, name: name.trim(), instruction: prompt.trim(), own: true })),
    ...REWRITE_ACTIONS.filter((id) => !rewrite.changed[id]?.hidden).map((id) => ({ id, name: rewrite.changed[id]?.name?.trim() || t(`rewrite.${id}`), instruction: rewrite.changed[id]?.prompt?.trim() || t(`rewrite.text.${id}`) }))
  ]
}

export const reviewPrompt = (markdown, t, template = current.review) => fillTemplate(template || t('pr.default.review'), { content: markdown }, 'content')
