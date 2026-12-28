// Top bar: mobile menu button, tab strip, new/split/palette buttons,
// and the Windows window controls. Extracted verbatim in behavior from App.jsx
// (phase-2 refactor, US-7).
import Tabs from '../Tabs.jsx'
import { Icon } from '../icons.jsx'
import WindowControls from '../WindowControls.jsx'
import { labelWithShortcut } from '../../lib/commands/shortcut-labels.js'

export default function Topbar({
  isMobile,
  readOnly,
  docActive = true,
  t,
  tabs,
  activeId,
  splitId,
  focusedPane,
  split,
  effectiveKeybindings,
  onActivate,
  onClose,
  onNew,
  onCloseOthers,
  // 重新打开关闭的标签页 (#197), see Tabs.jsx.
  onReopenClosed,
  hasClosedTabs,
  onOpenRight,
  onRename,
  onDuplicate,
  onDelete,
  onExportPdf,
  onExportHtml,
  onExportImage,
  onPrint,
  onExportPandoc,
  onShowHistory,
  onReorder,
  onToggleSidebar,
  onToggleReadOnly,
  onToggleImmersive,
  onToggleSplit,
  onOpenPalette,
  // AI 对话 / 终端 (only the ones turned on), and the one that shows.
  assistantTabs = [],
  assistantTab = null,
  onToggleAssistant,
  // Multi-window (tab tear-off), see Tabs.jsx.
  onBuildTransfer,
  onTransferred,
  onMoveToNewWindow,
  onMoveToMain,
  // 窗口置顶: this window's state and its toggle (tab menu + the top-bar
  // pin; desktop windows that support it only).
  alwaysOnTop = false,
  onToggleAlwaysOnTop,
  isSecondary = false
}) {
  return (
    <div className="topbar">
      {isMobile && !isSecondary && (
        <button
          className="icon-btn drag-no hm-menu-btn"
          title={t('cmd.files')}
          aria-label={t('cmd.files')}
          onClick={onToggleSidebar}
        >
          <Icon name="menu" size={20} />
        </button>
      )}
      <Tabs
        tabs={tabs}
        activeId={activeId}
        splitId={splitId}
        focusedPane={focusedPane}
        onActivate={onActivate}
        onClose={onClose}
        onNew={onNew}
        onCloseOthers={onCloseOthers}
        onReopenClosed={onReopenClosed}
        hasClosedTabs={hasClosedTabs}
        onOpenRight={onOpenRight}
        onRename={onRename}
        onDuplicate={onDuplicate}
        onDelete={onDelete}
        onExportPdf={onExportPdf}
        onExportHtml={onExportHtml}
        onExportImage={onExportImage}
        onPrint={onPrint}
        onExportPandoc={onExportPandoc}
        onShowHistory={onShowHistory}
        onReorder={onReorder}
        effectiveKeybindings={effectiveKeybindings}
        onBuildTransfer={onBuildTransfer}
        onTransferred={onTransferred}
        onMoveToNewWindow={onMoveToNewWindow}
        onMoveToMain={onMoveToMain}
        alwaysOnTop={alwaysOnTop}
        onToggleAlwaysOnTop={onToggleAlwaysOnTop}
        isSecondary={isSecondary}
      />
      <div className="topbar-spacer" />
      {/* 窗口置顶: always here on the desktop, but faint while off (a tilted
          pin); kept on top = the pin upright and filled. A click toggles. */}
      {!isMobile && onToggleAlwaysOnTop && (
        <button
          className={`icon-btn drag-no hm-pin-btn${alwaysOnTop ? ' pinned' : ''}`}
          title={labelWithShortcut(t(alwaysOnTop ? 'tab.alwaysOnTopOff' : 'tab.alwaysOnTop'), 'window.alwaysOnTop', effectiveKeybindings)}
          aria-label={t(alwaysOnTop ? 'tab.alwaysOnTopOff' : 'tab.alwaysOnTop')}
          aria-pressed={alwaysOnTop}
          data-always-on-top-button={alwaysOnTop ? 'on' : 'off'}
          onClick={onToggleAlwaysOnTop}
        >
          <Icon name="pin" size={16} />
        </button>
      )}
      {/* The lock is about the open document: not on Home or Settings. */}
      {isMobile && docActive && (
        <button
          className={`icon-btn drag-no hm-readonly-btn${readOnly ? ' active' : ''}`}
          title={readOnly ? t('mobile.readOnlyOff') : t('mobile.readOnlyOn')}
          aria-label={readOnly ? t('mobile.readOnlyOff') : t('mobile.readOnlyOn')}
          aria-pressed={readOnly}
          onClick={onToggleReadOnly}
        >
          <Icon name={readOnly ? 'lock' : 'unlock'} size={18} />
        </button>
      )}
      <button
        className="icon-btn drag-no"
        title={labelWithShortcut(t('welcome.newFile'), 'file.new', effectiveKeybindings)}
        aria-label={t('welcome.newFile')}
        onClick={onNew}
      >
        <Icon name="plus" size={18} />
      </button>
      {!isMobile && (
        <button
          className={`icon-btn drag-no${split ? ' active' : ''}`}
          title={split ? t('split.close') : t('split.toggle')}
          aria-label={split ? t('split.close') : t('split.toggle')}
          aria-pressed={split}
          onClick={onToggleSplit}
        >
          <Icon name="columns" size={16} />
        </button>
      )}
      {assistantTabs.map((name) => (
        <button
          key={name}
          className={`icon-btn drag-no${assistantTab === name ? ' active' : ''}`}
          title={labelWithShortcut(t(`assistant.${name}`), `assistant.${name}`, effectiveKeybindings)}
          aria-label={t(`assistant.${name}`)}
          aria-pressed={assistantTab === name}
          data-assistant-toggle={name}
          onClick={() => onToggleAssistant(name)}
        >
          <Icon name={name === 'chat' ? 'sparkle' : 'terminal'} size={16} />
        </button>
      ))}
      {onToggleImmersive && (
        <button
          className="icon-btn drag-no hm-immersive-btn"
          title={labelWithShortcut(t('cmd.immersive'), 'view.immersive', effectiveKeybindings)}
          aria-label={t('cmd.immersive')}
          onClick={onToggleImmersive}
        >
          <Icon name="expand" size={16} />
        </button>
      )}
      <button
        className="icon-btn drag-no"
        title={labelWithShortcut(t('cmd.palette'), 'view.commandPalette', effectiveKeybindings)}
        aria-label={t('cmd.palette')}
        onClick={onOpenPalette}
      >
        {/* ⌘ means nothing on a phone; there the palette is "search files and commands". */}
        <Icon name={isMobile ? 'search' : 'command'} size={isMobile ? 18 : 16} />
      </button>
      {(window.api.platform === 'win32' || window.api.platform === 'linux') && <WindowControls t={t} />}
    </div>
  )
}
