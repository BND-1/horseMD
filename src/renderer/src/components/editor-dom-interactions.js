import { documentDirection } from './editor-text-direction.js'
import { NodeSelection, TextSelection } from '@milkdown/prose/state'
import { CellSelection } from '@milkdown/prose/tables'
import { keybindingMatchesEvent } from '../lib/commands/keybinding-normalize.js'
import { getEffectiveKeybindingMap } from '../lib/commands/keybinding-store.js'
import { isReadOnlyMutationKey } from './editor-read-only.js'
import {
  exitCodeBlockFromDomEvent,
  topLevelCodeBlockForDom
} from './editor-code-block-exit.js'
import { codeMirrorSelectionInfo } from './editor-codemirror-selection.js'
import { onSelectedBlocks } from './editor-block-range.js'
import { captureEditorContextCopy } from './editor-context-copy.js'
import { headingFoldContext } from './editor-heading-fold.js'
import { tableMenuContext } from './editor-table-insert.js'
import { emptyLineTargets } from './editor-block-gaps.js'
import { insertTargets } from './editor-insert-block.js'
import { canListIndent } from './editor-list-indent.js'
import { alignTargets } from './editor-block-align.js'
import { htmlSpanMenuContext } from './editor-html-span-commands.js'
import { textColorContext } from './editor-text-color.js'
import { readMermaidCodeSource, refreshMermaidPreviewFromCodeBlock } from './editor-mermaid.js'
import { imageMenuContext } from './editor-image-menu.js'
import { localImageAtElement, localImagesIn } from './editor-image-upload.js'

