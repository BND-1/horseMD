// Real Electron regression for the fixed app viewport and wide-table scrolling.
// Starts its own hidden built app with scripts/fixtures/table-scroll.md.
import { fileURLToPath } from 'node:url'
import { sleep } from './lib/cdp.mjs'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { typeTextLikeUser } from './lib/human-input.mjs'

const fixture = process.env.TABLE_FIXTURE || fileURLToPath(new URL('./fixtures/table-scroll.md', import.meta.url))
const port = Number(process.env.CDP_PORT || 9222)

function verifyLayout(result, label) {
  if (!result.rootLocked || result.documentScrollTop !== 0) {
    throw new Error(`${label}: document shell can still scroll: ${JSON.stringify(result)}`)
  }
  if (Math.abs(result.appTop) > 1 || Math.abs(result.appBottom - result.viewportHeight) > 1) {
    throw new Error(`${label}: app does not fill the viewport: ${JSON.stringify(result)}`)
  }
  if (result.markdownTables < 2 || !result.wideMarkdownScrollable) {
    throw new Error(`${label}: wide Markdown table is not independently scrollable: ${JSON.stringify(result)}`)
  }
  if (!result.compactManualWidths && !result.compactContentSized) {
    throw new Error(`${label}: compact Markdown table is still stretched to the editor width: ${JSON.stringify(result)}`)
  }
  if (!result.compactManualWidths && (
    result.compactColumnWidths.length < 2 ||
    result.compactColumnWidths[1] < result.compactColumnWidths[0] * 1.25
  )) {
    throw new Error(`${label}: compact table columns do not adapt to their cell content: ${JSON.stringify(result)}`)
  }
  if (!result.tableSurfaceVisible) {
    throw new Error(`${label}: table surface is transparent or indistinguishable from its header: ${JSON.stringify(result)}`)
  }
  if (!result.rawHtmlFits) {
    throw new Error(`${label}: raw HTML table does not fit the writing area: ${JSON.stringify(result)}`)
  }
  const widenedParent = result.parentWidths.find((item) => item.scroll > item.client + 1)
  if (widenedParent) {
    throw new Error(`${label}: table widened ${widenedParent.name}: ${JSON.stringify(result)}`)
  }
}

async function inspect(evaluate, mobile = false) {
  return evaluate(`(() => {
    const app = document.querySelector('.app')
    app.classList.toggle('is-mobile', ${mobile})
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const editor = rich?.closest('.editor-scroll')
    const markdownTables = [...(rich?.querySelectorAll('.milkdown-table-block') || [])]
    const compactWrapper = markdownTables[0]?.querySelector('.table-wrapper')
    const wideWrapper = markdownTables[1]?.querySelector('.table-wrapper')
    const compactTable = compactWrapper?.querySelector('table.children')
    const compactHeader = compactTable?.querySelector('th')
    const compactColumnWidths = [...(compactTable?.rows?.[0]?.cells || [])]
      .map((cell) => cell.getBoundingClientRect().width)
    const compactManualWidths = compactTable?.dataset.hmColumnWidths === 'true' ||
      !!compactTable?.querySelector('[data-colwidth]')
    const rawBlock = rich?.querySelector('.hm-html-block')
    const appRect = app?.getBoundingClientRect()
    const editorHost = rich?.closest('.editor-host')
    const milkdown = rich?.closest('.milkdown')
    const parentWidths = [
      ['document', document.documentElement],
      ['editor-scroll', editor],
      ['editor-host', editorHost],
      ['milkdown', milkdown],
      ['ProseMirror', rich]
    ].filter(([, node]) => node).map(([name, node]) => ({
      name,
      client: node.clientWidth,
      scroll: node.scrollWidth
    }))
    const compactMarkdownScrollable = !!compactWrapper && compactWrapper.scrollWidth > compactWrapper.clientWidth + 1
    const compactContentSized = !!compactWrapper && !!compactTable &&
      compactTable.getBoundingClientRect().width < compactWrapper.clientWidth - 1
    const tableBackground = compactTable ? getComputedStyle(compactTable).backgroundColor : ''
    const headerBackground = compactHeader ? getComputedStyle(compactHeader).backgroundColor : ''
    const tableSurfaceVisible = (tableBackground.startsWith('rgb(') || tableBackground.startsWith('rgba(') || tableBackground.startsWith('color(')) &&
      tableBackground !== 'rgba(0, 0, 0, 0)' && tableBackground !== headerBackground
    const wideMarkdownScrollable = !!wideWrapper && wideWrapper.scrollWidth > wideWrapper.clientWidth + 1
    // Raw HTML tables follow the writing-area width (max-width: 100% + shrinkable
    // columns), so they must fit without an independent horizontal scrollbar.
    const rawHtmlFits = !!rawBlock && rawBlock.scrollWidth <= rawBlock.clientWidth + 1
    document.scrollingElement.scrollTop = 100
    if (wideWrapper) wideWrapper.scrollLeft = wideWrapper.scrollWidth
    if (rawBlock) rawBlock.scrollLeft = rawBlock.scrollWidth
    const rootStyle = getComputedStyle(document.documentElement)
    const bodyStyle = getComputedStyle(document.body)
    const rootNodeStyle = getComputedStyle(document.querySelector('#root'))
    return {
      rootLocked: rootStyle.overflow === 'hidden' && bodyStyle.overflow === 'hidden' && rootNodeStyle.overflow === 'hidden',
      documentScrollTop: document.scrollingElement.scrollTop,
      appTop: appRect?.top,
      appBottom: appRect?.bottom,
      viewportHeight: innerHeight,
      markdownTables: markdownTables.length,
      compactMarkdownScrollable,
      compactContentSized,
      compactColumnWidths,
      compactManualWidths,
      tableSurfaceVisible,
      tableBackground,
      headerBackground,
      wideMarkdownScrollable: wideMarkdownScrollable && wideWrapper.scrollLeft > 0,
      rawHtmlFits,
      rawHtmlScrollLeft: rawBlock?.scrollLeft ?? -1,
      parentWidths,
      wideClientWidth: wideWrapper?.clientWidth || 0,
      wideScrollWidth: wideWrapper?.scrollWidth || 0,
      rawClientWidth: rawBlock?.clientWidth || 0,
      rawScrollWidth: rawBlock?.scrollWidth || 0
    }
  })()`)
}

async function verifyThemeTableSurface(evaluate, theme) {
  const result = await evaluate(`(() => {
    const body = document.body
    const hadLight = body.classList.contains('light')
    const hadDark = body.classList.contains('dark')
    body.classList.remove('light', 'dark')
    body.classList.add(${JSON.stringify(theme)})

    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const table = rich?.querySelector('.milkdown-table-block table.children')
    const header = table?.querySelector('th')
    const tableBackground = table ? getComputedStyle(table).backgroundColor : ''
    const headerBackground = header ? getComputedStyle(header).backgroundColor : ''

    body.classList.remove('light', 'dark')
    if (hadLight) body.classList.add('light')
    if (hadDark) body.classList.add('dark')
    return { tableBackground, headerBackground }
  })()`)

  const visible = (color) => color.startsWith('rgb(') || color.startsWith('rgba(') || color.startsWith('color(')
  if (!visible(result.tableBackground) || result.tableBackground === 'rgba(0, 0, 0, 0)' ||
    result.tableBackground === result.headerBackground) {
    throw new Error(`${theme}: table surface is missing or indistinguishable from the header: ${JSON.stringify(result)}`)
  }
}

