/* ───────────────────────────────────────────────────────────
   HorseMD 官网（無印风）— i18n / 淡入 / 画廊 / 下载直链
   ─────────────────────────────────────────────────────────── */

/* ── i18n ─────────────────────────────────────────────────── */
const I18N = {
  zh: {
    'nav.features': '特性', 'nav.themes': '主题', 'nav.guide': '教程', 'nav.account': '账号',
    'hero.kicker': '免费 · 开源 · 不要账号',
    'hero.l1': '一个窗口，', 'hero.l2': '装下所有 .md 文件',
    'hero.sub': '一个免费的 Typora 平替，但不止于此。',
    'cta.win': '下载 Windows 版', 'cta.mac': 'macOS 下载 & 安装', 'cta.android': '下载安卓 APK', 'cta.linux': '下载 Linux .deb',
    'cta.mirror': '国内加速 ↓', 'cta.arch': 'Arch Linux 包 ↓', 'cta.mirrorAlt': '海外 GitHub ↓',
    'hero.note': 'macOS（Apple 芯片 / Intel 均可）：已签名并经 Apple 公证，双击即可打开 · Windows 构建未签名：更多信息 → 仍要运行 · Linux：.deb 用 sudo dpkg -i 安装，Arch 用 sudo pacman -U 安装 · 安卓：安装 APK 时允许"未知来源" · iPhone / iPad：App Store 免费下载（中国大陆区暂未上架）',
    'hero.caption': 'HORSEMD · 文件树 / 标签页 / 所见即所得',
    'strip.tabs': '标签页', 'strip.tree': '文件树', 'strip.ai': 'AI 对话', 'strip.term': '终端', 'strip.i18n': 'EN / 中文', 'strip.themes': '6 套主题',
    'features.title': '它能做什么',
    'f1.title': '标签页', 'f1.body': '双击一个文件，是多一个标签，不是多一个窗口。',
    'f2.title': '文件夹工作区', 'f2.body': '整个文件夹挂在侧边栏，新建、重命名、删除都不用切出去。',
    'f3.title': '所见即所得', 'f3.body': '打字就渲染。表格、代码高亮、LaTeX、Mermaid、PlantUML、markmap 思维导图、任务清单都认。',
    'f4.title': '富文本复制', 'f4.body': '复制自带格式，粘进微信公众号、邮件、Notion 都不丢样式。',
    'ai.title': '<span class="title-part">可以用 AI，</span><span class="title-part">也可以当它不存在</span>',
    'ai.lead': '默认关闭，不打开就完全看不到。打开以后，用你自己的 key，或者电脑上的本地模型。',
    'ai.chat': 'AI 对话', 'ai.chat.note': '和 AI 聊这篇文档。Word、Excel、PDF、图片和整个文件夹也能拖进去问，回答一点就插进正文。',
    'ai.rewrite': 'AI 改写', 'ai.rewrite.note': '选中一段，让 AI 换个说法。删了哪几个字、加了哪几个字都标出来，你点「接受」才改。',
    'ai.term': '终端', 'ai.term.note': '在稿子旁边开终端，接上 Claude Code 或 Codex。稿子里写好的批注，一点就填进它的输入框。',
    'ai.foot': '支持 DeepSeek、通义千问、Kimi、智谱、豆包、OpenAI、Claude、Gemini 等 18 家服务，也支持 Ollama 和 LM Studio 本地模型。只有电脑版有。图中的回答是示例。<a href="https://guide.horsemd.yangsir.net/ai/" target="_blank" rel="noopener">看教程 ↗</a>',
    'themes.title': '六套主题',
    'themes.light': '明亮', 'themes.dark': '暗夜', 'themes.mist': '雾',
    'themes.sage': '鼠尾草', 'themes.rose': '玫瑰', 'themes.dusk': '暮色',
    'cta.playBeta': 'Google Play 内测 ↓',
    'beta.title': '<span class="title-part">安卓内测，</span><span class="title-part">还欢迎更多朋友加入</span>',
    'beta.lead': '大家好，HorseMD 安卓版正在 Google Play 内测。Google 要求新开发者找 12 个人连续测 14 天，才能正式上架。<strong>现在已经满 12 人</strong>（12 月 28 日），正在等满 14 天。中途有人退出就可能要重新等，所以还想再多几位朋友。已经加入的朋友，请先别退出测试。',
    'beta.need': '需要：一部能用 Google Play 的安卓手机（在国内要能访问 Google），一个 Google 账号。',
    'b1.title': '加入群组', 'b1.body': '用这个 Google 账号打开测试群组，点「加入群组」。', 'b1.link': '打开群组 ↗',
    'b2.title': '成为测试人员', 'b2.body': '用同一个账号打开测试页，点「成为测试人员」。', 'b2.link': '打开测试页 ↗',
    'b3.title': '安装', 'b3.body': '在 Google Play 安装 HorseMD（加入测试后才打得开）。', 'b3.link': 'Google Play ↗',
    'b4.title': '留 14 天', 'b4.body': '装好后至少留 14 天，别卸载、别退出测试，平时写东西就用用它。', 'b4.kbd': '14 天',
    'beta.note': '加入后来<a href="https://guide.horsemd.yangsir.net/community" target="_blank" rel="noopener">找我</a>反馈，方便凑人数。问题反馈：<a href="https://github.com/BND-1/horseMD/issues" target="_blank" rel="noopener">GitHub Issues</a>',
    '_title': 'HorseMD — 一个窗口，装下所有 .md 文件',
    '_desc': 'HorseMD：免费开源的 Typora 平替。标签页 + 文件树 + 所见即所得，还有可选的 AI 对话、AI 改写和终端。Windows、macOS、Linux、Android 与 iOS。',
  },
  en: {
    'nav.features': 'FEATURES', 'nav.themes': 'THEMES', 'nav.guide': 'GUIDE', 'nav.account': 'ACCOUNT',
    'hero.kicker': 'FREE · OPEN SOURCE · NO ACCOUNT',
    'hero.l1': 'One window.', 'hero.l2': 'Every .md file.',
    'hero.sub': 'A free Typora alternative, and then some.',
    'cta.win': 'Download for Windows', 'cta.mac': 'macOS — download & install', 'cta.android': 'Download Android APK', 'cta.linux': 'Download Linux .deb',
    'cta.mirror': 'CN mirror ↓', 'cta.arch': 'Arch Linux package ↓', 'cta.mirrorAlt': 'GitHub ↓',
    'hero.note': 'macOS (Apple Silicon / Intel): signed and notarized by Apple, opens with a double-click · Windows builds are unsigned: More info → Run anyway · Linux: install the .deb with sudo dpkg -i, or the Arch package with sudo pacman -U · Android: allow "unknown sources" when installing the APK · iPhone / iPad: free on the App Store (not yet in mainland China)',
    'hero.caption': 'HORSEMD · FILE TREE / TABS / WYSIWYG',
    'strip.tabs': 'Tabs', 'strip.tree': 'File tree', 'strip.ai': 'AI chat', 'strip.term': 'Terminal', 'strip.i18n': 'EN / 中文', 'strip.themes': '6 themes',
    'features.title': 'What it does',
    'f1.title': 'Tabs', 'f1.body': 'Double-click a file and you get a new tab, not another window.',
    'f2.title': 'Folder workspace', 'f2.body': 'Your folder hangs in the sidebar. Rename, create, delete without leaving.',
    'f3.title': 'WYSIWYG', 'f3.body': 'Type and it renders. Tables, code highlighting, LaTeX, Mermaid, PlantUML, markmap mind maps, task lists.',
    'f4.title': 'Rich-text copy', 'f4.body': 'Copy keeps formatting. Paste into WeChat, email, or Notion and it stays styled.',
    'ai.title': '<span class="title-part">Use AI,</span> <span class="title-part">or never see it</span>',
    'ai.lead': 'Off by default, and invisible until you turn it on. Bring your own key, or run a model on your own computer.',
    'ai.chat': 'AI chat', 'ai.chat.note': 'Talk about the document in front of you. Drop in Word, Excel, PDF, pictures or a whole folder, and put an answer into the text with one click.',
    'ai.rewrite': 'AI rewrite', 'ai.rewrite.note': 'Select a passage and ask for another wording. Every word taken out or added is marked, and nothing changes until you accept.',
    'ai.term': 'Terminal', 'ai.term.note': 'A terminal beside your draft, for Claude Code or Codex. The review notes in your document go into its input with one click.',
    'ai.foot': 'Works with 18 services, among them DeepSeek, Qwen, Kimi, OpenAI, Claude and Gemini, plus Ollama and LM Studio on your own computer. Desktop only. The answers shown are examples. <a href="https://guide.horsemd.yangsir.net/ai/" target="_blank" rel="noopener">Guide (Chinese) ↗</a>',
    'themes.title': 'Six themes',
    'themes.light': 'Light', 'themes.dark': 'Dark', 'themes.mist': 'Mist',
    'themes.sage': 'Sage', 'themes.rose': 'Rose', 'themes.dusk': 'Dusk',
    'cta.playBeta': 'Google Play beta ↓',
    'beta.title': '<span class="title-part">Android beta:</span> <span class="title-part">more testers welcome</span>',
    'beta.lead': 'Hi everyone — HorseMD for Android is in testing on Google Play. Google asks new developers to have 12 people test an app for 14 days in a row before it can go public. <strong>12 have joined</strong> (28 December) and the 14 days are running. If someone leaves, the wait may start again, so a few more would help. If you are already in, please stay in the test.',
    'beta.need': 'You need an Android phone with Google Play (in mainland China, one that can reach Google) and a Google account.',
    'b1.title': 'Join the group', 'b1.body': 'With that Google account, open the testers group and click “Join group”.', 'b1.link': 'Open group ↗',
    'b2.title': 'Become a tester', 'b2.body': 'With the same account, open the testing page and click “Become a tester”.', 'b2.link': 'Testing page ↗',
    'b3.title': 'Install', 'b3.body': 'Install HorseMD from Google Play (the page opens once you have joined the test).', 'b3.link': 'Google Play ↗',
    'b4.title': 'Keep it 14 days', 'b4.body': 'Keep it installed for at least 14 days — don’t uninstall or leave the test. Use it for your everyday writing.', 'b4.kbd': '14 days',
    'beta.note': 'Once you have joined, <a href="https://guide.horsemd.yangsir.net/community" target="_blank" rel="noopener">tell me</a> so I can keep count. Bugs and feedback: <a href="https://github.com/BND-1/horseMD/issues" target="_blank" rel="noopener">GitHub Issues</a>',
    '_title': 'HorseMD — One window. Every .md file.',
    '_desc': 'HorseMD: a free Typora alternative with tabs, a file-tree workspace, and optional AI chat, AI rewrite and a terminal. Open source, for Windows, macOS, Linux, Android and iOS.',
  },
}

