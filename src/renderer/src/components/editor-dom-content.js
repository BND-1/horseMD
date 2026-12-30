import { writeDirections } from './editor-text-direction.js'
import { parserCtx, serializerCtx } from '@milkdown/kit/core'
import { TextSelection } from '@milkdown/prose/state'
import { Slice } from '@milkdown/prose/model'
import { copyToClipboard, fireToast } from '../ui.js'
import { HM_OPEN_DOCUMENT_EVENT, findHeadingByAnchor, scrollHeadingIntoView, splitLinkHash } from '../lib/link-anchor.js'
import { WIKI_HREF } from './editor-wiki-link.js'
import { inWikiWorkspace, lookUpWikiLink, wikiListing, wikiRoots } from '../lib/wiki-files.js'
import { isOtherFile, splitWikiTarget } from '../lib/wiki-links.js'
import { dirOf, isRelativePath, resolveToFileUrl } from './editor-images.js'
import { filePathToUrl, resolveLocalLinkToFileUrl } from './editor-local-links.js'
import {
  cloneSelectedCells,
  copiedMarkdownContent,
  copiedPlainText,
  inlineRichStyles,
  materializeCopiedCodeBlocks,
  materializeCopiedSoftBreaks,
  materializeCopiedWikiLinks,
  restoreClonedTaskLabels
} from './editor-copy.js'
import { materializeCopiedImageBlocks } from './editor-image-align.js'
import { attachMdPasteHandler } from './editor-md-paste.js'
import { markClipboardSource } from './editor-pasted-images.js'
import { imageFolderFor } from '../lib/image-folder.js'
import { attachPlainTextDropHandler } from './editor-drop-text.js'
import { hasStructuredWebHtml } from './editor-web-paste.js'
import { foldedSelectionRange } from './editor-heading-fold.js'
import { blockRange, deleteBlockRange } from './editor-block-range.js'
import { mountLinkCard } from './editor-link-card.js'
import { plantumlSourceOf } from './editor-plantuml.js'
import { renderPlantumlForExport } from '../lib/plantuml.js'
import { clickMarkmap } from './editor-markmap.js'
import { renderMarkmapForExport } from '../lib/markmap.js'
import { svgCodeImage } from './editor-html.js'
import { clearDiagramSize, readMermaidCodeSource, renderMermaidForExport } from './editor-mermaid.js'

const decodeLinkText = (value) => {
  try { return decodeURI(value) } catch { return value }
}

