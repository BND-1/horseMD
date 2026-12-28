import { useEffect } from 'react'
import { isFeatureOn } from '../lib/commands/command-definitions.js'

// Right-click menu of the source / plain-text editor (#200: a right-click
// there showed nothing — Electron has no menu of its own for a textarea).
// Same look and items as the rich editor's (Obsidian's source view: Cut /
// Copy / Paste / Select All). Cut and copy are the browser's own commands on
// the textarea (its onCopy / onCut handlers run as for Cmd/Ctrl+C / X);
// paste is Chromium's paste run by main (main/edit-commands.js) — the
// textarea's onPaste (images from another document) runs too. A textarea
// pastes plain text anyway, so there is no 粘贴为纯文本 here.
// In the source + preview split it ends with 关闭源码 (`closeSource`): the
// split is opened from a right-click menu, so it closes from one too.
// `menu`: { x, y, textarea, hasSelection, editable, closeSource }.
export default function TextContextMenu({ menu, onClose, t }) {
  useEffect(() => {
    if (!menu) return undefined
    const onKey = (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [menu, onClose])
  if (!menu) return null
  const { textarea, hasSelection, editable, closeSource } = menu
  const mac = window.api?.platform === 'darwin'
  const run = (action) => () => {
    onClose()
    if (!textarea.isConnected) return
    textarea.focus({ preventScroll: true })
    action()
  }
  const items = [
    editable && ['cut', '✂', t('editor.cut'), mac ? '⌘X' : 'Ctrl+X', hasSelection, () => document.execCommand('cut')],
    ['copy', '⧉', t('editor.copy'), mac ? '⌘C' : 'Ctrl+C', hasSelection, () => document.execCommand('copy')],
    editable && typeof window.api?.editCommand === 'function' &&
      ['paste', '⎘', t('editor.paste'), mac ? '⌘V' : 'Ctrl+V', true, () => window.api.editCommand('paste')],
    editable && isFeatureOn('ai') && ['ai-rewrite', 'AI', t('assistant.cmd.rewrite'), '', hasSelection, () => window.dispatchEvent(new CustomEvent('hm:ai-rewrite', { detail: { action: null } }))],
    ['select-all', '▣', t('editor.selectAll'), mac ? '⌘A' : 'Ctrl+A', true, () => textarea.select()]
  ].filter(Boolean)
  return (
    <>
      <div
        className="menu-backdrop"
        onMouseDown={onClose}
        onContextMenu={(event) => { event.preventDefault(); onClose() }}
      />
      <div
        className="block-ctxmenu hm-text-ctxmenu"
        role="menu"
        style={{
          left: Math.min(menu.x, window.innerWidth - 210),
          top: Math.max(8, Math.min(menu.y, window.innerHeight - 8 - items.length * 34 - (closeSource ? 43 : 0)))
        }}
      >
        {items.map(([action, short, label, shortcut, enabled, perform]) => (
          <button
            key={action}
            type="button"
            className="block-menu-item"
            data-text-context={action}
            disabled={!enabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={run(perform)}
          >
            <span className="block-menu-short" aria-hidden="true">{short}</span>
            <span className="block-menu-name">{label}</span>
            <span className="block-menu-sc">{shortcut}</span>
          </button>
        ))}
        {typeof closeSource === 'function' && (
          <>
            <div className="block-menu-divider" />
            <button
              type="button"
              className="block-menu-item"
              data-text-context="close-source"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => { onClose(); closeSource() }}
            >
              <span className="block-menu-short" aria-hidden="true">▯</span>
              <span className="block-menu-name">{t('sourceRich.close')}</span>
            </button>
          </>
        )}
      </div>
    </>
  )
}