async function verifyTableFontScaling(evaluate) {
  const samples = await evaluate(`(async () => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const cell = rich?.querySelector('.milkdown-table-block th')
    if (!rich || !cell) return []
    const previous = rich.style.getPropertyValue('--editor-font-size')
    const results = []
    for (const size of [12, 16, 24]) {
      rich.style.setProperty('--editor-font-size', size + 'px')
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const style = getComputedStyle(cell)
      results.push({
        requested: size,
        fontSize: parseFloat(style.fontSize),
        lineHeight: parseFloat(style.lineHeight),
        paddingTop: parseFloat(style.paddingTop),
        height: cell.getBoundingClientRect().height
      })
    }
    if (previous) rich.style.setProperty('--editor-font-size', previous)
    else rich.style.removeProperty('--editor-font-size')
    return results
  })()`)
  if (samples.length !== 3) throw new Error('desktop: table font scaling samples were not available')
  for (const sample of samples) {
    const paddingRatio = sample.paddingTop / sample.fontSize
    const lineRatio = sample.lineHeight / sample.fontSize
    if (Math.abs(paddingRatio - 0.28) > 0.03 || Math.abs(lineRatio - 1.4) > 0.03) {
      throw new Error(`desktop: table spacing is not font-relative: ${JSON.stringify(samples)}`)
    }
  }
  const heightRatio = samples[2].height / samples[0].height
  const fontRatio = samples[2].fontSize / samples[0].fontSize
  if (heightRatio < fontRatio * 0.92 || heightRatio > fontRatio * 1.08 || samples[1].height > 34) {
    throw new Error(`desktop: table row height does not scale compactly with font size: ${JSON.stringify(samples)}`)
  }
}

async function verifyContentDrivenColumnWidths(send, evaluate) {
  const before = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const table = rich?.querySelector('.milkdown-table-block table.children')
    const target = table?.rows?.[1]?.cells?.[1]?.querySelector('p')
    if (!table || !target) return null
    const range = document.createRange()
    range.selectNodeContents(target)
    range.collapse(false)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    rich.focus()
    return {
      widths: [...table.rows[0].cells].map((cell) => cell.getBoundingClientRect().width),
      hasManualWidths: table.dataset.hmColumnWidths === 'true' ||
        !!table.querySelector('[data-colwidth]')
    }
  })()`)
  if (!before || before.hasManualWidths) {
    throw new Error(`desktop: untouched table already has manual widths: ${JSON.stringify(before)}`)
  }

  await typeTextLikeUser(send, ' with a substantially longer explanation', { delayMs: 8 })
  await sleep(180)
  const after = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const table = rich?.querySelector('.milkdown-table-block table.children')
    return {
      widths: [...(table?.rows?.[0]?.cells || [])].map((cell) => cell.getBoundingClientRect().width),
      hasManualWidths: table?.dataset.hmColumnWidths === 'true' ||
        !!table?.querySelector('[data-colwidth]')
    }
  })()`)
  if (after.hasManualWidths ||
      after.widths[1] < before.widths[1] + 80 ||
      after.widths[1] <= after.widths[0] * 2) {
    throw new Error(`desktop: editing cell content did not adapt its column: ${JSON.stringify({ before, after })}`)
  }
}

async function verifyHorizontalGesture(send, evaluate, label, touch = false) {
  const point = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const wrapper = rich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')
    if (!wrapper) return null
    wrapper.scrollIntoView({ block: 'center' })
    wrapper.scrollLeft = 0
    const rect = wrapper.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  })()`)
  if (!point) throw new Error(`${label}: wide table gesture target not found`)
  // Chromium occasionally does not turn the emulated touch sequence into a
  // scroll gesture at all (seen ~1 in 4 runs on a loaded machine, with the
  // table laid out correctly and the touch point inside it), and the scroll is
  // applied some frames after touchEnd. Poll, and repeat the gesture.
  let scrollLeft = 0
  for (let gesture = 0; gesture < 3 && scrollLeft <= 0; gesture++) {
    if (touch) {
      await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
      await send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: point.x + 80, y: point.y, radiusX: 2, radiusY: 2, force: 1, id: 1 }]
      })
      for (let i = 1; i <= 6; i++) {
        await send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: point.x + 80 - i * 30, y: point.y, radiusX: 2, radiusY: 2, force: 1, id: 1 }]
        })
        await sleep(30)
      }
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } else {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
      await send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: point.x,
        y: point.y,
        deltaX: 360,
        deltaY: 0
      })
    }
    for (let attempt = 0; attempt < 20 && scrollLeft <= 0; attempt++) {
      await sleep(100)
      scrollLeft = await evaluate(`(() => {
        const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
        return rich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')?.scrollLeft || 0
      })()`)
    }
  }
  if (scrollLeft <= 0) {
    const diagnostic = await evaluate(`(() => {
      const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
      const wrapper = rich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')
      const hit = document.elementFromPoint(${point.x}, ${point.y})
      return {
        hit: hit ? hit.tagName + '.' + hit.className : null, inWrapper: !!hit?.closest('.table-wrapper'),
        clientWidth: wrapper?.clientWidth, scrollWidth: wrapper?.scrollWidth,
        overflowX: wrapper ? getComputedStyle(wrapper).overflowX : null,
        tables: rich?.querySelectorAll('.milkdown-table-block').length,
        toasts: [...document.querySelectorAll('[class*="toast"]')].map((node) => node.textContent)
      }
    })()`)
    throw new Error(`${label}: horizontal gesture did not move the table ${JSON.stringify(diagnostic)}`)
  }
}

// A swipe that starts on a cell is a scroll, not a click: the click guard
// (hold the table where the press began for 16 frames, against Crepe's node
// view swap) used to reset the first ~14 scroll events of EVERY swipe to the
// start position — on a phone the table jumped back to its first column
// (user report 2026-11-20). Every scroll position during the swipe must be at
// or past the previous one, for a swipe from 0 and one from the middle.
async function verifySwipeIsNotPulledBack(send, evaluate, label) {
  const point = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const wrapper = rich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')
    if (!wrapper) return null
    wrapper.scrollIntoView({ block: 'center' })
    wrapper.scrollLeft = 0
    window.__hmSwipeSamples = []
    if (!wrapper.__hmSwipeListener) {
      wrapper.__hmSwipeListener = () => window.__hmSwipeSamples.push(wrapper.scrollLeft)
      wrapper.addEventListener('scroll', wrapper.__hmSwipeListener)
    }
    const rect = wrapper.getBoundingClientRect()
    const x = rect.right - 40
    const y = rect.top + rect.height / 2
    return { x, y, hit: document.elementFromPoint(x, y)?.closest('td, th')?.tagName || null }
  })()`)
  if (!point?.hit) throw new Error(`${label}: swipe must start on a cell: ${JSON.stringify(point)}`)
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  let start = 0
  for (let swipe = 0; swipe < 2; swipe++) {
    let moved = false
    for (let attempt = 0; attempt < 3 && !moved; attempt++) {
      await evaluate('window.__hmSwipeSamples.length = 0')
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y, id: 1 }] })
      for (let i = 1; i <= 15; i++) {
        await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x - i * 20, y: point.y, id: 1 }] })
        await sleep(16)
      }
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await sleep(1200)
      const samples = await evaluate('window.__hmSwipeSamples.slice()')
      const backward = samples.findIndex((value, index) => value < (index ? samples[index - 1] : start) - 1)
      if (backward >= 0) {
        throw new Error(`${label}: swipe ${swipe} was pulled back at scroll event ${backward}: ${JSON.stringify({ start, samples })}`)
      }
      const end = samples.at(-1) ?? start
      if (samples.length && samples.slice(0, 10).every((value) => Math.abs(value - start) <= 1)) {
        throw new Error(`${label}: swipe ${swipe} was held at its start for 10 scroll events: ${JSON.stringify({ start, samples })}`)
      }
      moved = end > start + 150
      if (moved) start = end
    }
    if (!moved) throw new Error(`${label}: swipe ${swipe} did not move the table 150 px from ${start}`)
  }
  await send('Emulation.setTouchEmulationEnabled', { enabled: false })
}

