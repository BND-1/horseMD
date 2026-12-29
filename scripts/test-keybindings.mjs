import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { COMMAND_CATEGORIES, COMMAND_DEFINITIONS, getCommandHandler, resolveCommandId } from '../src/renderer/src/lib/commands/command-definitions.js'
import { DEFAULT_MENU_ACCELERATORS, defaultMenuAcceleratorFor, menuAcceleratorFor, normalizeMenuKeybindingPayload } from '../src/main/menu-keybindings.js'
import { assertValidCommandDefinitions, validateCommandDefinitions } from '../src/renderer/src/lib/commands/command-registry.js'
import { buildElectronAcceleratorPayload, buildGlobalAcceleratorPayload } from '../src/renderer/src/lib/commands/electron-accelerators.js'
import { findKeybindingConflicts } from '../src/renderer/src/lib/commands/keybinding-conflicts.js'
import { getReservedKeybindingReason, isAlwaysReservedKeybinding, isReservedKeybinding } from '../src/renderer/src/lib/commands/keybinding-reserved.js'
import { getCommandShortcut, labelWithShortcut } from '../src/renderer/src/lib/commands/shortcut-labels.js'
import {
  eventToKeybinding,
  keybindingMatchesEvent,
  keybindingToDisplay,
  keybindingToElectronAccelerator,
  normalizeKeybinding,
  resolveMod
} from '../src/renderer/src/lib/commands/keybinding-normalize.js'
import {
  getEffectiveKeybindingMap,
  loadKeybindingState,
  normalizeKeybindingOverrides,
  saveKeybindingState,
  setCommandKeybindings
} from '../src/renderer/src/lib/commands/keybinding-store.js'
import {
  SETTINGS_BACKGROUND_HANDLERS,
  shouldBlockForSettings
} from '../src/renderer/src/lib/menuHandlers.js'

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key) => data.has(key) ? data.get(key) : null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    dump: () => Object.fromEntries(data)
  }
}

const i18nSource = ['i18n.jsx', 'lib/assistant/strings.js'].map((file) => readFileSync(new URL(`../src/renderer/src/${file}`, import.meta.url), 'utf8')).join('\n')
const i18nKeyCount = (key) => (i18nSource.match(new RegExp(`'${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'`, 'g')) || []).length

assert.equal(normalizeKeybinding('cmd+shift+o'), 'Mod+Shift+O')
assert.equal(assertValidCommandDefinitions(), true)
assert.equal(normalizeKeybinding('Ctrl+KeyB'), 'Ctrl+B')
assert.equal(normalizeKeybinding('Mod+/'), 'Mod+Slash')
assert.equal(normalizeKeybinding('Mod+NotAKey'), null)
assert.equal(resolveMod('Mod+Slash', 'darwin'), 'Meta+Slash')
assert.equal(resolveMod('Mod+Slash', 'win32'), 'Ctrl+Slash')
assert.equal(keybindingToElectronAccelerator('Mod+Slash'), 'CmdOrCtrl+/')
assert.equal(keybindingToDisplay('Mod+Shift+S', 'darwin'), '⌘⇧S')
assert.equal(keybindingToDisplay('Mod+Shift+S', 'win32'), 'Ctrl+Shift+S')

assert.equal(eventToKeybinding({
  code: 'KeyF',
  ctrlKey: false,
  altKey: true,
  shiftKey: false,
  metaKey: true,
  isComposing: false
}), 'Alt+Meta+F')
assert.equal(eventToKeybinding({
  code: 'KeyF',
  ctrlKey: false,
  altKey: true,
  shiftKey: false,
  metaKey: true,
  isComposing: false
}, 'darwin'), 'Mod+Alt+F')
assert.equal(keybindingMatchesEvent('Mod+Alt+F', {
  code: 'KeyF',
  ctrlKey: false,
  altKey: true,
  shiftKey: false,
  metaKey: true,
  isComposing: false
}, 'darwin'), true)

