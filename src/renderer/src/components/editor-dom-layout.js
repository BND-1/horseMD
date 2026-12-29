import { isRtl } from './editor-text-direction.js'
import { TextSelection } from '@milkdown/prose/state'
import { TableMap, cellAround } from '@milkdown/prose/tables'
import { mountTableActionMenuRetention } from './editor-table-action-menu.js'
import { mountBlockGaps } from './editor-block-gaps.js'
import { createDragSelect } from './editor-drag-select.js'
import { mountTableInsertButtons } from './editor-table-insert-buttons.js'
import { mountTableViewportScrollbar } from './editor-table-viewport-scrollbar.js'

const clamp = (value, min, max) => {
  if (max < min) return min
  return Math.min(max, Math.max(min, value))
}

const readColumnWidths = (table) => {
  const widths = []
  for (const row of table.rows) {
    let column = 0
    for (const cell of row.cells) {
      const span = Math.max(1, Number.parseInt(cell.getAttribute('colspan') || '1', 10) || 1)
      const values = (cell.getAttribute('data-colwidth') || '')
        .split(',')
        .map((value) => Number.parseInt(value, 10))
      for (let index = 0; index < span; index += 1) {
        if (Number.isFinite(values[index]) && values[index] > 0) {
          widths[column + index] = values[index]
        }
      }
      column += span
    }
  }
  return widths
}

const readRenderedColumnWidths = (table) => {
  const widths = []
  for (const row of table.rows) {
    let column = 0
    for (const cell of row.cells) {
      const span = Math.max(1, Number.parseInt(cell.getAttribute('colspan') || '1', 10) || 1)
      const measured = cell.getBoundingClientRect().width / span
      for (let index = 0; index < span; index += 1) {
        widths[column + index] = Math.max(widths[column + index] || 0, measured)
      }
      column += span
    }
  }
  return widths
}

// 宽表自动换行: the table is as wide as the text, a dragged edge divides that
// width anew between the two columns beside it (#215; Word, Google Docs).
const fitsText = () => document.body.classList.contains('hm-table-auto-wrap')

// `shares`: the columns' parts of the whole, used by 宽表自动换行 (app.css).
const applyColumnGroupWidths = (table, widths, shares = widths) => {
  const wrapper = table.closest('.table-wrapper')
  const pendingScrollLeft = wrapper?.__horsemdTableScrollLeft
  const scrollLeft = Number.isFinite(pendingScrollLeft)
    ? pendingScrollLeft
    : wrapper?.scrollLeft ?? 0
  let colgroup = table.querySelector('colgroup.hm-column-widths')
  if (!colgroup) {
    colgroup = document.createElement('colgroup')
    colgroup.className = 'hm-column-widths'
    table.insertBefore(colgroup, table.firstChild)
  }
  while (colgroup.children.length < widths.length) {
    colgroup.appendChild(document.createElement('col'))
  }
  while (colgroup.children.length > widths.length) {
    colgroup.lastElementChild?.remove()
  }
  widths.forEach((width, index) => {
    const col = colgroup.children[index]
    const cssWidth = `${width}px`
    if (col.style.width !== cssWidth) col.style.width = cssWidth
  })
  const whole = shares?.reduce((total, width) => total + width, 0)
  if (shares) shares.forEach((width, index) => colgroup.children[index].style.setProperty('--hm-col-share', `${width / whole * 100}%`))
  table.toggleAttribute('data-hm-column-shares', Boolean(shares))

  const tableWidth = `${Math.ceil(widths.reduce((total, width) => total + width, 0))}px`
  if (table.style.width !== tableWidth) table.style.width = tableWidth
  if (table.style.minWidth !== tableWidth) table.style.minWidth = tableWidth

  // Crepe owns this table node view. Updating its colgroup must not make a wide
  // table jump back to the first column while the user is working at the end.
  if (wrapper) {
    const restoreScroll = () => {
      wrapper.scrollLeft = Math.min(scrollLeft, Math.max(0, wrapper.scrollWidth - wrapper.clientWidth))
    }
    restoreScroll()
    requestAnimationFrame(restoreScroll)
  }
}

const getColumnResizeInfo = (view, cellPos) => {
  try {
    const $cell = view.state.doc.resolve(cellPos)
    const table = $cell.node(-1)
    const cell = $cell.nodeAfter
    if (!table || !cell || table.type.name !== 'table') return null
    const tableStart = $cell.start(-1)
    const map = TableMap.get(table)
    const column = map.colCount($cell.pos - tableStart) + cell.attrs.colspan - 1
    if (column < 0 || column >= map.width) return null
    return { cellPos, column }
  } catch {
    return null
  }
}

// `side`: 'left' = the cell's first edge (its right one from right to left).
const getColumnResizeAtPointer = (view, event, side, rtl = false) => {
  try {
    // Match prosemirror-tables' edge lookup: sample a few pixels inside the
    // cell, then resolve the actual cell position instead of relying on its
    // asynchronous hover plugin state.
    const point = view.posAtCoords({
      left: event.clientX + ((side === 'left') !== rtl ? 5 : -5),
      top: event.clientY
    })
    if (!point) return null
    const $cell = cellAround(view.state.doc.resolve(point.pos))
    if (!$cell) return null
    if (side === 'right') return getColumnResizeInfo(view, $cell.pos)

    const table = $cell.node(-1)
    const tableStart = $cell.start(-1)
    const map = TableMap.get(table)
    const mapIndex = map.map.indexOf($cell.pos - tableStart)
    if (mapIndex < 0 || mapIndex % map.width === 0) return null
    return getColumnResizeInfo(view, tableStart + map.map[mapIndex - 1])
  } catch {
    return null
  }
}

