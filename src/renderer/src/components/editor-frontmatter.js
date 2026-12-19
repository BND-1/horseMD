// YAML front matter support (the `---` block at the top of a document, as in
// SKILL.md / Hugo / Jekyll). Milkdown doesn't recognize it by default, so it
// rendered as a horizontal rule + Setext headings. With `remark-frontmatter` the
// block parses to a `yaml` mdast node; this module adds a Milkdown block node for
// it that renders a structured key/value card (flat `key: value` → a definition
// grid; anything nested → a code box), and round-trips back to `---\n…\n---`.
//
// Where it can stand is in the schema (frontmatterDocSchema): first in the
// document, once. It was an ordinary block before, allowed anywhere; a card in
// the middle has no Markdown, and every way to make one (a drag, a paste, a
// drop or Enter above it) had to be caught on its own.
import { $node, $nodeSchema } from '@milkdown/utils'
import { Fragment, Slice } from '@milkdown/prose/model'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@milkdown/prose/state'
import { FRONTMATTER, parseBelowTop } from '../lib/frontmatter-place.js'

// Milkdown's `doc` node with one more thing it may hold. Front matter alone is
// a document too (a file of nothing but YAML).
export const frontmatterDocSchema = $node('doc', () => ({
  content: `(${FRONTMATTER} block*) | block+`,
  parseMarkdown: {
    match: ({ type }) => type === 'root',
    runner: (state, node, type) => { state.injectRoot(node, type) }
  },
  toMarkdown: {
    match: (node) => node.type.name === 'doc',
    runner: (state, node) => {
      state.openNode('root')
      state.next(node.content)
    }
  }
}))

export const frontmatterSchema = $nodeSchema('frontmatter', () => ({
  // In no group: only `doc` names it.
  atom: true,
  isolating: true,
  defining: true,
  attrs: {
    // No default: ProseMirror fills a document that lacks content with the
    // first node that needs nothing, and that must be a paragraph.
    value: {}
  },
  parseDOM: [
    {
      tag: 'div[data-type="frontmatter"]',
      getAttrs: (dom) => ({ value: dom.dataset.value || '' })
    }
  ],
  toDOM: (node) => {
    const card = buildCard(node.attrs.value || '')
    return ['div', { 'data-type': 'frontmatter', 'data-value': node.attrs.value || '' }, card]
  },
  parseMarkdown: {
    match: (node) => node.type === 'yaml',
    runner: (state, node, type) => {
      state.addNode(type, { value: node.value || '' })
    }
  },
  toMarkdown: {
    match: (node) => node.type.name === 'frontmatter',
    runner: (state, node) => {
      // remark-frontmatter serializes a `yaml` node back to a `---` block.
      state.addNode('yaml', undefined, node.attrs.value || '')
    }
  }
}))

const defaultLabels = {
  edit: 'Edit YAML',
  done: 'Done',
  input: 'YAML front matter'
}

// Parse the YAML subset the card can show as a key/value table: mappings
// (nested by spaces, any depth) whose leaves are single-line scalars. Anything
// else — sequences, block scalars (`|`, `>`), comments, tabs, multi-line
// plain scalars, inconsistent indentation — returns null and the card falls
// back to the raw code box, so it never misrenders (#144: `metadata:` +
// indented `type: project`, common in agent SKILL.md / memory files, used to
// drop the whole block into the code box).
export function parseFrontmatterMapping(value) {
  const root = []
  const stack = [{ indent: -1, items: root, entry: null }]
  for (const line of String(value || '').split('\n')) {
    if (line.trim() === '') continue
    // Same key/value shape the flat table always accepted (`key:` /
    // `key: value` / `key:value`), now with leading-space nesting.
    const match = /^( *)([A-Za-z0-9_.-]+):[ \t]?(.*)$/.exec(line)
    if (!match) return null
    const indent = match[1].length
    const key = match[2]
    const scalar = (match[3] ?? '').trimEnd()
    if (/^[|>][+-]?\d*$/.test(scalar) || scalar.startsWith('#')) return null
    while (stack[stack.length - 1].indent >= indent) stack.pop()
    const parent = stack[stack.length - 1]
    // A child line must sit under a key without its own value.
    if (parent.entry && parent.entry.value !== '') return null
    if (parent.entry && parent.childIndent != null && parent.childIndent !== indent) return null
    if (parent.entry) parent.childIndent = indent
    const entry = { key, value: scalar, children: [] }
    parent.items.push(entry)
    stack.push({ indent, items: entry.children, entry, childIndent: null })
  }
  return root.length ? root : null
}