const effective = getEffectiveKeybindingMap()
assert.equal(effective['file.save'][0], 'Mod+S')
assert.equal(effective['view.toggleSource'][0], 'Mod+Slash')
assert.equal(buildElectronAcceleratorPayload(effective)['view.toggleSource'], 'CmdOrCtrl+/')
assert.equal(buildElectronAcceleratorPayload({
  ...effective,
  'file.save': []
})['file.save'], null)
// Global (OS-level) commands are registered by main via globalShortcut, so they
// must NOT also appear in the Electron menu accelerator payload (double trigger).
assert.equal(buildElectronAcceleratorPayload(effective)['window.toggleVisibility'], undefined)
assert.equal(buildGlobalAcceleratorPayload(effective)['window.toggleVisibility'], 'Alt+M')
assert.equal(buildGlobalAcceleratorPayload({
  ...effective,
  'window.toggleVisibility': ['Ctrl+Shift+H']
})['window.toggleVisibility'], 'Ctrl+Shift+H')
assert.equal(buildGlobalAcceleratorPayload({
  ...effective,
  'window.toggleVisibility': []
})['window.toggleVisibility'], null)

const state = setCommandKeybindings({ overrides: {} }, 'file.save', ['Ctrl+Alt+S'])
assert.deepEqual(state.overrides['file.save'], ['Ctrl+Alt+S'])
assert.deepEqual(normalizeKeybindingOverrides({ unknown: ['Mod+X'], 'file.save': ['cmd+s'] }), {
  'file.save': ['Mod+S']
})
assert.deepEqual(normalizeKeybindingOverrides({ save: ['cmd+alt+s'], toggleSource: [] }), {
  'file.save': ['Mod+Alt+S'],
  'view.toggleSource': []
})
assert.deepEqual(normalizeKeybindingOverrides({ 'view.toggleSidebar': ['A'] }), {})
assert.deepEqual(normalizeKeybindingOverrides({ 'file.save': ['Mod+NotAKey'] }), {})
assert.deepEqual(normalizeKeybindingOverrides({ 'file.save': [] }), { 'file.save': [] })
assert.equal(resolveCommandId('toggleSource'), 'view.toggleSource')
assert.equal(resolveCommandId('view.toggleSource'), 'view.toggleSource')
assert.equal(resolveCommandId('missingLegacyCommand'), null)
assert.equal(getCommandHandler('view.toggleSource'), 'toggleSource')
assert.equal(getCommandHandler('toggleSource'), 'toggleSource')

const corruptStorage = memoryStorage({ 'horsemd.keybindings.v1': '{bad json' })
assert.deepEqual(loadKeybindingState(corruptStorage), { version: 1, overrides: {} })
const legacyStorage = memoryStorage({
  'horsemd.keybindings.v1': JSON.stringify({
    version: 0,
    overrides: {
      'file.save': ['cmd+alt+s'],
      unknown: ['Mod+X'],
      'file.open': ['Mod+NotAKey']
    }
  })
})
assert.deepEqual(loadKeybindingState(legacyStorage), {
  version: 1,
  overrides: {
    'file.save': ['Mod+Alt+S']
  }
})
const savedStorage = memoryStorage()
assert.deepEqual(saveKeybindingState({
  overrides: {
    unknown: ['Mod+X'],
    'file.save': ['Mod+Alt+S'],
    'file.open': ['Mod+NotAKey']
  }
}, savedStorage), {
  version: 1,
  overrides: {
    'file.save': ['Mod+Alt+S']
  }
})

