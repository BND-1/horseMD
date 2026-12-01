import Toggle from '../ui/Toggle.jsx'
import DocumentToolsSettings from './DocumentToolsSettings.jsx'
import { IMAGE_SAVE_MODES } from '../../lib/image-folder.js'

// 插入图片时 (Typora: Preferences › Image › When Insert…; lib/image-folder.js).
// Phones keep pasted images inside the document (no saveImage).
function ImageFolderSettings({ settings, onUpdateSettings, t }) {
  const mode = IMAGE_SAVE_MODES.includes(settings.imageSaveMode) ? settings.imageSaveMode : 'assets'
  const pickFolder = async () => {
    const dir = await window.api.openFolder?.()
    if (dir) onUpdateSettings({ imageSaveMode: 'custom', imageSaveFolder: dir })
  }
  return (
    <section className="settings-block" data-settings-image-folder>
      <h2 className="settings-block-title">{t('settings.imageFolder')}</h2>
      <p className="settings-block-desc">{t('settings.imageFolderDesc')}</p>
      <select
        className="settings-select"
        aria-label={t('settings.imageFolder')}
        value={mode}
        onChange={(event) => onUpdateSettings({ imageSaveMode: event.target.value })}
      >
        {IMAGE_SAVE_MODES.map((value) => (
          <option key={value} value={value}>{t(`settings.imageFolder.${value}`)}</option>
        ))}
      </select>
      {mode === 'custom' && (
        <div className="settings-image-folder-custom">
          <input
            className="settings-input" type="text" spellCheck={false}
            aria-label={t('settings.imageFolderCustom')}
            placeholder={t('settings.imageFolderPlaceholder')}
            value={settings.imageSaveFolder || ''}
            onChange={(event) => onUpdateSettings({ imageSaveFolder: event.target.value })}
          />
          {window.api.openFolder && (
            <button type="button" className="settings-action-btn" onClick={pickFolder}>
              {t('settings.imageFolderPick')}
            </button>
          )}
        </div>
      )}
      <p className="settings-font-hint settings-input-hint">
        {t(mode === 'custom' ? 'settings.imageFolderCustomHint' : 'settings.imageFolderHint')}
      </p>
    </section>
  )
}

// 文件与图片: hidden files, image folder, image host, Pandoc. (Auto-save and
// the version history live in 通用 › 保存与恢复.)
export default function FilesSettings({ settings, onUpdateSettings, t }) {
  return (
    <>
      <section className="settings-block">
        <h2 className="settings-block-title">{t('settings.files')}</h2>
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">{t('settings.showHiddenFiles')}</div>
            <div className="settings-row-desc">{t('settings.showHiddenFilesDesc')}</div>
          </div>
          <Toggle
            checked={!!settings.showHiddenFiles}
            onChange={(v) => onUpdateSettings({ showHiddenFiles: v })}
            label={t('settings.showHiddenFiles')}
          />
        </div>
      </section>
      {window.api.saveImage && <ImageFolderSettings settings={settings} onUpdateSettings={onUpdateSettings} t={t} />}
      {/* The upload command runs a program: not on phones (#175). */}
      {window.api.capabilities?.imageHostExec !== false && <section className="settings-block">
        <h2 className="settings-block-title">{t('settings.imageHost')}</h2>
        <p className="settings-block-desc">{t('settings.imageHostDesc')}</p>
        <input
          className="settings-input" type="text" spellCheck={false}
          placeholder={t('settings.imageHostPlaceholder')}
          value={settings.imageUploadCommand || ''}
          onChange={(e) => onUpdateSettings({ imageUploadCommand: e.target.value })}
        />
        <p className="settings-font-hint settings-input-hint">{t('settings.imageHostHint')}</p>
      </section>}
      {window.api.capabilities?.pandocExport && <DocumentToolsSettings t={t} />}
    </>
  )
}
