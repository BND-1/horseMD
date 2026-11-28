import { LANGS } from '../../i18n.jsx'
import Toggle from '../ui/Toggle.jsx'
import SaveRecoverySettings from './SaveRecoverySettings.jsx'
import DefaultAppSettings from './DefaultAppSettings.jsx'

export default function GeneralSettings({ lang, setLang, settings, onUpdateSettings, syncAutoSave = false, t }) {
  const closeToTray = settings.closeToTray === true
  const supportsTray = window.api?.capabilities?.closeToTray === true
  // Desktop only: phones show Settings as a tab.
  const supportsSettingsWindow = window.api?.capabilities?.multiWindow === true

  return (
    <>
      <section className="settings-block">
        <h2 className="settings-block-title">{t('settings.language')}</h2>
        {/* The same segmented control as every other one-of-N setting. */}
        <div className="settings-segmented settings-langs">
          {LANGS.map((l) => (
            <button
              key={l.id}
              type="button"
              className={`settings-segmented-option settings-lang${l.id === lang ? ' active' : ''}`}
              onClick={() => setLang(l.id)}
            >
              {l.label}
            </button>
          ))}
        </div>
      </section>
      <section className="settings-block">
        <h2 className="settings-block-title">{t('settings.startup')}</h2>
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">{t('settings.restoreSession')}</div>
            <div className="settings-row-desc">{t('settings.restoreSessionDesc')}</div>
          </div>
          <Toggle
            checked={settings.restoreSession !== false}
            onChange={(restoreSession) => onUpdateSettings({ restoreSession })}
            label={t('settings.restoreSession')}
          />
        </div>
      </section>
      <DefaultAppSettings t={t} />
      <SaveRecoverySettings settings={settings} onUpdateSettings={onUpdateSettings} syncAutoSave={syncAutoSave} t={t} />
      {(supportsSettingsWindow || supportsTray) && (
        <section className="settings-block" data-settings-group="window">
          <h2 className="settings-block-title">{t('settings.window')}</h2>
          {supportsSettingsWindow && (
            <div className="settings-row">
              <div className="settings-row-text">
                <div className="settings-row-label">{t('settings.settingsInNewWindow')}</div>
                <div className="settings-row-desc">{t('settings.settingsInNewWindowDesc')}</div>
              </div>
              <Toggle
                checked={settings.settingsInNewWindow !== false}
                onChange={(value) => onUpdateSettings({ settingsInNewWindow: value })}
                label={t('settings.settingsInNewWindow')}
              />
            </div>
          )}
          {supportsTray && (
            <div className="settings-row">
              <div className="settings-row-text">
                <div className="settings-row-label">{t('settings.closeToTray')}</div>
                <div className="settings-row-desc">{t('settings.closeToTrayDesc')}</div>
              </div>
              <Toggle
                checked={closeToTray}
                onChange={(value) => onUpdateSettings({ closeToTray: value })}
                label={t('settings.closeToTray')}
              />
            </div>
          )}
        </section>
      )}
    </>
  )
}