// This mirrors prosemirror-tables' internal updateColumnWidth. Crepe replaces
// the default TableView, so its native live-resize path has no persistent
// colgroup to update. Keeping the final transaction here lets the preview stay
// DOM-only while retaining the standard data-colwidth document format.
// `widths`: by column; the others stay as they are.
const persistColumnWidths = (view, resize, widths, beforeDispatch = null) => {
  const $cell = view.state.doc.resolve(resize.cellPos)
  const table = $cell.node(-1)
  const map = TableMap.get(table)
  const tableStart = $cell.start(-1)
  const tr = view.state.tr
  for (const pos of new Set(map.map)) {
    const { attrs } = table.nodeAt(pos)
    const first = map.colCount(pos)
    const colwidth = Array.from({ length: attrs.colspan }, (_, index) => widths[first + index] ?? attrs.colwidth?.[index] ?? 0)
    if (colwidth.every((width, index) => width === (attrs.colwidth?.[index] ?? 0))) continue
    tr.setNodeMarkup(tableStart + pos, null, { ...attrs, colwidth })
  }
  if (!tr.docChanged) return false
  if (typeof beforeDispatch === 'function') beforeDispatch()
  view.dispatch(tr)
  return true
}

// A column added since has no width of its own: an average one. With only a
// few set (dragged while tables scrolled) they say nothing about the rest.
const columnShares = (stored, columns) => {
  const known = stored.filter(Boolean)
  if (known.length <= columns - known.length) return null
  const average = known.reduce((total, width) => total + width, 0) / known.length
  return Array.from({ length: columns }, (_, index) => stored[index] || average)
}

const syncRenderedTableColumnWidths = (host) => {
  host.querySelectorAll('.milkdown-table-block table.children').forEach((table) => {
    const storedWidths = readColumnWidths(table)
    const hasStoredWidths = storedWidths.some(Boolean)
    if (!hasStoredWidths) {
      if (table.dataset.hmColumnPreview === 'true') return
      if (table.dataset.hmColumnWidths !== 'true') return
      table.querySelector('colgroup.hm-column-widths')?.remove()
      table.style.removeProperty('width')
      table.style.removeProperty('min-width')
      delete table.dataset.hmColumnWidths
      table.removeAttribute('data-hm-column-shares')
      return
    }

    // Crepe renders tables without the colgroup used by ProseMirror's default
    // TableView. Use each currently rendered column as the fallback for columns
    // the user has not resized, and use data-colwidth for the columns they did.
    const renderedWidths = readRenderedColumnWidths(table)
    const columnWidths = Array.from({ length: Math.max(storedWidths.length, renderedWidths.length) }, (_, index) => (
      storedWidths[index] || renderedWidths[index] || 1
    ))
    table.dataset.hmColumnWidths = 'true'
    applyColumnGroupWidths(table, columnWidths, columnShares(storedWidths, columnWidths.length))
  })
}

const getColumnBoundary = (table, column) => {
  for (const row of table.rows) {
    let currentColumn = 0
    for (const cell of row.cells) {
      const span = Math.max(1, Number.parseInt(cell.getAttribute('colspan') || '1', 10) || 1)
      if (column >= currentColumn && column < currentColumn + span) {
        const rect = cell.getBoundingClientRect()
        return isRtl(table) ? rect.left : rect.right
      }
      currentColumn += span
    }
  }
  return null
}

const mountSlashMenuBounds = ({ host, scrollEl, cleanups }) => {
  const margin = 8
  let raf = 0

  const schedule = () => {
    if (raf) return
    raf = requestAnimationFrame(() => {
      raf = 0
      fix()
    })
  }

  const fix = () => {
    const menu = host.querySelector('.milkdown-slash-menu[data-show="true"]')
    if (!menu || menu.offsetParent === null) return
    const rect = menu.getBoundingClientRect()
    if (!rect.width || !rect.height) return

    const boundsRect = scrollEl?.getBoundingClientRect?.()
    const safe = {
      left: Math.max(0, boundsRect?.left ?? 0) + margin,
      top: Math.max(0, boundsRect?.top ?? 0) + margin,
      right: Math.min(window.innerWidth, boundsRect?.right ?? window.innerWidth) - margin,
      bottom: Math.min(window.innerHeight, boundsRect?.bottom ?? window.innerHeight) - margin
    }
    if (safe.right <= safe.left || safe.bottom <= safe.top) return

    const left = Number.parseFloat(menu.style.left || '0')
    const top = Number.parseFloat(menu.style.top || '0')
    let nextLeft = left
    let nextTop = top
    if (rect.left < safe.left) nextLeft += safe.left - rect.left
    else if (rect.right > safe.right) nextLeft -= rect.right - safe.right
    if (rect.top < safe.top) nextTop += safe.top - rect.top
    else if (rect.bottom > safe.bottom) nextTop -= rect.bottom - safe.bottom

    nextLeft = clamp(nextLeft, left + safe.left - rect.left, left + safe.right - rect.right)
    nextTop = clamp(nextTop, top + safe.top - rect.top, top + safe.bottom - rect.bottom)
    if (Math.abs(nextLeft - left) > 0.5) menu.style.left = `${Math.round(nextLeft)}px`
    if (Math.abs(nextTop - top) > 0.5) menu.style.top = `${Math.round(nextTop)}px`

    const groups = menu.querySelector('.menu-groups')
    if (groups) {
      const previousMaxHeight = groups.style.maxHeight
      const tabHeight = menu.querySelector('.tab-group')?.getBoundingClientRect?.().height || 0
      const available = Math.max(96, safe.bottom - safe.top - tabHeight - 16)
      const nextMaxHeight = `${Math.min(420, Math.floor(available))}px`
      groups.style.maxHeight = nextMaxHeight
      if (previousMaxHeight !== nextMaxHeight) schedule()
    }
  }

  const observer = new MutationObserver(schedule)
  observer.observe(host, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'data-show']
  })
  window.addEventListener('resize', schedule)
  scrollEl?.addEventListener('scroll', schedule, { passive: true })
  cleanups.push(() => {
    if (raf) cancelAnimationFrame(raf)
    observer.disconnect()
    window.removeEventListener('resize', schedule)
    scrollEl?.removeEventListener('scroll', schedule)
  })
}