async function verifyWideTableAutoWrap(evaluate, label) {
  const result = await evaluate(`(() => {
    document.body.classList.add('hm-table-auto-wrap')
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const editor = rich?.closest('.editor-scroll')
    const wrapper = rich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')
    const table = wrapper?.querySelector('table.children')
    const htmlBlock = rich?.querySelector('.hm-html-block')
    const htmlTable = htmlBlock?.querySelector('table')
    if (wrapper) wrapper.scrollLeft = 0
    if (htmlBlock) htmlBlock.scrollLeft = 0
    const wrapperRect = wrapper?.getBoundingClientRect()
    const tableRect = table?.getBoundingClientRect()
    const htmlBlockRect = htmlBlock?.getBoundingClientRect()
    const htmlTableRect = htmlTable?.getBoundingClientRect()
    const parentWidths = [editor, rich, document.documentElement]
      .filter(Boolean)
      .map((node) => ({ client: node.clientWidth, scroll: node.scrollWidth }))
    return {
      enabled: document.body.classList.contains('hm-table-auto-wrap'),
      wrapperScroll: wrapper ? wrapper.scrollWidth - wrapper.clientWidth : Infinity,
      scrollLeft: wrapper?.scrollLeft ?? -1,
      tableFits: !!wrapperRect && !!tableRect && tableRect.width <= wrapperRect.width + 1,
      htmlScroll: htmlBlock ? htmlBlock.scrollWidth - htmlBlock.clientWidth : Infinity,
      htmlScrollLeft: htmlBlock?.scrollLeft ?? -1,
      htmlTableFits: !!htmlBlockRect && !!htmlTableRect && htmlTableRect.width <= htmlBlockRect.width + 1,
      parentsFit: parentWidths.every((item) => item.scroll <= item.client + 1)
    }
  })()`)
  if (!result.enabled || result.wrapperScroll > 1 || result.scrollLeft !== 0 || !result.tableFits ||
    result.htmlScroll > 1 || result.htmlScrollLeft !== 0 || !result.htmlTableFits || !result.parentsFit) {
    throw new Error(`${label}: wide-table auto-wrap did not keep every column in the writing area: ${JSON.stringify(result)}`)
  }
  await evaluate(`document.body.classList.remove('hm-table-auto-wrap')`)
}

async function verifyColumnResize(send, evaluate) {
  const hover = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = rich?.querySelector('.milkdown-table-block')
    block?.scrollIntoView({ block: 'center' })
    const cell = block?.querySelector('td')
    const rect = cell?.getBoundingClientRect()
    return rect ? { x: rect.left + 4, y: rect.top + rect.height / 2 } : null
  })()`)
  if (!hover) throw new Error('desktop: add-column hover target not found')
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hover })
  await sleep(180)
  // Crepe's「+」on a hovered grid line is off (#181: the add bars and the
  // right-click 表格 menu add rows / columns); hovering an edge only shows.
  const hoverState = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = rich?.querySelector('.milkdown-table-block')
    const addLine = block?.querySelector('[data-role="y-line-drag-handle"]')
    const visibleResizeGuides = document.querySelectorAll('.hm-column-resize-guide').length
    return {
      lineToolShown: Boolean(addLine) && getComputedStyle(addLine).display !== 'none' && addLine.dataset.show === 'true',
      visibleResizeGuides,
      resizing: document.body.classList.contains('hm-table-resizing')
    }
  })()`)
  if (hoverState.lineToolShown || hoverState.visibleResizeGuides || hoverState.resizing) {
    throw new Error(`desktop: column hover showed a grid-line「+」or started a resize: ${JSON.stringify(hoverState)}`)
  }

  const before = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = rich?.querySelector('.milkdown-table-block')
    block.scrollIntoView({ block: 'center' })
    // Use a body-cell boundary. With compact rows, Crepe's add-column button
    // legitimately overlaps the header midpoint; clicking there tests the add
    // control instead of HorseMD's hold-to-resize interaction.
    const cell = block?.querySelector('td')
    const rect = cell?.getBoundingClientRect()
    if (!rect) return null
    return {
      x: rect.right - 2,
      y: rect.top + rect.height / 2,
      width: rect.width,
      colwidth: cell.getAttribute('data-colwidth') || ''
    }
  })()`)
  if (!before) throw new Error('desktop: column resize target not found')

  // A normal click on the same edge must remain harmless. Only a deliberate
  // hold enters resize mode, otherwise hovering/table navigation would create
  // unexpected document changes.
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: before.x, y: before.y, button: 'left', buttons: 1, clickCount: 1
  })
  await sleep(60)
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: before.x, y: before.y, button: 'left', buttons: 0, clickCount: 1
  })
  await sleep(80)
  const quickPress = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const header = rich?.querySelector('.milkdown-table-block th')
    return {
      colwidth: header?.getAttribute('data-colwidth') || '',
      resizing: document.body.classList.contains('hm-table-resizing')
    }
  })()`)
  if (quickPress.colwidth !== before.colwidth || quickPress.resizing) {
    throw new Error(`desktop: a short boundary press changed the table: ${JSON.stringify(quickPress)}`)
  }

  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: before.x, y: before.y })
  await sleep(180)
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: before.x, y: before.y, button: 'left', buttons: 1, clickCount: 1
  })
  await sleep(60)
  // A press that moves sideways resizes at once (#181); one that moves away
  // vertically before the hold is not a resize.
  await send('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: before.x, y: before.y + 10, button: 'left', buttons: 1
  })
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: before.x, y: before.y + 10, button: 'left', buttons: 0, clickCount: 1
  })
  await sleep(80)
  const cancelledPress = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const header = rich?.querySelector('.milkdown-table-block th')
    return {
      colwidth: header?.getAttribute('data-colwidth') || '',
      resizing: document.body.classList.contains('hm-table-resizing')
    }
  })()`)
  if (cancelledPress.colwidth !== before.colwidth || cancelledPress.resizing) {
    throw new Error(`desktop: moving vertically off the edge changed the table: ${JSON.stringify(cancelledPress)}`)
  }

  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: before.x, y: before.y })
  await sleep(180)
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: before.x, y: before.y, button: 'left', buttons: 1, clickCount: 1
  })
  await sleep(280)
  const resizingState = await evaluate(`(() => ({
    resizing: document.body.classList.contains('hm-table-resizing'),
    guides: document.querySelectorAll('.hm-column-resize-guide').length
  }))()`)
  if (!resizingState.resizing || !resizingState.guides) {
    throw new Error(`desktop: holding a column boundary did not enter resize mode: ${JSON.stringify(resizingState)}`)
  }
  const guide = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = rich?.querySelector('.milkdown-table-block')
    const tableRect = block?.querySelector('table.children')?.getBoundingClientRect()
    const guide = document.querySelector('.hm-column-resize-guide')?.getBoundingClientRect()
    if (!tableRect || !guide) return null
    return {
      topDelta: guide.top - tableRect.top,
      bottomDelta: guide.bottom - tableRect.bottom,
      segments: 1
    }
  })()`)
  if (!guide || Math.abs(guide.topDelta) > 2 || Math.abs(guide.bottomDelta) > 2) {
    throw new Error(`desktop: active column resize guide does not align to the table edge: ${JSON.stringify(guide)}`)
  }
  await send('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: before.x + 72, y: before.y, button: 'left', buttons: 1
  })
  await sleep(100)
  const live = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const cell = rich?.querySelector('.milkdown-table-block th')
    return { width: cell?.getBoundingClientRect().width || 0 }
  })()`)
  if (live.width < before.width + 40) {
    throw new Error(`desktop: column width did not update while dragging: ${JSON.stringify({ before, live })}`)
  }
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: before.x + 72, y: before.y, button: 'left', buttons: 0, clickCount: 1
  })
  await sleep(180)

  const after = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = rich?.querySelector('.milkdown-table-block')
    block?.scrollIntoView({ block: 'center' })
    const cell = block?.querySelector('th')
    return {
      width: cell?.getBoundingClientRect().width || 0,
      colwidth: cell?.getAttribute('data-colwidth') || ''
    }
  })()`)
  if (!after.colwidth || after.width < before.width + 40) {
    throw new Error(`desktop: column drag did not persist a wider column: ${JSON.stringify({ before, after })}`)
  }
}

