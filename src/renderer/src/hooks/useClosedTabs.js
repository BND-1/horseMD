// The closed-tab stack of this window (重新打开关闭的标签页, #197): see
// lib/closed-tabs.js. A ref, not state — nothing renders from it; the tab
// menu asks `has()` when it opens.
import { useCallback, useRef } from 'react'
import { createClosedTabStack } from '../lib/closed-tabs.js'

export function useClosedTabs() {
  const stackRef = useRef(null)
  if (!stackRef.current) stackRef.current = createClosedTabStack()
  const record = useCallback((entry, index) => stackRef.current.push(entry, index), [])
  const take = useCallback(() => stackRef.current.pop(), [])
  const has = useCallback(() => stackRef.current.size > 0, [])
  return { record, take, has }
}
