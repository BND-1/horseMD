// What is dropped on the side panel belongs to the panel — the conversation or
// the terminal in front — and is never opened as a document (user 2026-12-28).
// Files and folders of the system, and entries of HorseMD's file tree.
export const TREE_PATH_TYPE = 'application/x-horsemd-path'

export const overPanel = (event) => Boolean(event.target?.closest?.('.hm-assistant'))
const types = (data) => Array.from(data?.types || [])
export const carriesFiles = (data) => types(data).some((type) => type === 'Files' || type === TREE_PATH_TYPE)
// The tree allows a move only; another effect would refuse the drop.
export const dropEffectOf = (data) => (types(data).includes(TREE_PATH_TYPE) ? 'move' : 'copy')

// → [{ file, path }]; `path` '' = not a file on the disk (a picture dragged
// out of a page). Read during the drop: afterwards the event is empty.
export function droppedEntries(data, pathOf = () => '') {
  const own = data?.getData(TREE_PATH_TYPE)
  if (own) return [{ file: null, path: own }]
  return entriesOf([...(data?.files || [])], pathOf)
}

export const entriesOf = (files, pathOf) => files.map((file) => {
  let path = ''
  try { path = pathOf(file) || '' } catch { /* not from the disk */ }
  return { file, path }
})

// Files copied in Finder, Explorer or a chat program and pasted: only when
// each is a file on the disk (Excel puts a picture of its cells beside them).
export function copiedFiles(data, pathOf) {
  const files = [...(data?.files || [])]
  return files.length && entriesOf(files, pathOf).every((entry) => entry.path) ? files : []
}
