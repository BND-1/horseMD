// Build-time fixes to Milkdown / ProseMirror library code that our own code
// cannot reach (closures inside compiled modules). Each fix names the exact source it
// replaces; when Milkdown changes it the build FAILS, so an upgrade has to
// look at the fix again instead of silently losing it.
//
// Used by electron.vite.config.mjs and vite.mobile.config.mjs, for the
// production build (Rollup `transform`) and for dev (the esbuild pre-bundle).

// The icon of a list marker / code-block button is sanitized HTML. The same
// few icons were parsed and sanitized again for every list item and every
// code block (682 + 230 times in an 80 000-character document): kept by text.
const iconFix = (name) => ({
  file: new RegExp(`[\\\\/]@milkdown[\\\\/]components[\\\\/]lib[\\\\/]${name}[\\\\/]index\\.js$`),
  find: `function Icon({ icon, class: className, onClick }) {
  return /* @__PURE__ */ h(
    "span",
    {
      class: clsx("milkdown-icon", className),
      onPointerdown: onClick,
      innerHTML: icon ? DOMPurify.sanitize(icon.trim()) : void 0
    }
  );
}`,
  replace: `const hmCleanIcons = new Map();
function hmCleanIcon(icon) {
  let clean = hmCleanIcons.get(icon);
  if (clean === void 0) {
    clean = DOMPurify.sanitize(icon);
    if (hmCleanIcons.size >= 500) hmCleanIcons.clear();
    hmCleanIcons.set(icon, clean);
  }
  return clean;
}
function Icon({ icon, class: className, onClick }) {
  return /* @__PURE__ */ h(
    "span",
    {
      class: clsx("milkdown-icon", className),
      onPointerdown: onClick,
      innerHTML: icon ? hmCleanIcon(icon.trim()) : void 0
    }
  );
}`
})

