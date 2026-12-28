import { rewriteActions } from '../../lib/assistant/prompts.js'

// Right-click › AI 改写 (the editor's context menu; only while AI is on).
export default function AiRewriteMenu({ t, shortcut, onPick }) {
  const item = (id, label, hint) => (
    <button
      key={id || 'custom'}
      type="button"
      className="block-menu-item"
      data-ai-rewrite={id || 'custom'}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onPick(id)}
    >
      <span className="block-menu-name">{label}</span>
      {hint && <span className="block-menu-sc">{hint}</span>}
    </button>
  )
  return (
    <>
      <div className="block-menu-submenu-parent">
        <button type="button" className="block-menu-item block-menu-submenu-trigger" data-context-submenu-trigger="ai" aria-haspopup="menu">
          <span className="block-menu-short" aria-hidden="true">AI</span>
          <span className="block-menu-name">{t('rewrite.menu')}</span>
          <span className="block-menu-arrow" aria-hidden="true">›</span>
        </button>
        <div className="block-menu-submenu" data-context-submenu="ai" role="menu">
          {rewriteActions(t).map(({ id, name }) => item(id, name))}
          <div className="block-menu-divider" />
          {item(null, t('rewrite.custom'), shortcut)}
        </div>
      </div>
      <div className="block-menu-divider" />
    </>
  )
}
