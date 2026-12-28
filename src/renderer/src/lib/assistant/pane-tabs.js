// Which tab comes to the front when one closes: the next, else the one before.
export const afterClosing = (ids, id, active) => {
  if (id !== active) return active
  const at = ids.indexOf(id)
  return ids[at + 1] ?? ids[at - 1] ?? null
}

// Two tabs with one name: the later ones are counted (Terminal, Terminal 2 …).
// The number stays with its tab when an earlier one closes.
export const freeNumber = (tabs, title) => {
  const used = new Set(tabs.filter((tab) => tab.spec?.title === title).map((tab) => tab.number))
  let number = 1
  while (used.has(number)) number += 1
  return number
}

// What the program calls its window, without the sign it turns while it works
// (Claude Code: "✳ fix the tests").
export const programTitle = (text) => String(text || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/^[^\p{L}\p{N}~/\\]+/u, '').trim().slice(0, 120)
