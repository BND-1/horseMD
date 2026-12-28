// File names in a tree: numbers count as numbers (第9集 before 第10集, v4 before
// v11), as in Finder, Explorer and VS Code.
const collator = new Intl.Collator(undefined, { numeric: true })
export const compareNames = (a, b) => collator.compare(a, b)
// Folders first, then by name.
export const compareTreeNodes = (a, b) =>
  a.type !== b.type ? (a.type === 'dir' ? -1 : 1) : compareNames(a.name, b.name)
