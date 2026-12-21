// Real Electron regression: a tall + wide table must be pannable from any row,
// at every "排版 → 编辑区宽度" preset (narrow / medium / wide / full).
// The native horizontal scrollbar lives below the table's last row, so without
// the viewport-pinned mirror the reader has to scroll to the bottom of the
// table before they can reach the columns on the right.
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sleep } from './lib/cdp.mjs'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'

const fixture = join(tmpdir(), `horsemd-table-viewport-scrollbar-${process.pid}.md`)
const cols = 14
const rows = 70
const header = Array.from({ length: cols }, (_, i) => `列标题 ${i + 1} 较长的表头文字`)
const divider = Array.from({ length: cols }, () => '---')
const body = Array.from({ length: rows }, (_, r) => (
  Array.from({ length: cols }, (_, c) => `第 ${r + 1} 行第 ${c + 1} 列的内容，包含足够长的说明文字用于让表格自然变宽`)
))
const tail = Array.from({ length: 120 }, (_, i) => (
  `表格之后的第 ${i + 1} 段正文。${'这是一段足够长的正文，用来把表格完全滚出编辑区视口。'.repeat(2)}`
))
const markdown = [
  '# 高宽表格横向滚动条回归',
  '',
  `| ${header.join(' | ')} |`,
  `| ${divider.join(' | ')} |`,
  ...body.map((row) => `| ${row.join(' | ')} |`),
  '',
  ...tail.map((line) => `${line}\n`),
  'End marker.',
  ''
].join('\n')
await writeFile(fixture, markdown, 'utf8')

const port = Number(process.env.CDP_PORT || 9491)
const app = await launchBuiltElectron({
  profileDir: join(tmpdir(), `horsemd-table-viewport-scrollbar-profile-${process.pid}`),
  port,
  appArgs: [fixture]
})
const { send, evaluate } = app

const state = () => evaluate(`(() => {
  const box = (element) => {
    if (!element) return null
    const r = element.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
  }
  const rich = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)
  const scrollEl = rich?.closest('.editor-scroll')
  const wrapper = rich?.querySelector('.milkdown-table-block .table-wrapper')
  const bars = [...document.querySelectorAll('.hm-table-viewport-scrollbar')].map((bar) => ({
    state: bar.dataset.state,
    rect: box(bar),
    thumb: box(bar.querySelector('.hm-table-viewport-scrollbar-thumb')),
    track: box(bar.querySelector('.hm-table-viewport-scrollbar-track')),
    opacity: getComputedStyle(bar).opacity
  }))
  const sr = box(scrollEl)
  const wr = box(wrapper)
  return {
    bars,
    scrollEl: sr,
    wrapper: wr,
    clientWidth: wrapper?.clientWidth ?? 0,
    scrollWidth: wrapper?.scrollWidth ?? 0,
    scrollLeft: wrapper?.scrollLeft ?? -1,
    scrollTop: scrollEl?.scrollTop ?? -1,
    scrollHeight: scrollEl?.scrollHeight ?? 0,
    nativeBarTop: wrapper ? wr.bottom - Math.max(0, wrapper.offsetHeight - wrapper.clientHeight) : null,
    cssVar: getComputedStyle(document.documentElement).getPropertyValue('--editor-max-width').trim(),
    fullWidthClass: document.body.classList.contains('hm-full-width'),
    pageWidth: JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}').pageWidth,
    autoWrap: document.body.classList.contains('hm-table-auto-wrap')
  }
})()`)

const setViewport = (fraction) => evaluate(`(async () => {
  const rich = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)
  const scrollEl = rich?.closest('.editor-scroll')
  if (!scrollEl) throw new Error('missing editor scroll')
  scrollEl.scrollTop = (scrollEl.scrollHeight - scrollEl.clientHeight) * ${fraction}
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  return scrollEl.scrollTop
})()`)

const scrollToTableBottom = () => evaluate(`(async () => {
  const rich = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)
  const scrollEl = rich?.closest('.editor-scroll')
  const wrapper = rich?.querySelector('.milkdown-table-block .table-wrapper')
  if (!scrollEl || !wrapper) throw new Error('missing editor or table')
  const wr = wrapper.getBoundingClientRect()
  const sr = scrollEl.getBoundingClientRect()
  scrollEl.scrollTop += wr.bottom - (sr.bottom - 40)
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  return scrollEl.scrollTop
})()`)

const setScrollLeft = (value) => evaluate(`(async () => {
  const rich = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)
  const wrapper = rich?.querySelector('.milkdown-table-block .table-wrapper')
  if (!wrapper) throw new Error('missing table wrapper')
  wrapper.scrollLeft = ${value}
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  return wrapper.scrollLeft
})()`)