const LANG_KEY = 'horsemd.site.lang'
let lang = localStorage.getItem(LANG_KEY)
  || (navigator.language && navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en')

function applyLang() {
  const dict = I18N[lang]
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.dataset.i18n
    if (dict[key] != null) el.innerHTML = dict[key]
  })
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  document.title = dict['_title']
  const meta = document.querySelector('meta[name="description"]')
  if (meta) meta.content = dict['_desc']
  document.getElementById('langToggle').textContent = lang === 'zh' ? 'EN' : '中文'
  localStorage.setItem(LANG_KEY, lang)
}
document.getElementById('langToggle').addEventListener('click', () => {
  lang = lang === 'zh' ? 'en' : 'zh'
  applyLang()
})
applyLang()

/* ── 淡入 ─────────────────────────────────────────────────── */
const io = new IntersectionObserver(entries => {
  entries.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) }
  })
}, { threshold: 0.1, rootMargin: '0px 0px -6% 0px' })
const revealElements = [...document.querySelectorAll('.reveal')]
revealElements.forEach((el, i) => {
  el.style.transitionDelay = `${(i % 3) * 80}ms`
  io.observe(el)
})

// IntersectionObserver can be delayed in background tabs and while lazy images
// change the mobile layout. Never leave content hidden after the user passes it.
function revealInOrAboveViewport() {
  for (const el of revealElements) {
    if (el.classList.contains('in')) continue
    const rect = el.getBoundingClientRect()
    if (rect.top <= window.innerHeight * 0.94) {
      el.classList.add('in')
      io.unobserve(el)
    }
  }
}
window.addEventListener('scroll', revealInOrAboveViewport, { passive: true })
window.addEventListener('resize', revealInOrAboveViewport)
requestAnimationFrame(revealInOrAboveViewport)