// A wide table used to jump to scrollLeft=0 merely by hovering the right-most
// boundary. Exercise that exact path repeatedly because a regular resize test
// on the first, fitting table cannot detect it.
async function verifyFarRightColumnResize(send, evaluate) {
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const target = await evaluate(`(() => {
      const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
      const block = rich?.querySelectorAll('.milkdown-table-block')[1]
      const wrapper = block?.querySelector('.table-wrapper')
      if (!block || !wrapper) return null
      block.scrollIntoView({ block: 'center' })
      wrapper.scrollLeft = wrapper.scrollWidth - wrapper.clientWidth
      const wrapperRect = wrapper.getBoundingClientRect()
      const header = [...block.querySelectorAll('td')].reverse().find((node) => {
        const rect = node.getBoundingClientRect()
        return rect.right > wrapperRect.left + 8 && rect.right <= wrapperRect.right + 2
      })
      const rect = header?.getBoundingClientRect()
      return rect ? {
        x: Math.min(rect.right - 2, wrapperRect.right - 3),
        y: rect.top + rect.height / 2,
        scrollLeft: wrapper.scrollLeft,
        width: rect.width
      } : null
    })()`)
    if (!target) throw new Error(`desktop: far-right resize target not found on attempt ${attempt}`)

    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x, y: target.y })
    await sleep(100)
    const afterHover = await evaluate(`(() => {
      const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
      return rich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')?.scrollLeft ?? -1
    })()`)
    if (Math.abs(afterHover - target.scrollLeft) > 2) {
      throw new Error(`desktop: hovering a far-right column boundary reset table scroll on attempt ${attempt}: ${JSON.stringify({ before: target.scrollLeft, after: afterHover })}`)
    }

    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x: target.x, y: target.y, button: 'left', buttons: 1, clickCount: 1
    })
    await sleep(280)
    const held = await evaluate(`(() => ({
      resizing: document.body.classList.contains('hm-table-resizing'),
      guides: document.querySelectorAll('.hm-column-resize-guide').length
    }))()`)
    if (!held.resizing || held.guides !== 1) {
      throw new Error(`desktop: far-right boundary did not enter resize mode on attempt ${attempt}: ${JSON.stringify(held)}`)
    }

    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: target.x + 18, y: target.y, button: 'left', buttons: 1
    })
    await sleep(70)
    const live = await evaluate(`(() => {
      const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
      const block = rich?.querySelectorAll('.milkdown-table-block')[1]
      const wrapper = block?.querySelector('.table-wrapper')
      const header = [...(block?.querySelectorAll('th') || [])].at(-1)
      return {
        scrollLeft: wrapper?.scrollLeft ?? -1,
        width: header?.getBoundingClientRect().width ?? 0,
        guide: document.querySelector('.hm-column-resize-guide')?.getBoundingClientRect().toJSON()
      }
    })()`)
    if (live.width < target.width + 12 || live.scrollLeft < target.scrollLeft - 2 || !live.guide) {
      throw new Error(`desktop: far-right resize was not live on attempt ${attempt}: ${JSON.stringify({ target, live })}`)
    }

    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: target.x + 18, y: target.y, button: 'left', buttons: 0, clickCount: 1
    })
    await sleep(140)
    const persisted = await evaluate(`(() => {
      const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
      const block = rich?.querySelectorAll('.milkdown-table-block')[1]
      const header = [...(block?.querySelectorAll('th') || [])].at(-1)
      return {
        width: header?.getBoundingClientRect().width ?? 0,
        colwidth: header?.getAttribute('data-colwidth') || '',
        scrollLeft: block?.querySelector('.table-wrapper')?.scrollLeft ?? -1,
        guides: document.querySelectorAll('.hm-column-resize-guide').length
      }
    })()`)
    if (persisted.width < target.width + 12 || !persisted.colwidth ||
      persisted.scrollLeft < target.scrollLeft - 2 || persisted.guides) {
      throw new Error(`desktop: far-right resize did not persist on attempt ${attempt}: ${JSON.stringify({ target, persisted })}`)
    }
  }
}