const commandsWithDefaults = COMMAND_DEFINITIONS.filter((command) => command.defaultKeybindings?.length)
assert.ok(commandsWithDefaults.length >= 15)
// app.settings (Settings…, Mod+,; 2026-11-28) is the 57th, in the palette;
// window.alwaysOnTop (窗口置顶, 2026-11-30) the 58th; image.uploadAll
// (上传所有本地图片, #196) the 59th; tab.reopenClosed (重新打开关闭的标签页,
// #197) the 60th, in the palette; view.review (显示批注, the 批注 sidebar,
// #65) the 61st, in the palette; file.exportImage (导出为图片…, #134) the
// 62nd, in the palette, no default shortcut; file.print (打印…, #209) the
// 63rd, in the palette, Mod+Alt+P (Mod+P is quick open); assistant.chat,
// assistant.terminal and assistant.rewrite (docs/ai-and-agent-prd.md) the
// 64th to 66th, in the palette while their feature is on; view.textDirection
// (#218) the 67th, in the palette, no default shortcut.
assert.equal(COMMAND_DEFINITIONS.length, 67)
assert.equal(COMMAND_DEFINITIONS.filter((command) => command.configurable === false).length, 4)
assert.equal(COMMAND_DEFINITIONS.filter((command) => command.palette).length, 52)
const imageCommand = COMMAND_DEFINITIONS.find((command) => command.id === 'file.exportImage')
assert.ok(imageCommand)
assert.deepEqual(imageCommand.defaultKeybindings, [])
assert.equal(imageCommand.capability, 'imageExport')
assert.equal(imageCommand.electronAccelerator, true)
// 显示批注 (#65): the fourth sidebar mode; no default shortcut, bindable.
const reviewPanelCommand = COMMAND_DEFINITIONS.find((command) => command.id === 'view.review')
assert.ok(reviewPanelCommand)
assert.deepEqual(reviewPanelCommand.defaultKeybindings, [])
assert.equal(reviewPanelCommand.handler, 'showReview')
assert.equal(reviewPanelCommand.palette, true)
assert.equal(reviewPanelCommand.context, 'app')
assert.equal(resolveCommandId('showReview'), 'view.review')
assert.equal(getCommandHandler('view.review'), 'showReview')
assert.ok(i18nKeyCount('cmd.review') >= 2, 'annotations title in both languages')
assert.ok(i18nKeyCount('review.panelTitle') >= 2, 'annotations panel title in both languages')
// 重新打开关闭的标签页 (#197): Mod+Shift+T (VS Code / Chrome / Obsidian), a
// File-menu accelerator, in the palette, also on Home (app context). It took
// the shortcut from 切换主题, which keeps its command, menu item and palette
// entry with no default shortcut (Typora / Obsidian bind none).
const reopenCommand = COMMAND_DEFINITIONS.find((command) => command.id === 'tab.reopenClosed')
assert.ok(reopenCommand)
assert.deepEqual(reopenCommand.defaultKeybindings, ['Mod+Shift+T'])
assert.equal(reopenCommand.handler, 'reopenClosedTab')
assert.equal(reopenCommand.electronAccelerator, true)
assert.equal(reopenCommand.palette, true)
assert.equal(reopenCommand.context, 'app')
assert.equal(resolveCommandId('reopenClosedTab'), 'tab.reopenClosed')
assert.equal(getCommandHandler('tab.reopenClosed'), 'reopenClosedTab')
assert.ok(i18nKeyCount('cmd.reopenClosedTab') >= 2, 'reopen title in both languages')
assert.ok(i18nKeyCount('tab.reopenMissing') >= 2, 'reopen missing-file toast in both languages')
const themeCommand = COMMAND_DEFINITIONS.find((command) => command.id === 'view.cycleTheme')
assert.ok(themeCommand)
assert.deepEqual(themeCommand.defaultKeybindings, [])
assert.equal(themeCommand.handler, 'toggleTheme')
assert.equal(themeCommand.palette, true)
assert.equal(themeCommand.electronAccelerator, true)
assert.deepEqual(getEffectiveKeybindingMap()['view.cycleTheme'], [])
assert.deepEqual(getEffectiveKeybindingMap()['tab.reopenClosed'], ['Mod+Shift+T'])
assert.equal(buildElectronAcceleratorPayload(getEffectiveKeybindingMap())['tab.reopenClosed'], 'CmdOrCtrl+Shift+T')
assert.equal(buildElectronAcceleratorPayload(getEffectiveKeybindingMap())['view.cycleTheme'], null)
assert.equal(getCommandShortcut('view.cycleTheme', getEffectiveKeybindingMap(), 'darwin'), '')
assert.equal(getCommandShortcut('tab.reopenClosed', getEffectiveKeybindingMap(), 'darwin'), '⌘⇧T')
assert.equal(getCommandShortcut('tab.reopenClosed', getEffectiveKeybindingMap(), 'win32'), 'Ctrl+Shift+T')
// A user's own theme binding (horsemd.keybindings.v1) keeps working.
const ownTheme = getEffectiveKeybindingMap(normalizeKeybindingOverrides({ 'view.cycleTheme': ['Mod+Alt+T'] }))
assert.deepEqual(ownTheme['view.cycleTheme'], ['Mod+Alt+T'])
assert.equal(buildElectronAcceleratorPayload(ownTheme)['view.cycleTheme'], 'CmdOrCtrl+Alt+T')
assert.deepEqual(findKeybindingConflicts(ownTheme), [])
// One that still says Mod+Shift+T now clashes with the reopen default: the
// keyboard settings report it (the user decides; nothing is rewritten).
assert.deepEqual(
  findKeybindingConflicts(getEffectiveKeybindingMap({ 'view.cycleTheme': ['Mod+Shift+T'] }), 'darwin'),
  [{ binding: 'Shift+Meta+T', commandIds: ['tab.reopenClosed', 'view.cycleTheme'] }]
)
// 上传所有本地图片: palette only, no default shortcut, hidden without the
// preload API (phones), resolved from the handler name.
const uploadAllCommand = COMMAND_DEFINITIONS.find((command) => command.id === 'image.uploadAll')
assert.ok(uploadAllCommand)
assert.deepEqual(uploadAllCommand.defaultKeybindings, [])
assert.equal(uploadAllCommand.requiresApi, 'uploadLocalImage')
assert.equal(resolveCommandId('uploadLocalImages'), 'image.uploadAll')
// 窗口置顶: in the palette, no default shortcut (Typora / Obsidian ship
// none), renderer-only (useAlwaysOnTop.js), desktop only.
const alwaysOnTopCommand = COMMAND_DEFINITIONS.find((command) => command.id === 'window.alwaysOnTop')
assert.ok(alwaysOnTopCommand)
assert.equal(alwaysOnTopCommand.palette, true)
assert.deepEqual(alwaysOnTopCommand.defaultKeybindings, [])
assert.equal(alwaysOnTopCommand.handler, 'toggleAlwaysOnTop')
assert.equal(alwaysOnTopCommand.capability, 'alwaysOnTop')
assert.equal(Boolean(alwaysOnTopCommand.electronAccelerator), false)
assert.equal(resolveCommandId('toggleAlwaysOnTop'), 'window.alwaysOnTop')
assert.equal(getEffectiveKeybindingMap()['window.alwaysOnTop']?.length || 0, 0)
// Full-screen reading/editing mode: renderer-only shortcut, in the palette.
const immersiveCommand = COMMAND_DEFINITIONS.find((command) => command.id === 'view.immersive')
assert.ok(immersiveCommand)
assert.deepEqual(immersiveCommand.defaultKeybindings, ['Mod+Shift+Enter'])
assert.equal(immersiveCommand.palette, true)
assert.equal(Boolean(immersiveCommand.electronAccelerator), false)
const readingCommand = COMMAND_DEFINITIONS.find((command) => command.id === 'view.readingMode')
assert.ok(readingCommand)
assert.deepEqual(readingCommand.defaultKeybindings, ['Mod+Shift+R'])
assert.equal(readingCommand.palette, true)
assert.equal(Boolean(readingCommand.electronAccelerator), false)
// Heading folds: renderer-only shortcuts (they must work in reading mode).
const foldCommand = COMMAND_DEFINITIONS.find((command) => command.id === 'editor.fold.toggle')
assert.ok(foldCommand)
assert.deepEqual(foldCommand.defaultKeybindings, ['Mod+Alt+Period'])
assert.equal(Boolean(foldCommand.electronAccelerator), false)
for (const id of ['editor.fold.all', 'editor.fold.none']) {
  const command = COMMAND_DEFINITIONS.find((entry) => entry.id === id)
  assert.ok(command?.palette && command.handler)
}
const codeExitCommand = COMMAND_DEFINITIONS.find((command) => command.id === 'editor.code.exit')
assert.ok(codeExitCommand)
assert.deepEqual(codeExitCommand.defaultKeybindings, ['Mod+Enter'])
assert.equal(codeExitCommand.editorOwned, true)
assert.equal(codeExitCommand.configurable, false)
assert.deepEqual(getEffectiveKeybindingMap()['editor.code.exit'], ['Mod+Enter'])
assert.equal(getReservedKeybindingReason('Mod+Enter'), 'structural')
assert.equal(isAlwaysReservedKeybinding('Mod+Enter'), true)
assert.ok(COMMAND_DEFINITIONS.filter((command) => command.palette).every((command) => command.handler && command.titleKey))
for (const command of COMMAND_DEFINITIONS) {
  assert.ok(command.fallbackTitle || i18nKeyCount(command.titleKey) >= 2, `missing i18n title for ${command.id}`)
}
for (const category of Object.values(COMMAND_CATEGORIES)) {
  const key = `settings.keyboard.category.${category}`
  assert.ok(i18nKeyCount(key) >= 2, `missing i18n category ${category}`)
}
assert.deepEqual(findKeybindingConflicts(getEffectiveKeybindingMap()), [])
assert.ok(validateCommandDefinitions([
  ...COMMAND_DEFINITIONS,
  { ...COMMAND_DEFINITIONS[0] }
]).some((error) => error.includes('Duplicate command id')))