export function mountEditorInteractionBindings({
  view,
  viewRef,
  cleanups,
  markUserEdit,
  onRichEditPending,
  reportActiveBlock,
  setBlock,
  canConvertBlockToList,
  getListConversionContext,
  setCtxMenu,
  getKeybindings,
  getSelectionToolbarEnabled,
  onMarkdownInputIntent,
  isReadOnly,
  // A view action the read-only menu always offers (关闭源码 in the source +
  // preview split): the menu opens even with nothing to copy.
  hasViewMenu
}) {
  const noteUserInteraction = () => {
    view.dom.__horsemdUserInteractionAt = performance.now()
  }

  const updateHighlightActive = () => {
    const currentView = viewRef.current
    let active = false
    if (currentView && currentView.hasFocus()) {
      const { from, $from, empty, to } = currentView.state.selection
      const type = currentView.state.schema.marks.highlight
      if (type) {
        active = empty
          ? ($from.storedMarks || []).some((mark) => mark.type === type)
          : currentView.state.doc.rangeHasMark(from, to, type)
      }
    }
    document.querySelectorAll('.milkdown-toolbar .hm-highlight-item')
      .forEach((button) => button.classList.toggle('active', active))
    // The bar under the「A」shows the selected text's own colour.
    const colorButtons = document.querySelectorAll('.milkdown-toolbar .hm-text-color-item')
    if (colorButtons.length && currentView?.hasFocus()) {
      const { color } = textColorContext(currentView.state)
      colorButtons.forEach((button) => button.style.setProperty('--hm-text-color', color || 'currentColor'))
    }
  }

  // Markdown list input rules consume the space after a typed `-`, `*`, `+`,
  // or `1.`/`1)`. Capture the authored marker during keydown, while the literal
  // marker is still present in the ProseMirror text block. By `beforeinput` the
  // input rule may already have replaced the block with a list, which loses
  // both the user's marker choice and the raw position needed by source preservation.
  // Keep the beforeinput path below as a fallback for non-keyboard insertion
  // (IME/accessibility APIs), but physical typing must take this earlier path.
  const noteListInputRuleIntent = () => {
    const { selection } = view.state
    if (!selection.empty || !selection.$from.parent.isTextblock) return
    const prefix = selection.$from.parent.textBetween(0, selection.$from.parentOffset)
    const marker = prefix.match(/^([-+*]|\d{1,9}[.)])$/)?.[1]
    if (!marker) return
    onMarkdownInputIntent?.({
      type: /^\d/.test(marker) ? 'ordered-list' : 'bullet-list',
      marker
    })
  }

  const exitIsolatedEmptyBulletAfterOrdered = (event) => {
    if (
      event.key !== 'Backspace' ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey
    ) return false

    const currentView = viewRef.current || view
    const state = currentView?.state
    const selection = state?.selection
    if (!state || !selection?.empty) return false
    const { $from } = selection

    // RS-54: ProseMirror's default list keymap joins an isolated empty bullet
    // into an immediately preceding ordered list, changing its type to the next
    // ordered number. HorseMD treats Backspace on this exact boundary as
    // "delete/exit this empty bullet" instead. Keep the guard intentionally
    // narrow so ordinary list lifting, nested lists, task items and non-empty
    // bullets continue to use the editor's native keymap.
    if (
      $from.depth !== 3 ||
      $from.parent.type?.name !== 'paragraph' ||
      $from.parent.content.size !== 0 ||
      $from.node(1)?.type?.name !== 'bullet_list' ||
      $from.node(2)?.type?.name !== 'list_item'
    ) return false

    const list = $from.node(1)
    const item = $from.node(2)
    if (
      list.childCount !== 1 ||
      item.childCount !== 1 ||
      item.firstChild?.type?.name !== 'paragraph' ||
      item.textContent !== '' ||
      item.attrs?.checked != null
    ) return false

    const topIndex = $from.index(0)
    if (topIndex <= 0 || state.doc.child(topIndex - 1)?.type?.name !== 'ordered_list') return false

    const from = $from.before(1)
    const to = $from.after(1)
    const nextTop = topIndex + 1 < state.doc.childCount ? state.doc.child(topIndex + 1) : null
    const paragraphType = state.schema.nodes.paragraph
    if (!paragraphType) return false

    event.preventDefault()
    event.stopImmediatePropagation()

    let tr = state.tr.delete(from, to)
    const reuseNextEmptyParagraph = nextTop?.type === paragraphType && nextTop.content.size === 0
    if (!reuseNextEmptyParagraph) {
      tr = tr.insert(from, paragraphType.create())
    }
    tr = tr.setSelection(TextSelection.create(tr.doc, Math.min(from + 1, tr.doc.content.size)))
    currentView.dispatch(tr)
    onRichEditPending?.(0)
    return true
  }

  const onKeydown = (event) => {
    noteUserInteraction()
    if (isReadOnly?.()) {
      // Keep navigation, selection and copy available. Everything else that can
      // write (including CodeMirror's independent key handler) is stopped at
      // the ProseMirror root during capture.
      if (isReadOnlyMutationKey(event)) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
      return
    }
    markUserEdit()
    if (exitIsolatedEmptyBulletAfterOrdered(event)) return
    const keybindings = getKeybindings?.() || getEffectiveKeybindingMap()
    const platform = window.api?.platform || (navigator.platform?.toLowerCase().includes('mac') ? 'darwin' : 'win32')
    if (
      keybindingMatchesEvent(keybindings['editor.code.exit']?.[0], event, platform) &&
      exitCodeBlockFromDomEvent({ event, view: viewRef.current || view })
    ) {
      onRichEditPending?.()
      return
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey &&
      (event.key === ' ' || event.code === 'Space')) {
      noteListInputRuleIntent()
    }
    if (keybindingMatchesEvent(keybindings['editor.block.paragraph']?.[0], event, platform)) {
      event.preventDefault()
      setBlock('paragraph')
      return
    }
    for (let level = 1; level <= 6; level += 1) {
      if (keybindingMatchesEvent(keybindings[`editor.block.h${level}`]?.[0], event, platform)) {
        event.preventDefault()
        setBlock('h' + level)
        return
      }
    }
  }
  const onContextMenu = (event) => {
    if (window.api?.platform === 'ios' || window.api?.platform === 'android') return
    const keepSelection = onSelectedBlocks(viewRef.current || view, event)
    const copySelection = captureEditorContextCopy(viewRef.current || view, event.target, { keepSelection })
    // An image under the pointer adds the image group (editor-image-menu.js).
    const activeView = viewRef.current || view
    const image = imageMenuContext(event.target, activeView.dom, activeView)
    // Preview remains read-only. CodeMirror owns non-empty code selections:
    // do not collapse them into a neighbouring ProseMirror caret to open a menu.
    if (isReadOnly?.() || copySelection?.kind === 'code') {
      event.preventDefault()
      // Folding is view-only, so a read-only heading still offers it.
      const readView = viewRef.current || view
      const at = copySelection?.kind === 'code' ? null : readView.posAtCoords({ left: event.clientX, top: event.clientY })
      const headingFold = at ? headingFoldContext(readView.state, at.pos) : null
      setCtxMenu(copySelection || headingFold || image || hasViewMenu?.() ? {
        x: event.clientX, y: event.clientY, copySelection, copyOnly: true, headingFold, image,
        // Selected code while editing: 剪切 / 粘贴 too (#200), no block actions.
        editable: !isReadOnly?.()
      } : null)
      return
    }
    // A local image can go to the image host (#196): which one, and how many
    // distinct local images the document has (上传所有本地图片 when > 1).
    if (image && typeof window.api?.uploadLocalImage === 'function') {
      const current = viewRef.current || view
      image.upload = localImageAtElement(current, image.element)
      image.localImages = image.upload ? new Set(localImagesIn(current.state.doc).map((img) => img.src)).size : 0
    }
    // A selection update can make Crepe refresh a table node view. Its internal
    // horizontal scroller is not part of ProseMirror state, so preserve it
    // explicitly before opening the context menu on a far-right column handle.
    const tableBlock = event.target.closest?.('.milkdown-table-block')
    const tableWrapper = tableBlock?.querySelector('.table-wrapper')
    const scrollLeft = tableWrapper?.scrollLeft
    // Selecting a column can replace the whole Crepe table node view. Keep its
    // stable ordinal under this editor root, rather than restoring a detached
    // wrapper from the old node view.
    const tableIndex = tableBlock
      ? [...view.dom.querySelectorAll('.milkdown-table-block')].indexOf(tableBlock)
      : -1
    const restoreTableScroll = () => {
      if (!Number.isFinite(scrollLeft)) return
      const currentDom = viewRef.current?.dom || view.dom
      const nextBlock = tableIndex >= 0
        ? currentDom.querySelectorAll('.milkdown-table-block')[tableIndex]
        : tableBlock
      const nextWrapper = nextBlock?.querySelector('.table-wrapper')
      if (nextWrapper) nextWrapper.scrollLeft = scrollLeft
    }
    event.preventDefault()
    const currentView = viewRef.current
    let listConversion = null
    let blockPos = null
    let blockListConvertible = false
    if (currentView) {
      const at = currentView.posAtCoords({ left: event.clientX, top: event.clientY })
      if (at) {
        blockPos = at.pos
        blockListConvertible = canConvertBlockToList?.(blockPos) === true
        // ProseMirror can report the outer list boundary for a click on an
        // indented item. Resolve the actual DOM list item as a fallback so the
        // context menu can explain why a nested conversion is unavailable.
        const positions = [at.pos]
        try {
          positions.push(currentView.posAtDOM(event.target, 0))
        } catch {
          /* the exact click target is not always a ProseMirror DOM node */
        }
        const listItem = event.target.closest?.('li')
        if (listItem) {
          try {
            positions.push(currentView.posAtDOM(listItem, 0) + 1)
          } catch {
            /* the node may have been refreshed by a table/list node view */
          }
        }
        for (const position of positions) {
          listConversion = getListConversionContext?.(currentView.state, position) || null
          if (listConversion) break
        }
        const domSelection = currentView.dom.ownerDocument.getSelection()
        // A right-click inside selected cells keeps the cells (Typora,
        // spreadsheets). The DOM selection of a CellSelection is the last
        // cell's text only: read below, it turned the cells into that text.
        const selected = currentView.state.selection
        let preservedTextSelection = keepSelection || (selected instanceof CellSelection &&
          selected.ranges.some((range) => at.pos >= range.$from.pos && at.pos <= range.$to.pos))
        // CodeMirror owns its DOM selection and ProseMirror can therefore keep
        // a stale selection in a neighbouring paragraph. Before a block action
        // runs, bridge a collapsed caret only when it belongs to the exact code
        // block that received this context-menu event.
        const clickedCodeBlock = event.target.closest?.('.milkdown-code-block') || null
        if (!keepSelection && clickedCodeBlock && currentView.dom.contains(clickedCodeBlock)) {
          const match = topLevelCodeBlockForDom(currentView, clickedCodeBlock)
          if (match) {
            const codeSelection = domSelection?.isCollapsed
              ? codeMirrorSelectionInfo(currentView, domSelection)
              : null
            const local = codeSelection?.blockPos === match.offset
              ? codeSelection.local
              : 0
            const pmPos = match.offset + 1 + Math.max(
              0,
              Math.min(local, match.node.content.size)
            )
            currentView.dispatch(currentView.state.tr.setSelection(
              TextSelection.create(currentView.state.doc, pmPos)
            ))
            blockPos = pmPos
            blockListConvertible = false
            preservedTextSelection = true
          }
        }
        // ProseMirror normally syncs DOM selection changes immediately. A
        // context-menu event can race that sync on macOS/Windows, though. Read
        // the browser's selected range once here and commit it to editor state
        // before opening actions that depend on it.
        if (!preservedTextSelection && domSelection && !domSelection.isCollapsed &&
          currentView.dom.contains(domSelection.anchorNode) &&
          currentView.dom.contains(domSelection.focusNode)) {
          try {
            const anchor = currentView.posAtDOM(domSelection.anchorNode, domSelection.anchorOffset)
            const head = currentView.posAtDOM(domSelection.focusNode, domSelection.focusOffset)
            // A selected block (an image, a divider: clicked before, or by this
            // very right-click on Windows, whose menu opens on the release)
            // stays that block. As a text range between two blocks it was no
            // valid selection: the menu lost 插入 › 空行 and offered 文本格式.
            if (!(selected instanceof NodeSelection &&
              Math.min(anchor, head) === selected.from && Math.max(anchor, head) === selected.to)) {
              currentView.dispatch(currentView.state.tr.setSelection(
                TextSelection.create(currentView.state.doc, anchor, head)
              ))
            }
            preservedTextSelection = true
          } catch {
            // Fall back to the clicked caret position below for node-view DOM.
          }
        }
        // Right-clicking selected text must keep that range selected. Besides
        // matching native editor behavior, it makes the fallback formatting
        // menu usable when the floating selection toolbar is disabled.
        if (!preservedTextSelection) {
          const $pos = currentView.state.doc.resolve(at.pos)
          currentView.dispatch(currentView.state.tr.setSelection(TextSelection.near($pos)))
        }
        reportActiveBlock()
        const activeSelection = currentView.state.selection
        const showTextFormatting = getSelectionToolbarEnabled?.() === false && !activeSelection.empty &&
          !(activeSelection instanceof NodeSelection && activeSelection.node.isBlock)
        setCtxMenu({
          x: event.clientX,
          y: event.clientY,
          headingFold: headingFoldContext(currentView.state, at.pos),
          table: keepSelection ? null : tableMenuContext(currentView.state),
          emptyLine: emptyLineTargets(currentView.state),
          insert: insertTargets(currentView.state),
          blockAlign: (() => {
            const targets = alignTargets(currentView.state)
            return targets && { enabled: targets.enabled, current: targets.current, blocker: targets.blocker }
          })(),
          direction: documentDirection(currentView.state).any,
          listIndent: canListIndent(currentView.state),
          htmlSpan: htmlSpanMenuContext(currentView.state),
          textColor: textColorContext(currentView.state),
          listConversion,
          blockPos,
          blockListConvertible,
          copySelection,
          image,
          showTextFormatting,
          selection: showTextFormatting
            ? { anchor: activeSelection.anchor, head: activeSelection.head }
            : null
        })
      } else {
        setCtxMenu({ x: event.clientX, y: event.clientY, listConversion, blockPos, blockListConvertible, copySelection, image, showTextFormatting: false, selection: null })
      }
    } else {
      setCtxMenu({ x: event.clientX, y: event.clientY, listConversion, blockPos, blockListConvertible, copySelection, image, showTextFormatting: false, selection: null })
    }
    // The view update and its node-view DOM work can span two animation frames.
    // Restore twice rather than using a fixed timeout, and only for the table
    // that received this context menu.
    let restoreFrames = 0
    const restoreAcrossLayout = () => {
      restoreTableScroll()
      restoreFrames += 1
      if (restoreFrames < 8) requestAnimationFrame(restoreAcrossLayout)
    }
    requestAnimationFrame(restoreAcrossLayout)
  }
  const onSelectionChange = () => {
    const currentView = viewRef.current
    if (!currentView || !currentView.hasFocus()) return
    reportActiveBlock()
    updateHighlightActive()
  }
  const onUserEditIntent = (event) => {
    noteUserInteraction()
    markUserEdit()
    // Milkdown only publishes source-preserving Markdown after its built-in
    // 200ms debounce. `input` is already a real committed DOM mutation, so the
    // app can safely show its unsaved indicator now without serializing on
    // every keystroke. Paste/cut/drop can mutate without an input event on
    // some platforms, so they get the same visual hint.
    if (event.type === 'input' || event.type === 'paste' || event.type === 'cut' || event.type === 'drop') {
      onRichEditPending?.()
    }
    if (
      event.type === 'beforeinput' &&
      event.inputType === 'insertText' &&
      event.data === ' '
    ) {
      noteListInputRuleIntent()
    }
  }
  const onMermaidCodeInput = (event) => {
    const code = event.target.closest?.('.milkdown-code-block .cm-content')
    const block = code?.closest('.milkdown-code-block')
    if (block) refreshMermaidPreviewFromCodeBlock(block, readMermaidCodeSource(code, view))
  }
  const onReadOnlyInput = (event) => {
    if (!isReadOnly?.()) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  let pressInEditor = false
  const onPointerDown = (event) => {
    view.dom.__horsemdLastPointerDown = { left: event.clientX, top: event.clientY, at: Date.now() }
    noteUserInteraction()
    pressInEditor = true
    // Preview-side pointer interactions may select/copy or establish scroll
    // ownership, but they are not edits and must never produce a dirty state.
    if (!isReadOnly?.()) markUserEdit(undefined, { pointer: true })
  }
  // A press that edits on its release — Crepe's image resize handle sets the
  // ratio in its window pointerup — can outlast the mark the press made
  // (8 s): a resize held longer was not taken for an edit, so it never
  // synced, the tab stayed clean and a save lost it (Windows test,
  // 2026-11-29). The release renews the mark. Window capture: before Crepe's
  // own window listener, wherever the pointer is let go.
  const onPointerUp = (event) => {
    if (!pressInEditor) return
    if (event.type !== 'pointercancel' && !isReadOnly?.()) markUserEdit(undefined, { pointer: true })
    pressInEditor = false
  }

  view.dom.addEventListener('keydown', onKeydown, true)
  view.dom.addEventListener('beforeinput', onReadOnlyInput, true)
  view.dom.addEventListener('paste', onReadOnlyInput, true)
  view.dom.addEventListener('drop', onReadOnlyInput, true)
  view.dom.addEventListener('cut', onReadOnlyInput, true)
  view.dom.addEventListener('beforeinput', onUserEditIntent, true)
  view.dom.addEventListener('input', onUserEditIntent, true)
  view.dom.addEventListener('input', onMermaidCodeInput, true)
  view.dom.addEventListener('paste', onUserEditIntent, true)
  view.dom.addEventListener('drop', onUserEditIntent, true)
  view.dom.addEventListener('cut', onUserEditIntent, true)
  view.dom.addEventListener('compositionend', onUserEditIntent, true)
  // Crepe's task-list label toggles on pointerdown and prevents the compatible
  // mousedown event. Capture pointerdown at the editor root so that checkbox
  // attribute transactions enter the same markdownUpdated/save path as typing.
  view.dom.addEventListener('pointerdown', onPointerDown, true)
  view.dom.addEventListener('mousedown', onPointerDown, true)
  window.addEventListener('pointerup', onPointerUp, true)
  window.addEventListener('pointercancel', onPointerUp, true)
  view.dom.addEventListener('contextmenu', onContextMenu)
  cleanups.push(() => view.dom.removeEventListener('keydown', onKeydown, true))
  cleanups.push(() => view.dom.removeEventListener('beforeinput', onReadOnlyInput, true))
  cleanups.push(() => view.dom.removeEventListener('paste', onReadOnlyInput, true))
  cleanups.push(() => view.dom.removeEventListener('drop', onReadOnlyInput, true))
  cleanups.push(() => view.dom.removeEventListener('cut', onReadOnlyInput, true))
  cleanups.push(() => view.dom.removeEventListener('beforeinput', onUserEditIntent, true))
  cleanups.push(() => view.dom.removeEventListener('input', onUserEditIntent, true))
  cleanups.push(() => view.dom.removeEventListener('input', onMermaidCodeInput, true))
  cleanups.push(() => view.dom.removeEventListener('paste', onUserEditIntent, true))
  cleanups.push(() => view.dom.removeEventListener('drop', onUserEditIntent, true))
  cleanups.push(() => view.dom.removeEventListener('cut', onUserEditIntent, true))
  cleanups.push(() => view.dom.removeEventListener('compositionend', onUserEditIntent, true))
  cleanups.push(() => view.dom.removeEventListener('pointerdown', onPointerDown, true))
  cleanups.push(() => view.dom.removeEventListener('mousedown', onPointerDown, true))
  cleanups.push(() => window.removeEventListener('pointerup', onPointerUp, true))
  cleanups.push(() => window.removeEventListener('pointercancel', onPointerUp, true))
  cleanups.push(() => view.dom.removeEventListener('contextmenu', onContextMenu))

  document.addEventListener('selectionchange', onSelectionChange)
  cleanups.push(() => document.removeEventListener('selectionchange', onSelectionChange))

  return { updateHighlightActive }
}
