import { Icon } from './icons.jsx'
import { useI18n } from '../i18n.jsx'
import { THEMES, themeById } from '../themes.js'
import { LANGS } from '../i18n.jsx'
import { FONT_SIZE_MIN, FONT_SIZE_MAX } from '../settings.js'
import LayoutControl from './LayoutControl.jsx'
import { usePopover } from '../hooks/usePopover.js'
import { labelWithShortcut } from '../lib/commands/shortcut-labels.js'
import { isTabDirty } from '../lib/tab-state.js'
import { syncSummary } from '../lib/sync-status.js'
import { useTextStats } from '../hooks/useTextStats.js'

// Small popover that closes on outside click.
// usePopover is imported from ../hooks (shared with LayoutControl).


// Document stats (#186): one status-bar button with the visible characters —
// "86 / 8,912" while text is selected (Typora, Word) — and a popover with the
// breakdown. The source's own length (Markdown marks, link addresses, line
// breaks) is listed there too: until v0.14.8 it was the number shown.
function StatsControl({ stats, selection }) {
  const { t } = useI18n()
  const { open, setOpen, ref } = usePopover()
  const n = (x) => x.toLocaleString()
  const rows = stats ? [
    ...(selection ? [['selected', t('status.statSelected'), t('status.selectedValue', { chars: n(selection.chars), words: n(selection.words) })]] : []),
    ['words', t('status.statWords'), n(stats.words)],
    ['chars', t('status.statChars'), n(stats.chars)],
    ['charsNoSpace', t('status.statCharsNoSpace'), n(stats.charsNoSpace)],
    ['source', t('status.statSource'), n(stats.sourceChars), t('status.statSourceTip')],
    ['read', t('status.statRead'), t('status.readValue', { n: stats.readMin })]
  ] : []
  const shown = stats ? n(stats.chars) : '…'
  return (
    <div className="block-switch hm-stats" ref={ref}>
      <button className="status-btn" onClick={() => setOpen((v) => !v)} title={t('status.stats')}>
        <Icon name="stats" size={14} /> {t('status.chars', { n: selection ? `${n(selection.chars)} / ${shown}` : shown })}
      </button>
      {open && (
        <div className="hm-pop hm-stats-pop">
          {rows.map(([key, label, value, tip]) => (
            <div className="hm-stat-row" key={key} data-stat={key} title={tip}>
              <span className="hm-stat-label">{label}</span>
              <span className="hm-stat-value">{value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// Cloud sync at a glance (Obsidian / Dropbox style): shown while at least one
// folder is bound to the cloud. 同步中… / 已同步 14:32 / 需要确认 / 同步出错 /
// 自动同步已关闭; the tooltip has each folder's last result; a click opens
// Settings › 云同步.
function SyncStatusItem({ sync, autoSync, syncAuto, onOpen }) {
  const { t } = useI18n()
  const summary = syncSummary({ sync, autoSync, syncAuto, t })
  if (!summary) return null
  return (
    <button className={`status-btn hm-sync-status ${summary.state}`} onClick={onOpen} title={summary.title}>
      <Icon name={summary.state === 'busy' ? 'refresh' : 'cloud'} size={14} /> {summary.text}
    </button>
  )
}

function ThemePicker({
  theme,
  setTheme,
  customThemes = [],
  customTheme,
  onPickCustom,
  onRefreshThemes,
  onOpenThemesFolder,
  onGetMoreThemes
}) {
  const { lang, t } = useI18n()
  const { open, setOpen, ref } = usePopover()
  const cur = themeById(theme)
  // Re-scan the themes folder each time the menu opens so freshly-dropped CSS
  // files show up without a restart.
  const toggle = () => {
    if (!open) onRefreshThemes?.()
    setOpen((v) => !v)
  }
  const activeCustom = customThemes.find((c) => c.file === customTheme)
  const triggerLabel = activeCustom ? activeCustom.name : lang === 'zh' ? cur.zh : cur.en
  return (
    <div className="block-switch" ref={ref}>
      <button className="status-btn" onClick={toggle} title={t('tip.toggleTheme')}>
        <span className="theme-swatch" style={{ background: activeCustom ? 'var(--accent)' : cur.swatch }} />
        {triggerLabel}
        <span className="block-switch-caret">▾</span>
      </button>
      {open && (
        <div className="block-switch-menu theme-menu">
          {THEMES.map((th) => (
            <button
              key={th.id}
              className={`block-menu-item${!customTheme && th.id === theme ? ' active' : ''}`}
              onClick={() => {
                setTheme(th.id)
                setOpen(false)
              }}
            >
              <span className="theme-swatch" style={{ background: th.swatch }} />
              <span className="block-menu-name">{lang === 'zh' ? th.zh : th.en}</span>
            </button>
          ))}

          {customThemes.length > 0 && (
            <>
              <div className="theme-menu-label">{t('theme.custom')}</div>
              {customThemes.map((c) => (
                <button
                  key={c.file}
                  className={`block-menu-item${customTheme === c.file ? ' active' : ''}`}
                  onClick={() => {
                    onPickCustom?.(c.file)
                    setOpen(false)
                  }}
                  title={c.file}
                >
                  <span className="theme-swatch theme-swatch-custom" />
                  <span className="block-menu-name">
                    {c.name}
                    {c.dir ? <span className="theme-custom-dir"> · {c.dir}</span> : null}
                  </span>
                </button>
              ))}
            </>
          )}

          <div className="theme-menu-sep" />
          <button
            className="block-menu-item theme-menu-action"
            onClick={() => {
              onOpenThemesFolder?.()
              setOpen(false)
            }}
          >
            <Icon name="folder" size={13} />
            <span className="block-menu-name">{t('theme.openFolder')}</span>
          </button>
          <button
            className="block-menu-item theme-menu-action"
            onClick={() => {
              onGetMoreThemes?.()
              setOpen(false)
            }}
          >
            <Icon name="globe" size={13} />
            <span className="block-menu-name">{t('theme.getMore')}</span>
          </button>
        </div>
      )}
    </div>
  )
}


// Mobile: a single "•••" popover that folds together the controls that crowd
// the bottom bar on a phone — word counts, source toggle, theme, language,
// GitHub — so the bar itself stays to just the block type + this one button.
function MobileMore({
  dirty,
  onSave,
  onSettings,
  sourceMode,
  onToggleSource,
  theme,
  setTheme,
  lang,
  setLang,
  customThemes = [],
  customTheme,
  onPickCustom,
  onRefreshThemes,
  fontSize,
  onSetFontSize
}) {
  const { t } = useI18n()
  const { open, setOpen, ref } = usePopover()
  const stepFont = (delta) =>
    onSetFontSize(Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, fontSize + delta)))
  const toggle = () => {
    if (!open) onRefreshThemes?.()
    setOpen((v) => !v)
  }
  return (
    <div className="block-switch" ref={ref}>
      <button className="status-btn hm-more-btn" onClick={toggle} title={t('status.more')}>
        <Icon name="more" size={16} />
        <span>{t('status.more')}</span>
      </button>
      {open && (
        <div className="block-switch-menu hm-status-sheet">
          <button
            className={`block-menu-item hm-sheet-save${dirty ? ' dirty' : ''}`}
            disabled={!dirty}
            onClick={() => {
              if (!dirty) return
              onSave?.()
              setOpen(false)
            }}
          >
            <Icon name="save" size={15} />
            <span className="block-menu-name">{t('status.save')}</span>
            {dirty && <span className="hm-sheet-save-dot" />}
          </button>
          <div className="theme-menu-sep" />
          <button
            className="block-menu-item"
            onClick={() => {
              onToggleSource()
              setOpen(false)
            }}
          >
            <Icon name="code" size={14} />
            <span className="block-menu-name">
              {sourceMode ? t('mobile.toRich') : t('mobile.toSource')}
            </span>
          </button>

          <div className="theme-menu-label">{t('settings.fontSize')}</div>
          <div className="hm-sheet-fontsize">
            <button
              className="hm-fontstep"
              onClick={() => stepFont(-1)}
              disabled={fontSize <= FONT_SIZE_MIN}
              aria-label="−"
            >
              −
            </button>
            <span className="hm-fontstep-value">{fontSize}px</span>
            <button
              className="hm-fontstep"
              onClick={() => stepFont(1)}
              disabled={fontSize >= FONT_SIZE_MAX}
              aria-label="+"
            >
              +
            </button>
          </div>

          <div className="theme-menu-label">{t('tip.toggleTheme')}</div>
          <div className="hm-sheet-themes">
            {THEMES.map((th) => (
              <button
                key={th.id}
                className={`hm-sheet-swatch${!customTheme && th.id === theme ? ' active' : ''}`}
                // A dark theme shows its dark page beside the accent, so 暖夜
                // no longer reads as a second orange.
                style={{ background: th.dark ? `linear-gradient(135deg, #2b2724 0 50%, ${th.swatch} 50% 100%)` : th.swatch }}
                aria-label={lang === 'zh' ? th.zh : th.en}
                title={lang === 'zh' ? th.zh : th.en}
                onClick={() => setTheme(th.id)}
              />
            ))}
            {customThemes.map((c) => (
              <button
                key={c.file}
                className={`hm-sheet-swatch hm-sheet-swatch-custom${customTheme === c.file ? ' active' : ''}`}
                title={c.name}
                onClick={() => onPickCustom?.(c.file)}
              />
            ))}
          </div>

          <div className="theme-menu-label">{t('tip.language')}</div>
          <div className="hm-sheet-langs">
            {LANGS.map((l) => (
              <button
                key={l.id}
                className={`block-menu-item${l.id === lang ? ' active' : ''}`}
                onClick={() => setLang(l.id)}
              >
                <span className="block-menu-name">{l.label}</span>
              </button>
            ))}
          </div>

          <div className="theme-menu-sep" />
          <button
            className="block-menu-item theme-menu-action"
            onClick={() => {
              onSettings?.()
              setOpen(false)
            }}
          >
            <Icon name="gear" size={14} />
            <span className="block-menu-name">{t('nav.settings')}</span>
          </button>
          <button
            className="block-menu-item theme-menu-action"
            onClick={() => {
              window.api.openExternal('https://github.com/BND-1/horseMD')
              setOpen(false)
            }}
          >
            <Icon name="github" size={13} />
            <span className="block-menu-name">GitHub</span>
          </button>
        </div>
      )}
    </div>
  )
}

// Mobile: the 分享 button opens a small sheet — share the Markdown file, or
// export it as PDF / HTML (the same studios as the desktop; the studio's
// 导出并分享 hands the file to the system share sheet). A document that was
// never saved has no file yet: share keeps its toast, the export rows say the
// same when tapped.
function MobileShare({ hasPath, onShare, onExportPdf, onExportHtml, onNeedsSave }) {
  const { t } = useI18n()
  const { open, setOpen, ref } = usePopover()
  const pdf = window.api.capabilities?.pdfExport === true
  const html = window.api.capabilities?.htmlExport === true
  const button = (onClick) => (
    <button className="status-btn hm-share-btn" onClick={onClick} title={t('status.share')}>
      <Icon name="share" size={17} />
      <span>{t('status.shareShort')}</span>
    </button>
  )
  if (!pdf && !html) return button(onShare)
  const run = (action) => () => {
    setOpen(false)
    if (!hasPath) {
      onNeedsSave?.()
      return
    }
    action?.()
  }
  return (
    <div className="block-switch" ref={ref}>
      {button(() => setOpen((v) => !v))}
      {open && (
        <div className="block-switch-menu hm-status-sheet hm-share-sheet" role="menu">
          <button className="block-menu-item" role="menuitem" onClick={() => { setOpen(false); onShare?.() }}>
            <Icon name="share" size={15} />
            <span className="block-menu-name">{t('mobile.shareMarkdown')}</span>
          </button>
          <div className="theme-menu-sep" />
          {pdf && (
            <button className={`block-menu-item${hasPath ? '' : ' hm-sheet-unavailable'}`} role="menuitem" aria-disabled={!hasPath} onClick={run(onExportPdf)}>
              <Icon name="file" size={15} />
              <span className="block-menu-name">{t('mobile.exportPdf')}</span>
            </button>
          )}
          {html && (
            <button className={`block-menu-item${hasPath ? '' : ' hm-sheet-unavailable'}`} role="menuitem" aria-disabled={!hasPath} onClick={run(onExportHtml)}>
              <Icon name="globe" size={15} />
              <span className="block-menu-name">{t('mobile.exportHtml')}</span>
            </button>
          )}
          {!hasPath && <div className="hm-sheet-hint">{t('save.shareNeedsSave')}</div>}
        </div>
      )}
    </div>
  )
}

export default function StatusBar({
  tab,
  // Text counts (hooks/useTextStats.js): the document of the focused pane, the
  // refs its editor is reached through, and what makes it count again.
  statsTab = tab,
  statsAccess,
  statsVersion,
  markdownSyntax,
  isMobile,
  onSave,
  onShare,
  onExportPdf,
  onExportHtml,
  onSettings,
  sync,
  autoSync,
  syncAuto,
  onOpenSync,
  // A secondary window (tab tear-off) shows no sync status: main owns sync.
  showSync = true,
  updateReady = null,
  updateAvailable = null,
  onUpdateNow,
  onOpenUpdate,
  theme,
  setTheme,
  lang,
  setLang,
  effectiveKeybindings,
  sourceMode,
  onToggleSource,
  readingMode,
  onToggleReadingMode,
  pageWidth,
  onSetPageWidth,
  fontSize,
  onSetFontSize,
  lineHeight,
  onSetLineHeight,
  paragraphSpacing,
  onSetParagraphSpacing,
  headingSpacing,
  onSetHeadingSpacing,
  customThemes,
  customTheme,
  onPickCustom,
  onRefreshThemes,
  onOpenThemesFolder,
  onGetMoreThemes,
  // Phones: hidden while the reader scrolls down / the keyboard is up
  // (App.jsx, hooks/useMobileBarsAutoHide.js).
  barHidden = false
}) {
  const { t } = useI18n()
  // Counted for the pane that has the focus; in a two-document split that can
  // be the right one (its selection must not replace the left one's numbers).
  const { total: s, selection } = useTextStats({
    tab: statsTab, access: statsAccess, sourceMode, syntax: markdownSyntax, docVersion: statsVersion
  })
  const dirty = isTabDirty(tab)
  // Phones: the bar is about the open document (counts, share, more); Home
  // and Settings show none (user review 2026-11-15: a lone 「就绪」 strip).
  if (isMobile && !tab) return null
  return (
    <div className={`statusbar${barHidden ? ' hm-bar-hidden' : ''}`}>
      <div className="status-left">
        {tab ? (
          isMobile ? (
            <>
              <span className={`status-dot ${dirty ? 'mod' : 'ok'}`}>{dirty ? '●' : '✓'}</span>
              <span className="status-counts">
                {selection && <>{t('status.selectedShort', { n: selection.chars })} · </>}
                {s && <>{t('status.words', { n: s.words })} · {t('status.chars', { n: s.chars })}</>}
                {/* An empty document is not "1 min read". */}
                {s?.words > 0 && <> · {t('status.read', { n: s.readMin })}</>}
              </span>
            </>
          ) : (
            <>
              <span className="status-path" title={tab.path || t('status.unsaved')}>
                {tab.path || t('status.unsaved')}
              </span>
              {/* Static dirty/saved indicator; the Save action is a floating
                  button (see App.jsx) so its position doesn't shift with the
                  path length. */}
              <span className={`status-dot ${dirty ? 'mod' : 'ok'}`}>
                {dirty ? '● ' + t('status.modified') : '✓ ' + t('status.saved')}
              </span>
            </>
          )
        ) : (
          <span className="status-path">{t('status.ready')}</span>
        )}
      </div>
      <div className="status-right">
        {isMobile ? (
          tab && (
            <>
              {window.api.capabilities?.canShare && (
                <MobileShare
                  hasPath={!!tab.path}
                  onShare={onShare}
                  onExportPdf={onExportPdf}
                  onExportHtml={onExportHtml}
                  // Same toast as sharing an unsaved document (App.jsx onShare).
                  onNeedsSave={onShare}
                />
              )}
              <MobileMore
                dirty={dirty}
                onSave={onSave}
                onSettings={onSettings}
                sourceMode={sourceMode}
                onToggleSource={onToggleSource}
                theme={theme}
                setTheme={setTheme}
                lang={lang}
                setLang={setLang}
                customThemes={customThemes}
                customTheme={customTheme}
                onPickCustom={onPickCustom}
                onRefreshThemes={onRefreshThemes}
                fontSize={fontSize}
                onSetFontSize={onSetFontSize}
              />
            </>
          )
        ) : (
          <>
            {updateReady && (
              // Update mode 'auto' (#170): downloaded, installed on quit.
              <button className="status-btn hm-update-ready" onClick={onOpenUpdate} title={t('update.quietReadyTip', { v: updateReady.latest })}>
                <Icon name="sparkle" size={14} /> {t('update.quietReady', { v: updateReady.latest })}
              </button>
            )}
            {showSync && <SyncStatusItem sync={sync} autoSync={autoSync} syncAuto={syncAuto} onOpen={onOpenSync} />}
            {tab && <StatsControl stats={s} selection={selection} />}
            {onToggleReadingMode && (
              <button
                className={`status-btn hm-reading-btn${readingMode ? ' active' : ''}`}
                onClick={onToggleReadingMode}
                aria-pressed={readingMode}
                title={labelWithShortcut(t('tip.toggleReading'), 'view.readingMode', effectiveKeybindings)}
              >
                <Icon name={readingMode ? 'book' : 'pencil'} size={14} /> {readingMode ? t('status.reading') : t('status.editing')}
              </button>
            )}
            <button
              className="status-btn"
              onClick={onToggleSource}
              title={labelWithShortcut(t('tip.toggleSource'), 'view.toggleSource', effectiveKeybindings)}
            >
              <Icon name="code" size={14} /> {sourceMode ? t('status.source') : t('status.rich')}
            </button>
            <LayoutControl
              fontSize={fontSize}
              onSetFontSize={onSetFontSize}
              lineHeight={lineHeight}
              onSetLineHeight={onSetLineHeight}
              paragraphSpacing={paragraphSpacing}
              onSetParagraphSpacing={onSetParagraphSpacing}
              headingSpacing={headingSpacing}
              onSetHeadingSpacing={onSetHeadingSpacing}
              pageWidth={pageWidth}
              onSetPageWidth={onSetPageWidth}
            />
            <ThemePicker
              theme={theme}
              setTheme={setTheme}
              customThemes={customThemes}
              customTheme={customTheme}
              onPickCustom={onPickCustom}
              onRefreshThemes={onRefreshThemes}
              onOpenThemesFolder={onOpenThemesFolder}
              onGetMoreThemes={onGetMoreThemes}
            />
            {/* Language lives in Settings › 通用 (user report 2026-11-23: set
                once, it took status-bar room; VS Code / Typora). */}
            {/* A newer release: the GitHub icon becomes the update icon
                until it is installed, also after the prompt was closed
                (VS Code's gear badge, Obsidian). A click updates; GitHub is
                still in Settings › 关于. */}
            {updateAvailable ? (
              <button
                key="update"
                className="status-btn hm-update-available"
                data-update-available={updateAvailable.latest}
                onClick={onUpdateNow}
                title={t('update.iconTip', { v: updateAvailable.latest })}
                aria-label={t('update.iconTip', { v: updateAvailable.latest })}
              >
                <Icon name="circle-arrow-up" size={14} />
              </button>
            ) : (
              <button
                key="github"
                className="status-btn"
                onClick={() => window.api.openExternal('https://github.com/BND-1/horseMD')}
                title="GitHub — github.com/BND-1/horseMD"
              >
                <Icon name="github" size={14} />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