requestAnimationFrame(() => {
  document.querySelectorAll('.split-line').forEach((el, i) => {
    setTimeout(() => el.classList.add('in'), 120 + i * 180)
  })
})

/* ── 截图画廊（AI、主题）：双图交叉淡入 ───────────────────── */
document.querySelectorAll('.theme-stage').forEach(stage => {
  const [imgA, imgB] = stage.querySelectorAll('.theme-shot img')
  const note = stage.querySelector('.stage-note')
  const buttons = stage.querySelectorAll('.swatch')
  let front = imgA
  buttons.forEach(btn => {
    btn.addEventListener('click', () => {
      buttons.forEach(b => b.classList.toggle('active', b === btn))
      if (note) { note.dataset.i18n = btn.dataset.note; note.textContent = I18N[lang][btn.dataset.note] }
      const back = front === imgA ? imgB : imgA
      const src = `./assets/${btn.dataset.img}`
      // 图还没加载完又点了别的：只换最后点的那张
      const swap = () => {
        if (!btn.classList.contains('active')) return
        back.classList.add('on')
        front.classList.remove('on')
        front = back
      }
      if (front.getAttribute('src') === src) return
      back.onload = null
      back.src = src
      back.alt = btn.textContent.trim()
      if (back.complete) swap()
      else back.onload = swap
    })
  })
})