async function verifyUnselectedCellClicksKeepTableScroll(send, evaluate) {
  const selectors = ['th', 'td']
  for (const selector of selectors) {
    const target = await evaluate(`(() => {
      const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
      const block = rich?.querySelectorAll('.milkdown-table-block')[1]
      const wrapper = block?.querySelector('.table-wrapper')
      if (!block || !wrapper) return null
      block.scrollIntoView({ block: 'center' })
      wrapper.scrollLeft = wrapper.scrollWidth - wrapper.clientWidth
      // Move away first so the table is genuinely unselected and its floating
      // handles/action group are hidden before the cell click.
      const wrapperRect = wrapper.getBoundingClientRect()
      const cell = [...block.querySelectorAll('${selector}')].reverse().find((node) => {
        const rect = node.getBoundingClientRect()
        return rect.right > wrapperRect.left + 8 && rect.left < wrapperRect.right - 8
      })
      const clickable = cell?.querySelector('p') || cell
      const rect = clickable?.getBoundingClientRect()
      return rect ? {
        x: Math.max(wrapperRect.left + 8, Math.min(wrapperRect.right - 8, rect.left + rect.width / 2)),
        y: rect.top + rect.height / 2,
        left: wrapper.scrollLeft,
        text: cell.textContent
      } : null
    })()`)
    if (!target) throw new Error(`desktop: unselected ${selector} click target not found`)

    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
    await sleep(180)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x, y: target.y })
    await evaluate(`(() => {
      const trace = []
      const started = performance.now()
      const record = () => {
        const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
        const wrapper = rich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')
        trace.push(wrapper?.scrollLeft ?? -1)
        if (performance.now() - started < 250) requestAnimationFrame(record)
      }
      window.__hmUnselectedCellTrace = trace
      requestAnimationFrame(record)
    })()`)
    const before = await evaluate(`(() => {
      const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
      return rich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')?.scrollLeft ?? -1
    })()`)
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x: target.x, y: target.y, button: 'left', buttons: 1, clickCount: 1
    })
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: target.x, y: target.y, button: 'left', buttons: 0, clickCount: 1
    })
    await sleep(250)
    const trace = await evaluate('window.__hmUnselectedCellTrace || []')
    const after = await evaluate(`(() => {
      const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
      return rich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')?.scrollLeft ?? -1
    })()`)
    if (trace.some((left) => left < before - 2) || Math.abs(after - before) > 2) {
      throw new Error(`desktop: clicking an unselected ${selector} reset table scroll: ${JSON.stringify({ target, before, after, trace })}`)
    }
  }
}

async function verifyFloatingColumnButtonsKeepTableScroll(send, evaluate) {
  const target = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = rich?.querySelectorAll('.milkdown-table-block')[1]
    const wrapper = block?.querySelector('.table-wrapper')
    if (!block || !wrapper) return null
    block.scrollIntoView({ block: 'center' })
    wrapper.scrollLeft = wrapper.scrollWidth - wrapper.clientWidth
    const wrapperRect = wrapper.getBoundingClientRect()
    const header = [...block.querySelectorAll('th')].reverse().find((cell) => {
      const rect = cell.getBoundingClientRect()
      return rect.right > wrapperRect.left + 8 && rect.left < wrapperRect.right - 8
    })
    const rect = header?.getBoundingClientRect()
    return rect ? {
      x: Math.max(wrapperRect.left + 8, Math.min(wrapperRect.right - 8, rect.left + rect.width / 2)),
      y: rect.top + rect.height / 2,
      left: wrapper.scrollLeft
    } : null
  })()`)
  if (!target) throw new Error('desktop: floating column-button target not found')

  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x, y: target.y })
  await sleep(250)
  const handle = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = rich?.querySelectorAll('.milkdown-table-block')[1]
    const handle = block?.querySelector('[data-role="col-drag-handle"]')
    const rect = handle?.getBoundingClientRect()
    if (!handle || !rect || handle.dataset.show !== 'true') return null
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    return {
      x,
      y,
      hit: document.elementFromPoint(x, y)?.className || '',
      hitInside: handle.contains(document.elementFromPoint(x, y))
    }
  })()`)
  if (!handle) throw new Error('desktop: floating column selection button did not appear')
  if (process.env.TABLE_FLOATING_TRACE === '1') console.log('floating handle:', JSON.stringify(handle))

  const beforeSelect = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const wrapper = rich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')
    return {
      scrollLeft: wrapper?.scrollLeft ?? -1,
      scrollWidth: wrapper?.scrollWidth ?? -1,
      clientWidth: wrapper?.clientWidth ?? -1
    }
  })()`)
  await evaluate(`(() => {
      const trace = []
      const scrollEvents = []
      const started = performance.now()
      const initialRich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
      const initialWrapper = initialRich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')
      const onScroll = (event) => {
        const target = event.target
        if (target?.matches?.('.table-wrapper')) {
          scrollEvents.push({ t: Math.round(performance.now() - started), left: target.scrollLeft })
        }
      }
      document.addEventListener('scroll', onScroll, true)
      const record = () => {
        const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
        const wrapper = rich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')
        trace.push({
          t: Math.round(performance.now() - started),
          left: wrapper?.scrollLeft ?? -1,
          sameWrapper: wrapper === initialWrapper,
          oldConnected: initialWrapper?.isConnected ?? false
        })
        if (performance.now() - started < 250) requestAnimationFrame(record)
      }
      window.__hmTableFloatingTrace = trace
      window.__hmTableFloatingScrollEvents = scrollEvents
      requestAnimationFrame(record)
    })()`)
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: handle.x, y: handle.y, button: 'left', buttons: 1, clickCount: 1
  })
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: handle.x, y: handle.y, button: 'left', buttons: 0, clickCount: 1
  })
  await sleep(300)
  const trace = await evaluate(`({ frames: window.__hmTableFloatingTrace || [], events: window.__hmTableFloatingScrollEvents || [] })`)
  if (process.env.TABLE_FLOATING_TRACE === '1') {
    console.log('table floating scroll trace:', JSON.stringify(trace))
  }
  if (trace.frames.some((sample) => sample.left < beforeSelect.scrollLeft - 2)) {
    throw new Error(`desktop: clicking the far-right column button visibly changed table scroll: ${JSON.stringify({ beforeSelect, trace })}`)
  }
  const afterSelect = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = rich?.querySelectorAll('.milkdown-table-block')[1]
    const wrapper = block?.querySelector('.table-wrapper')
    return {
      scrollLeft: wrapper?.scrollLeft ?? -1,
      scrollWidth: wrapper?.scrollWidth ?? -1,
      clientWidth: wrapper?.clientWidth ?? -1,
      group: block?.querySelector('[data-role="col-drag-handle"] .button-group')?.dataset.show
    }
  })()`)
  if (Math.abs(afterSelect.scrollLeft - beforeSelect.scrollLeft) > 2 || afterSelect.group !== 'true') {
    throw new Error(`desktop: clicking the far-right column button reset table scroll: ${JSON.stringify({ beforeSelect, afterSelect })}`)
  }

  const action = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = rich?.querySelectorAll('.milkdown-table-block')[1]
    const button = block?.querySelector('[data-role="col-drag-handle"] .button-group button')
    const rect = button?.getBoundingClientRect()
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null
  })()`)
  if (!action) throw new Error('desktop: floating column action button did not appear')
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: action.x, y: action.y })
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: action.x, y: action.y, button: 'left', buttons: 1, clickCount: 1
  })
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: action.x, y: action.y, button: 'left', buttons: 0, clickCount: 1
  })
  await sleep(300)
  const afterAction = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    return rich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')?.scrollLeft ?? -1
  })()`)
  if (Math.abs(afterAction - beforeSelect.scrollLeft) > 2) {
    throw new Error(`desktop: clicking the far-right column action reset table scroll: ${JSON.stringify({ beforeSelect, afterAction })}`)
  }
}

