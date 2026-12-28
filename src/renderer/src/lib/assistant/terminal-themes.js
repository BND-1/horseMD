// Colours of the terminal panel (Settings › AI 与 Agent › 终端主题). '' = the
// app's own look, read from the page; the others are well-known terminal
// themes, their values from the theme files Ghostty ships (mbadolato/
// iTerm2-Color-Schemes, MIT). 'ghostty' is what Ghostty shows with no theme set.
const THEMES = [
  // id, name, background foreground cursor cursor-text selection selection-text, colours 0 – 15
  ['ghostty', 'Ghostty', '282c34 ffffff ffffff 353a44 ffffff 282c34', '1d1f21 cc6566 b6bd68 f0c674 82a2be b294bb 8abeb7 c4c8c6 666666 d54e53 b9ca4b e7c547 7aa6da c397d8 70c0b1 eaeaea'],
  ['one-dark', 'One Dark', '21252b abb2bf abb2bf 21252b 323844 abb2bf', '21252b e06c75 98c379 e5c07b 61afef c678dd 56b6c2 abb2bf 767676 e06c75 98c379 e5c07b 61afef c678dd 56b6c2 abb2bf'],
  ['tokyo-night', 'Tokyo Night', '1a1b26 c0caf5 c0caf5 15161e 33467c c0caf5', '15161e f7768e 9ece6a e0af68 7aa2f7 bb9af7 7dcfff a9b1d6 414868 f7768e 9ece6a e0af68 7aa2f7 bb9af7 7dcfff c0caf5'],
  ['catppuccin-mocha', 'Catppuccin Mocha', '1e1e2e cdd6f4 f5e0dc 1e1e2e 585b70 cdd6f4', '45475a f38ba8 a6e3a1 f9e2af 89b4fa f5c2e7 94e2d5 a6adc8 585b70 f37799 89d88b ebd391 74a8fc f2aede 6bd7ca bac2de'],
  ['dracula', 'Dracula', '282a36 f8f8f2 f8f8f2 282a36 44475a ffffff', '21222c ff5555 50fa7b f1fa8c bd93f9 ff79c6 8be9fd f8f8f2 6272a4 ff6e6e 69ff94 ffffa5 d6acff ff92df a4ffff ffffff'],
  ['nord', 'Nord', '2e3440 d8dee9 eceff4 282828 eceff4 4c566a', '3b4252 bf616a a3be8c ebcb8b 81a1c1 b48ead 88c0d0 e5e9f0 596377 bf616a a3be8c ebcb8b 81a1c1 b48ead 8fbcbb eceff4'],
  ['gruvbox-dark', 'Gruvbox Dark', '282828 ebdbb2 ebdbb2 282828 665c54 ebdbb2', '282828 cc241d 98971a d79921 458588 b16286 689d6a a89984 928374 fb4934 b8bb26 fabd2f 83a598 d3869b 8ec07c ebdbb2'],
  ['rose-pine', 'Rosé Pine', '191724 e0def4 e0def4 191724 403d52 e0def4', '26233a eb6f92 31748f f6c177 9ccfd8 c4a7e7 ebbcba e0def4 6e6a86 eb6f92 31748f f6c177 9ccfd8 c4a7e7 ebbcba e0def4'],
  ['solarized-dark', 'Solarized Dark', '002b36 839496 839496 073642 073642 93a1a1', '073642 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5 335e69 cb4b16 586e75 657b83 839496 6c71c4 93a1a1 fdf6e3'],
  ['github-light', 'GitHub Light', 'ffffff 1f2328 0969da 3c9cff 1f2328 ffffff', '24292f cf222e 116329 4d2d00 0969da 8250df 1b7c83 6e7781 57606a a40e26 1a7f37 633c01 218bff a475f9 3192aa 8c959f'],
  ['one-light', 'One Light', 'f9f9f9 2a2c33 bbbbbb ffffff ededed 2a2c33', '000000 de3e35 3f953a d2b67c 2f5af3 950095 3f953a bbbbbb 000000 de3e35 3f953a d2b67c 2f5af3 a00095 3f953a ffffff'],
  ['catppuccin-latte', 'Catppuccin Latte', 'eff1f5 4c4f69 dc8a78 eff1f5 acb0be 4c4f69', '5c5f77 d20f39 40a02b df8e1d 1e66f5 ea76cb 179299 acb0be 6c6f85 de293e 49af3d eea02d 456eff fe85d8 2d9fa8 bcc0cc'],
  ['rose-pine-dawn', 'Rosé Pine Dawn', 'faf4ed 575279 575279 faf4ed dfdad9 575279', 'f2e9e1 b4637a 286983 ea9d34 56949f 907aa9 d7827e 575279 9893a5 b4637a 286983 ea9d34 56949f 907aa9 d7827e 575279'],
  ['solarized-light', 'Solarized Light', 'fdf6e3 657b83 657b83 eee8d5 eee8d5 586e75', '073642 dc322f 859900 b58900 268bd2 d33682 2aa198 bbb5a2 002b36 cb4b16 586e75 657b83 839496 6c71c4 93a1a1 fdf6e3']
]

const PAGE = ['background', 'foreground', 'cursor', 'cursorAccent', 'selectionBackground', 'selectionForeground']
const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']
const COLOURS = [...NAMES, ...NAMES.map((name) => `bright${name[0].toUpperCase()}${name.slice(1)}`)]
const named = (names, values) => Object.fromEntries(values.split(' ').map((value, index) => [names[index], `#${value}`]))

export const TERMINAL_THEMES = THEMES.map(([id, name, page, colours]) => ({ id, name, colors: { ...named(PAGE, page), ...named(COLOURS, colours) } }))
export const terminalThemeColors = (id) => TERMINAL_THEMES.find((theme) => theme.id === id)?.colors || null
export const normalizeTerminalTheme = (id) => (terminalThemeColors(id) ? id : '')
