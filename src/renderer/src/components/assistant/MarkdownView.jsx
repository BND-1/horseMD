// A chat answer as elements. The answer is untrusted text: only known
// Markdown becomes elements, raw HTML shows as written, and a picture is
// never loaded (its address could carry the document away) — it shows as text.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { nextLength, settleMarkdown, splitBlocks } from '../../lib/assistant/stream-text.js'
import IconAction from './IconAction.jsx'

const parser = unified().use(remarkParse).use(remarkGfm)
const safeUrl = (url) => (/^(https?:|mailto:)/i.test(url || '') ? url : null)

const words = new Intl.Segmenter(undefined, { granularity: 'word' })
// New words fade in; the ones before them keep their element (its key is the
// place in the text), so nothing fades twice.
const fading = (node) => {
  const from = node.position?.start.offset || 0
  return [...words.segment(node.value)].map(({ segment, index }) => <span key={from + index} className="hm-chat-word">{segment}</span>)
}

function CodeBlock({ node, t }) {
  return (
    <div className="hm-chat-code">
      <div className="hm-chat-code-head"><span>{node.lang || t('chat.code')}</span><IconAction icon="copy" label={t('assistant.copy')} doneLabel={t('assistant.copied')} onClick={() => window.api.copyText(node.value)} /></div>
      <pre><code>{node.value}</code></pre>
    </div>
  )
}

function render(node, key, t, live) {
  const inside = () => (node.children || []).map((child, index) => render(child, index, t, live))
  switch (node.type) {
    case 'paragraph': return <p key={key}>{inside()}</p>
    case 'heading': return <p key={key} className={`hm-chat-h hm-chat-h${Math.min(node.depth, 4)}`} role="heading" aria-level={node.depth}>{inside()}</p>
    case 'text': return live ? fading(node) : node.value
    case 'strong': return <strong key={key}>{inside()}</strong>
    case 'emphasis': return <em key={key}>{inside()}</em>
    case 'delete': return <del key={key}>{inside()}</del>
    case 'inlineCode': return <code key={key}>{node.value}</code>
    case 'break': return <br key={key} />
    case 'thematicBreak': return <hr key={key} />
    case 'blockquote': return <blockquote key={key}>{inside()}</blockquote>
    case 'code': return <CodeBlock key={key} node={node} t={t} />
    case 'list': return node.ordered
      ? <ol key={key} start={node.start ?? 1}>{inside()}</ol>
      : <ul key={key}>{inside()}</ul>
    case 'listItem': return <li key={key}>{node.checked != null && (node.checked ? '☑ ' : '☐ ')}{node.children.map((child, index) => (
      child.type === 'paragraph' && !node.spread ? <span key={index}>{child.children.map((part, i) => render(part, i, t, live))}</span> : render(child, index, t, live)
    ))}</li>
    case 'link': {
      const url = safeUrl(node.url)
      return url
        ? <a key={key} href={url} title={url} onClick={(event) => { event.preventDefault(); window.api.openExternal(url) }}>{inside()}</a>
        : <span key={key}>{inside()}</span>
    }
    case 'image': return <span key={key} className="hm-chat-image">[{t('chat.image')}{node.alt ? `：${node.alt}` : ''}]</span>
    case 'table': return (
      <div key={key} className="hm-chat-table"><table><tbody>
        {node.children.map((row, r) => (
          <tr key={r}>{row.children.map((cell, c) => {
            const Cell = r === 0 ? 'th' : 'td'
            return <Cell key={c}>{cell.children.map((child, i) => render(child, i, t, live))}</Cell>
          })}</tr>
        ))}
      </tbody></table></div>
    )
    case 'html': return <span key={key}>{node.value}</span>
    case 'root': return inside()
    default: return node.children ? <span key={key}>{inside()}</span> : <span key={key}>{node.value || ''}</span>
  }
}

const Block = memo(function Block({ text, live, t }) {
  const tree = useMemo(() => parser.parse(text), [text])
  return render(tree, 0, t, live)
})

const calm = () => document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches
const STEP_MS = 33

// How much of the answer is drawn: all of an old one; one that is being
// written follows its text evenly (lib/assistant/stream-text.js).
export function useDrawnLength(text, running) {
  // Back from the history in the middle of an answer: not all over again.
  const [drawn, setDrawn] = useState(() => (running && text.length < 400 ? 0 : text.length))
  const now = useRef(null)
  now.current = { text, running }
  const behind = drawn < text.length
  useEffect(() => {
    if (!behind) return undefined
    const timer = setInterval(() => setDrawn((length) => (calm() ? now.current.text.length : nextLength(now.current.text, length, !now.current.running))), STEP_MS)
    return () => clearInterval(timer)
  }, [behind])
  // The final text may be another one than its parts (a service that repeats).
  return Math.min(drawn, text.length)
}

export default memo(function MarkdownView({ text, running = false, onDrawn, t }) {
  const drawn = useDrawnLength(text, running)
  const live = running || drawn < text.length
  const blocks = useMemo(() => splitBlocks(live ? settleMarkdown(text.slice(0, drawn)) : text), [text, drawn, live])
  useLayoutEffect(() => { if (!live) onDrawn?.() }, [live, onDrawn])
  return (
    <div className={`hm-chat-markdown${live ? ' live' : ''}`}>
      {blocks.map((block, index) => <Block key={index} text={block} live={live && index === blocks.length - 1} t={t} />)}
    </div>
  )
})