const clickPreset = (label) => evaluate(`(async () => {
  const textOf = (element) => element?.textContent?.replace(/\\s+/g, ' ').trim() || ''
  const visible = (element) => {
    if (!element) return false
    const r = element.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && getComputedStyle(element).visibility !== 'hidden'
  }
  const toggle = document.querySelector('.hm-pagewidth > button.status-btn')
  if (!toggle) throw new Error('missing layout status-bar button')
  toggle.click()
  await new Promise((r) => setTimeout(r, 200))
  const pop = document.querySelector('.hm-layout-pop')
  if (!pop || !visible(pop)) throw new Error('layout popover did not open')
  const group = [...pop.querySelectorAll('.hm-adjust-group')].find((item) =>
    ['编辑区宽度', 'editor width', 'page width'].includes(textOf(item.querySelector('.hm-pop-title')).toLowerCase())
  )
  if (!group) throw new Error('missing editor width group')
  const wanted = ${JSON.stringify(label)}.toLowerCase()
  const button = [...group.querySelectorAll('button')].find((item) => visible(item) && textOf(item).toLowerCase() === wanted)
  if (!button) throw new Error('missing preset button: ' + ${JSON.stringify(label)})
  button.click()
  await new Promise((r) => setTimeout(r, 320))
  document.querySelector('.hm-pagewidth > button.status-btn')?.click()
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  return true
})()`)

const drag = async (fromX, y, toX, steps = 12) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fromX, y, button: 'none' })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fromX, y, button: 'left', buttons: 1, clickCount: 1 })
  for (let i = 1; i <= steps; i += 1) {
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: fromX + (toX - fromX) * i / steps,
      y,
      button: 'left',
      buttons: 1
    })
  }
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: toX, y, button: 'left', buttons: 0, clickCount: 1 })
  await sleep(180)
}

const visibleBar = (result, label) => {
  const bar = result.bars.find((item) => item.state === 'visible' || item.state === 'dragging')
  if (!bar) throw new Error(`${label}: viewport scrollbar is hidden: ${JSON.stringify(result.bars)}`)
  if (bar.opacity !== '1') throw new Error(`${label}: viewport scrollbar is transparent: ${bar.opacity}`)
  if (!bar.rect || bar.rect.height < 8) throw new Error(`${label}: viewport scrollbar has no hit area`)
  if (bar.rect.top < result.scrollEl.top || bar.rect.bottom > result.scrollEl.bottom + 1) {
    throw new Error(`${label}: viewport scrollbar is outside the editor viewport: ${JSON.stringify(bar.rect)} / ${JSON.stringify(result.scrollEl)}`)
  }
  if (bar.rect.left < result.scrollEl.left - 1 || bar.rect.right > result.scrollEl.right + 1) {
    throw new Error(`${label}: viewport scrollbar is outside the editor column: ${JSON.stringify(bar.rect)}`)
  }
  if (!bar.thumb || bar.thumb.width < 20) throw new Error(`${label}: missing scrollbar thumb`)
  return bar
}

const presets = [
  { label: '窄', expected: 700 },
  { label: '中', expected: 800 },
  { label: '宽', expected: 1000 },
  { label: '全宽', expected: 'full' }
]

