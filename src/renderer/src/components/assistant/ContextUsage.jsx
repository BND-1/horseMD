// How much of the model's context this conversation takes, beside the model: a
// ring that fills (a number where nobody says how much the model holds), a
// list of what takes it, and the button that compacts the conversation.
import { useMenu } from './useMenu.js'

export const shortCount = (n) => (n < 1000 ? String(Math.round(n)) : n < 10_000 ? `${Math.floor(n / 100) / 10}K` : n < 1_000_000 ? `${Math.round(n / 1000)}K` : `${Math.floor(n / 100_000) / 10}M`)
const R = 6.25
const ROUND = 2 * Math.PI * R

export default function ContextUsage({ usage, limit = 0, max = '', onCompact, t }) {
  const { open, setOpen, ref } = useMenu()
  const { total, parts, exact } = usage
  const share = limit ? Math.min(1, total / limit) : 0
  const said = exact ? shortCount(total) : t('usage.about', { n: shortCount(total) })
  const words = limit ? t('usage.of', { n: said, max }) : said
  const rows = ['document', 'files', 'talk', 'other'].filter((name) => parts[name] > 0)
  const material = (parts.document || 0) + (parts.files || 0)
  return (
    <div className="hm-chat-usage" ref={ref} data-chat-usage={total} data-share={limit ? Math.round(share * 100) : ''}>
      <button type="button" className="hm-chat-service-button" aria-haspopup="dialog" aria-expanded={open} aria-label={`${t('usage.title')}: ${words}`} title={`${t('usage.title')}: ${words}`} data-full={share >= 0.8} onClick={() => setOpen(!open)}>
        {limit
          ? <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r={R} /><circle className="used" cx="8" cy="8" r={R} strokeDasharray={`${Math.max(0.6, share * ROUND)} ${ROUND}`} transform="rotate(-90 8 8)" /></svg>
          : <span>{shortCount(total)}</span>}
      </button>
      {open && (
        <div className="hm-chat-menu hm-chat-usage-menu" role="dialog" aria-label={t('usage.title')}>
          <p className="hm-chat-usage-head"><span>{t('usage.title')}</span><strong>{words}</strong></p>
          {limit > 0 && <div className="hm-chat-usage-bar" aria-hidden="true"><i style={{ width: `${Math.max(1, share * 100)}%` }} /></div>}
          <dl>{rows.map((name) => <div key={name} data-usage-part={name}><dt>{t(`usage.${name}`)}</dt><dd>{shortCount(parts[name])}</dd></div>)}</dl>
          <p className="hm-chat-usage-note">{t(!limit ? 'usage.unknown' : share >= 0.5 && material > total * 0.7 ? 'usage.material' : 'usage.auto')}</p>
          <button type="button" className="hm-chat-menu-row" data-chat-compact-now disabled={!onCompact} onClick={() => { setOpen(false); onCompact() }}>{t('compact.do')}</button>
        </div>
      )}
    </div>
  )
}