export function mountEditorContentBindings({
  view,
  getDocPath,
  crepe,
  cleanups,
  markUserEdit,
  insertUploadedImage,
  prepareRawMarkdownPaste,
  setZoom,
  getT,
  isReadOnly,
  isDestroyed
}) {
  // Typora: a heading anchor jumps inside the document; a Markdown file
  // opens in HorseMD (and jumps to its anchor); other files open in their
  // own app; web links in the browser. True when the link was handled.
  const jumpToHeading = (name) => {
    const heading = findHeadingByAnchor(view.dom, name)
    if (heading) scrollHeadingIntoView(heading)
    else fireToast(String(getT('link.noHeading')).replace('{name}', name))
  }
  // `[[笔记#小标题]]`: the file it means among the listed ones, else one at
  // that place beside the document or in a workspace folder, else the one of
  // that name in its vault or the folders above it (main/note-folder.js).
  const openWikiLink = async (target) => {
    const { state, path, anchor } = lookUpWikiLink(target, getDocPath())
    if (!path) return jumpToHeading(anchor)
    const show = (file) => window.dispatchEvent(new CustomEvent(HM_OPEN_DOCUMENT_EVENT, { detail: { path: file, anchor } }))
    const names = isOtherFile(path) ? [path, `${path}.md`] : [/\.(md|markdown|mdx)$/i.test(path) ? path : `${path}.md`]
    const folders = [dirOf(getDocPath()), ...wikiRoots()].filter(Boolean)
    const places = state === 'found' ? [path] : folders.flatMap((folder) => names.map((name) => `${folder}/${name}`))
    const opens = async (place) => {
      const result = await window.api.openFileUrl(filePathToUrl(place), { markdownInApp: true }).catch(() => null)
      if (result?.inApp) { show(result.path); return true }
      // Phones open no file URL: the list is what there is.
      if (result?.error === 'unsupported' && state === 'found') { show(path); return true }
      return Boolean(result?.ok)
    }
    for (const place of places) if (await opens(place)) return undefined
    const name = splitWikiTarget(target).path
    const slow = setTimeout(() => fireToast(String(getT('link.wikiLooking')).replace('{name}', name)), 700)
    const found = await Promise.resolve(window.api.findNote?.(getDocPath(), name, wikiRoots())).catch(() => null)
    clearTimeout(slow)
    if (found && await opens(found)) return undefined
    const why = wikiListing() ? 'link.wikiReading' : inWikiWorkspace(getDocPath() || '') ? 'link.wikiNotFound' : 'link.wikiAddFolder'
    return fireToast(String(getT(why)).replace('{name}', target))
  }
  const openHref = (href) => {
    if (href.startsWith(WIKI_HREF)) {
      openWikiLink(decodeURIComponent(href.slice(WIKI_HREF.length)))
      return true
    }
    if (/^(https?:|mailto:)/i.test(href)) {
      window.api.openExternal(href)
      return true
    }
    const { path: target, anchor: hash } = splitLinkHash(href)
    if (!target) {
      if (hash) jumpToHeading(hash)
      return true
    }
    const fileUrl = resolveLocalLinkToFileUrl(target, getDocPath())
    if (!fileUrl || !window.api.openFileUrl) return false
    window.api.openFileUrl(fileUrl, { markdownInApp: true }).then((result) => {
      if (result?.inApp && result.path) {
        window.dispatchEvent(new CustomEvent(HM_OPEN_DOCUMENT_EVENT, { detail: { path: result.path, anchor: hash } }))
      } else if (result && !result.ok && result.error !== 'unsupported') {
        fireToast(String(getT('link.openFailed')).replace('{name}', decodeLinkText(target)))
      }
    }).catch(() => {})
    return true
  }
  // A plain click opens a link (Feishu / Notion / Obsidian); the link card
  // (editor-link-card.js) edits it. Not opened: a click that ended a text
  // drag (select to copy), Shift/Alt clicks, double clicks. Touch-only
  // devices keep the caret on a tap while editing (no hover card there).
  const touchOnly = ['ios', 'android'].includes(window.api?.platform)
  // A drag (select to copy) moves between press and release; a click on an
  // HTML <a> selects its atom node, so the selection itself cannot tell.
  let pressAt = null
  const onLinkPress = (event) => { pressAt = { x: event.clientX, y: event.clientY } }
  const onLinkClick = (event) => {
    const anchor = event.target.closest?.('a')
    const href = anchor?.getAttribute('href')
    if (!href) return
    // A non-editable region follows <a href> itself; never let it navigate.
    event.preventDefault()
    if (!(event.ctrlKey || event.metaKey)) {
      if (event.button !== 0 || event.shiftKey || event.altKey || event.detail > 1) return
      if (touchOnly && !isReadOnly?.()) return
      if (pressAt && Math.hypot(event.clientX - pressAt.x, event.clientY - pressAt.y) > 4) return
    }
    if (openHref(href)) event.stopPropagation()
  }

  // A selection covering a folded heading copies its folded section too
  // (`foldedSelectionRange`). The hidden blocks are display:none (CodeMirror
  // renders no lines there), so that copy is built from the document, not
  // from the DOM selection.
  const fillClipboard = (event, folded) => {
    const selection = window.getSelection()
    const selectedCells = !folded && view.hasFocus() ? cloneSelectedCells(view) : null
    if (!selectedCells && !folded) {
      if (!selection || selection.isCollapsed || !view.dom.contains(selection.anchorNode)) return false
      if (selection.anchorNode?.parentElement?.closest?.('.cm-editor')) return false
    }
    try {
      const wrapper = document.createElement('div')
      const foldedSlice = folded ? view.state.doc.slice(folded.from, folded.to) : null
      const range = !foldedSlice && !selectedCells ? selection.getRangeAt(0) : null
      wrapper.appendChild(foldedSlice
        ? view.serializeForClipboard(foldedSlice).dom
        : selectedCells || range.cloneContents())
      if (range) restoreClonedTaskLabels(wrapper, range)
      const codeFromDocument = Boolean(range) && materializeCopiedCodeBlocks(wrapper, range, view)
      materializeCopiedSoftBreaks(wrapper)
      materializeCopiedWikiLinks(wrapper)
      // A mid-list selection clones <li> without its list wrapper. Whether the
      // items were ordered is only visible in the LIVE dom — inspect it before
      // styling so the re-wrapped clipboard fragment keeps its numbering.
      const selectionOrderedLists = Boolean(
        selection?.anchorNode?.parentElement?.closest('ol') ||
        selection?.focusNode?.parentElement?.closest('ol')
      )
      materializeCopiedImageBlocks(wrapper)
      const around = range?.commonAncestorContainer
      const flow = (around?.nodeType === 1 ? around : around?.parentElement)?.closest('[dir]') || view.dom
      inlineRichStyles(wrapper, { selectionOrderedLists, rtl: flow.getAttribute('dir') === 'rtl' })
      writeDirections(flow, wrapper.children)
      // Plain text must be derived AFTER the clipboard transform: Milkdown's
      // in-item marker span ("1.") becomes its own line in the raw clone, so
      // text-only paste targets showed the number split from its text.
      const plain = foldedSlice
        ? copiedPlainText(wrapper, foldedSlice.content.textBetween(0, foldedSlice.content.size, '\n\n'), { layout: true })
        : copiedPlainText(wrapper, selection?.toString() || '', { layout: codeFromDocument })
      let serialized = ''
      if (!view.state.selection.empty) {
        try {
          const content = foldedSlice ? foldedSlice.content : copiedMarkdownContent(view.state.selection)
          const doc = view.state.schema.topNodeType.createAndFill(undefined, content)
          if (doc) serialized = crepe.editor.ctx.get(serializerCtx)(doc)
        } catch {}
      }
      if (!wrapper.innerHTML.trim() && !plain) return false
      // 复制纯文本 (editor-context-copy.js): the plain flavor only, so every
      // paste target gets text without formatting or Markdown.
      if (view.dom.__hmPlainCopy) {
        if (!plain) return false
        event.clipboardData.setData('text/plain', plain)
        event.preventDefault()
        return true
      }
      event.clipboardData.setData(
        'text/html',
        `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.7;color:#24292f;">${wrapper.innerHTML}</div>`
      )
      event.clipboardData.setData('text/plain', plain)
      if (typeof serialized === 'string' && serialized) {
        event.clipboardData.setData('text/markdown', serialized)
      }
      event.preventDefault()
      return true
    } catch {
      // Fall back to the browser's default copy behavior.
      return false
    }
  }
  // What the selection takes in beyond its text: the section of a folded
  // heading, whole code blocks and tables at its ends.
  const selectedRange = () => {
    const folded = foldedSelectionRange(view.state)
    const blocks = blockRange(view.state)
    if (!folded || !blocks) return folded || blocks
    return { from: Math.min(folded.from, blocks.from), to: Math.max(folded.to, blocks.to) }
  }
  const onCopy = (event) => {
    fillClipboard(event, view.hasFocus() || view.dom.contains(window.getSelection()?.anchorNode) ? selectedRange() : null)
  }
  // Cut of a folded heading takes its section with it (ProseMirror's own cut
  // would remove the heading alone and leave the content to the heading
  // before). Read-only views never get here (capture-phase block).
  const onCut = (event) => {
    if (!view.editable) return
    const range = selectedRange()
    if (!range || !fillClipboard(event, range)) return
    event.stopPropagation()
    markUserEdit?.()
    if (blockRange(view.state)) {
      const tr = view.state.tr
      deleteBlockRange(tr, range)
      view.dispatch(tr.scrollIntoView().setMeta('uiEvent', 'cut'))
      view.focus()
      return
    }
    const tr = view.state.tr.delete(range.from, range.to)
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(range.from, tr.doc.content.size))))
    view.dispatch(tr.scrollIntoView().setMeta('uiEvent', 'cut'))
  }

  const imageHandlingActive = (event) =>
    !event.target.closest?.('.cm-editor, input, textarea, .caption-input')
  const onPasteImage = (event) => {
    if (!imageHandlingActive(event)) return
    // A rich web selection may expose an image file in addition to HTML. Do not
    // let the single-image path consume the entire article.
    if (hasStructuredWebHtml(event.clipboardData?.getData('text/html') || '')) return
    const items = event.clipboardData?.items
    if (!items) return
    const imageItem = [...items].find((item) => item.kind === 'file' && item.type.startsWith('image/'))
    const file = imageItem?.getAsFile()
    if (!file) return
    event.preventDefault()
    event.stopImmediatePropagation()
    insertUploadedImage(file, true)
  }
  const onDropImage = (event) => {
    if (!imageHandlingActive(event)) return
    // Something dragged inside the document. Chromium adds the file of a
    // dragged picture: dropping one made a second copy in the image folder
    // instead of moving it (ProseMirror's drop does).
    if (view.dragging) return
    if (insertDroppedMedia(event)) return
    const files = [...(event.dataTransfer?.files || [])].filter((file) => file.type.startsWith('image/'))
    if (!files.length) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
    if (at) {
      const $pos = view.state.doc.resolve(at.pos)
      view.dispatch(view.state.tr.setSelection(TextSelection.near($pos)))
    }
    // Dropped files keep their own names (only clipboard images get a
    // timestamp); forEach's index used to arrive as `fromClipboard`.
    files.forEach((file) => insertUploadedImage(file, false))
  }

  // Typora-style: a dropped video/audio file becomes `<video src="…" controls>`
  // (relative to the document when it sits beside it). The player itself is
  // rendered by the html node view.
  const insertDroppedMedia = (event) => {
    const files = [...(event.dataTransfer?.files || [])].filter((file) => mediaKindOf(file))
    if (!files.length || !window.api?.getPathForDroppedFile) return false
    const tags = files.map((file) => {
      let path = ''
      try { path = window.api.getPathForDroppedFile(file) || '' } catch {}
      if (!path) return ''
      const tag = mediaKindOf(file)
      return `<${tag} src="${mediaSrcFor(path, getDocPath()).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" controls></${tag}>`
    }).filter(Boolean)
    if (!tags.length) return false
    const markdown = tags.join('\n\n')
    const doc = crepe.editor.ctx.get(parserCtx)(markdown)
    if (!doc?.content?.size) return false
    event.preventDefault()
    event.stopImmediatePropagation()
    const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
    if (at) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at.pos))))
    try {
      markUserEdit?.()
      const { $from, empty } = view.state.selection
      const tr = view.state.tr
      if (empty && $from.parent.isTextblock && $from.parent.content.size === 0) {
        // An empty line: the player takes its place.
        tr.replaceSelection(new Slice(doc.content, 0, 0))
      } else {
        // Inside text: put the player on its own line after the top-level
        // block instead of splitting the paragraph.
        tr.insert($from.depth ? $from.after(1) : $from.pos, doc.content)
      }
      view.dispatch(tr.scrollIntoView())
    } catch {}
    return true
  }

  let lastImageClick = { src: null, at: 0 }
  const onImageClick = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    if (event.target.closest?.('.caption-input, .operation, .operation-item, .image-resize-handle, .hm-image-resize-handle, button, input, textarea')) return
    const image = event.target.closest?.('img') || event.target.closest?.('.image-wrapper')?.querySelector?.('img')
    if (!image || !view.dom.contains(image)) return
    const src = image.currentSrc || image.getAttribute('src')
    if (!src) return
    const now = event.timeStamp || Date.now()
    if (lastImageClick.src === src && now - lastImageClick.at < 350) {
      event.preventDefault()
      lastImageClick = { src: null, at: 0 }
      // The enlarged picture stands on white: a diagram drawn for a dark
      // page is drawn for white first (as Mermaid's below).
      const diagram = plantumlSourceOf(image)
      if (diagram) {
        renderPlantumlForExport(diagram).then((svg) => {
          if (!isDestroyed?.()) setZoom({ type: 'img', src: svgCodeImage(svg || '')?.src || src })
        })
        return
      }
      setZoom({ type: 'img', src })
    } else {
      lastImageClick = { src, at: now }
    }
  }

  const onCaptionButton = (event) => {
    const operation = event.target.closest?.('.milkdown-image-block .operation-item')
    if (!operation) return
    const block = operation.closest('.milkdown-image-block')
    let tries = 0
    const tryFocus = () => {
      if (isDestroyed()) return
      const input = block?.querySelector('input.caption-input')
      if (input) input.focus()
      else if (tries++ < 12) setTimeout(tryFocus, 30)
    }
    setTimeout(tryFocus, 0)
  }

  const onCopyButton = async (event) => {
    const button = event.target.closest?.('.copy-button')
    if (!button || !view.dom.contains(button)) return
    const block = button.closest('.milkdown-code-block')
    if (!block) return
    event.preventDefault()
    event.stopImmediatePropagation()

    let node = null
    try {
      const pos = view.posAtDOM(block, 0)
      const $pos = view.state.doc.resolve(pos)
      const ancestors = []
      for (let depth = $pos.depth; depth >= 0; depth -= 1) ancestors.push($pos.node(depth))
      node = [
        ...ancestors,
        view.state.doc.nodeAt(pos),
        $pos.nodeAfter,
        $pos.nodeBefore
      ].find((candidate) => candidate?.type?.name === 'code_block')
    } catch {}

    // CodeMirror virtualizes long documents, so `.cm-line` only represents the
    // visible window (often about 30–65 lines). If DOM position mapping ever
    // fails, match the wrapper's document-order index to the full PM node;
    // never report a successful copy from the partial rendered DOM.
    if (!node) {
      const blockIndex = [...view.dom.querySelectorAll('.milkdown-code-block')].indexOf(block)
      let currentIndex = -1
      view.state.doc.descendants((candidate) => {
        if (candidate.type.name !== 'code_block') return true
        currentIndex += 1
        if (currentIndex !== blockIndex) return true
        node = candidate
        return false
      })
    }
    if (!node) return

    if (!await copyToClipboard(node.textContent, getT('code.copied'))) return
    button.classList.add('hm-copied')
    setTimeout(() => button.classList.remove('hm-copied'), 1100)
  }

  const svgZoom = (clone, size) => {
    const { width, height } = size
    clone.removeAttribute('width')
    clone.removeAttribute('height')
    clearDiagramSize(clone)
    if (width > 0) clone.setAttribute('width', String(width))
    if (height > 0) clone.setAttribute('height', String(height))
    return { type: 'svg', html: clone.outerHTML, width, height }
  }
  const drawnZoom = (svg) => {
    const viewBox = svg.viewBox?.baseVal
    const rendered = svg.getBoundingClientRect()
    return svgZoom(svg.cloneNode(true), {
      width: viewBox?.width || svg.width?.baseVal?.value || rendered.width,
      height: viewBox?.height || svg.height?.baseVal?.value || rendered.height
    })
  }
  // The lightbox is a white box: a Mermaid diagram opens in the
  // colours drawn for white (the export rendering), not the copy drawn for
  // the page — a diagram drawn for a dark theme had light text on the white
  // box (user report 2026-12-01). The source is the code_block node
  // (CodeMirror's DOM holds only the visible lines).
  let mermaidZoomSeq = 0
  const onMermaidClick = (event) => {
    const svg = event.target.closest?.('.milkdown-code-block .preview svg')
    if (!svg || !view.dom.contains(svg)) return
    if (event.defaultPrevented) return // a link in the diagram (onLinkClick)
    if (clickMarkmap(event, (source) => renderMarkmapForExport(source).then((map) => {
      const src = svgCodeImage(map)?.src
      if (src && !isDestroyed?.()) setZoom({ type: 'img', src })
    }))) return
    const diagram = svg.closest('svg[id^="hm-mermaid-"]')
    const source = diagram ? readMermaidCodeSource(diagram, view) : ''
    const seq = ++mermaidZoomSeq
    if (!source.trim()) {
      setZoom(drawnZoom(svg))
      return
    }
    const stale = () => seq !== mermaidZoomSeq || isDestroyed?.() || !diagram.isConnected
    renderMermaidForExport(source).then((svgText) => {
      if (stale()) return
      const holder = document.createElement('template')
      holder.innerHTML = svgText || ''
      const original = holder.content.querySelector('svg')
      const box = String(original?.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number)
      if (!original || box.length !== 4 || !(box[2] > 0) || !(box[3] > 0)) {
        setZoom(drawnZoom(diagram))
        return
      }
      setZoom(svgZoom(original, { width: box[2], height: box[3] }))
    }, () => {
      if (!stale()) setZoom(drawnZoom(diagram))
    })
  }

  view.dom.addEventListener('mousedown', onLinkPress, true)
  view.dom.addEventListener('click', onLinkClick, true)
  mountLinkCard({ view, cleanups, getT, isReadOnly, markUserEdit, openHref, getDocPath })
  view.dom.addEventListener('click', onImageClick, true)
  view.dom.addEventListener('click', onMermaidClick, true)
  view.dom.addEventListener('click', onCaptionButton)
  view.dom.addEventListener('click', onCopyButton, true)
  view.dom.addEventListener('copy', onCopy, true)
  view.dom.addEventListener('cut', onCut, true)
  view.dom.addEventListener('paste', onPasteImage, true)
  view.dom.addEventListener('drop', onDropImage, true)
  cleanups.push(
    attachMdPasteHandler(view, (markdown) => {
      try {
        return crepe.editor.ctx.get(parserCtx)(markdown)
      } catch {
        return null
      }
    }, prepareRawMarkdownPaste, markUserEdit, {
      getDocPath,
      // Where images pasted from another folder are copied (lib/image-folder.js).
      getImageFolder: () => {
        const first = view.state.doc.firstChild
        return imageFolderFor({ yaml: first?.type.name === 'frontmatter' ? first.attrs.value || '' : '' })
      },
      isDestroyed
    })
  )
  // Copies name their document, so a paste into another folder can bring the
  // images along (editor-pasted-images.js). Bubble phase: after ProseMirror's
  // own cut / copy handler and after fillClipboard.
  const onCopySource = (event) => {
    if (!view.dom.__hmPlainCopy) markClipboardSource(event, getDocPath())
  }
  view.dom.addEventListener('copy', onCopySource)
  view.dom.addEventListener('cut', onCopySource)
  cleanups.push(() => {
    view.dom.removeEventListener('copy', onCopySource)
    view.dom.removeEventListener('cut', onCopySource)
  })
  // Plain-text drops insert literal text at the drop point — without this,
  // ProseMirror's html-flavored block insertion splits the host textblock
  // (trace-61614: a `<br />` drop split a list item into [empty, text] and
  // spawned unround-trippable empty blocks → source-sync warning).
  cleanups.push(attachPlainTextDropHandler(view, markUserEdit))
  cleanups.push(() => view.dom.removeEventListener('mousedown', onLinkPress, true))
  cleanups.push(() => view.dom.removeEventListener('click', onLinkClick, true))
  cleanups.push(() => view.dom.removeEventListener('click', onImageClick, true))
  cleanups.push(() => view.dom.removeEventListener('click', onMermaidClick, true))
  cleanups.push(() => view.dom.removeEventListener('click', onCaptionButton))
  cleanups.push(() => view.dom.removeEventListener('click', onCopyButton, true))
  cleanups.push(() => view.dom.removeEventListener('copy', onCopy, true))
  cleanups.push(() => view.dom.removeEventListener('cut', onCut, true))
  cleanups.push(() => view.dom.removeEventListener('paste', onPasteImage, true))
  cleanups.push(() => view.dom.removeEventListener('drop', onDropImage, true))

  // Read per image: an untitled document saved for the first time keeps this
  // editor, and the relative images inserted after that resolve against it.
  // Also <video>/<audio>/<source> (and a video's poster) from raw-HTML embeds.
  const fixImage = (image) => {
    const baseDir = dirOf(getDocPath())
    // Every relative address, not only the first one of an element: the
    // document can name another picture (another program, undo, source mode)
    // and the same <img> then gets its address as written. It used to be
    // skipped as done already and showed as broken until a reopen. What was
    // resolved has a scheme, so this ends.
    for (const attr of image.tagName === 'VIDEO' ? ['src', 'poster'] : ['src']) {
      const raw = image.getAttribute(attr) || ''
      const winAbsolute = image.tagName !== 'IMG' && /^[a-zA-Z]:[\\/]/.test(raw)
      if (!winAbsolute && !isRelativePath(raw)) continue
      if (!winAbsolute && !baseDir) continue
      const fileUrl = winAbsolute ? resolveToFileUrl(raw, '') : resolveToFileUrl(baseDir, raw)
      // Phones: a file URL is not loadable in the web view (capacitor-api.js).
      image.setAttribute(attr, window.api?.displayUrlForFile?.(fileUrl) ?? fileUrl)
      // A changed <source> is only picked up when its player reloads.
      if (image.tagName === 'SOURCE') image.parentElement?.load?.()
    }
  }
  const MEDIA_SELECTOR = 'img, video, audio, source'
  const scanImages = (root) => {
    if (root.matches?.(MEDIA_SELECTOR)) fixImage(root)
    else root.querySelectorAll?.(MEDIA_SELECTOR).forEach(fixImage)
  }
  scanImages(view.dom)
  let imageScanRaf = 0
  const scheduleImageScan = () => {
    if (imageScanRaf) return
    imageScanRaf = requestAnimationFrame(() => {
      imageScanRaf = 0
      scanImages(view.dom)
    })
  }
  const imageObserver = new MutationObserver(scheduleImageScan)
  imageObserver.observe(view.dom, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src']
  })
  cleanups.push(() => {
    if (imageScanRaf) cancelAnimationFrame(imageScanRaf)
    imageObserver.disconnect()
  })
}

// Path written into a dropped media tag: relative (forward slashes) when the
// file is inside the document's folder, otherwise the absolute path.
export function mediaSrcFor(filePath, docPath) {
  const file = String(filePath).replace(/\\/g, '/')
  const base = dirOf(docPath)
  if (base) {
    const prefix = base.replace(/\/+$/, '') + '/'
    const same = /^[a-zA-Z]:/.test(prefix) ? file.toLowerCase().startsWith(prefix.toLowerCase()) : file.startsWith(prefix)
    if (same) return file.slice(prefix.length)
  }
  return file
}

// 'video' / 'audio' for a dropped media file (by MIME type, else extension).
const AUDIO_NAME_RE = /\.(?:mp3|m4a|aac|wav|ogg|oga|flac|opus)$/i
const VIDEO_NAME_RE = /\.(?:mp4|m4v|webm|ogv|mov)$/i
function mediaKindOf(file) {
  if (/^audio\//.test(file?.type || '') || AUDIO_NAME_RE.test(file?.name || '')) return 'audio'
  if (/^video\//.test(file?.type || '') || VIDEO_NAME_RE.test(file?.name || '')) return 'video'
  return null
}
