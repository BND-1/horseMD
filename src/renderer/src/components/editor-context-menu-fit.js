// Keeps the editor context menu and its submenus inside the window.
//
// The menu is placed at the pointer and pulled up when its bottom would leave
// the window; that measurement used getBoundingClientRect while the open
// animation (`menuFadeIn`, scale 0.95 → 1) was running, so it saw a menu 5 %
// short and left the real bottom up to ~30 px outside (an image's menu, 610 px
// once #200 added 剪切 / 粘贴 / 粘贴为纯文本 / 全选). Layout sizes
// (offsetHeight / offsetTop) are not scaled.
//
// A submenu opens beside its row (CSS :hover / :focus-within, top -6px). A row
// near the bottom of the window opened it past the bottom: its last items could
// not be reached (列表 / 块 conversions). It is moved up just enough, never
// above the window's top (macOS / Windows menus do the same).

const MARGIN = 8

export function fitMenuInWindow(menu) {
  if (!menu || !menu.isConnected) return
  const height = menu.offsetHeight
  if (!height) return
  const top = Number.parseFloat(menu.style.top)
  const current = Number.isFinite(top) ? top : menu.offsetTop
  const limit = window.innerHeight - MARGIN
  if (current + height > limit) menu.style.top = `${Math.max(MARGIN, limit - height)}px`
}

function submenuOf(parent) {
  for (const child of parent.children) {
    if (child.classList?.contains('block-menu-submenu')) return child
  }
  return null
}

function placeSubmenu(parent, submenu) {
  const height = submenu.offsetHeight
  if (!height) return false
  const natural = submenu.offsetTop // CSS top (-6px) relative to the row
  const rowTop = parent.getBoundingClientRect().top
  const limit = window.innerHeight - MARGIN
  if (rowTop + natural + height <= limit) return true
  const top = Math.max(MARGIN - rowTop, limit - height - rowTop)
  submenu.style.top = `${Math.round(top)}px`
  return true
}

// mouseover / focusin inside the menu: fit the submenu of the row under the
// pointer (or holding the focus). Nested submenus fit their own row. Running
// it again for the same row gives the same place (reset and set in one task:
// nothing is drawn in between).
export function fitSubmenuForEvent(event) {
  const parent = event?.target?.closest?.('.block-menu-submenu-parent')
  const submenu = parent && submenuOf(parent)
  if (!submenu) return
  submenu.style.top = ''
  if (placeSubmenu(parent, submenu)) return
  // Not shown yet (the hover style lands with the next frame): try then.
  requestAnimationFrame(() => {
    if (submenu.isConnected) placeSubmenu(parent, submenu)
  })
}