/* ── 按访客系统突出对应平台的下载卡 ──────────────────────── */
// 当前系统的卡置顶强调，其它平台降为次要。
const ua = navigator.userAgent
let primaryOs = 'windows'
// iPhone / iPad first: their UA also says "like Mac OS X", and iPadOS 13+
// reports a Mac UA (told apart by touch points).
if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) primaryOs = 'ios'
else if (/Macintosh|Mac OS X/i.test(ua)) primaryOs = 'macos'
else if (/Android/i.test(ua)) primaryOs = 'android'
else if (/Linux/i.test(ua)) primaryOs = 'linux'
const OS_OF = { dlWin: 'windows', dlMac: 'macos', dlAndroid: 'android', dlIos: 'ios', dlLinux: 'linux' }
for (const [id, os] of Object.entries(OS_OF)) {
  const card = document.getElementById(id)
  card.classList.add(os === primaryOs ? 'dl-primary' : 'dl-secondary')
  // 手机端纵排时把访客自己的系统排第一（styles.css .dl-item-primary）
  if (os === primaryOs) card.closest('.dl-item').classList.add('dl-item-primary')
}

/* ── GitHub Releases：填充版本号与安装包直链 + 国内加速镜像 ── */
// 三个平台主按钮统一走 GitHub 原始 release（海外用户首选、链接最稳）。
// "国内加速" 走 ghfast.top 公益前缀包一层 GitHub 链接，国内下载不转圈。
//   - Windows / macOS: GitHub 直链 + ghfast 加速
//   - Android: 最新 release 里的 APK 直链 + ghfast 加速（见下方 setAndroid）
// 注：macOS 主按钮 + 加速都指向安装说明（先选 Apple 芯片 / Intel 安装包）。
const CN = 'https://ghfast.top/'
fetch('https://api.github.com/repos/BND-1/horseMD/releases/latest')
  .then(r => (r.ok ? r.json() : null))
  .then(rel => {
    if (!rel) return
    const ver = rel.tag_name || ''
    if (ver) {
      document.getElementById('navVersion').textContent = ver
      document.getElementById('footVersion').textContent = ver
    }
    const assets = rel.assets || []
    // Windows: 直链 + 国内加速
    const win = assets.find(a => /\.exe$/i.test(a.name))
    if (win) {
      document.getElementById('dlWin').href = win.browser_download_url
      document.getElementById('dlWinCn').href = CN + win.browser_download_url
    }
    // Linux: .deb 直链 + 国内加速
    const deb = assets.find(a => /\.deb$/i.test(a.name))
    if (deb) {
      document.getElementById('dlLinux').href = deb.browser_download_url
      document.getElementById('dlLinuxCn').href = CN + deb.browser_download_url
    }
    // Arch Linux: pacman 包（#153）。中文界面走国内加速
    const arch = assets.find(a => /\.pkg\.tar\.(xz|zst)$/i.test(a.name))
    if (arch) {
      document.getElementById('dlArch').href = (lang === 'zh' ? CN : '') + arch.browser_download_url
    }
    // Android: 最新 release 带 APK 时用它，否则保留下方固定版本
    const apk = assets.find(a => /\.apk$/i.test(a.name))
    if (apk) setAndroid(apk.browser_download_url)
    // macOS: 主按钮 + 国内加速都指向安装说明（先选 Apple 芯片 / Intel）
    const macGuide = 'https://github.com/BND-1/horseMD#%E5%AE%89%E8%A3%85'
    document.getElementById('dlMacCn').href = CN + macGuide
  })
  .catch(() => { /* 静默回退到 releases 页 */ })

// Android APK: the latest release's .apk wins (set in the fetch above); this
// pinned version is only the fallback when the API call fails or the latest
// release has no APK. Keep it at the newest release that ships one. (Gitee
// mirror isn't synced past v0.3.1, so CN goes via ghfast + GitHub like the
// desktop buttons.) index.html's hrefs (releases/latest) are the no-JS fallback.
const APK_VER = '0.15.2'
const APK_URL = `https://github.com/BND-1/horseMD/releases/download/v${APK_VER}/HorseMD-${APK_VER}-android.apk`
const setAndroid = (url) => {
  document.getElementById('dlAndroid').href = url
  document.getElementById('dlAndroidGitee').href = CN + url
}
setAndroid(APK_URL)
