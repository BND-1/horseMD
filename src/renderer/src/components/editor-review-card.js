import { iconMarkup } from './icons.jsx'
import {
  getReviewGroupRemovalMeta,
  resolveReviewGroupActiveIndex,
  reviewRangeText
} from './editor-review-model.js'
import {
  REVIEW_KINDS,
  makeHighlightCommentMarkup,
  replaceReviewMarker
} from '../reviewMarkup.js'
import { reviewPrompt } from '../lib/assistant/prompts.js'

export function reviewText(options, key, fallback, vars) {
  const getT = options?.getT
  let value = getT ? getT(key, fallback) : fallback
  value = !value || value === key ? fallback : value
  if (vars) {
    for (const name of Object.keys(vars)) {
      value = String(value).split(`{${name}}`).join(String(vars[name]))
    }
  }
  return value
}

function notify(options, key, fallback) {
  options?.notify?.(key, fallback)
}

function copyText(options, text, doneKey = 'review.copied', doneFallback = 'Copied') {
  options?.copyText?.(text, doneKey, doneFallback)
}

// With what the user set to go along (Settings › 提示词).
const forAi = (options, markdown) => reviewPrompt(markdown, (key) => reviewText(options, key, '{content}'))

export function stopReviewWidgetMouseDown(event) {
  event.preventDefault()
  event.stopPropagation()
}

export function stopReviewWidgetEvent(event) {
  event.stopPropagation()
}

function markerForAnnotation(annotation, start = 0) {
  return {
    kind: REVIEW_KINDS.highlight,
    raw: annotation.raw,
    start,
    end: start + annotation.raw.length,
    content: {
      text: annotation.text,
      comment: annotation.comment
    }
  }
}

function validateAnnotationRange(view, annotation) {
  if (!view || !annotation) return false
  const { doc } = view.state
  if (annotation.from < 0 || annotation.to > doc.content.size || annotation.to <= annotation.from) return false
  const current = reviewRangeText(doc, annotation.from, annotation.to)
  if (annotation.source === 'raw') return current === annotation.raw
  return current === `{${annotation.text}}{>>${annotation.comment}<<}`
}

// The marked text is plain: it can be typed again in the card. With a line
// break, bold, a link … in it only the note is changed there.
function isPlainContent(view, annotation) {
  let plain = !/[\r\n]/.test(annotation.text)
  view.state.doc.nodesBetween(annotation.contentFrom, annotation.contentTo, (node) => {
    if (node.isInline && (!node.isText || node.marks.some((mark) => mark.type.name !== 'highlight'))) plain = false
  })
  return plain
}

function replaceAnnotationComment(view, annotation, comment) {
  if (!validateAnnotationRange(view, annotation)) return false
  const from = annotation.contentTo + (annotation.source === 'raw' ? '==}{>>' : '}{>>').length
  view.dispatch(view.state.tr.insertText(comment, from, annotation.to - '<<}'.length).scrollIntoView())
  view.focus()
  return true
}

function replaceAnnotationRange(view, annotation, replacement, pluginKey, reviewMeta = null) {
  if (!validateAnnotationRange(view, annotation)) return false
  let tr = view.state.tr.insertText(replacement, annotation.from, annotation.to)
  if (reviewMeta) tr = tr.setMeta(pluginKey, reviewMeta)
  view.dispatch(tr.scrollIntoView())
  view.focus()
  return true
}

function removeAnnotationMarkup(view, part, options, pluginKey) {
  const annotation = part.annotation
  if (!validateAnnotationRange(view, annotation)) {
    notify(options, 'review.stale', 'Review note changed')
    return false
  }

  // Only the marker goes; what it was put around stays as it is.
  const { from, to, contentFrom, contentTo } = annotation
  const tr = view.state.tr.delete(contentTo, to).delete(from, contentFrom)
  if (annotation.source !== 'raw') tr.removeMark(from, from + contentTo - contentFrom, view.state.schema.marks.highlight)
  view.dispatch(tr.setMeta(pluginKey, getReviewGroupRemovalMeta(part)).scrollIntoView())
  view.focus()
  return true
}

