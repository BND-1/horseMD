import { Icon } from '../icons.jsx'

export default function DropOpenOverlay({ t }) {
  // The side panel takes what is dropped on it: it is left out.
  const panel = document.querySelector('.hm-assistant')?.offsetWidth || 0
  return (
    <div className="hm-drop-open-overlay" aria-hidden="true" style={panel ? { right: panel + 10 } : undefined}>
      <div className="hm-drop-open-card">
        <span className="hm-drop-open-icon"><Icon name="upload" size={24} /></span>
        <strong>{t('dropOpen.title')}</strong>
        <span>{t('dropOpen.hint')}</span>
      </div>
    </div>
  )
}