const buildGrid = (entries) => {
  const grid = document.createElement('dl')
  grid.className = 'hm-frontmatter-grid'
  for (const entry of entries) {
    const dt = document.createElement('dt')
    dt.textContent = entry.key
    const dd = document.createElement('dd')
    if (entry.children.length) {
      const nested = buildGrid(entry.children)
      nested.classList.add('hm-frontmatter-grid-nested')
      dd.appendChild(nested)
    } else {
      dd.textContent = entry.value
    }
    grid.appendChild(dt)
    grid.appendChild(dd)
  }
  return grid
}

// Build the visible card: a key/value table for mappings of scalars (nested
// mappings render as an inner table), otherwise the raw code box.
function buildCard(value, { editing = false, labels = defaultLabels, onToggle } = {}) {
  const card = document.createElement('div')
  card.className = 'hm-frontmatter'
  card.dataset.editing = editing ? 'true' : 'false'

  const head = document.createElement('div')
  head.className = 'hm-frontmatter-head'
  const title = document.createElement('span')
  title.className = 'hm-frontmatter-title'
  title.textContent = 'YAML'
  head.appendChild(title)
  if (onToggle) {
    const action = document.createElement('button')
    action.type = 'button'
    action.className = 'hm-frontmatter-action'
    action.textContent = editing ? labels.done : labels.edit
    action.title = editing ? labels.done : labels.edit
    action.addEventListener('click', onToggle)
    head.appendChild(action)
  }
  card.appendChild(head)

  if (editing) {
    const input = document.createElement('textarea')
    input.className = 'hm-frontmatter-input'
    input.value = value || ''
    fitRows(input)
    input.spellcheck = false
    input.setAttribute('aria-label', labels.input)
    card.appendChild(input)
    return card
  }

  const entries = parseFrontmatterMapping(value)
  card.appendChild(entries ? buildGrid(entries) : rawBlock(value))
  return card
}

// A div, not a <pre>: the code style of `pre` (ours, Crepe's, a custom
// theme's) drew a second box inside the card.
const rawBlock = (value) => {
  const raw = document.createElement('div')
  raw.className = 'hm-frontmatter-raw'
  raw.textContent = value || ''
  return raw
}

// The edit box is as high as its text (`field-sizing: content`). Web views
// without it (iOS, older Android) count the lines.
const fitRows = (input) => { input.rows = input.value.split('\n').length }

// Update the atom attribute rather than attempting to make an atom node's DOM
// editable. This preserves the Markdown serializer contract while allowing the
// rendered card to edit YAML safely in rich mode.
export function updateFrontmatterValue(view, getPos, node, value) {
  const pos = getPos?.()
  if (!Number.isFinite(pos)) return false
  const current = view.state.doc.nodeAt(pos)
  if (!current || current.type !== node.type || current.attrs.value === value) return !!current
  view.dispatch(view.state.tr.setNodeMarkup(pos, current.type, { ...current.attrs, value }, current.marks))
  return true
}