export function buildReviewParagraphSnippet(parentText, localFrom, localTo, markup) {
  if (
    typeof parentText !== 'string' ||
    typeof markup !== 'string' ||
    !Number.isInteger(localFrom) ||
    !Number.isInteger(localTo) ||
    localFrom < 0 ||
    localTo < localFrom ||
    localTo > parentText.length
  ) {
    return null
  }

  return `${parentText.slice(0, localFrom)}${markup}${parentText.slice(localTo)}`
}

function buildParagraphSnippetFromAnnotation(view, annotation, markup) {
  try {
    const $from = view.state.doc.resolve(annotation.from)
    if (annotation.to > $from.end()) return null

    const { doc } = view.state
    const before = reviewRangeText(doc, $from.start(), annotation.from)
    const marked = reviewRangeText(doc, annotation.from, annotation.to)
    const after = reviewRangeText(doc, annotation.to, $from.end())
    return buildReviewParagraphSnippet(`${before}${marked}${after}`, before.length, before.length + marked.length, markup)
  } catch {
    return null
  }
}

// The box of a document position. Next to hidden markup (a review marker's
// `{==` is display: none while the caret is outside it) coordsAtPos measures
// an element with no box and answers 0 × 0 at the window's top: the other
// side is tried, then the text block itself (the 批注 sidebar's jump, #65).
function positionBox(view, pos) {
  for (const side of [1, -1]) {
    try {
      const box = view.coordsAtPos(pos, side)
      if (box && box.bottom > box.top && !(box.top === 0 && box.left === 0)) return box
    } catch {
      // Try the other side / the block.
    }
  }
  try {
    const $pos = view.state.doc.resolve(pos)
    const dom = $pos.depth > 0 ? view.nodeDOM($pos.before($pos.depth)) : null
    const rect = dom?.getBoundingClientRect?.()
    if (rect && rect.height > 0) return rect
  } catch {
    // No block either.
  }
  return null
}

export function scrollEditorToPos(view, pos) {
  try {
    const coords = positionBox(view, pos)
    const scroller = view.dom.closest && view.dom.closest('.editor-scroll')
    if (!scroller || !coords) return
    const rect = scroller.getBoundingClientRect()
    const targetTop = (coords.top + coords.bottom) / 2 - (rect.top + rect.bottom) / 2
    scroller.scrollTop += targetTop
  } catch {
    // The position may disappear while the editor is tearing down.
  }
}