async function verifyContextMenuKeepsTableScroll(send, evaluate) {
  const target = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = rich?.querySelectorAll('.milkdown-table-block')[1]
    const wrapper = block?.querySelector('.table-wrapper')
    if (!block || !wrapper) return null
    block.scrollIntoView({ block: 'center' })
    wrapper.scrollLeft = wrapper.scrollWidth - wrapper.clientWidth
    const wrapperRect = wrapper.getBoundingClientRect()
    const headers = [...block.querySelectorAll('th')]
    const header = [...headers].reverse().find((cell) => {
      const rect = cell.getBoundingClientRect()
      return rect.right > wrapperRect.left + 8 && rect.left < wrapperRect.right - 8
    })
    const rect = header?.getBoundingClientRect()
    return rect ? {
      x: Math.max(wrapperRect.left + 8, Math.min(wrapperRect.right - 8, rect.left + rect.width / 2)),
      y: rect.top + rect.height / 2,
      left: wrapper.scrollLeft
    } : null
  })()`)
  if (!target) throw new Error('desktop: far-right table context-menu target not found')
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x, y: target.y })
  await sleep(180)
  const result = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = rich?.querySelectorAll('.milkdown-table-block')[1]
    const wrapper = block?.querySelector('.table-wrapper')
    const handle = block?.querySelector('[data-role="col-drag-handle"][data-show="true"]')
    const rect = handle?.getBoundingClientRect()
    if (!wrapper || !rect) return null
    const before = wrapper.scrollLeft
    handle.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
      button: 2
    }))
    return { before }
  })()`)
  if (!result) throw new Error('desktop: column selection handle did not appear at table end')
  await sleep(80)
  const after = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    return rich?.querySelectorAll('.milkdown-table-block')[1]?.querySelector('.table-wrapper')?.scrollLeft ?? -1
  })()`)
  if (Math.abs(after - result.before) > 2) {
    throw new Error(`desktop: right-clicking a far-right column reset table scroll: ${JSON.stringify({ before: result.before, after })}`)
  }
  // Editor block menus close on an outside click. Use that real interaction
  // rather than leaving its fullscreen backdrop in front of subsequent table
  // controls.
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 4, y: 4, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 4, y: 4, button: 'left', clickCount: 1 })
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const closed = await evaluate(`!document.querySelector('.menu-backdrop')`)
    if (closed) return
    await sleep(40)
  }
  throw new Error('desktop: table context menu backdrop did not close after an outside click')
}

async function verifyTableHandles(send, evaluate) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
  await sleep(100)
  const hidden = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const handles = [...(rich?.querySelectorAll('.milkdown-table-block > div > .cell-handle[data-show="false"]') || [])]
    return {
      count: handles.length,
      allRemovedFromLayout: handles.every((handle) => getComputedStyle(handle).display === 'none')
    }
  })()`)
  if (!hidden.count || !hidden.allRemovedFromLayout) {
    throw new Error(`desktop: hidden table handles can widen the editor: ${JSON.stringify(hidden)}`)
  }

  let visible = null
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const point = await evaluate(`(() => {
      const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
      const block = rich?.querySelectorAll('.milkdown-table-block')[1]
      block?.scrollIntoView({ block: 'center' })
      const wrapper = block?.querySelector('.table-wrapper')
      if (wrapper) wrapper.scrollLeft = 0
      const cell = block?.querySelector('td, th')
      const rect = cell?.getBoundingClientRect()
      return rect ? { x: rect.left + Math.min(rect.width / 2, 40), y: rect.top + rect.height / 2 } : null
    })()`)
    if (!point) throw new Error('desktop: table handle target not found')
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
    await sleep(150)
    visible = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = rich?.querySelectorAll('.milkdown-table-block')[1]
    const handles = [...(block?.querySelectorAll(':scope > div > .cell-handle[data-show="true"]') || [])]
    const allHandles = [...(block?.querySelectorAll(':scope > div > .cell-handle') || [])]
    return {
      count: handles.length,
      anyVisible: handles.some((handle) => getComputedStyle(handle).display !== 'none'),
      states: allHandles.map((handle) => ({
        show: handle.getAttribute('data-show'),
        display: getComputedStyle(handle).display,
        className: handle.className
      }))
    }
  })()`)
    if (visible.count && visible.anyVisible) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
      await sleep(250)
      const retained = await evaluate(`(() => {
        const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
        const block = rich?.querySelectorAll('.milkdown-table-block')[1]
        const handles = [...(block?.querySelectorAll(':scope > div > .cell-handle') || [])]
        return handles.map((handle) => ({ role: handle.dataset.role, show: handle.dataset.show }))
      })()`)
      if (!retained.length || retained.some((handle) => handle.show !== 'true')) {
        throw new Error(`desktop: table hover controls disappeared immediately after leaving: ${JSON.stringify(retained)}`)
      }
      await sleep(1900)
      const dismissed = await evaluate(`(() => {
        const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
        const block = rich?.querySelectorAll('.milkdown-table-block')[1]
        return [...(block?.querySelectorAll(':scope > div > .cell-handle') || [])]
          .map((handle) => ({ role: handle.dataset.role, show: handle.dataset.show }))
      })()`)
      if (dismissed.some((handle) => handle.show === 'true')) {
        throw new Error(`desktop: table hover controls did not dismiss after the two-second grace period: ${JSON.stringify(dismissed)}`)
      }
      return
    }
  }
  if (!visible.count || !visible.anyVisible) {
    throw new Error(`desktop: table handles do not reappear on hover: ${JSON.stringify(visible)}`)
  }
}

async function verifyTableActionMenuGrace(send, evaluate) {
  const target = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = rich?.querySelector('.milkdown-table-block')
    const handle = block?.querySelector('[data-role="col-drag-handle"]')
    const group = handle?.querySelector('.button-group')
    if (!handle || !group) return null
    block.scrollIntoView({ block: 'center' })
    handle.dataset.show = 'true'
    group.dataset.show = 'true'
    const rect = group.getBoundingClientRect()
    return rect.width && rect.height ? {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2
    } : null
  })()`)
  if (!target) throw new Error('desktop: table action menu target not found')

  await sleep(80)
  await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const handle = rich?.querySelector('.milkdown-table-block [data-role="col-drag-handle"]')
    const group = handle?.querySelector('.button-group')
    if (handle) handle.dataset.show = 'false'
    if (group) group.dataset.show = 'false'
  })()`)
  await sleep(350)
  const retained = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const handle = rich?.querySelector('.milkdown-table-block [data-role="col-drag-handle"]')
    const group = handle?.querySelector('.button-group')
    return { handle: handle?.dataset.show, group: group?.dataset.show }
  })()`)
  if (retained.handle !== 'true' || retained.group !== 'true') {
    throw new Error(`desktop: selected table action menu vanished before the grace period: ${JSON.stringify(retained)}`)
  }

  const retainedPoint = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const group = rich?.querySelector('.milkdown-table-block [data-role="col-drag-handle"] .button-group')
    const rect = group?.getBoundingClientRect()
    return rect?.width && rect?.height ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null
  })()`)
  if (!retainedPoint) throw new Error('desktop: retained table action menu has no hit-testable bounds')
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...retainedPoint })
  await sleep(1600)
  const hovered = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const group = rich?.querySelector('.milkdown-table-block [data-role="col-drag-handle"] .button-group')
    return group?.dataset.show
  })()`)
  if (hovered !== 'true') {
    const debug = await evaluate(`(() => {
      const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
      const group = rich?.querySelector('.milkdown-table-block [data-role="col-drag-handle"] .button-group')
      return {
        show: group?.dataset.show,
        hovered: group?.matches(':hover'),
        rect: group?.getBoundingClientRect().toJSON(),
        hit: group ? document.elementFromPoint(${retainedPoint.x}, ${retainedPoint.y})?.className : null
      }
    })()`)
    throw new Error(`desktop: table action menu closed while the pointer was on it: ${JSON.stringify(debug)}`)
  }

  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
  await sleep(2200)
  const dismissed = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const handle = rich?.querySelector('.milkdown-table-block [data-role="col-drag-handle"]')
    const group = handle?.querySelector('.button-group')
    return { handle: handle?.dataset.show, group: group?.dataset.show }
  })()`)
  if (dismissed.handle !== 'false' || dismissed.group !== 'false') {
    throw new Error(`desktop: table action menu did not dismiss after leaving it: ${JSON.stringify(dismissed)}`)
  }
}

async function verifyTableControlBounds(send, evaluate) {
  const verticalOffset = Number(process.env.TABLE_SCROLL_Y || 260)
  const horizontalRatio = Number(process.env.TABLE_SCROLL_X || 1)
  const point = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const editor = rich?.closest('.editor-scroll')
    const block = [...(rich?.querySelectorAll('.milkdown-table-block') || [])].at(-1)
    if (!editor || !block) return null
    block.scrollIntoView({ block: 'start' })
    editor.scrollTop += ${verticalOffset}
    const wrapper = block.querySelector('.table-wrapper')
    wrapper.scrollLeft = (wrapper.scrollWidth - wrapper.clientWidth) * ${horizontalRatio}
    const editorRect = editor.getBoundingClientRect()
    const cell = [...block.querySelectorAll('td')].find((node) => {
      const rect = node.getBoundingClientRect()
      return rect.top > editorRect.top + 80 && rect.bottom < editorRect.bottom - 20 &&
        rect.left > editorRect.left + 20 && rect.right < editorRect.right - 20
    })
    const rect = cell?.getBoundingClientRect()
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null
  })()`)
  if (!point) throw new Error('desktop: tall table control target not found')
  await sleep(200)
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
  await sleep(250)

  const handlePoint = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = [...(rich?.querySelectorAll('.milkdown-table-block') || [])].at(-1)
    const handle = block?.querySelector('[data-role="col-drag-handle"]')
    const rect = handle?.getBoundingClientRect()
    const x = rect?.left + rect?.width / 2
    const y = rect?.top + rect?.height / 2
    return rect && handle.dataset.show === 'true' && handle.contains(document.elementFromPoint(x, y))
      ? { x, y }
      : null
  })()`)
  if (!handlePoint) throw new Error('desktop: tall table column handle did not appear')
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...handlePoint, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...handlePoint, button: 'left', clickCount: 1 })
  await sleep(250)

  const column = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const editor = rich?.closest('.editor-scroll')
    const block = [...(rich?.querySelectorAll('.milkdown-table-block') || [])].at(-1)
    const handle = block?.querySelector('[data-role="col-drag-handle"]')
    const group = handle?.querySelector('.button-group[data-show="true"]')
    const bounds = editor?.getBoundingClientRect()
    const blockBounds = block?.getBoundingClientRect()
    const handleRect = handle?.getBoundingClientRect()
    const groupRect = group?.getBoundingClientRect()
    return {
      bounds: bounds?.toJSON(),
      blockBounds: blockBounds?.toJSON(),
      handle: handleRect?.toJSON(),
      group: groupRect?.toJSON(),
      below: group?.classList.contains('hm-table-menu-below'),
      paintRelaxed: block?.classList.contains('hm-table-controls-open'),
      buttons: [...(group?.querySelectorAll('button') || [])].map((button) => {
        const rect = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
      })
    }
  })()`)
  if (!column.handle || !column.group || column.handle.top < column.bounds.top + 7 ||
      column.group.top < column.bounds.top + 7 || column.group.left < column.bounds.left + 7 ||
      column.group.right > column.bounds.right - 7 || !column.paintRelaxed ||
      column.buttons.length !== 4 || column.buttons.some((hit) => !hit)) {
    throw new Error(`desktop: column controls escaped the editor viewport: ${JSON.stringify(column)}`)
  }

  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
  await sleep(200)
  const rowHandlePoint = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = [...(rich?.querySelectorAll('.milkdown-table-block') || [])].at(-1)
    const handle = block?.querySelector('[data-role="row-drag-handle"]')
    const rect = handle?.getBoundingClientRect()
    const x = rect?.left + rect?.width / 2
    const y = rect?.top + rect?.height / 2
    return rect && handle.dataset.show === 'true' && handle.contains(document.elementFromPoint(x, y))
      ? { x, y }
      : null
  })()`)
  if (!rowHandlePoint) throw new Error('desktop: tall table row handle did not appear')
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...rowHandlePoint, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...rowHandlePoint, button: 'left', clickCount: 1 })
  await sleep(250)
  const row = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const editor = rich?.closest('.editor-scroll')
    const block = [...(rich?.querySelectorAll('.milkdown-table-block') || [])].at(-1)
    const group = block?.querySelector('[data-role="row-drag-handle"] .button-group[data-show="true"]')
    const handle = block?.querySelector('[data-role="row-drag-handle"][data-show="true"]')
    const wrapper = block?.querySelector('.table-wrapper')
    const bounds = editor?.getBoundingClientRect()
    const blockBounds = block?.getBoundingClientRect()
    const handleRect = handle?.getBoundingClientRect()
    const wrapperRect = wrapper?.getBoundingClientRect()
    const rect = group?.getBoundingClientRect()
    const button = group?.querySelector('button')
    const buttonRect = button?.getBoundingClientRect()
    return {
      bounds: bounds?.toJSON(),
      blockBounds: blockBounds?.toJSON(),
      handle: handleRect?.toJSON(),
      wrapper: wrapperRect?.toJSON(),
      group: rect?.toJSON(),
      paintRelaxed: block?.classList.contains('hm-table-controls-open'),
      buttonHit: !!button && button.contains(document.elementFromPoint(buttonRect.left + buttonRect.width / 2, buttonRect.top + buttonRect.height / 2))
    }
  })()`)
  if (!row.group || row.group.top < row.bounds.top + 7 || row.group.left < row.bounds.left + 7 ||
      row.group.right > row.bounds.right - 7 || !row.paintRelaxed || !row.buttonHit ||
      !row.handle || !row.wrapper || row.handle.right > row.wrapper.left - 1 ||
      row.group.right > row.wrapper.left - 1) {
    throw new Error(`desktop: row controls are not outside the table: ${JSON.stringify(row)}`)
  }
}

