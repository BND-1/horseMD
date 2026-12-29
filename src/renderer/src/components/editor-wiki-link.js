// `[[笔记]]` drawn as a link (Obsidian; the rules are in lib/wiki-links.js).
// Only the drawing changes: the document holds the text, so nothing is parsed
// or written differently. As in Obsidian's editor the brackets show while the
// caret is at the link, and are hidden again when it leaves.
//
// Hidden brackets must not be cut in half by an edit nobody saw:
//   - a caret set at the edge of a drawn link goes outside its brackets (End,
//     a click behind it), one set into it opens it;
//   - a selection that leaves or enters a drawn link takes all of it.
// Nothing is redrawn while an input method composes or a button is held: the
// text would move under the word, or under the pointer.
import { Plugin, PluginKey, TextSelection } from '@milkdown/prose/state'
import { Decoration, DecorationSet } from '@milkdown/prose/view'
import { scanWikiLinks } from '../lib/wiki-links.js'
import { lookUpWikiLink, onWikiFilesChanged, wikiLinksEnabled } from '../lib/wiki-files.js'

export const WIKI_HREF = 'hm-wiki:'
const key = new PluginKey('hm-wiki-link')

const linksByBlock = new WeakMap()
const NONE = []
// Offsets inside the text block. Inline code, links and atoms are no part of one.
function linksIn(node) {
  let links = linksByBlock.get(node)
  if (links) return links
  links = NONE
  if (node.isTextblock && !node.type.spec.code && node.textContent.includes('[[')) {
    let text = ''
    node.forEach((child) => {
      const plain = child.isText && !child.marks.some(({ type }) => type.name === 'link' || /^inline_?code$/i.test(type.name))
      text += plain ? child.text : '\uFFFC'.repeat(child.nodeSize)
    })
    links = scanWikiLinks(text)
  }
  linksByBlock.set(node, links)
  return links
}

// The link that has `pos` in it or at one of its ends, in document positions.
export function wikiLinkAt(state, pos) {
  if (!wikiLinksEnabled() || pos < 0 || pos > state.doc.content.size) return null
  const $pos = state.doc.resolve(pos)
  if (!$pos.parent.isTextblock) return null
  const start = $pos.start()
  const found = linksIn($pos.parent).find((link) => start + link.from <= pos && pos <= start + link.to)
  return found ? {
    ...found,
    from: start + found.from,
    to: start + found.to,
    textFrom: start + found.textFrom,
    textTo: start + found.textTo
  } : null
}

// The caret behind its last shown character, with the brackets there to see.
export function enterWikiLink(view, link) {
  view.dispatch(view.state.tr
    .setSelection(TextSelection.create(view.state.doc, Math.min(link.textTo, view.state.doc.content.size)))
    .setMeta(key, { settled: true, quiet: null }))
}

const sameLink = (a, b) => Boolean(a && b && a.from === b.from && a.to === b.to)

