import { THEMES } from '../../themes.js'
import Toggle from '../ui/Toggle.jsx'
import DocumentAppearanceSettings from './DocumentAppearanceSettings.jsx'
import { DEFAULT_UI_ZOOM, UI_ZOOM_STEPS } from '../../../../shared/ui-zoom.js'

export default function AppearanceSettings({
  settings,
  onUpdateSettings,
  theme,
  setTheme,
  customThemes,
  customTheme,
  onPickCustom,
  onOpenThemesFolder,
  onGetMoreThemes,
  followsSystemTheme,
  onHoverFont,
  activeCssSnippetId,
  onActiveCssSnippetIdChange,
  lang,
  t
}) {
  const themeLabel = (item) => (lang === 'zh' ? item.zh : item.en)
  // A zoom from before the setting may lie between two steps: listed too.
  const zooms = [...new Set([...UI_ZOOM_STEPS, settings.uiZoom])].sort((a, b) => a - b)

  return (
    <>
      {window.api?.capabilities?.uiZoom && (
        <section className="settings-block" data-settings-group="ui-zoom">
          <div className="settings-row">
            <div className="settings-row-text">
              <div className="settings-row-label">{t('settings.uiZoom')}</div>
              <div className="settings-row-desc">
                {t('settings.uiZoomDesc', { keys: window.api.platform === 'darwin' ? '⌘ + / ⌘ −' : 'Ctrl + / Ctrl −' })}
              </div>
            </div>
            <select
              className="settings-select settings-ui-zoom"
              aria-label={t('settings.uiZoom')}
              value={settings.uiZoom}
              onChange={(event) => onUpdateSettings({ uiZoom: Number(event.target.value) })}
            >
              {zooms.map((percent) => (
                <option key={percent} value={percent}>
                  {percent === DEFAULT_UI_ZOOM ? t('settings.uiZoomDefault') : `${percent}%`}
                </option>
              ))}
            </select>
          </div>
        </section>
      )}
      <section className="settings-block" data-settings-group="themes">
        <h2 className="settings-block-title">{t('settings.appearance')}</h2>
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">{t('settings.followSystemTheme')}</div>
            <div className="settings-row-desc">
              {t('settings.followSystemThemeDesc')}
            </div>
          </div>
          <Toggle
            checked={followsSystemTheme}
            onChange={(enabled) => onUpdateSettings({ themeMode: enabled ? 'system' : 'manual' })}
            label={t('settings.followSystemTheme')}
          />
        </div>
        {followsSystemTheme && (
          <div className="settings-system-theme">
            <label className="settings-system-theme-field">
              <span>{t('settings.systemLightTheme')}</span>
              <select
                aria-label={t('settings.systemLightTheme')}
                value={settings.systemLightTheme}
                onChange={(event) => onUpdateSettings({ systemLightTheme: event.target.value })}
              >
                {THEMES.filter((item) => !item.dark).map((item) => (
                  <option key={item.id} value={item.id}>{themeLabel(item)}</option>
                ))}
              </select>
            </label>
            <label className="settings-system-theme-field">
              <span>{t('settings.systemDarkTheme')}</span>
              <select
                aria-label={t('settings.systemDarkTheme')}
                value={settings.systemDarkTheme}
                onChange={(event) => onUpdateSettings({ systemDarkTheme: event.target.value })}
              >
                {THEMES.filter((item) => item.dark).map((item) => (
                  <option key={item.id} value={item.id}>{themeLabel(item)}</option>
                ))}
              </select>
            </label>
            <p className="settings-system-theme-note">
              {t('settings.systemThemeCssHint')}
            </p>
          </div>
        )}
        <div className="settings-swatches">
          {THEMES.map((th) => (
            <button
              key={th.id}
              className={`settings-swatch${!customTheme && th.id === theme ? ' active' : ''}`}
              // Dark themes show their dark page with the accent in a corner:
              // a plain accent made 暖夜 look like a second orange 暖光.
              style={{ background: th.dark ? `radial-gradient(circle at 82% 22%, ${th.swatch} 0 13px, transparent 14px), #2b2724` : th.swatch }}
              title={followsSystemTheme ? t('settings.manualThemeHint') : themeLabel(th)}
              onClick={() => setTheme(th.id)}
            >
              <span className="settings-swatch-name">{themeLabel(th)}</span>
            </button>
          ))}
          {customThemes.map((c) => (
            <button
              key={c.file}
              className={`settings-swatch settings-swatch-custom${customTheme === c.file ? ' active' : ''}`}
              style={{ background: c.swatch || 'var(--accent-soft)' }}
              title={c.name}
              onClick={() => onPickCustom && onPickCustom(c.file)}
            >
              <span className="settings-swatch-name">{c.name}</span>
            </button>
          ))}
        </div>
        {/* Theme files live in a folder the phone has no way to open (#175). */}
        {window.api.capabilities?.customThemes !== false && <div className="settings-row settings-row-actions">
          <button className="settings-link-btn" onClick={() => onOpenThemesFolder && onOpenThemesFolder()}>{t('settings.openThemesFolder')}</button>
          <button className="settings-link-btn" onClick={() => onGetMoreThemes && onGetMoreThemes()}>{t('settings.getMoreThemes')}</button>
        </div>}
      </section>
      <DocumentAppearanceSettings
        settings={settings}
        onUpdateSettings={onUpdateSettings}
        onHoverFont={onHoverFont}
        activeCssSnippetId={activeCssSnippetId}
        onActiveCssSnippetIdChange={onActiveCssSnippetIdChange}
        t={t}
      />
    </>
  )
}