async function verifyTableAddButtons(send, evaluate) {
  const target = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = [...(rich?.querySelectorAll('.milkdown-table-block') || [])].at(-1)
    if (!block) return null
    block.scrollIntoView({ block: 'center' })
    const wrapper = block.querySelector('.table-wrapper')
    wrapper.scrollLeft = 0
    const editor = rich.closest('.editor-scroll')
    const editorRect = editor?.getBoundingClientRect()
    const cell = [...block.querySelectorAll('td')].find((node) => {
      const rect = node.getBoundingClientRect()
      return rect.top > editorRect.top + 48 && rect.bottom < editorRect.bottom - 20
    })
    const rect = cell?.getBoundingClientRect()
    return rect ? {
      col: { x: rect.left + 2, y: rect.top + rect.height / 2 },
      row: { x: rect.left + rect.width / 2, y: rect.bottom - 2 }
    } : null
  })()`)
  if (!target) throw new Error('desktop: add-button target not found')

  // The「+」at a hovered column / row boundary (#181): outside the table, not
  // covered, and a click inserts a column / row there.
  const activateAndClick = async (kind, point) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
    await sleep(250)
    const button = await evaluate(`(() => {
      const node = [...document.querySelectorAll('.hm-table-insert')]
        .find((n) => n.closest('.milkdown')?.offsetParent && n.dataset.kind === '${kind}' && n.dataset.show === 'true')
      const rect = node?.getBoundingClientRect()
      if (!rect) return null
      const x = rect.left + rect.width / 2
      const y = rect.top + rect.height / 2
      return { x, y, hit: node.contains(document.elementFromPoint(x, y)) }
    })()`)
    if (!button?.hit) throw new Error(`desktop: ${kind} insert button is missing or covered: ${JSON.stringify(button)}`)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: button.x, y: button.y })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: button.x, y: button.y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: button.x, y: button.y, button: 'left', clickCount: 1 })
    await sleep(250)
  }

  const before = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = [...rich.querySelectorAll('.milkdown-table-block')].at(-1)
    return { rows: block.querySelectorAll('tr').length, cols: block.querySelector('tr').children.length }
  })()`)
  await activateAndClick('col', target.col)
  const afterCol = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = [...rich.querySelectorAll('.milkdown-table-block')].at(-1)
    return block.querySelector('tr').children.length
  })()`)
  if (afterCol !== before.cols + 1) throw new Error(`desktop: add column failed: ${before.cols} -> ${afterCol}`)

  const rowPoint = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = [...rich.querySelectorAll('.milkdown-table-block')].at(-1)
    const editorRect = rich.closest('.editor-scroll')?.getBoundingClientRect()
    const rect = [...block.querySelectorAll('td')].find((node) => {
      const cell = node.getBoundingClientRect()
      return cell.top > editorRect.top + 48 && cell.bottom < editorRect.bottom - 20
    })?.getBoundingClientRect()
    return rect ? { x: rect.left + rect.width / 2, y: rect.bottom - 2 } : null
  })()`)
  await activateAndClick('row', rowPoint)
  const afterRow = await evaluate(`(() => {
    const rich = [...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)
    const block = [...rich.querySelectorAll('.milkdown-table-block')].at(-1)
    return block.querySelectorAll('tr').length
  })()`)
  if (afterRow !== before.rows + 1) throw new Error(`desktop: add row failed: ${before.rows} -> ${afterRow}`)
}