// Node view: front matter remains an atom so its raw YAML always round-trips as
// one unit, but the card has an explicit edit state with a native textarea.
// Registered through nodeViewCtx so it composes with the other component views.
export function renderFrontmatterNodeView(node, view, getPos, {
  labels = defaultLabels,
  onEdit,
  onValueChange,
  canEdit = () => true
} = {}) {
  const dom = document.createElement('div')
  dom.className = 'hm-frontmatter-wrap'
  dom.setAttribute('data-type', 'frontmatter')
  dom.contentEditable = 'false'
  let currentNode = node
  let editing = false

  const render = ({ focus = false } = {}) => {
    dom.dataset.value = currentNode.attrs.value || ''
    dom.replaceChildren(buildCard(currentNode.attrs.value || '', {
      editing,
      labels,
      onToggle: canEdit() ? () => {
        editing = !editing
        render({ focus: editing })
      } : undefined
    }))
    const input = dom.querySelector('.hm-frontmatter-input')
    if (!input) return
    input.readOnly = !canEdit()
    input.addEventListener('input', () => {
      if (!canEdit()) return
      fitRows(input)
      // markdownUpdated runs synchronously with the ProseMirror transaction,
      // before this DOM input event reaches the editor-root capture listener.
      // Mark intent first so the normal editor change pipeline commits the
      // canonical Markdown to App/source/save state.
      onEdit?.()
      if (updateFrontmatterValue(view, getPos, currentNode, input.value)) {
        onValueChange?.({ view, getPos })
      }
    })
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      editing = false
      render()
      view.focus()
    })
    if (focus) requestAnimationFrame(() => input.focus())
  }

  render()
  return {
    dom,
    update(nextNode) {
      if (nextNode.type !== currentNode.type) return false
      currentNode = nextNode
      // Keep a focused textarea stable while its own input transaction reaches
      // ProseMirror; rebuilding it here would lose caret position on every key.
      if (!editing) render()
      return true
    },
    ignoreMutation: () => true,
    stopEvent: (event) => event.target instanceof Element && !!event.target.closest('button, textarea')
  }
}

// What the schema cannot say: the card is not dragged, Enter on it opens a line
// under it, a card that comes from elsewhere is what the file reads there.
export function frontmatterPlugin({ parse }) {
  const isCard = (selection) => selection instanceof NodeSelection && selection.node.type.name === FRONTMATTER
  return new Plugin({
    key: new PluginKey('hm-frontmatter'),
    props: {
      handleKeyDown(view, event) {
        const { selection, schema, tr } = view.state
        if (event.key !== 'Enter' || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return false
        if (!view.editable || !isCard(selection)) return false
        tr.insert(selection.to, schema.nodes.paragraph.create())
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, selection.to + 1)).scrollIntoView())
        return true
      },
      // HTML of another document (a drop from a second window).
      transformPasted(slice, view) {
        const { content } = slice
        if (view.dragging || content.firstChild?.type.name !== FRONTMATTER) return slice
        const read = parseBelowTop(parse, `---\n${content.firstChild.attrs.value || ''}\n---\n`)
        return new Slice((read?.content || Fragment.empty).append(content.cut(content.firstChild.nodeSize)), 0, slice.openEnd)
      }
    },
    view(view) {
      // User video 2026-12-19: a press on the card's empty part + a small move,
      // and the YAML was a paragraph. In Typora and Obsidian the properties do
      // not move either. The block handle stands beside the editor DOM; its
      // press has selected the card by now. Text in the edit box still drags.
      const root = view.dom.parentElement
      const onDragStart = (event) => {
        const target = event.target?.nodeType === 1 ? event.target : event.target?.parentElement
        if (!target || target.closest('textarea')) return
        if (!target.closest('.hm-frontmatter-wrap') && !(target.closest('.milkdown-block-handle') && isCard(view.state.selection))) return
        event.preventDefault()
        event.stopImmediatePropagation()
      }
      root?.addEventListener('dragstart', onDragStart, true)
      return { destroy: () => root?.removeEventListener('dragstart', onDragStart, true) }
    }
  })
}
