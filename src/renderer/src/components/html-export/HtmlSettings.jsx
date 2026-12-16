import { useRef } from 'react'
import { HTML_CURRENT_THEME, HTML_CUSTOM_CSS_MAX, HTML_THEMES, HTML_TOC_POSITIONS, HTML_WIDTHS } from '../../../../shared/html-options.js'
import { IMAGE_SCALES, IMAGE_WIDTHS } from '../../../../shared/export/image-export-plan.js'
import ExportSwitch from '../export/ExportSwitch.jsx'

// Typora's own advice for right-to-left text (support.typora.io/RTL).
const CUSTOM_CSS_PLACEHOLDER = '#write {\n  direction: rtl;\n}'

// `theme`: the style in effect ('current' only while `currentTheme` — the
// editor's custom theme, desktop — is there); `setTheme` also remembers it,
// and `setTocPosition` the place of the contents. `image` (导出图片, #134):
// { scale, setScale, layoutWidth } — the width is the image's (always shown,
// no 全宽), 清晰度 is added, the contents have no place to choose (on top).
export default function HtmlSettings({ options, setOptions, theme = options.theme, setTheme, setTocPosition, currentTheme = null, image = null, t }) {
  const set = (key, value) => setOptions((previous) => ({ ...previous, [key]: value }))
  const chooseTheme = setTheme || ((value) => set('theme', value))
  const cssRef = useRef(null)
  // The theme decides the page: no width / font size / line height then.
  const themed = theme === HTML_CURRENT_THEME && !!currentTheme
  const widthField = (
    <label className="hm-pdf-field">
      <span>{t(image ? 'image.width' : 'html.contentWidth')}</span>
      <select data-image-width={image ? '' : undefined} value={options.contentWidth} onChange={(event) => set('contentWidth', event.target.value)}>
        {(image ? IMAGE_WIDTHS : HTML_WIDTHS).map((width) => <option key={width} value={width}>{t(`html.width.${width}`)}</option>)}
      </select>
    </label>
  )
  return (
    <aside className="hm-pdf-settings hm-html-settings">
      <section>
        <h3>{t('html.section.style')}</h3>
        <label className="hm-pdf-field">
          <span>{t('html.theme')}</span>
          <select value={themed ? HTML_CURRENT_THEME : theme} onChange={(event) => chooseTheme(event.target.value)}>
            {HTML_THEMES.map((value) => <option key={value} value={value}>{t(`html.theme.${value}`)}</option>)}
            {currentTheme && <option value={HTML_CURRENT_THEME}>{t('html.theme.current', { name: currentTheme.name || currentTheme.file })}</option>}
          </select>
        </label>
        {themed && <p className="hm-html-theme-note">{t(image ? 'image.themeDecidesLayout' : 'html.themeDecidesLayout')}</p>}
        {image && widthField}
        {image && (
          <div className="hm-pdf-field">
            <span>{t('image.scale')}</span>
            <div className="hm-pdf-segmented hm-image-scale" role="group" aria-label={t('image.scale')}>
              {IMAGE_SCALES.map((value) => (
                <button key={value} type="button" data-image-scale={value} className={image.scale === value ? 'active' : ''} aria-pressed={image.scale === value} onClick={() => image.setScale(value)}>{value}×</button>
              ))}
            </div>
            <small className="hm-pdf-field-help">{t('image.scaleHelp', { n: image.layoutWidth * image.scale })}</small>
          </div>
        )}
        {!themed && (
          <>
            {!image && widthField}
            <label className="hm-pdf-field hm-pdf-scale">
              <span>{t('html.fontSize')}</span>
              <div><input type="range" min="12" max="24" step="1" value={options.fontSizePx} onChange={(event) => set('fontSizePx', Number(event.target.value))} /><output>{options.fontSizePx}px</output></div>
            </label>
            <label className="hm-pdf-field hm-pdf-scale">
              <span>{t('html.lineHeight')}</span>
              <div><input type="range" min="1.4" max="2.4" step="0.1" value={options.lineHeight} onChange={(event) => set('lineHeight', Number(event.target.value))} /><output>{Number(options.lineHeight).toFixed(1)}</output></div>
            </label>
          </>
        )}
      </section>
      <section>
        <h3>{t('html.section.structure')}</h3>
        <ExportSwitch checked={options.includeDocumentTitle} onChange={(value) => set('includeDocumentTitle', value)} label={t('html.includeTitle')} t={t} />
        <ExportSwitch checked={options.includeFrontmatter} onChange={(value) => set('includeFrontmatter', value)} label={t('html.includeFrontmatter')} description={t('html.includeFrontmatterHelp')} t={t} />
        <ExportSwitch checked={options.includeToc} onChange={(value) => set('includeToc', value)} label={t('html.includeToc')} description={t(image ? 'image.includeTocHelp' : 'html.includeTocHelp')} t={t} />
        {options.includeToc && (
          <div className="hm-pdf-nested-settings">
            {!image && <label className="hm-pdf-field">
              <span>{t('html.tocPosition')}</span>
              <select data-html-toc-position value={options.tocPosition} onChange={(event) => (setTocPosition || ((value) => set('tocPosition', value)))(event.target.value)}>
                {HTML_TOC_POSITIONS.map((value) => <option key={value} value={value}>{t(`html.tocPosition.${value}`)}</option>)}
              </select>
            </label>}
            <label className="hm-pdf-field"><span>{t('html.tocDepth')}</span><select value={options.tocDepth} onChange={(event) => set('tocDepth', Number(event.target.value))}>{[1, 2, 3, 4, 5, 6].map((level) => <option key={level} value={level}>H1–H{level}</option>)}</select></label>
          </div>
        )}
      </section>
      <section className="hm-html-output-note">
        <h3>{t('html.section.output')}</h3>
        <p>{t(image ? 'image.outputHelp' : 'html.singleFileHelp')}</p>
      </section>
      <section className="hm-html-custom-css">
        <div className="hm-html-css-head">
          <h3 id="hm-html-css-title">{t('html.section.customCss')}</h3>
          {options.customCss && (
            <button type="button" className="hm-html-css-clear" onClick={() => { set('customCss', ''); cssRef.current?.focus() }}>{t('html.customCssClear')}</button>
          )}
        </div>
        <textarea
          ref={cssRef}
          className="hm-html-css-input"
          aria-labelledby="hm-html-css-title"
          aria-describedby="hm-html-css-help"
          rows={8}
          maxLength={HTML_CUSTOM_CSS_MAX}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          placeholder={CUSTOM_CSS_PLACEHOLDER}
          value={options.customCss}
          onChange={(event) => set('customCss', event.target.value)}
        />
        <p id="hm-html-css-help" className="hm-html-css-help">{t('html.customCssHelp')}</p>
      </section>
    </aside>
  )
}