try {
  await send('Runtime.enable')
  await send('Emulation.setTouchEmulationEnabled', { enabled: false })
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 900, deviceScaleFactor: 1, mobile: false
  })
  await sleep(1800)

  const widths = []
  for (const preset of presets) {
    await clickPreset(preset.label)
    await setScrollLeft(0)
    await setViewport(0.2)
    await sleep(180)
    const before = await state()
    if (before.pageWidth !== preset.expected) {
      throw new Error(`${preset.label}: page width did not switch: ${JSON.stringify(before.pageWidth)}`)
    }
    if (before.scrollWidth <= before.clientWidth + 1) {
      throw new Error(`${preset.label}: fixture table is not horizontally scrollable`)
    }
    if (before.nativeBarTop <= before.scrollEl.bottom) {
      throw new Error(`${preset.label}: fixture scrolled to the table bottom already`)
    }
    const bar = visibleBar(before, preset.label)
    const visibleColumnWidth = Math.min(before.wrapper.right, before.scrollEl.right) -
      Math.max(before.wrapper.left, before.scrollEl.left)
    if (Math.abs(bar.rect.width - visibleColumnWidth) > 2) {
      throw new Error(`${preset.label}: scrollbar width does not match the visible table column: ${bar.rect.width} vs ${visibleColumnWidth}`)
    }

    const y = Math.round(bar.rect.top + bar.rect.height / 2)
    const thumbX = Math.round(bar.thumb.left + bar.thumb.width / 2)
    await drag(thumbX, y, thumbX + 180)
    const afterRight = await state()
    if (afterRight.scrollLeft < before.scrollLeft + 100) {
      throw new Error(`${preset.label}: dragging right did not pan the table: ${before.scrollLeft} -> ${afterRight.scrollLeft}`)
    }
    const rightBar = visibleBar(afterRight, `${preset.label} after right drag`)
    if (rightBar.thumb.left <= bar.thumb.left + 20) {
      throw new Error(`${preset.label}: thumb did not follow the drag: ${JSON.stringify({ before: bar.thumb, after: rightBar.thumb })}`)
    }

    const backX = Math.round(rightBar.thumb.left + rightBar.thumb.width / 2)
    await drag(backX, y, backX - 180)
    const afterLeft = await state()
    if (afterLeft.scrollLeft > before.scrollLeft + 30) {
      throw new Error(`${preset.label}: dragging left did not pan back: ${afterRight.scrollLeft} -> ${afterLeft.scrollLeft}`)
    }
    widths.push({ label: preset.label, pageWidth: before.pageWidth, clientWidth: before.clientWidth, barWidth: bar.rect.width })
    console.log(`${preset.label}: pan ${before.scrollLeft} -> ${afterRight.scrollLeft} -> ${afterLeft.scrollLeft}, bar ${Math.round(bar.rect.width)}px`)
  }

  if (!(widths[0].barWidth < widths[1].barWidth && widths[1].barWidth < widths[2].barWidth && widths[2].barWidth < widths[3].barWidth)) {
    throw new Error('Viewport scrollbar did not follow the editor-width presets: ' + JSON.stringify(widths))
  }
  if (!(widths[0].clientWidth < widths[3].clientWidth)) {
    throw new Error('Editor width presets did not change the table viewport: ' + JSON.stringify(widths))
  }

  // Native bar is reachable near the table's last row — no duplicate bar.
  await scrollToTableBottom()
  await sleep(200)
  const atBottomBar = await state()
  if (atBottomBar.nativeBarTop < atBottomBar.scrollEl.top || atBottomBar.nativeBarTop > atBottomBar.scrollEl.bottom) {
    throw new Error('Failed to bring the native table scrollbar into the viewport: ' + JSON.stringify(atBottomBar))
  }
  if (atBottomBar.bars.some((item) => item.state === 'visible')) {
    throw new Error('Duplicate horizontal scrollbar while the native one is visible')
  }

  // Once the table is entirely above the viewport, the mirror must disappear.
  await setViewport(1)
  await sleep(220)
  const pastTable = await state()
  if (pastTable.bars.some((item) => item.state === 'visible')) {
    throw new Error('Viewport scrollbar stayed visible after the table left the viewport')
  }

  // "宽表自动换行" disables horizontal panning entirely.
  await evaluate(`(async () => {
    document.body.classList.add('hm-table-auto-wrap')
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  })()`)
  await setViewport(0.2)
  await sleep(220)
  const autoWrap = await state()
  if (autoWrap.bars.some((item) => item.state === 'visible')) {
    throw new Error('Viewport scrollbar stayed visible in wide-table auto-wrap mode')
  }
  await evaluate(`(async () => {
    document.body.classList.remove('hm-table-auto-wrap')
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  })()`)

  // The phone layout has none: a finger pans the table from any row.
  await setViewport(0.2)
  await sleep(220)
  const desktopAgain = await state()
  if (!desktopAgain.bars.some((item) => item.state === 'visible')) {
    throw new Error('Viewport scrollbar did not come back after auto-wrap was turned off: ' + JSON.stringify(desktopAgain.bars))
  }
  // The middle of the table in the middle of the window (the phone layout
  // changes the heights, so a fraction of the page lands elsewhere).
  await evaluate(`(async () => {
    document.querySelector('.app').classList.add('is-mobile')
    window.dispatchEvent(new Event('resize'))
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    await frames()
    const rich = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)
    const scrollEl = rich.closest('.editor-scroll')
    const wr = rich.querySelector('.milkdown-table-block .table-wrapper').getBoundingClientRect()
    const sr = scrollEl.getBoundingClientRect()
    scrollEl.scrollTop += (wr.top + wr.height / 2) - (sr.top + sr.height / 2)
    await frames()
  })()`)
  await sleep(220)
  const phone = await state()
  await evaluate(`document.querySelector('.app').classList.remove('is-mobile')`)
  if (phone.nativeBarTop >= phone.scrollEl.top && phone.nativeBarTop <= phone.scrollEl.bottom) {
    throw new Error('Phone layout check: the native scrollbar is on screen, nothing to test: ' + JSON.stringify(phone.wrapper))
  }
  if (phone.bars.some((item) => item.state === 'visible')) {
    throw new Error('Viewport scrollbar shown in the phone layout')
  }

  console.log('table viewport scrollbar: all page-width presets pannable from the middle of a tall table; none in the phone layout')
  console.log(JSON.stringify(widths, null, 2))
} finally {
  await stopBuiltElectron(app, { removeProfile: true })
}