const mountTableHandleBounds = ({ view, host, scrollEl, cleanups, markUserEdit, onRichEditPending }) => {
  if (!scrollEl) return
  const margin = 8
  const resizeHoldMs = 220
  // Sideways movement from a column edge that starts a resize at once, and
  // the band on each side of the line that is the edge (Crepe uses 8 px; at
  // 6 px a real press ~6 px off the line selected text instead, Air trace
  // 2026-11-23). Only a vertical move of more than `resizeVerticalCancel`
  // with no sideways movement yet is not a resize.
  const resizeDragStart = 2
  const resizeVerticalCancel = 10
  const edgeZone = 8
  let raf = 0
  let resizeIntent = null
  let tableControlScrollGuard = null
  let needsColumnWidthSync = true

  const setTranslate = (element, x, y) => {
    const next = x || y ? `${Math.round(x)}px ${Math.round(y)}px` : ''
    if (element.style.translate !== next) element.style.translate = next
  }

  const getTranslate = (element) => {
    const [x = '0', y = '0'] = element.style.translate.split(/\s+/)
    return [Number.parseFloat(x) || 0, Number.parseFloat(y) || 0]
  }

  const fitShift = (start, end, safeStart, safeEnd) => (
    clamp(0, safeStart - start, safeEnd - end)
  )

  const updateResizeGuide = (intent) => {
    const guide = intent.guide
    if (!guide || !intent.table.isConnected) return
    const tableRect = intent.table.getBoundingClientRect()
    const boundary = getColumnBoundary(intent.table, intent.resize.column)
    if (!tableRect.height || boundary == null) return
    guide.style.left = `${Math.round(boundary)}px`
    guide.style.top = `${Math.round(tableRect.top)}px`
    guide.style.height = `${Math.round(tableRect.height)}px`
  }

  const removeResizeGuide = (intent) => intent?.guide?.remove()

  // Live collection: reading it costs nothing until tables exist.
  const tableBlocks = host.getElementsByClassName('milkdown-table-block')
  const tableQueryAll = (selector) => [...tableBlocks].flatMap((block) => [...block.querySelectorAll(selector)])

  const fix = () => {
    raf = 0
    // Everything below is about table controls. It runs on every DOM change
    // and selection change, so a document without tables returns at once —
    // no whole-document query and no forced layout per keystroke.
    if (!tableBlocks.length) {
      needsColumnWidthSync = false
      return
    }
    if (needsColumnWidthSync) {
      // Crepe owns the table node view instead of ProseMirror's default
      // TableView, so it needs a colgroup only after a table transaction. Do
      // not rewrite it for ordinary hover and scroll events.
      syncRenderedTableColumnWidths(host)
      needsColumnWidthSync = false
    }
    const scrollRect = scrollEl.getBoundingClientRect()
    const safe = {
      left: Math.max(0, scrollRect.left) + margin,
      top: Math.max(0, scrollRect.top) + margin,
      right: Math.min(window.innerWidth, scrollRect.right) - margin,
      bottom: Math.min(window.innerHeight, scrollRect.bottom) - margin
    }

    for (const block of [...tableBlocks]) {
      const controlsOpen = !!block.querySelector('.button-group[data-show="true"]')
      block.classList.toggle('hm-table-controls-open', controlsOpen)
    }

    // Crepe positions its add-column/add-row indicator relative to its internal
    // wrapper. Table margins and scrolling can leave that indicator starting
    // above the visible grid. Snap it to the actual table bounds so the yellow
    // line covers the column/row boundary it represents.
    tableQueryAll('.line-handle').forEach((handle) => {
      if (handle.dataset.show !== 'true' || handle.offsetParent === null) {
        setTranslate(handle, 0, 0)
        return
      }
      const block = handle.closest('.milkdown-table-block')
      const table = block?.querySelector('table.children')
      const tableRect = table?.getBoundingClientRect()
      if (!tableRect?.width || !tableRect.height) return

      const [previousShiftX, previousShiftY] = getTranslate(handle)
      const handleRect = handle.getBoundingClientRect()
      const rawLeft = handleRect.left - previousShiftX
      const rawTop = handleRect.top - previousShiftY
      if (handle.dataset.role === 'y-line-drag-handle') {
        handle.style.height = `${Math.round(tableRect.height)}px`
        setTranslate(handle, 0, tableRect.top - rawTop)
      } else if (handle.dataset.role === 'x-line-drag-handle') {
        handle.style.width = `${Math.round(tableRect.width)}px`
        setTranslate(handle, tableRect.left - rawLeft, 0)
      }
    })

    tableQueryAll('.line-handle').forEach((handle) => {
      const button = handle.querySelector('.add-button')
      if (!button) return
      if (handle.dataset.show !== 'true' || handle.offsetParent === null) {
        setTranslate(button, 0, 0)
        return
      }
      const wrapperRect = handle.closest('.table-wrapper')?.getBoundingClientRect()
      if (!wrapperRect) return
      const buttonRect = button.getBoundingClientRect()
      const [previousShiftX, previousShiftY] = getTranslate(button)
      const rawLeft = buttonRect.left - previousShiftX
      const rawRight = buttonRect.right - previousShiftX
      const rawTop = buttonRect.top - previousShiftY
      const rawBottom = buttonRect.bottom - previousShiftY
      const buttonSafe = {
        left: Math.max(safe.left, wrapperRect.left) + 2,
        top: Math.max(safe.top, wrapperRect.top) + 2,
        right: Math.min(safe.right, wrapperRect.right) - 2,
        bottom: Math.min(safe.bottom, wrapperRect.bottom) - 2
      }
      const shiftX = fitShift(rawLeft, rawRight, buttonSafe.left, buttonSafe.right)
      const shiftY = fitShift(rawTop, rawBottom, buttonSafe.top, buttonSafe.bottom)
      setTranslate(button, shiftX, shiftY)
    })

    tableQueryAll('.cell-handle').forEach((handle) => {
      const group = handle.querySelector('.button-group')
      if (handle.dataset.show !== 'true' || handle.offsetParent === null) {
        setTranslate(handle, 0, 0)
        if (group) {
          group.classList.remove('hm-table-menu-below')
          setTranslate(group, 0, 0)
        }
        return
      }

      const block = handle.closest('.milkdown-table-block')
      const blockRect = block?.getBoundingClientRect()
      const wrapperRect = block?.querySelector('.table-wrapper')?.getBoundingClientRect()
      const horizontalSafe = {
        left: Math.max(safe.left, (blockRect?.left ?? safe.left) + margin),
        right: Math.min(safe.right, (blockRect?.right ?? safe.right) - margin)
      }
      const handleHorizontalSafe = handle.dataset.role === 'row-drag-handle'
        ? safe
        : horizontalSafe
      if (handleHorizontalSafe.right <= handleHorizontalSafe.left) return

      let handleRect = handle.getBoundingClientRect()
      const [previousShiftX, previousShiftY] = getTranslate(handle)
      const rawRect = {
        left: handleRect.left - previousShiftX,
        right: handleRect.right - previousShiftX,
        top: handleRect.top - previousShiftY,
        bottom: handleRect.bottom - previousShiftY
      }
      if (handle.dataset.role === 'col-drag-handle') {
        const safeBottom = Math.min(safe.bottom, (blockRect?.bottom ?? safe.bottom) - margin)
        const rawCenterX = (rawRect.left + rawRect.right) / 2
        const headerCell = [...(block?.querySelectorAll('th') || [])].reduce((closest, cell) => {
          const rect = cell.getBoundingClientRect()
          const distance = Math.abs(rect.left + rect.width / 2 - rawCenterX)
          return !closest || distance < closest.distance ? { rect, distance } : closest
        }, null)?.rect
        const preferredLeft = headerCell
          ? headerCell.left + (headerCell.width - handleRect.width) / 2
          : rawRect.left
        const preferredTop = headerCell
          ? headerCell.top - handleRect.height / 2
          : rawRect.top
        const targetLeft = clamp(
          preferredLeft,
          horizontalSafe.left,
          horizontalSafe.right - handleRect.width
        )
        const targetTop = clamp(preferredTop, safe.top, safeBottom - handleRect.height)
        const shiftX = targetLeft - rawRect.left
        const shiftY = targetTop - rawRect.top
        setTranslate(handle, shiftX, shiftY)
        handleRect = handle.getBoundingClientRect()
      } else {
        // Keep the row handle in the editor gutter instead of over the first
        // table column. Crepe's `placement: left` puts half of the handle over
        // the row boundary; the old wrapper-based clamp then moved the whole
        // control into the table. Prefer the narrow external strip immediately
        // left of the wrapper, but fall back to the viewport when a narrow
        // window leaves no room for that strip.
        const wrapperLeft = wrapperRect?.left
        const externalRight = Number.isFinite(wrapperLeft)
          ? wrapperLeft - margin
          : horizontalSafe.right
        const externalLeft = externalRight - handleRect.width
        const hasExternalSpace = externalLeft >= handleHorizontalSafe.left
        const handleSafeLeft = hasExternalSpace ? externalLeft : handleHorizontalSafe.left
        const handleSafeRight = hasExternalSpace ? externalRight : handleHorizontalSafe.right
        const shiftX = fitShift(rawRect.left, rawRect.right, handleSafeLeft, handleSafeRight)
        setTranslate(handle, shiftX, 0)
        handleRect = handle.getBoundingClientRect()
      }

      if (!group || group.dataset.show !== 'true' || group.offsetParent === null) return
      let menuHorizontalSafe = block?.classList.contains('hm-table-controls-open') ? safe : handleHorizontalSafe
      if (handle.dataset.role === 'row-drag-handle' && wrapperRect) {
        // Keep the row action menu beside the row handle as well. Without this
        // separate interval, the menu's general viewport clamp can move it back
        // over the first column when the delete action is shown.
        const externalRight = wrapperRect.left - margin
        const externalLeft = externalRight - group.offsetWidth
        const viewportSafe = menuHorizontalSafe
        if (externalLeft >= viewportSafe.left) {
          menuHorizontalSafe = { left: externalLeft, right: externalRight }
        }
      }
      const groupHeight = group.offsetHeight
      const verticalSafe = block?.classList.contains('hm-table-controls-open')
        ? { top: safe.top, bottom: safe.bottom }
        : {
            top: Math.max(safe.top, (blockRect?.top ?? safe.top) + margin),
            bottom: Math.min(safe.bottom, (blockRect?.bottom ?? safe.bottom) - margin)
          }
      const spaceAbove = handleRect.top - verticalSafe.top
      const spaceBelow = verticalSafe.bottom - handleRect.bottom
      const placeBelow = spaceAbove < groupHeight + margin &&
        (spaceBelow >= groupHeight + margin || spaceBelow > spaceAbove)
      group.classList.toggle('hm-table-menu-below', placeBelow)

      const [previousGroupShiftX, previousGroupShiftY] = getTranslate(group)
      const groupRect = group.getBoundingClientRect()
      const rawLeft = groupRect.left - previousGroupShiftX
      const rawTop = groupRect.top - previousGroupShiftY
      const preferredLeft = handleRect.left + (handleRect.width - groupRect.width) / 2
      const preferredTop = placeBelow
        ? handleRect.bottom + margin
        : handleRect.top - groupRect.height - margin
      const targetLeft = clamp(
        preferredLeft,
        menuHorizontalSafe.left,
        menuHorizontalSafe.right - groupRect.width
      )
      const targetTop = clamp(
        preferredTop,
        verticalSafe.top,
        verticalSafe.bottom - groupRect.height
      )
      const shiftX = targetLeft - rawLeft
      const shiftY = targetTop - rawTop
      setTranslate(group, shiftX, shiftY)
    })

    if (resizeIntent?.active) updateResizeGuide(resizeIntent)
  }

  const schedule = ({ syncColumnWidths = false } = {}) => {
    if (syncColumnWidths) needsColumnWidthSync = true
    if (raf) return
    raf = requestAnimationFrame(fix)
  }

  // Selecting a column, clicking one of its floating actions, or clicking a
  // cell can update the table node view. The new `.table-wrapper` starts at
  // scrollLeft=0 even when the old wrapper was at the far right, which makes
  // the interaction appear to jump the table back to its first columns.
  // Capture the table's ordinal
  // before Milkdown handles pointerdown. The scroll listener below restores the
  // position synchronously when the browser performs its automatic selection
  // scroll, while the following layout frames cover a wrapper replacement.
  const getTableWrapper = (tableIndex) =>
    host.querySelectorAll('.milkdown-table-block')[tableIndex]?.querySelector('.table-wrapper')

  const restoreTableControlScroll = (guard) => {
    const wrapper = getTableWrapper(guard.tableIndex)
    if (!wrapper) return
    wrapper.__horsemdTableScrollLeft = guard.scrollLeft
    wrapper.scrollLeft = Math.min(
      guard.scrollLeft,
      Math.max(0, wrapper.scrollWidth - wrapper.clientWidth)
    )
  }

  // ProseMirror's selection transaction can call scrollToSelection directly,
  // before a browser scroll event is emitted. Intercept that path while a table
  // control click is active, otherwise the scroll listener below is too late to
  // prevent a one-frame flash at scrollLeft=0.
  const previousHandleScrollToSelection = view.props.handleScrollToSelection
  const handleTableScrollToSelection = (currentView) => {
    const guard = currentView.dom.__horsemdTableScrollGuard
    if (!guard) return typeof previousHandleScrollToSelection === 'function'
      ? previousHandleScrollToSelection(currentView)
      : false
    restoreTableControlScroll(guard)
    return true
  }
  view.setProps({ handleScrollToSelection: handleTableScrollToSelection })
  const originalScrollToSelection = view.scrollToSelection
  view.scrollToSelection = function horsemdScrollToSelection() {
    const guard = this.dom.__horsemdTableScrollGuard
    if (guard) {
      restoreTableControlScroll(guard)
      return
    }
    return originalScrollToSelection.call(this)
  }

  const preserveTableControlScroll = (event) => {
    const documentAction = event.target.closest?.(
      '.milkdown-table-block .button-group button, ' +
      '.milkdown-table-block .line-handle .add-button'
    )
    if (documentAction && host.contains(documentAction)) {
      if (Array.isArray(globalThis.__hmTableActionTrace)) {
        globalThis.__hmTableActionTrace.push({
          type: event.type,
          className: documentAction.className || '',
          tagName: documentAction.tagName || ''
        })
      }
      // TableBlock stops pointerdown propagation on its internal handles, so
      // the editor-root edit-intent listener cannot see these structural
      // commands. Mark the real action here before Milkdown dispatches the
      // delete/align/add transaction, otherwise rich DOM and authored source
      // diverge without a dirty state or a save entry point.
      markUserEdit()
      onRichEditPending?.()
    }

    const interaction = event.target.closest?.(
      '.milkdown-table-block .cell-handle, .milkdown-table-block .line-handle, ' +
      '.milkdown-table-block th, .milkdown-table-block td'
    )
    if (!interaction || !host.contains(interaction)) return
    const block = interaction.closest('.milkdown-table-block')
    const wrapper = block?.querySelector('.table-wrapper')
    if (!block || !wrapper) return
    const tableIndex = [...host.querySelectorAll('.milkdown-table-block')].indexOf(block)
    const scrollLeft = wrapper.scrollLeft
    if (tableIndex < 0 || !Number.isFinite(scrollLeft)) return

    // The same press (pointerdown, then mousedown / click) keeps the guard it
    // started; a guard the user already released by scrolling stays released.
    if (event.type !== 'pointerdown' && tableControlScrollGuard?.tableIndex === tableIndex) return
    if (event.type !== 'pointerdown' && releasedPress && Date.now() - releasedPress < 1000) return
    releasedPress = 0
    const guard = { tableIndex, scrollLeft, frames: 0, x: event.clientX, y: event.clientY }
    tableControlScrollGuard = guard
    view.dom.__horsemdTableScrollGuard = guard
    let frames = 0
    const restoreAcrossLayout = () => {
      if (tableControlScrollGuard !== guard) return
      restoreTableControlScroll(guard)
      frames += 1
      guard.frames = frames
      if (frames < 16) requestAnimationFrame(restoreAcrossLayout)
      else dropTableControlScrollGuard(guard)
    }
    requestAnimationFrame(restoreAcrossLayout)
  }

  const dropTableControlScrollGuard = (guard = tableControlScrollGuard) => {
    if (!guard || tableControlScrollGuard !== guard) return
    tableControlScrollGuard = null
    if (view.dom.__horsemdTableScrollGuard === guard) {
      delete view.dom.__horsemdTableScrollGuard
    }
    const wrapper = getTableWrapper(guard.tableIndex)
    if (wrapper?.__horsemdTableScrollLeft === guard.scrollLeft) {
      delete wrapper.__horsemdTableScrollLeft
    }
  }

  // The guard is for a CLICK (a tap or press that stays put). A press that
  // becomes a swipe, a drag selection or a wheel scroll is the user scrolling
  // the table: holding it at the press position for 16 frames pulled every
  // swipe on a phone back to where it started (the first ~14 scroll events of
  // each swipe were reset; on a slow phone the whole swipe), and a trackpad
  // scroll right after a click did the same on desktop. Browsers make the
  // same distinction: pointercancel = the touch became a pan.
  let releasedPress = 0
  const releaseOnScrollGesture = (event) => {
    const guard = tableControlScrollGuard
    if (!guard) return
    // A mouse moving after its click (no button held) and a vertical wheel are
    // not scrolling this table: the click's node view swap may still come.
    if (event.type === 'pointermove' && !event.buttons) return
    if (event.type === 'wheel' && !event.shiftKey && Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
    if (event.type === 'pointermove' || event.type === 'touchmove') {
      const point = event.touches?.[0] || event
      if (!Number.isFinite(point.clientX) || !Number.isFinite(guard.x)) return
      if (Math.hypot(point.clientX - guard.x, point.clientY - guard.y) < 6) return
    }
    releasedPress = Date.now()
    dropTableControlScrollGuard(guard)
  }

  const onTableScroll = (event) => {
    if (
      tableControlScrollGuard &&
      event.target?.matches?.('.table-wrapper')
    ) {
      // This runs during the native scroll event, before the next paint. Do not
      // wait for requestAnimationFrame: the user must never see the temporary
      // scrollLeft=0 produced by ProseMirror's selection transaction.
      restoreTableControlScroll(tableControlScrollGuard)
    }
    schedule()
  }

  const onTablePointer = (event) => {
    if (event.target.closest?.('.milkdown-table-block')) schedule()
  }
  // The cell under the pointer; through Crepe's 1 px boundary line (it lies
  // on the edge being grabbed) too.
  const cellAtPointer = (event) => {
    const direct = event.target.closest?.('.milkdown-table-block th, .milkdown-table-block td')
    if (direct) return direct
    if (!event.target.closest?.('.milkdown-table-block .line-handle[data-role="y-line-drag-handle"]')) return null
    for (const el of document.elementsFromPoint(event.clientX, event.clientY)) {
      const cell = el.closest?.('.milkdown-table-block th, .milkdown-table-block td')
      if (cell && host.contains(cell)) return cell
    }
    return null
  }
  // A column edge that can be dragged: any cell's right edge, a left edge
  // after the first column. The table's own right edge only where it may grow.
  const resizableEdge = (event, cell) => {
    const rect = cell.getBoundingClientRect()
    const [first, last] = isRtl(cell) ? [rect.right, rect.left] : [rect.left, rect.right]
    if (Math.abs(last - event.clientX) <= edgeZone) return !fitsText() || Boolean(cell.nextElementSibling)
    return Math.abs(event.clientX - first) <= edgeZone && cell.cellIndex > 0
  }
  let edgeBlock = null
  const setEdgeBlock = (block) => {
    if (edgeBlock === block) return
    edgeBlock?.classList.remove('hm-col-edge')
    edgeBlock = block
    edgeBlock?.classList.add('hm-col-edge')
  }
  const onEdgeHover = (event) => {
    if (event.buttons || resizeIntent?.active) return
    if (!view.editable) return setEdgeBlock(null)
    const cell = cellAtPointer(event)
    setEdgeBlock(cell && resizableEdge(event, cell) ? cell.closest('.milkdown-table-block') : null)
  }

  const clearResizeIntent = () => {
    if (!resizeIntent) return null
    const intent = resizeIntent
    resizeIntent = null
    if (intent.timer) clearTimeout(intent.timer)
    window.removeEventListener('mousemove', intent.onMove, true)
    window.removeEventListener('mouseup', intent.onMouseUp, true)
    return intent
  }

  // A column boundary resizes like Notion / Feishu / Word (#181: the old
  // hold-to-resize was never found): the pointer shows col-resize there, and a
  // press that moves sideways resizes at once (holding still ~0.2 s also
  // enters resize mode, as before). A click without movement changes nothing;
  // Crepe's add-column「+」sits above the header on the same line.
  const onColumnResizeMouseDown = (event) => {
    if (event.button !== 0 || !view.editable) return
    const cell = cellAtPointer(event)
    if (!cell || !host.contains(cell)) return
    const rect = cell.getBoundingClientRect()
    if (!resizableEdge(event, cell)) return
    const table = cell.closest('table.children')
    const rtl = isRtl(cell)
    const side = (Math.abs(event.clientX - rect.left) < Math.abs(rect.right - event.clientX)) !== rtl
      ? 'left'
      : 'right'
    const resize = getColumnResizeAtPointer(view, event, side, rtl)
    if (!table || !resize) return

    const activeCell = view.nodeDOM(resize.cellPos)
    const measuredWidths = readRenderedColumnWidths(table)
    const startWidth = Math.max(
      25,
      activeCell instanceof HTMLElement ? activeCell.getBoundingClientRect().width : 0,
      measuredWidths[resize.column] || 0
    )
    if (!startWidth) return

    clearResizeIntent()
    const intent = {
      cell,
      table,
      startX: event.clientX,
      startY: event.clientY,
      resize,
      widths: measuredWidths,
      startWidth,
      currentWidth: Math.round(startWidth),
      active: false,
      timer: 0,
      guide: null,
      onMove: null,
      onMouseUp: null
    }
    intent.onMove = (moveEvent) => {
      if (intent.active) {
        // Keep the native hover state frozen while the pointer leaves the
        // original edge. The guide follows the previewed column boundary.
        moveEvent.preventDefault()
        moveEvent.stopPropagation()
        const { column } = intent.resize
        // What this column gets its neighbour gives.
        const pair = fitsText() ? measuredWidths[column] + measuredWidths[column + 1] : Infinity
        const width = clamp(Math.round(intent.startWidth + (moveEvent.clientX - intent.startX) * (rtl ? -1 : 1)), 25, pair - 25)
        if (width === intent.currentWidth) return
        intent.currentWidth = width
        if (!intent.table.isConnected) return
        const widths = intent.widths.slice()
        widths[column] = width
        if (pair < Infinity) widths[column + 1] = pair - width
        intent.widthsNow = widths
        intent.table.dataset.hmColumnPreview = 'true'
        applyColumnGroupWidths(intent.table, widths)
        updateResizeGuide(intent)
        return
      }
      const dx = Math.abs(moveEvent.clientX - intent.startX)
      const dy = Math.abs(moveEvent.clientY - intent.startY)
      if (dx >= resizeDragStart) {
        activate()
        intent.onMove(moveEvent)
        return
      }
      if (dy > resizeVerticalCancel) clearResizeIntent()
    }
    intent.onMouseUp = (upEvent) => {
      const finished = clearResizeIntent()
      if (finished?.active) {
        upEvent.preventDefault()
        upEvent.stopPropagation()
        document.body.classList.remove('hm-table-resizing')
        finished.table.closest('.milkdown-table-block')?.classList.remove('hm-table-resizing')
        finished.table.dataset.hmColumnPreview = ''
        removeResizeGuide(finished)
        // The layout binding intercepts this boundary press before the editor's
        // normal pointer-intent listener sees it. `persistColumnWidths` invokes
        // markUserEdit only after it has built a real docChanged transaction,
        // but still before dispatch, so a no-op hold cannot leave false dirty
        // state and a real resize is captured by SourceSyncTransactionJournal.
        // The parts of a whole need every column.
        const widths = fitsText() ? (finished.widthsNow || []).map(Math.round) : { [finished.resize.column]: finished.currentWidth }
        persistColumnWidths(view, finished.resize, widths, markUserEdit)
        requestAnimationFrame(() => requestAnimationFrame(() => {
          schedule({ syncColumnWidths: true })
        }))
        return
      }
      schedule()
    }
    const activate = () => {
      if (resizeIntent !== intent || intent.active) return
      if (intent.timer) clearTimeout(intent.timer)
      intent.timer = 0
      intent.table.dataset.hmColumnPreview = 'true'
      applyColumnGroupWidths(intent.table, intent.widths)
      const guide = document.createElement('div')
      guide.className = 'hm-column-resize-guide'
      guide.setAttribute('aria-hidden', 'true')
      // `.table-wrapper` uses containment for wide-table scrolling, which also
      // becomes a containing block for fixed descendants. Keep the guide at the
      // document level so its viewport coordinates remain exact.
      document.body.appendChild(guide)
      intent.guide = guide
      intent.active = true
      document.body.classList.add('hm-table-resizing')
      intent.table.closest('.milkdown-table-block')?.classList.add('hm-table-resizing')
      updateResizeGuide(intent)
    }
    resizeIntent = intent
    intent.timer = window.setTimeout(activate, resizeHoldMs)
    window.addEventListener('mousemove', intent.onMove, true)
    window.addEventListener('mouseup', intent.onMouseUp, true)
    event.preventDefault()
    event.stopPropagation()
  }
  const touchesTable = (node) => {
    const element = node?.nodeType === 1 ? node : node?.parentElement
    return Boolean(element && (element.closest?.('.milkdown-table-block') ||
      element.classList?.contains('milkdown-table-block') ||
      element.querySelector?.('.milkdown-table-block')))
  }
  const observer = new MutationObserver((mutations) => {
    // Column widths change only through table mutations (a table added or
    // removed, or a change inside one) — not every keystroke in a paragraph.
    const syncColumnWidths = tableBlocks.length > 0 && mutations.some((mutation) => (
      mutation.attributeName === 'data-colwidth' ||
      mutation.attributeName === 'colspan' ||
      (mutation.type === 'childList' && (
        touchesTable(mutation.target) ||
        [...mutation.addedNodes, ...mutation.removedNodes].some((node) => node.nodeType === 1 && (
          node.classList?.contains('milkdown-table-block') || node.querySelector?.('.milkdown-table-block')
        ))
      ))
    ))
    if (tableControlScrollGuard) {
      const guardedWrapper = getTableWrapper(tableControlScrollGuard.tableIndex)
      if (guardedWrapper) guardedWrapper.__horsemdTableScrollLeft = tableControlScrollGuard.scrollLeft
      if (syncColumnWidths) {
        syncRenderedTableColumnWidths(host)
        needsColumnWidthSync = false
      }
      restoreTableControlScroll(tableControlScrollGuard)
    }
    schedule({ syncColumnWidths })
  })
  observer.observe(host, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-show', 'data-colwidth', 'colspan']
  })
  host.addEventListener('pointermove', onTablePointer, { passive: true })
  host.addEventListener('pointermove', onEdgeHover, { passive: true })
  host.addEventListener('pointerdown', preserveTableControlScroll, true)
  host.addEventListener('click', preserveTableControlScroll, true)
  host.addEventListener('click', onTablePointer, true)
  host.addEventListener('mousedown', preserveTableControlScroll, true)
  host.addEventListener('mousedown', onColumnResizeMouseDown, true)
  host.addEventListener('scroll', onTableScroll, true)
  for (const type of ['pointercancel', 'pointermove', 'touchmove', 'wheel']) {
    host.addEventListener(type, releaseOnScrollGesture, { capture: true, passive: true })
  }

  document.addEventListener('selectionchange', schedule)
  window.addEventListener('resize', schedule)
  schedule()
  cleanups.push(() => {
    if (raf) cancelAnimationFrame(raf)
    const intent = clearResizeIntent()
    if (intent?.active) {
      document.body.classList.remove('hm-table-resizing')
      intent.table.closest('.milkdown-table-block')?.classList.remove('hm-table-resizing')
      removeResizeGuide(intent)
    }
    observer.disconnect()
    dropTableControlScrollGuard()
    view.setProps({ handleScrollToSelection: previousHandleScrollToSelection })
    view.scrollToSelection = originalScrollToSelection
    host.querySelectorAll('.hm-table-controls-open').forEach((block) => {
      block.classList.remove('hm-table-controls-open')
    })
    host.removeEventListener('pointermove', onTablePointer)
    host.removeEventListener('pointermove', onEdgeHover)
    setEdgeBlock(null)
    host.removeEventListener('pointerdown', preserveTableControlScroll, true)
    host.removeEventListener('click', preserveTableControlScroll, true)
    host.removeEventListener('click', onTablePointer, true)
    host.removeEventListener('mousedown', preserveTableControlScroll, true)
    host.removeEventListener('mousedown', onColumnResizeMouseDown, true)
    host.removeEventListener('scroll', onTableScroll, true)
    for (const type of ['pointercancel', 'pointermove', 'touchmove', 'wheel']) {
      host.removeEventListener(type, releaseOnScrollGesture, { capture: true })
    }
    document.removeEventListener('selectionchange', schedule)
    window.removeEventListener('resize', schedule)
  })
}