async function main() {
  const app = await launchBuiltElectron({
    profileDir: `/tmp/horsemd-table-scroll-ui-${process.pid}`,
    port,
    executable: process.env.HORSEMD_EXECUTABLE || undefined,
    entrypoint: process.env.HORSEMD_ENTRYPOINT ?? undefined,
    appArgs: [fixture]
  })
  const { send, evaluate } = app
  try {
    await send('Runtime.enable')
    await send('Emulation.setTouchEmulationEnabled', { enabled: false })
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 820,
      deviceScaleFactor: 1,
      mobile: false
    })
    await sleep(1200)

    if (process.env.TABLE_CELL_ONLY === '1') {
      await verifyUnselectedCellClicksKeepTableScroll(send, evaluate)
      console.log('table unselected cells: far-right scroll preserved')
      return
    }

    if (process.env.TABLE_FLOATING_ONLY === '1') {
      await verifyFloatingColumnButtonsKeepTableScroll(send, evaluate)
      console.log('table floating controls: far-right scroll preserved')
      return
    }

    if (process.env.TABLE_CONTROLS_ONLY === '1') {
      await verifyTableAddButtons(send, evaluate)
      await verifyTableControlBounds(send, evaluate)
      console.log('table controls: visible and hit-testable inside the table block')
      return
    }

    if (process.env.TABLE_ACTION_MENU_ONLY === '1') {
      await verifyTableActionMenuGrace(send, evaluate)
      console.log('table action menu: retained while moving to actions and dismissed after leave')
      return
    }

    const desktop = await inspect(evaluate)
    verifyLayout(desktop, 'desktop')
    await verifyTableFontScaling(evaluate)
    await verifyThemeTableSurface(evaluate, 'light')
    await verifyThemeTableSurface(evaluate, 'dark')
    await verifyContentDrivenColumnWidths(send, evaluate)
    await verifyColumnResize(send, evaluate)
    await verifyFarRightColumnResize(send, evaluate)
    await verifyTableHandles(send, evaluate)
    await verifyTableActionMenuGrace(send, evaluate)
    await verifyFloatingColumnButtonsKeepTableScroll(send, evaluate)
    await verifyContextMenuKeepsTableScroll(send, evaluate)
    await verifyTableAddButtons(send, evaluate)
    await verifyTableControlBounds(send, evaluate)
    await verifyHorizontalGesture(send, evaluate, 'desktop')
    await verifyWideTableAutoWrap(evaluate, 'desktop')

    await send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true
    })
    await sleep(300)
    const mobile = await inspect(evaluate, true)
    verifyLayout(mobile, 'mobile width')
    await verifyHorizontalGesture(send, evaluate, 'mobile width', true)
    await verifySwipeIsNotPulledBack(send, evaluate, 'mobile width')
    await verifyWideTableAutoWrap(evaluate, 'mobile width')

    console.log(JSON.stringify({ desktop, mobile }, null, 2))
  } finally {
    await stopBuiltElectron(app, { removeProfile: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