const FIXES = [
  {
    // Milkdown's listener plugin serialized the whole document while it was
    // opened, only to hand the text to `markdownUpdated` listeners as the
    // previous Markdown. HorseMD registers none (Editor.jsx listens to
    // `updated`), so every document was serialized twice on opening.
    file: /[\\/]@milkdown[\\/]plugin-listener[\\/]lib[\\/]index\.js$/,
    find: `prevMarkdown = serializer(instance.doc);`,
    replace: `if (listeners.markdownUpdated.length > 0) prevMarkdown = serializer(instance.doc);`
  },
  iconFix('list-item-block'),
  iconFix('code-block'),
  {
    // Crepe's list item node view restores the selection it saw at mount one
    // animation frame later (moving contentDOM into the Vue tree loses the DOM
    // selection). It checks only that the document did not change: a click or
    // arrow key inside that frame was undone — the caret jumped back. A
    // window whose frames are delayed (in the background, just opened)
    // made that a window of seconds: Windows test PC 2026-11-06, a click into
    // a list item right after opening landed at the document start, and the
    // DOM caret of a converted list stayed in the wrong item until a frame
    // came. Restore right after the update that mounted the item (a
    // microtask: the node view is in the document by then), and only while
    // the selection is still the one seen at mount.
    //
    // Vue calls the content wrapper's ref on EVERY re-render (a checkbox
    // toggle, a label change), and appendChild of the already placed
    // contentDOM took it out and put it back: the DOM caret inside was lost
    // and ProseMirror's mutation observer read the lost caret (a microtask,
    // before our restore) — after ticking a task the caret sat in the heading
    // above. Nothing moves when contentDOM is already in place, so nothing is
    // lost.
    file: /[\\/]@milkdown[\\/]components[\\/]lib[\\/]list-item-block[\\/]index\.js$/,
    find: `      const onMount = (div) => {
        const { anchor, head } = view.state.selection;
        div.appendChild(contentDOM);
        const anchorPos = view.state.doc.resolve(anchor);
        const headPos = view.state.doc.resolve(head);
        raf = requestAnimationFrame(() => {
          cancelAnimationFrame(raf);
          if (!anchorPos.doc.eq(view.state.doc)) return;`,
    replace: `      const onMount = (div) => {
        if (contentDOM.parentNode === div) return;
        const mountedSelection = view.state.selection;
        const { anchor, head } = mountedSelection;
        div.appendChild(contentDOM);
        const anchorPos = view.state.doc.resolve(anchor);
        const headPos = view.state.doc.resolve(head);
        queueMicrotask(() => {
          if (!dom.isConnected) return;
          if (!anchorPos.doc.eq(view.state.doc)) return;
          if (view.state.selection !== mountedSelection && !view.state.selection.eq(mountedSelection)) return;`
  },
  {
    // prosemirror-tables puts a text selection back into its first block when
    // only one end is in a cell, or the ends are in two cells, and the
    // selection ends at the START of a text block. A table whose last cell is
    // empty ends exactly there: a drag from a code block over such a table
    // (user report 2026-12-12, editor-drag-select.js) kept only the code. A
    // selection that takes in whole tables stays.
    file: /[\\/]prosemirror-tables[\\/]dist[\\/]index\.js$/,
    find: `	return fromCellBoundaryNode !== toCellBoundaryNode && $to.parentOffset === 0;
}`,
    replace: `	return fromCellBoundaryNode !== toCellBoundaryNode && $to.parentOffset === 0 && !hmTakesWholeTables($from, $to);
}
function hmTakesWholeTables($from, $to) {
	if ($from.node($from.sharedDepth($to.pos)).type.spec.tableRole) return false;
	const atEdge = ($pos, last) => {
		let edge = last ? $pos.parentOffset === $pos.parent.content.size : $pos.parentOffset === 0;
		for (let depth = $pos.depth; depth > 0; depth--) {
			if ($pos.node(depth).type.spec.tableRole === "table") return edge;
			edge = edge && $pos.index(depth - 1) === (last ? $pos.node(depth - 1).childCount - 1 : 0);
		}
		return true;
	};
	return atEdge($from, false) && atEdge($to, true);
}`
  },
  {
    // An update that changes nothing in the table itself (only decorations: the
    // caret's block is marked `hm-cv-keep`, cells are selected) was answered
    // "cannot update", so ProseMirror threw the whole table away and built it
    // again: every click into or out of a table. Its pictures loaded again,
    // and in a large document the new, not yet drawn table was 5em high for
    // a moment — everything below moved up, the caret left the window, and
    // the switch to source mode, which follows only a visible caret, stayed
    // where it was (user report 2026-12-20). There is nothing to do: true.
    file: /[\\/]@milkdown[\\/]components[\\/]lib[\\/]table-block[\\/]index\.js$/,
    find: `    if (node.sameMarkup(this.node) && node.content.eq(this.node.content))
      return false;
    this.node = node;
    this.nodeRef.value = node;`,
    replace: `    if (node.sameMarkup(this.node) && node.content.eq(this.node.content))
      return true;
    this.node = node;
    this.nodeRef.value = node;`
  },
  {
    // An image block got its height in pixels once, when the picture loaded:
    // in a column made narrower afterwards the width gave way, the height did
    // not, and `object-fit: cover` cut the sides off (user report 2026-12-25);
    // one opened in a narrow column stayed small. Now the block only says how
    // wide the picture is and its ratio, and app.css does the rest at every
    // width (and 界面缩放).
    file: /[\\/]@milkdown[\\/]components[\\/]lib[\\/]image-block[\\/]index\.js$/,
    find: `      let maxWidth = host.getBoundingClientRect().width;
      if (!maxWidth) return;
      if (config.maxWidth && config.maxWidth < maxWidth)
        maxWidth = config.maxWidth;
      const height = image.naturalHeight;
      const width = image.naturalWidth;
      let transformedHeight = width < maxWidth ? height : maxWidth * (height / width);
      if (config.maxHeight && transformedHeight > config.maxHeight)
        transformedHeight = config.maxHeight;
      const h2 = (transformedHeight * ((_a2 = ratio.value) != null ? _a2 : 1)).toFixed(2);
      image.dataset.origin = transformedHeight.toFixed(2);
      image.dataset.height = h2;
      image.style.height = \`\${h2}px\`;
      if (config.maxWidth) image.style.maxWidth = \`\${config.maxWidth}px\`;`,
    replace: `      if (image.naturalWidth) image.parentElement.style.setProperty("--hm-img-w", image.naturalWidth + "px");`
  },
  {
    // The same ratio on every change of the node (undo, a preset, source mode).
    file: /[\\/]@milkdown[\\/]components[\\/]lib[\\/]image-block[\\/]index\.js$/,
    find: `h("div", { class: "image-wrapper" },`,
    replace: `h("div", { class: "image-wrapper", style: { "--hm-img-r": ratio.value || 1 } },`
  },
  {
    // The bottom handle: a ratio, never wider than the column.
    file: /[\\/]@milkdown[\\/]components[\\/]lib[\\/]image-block[\\/]index\.js$/,
    find: `      let height = e.clientY - top;
      if (height < 100) height = 100;
      if (config.maxHeight && height > config.maxHeight)
        height = config.maxHeight;
      const h2 = Number(height).toFixed(2);
      image.dataset.height = h2;
      image.style.height = \`\${h2}px\`;`,
    replace: `      const hmColumn = image.closest(".milkdown-image-block").getBoundingClientRect().width;
      const hmZoom = Number(document.documentElement.style.getPropertyValue("--hm-ui-zoom")) || 1;
      const hmWidth = Math.min(image.naturalWidth / hmZoom, hmColumn);
      const hmFull = hmWidth * image.naturalHeight / image.naturalWidth;
      if (!hmFull) return;
      const hmHeight = Math.max(e.clientY - top, Math.min(100, hmFull));
      image.parentElement.style.setProperty("--hm-img-r", Math.min(hmHeight / hmFull, hmColumn / hmWidth));`
  },
  {
    file: /[\\/]@milkdown[\\/]components[\\/]lib[\\/]image-block[\\/]index\.js$/,
    find: `      const originHeight = Number(image.dataset.origin);
      const currentHeight = Number(image.dataset.height);
      const ratio2 = Number.parseFloat(
        Number(currentHeight / originHeight).toFixed(2)
      );`,
    replace: `      const ratio2 = Number.parseFloat(
        Number(image.parentElement.style.getPropertyValue("--hm-img-r") || NaN).toFixed(2)
      );`
  },
  {
    // A code block whose language is loaded already is created with its
    // highlighting, not drawn plain first and drawn again (two microtasks
    // later, so nobody saw it) — see lib/code-languages.js.
    file: /[\\/]@milkdown[\\/]components[\\/]lib[\\/]code-block[\\/]index\.js$/,
    find: `    this.initialized = true;
    this.cm = new EditorView({
      doc: this.node.textContent,
      root: this.view.root,
      extensions: [
        this.readOnlyConf.of(EditorState.readOnly.of(!this.view.editable)),
        drawSelection(),
        keymap.of(this.codeMirrorKeymap()),
        this.languageConf.of([]),`,
    replace: `    this.initialized = true;
    const hmName = this.node.attrs.language || "";
    const hmLanguage = this.loader.map[hmName.toLowerCase()]?.support;
    if (hmLanguage) this.languageName = this.node.attrs.language;
    this.cm = new EditorView({
      doc: this.node.textContent,
      root: this.view.root,
      extensions: [
        this.readOnlyConf.of(EditorState.readOnly.of(!this.view.editable)),
        drawSelection(),
        keymap.of(this.codeMirrorKeymap()),
        this.languageConf.of(hmLanguage || []),`
  },
  {
    // A code block gets its highlighting as soon as its language is loaded:
    // one CodeMirror update per block, and each read the page's selection
    // right after changing the DOM. Chromium lays out the whole document to
    // answer that — once per code block while a document opens (29 blocks:
    // 160 ms of 750). An editor without focus does nothing with the answer
    // (DocView.updateSelection returns), so it is not asked; CodeMirror reads
    // the selection itself on the next selection change, focus or measure.
    file: /[\\/]@milkdown[\\/]components[\\/]lib[\\/]code-block[\\/]index\.js$/,
    find: `      if (lang) {
        this.cm.dispatch({
          effects: this.languageConf.reconfigure(lang)
        });`,
    replace: `      if (lang) {
        const unread = this.cm.hasFocus ? null : this.cm.observer;
        if (unread) unread.readSelectionRange = () => false;
        try {
          this.cm.dispatch({
            effects: this.languageConf.reconfigure(lang)
          });
        } finally {
          if (unread) delete unread.readSelectionRange;
        }`
  },
  {
    // A preview drawn later (Mermaid, PlantUML) belongs to the text it was
    // asked for: when the block's text or language has changed since, the late
    // answer is dropped instead of covering the newer one.
    file: /[\\/]@milkdown[\\/]components[\\/]lib[\\/]code-block[\\/]index\.js$/,
    find: `      () => {
        const result = props.config.renderPreview(
          props.language.value,
          props.text.value,
          (value) => preview.value = value
        );`,
    replace: `      () => {
        const hmAsked = hmPreviewRun = {};
        const result = props.config.renderPreview(
          props.language.value,
          props.text.value,
          (value) => {
            if (hmPreviewRun === hmAsked) preview.value = value;
          }
        );`
  },
  {
    file: /[\\/]@milkdown[\\/]components[\\/]lib[\\/]code-block[\\/]index\.js$/,
    find: `    const preview = ref(null);
    onMounted(() => {`,
    replace: `    const preview = ref(null);
    let hmPreviewRun = null;
    onMounted(() => {`
  }
]

