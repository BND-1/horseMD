import Toggle from '../ui/Toggle.jsx'
import { DIAGRAM_ENGINES, normalizeDiagramEngine } from '../../lib/pele-look.js'
import { DEFAULT_OUTLINE_LEVEL, OUTLINE_DEFAULT_LEVELS } from '../../settings.js'

export default function EditorSettings({
  settings, onUpdateSettings, t
}) {
  const isMobile = window.api?.platform === 'ios' || window.api?.platform === 'android'

  return (
    <>
      <section className="settings-block">
        <h2 className="settings-block-title">{t('settings.proofreading')}</h2>
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">{t('settings.spellcheck')}</div>
            <div className="settings-row-desc">{t('settings.spellcheckDesc')}</div>
          </div>
          <Toggle
            checked={!!settings.spellcheck}
            onChange={(v) => onUpdateSettings({ spellcheck: v })}
            label={t('settings.spellcheck')}
          />
        </div>
      </section>
      <section className="settings-block">
        <h2 className="settings-block-title">{t('settings.markdownSyntax')}</h2>
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">{t('settings.subscript')}</div>
            <div className="settings-row-desc">{t('settings.subscriptDesc')}</div>
          </div>
          <Toggle
            checked={settings.markdownSubscript === true}
            onChange={(markdownSubscript) => onUpdateSettings({ markdownSubscript })}
            label={t('settings.subscript')}
          />
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">{t('settings.superscript')}</div>
            <div className="settings-row-desc">{t('settings.superscriptDesc')}</div>
          </div>
          <Toggle
            checked={settings.markdownSuperscript === true}
            onChange={(markdownSuperscript) => onUpdateSettings({ markdownSuperscript })}
            label={t('settings.superscript')}
          />
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">{t('settings.latexDelimiters')}</div>
            <div className="settings-row-desc">{t('settings.latexDelimitersDesc')}</div>
          </div>
          <Toggle
            checked={settings.markdownLatexDelimiters === true}
            onChange={(markdownLatexDelimiters) => onUpdateSettings({ markdownLatexDelimiters })}
            label={t('settings.latexDelimiters')}
          />
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">{t('settings.wikiLinks')}</div>
            <div className="settings-row-desc">{t('settings.wikiLinksDesc')}</div>
          </div>
          <Toggle
            checked={settings.wikiLinks !== false}
            onChange={(wikiLinks) => onUpdateSettings({ wikiLinks })}
            label={t('settings.wikiLinks')}
          />
        </div>
      </section>
      <section className="settings-block">
        <h2 className="settings-block-title">{t('settings.editing')}</h2>
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">{t('settings.preserveSoftBreaks')}</div>
            <div className="settings-row-desc">{t('settings.preserveSoftBreaksDesc')}</div>
          </div>
          <Toggle
            checked={settings.preserveSoftBreaks !== false}
            onChange={(preserveSoftBreaks) => onUpdateSettings({ preserveSoftBreaks })}
            label={t('settings.preserveSoftBreaks')}
          />
        </div>
        {!isMobile && (
          <div className="settings-row">
            <div className="settings-row-text">
              <div className="settings-row-label">{t('settings.selectionToolbar')}</div>
              <div className="settings-row-desc">{t('settings.selectionToolbarDesc')}</div>
            </div>
            <Toggle
              checked={settings.selectionToolbar !== false}
              onChange={(selectionToolbar) => onUpdateSettings({ selectionToolbar })}
              label={t('settings.selectionToolbar')}
            />
          </div>
        )}
        {!isMobile && settings.selectionToolbar !== false && (
          <div className="settings-row">
            <div className="settings-row-text">
              <div className="settings-row-label">{t('settings.selectionToolbarSize')}</div>
              <div className="settings-row-desc">{t('settings.selectionToolbarSizeDesc')}</div>
            </div>
            <div className="settings-segmented" data-setting="selection-toolbar-size">
              {['small', 'medium', 'large'].map((size) => (
                <button
                  key={size}
                  type="button"
                  className={`settings-segmented-option${(settings.selectionToolbarSize || 'medium') === size ? ' active' : ''}`}
                  onClick={() => onUpdateSettings({ selectionToolbarSize: size })}
                >
                  {t(`settings.selectionToolbarSize.${size}`)}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">{t('settings.inlineMathDelete')}</div>
            <div className="settings-row-desc">{t('settings.inlineMathDeleteDesc')}</div>
          </div>
          <div className="settings-segmented">
            {['protect', 'fast'].map((mode) => (
              <button
                key={mode}
                type="button"
                className={`settings-segmented-option${(settings.inlineMathDeleteMode || 'protect') === mode ? ' active' : ''}`}
                onClick={() => onUpdateSettings({ inlineMathDeleteMode: mode })}
              >
                {t(`settings.inlineMathDelete.${mode}`)}
              </button>
            ))}
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">{t('settings.outlineDefaultLevel')}</div>
            <div className="settings-row-desc">{t('settings.outlineDefaultLevelDesc')}</div>
          </div>
          <div className="settings-segmented">
            {OUTLINE_DEFAULT_LEVELS.map((level) => (
              <button
                key={level}
                type="button"
                className={`settings-segmented-option${(settings.outlineDefaultLevel ?? DEFAULT_OUTLINE_LEVEL) === level ? ' active' : ''}`}
                onClick={() => onUpdateSettings({ outlineDefaultLevel: level })}
              >
                {level === 0
                  ? t('settings.outlineDefaultLevel.all')
                  : t('settings.outlineDefaultLevel.level', { n: level })}
              </button>
            ))}
          </div>
        </div>
        <div className="settings-row" data-settings-row="heading-level-hint">
          <div className="settings-row-text">
            <div className="settings-row-label">{t('settings.headingLevelHint')}</div>
            <div className="settings-row-desc">{t('settings.headingLevelHintDesc')}</div>
          </div>
          <Toggle
            checked={settings.headingLevelHint !== false}
            onChange={(headingLevelHint) => onUpdateSettings({ headingLevelHint })}
            label={t('settings.headingLevelHint')}
          />
        </div>
        <div className="settings-row" data-settings-row="diagram-engine">
          <div className="settings-row-text">
            <div className="settings-row-label">{t('settings.diagramEngine')}</div>
            <div className="settings-row-desc">{t('settings.diagramEngineDesc')}</div>
          </div>
          <div className="settings-segmented" data-setting="diagram-engine">
            {DIAGRAM_ENGINES.map((engine) => (
              <button
                key={engine}
                type="button"
                className={`settings-segmented-option${normalizeDiagramEngine(settings.diagramEngine) === engine ? ' active' : ''}`}
                onClick={() => onUpdateSettings({ diagramEngine: engine })}
              >
                {t(`settings.diagramEngine.${engine}`)}
              </button>
            ))}
          </div>
        </div>
      </section>
    </>
  )
}
