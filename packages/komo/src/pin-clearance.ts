const control = "a[href],area[href],button,label,input,select,textarea,summary,iframe,audio[controls],video[controls],[contenteditable],[tabindex],[onclick],[role=button],[role=link],[role=checkbox],[role=switch],[role=radio],[role=slider]";

export function pinHostControls(document: Document, overlay: Element): Element[] | null {
  const controls: Element[] = [];
  const roots: (Document | ShadowRoot)[] = [document];
  // An incomplete search cannot certify an invisible tap area. Cap work on
  // large pages, and include nested open roots even when their hosts are plain divs.
  let remaining = 2400;
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode() as Element | null; node; node = walker.nextNode() as Element | null) {
      if (!remaining--) return null;
      if (node === overlay) continue;
      if (node.shadowRoot) roots.push(node.shadowRoot);
      if (node.matches(control) || (!node.shadowRoot && node.localName.includes("-"))) {
        controls.push(node);
        if (controls.length > 200) return null;
      }
    }
  }
  return controls;
}
