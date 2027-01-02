// AI services the user can connect with their own key, or a model on their own
// computer (docs/ai-and-agent-prd.md §5.4). Addresses and key pages come from
// each service's own documentation (2026-12-25), and every address was asked
// with a wrong key: all have /models and /chat/completions. Model names are
// never written here: they are read from the service, or typed.
//
// Two protocols only: 'openai' (chat/completions, server-sent events) and
// 'anthropic' (Messages API through the official SDK).
//
// `keyUrl`: where a key is made. `setupUrl`: what has to be switched on there
// first. `install` / `commands`: how a model on this computer is started.
const openai = { protocol: 'openai', key: true }
export const AI_SERVICES = Object.freeze([
  { ...openai, id: 'deepseek', name: 'DeepSeek', group: 'cn', baseUrl: 'https://api.deepseek.com', keyUrl: 'https://platform.deepseek.com/api_keys' },
  { ...openai, id: 'qwen', name: '通义千问', group: 'cn', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', keyUrl: 'https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key' },
  { ...openai, id: 'kimi', name: 'Kimi', group: 'cn', baseUrl: 'https://api.moonshot.cn/v1', keyUrl: 'https://platform.kimi.com/console/api-keys' },
  { ...openai, id: 'zhipu', name: '智谱 GLM', group: 'cn', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', keyUrl: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys' },
  { ...openai, id: 'doubao', name: '豆包', group: 'cn', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', keyUrl: 'https://ark.volcengine.com/region:cn-beijing/apiKey', setupUrl: 'https://ark.volcengine.com/region:cn-beijing/openManagement' },
  { ...openai, id: 'hunyuan', name: '腾讯混元', group: 'cn', baseUrl: 'https://tokenhub.tencentmaas.com/v1', keyUrl: 'https://console.cloud.tencent.com/tokenhub/apikey' },
  { ...openai, id: 'minimax', name: 'MiniMax', group: 'cn', baseUrl: 'https://api.minimax.cn/v1', keyUrl: 'https://platform.minimax.cn/user-center/basic-information/interface-key' },
  { ...openai, id: 'qianfan', name: '百度千帆', group: 'cn', baseUrl: 'https://qianfan.baidubce.com/v2', keyUrl: 'https://console.bce.baidu.com/iam/#/iam/apikey/list' },
  { ...openai, id: 'stepfun', name: '阶跃星辰', group: 'cn', baseUrl: 'https://api.stepfun.com/v1', keyUrl: 'https://platform.stepfun.com/interface-key' },
  { ...openai, id: 'siliconflow', name: '硅基流动', group: 'cn', baseUrl: 'https://api.siliconflow.cn/v1', keyUrl: 'https://cloud.siliconflow.cn/account/ak' },
  { ...openai, id: 'openai', name: 'OpenAI', group: 'world', baseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'claude', name: 'Claude', group: 'world', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com', key: true, keyUrl: 'https://platform.claude.com/settings/keys' },
  { ...openai, id: 'gemini', name: 'Gemini', group: 'world', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyUrl: 'https://aistudio.google.com/apikey' },
  { ...openai, id: 'grok', name: 'Grok', group: 'world', baseUrl: 'https://api.grok.com/v1', keyUrl: 'https://console.x.ai/team/default/api-keys' },
  { ...openai, id: 'mistral', name: 'Mistral', group: 'world', baseUrl: 'https://api.mistral.ai/v1', keyUrl: 'https://console.mistral.ai/api-keys' },
  { ...openai, id: 'openrouter', name: 'OpenRouter', group: 'world', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/settings/keys' },
  { ...openai, id: 'aiapi-network', name: 'AI API', group: 'world', baseUrl: 'https://api.aiapi.network/v1', keyUrl: 'https://aiapi.network/keys' },
  { id: 'ollama', name: 'Ollama', group: 'local', protocol: 'openai', baseUrl: 'http://localhost:11434/v1', key: false, install: 'https://ollama.com/download', commands: { get: 'ollama pull qwen3' } },
  { id: 'lmstudio', name: 'LM Studio', group: 'local', protocol: 'openai', baseUrl: 'http://localhost:1234/v1', key: false, install: 'https://lmstudio.ai/download', commands: { start: 'lms server start' } },
  { id: 'custom', name: '', group: 'other', protocol: 'openai', baseUrl: '', key: false }
])

// A service's list also holds models that do not write text (pictures, speech,
// embeddings …). They are put aside in the picker, never made unusable.
const NOT_CHAT = /embed|rerank|bge-|\btts\b|-tts|whisper|asr\b|audio|speech|voice|transcri|realtime|live-|image|dall-e|sora|video|veo-|imagen|lyria|music|moderation|\bocr\b|t2i|t2v|i2v|\bwan\d|flux|stable-diffusion|kolors|seedream|seedance|cogview|cogvideo|cosyvoice|paraformer|guard\b/i
// `aside`: the ones the service itself says write something else.
export const isChatModel = (id, aside) => !NOT_CHAT.test(String(id || '')) && !aside?.includes(id)
export const writesText = (raw) => {
  const kinds = raw?.output_modalities ?? raw?.architecture?.output_modalities
  return !Array.isArray(kinds) || !kinds.length || kinds.includes('text')
}

export const aiServiceById = (id) => AI_SERVICES.find((service) => service.id === id) || null

const isLoopback = (host) => host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127\./.test(host)

// Hosts where plain http is acceptable: this computer, the local network and
// Tailscale (100.64.0.0/10, *.ts.net: encrypted by the tunnel itself).
export function isPrivateHost(hostname) {
  const host = String(hostname || '').toLowerCase()
  if (isLoopback(host)) return true
  const ip = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host)
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])]
    return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127)
  }
  return host.endsWith('.local') || host.endsWith('.ts.net') || (/^[a-z0-9-]+$/.test(host) && !/^\d+$/.test(host))
}

// → { ok, url, host, local, insecure } or { ok: false, error }.
export function checkAiBaseUrl(value) {
  let url
  try { url = new URL(String(value || '').trim()) } catch { return { ok: false, error: 'bad-url' } }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, error: 'bad-url' }
  if (url.username || url.password || url.search || url.hash) return { ok: false, error: 'bad-url' }
  const local = isLoopback(url.hostname)
  if (url.protocol === 'http:' && !isPrivateHost(url.hostname)) return { ok: false, error: 'http-public' }
  return {
    ok: true,
    url: `${url.origin}${url.pathname.replace(/\/+$/, '')}`,
    host: url.host,
    local,
    insecure: url.protocol === 'http:' && !local
  }
}