const duplicate = {
  ...effective,
  'file.save': ['Mod+O']
}
assert.deepEqual(findKeybindingConflicts(duplicate, 'darwin'), [
  { binding: 'Meta+O', commandIds: ['file.open', 'file.save'] }
])
assert.deepEqual(findKeybindingConflicts({
  ...effective,
  'editor.find': ['Mod+Alt+1'],
  'editor.block.h1': ['Mod+Alt+1']
}, 'darwin'), [])
assert.deepEqual(findKeybindingConflicts({
  ...effective,
  'view.toggleSidebar': ['Mod+Alt+1'],
  'editor.block.h1': ['Mod+Alt+1']
}, 'darwin'), [
  { binding: 'Alt+Meta+1', commandIds: ['view.toggleSidebar', 'editor.block.h1'] }
])
assert.deepEqual(findKeybindingConflicts({
  ...effective,
  'file.save': ['Mod+Alt+2'],
  'editor.replace': ['Mod+Alt+2']
}, 'darwin'), [
  { binding: 'Alt+Meta+2', commandIds: ['file.save', 'editor.replace'] }
])

assert.equal(getReservedKeybindingReason('Enter'), 'structural')
assert.equal(getReservedKeybindingReason('Tab'), 'structural')
assert.equal(getReservedKeybindingReason('A'), 'textInput')
assert.equal(getReservedKeybindingReason('1'), 'textInput')
assert.equal(getReservedKeybindingReason('Space'), 'textInput')
assert.equal(getReservedKeybindingReason('Mod+C', 'darwin'), 'systemEditing')
assert.equal(getReservedKeybindingReason('Mod+Shift+Z', 'win32'), 'systemEditing')
assert.equal(getReservedKeybindingReason('Mod+Q', 'darwin'), 'appWindow')
assert.equal(getReservedKeybindingReason('Alt+F4', 'win32'), 'appWindow')
assert.equal(isReservedKeybinding('Mod+Alt+S', 'darwin'), false)
assert.equal(isReservedKeybinding('Mod+Shift+B', 'win32'), false)
assert.equal(isAlwaysReservedKeybinding('A'), true)
assert.equal(isAlwaysReservedKeybinding('Mod+A'), false)
assert.equal(getCommandShortcut('file.save', effective, 'darwin'), '⌘S')
assert.equal(getCommandShortcut('file.save', { ...effective, 'file.save': ['Mod+Alt+S'] }, 'darwin'), '⌘⌥S')
assert.equal(getCommandShortcut('file.save', { ...effective, 'file.save': [] }, 'darwin'), '')
assert.equal(labelWithShortcut('Save', 'file.save', effective, 'win32'), 'Save (Ctrl+S)')

