// Pair the items of two sequences that are nearly the same (pure): the blocks
// of a Markdown source and the blocks of the document made from it.
//
// Items with the same key pair in document order, never crossing. What
// is left between two pairs — a block typed in the editor and not in the
// source yet, a block whose text the two sides spell differently — pairs
// in order when its kind agrees. Everything else stays unpaired (-1).
//
// One answer for the whole document, so a picture, an empty cell or a
// repeated paragraph can never be taken for another one further away: a search
// per block by its text or by its ordinal number did that.

const LCS_CELLS = 250_000

// Longest increasing run of `to` over anchors sorted by `from`.
const increasing = (anchors) => {
  const tails = []
  const before = new Array(anchors.length).fill(-1)
  anchors.forEach(([, to], index) => {
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (anchors[tails[mid]][1] < to) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) before[index] = tails[lo - 1]
    tails[lo] = index
  })
  const out = []
  for (let index = tails.length ? tails[tails.length - 1] : -1; index >= 0; index = before[index]) out.push(anchors[index])
  return out.reverse()
}

export function pairSequences(a, b, sameKind) {
  const aToB = new Int32Array(a.length).fill(-1)
  const bToA = new Int32Array(b.length).fill(-1)
  const pair = (i, j) => {
    aToB[i] = j
    bToA[j] = i
  }

  // No key in common to go by: in order, by kind.
  const byKind = (aFrom, aTo, bFrom, bTo) => {
    let j = bFrom
    for (let i = aFrom; i < aTo && j < bTo; i += 1) {
      let k = j
      while (k < bTo && !sameKind(a[i], b[k])) k += 1
      if (k < bTo) {
        pair(i, k)
        j = k + 1
      }
    }
  }

  const lcs = (aFrom, aTo, bFrom, bTo) => {
    const rows = aTo - aFrom
    const width = bTo - bFrom + 1
    const length = new Uint16Array((rows + 1) * width)
    for (let i = rows - 1; i >= 0; i -= 1) {
      for (let j = width - 2; j >= 0; j -= 1) {
        length[i * width + j] = a[aFrom + i].key === b[bFrom + j].key
          ? length[(i + 1) * width + j + 1] + 1
          : Math.max(length[(i + 1) * width + j], length[i * width + j + 1])
      }
    }
    let i = 0
    let j = 0
    let gapA = 0
    let gapB = 0
    while (i < rows && j < width - 1) {
      if (a[aFrom + i].key === b[bFrom + j].key) {
        byKind(aFrom + gapA, aFrom + i, bFrom + gapB, bFrom + j)
        pair(aFrom + i, bFrom + j)
        i += 1
        j += 1
        gapA = i
        gapB = j
      } else if (length[(i + 1) * width + j] >= length[i * width + j + 1]) i += 1
      else j += 1
    }
    byKind(aFrom + gapA, aTo, bFrom + gapB, bTo)
  }

  const stack = [[0, a.length, 0, b.length]]
  while (stack.length) {
    let [aFrom, aTo, bFrom, bTo] = stack.pop()
    while (aFrom < aTo && bFrom < bTo && a[aFrom].key === b[bFrom].key) pair(aFrom++, bFrom++)
    while (aFrom < aTo && bFrom < bTo && a[aTo - 1].key === b[bTo - 1].key) pair(--aTo, --bTo)
    if (aFrom >= aTo || bFrom >= bTo) continue
    if ((aTo - aFrom + 1) * (bTo - bFrom + 1) <= LCS_CELLS) {
      lcs(aFrom, aTo, bFrom, bTo)
      continue
    }
    // A long stretch: split it at the keys that occur once on each side.
    const seen = new Map()
    for (let i = aFrom; i < aTo; i += 1) {
      const entry = seen.get(a[i].key)
      if (entry) entry.a = -2
      else seen.set(a[i].key, { a: i, b: -1 })
    }
    for (let j = bFrom; j < bTo; j += 1) {
      const entry = seen.get(b[j].key)
      if (entry) entry.b = entry.b === -1 ? j : -2
    }
    const anchors = increasing([...seen.values()].filter((entry) => entry.a >= 0 && entry.b >= 0).map((entry) => [entry.a, entry.b]))
    if (!anchors.length) {
      byKind(aFrom, aTo, bFrom, bTo)
      continue
    }
    for (const [i, j] of anchors) {
      pair(i, j)
      stack.push([aFrom, i, bFrom, j])
      aFrom = i + 1
      bFrom = j + 1
    }
    stack.push([aFrom, aTo, bFrom, bTo])
  }
  return { aToB, bToA }
}