function renderReadMode(card, view, part, options, pluginKey) {
  const annotation = part.annotation
  const annotations = Array.isArray(part.annotations)
    ? part.annotations
    : annotation
      ? [annotation]
      : []
  const activeIndex = Number.isInteger(part.activeIndex)
    ? part.activeIndex
    : resolveReviewGroupActiveIndex(annotations, annotation?.key, 0)
  card.replaceChildren()

  const noteIndex = Number.isInteger(part.noteIndex) ? part.noteIndex : activeIndex + 1
  const noteTotal = Number.isInteger(part.noteTotal) ? part.noteTotal : annotations.length
  const header = document.createElement('div')
  header.className = 'hm-review-card-head'
  const number = document.createElement('span')
  number.className = 'hm-review-card-number'
  number.textContent = `${noteIndex} / ${noteTotal}`
  const title = document.createElement('span')
  title.className = 'hm-review-card-title'
  title.textContent = reviewText(options, 'review.cardTitle', 'Review note')
  header.append(number, title)

  if (noteTotal > 1) {
    const nav = document.createElement('span')
    nav.className = 'hm-review-card-nav'
    const addNavButton = (iconName, key, fallback, groupKey, pos) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'hm-review-card-nav-button'
      button.innerHTML = iconMarkup(iconName, { size: 14 })
      button.title = reviewText(options, key, fallback)
      button.disabled = !groupKey
      button.addEventListener('mousedown', stopReviewWidgetMouseDown)
      button.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        if (!groupKey) return
        view?.dispatch(
          view.state.tr.setMeta(pluginKey, {
            type: 'activate',
            groupKey,
            activeKey: null,
            activeIndex: 0
          })
        )
        if (Number.isInteger(pos)) scrollEditorToPos(view, pos)
      })
      nav.appendChild(button)
    }
    addNavButton('chevron-up', 'review.previous', 'Previous', part.prevNoteKey, part.prevNotePos)
    addNavButton('chevron-down', 'review.next', 'Next', part.nextNoteKey, part.nextNotePos)
    header.appendChild(nav)
  }

  const textLabel = document.createElement('div')
  textLabel.className = 'hm-review-card-label'
  textLabel.textContent = reviewText(options, 'review.highlightedText', 'Highlighted')
  const text = document.createElement('div')
  text.className = 'hm-review-card-text'
  text.textContent = annotation.text
  const commentLabel = document.createElement('div')
  commentLabel.className = 'hm-review-card-label'
  commentLabel.textContent = reviewText(options, 'review.commentText', 'Comment')
  const comment = document.createElement('div')
  comment.className = 'hm-review-card-comment hm-review-card-comment-prominent'
  comment.textContent = annotation.comment
  const actions = document.createElement('div')
  actions.className = 'hm-review-card-actions'

  const addButton = (iconName, key, fallback, onClick, className) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `hm-review-card-action${className ? ` ${className}` : ''}`
    const label = reviewText(options, key, fallback)
    button.title = label
    if (iconName) button.innerHTML = iconMarkup(iconName, { size: 15 })
    else button.textContent = label
    button.addEventListener('mousedown', stopReviewWidgetMouseDown)
    button.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      onClick()
    })
    actions.appendChild(button)
  }

  // A read-only document (reading mode #163, the source/rich preview) keeps
  // the copy actions only; the click re-checks in case the mode changed while
  // the card was open.
  const writable = (run) => () => {
    if (view?.editable === false) return
    run()
  }
  if (view?.editable !== false) {
    addButton('pencil', 'review.editMarkup', 'Edit markup', writable(() =>
      renderEditMode(card, view, part, options, pluginKey)
    ))
    addButton('check', 'review.doneMarkup', 'Done', writable(() =>
      removeAnnotationMarkup(view, part, options, pluginKey)), 'hm-review-card-primary'
    )
    addButton('close', 'review.deleteMarkup', 'Delete', writable(() =>
      removeAnnotationMarkup(view, part, options, pluginKey)), 'hm-review-card-action-danger'
    )
  }
  addButton('copy', 'review.copyMarkup', 'Copy markup', () => {
    if (!validateAnnotationRange(view, annotation)) {
      notify(options, 'review.stale', 'Review note changed')
      return
    }
    copyText(options, makeHighlightCommentMarkup(annotation.text, annotation.comment))
  })
  addButton('sparkle', 'review.copyMarkupAi', 'Copy markup for AI', () => {
    if (!validateAnnotationRange(view, annotation)) {
      notify(options, 'review.stale', 'Review note changed')
      return
    }
    const markup = makeHighlightCommentMarkup(annotation.text, annotation.comment)
    copyText(options, forAi(options, markup), 'review.promptCopied', 'Review prompt copied')
  })
  addButton('file', 'review.copyParagraphAi', 'Copy paragraph for AI', () => {
    if (!validateAnnotationRange(view, annotation)) {
      notify(options, 'review.stale', 'Review note changed')
      return
    }
    const markup = makeHighlightCommentMarkup(annotation.text, annotation.comment)
    const snippet = buildParagraphSnippetFromAnnotation(view, annotation, markup)
    if (!snippet) {
      notify(options, 'review.stale', 'Review note changed')
      return
    }
    copyText(
      options,
      forAi(options, snippet),
      'review.promptCopied',
      'Review prompt copied'
    )
  })

  card.append(header, textLabel, text, commentLabel, comment, actions)
}

