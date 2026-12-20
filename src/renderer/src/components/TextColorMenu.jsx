// Right-click › 文字颜色 (#210): the palette, the last custom colour, a colour
// of one's own, and back to the default. `state` is textColorContext().
import { recentTextColor } from './editor-text-color.js'
import { TEXT_COLORS } from '../lib/text-color.js'

// Phones have no chooser of their own in every web view.
const canPickCustom = () => ['darwin', 'win32', 'linux'].includes(window.api?.platform)

export default function TextColorMenu({ t, state, onPick, onCustom }) {
  const current = state?.color || ''
  const recent = recentTextColor()
  const items = [
    ...TEXT_COLORS.map(({ id, hex }) => ({ key: id, hex, name: t('textColor.' + id) })),
    ...(recent ? [{ key: 'recent', hex: recent, name: recent }] : [])
  ]
  return (
    <div className="block-menu-submenu-parent">
      <button className="block-menu-item block-menu-submenu-trigger" data-context-submenu-trigger="text-color" aria-haspopup="menu">
        <span className="block-menu-short hm-text-color-letter" aria-hidden="true">A</span>
        <span className="block-menu-name">{t('textColor.title')}</span>
        <span className="block-menu-arrow" aria-hidden="true">›</span>
      </button>
      <div className="block-menu-submenu" data-context-submenu="text-color" role="menu">
        {items.map(({ key, hex, name }) => (
          <button
            key={key}
            className="block-menu-item"
            role="menuitemradio"
            aria-checked={current === hex}
            data-text-color={key}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(hex)}
          >
            <span className="block-menu-short" aria-hidden="true">
              <span className="hm-text-color-dot" data-hm-text-color={key === 'recent' ? undefined : key} style={{ color: hex }} />
            </span>
            <span className="block-menu-name">{name}</span>
            {current === hex && <span className="block-menu-sc" aria-hidden="true">✓</span>}
          </button>
        ))}
        {canPickCustom() && (
          <button
            className="block-menu-item"
            data-text-color="custom"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              const { left, top } = e.currentTarget.getBoundingClientRect()
              onCustom({ x: left, y: top })
            }}
          >
            <span className="block-menu-short" aria-hidden="true"><span className="hm-text-color-dot is-custom" /></span>
            <span className="block-menu-name">{t('textColor.custom')}</span>
          </button>
        )}
        <div className="block-menu-divider" />
        <button
          className="block-menu-item"
          data-text-color="none"
          disabled={!state?.any}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(null)}
        >
          <span className="block-menu-short" aria-hidden="true">A</span>
          <span className="block-menu-name">{t('textColor.none')}</span>
        </button>
      </div>
    </div>
  )
}
