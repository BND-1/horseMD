// A service's or an Agent's own logo (assets/ai-providers, sources in its
// README) on a white tile in every theme, like the sync services; another
// address keeps a plain icon.
import { Icon } from '../icons.jsx'
import { agentOf } from '../../lib/assistant/agents.js'

const files = import.meta.glob('../../assets/ai-providers/*.svg', { eager: true, query: '?url', import: 'default' })
const LOGOS = Object.fromEntries(Object.entries(files).map(([path, url]) => [path.split('/').pop().replace('.svg', ''), url]))

export function ServiceMark({ service, size = 'md', icon = 'globe' }) {
  const logo = LOGOS[service]
  if (!logo) return <span className={`sync-provider-mark generic ${size}`} aria-hidden="true"><Icon name={icon} size={{ md: 18, sm: 15, xs: 11 }[size]} /></span>
  return <span className={`sync-provider-mark logo ${size}`} data-ai-logo={service} aria-hidden="true"><img src={logo} alt="" draggable="false" /></span>
}

export function AgentMark({ command, size = 'sm' }) {
  const agent = agentOf(command)
  return <ServiceMark service={agent ? `agent-${agent.id}` : ''} size={size} icon="terminal" />
}