function renderEditMode(card, view, part, options, pluginKey) {
  const annotation = part.annotation
  card.replaceChildren()
  const header = document.createElement('div')
  header.className = 'hm-review-card-head'
  const number = document.createElement('span')
  number.className = 'hm-review-card-number'
  number.textContent = part.indexLabel || ''
  const title = document.createElement('span')
  title.className = 'hm-review-card-title'
  title.textContent = reviewText(options, 'review.editMarkup', 'Edit markup')
  header.append(number, title)

  const textLabel = document.createElement('label')
  textLabel.className = 'hm-review-card-label'
  textLabel.textContent = reviewText(options, 'review.highlightedText', 'Highlighted')
  const textInput = document.createElement('input')
  textInput.className = 'hm-review-card-input'
  textInput.type = 'text'
  textInput.value = annotation.text
  const plain = isPlainContent(view, annotation)
  if (!plain) {
    textInput.readOnly = true
    textInput.title = reviewText(options, 'review.textInDocument', 'Has line breaks or formatting: change it in the document')
  }
  textLabel.appendChild(textInput)
  const commentLabel = document.createElement('label')
  commentLabel.className = 'hm-review-card-label'
  commentLabel.textContent = reviewText(options, 'review.commentText', 'Comment')
  const commentInput = document.createElement('textarea')
  commentInput.className = 'hm-review-card-textarea'
  commentInput.rows = 3
  commentInput.value = annotation.comment
  commentLabel.appendChild(commentInput)

  ;[textInput, commentInput].forEach((field) => {
    field.addEventListener('mousedown', stopReviewWidgetEvent)
    field.addEventListener('click', stopReviewWidgetEvent)
    field.addEventListener('keydown', stopReviewWidgetEvent)
    field.addEventListener('input', stopReviewWidgetEvent)
  })

  const actions = document.createElement('div')
  actions.className = 'hm-review-card-actions'
  const save = document.createElement('button')
  save.type = 'button'
  save.className = 'hm-review-card-action hm-review-card-primary'
  save.textContent = reviewText(options, 'review.save', 'Save')
  save.addEventListener('mousedown', stopReviewWidgetMouseDown)
  save.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    let replacement
    try {
      if (!textInput.value || !commentInput.value) throw new Error('empty')
      if (!plain) {
        makeHighlightCommentMarkup(annotation.text, commentInput.value) // refuses what a note cannot hold
        if (!replaceAnnotationComment(view, annotation, commentInput.value)) notify(options, 'review.stale', 'Review note changed')
        return
      }
      replacement =
        annotation.source === 'raw'
          ? replaceReviewMarker(
              annotation.raw,
              markerForAnnotation(annotation),
              { text: textInput.value, comment: commentInput.value }
            )
          : makeHighlightCommentMarkup(textInput.value, commentInput.value)
    } catch {
      notify(options, 'review.invalid', 'Invalid markup fields')
      return
    }
    if (!replacement) {
      notify(options, 'review.invalid', 'Invalid markup fields')
      return
    }
    if (!replaceAnnotationRange(view, annotation, replacement, pluginKey)) {
      notify(options, 'review.stale', 'Review note changed')
    }
  })

  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.className = 'hm-review-card-action'
  cancel.textContent = reviewText(options, 'review.cancel', 'Cancel')
  cancel.addEventListener('mousedown', stopReviewWidgetMouseDown)
  cancel.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    renderReadMode(card, view, part, options, pluginKey)
  })

  actions.append(save, cancel)
  card.append(header, textLabel, commentLabel, actions)
  const first = plain ? textInput : commentInput
  first.focus()
  first.select()
}

export function renderReviewCard(card, view, part, options, pluginKey) {
  renderReadMode(card, view, part, options, pluginKey)
}