export function mountEditorLayoutBindings({ view, host, cleanups, markUserEdit, onRichEditPending, reportActiveBlock, getT }) {
  const scrollEl = host.closest('.editor-scroll')
  mountSlashMenuBounds({ host, scrollEl, cleanups })
  mountTableHandleBounds({ view, host, scrollEl, cleanups, markUserEdit, onRichEditPending })
  mountTableActionMenuRetention({ host, cleanups })
  const t = (key, fallback) => {
    const value = typeof getT === 'function' ? getT(key) : null
    return value && value !== key ? value : fallback
  }
  mountTableInsertButtons({ view, host, cleanups, markUserEdit, onRichEditPending, t })
  // After the gaps' own listener (an ancestor, so it runs first).
  const { follow: followDrag } = createDragSelect({ view, scrollEl, cleanups })
  mountBlockGaps({ view, host, scrollEl, cleanups, markUserEdit, reportActiveBlock, followDrag })
  mountTableViewportScrollbar({ host, scrollEl, cleanups })

  const onBlankAreaMouseDown = (event) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    if (event.defaultPrevented) return // a gap between two blocks (editor-block-gaps.js)
    if (event.target.closest?.('button, input, textarea, select, a')) return
    const nestedEditable = event.target.closest?.('[contenteditable="true"]')
    if (nestedEditable && nestedEditable !== view.dom) return
    // The last block on screen: a folded heading's section at the end of the
    // document is display:none (its box is 0,0, so every click counted as
    // "below the content").
    let lastBlock = view.dom.lastElementChild
    while (lastBlock && !lastBlock.getClientRects().length) lastBlock = lastBlock.previousElementSibling
    const contentBottom = lastBlock?.getBoundingClientRect().bottom ?? view.dom.getBoundingClientRect().top
    if (event.clientY <= contentBottom + 1) return
    if (scrollEl) {
      const scrollRect = scrollEl.getBoundingClientRect()
      const scrollbarWidth = scrollEl.offsetWidth - scrollEl.clientWidth
      if (scrollbarWidth > 0 && event.clientX >= scrollRect.right - scrollbarWidth) return
    }

    event.preventDefault()
    view.dom.__horsemdLastPointerDown = { left: event.clientX, top: event.clientY, at: Date.now() }
    const { state } = view
    const paragraphType = state.schema.nodes.paragraph
    const trailingNode = state.doc.lastChild
    // A hidden (folded) empty last paragraph is not reused: the caret would
    // land in folded content and open the fold. A new one after it stays
    // outside the fold.
    const hasTrailingEmptyParagraph = trailingNode?.type === paragraphType && trailingNode.content.size === 0 &&
      Boolean(view.dom.lastElementChild?.getClientRects().length)
    let tr = state.tr
    if (paragraphType && !hasTrailingEmptyParagraph) {
      markUserEdit()
      tr = tr.insert(state.doc.content.size, paragraphType.create())
    }
    view.dispatch(tr.setSelection(TextSelection.atEnd(tr.doc)).scrollIntoView())
    view.focus()
    reportActiveBlock()
    // Dragged up from there: from the end of the document.
    followDrag(event, { anchor: { pos: view.state.doc.content.size }, owned: true })
  }
  const blankAreaTarget = scrollEl || host
  blankAreaTarget.addEventListener('mousedown', onBlankAreaMouseDown)
  cleanups.push(() => blankAreaTarget.removeEventListener('mousedown', onBlankAreaMouseDown))

}
