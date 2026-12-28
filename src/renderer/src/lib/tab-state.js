// A rich ProseMirror edit reaches Milkdown's Markdown serializer on a short
// debounce. Keep that serialization separate from the user-facing dirty signal:
// a pending rich edit means the document has visibly changed, even though
// `content` has not received its source-preserving Markdown snapshot yet.
export function isTabDirty(tab) {
  return !!tab && (tab.content !== tab.savedContent || tab.pendingRichEdit === true)
}

// The tab's file is not at its path any more (moved, renamed or deleted by
// another program; main's file:missing). Held as the path it was missing at,
// so saving elsewhere or following the file ends it by itself.
export function isTabMissing(tab) {
  return !!tab?.path && tab.missingPath === tab.path
}
