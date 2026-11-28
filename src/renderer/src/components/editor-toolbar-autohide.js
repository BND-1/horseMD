// The selection toolbar shows when the selection is FINISHED and stays while
// it lasts (Notion / Feishu / Google Docs).
//
// - Not while the mouse button is held (a drag selection): it appeared
//   mid-drag and followed the selection (user report 2026-11-23).
//   `hm-toolbar-selecting` hides it (visibility, so Milkdown keeps positioning
//   it) until the mouseup.
// - No auto-hide (user report 2026-11-27): it used to fade out 1 s after the
//   selection, so reaching for a far button often meant selecting again; a
//   user who does not want it turns it off in Settings. Milkdown hides it when
//   the selection collapses.
//
// Wired via prosePluginsCtx (the name is historical).
import { Plugin } from '@milkdown/prose/state'

const SELECTING_CLASS = 'hm-toolbar-selecting'

export function toolbarAutohidePlugin() {
  let dragging = false // the primary button went down in the editor and is still held

  const findToolbar = (view) => {
    const host = view.dom.closest?.('.milkdown') || view.dom.parentElement
    return host ? host.querySelector('.milkdown-toolbar') : null
  }

  return new Plugin({
    view(view) {
      const onDown = (e) => {
        if (e.button !== 0) return
        dragging = true
        findToolbar(view)?.classList.add(SELECTING_CLASS)
      }
      const release = () => {
        dragging = false
        findToolbar(view)?.classList.remove(SELECTING_CLASS)
      }
      // Capture on window: the release may happen outside the editor.
      const onUp = (e) => {
        if (e.button !== 0 || !dragging) return
        release()
      }
      // A release outside the window never reaches it: do not stay hidden.
      const onBlur = () => { if (dragging) release() }
      view.dom.addEventListener('mousedown', onDown, true)
      window.addEventListener('mouseup', onUp, true)
      window.addEventListener('blur', onBlur)
      return {
        update: (view) => {
          if (dragging) findToolbar(view)?.classList.add(SELECTING_CLASS)
        },
        destroy: () => {
          view.dom.removeEventListener('mousedown', onDown, true)
          window.removeEventListener('mouseup', onUp, true)
          window.removeEventListener('blur', onBlur)
        }
      }
    }
  })
}