const apply = (id, code) => {
  let out = code
  for (const fix of FIXES) {
    if (!fix.file.test(id)) continue
    // Milkdown ships LF; normalize in case a checkout converted it.
    out = out.replace(/\r\n/g, '\n')
    if (!out.includes(fix.find)) {
      throw new Error(`milkdown-fixes: the code to patch in ${id} changed (Milkdown upgraded?). Review the fix in vite.milkdown-fixes.mjs.`)
    }
    out = out.replace(fix.find, fix.replace)
  }
  return out
}

export function milkdownFixes() {
  const applied = new Set()
  return {
    name: 'horsemd-milkdown-fixes',
    enforce: 'pre',
    transform(code, id) {
      const path = id.split('?')[0]
      const matching = FIXES.filter((fix) => fix.file.test(path))
      if (!matching.length) return null
      matching.forEach((fix) => applied.add(fix))
      return { code: apply(path, code), map: null }
    },
    // A fix whose file was never bundled (moved / renamed by an upgrade) is
    // lost just as silently as one whose code changed.
    buildEnd(error) {
      if (error || this.meta?.watchMode) return
      const missing = FIXES.filter((fix) => !applied.has(fix))
      if (missing.length) this.error(`milkdown-fixes: no bundled file matched ${missing.map((fix) => fix.file).join(', ')} — review vite.milkdown-fixes.mjs.`)
    },
    config() {
      return {
        optimizeDeps: {
          esbuildOptions: {
            plugins: [{
              name: 'horsemd-milkdown-fixes',
              setup(build) {
                build.onLoad({ filter: /(list-item-block|table-block|code-block|plugin-listener[\\/]lib|prosemirror-tables[\\/]dist)[\\/]index\.js$/ }, async (args) => {
                  if (!FIXES.some((fix) => fix.file.test(args.path))) return undefined
                  const { readFile } = await import('node:fs/promises')
                  return { contents: apply(args.path, await readFile(args.path, 'utf8')), loader: 'js' }
                })
              }
            }]
          }
        }
      }
    }
  }
}
