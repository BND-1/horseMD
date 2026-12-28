// 批注 (Annotations) sidebar panel (#65) — the fourth sidebar mode. Every
// review item of the document the outline follows, in document order under
// the heading above it: highlight comments and bare comments (批注), and
// additions / deletions / substitutions (修改). A click (or Enter) jumps to the
// marker and opens a highlight comment's card (hooks/useReviewItems.js).
//
// The list is computed inside this component (not in App), so an edit that
// changes the list re-renders the panel only.
import { useMemo, useRef, useState } from 'react'
import { useReviewItems } from '../hooks/useReviewItems.js'
import { filterReviewItems, groupReviewItems } from '../lib/review-items.js'

const KIND_LABELS = {
  highlight: 'review.kindComment',
  comment: 'review.kindComment',
  addition: 'review.kindAdd',
  deletion: 'review.kindDelete',
  substitution: 'review.kindSubstitute'
}

const FILTERS = [
  { id: 'all', label: 'review.filterAll' },
  { id: 'comment', label: 'review.filterComments' },
  { id: 'change', label: 'review.filterChanges' }
]

// Source text → what a reader sees: emphasis / code / highlight delimiters and
// link syntax dropped, whitespace collapsed (the row shows at most two lines).
function plainText(value) {
  return String(value || '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<\/?[A-Za-z][^<>\n]*>/g, '')
    .replace(/\*\*|__|==|`/g, '')
    .replace(/(^|[^\\*\w])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\w*])/g, '$1$2')
    .replace(/\\([\\`*_{}[\]()#+\-.!~=<>|])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

const itemKey = (item) => `${item.start}:${item.raw}`

function ItemQuote({ item }) {
  if (item.kind === 'comment') return null
  if (item.kind === 'substitution') {
    return (
      <span className="review-quote">
        <span className="review-old">{plainText(item.oldText)}</span>
        <span className="review-arrow" aria-hidden="true"> → </span>
        <span className="review-new">{plainText(item.newText)}</span>
      </span>
    )
  }
  return (
    <span className={`review-quote${item.kind === 'deletion' ? ' review-old' : ''}`}>
      {plainText(item.quote)}
    </span>
  )
}

export default function ReviewPanel({
  t,
  enabled,
  docId,
  tab,
  sourceMode,
  richLoading,
  getSourceTextarea,
  editorApis,
  waitForEditorApi,
  isMobile,
  setSidebarOpen,
  setHome
}) {
  const { items, hasDocument, jumpToItem } = useReviewItems({
    enabled,
    docId,
    tab,
    sourceMode,
    richLoading,
    getSourceTextarea,
    editorApis,
    waitForEditorApi,
    isMobile,
    setSidebarOpen,
    setHome
  })
  const [filter, setFilter] = useState('all')
  const [activeKey, setActiveKey] = useState(null)
  const listRef = useRef(null)

  const counts = useMemo(() => {
    let comment = 0
    for (const item of items) if (item.category === 'comment') comment += 1
    return { all: items.length, comment, change: items.length - comment }
  }, [items])
  // A filter whose items are all gone falls back to 全部.
  const shownFilter = counts[filter] ? filter : 'all'
  const groups = useMemo(
    () => groupReviewItems(filterReviewItems(items, shownFilter)),
    [items, shownFilter]
  )

  const jump = (item) => {
    setActiveKey(itemKey(item))
    void jumpToItem(item)
  }

  // ↑ / ↓ / Home / End move between rows (Enter / Space click the button).
  const onKeyDown = (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const rows = [...(listRef.current?.querySelectorAll('.review-item') || [])]
    if (!rows.length) return
    const index = rows.indexOf(document.activeElement)
    let next = index
    if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = rows.length - 1
    else if (event.key === 'ArrowDown') next = index < 0 ? 0 : Math.min(rows.length - 1, index + 1)
    else next = index < 0 ? rows.length - 1 : Math.max(0, index - 1)
    event.preventDefault()
    rows[next]?.focus()
    rows[next]?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <div className="review-panel" data-review-panel="">
      <div className="panel-head">
        <span>{t('review.panelTitle')}</span>
        {items.length ? <span className="review-count">{items.length}</span> : null}
      </div>
      {items.length ? (
        <div className="review-filters" role="group" aria-label={t('review.panelTitle')}>
          {FILTERS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={`review-filter${shownFilter === option.id ? ' active' : ''}`}
              data-filter={option.id}
              aria-pressed={shownFilter === option.id}
              disabled={!counts[option.id]}
              onClick={() => setFilter(option.id)}
            >
              <span>{t(option.label)}</span>
              <span className="review-filter-count">{counts[option.id]}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="review-list" ref={listRef} onKeyDown={onKeyDown}>
        {!hasDocument ? (
          <div className="review-empty">
            <p>{t('review.panelNoDoc')}</p>
          </div>
        ) : !items.length ? (
          <div className="review-empty">
            <p className="review-empty-title">{t('review.panelEmpty')}</p>
            <p>{t('review.panelHowTo')}</p>
          </div>
        ) : (
          groups.map((group) => (
            <div className="review-group" key={`${group.headingStart}:${group.items[0].start}`}>
              {group.heading ? (
                <div className="review-group-head" title={group.heading}>{group.heading}</div>
              ) : null}
              {group.items.map((item) => {
                const key = itemKey(item)
                const isComment = item.category === 'comment'
                const comment = plainText(item.comment)
                const quote = item.kind === 'substitution'
                  ? `${plainText(item.oldText)} → ${plainText(item.newText)}`
                  : plainText(item.quote)
                return (
                  <button
                    type="button"
                    key={key}
                    className={`review-item${activeKey === key ? ' active' : ''}`}
                    data-kind={item.kind}
                    data-start={item.start}
                    title={[quote, comment].filter(Boolean).join('\n')}
                    onClick={() => jump(item)}
                  >
                    <span className="review-tag" data-kind={item.kind}>{t(KIND_LABELS[item.kind])}</span>
                    <span className="review-body">
                      <ItemQuote item={item} />
                      {isComment ? (
                        <span className={`review-comment${comment ? '' : ' review-comment-empty'}`}>
                          {comment || t('review.emptyComment')}
                        </span>
                      ) : null}
                    </span>
                  </button>
                )
              })}
            </div>
          ))
        )}
      </div>
    </div>
  )
}
