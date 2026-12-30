// The `/` commands of AI 对话: ready-made requests about the document or the
// selection, and what the panel itself can do. Their names, one-line
// descriptions and texts are in service-strings.js (chat.cmd.*).
// The user's own and changed ones: prompts.js.
// `keys`: English and pinyin, so a command is found while an IME is off.
import { fillTemplate, firstLine, getPrompts, isWhole } from './prompts.js'

export const CHAT_COMMANDS = [
  { id: 'summary', icon: 'file', group: 'read', keys: 'summary zongjie zj' },
  { id: 'outline', icon: 'outline', group: 'read', keys: 'outline dagang dg' },
  { id: 'unclear', icon: 'search', group: 'read', keys: 'review problems zhaowenti zwt' },
  { id: 'explain', icon: 'info', group: 'read', keys: 'explain jieshi js' },
  { id: 'titles', icon: 'heading', group: 'write', keys: 'titles biaoti bt' },
  { id: 'continue', icon: 'arrow-down', group: 'write', keys: 'continue xuxie xx' },
  { id: 'polish', icon: 'sparkle', group: 'write', keys: 'polish runse rs' },
  { id: 'shorter', icon: 'collapse', group: 'write', keys: 'shorten suoduan sd' },
  { id: 'longer', icon: 'expand', group: 'write', keys: 'expand kuoxie kx' },
  { id: 'spoken', icon: 'message', group: 'write', keys: 'spoken kouyu ky' },
  { id: 'fix', icon: 'check', group: 'write', keys: 'fix typos gaicuo gc' },
  { id: 'translate', icon: 'globe', group: 'write', keys: 'translate fanyi fy' },
  { id: 'table', icon: 'columns', group: 'write', keys: 'table biaoge bg' },
  { id: 'new', icon: 'compose', group: 'panel', run: true, keys: 'new clear xinduihua xdh qingkong' },
  { id: 'compact', icon: 'collapse', group: 'panel', run: true, needsAnswer: true, keys: '压缩 compress yasuo ys' },
  { id: 'history', icon: 'history', group: 'panel', run: true, keys: 'history lishi ls' },
  { id: 'model', icon: 'command', group: 'panel', run: true, keys: 'model moxing mx' },
  { id: 'copy', icon: 'copy', group: 'panel', run: true, needsAnswer: true, keys: 'copy fuzhi fz' },
  { id: 'insert', icon: 'file-input', group: 'panel', run: true, needsAnswer: true, keys: 'insert charu cr' },
  { id: 'retry', icon: 'refresh', group: 'panel', run: true, needsAnswer: true, keys: 'retry chongshi cs' },
  { id: 'settings', icon: 'settings', group: 'panel', run: true, keys: 'settings shezhi sz' }
]

// What a command is about, in words. `selection`, `attached`: what goes along.
const targetOf = (t, { selection = false, attached = false }) => t(selection ? 'chat.cmdSelection' : attached ? 'chat.cmdAttached' : 'chat.cmdDocument')

// What is offered now: { …, name, desc, prompt }, the user's own first.
export function chatCommands(t, about = {}, { chat } = getPrompts()) {
  const described = (prompt) => fillTemplate(firstLine(prompt), { target: targetOf(t, about) })
  return [
    ...chat.own.filter((item) => isWhole(item) && !item.hidden).map(({ id, name, prompt }) => ({ id, icon: 'bulb', group: 'own', own: true, keys: '', name: name.trim(), desc: described(prompt), prompt })),
    ...CHAT_COMMANDS.filter((command) => !chat.changed[command.id]?.hidden).map((command) => {
      const mine = chat.changed[command.id] || {}
      return {
        ...command,
        name: mine.name || t(`chat.cmd.${command.id}`),
        desc: mine.prompt ? described(mine.prompt) : t(`chat.cmdDesc.${command.id}`),
        ...(command.run ? {} : { prompt: mine.prompt || t(`chat.cmdText.${command.id}`) })
      }
    })
  ]
}

const namesOf = (command) => (command.own ? [command.name.toLowerCase()] : [command.name.toLowerCase(), command.id, ...command.keys.split(' ')])

// What stands in the field → the commands to offer; null: not a command being
// typed ("/总结 只要三点" is complete, "a/b" is text). A Chinese IME types 、
// for that key, and pinyin with ' between syllables while it composes.
export function matchCommands(draft, t, { answered = true, ...about } = {}) {
  const typed = /^[/／、](\S*)$/.exec(draft)
  if (!typed) return null
  const query = typed[1].toLowerCase().replace(/['’]/g, '')
  const rank = (command) => {
    const names = namesOf(command)
    if (!query || names.some((name) => name.startsWith(query))) return 0
    return names.some((name) => name.includes(query)) ? 1 : -1
  }
  return chatCommands(t, about)
    .filter((command) => answered || !command.needsAnswer)
    .map((command) => ({ command, at: rank(command) }))
    .filter((item) => item.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((item) => item.command)
}

// "/翻译 日语" → { command, extra: '日语' }, or null.
export function parseCommand(draft, t) {
  const typed = /^[/／、](\S+)(?:\s+([^]*))?$/.exec(draft.trim())
  if (!typed) return null
  const name = typed[1].toLowerCase()
  const command = chatCommands(t).find((item) => namesOf(item).slice(0, 3).includes(name))
  return command ? { command, extra: (typed[2] || '').trim() } : null
}

// The request that goes out: about the selection when it is sent along, else
// about the document, else about the attached files.
export function commandPrompt(command, extra, t, { selection, attached = false }) {
  const prompt = fillTemplate(command.prompt.trim(), { target: targetOf(t, { selection, attached }) })
  return extra ? `${prompt}\n${t('chat.cmdExtra', { extra })}` : prompt
}