export function wikiLinkPlugin({ getDocPath }) {
  let view = null
  let held = false // a mouse button is down
  let pressedOn = -1 // the drawn link it went down on: a click opens it
  let focused = false // no brackets at the caret of a document just opened
  let stale = false // something to redraw once the composition is over

  const blockDecorations = (block, pos, open) => linksIn(block).flatMap((link) => {
    const at = (offset) => pos + 1 + offset
    const range = { from: at(link.from), to: at(link.to) }
    const shown = !sameLink(range, open)
    const { state } = lookUpWikiLink(link.target, getDocPath())
    const syntax = { class: `hm-wiki-syntax${shown ? '' : ' is-open'}` }
    const spec = { state, target: link.target }
    return [
      Decoration.inline(range.from, at(link.textFrom), syntax),
      Decoration.inline(at(link.textFrom), at(link.textTo), shown
        ? { nodeName: 'a', class: `hm-wiki-link${state === 'missing' ? ' is-missing' : ''}`, href: WIKI_HREF + encodeURIComponent(link.target) }
        : { class: 'hm-wiki-text' }, spec),
      Decoration.inline(at(link.textTo), range.to, syntax)
    ]
  })

  const drawAll = (doc, open) => {
    if (!wikiLinksEnabled()) return DecorationSet.empty
    const list = []
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true
      list.push(...blockDecorations(node, pos, open))
      return false
    })
    return DecorationSet.create(doc, list)
  }

  // The text blocks a transaction touched: position → node.
  const touchedBlocks = (tr, blocks) => {
    tr.mapping.maps.forEach((map, i) => {
      map.forEach((_from, _to, newFrom, newTo) => {
        const rest = tr.mapping.slice(i + 1)
        const from = Math.max(0, rest.map(newFrom, -1) - 1)
        const to = Math.min(tr.doc.content.size, rest.map(newTo, 1) + 1)
        tr.doc.nodesBetween(from, to, (node, pos) => {
          if (node.isTextblock) blocks.set(pos, node)
          return !node.isTextblock
        })
      })
    })
  }

  const drawn = (doc, set, blocks, open) => {
    let next = set
    for (const [pos, node] of blocks) {
      const old = next.find(pos, pos + node.nodeSize)
      if (old.length) next = next.remove(old)
      const list = blockDecorations(node, pos, open)
      if (list.length) next = next.add(doc, list)
    }
    return next
  }

  const plugin = new Plugin({
    key,
    state: {
      init: (_config, state) => ({ set: drawAll(state.doc, null), open: null, quiet: null }),
      apply(tr, prev, _oldState, state) {
        const meta = tr.getMeta(key)
        if (!tr.docChanged && !tr.selectionSet && !meta) return prev
        const mapped = (range) => {
          if (!range || !tr.docChanged) return range
          const link = wikiLinkAt(state, tr.mapping.map(range.from, 1))
          return link && { from: link.from, to: link.to }
        }
        const set = tr.docChanged ? prev.set.map(tr.mapping, tr.doc) : prev.set
        if (view?.composing) {
          stale = true
          return { set, quiet: tr.docChanged ? null : prev.quiet, open: tr.docChanged && prev.open ? { from: tr.mapping.map(prev.open.from, -1), to: tr.mapping.map(prev.open.to, 1) } : prev.open }
        }
        if (!wikiLinksEnabled()) return { set: DecorationSet.empty, open: null, quiet: null }

        const { selection } = state
        const quiet = meta?.quiet !== undefined ? meta.quiet : tr.docChanged ? null : prev.quiet
        let open = mapped(prev.open)
        if (!view?.editable || !focused) open = null
        else if (selection.empty && !held) {
          const link = wikiLinkAt(state, selection.head)
          open = link && !sameLink(link, quiet) ? { from: link.from, to: link.to } : null
        }
        const stillQuiet = quiet && selection.empty && selection.head >= quiet.from && selection.head <= quiet.to ? quiet : null
        if (meta?.all) return { set: drawAll(tr.doc, open), open, quiet: stillQuiet }

        const blocks = new Map()
        if (tr.docChanged) touchedBlocks(tr, blocks)
        if (!sameLink(open, prev.open) || tr.docChanged) {
          for (const range of [mapped(prev.open), open]) {
            if (!range) continue
            const $at = tr.doc.resolve(range.from)
            if ($at.depth) blocks.set($at.before(), $at.parent)
          }
        }
        return { set: blocks.size ? drawn(tr.doc, set, blocks, open) : set, open, quiet: stillQuiet }
      }
    },

    appendTransaction(transactions, oldState, state) {
      if (held || !view || view.composing || !view.editable) return null
      if (!transactions.some((tr) => tr.selectionSet) || transactions.some((tr) => tr.docChanged)) return null
      if (transactions.some((tr) => tr.getMeta(key)?.settled)) return null
      return wholeLinks(state, key.getState(oldState).open, oldState.selection)
    },

    props: {
      decorations: (state) => key.getState(state).set,
      handleDOMEvents: {
        focus() {
          if (focused) return false
          focused = true
          setTimeout(() => { if (view && !view.isDestroyed && !held && wikiLinkAt(view.state, view.state.selection.head)) send({}) }, 0)
          return false
        },
        mousedown(_view, event) {
          if (event.button !== 0) return false
          held = true
          const anchor = event.target.closest?.('a.hm-wiki-link')
          pressedOn = anchor && !event.shiftKey && !event.altKey && event.detail < 2 && !(touchOnly && view.editable) ? view.posAtDOM(anchor, 0) : -1
          return false
        },
        // A link opened by a click has the caret in it now: the next key is
        // for the text, so it shows what it goes into.
        keydown(_view, event) {
          held = false
          if (key.getState(view.state).quiet && !event.isComposing && event.keyCode !== 229) send({ quiet: null })
          return false
        }
      }
    },

    view(editorView) {
      view = editorView
      let editable = view.editable
      const release = () => {
        if (!held) return
        // After ProseMirror has read the selection the release leaves.
        setTimeout(() => {
          if (!held || !view || view.isDestroyed) return
          held = false
          const { state } = view
          const { selection } = state
          const link = selection.empty && pressedOn >= 0 ? wikiLinkAt(state, pressedOn) : null
          const quiet = link && selection.head >= link.from && selection.head <= link.to ? { from: link.from, to: link.to } : null
          const tr = quiet ? null : wholeLinks(state, key.getState(state).open, null)
          if (tr) view.dispatch(tr.setMeta(key, { settled: true, quiet: null }))
          else send({ settled: true, quiet })
        }, 30)
      }
      const composed = () => setTimeout(() => {
        if (stale && view && !view.isDestroyed && !view.composing) send({ all: true })
      }, 30)
      const filesChanged = () => {
        if (!view || view.isDestroyed) return
        const { set } = key.getState(view.state)
        const links = set.find(undefined, undefined, (spec) => spec.target)
        const enabled = wikiLinksEnabled()
        if (enabled ? !links.length || links.some(({ spec }) => lookUpWikiLink(spec.target, getDocPath()).state !== spec.state) : links.length) send({ all: true })
      }
      window.addEventListener('mouseup', release, true)
      window.addEventListener('dragend', release, true)
      view.dom.addEventListener('compositionend', composed)
      const off = onWikiFilesChanged(filesChanged)
      return {
        update() {
          if (view.editable === editable) return
          editable = view.editable
          queueMicrotask(() => { if (view && !view.isDestroyed) send({ all: true }) })
        },
        destroy() {
          window.removeEventListener('mouseup', release, true)
          window.removeEventListener('dragend', release, true)
          editorView.dom.removeEventListener('compositionend', composed)
          off()
          view = null
        }
      }
    }
  })

  const touchOnly = ['ios', 'android'].includes(window.api?.platform)
  const send = (meta) => {
    if (meta.all) stale = false
    view.dispatch(view.state.tr.setMeta(key, meta))
  }

  // The selection with no end in the hidden part of a drawn link (`open`: the
  // one whose brackets show). null when it is fine as it is.
  function wholeLinks(state, open, before) {
    const { selection, doc } = state
    if (!(selection instanceof TextSelection)) return null
    const drawnAt = (pos) => {
      const link = wikiLinkAt(state, pos)
      return link && link.from < pos && pos < link.to && !sameLink(link, open) ? link : null
    }
    let { anchor, head } = selection
    if (selection.empty) {
      const link = drawnAt(head)
      if (!link) return null
      if (head <= link.textFrom) head = link.from
      else if (head >= link.textTo) head = link.to
      else return null
      anchor = head
    } else {
      if (touchOnly) return null
      const atAnchor = drawnAt(anchor)
      const atHead = drawnAt(head)
      if (!atAnchor && !atHead) return null
      // Some of the shown words of one link: as selected.
      if (atAnchor && sameLink(atAnchor, atHead) && Math.min(anchor, head) >= atAnchor.textFrom && Math.max(anchor, head) <= atAnchor.textTo
        && !(Math.min(anchor, head) === atAnchor.textFrom && Math.max(anchor, head) === atAnchor.textTo)) return null
      const forward = head > anchor
      if (atAnchor) anchor = forward ? atAnchor.from : atAnchor.to
      if (atHead) {
        // Shift + arrow: on in the direction it goes, over the whole link.
        const grows = before && before.anchor === selection.anchor && before.head !== head ? head > before.head : forward
        head = grows ? atHead.to : atHead.from
      }
    }
    if (anchor === selection.anchor && head === selection.head) return null
    return state.tr.setSelection(TextSelection.create(doc, anchor, head))
  }

  return plugin
}