for (const handler of [
  'save',
  'saveAs',
  'attachFile',
  'exportPdf',
  'toggleSidebar',
  'toggleOutline',
  'showReview',
  'toggleFiles',
  'toggleSource',
  'find',
  'replace',
  'reviewAdd',
  'reviewDelete',
  'reviewSubstitute',
  'reviewHighlight',
  'reviewCopyPrompt',
  'reviewAcceptAll',
  'reviewRejectAll'
]) {
  assert.equal(SETTINGS_BACKGROUND_HANDLERS.has(handler), true, `settings should block ${handler}`)
  assert.equal(shouldBlockForSettings(handler, 'settings'), true, `settings should block ${handler}`)
  assert.equal(shouldBlockForSettings(handler, 'doc'), false, `doc should not block ${handler}`)
}
for (const handler of ['new', 'open', 'openFolder', 'palette', 'toggleTheme', 'closeTab', 'reopenClosedTab']) {
  assert.equal(shouldBlockForSettings(handler, 'settings'), false, `settings should allow ${handler}`)
}

assert.deepEqual(normalizeMenuKeybindingPayload({
  'file.save': 'CmdOrCtrl+Alt+S',
  'unknown.command': 'CmdOrCtrl+X',
  'view.toggleSource': null
}), {
  ok: true,
  keybindings: {
    'file.save': 'CmdOrCtrl+Alt+S',
    'view.toggleSource': null
  },
  ignoredCommandIds: ['unknown.command']
})
assert.deepEqual(normalizeMenuKeybindingPayload({
  save: 'CmdOrCtrl+Alt+S',
  toggleSource: null
}), {
  ok: true,
  keybindings: {
    'file.save': 'CmdOrCtrl+Alt+S',
    'view.toggleSource': null
  },
  ignoredCommandIds: []
})
assert.deepEqual(normalizeMenuKeybindingPayload(null), { ok: false, error: 'invalid-payload' })
assert.deepEqual(normalizeMenuKeybindingPayload([]), { ok: false, error: 'invalid-payload' })
assert.deepEqual(normalizeMenuKeybindingPayload({ 'file.save': '<script>' }), { ok: false, error: 'invalid-accelerator' })
assert.equal(defaultMenuAcceleratorFor('file.save'), 'CmdOrCtrl+S')
assert.equal(DEFAULT_MENU_ACCELERATORS['view.toggleSource'], 'CmdOrCtrl+/')
// #197: File › Reopen Closed Tab owns CmdOrCtrl+Shift+T; View › Toggle Theme
// has no default accelerator (also before the renderer pushes its map).
assert.equal(DEFAULT_MENU_ACCELERATORS['tab.reopenClosed'], 'CmdOrCtrl+Shift+T')
assert.equal(defaultMenuAcceleratorFor('view.cycleTheme'), undefined)
assert.equal(Object.values(DEFAULT_MENU_ACCELERATORS).filter((value) => value === 'CmdOrCtrl+Shift+T').length, 1)
assert.equal(menuAcceleratorFor({}, 'view.cycleTheme', defaultMenuAcceleratorFor('view.cycleTheme')), undefined)
assert.deepEqual(normalizeMenuKeybindingPayload({ reopenClosedTab: 'CmdOrCtrl+Shift+T', 'view.cycleTheme': null }), {
  ok: true,
  keybindings: { 'tab.reopenClosed': 'CmdOrCtrl+Shift+T', 'view.cycleTheme': null },
  ignoredCommandIds: []
})
// Every Electron-accelerator command the renderer sends is one main knows.
assert.deepEqual(normalizeMenuKeybindingPayload(buildElectronAcceleratorPayload(getEffectiveKeybindingMap())).ignoredCommandIds
  .filter((id) => id === 'tab.reopenClosed' || id === 'view.cycleTheme'), [])
