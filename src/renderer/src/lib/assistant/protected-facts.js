// Facts a rewrite must not change silently: numbers (dates and times are
// numbers), links and inline code. This finds that one CHANGED — not whether
// it is right. → { lost: [...], added: [...] }, empty when nothing did.
const PATTERN = /(`+)(?!`)([^\n]*?[^`\n])\1(?!`)|https?:\/\/[^\s<>()\[\]"'，。；、）》】]+|\]\(([^()\s]+)[^()]*\)|\d+(?:[.,:：/-]\d+)*%?/g

// 1,200 = 1200; full-width digits = digits.
const normal = (text) => text
  .replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xFEE0))
  .replace(/：/g, ':')

export function protectedFacts(text) {
  const found = []
  for (const match of normal(String(text ?? '')).matchAll(PATTERN)) {
    if (match[2] != null) found.push(`\`${match[2]}\``)
    else if (match[3] != null) found.push(match[3])
    else if (/^\d/.test(match[0])) found.push(match[0].replace(/,(?=\d{3}(?!\d))/g, ''))
    else found.push(match[0].replace(/[.,;:!?]+$/, ''))
  }
  return found
}

export function changedFacts(before, after) {
  const left = new Map()
  for (const fact of protectedFacts(before)) left.set(fact, (left.get(fact) || 0) + 1)
  const added = []
  for (const fact of protectedFacts(after)) {
    const count = left.get(fact) || 0
    if (count) left.set(fact, count - 1)
    else added.push(fact)
  }
  const lost = [...left].flatMap(([fact, count]) => Array(count).fill(fact))
  return { lost, added }
}
