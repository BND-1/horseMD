// A footnote reference whose definition is gone becomes the text `[^1]`.
//
// In Markdown `[^1]` is a reference only in a document that defines `[^1]: …`
// (Typora and Obsidian show it as text without one). Deleting a definition
// left its references drawn as footnotes, and after saving and reopening they
// were text (fuzz with footnotes, 2026-12-15). Same step as the deletion, so
// one undo brings both back; never while an IME composes (the next
// edit does it). A pasted reference from another document is text too
// unless this one defines it.
import { Plugin, PluginKey } from '@milkdown/prose/state'
import { danglingFootnoteKeys, footnoteKey } from '../lib/source-sync/projection.js'

export const footnoteDanglingPlugin = () => new Plugin({
  key: new PluginKey('hm-footnote-dangling'),
  appendTransaction (transactions, _oldState, state) {
    if (!state.schema.nodes.footnote_reference || !transactions.some((tr) => tr.docChanged)) return null
    if (transactions.some((tr) => tr.getMeta('composition') != null)) return null
    const dangling = danglingFootnoteKeys(state.doc)
    if (!dangling.size) return null
    const found = []
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'footnote_reference' && dangling.has(footnoteKey(node.attrs.label))) found.push({ node, pos })
      return true
    })
    if (!found.length) return null
    const tr = state.tr
    for (const { node, pos } of found.reverse()) tr.replaceWith(pos, pos + node.nodeSize, state.schema.text(`[^${node.attrs.label}]`, node.marks))
    return tr
  }
})