assert.equal(menuAcceleratorFor({ 'file.save': 'CmdOrCtrl+Alt+S' }, 'file.save', 'CmdOrCtrl+S'), 'CmdOrCtrl+Alt+S')
assert.equal(menuAcceleratorFor({ 'file.save': null }, 'file.save', 'CmdOrCtrl+S'), undefined)
assert.equal(menuAcceleratorFor({}, 'file.save', 'CmdOrCtrl+S'), 'CmdOrCtrl+S')

// Every shortcut a user can set does something (user report 2026-12-24: 高亮加
// 评论 bound to ⌘D did nothing; 12 commands had no key path). A command is run
// by the menu, the OS, the editor, its own listener, or useGlobalKeys' generic
// dispatcher. A command read by a listener of its own must say so
// (`ownKeyListener`), or the generic dispatcher runs it a second time.
{
  const sources = [
    'src/renderer/src/lib/menuHandlers.js', 'src/renderer/src/hooks/useImmersiveMode.js',
    'src/renderer/src/hooks/useAlwaysOnTop.js', 'src/renderer/src/hooks/useReadingMode.js'
  ].map((file) => readFileSync(file, 'utf8'))
  const globalKeys = sources[0].slice(sources[0].indexOf('export function useGlobalKeys'), sources[0].indexOf('export function useCommands'))
  const listened = new Set()
  for (const text of [globalKeys, ...sources.slice(1)]) {
    for (const [, id] of text.matchAll(/(?:keybindings|effectiveKeybindings)\??\.?\[['"]([a-zA-Z.]+)['"]\]/g)) listened.add(id)
    for (const [, id] of text.matchAll(/\[['"]([a-z]+\.[a-zA-Z.]+)['"], ['"][a-zA-Z]+['"]\]/g)) listened.add(id)
    for (const [, id] of text.matchAll(/(?:commandId|COMMAND_ID)\s*=\s*['"]([a-zA-Z.]+)['"]/g)) listened.add(id)
  }
  for (const command of COMMAND_DEFINITIONS) {
    const elsewhere = command.electronAccelerator || command.globalAccelerator || command.editorOwned
    if (listened.has(command.id) && !elsewhere) assert.ok(command.ownKeyListener, `${command.id} has its own key listener: mark it ownKeyListener`)
    if (command.ownKeyListener) assert.ok(listened.has(command.id), `${command.id} is ownKeyListener but no listener reads its binding`)
    if (!elsewhere && !command.ownKeyListener) assert.ok(command.handler, `${command.id}: the generic key dispatcher needs a handler`)
  }
  assert.ok(!COMMAND_DEFINITIONS.find((command) => command.id === 'review.highlight').ownKeyListener)
}

console.log('keybinding tests passed')
