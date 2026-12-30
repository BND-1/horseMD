// What a model lets the user set: how hard it reasons and how much goes along
// (shared/ai/thinking.js, model-about.js). In the chat beside the model's
// name (a list each) and in a service's form (a select). Asked of the service
// when shown; where it says nothing about levels, the usual ones are there.
import { useEffect, useRef, useState } from 'react'
import { canSetThinking } from '../../../../shared/ai/thinking.js'
import { contextSteps, levelFor, levelsFor, tokenCount } from '../../../../shared/ai/model-about.js'

// What was told last, for the words on the closed menu's button.
const told = new Map()
const keyOf = ({ id, model }) => JSON.stringify([id, model])
export const lastAbout = (service) => told.get(keyOf(service)) || {}
export async function askAbout(draft) {
  const about = (await window.api.aiAbout(draft).catch(() => null))?.about || { failed: true }
  if (draft.id) told.set(keyOf(draft), about)
  return about
}
// Before a question goes: a slow list must not hold it up.
export const askAboutSoon = (draft, ms = 4000) => Promise.race([askAbout(draft), new Promise((done) => { setTimeout(() => done(lastAbout(draft)), ms) })])

// [what is known (null while it is asked), ask again]
export function useModelAbout(draft, active) {
  const mark = active && draft ? JSON.stringify([draft.id, draft.service, draft.baseUrl, draft.model]) : ''
  const [now, setNow] = useState({ mark: '', about: null })
  const [turn, setTurn] = useState(0)
  const latest = useRef(draft)
  latest.current = draft
  useEffect(() => {
    if (!mark) return undefined
    let alive = true
    askAbout({ ...latest.current, again: turn > 0 }).then((about) => { if (alive) setNow({ mark, about }) })
    return () => { alive = false }
  }, [mark, turn])
  return [now.mark === mark ? now.about : null, () => { setNow({ mark: '', about: null }); setTurn((n) => n + 1) }]
}

// → [{ name, label, value, text, options: [{ id, text, note }], hint, failed }]
export function modelSettings({ service, about, thinking = '', context = 0, t }) {
  const out = []
  const failed = Boolean(about?.failed)
  const add = (name, options, chosen, hint) => {
    const value = options.some(({ id }) => id === chosen) ? chosen : options[0].id
    out.push({ name, label: t(`${name === 'thinking' ? 'think' : name}.label`), value, text: options.find(({ id }) => id === value).text, options, hint, failed })
  }
  if (canSetThinking(service)) {
    const fixed = about?.levels?.length === 0
    add('thinking', fixed ? [{ id: '', text: t('think.fixed') }] : levelsFor(about).map((id) => ({ id, text: t(`think.${id || 'default'}`), note: id ? '' : t('think.own') })),
      levelFor(thinking, about),
      !about ? t('think.asking') : fixed ? t('think.none') : failed ? t('think.failed') : about.levels ? t('think.known') : t('think.unknown'))
  }
  const max = about?.context ? tokenCount(about.context) : ''
  const whole = service === 'ollama' ? t('context.byOllama') : max ? t('context.whole', { max }) : t('context.own')
  add('context', contextSteps(about).map((id) => ({ id, text: id ? tokenCount(id) : t('think.default'), note: id ? '' : whole })), context,
    service === 'ollama' ? t('context.ollama') : !about ? t('think.asking') : service === 'lmstudio' && max ? t('context.lmstudio') : max ? t('context.known') : failed ? t('context.failed') : t('context.unknown'))
  return out
}
