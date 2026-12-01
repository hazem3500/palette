export const MOVE_CLONE = 'data-palette-move-clone';
export const INACCESSIBLE = '[aria-hidden="true"],[inert]';
const CONTROL = 'a,area,button,input,select,textarea,summary,label,dialog,audio,video,iframe,embed,object,[contenteditable],[autofocus],[accesskey],[onclick],[is]';
const WIDGET = /\b(button|checkbox|combobox|link|listbox|menuitem\w*|option|radio|scrollbar|searchbox|slider|spinbutton|switch|tab|textbox|treeitem)\b/;

export function cloneMovePreview<T extends Element>(element: T, readable: boolean, paint?: (node: Element, source: Element) => void): T {
  const root = element.cloneNode(true) as T;
  const sources = paint && [element, ...element.querySelectorAll('*')];
  const copies = [root, ...root.querySelectorAll('*')];
  copies.forEach((node, index) => {
    node.removeAttribute('id');
    node.removeAttribute('tabindex');
    node.removeAttribute('focusable');
    // Copied form fields must not add another value to the host form.
    if (node.matches('button,input,select,textarea')) node.removeAttribute('name');
    if (sources) {
      const source = sources[index];
      if (!index || sources.length < 400) paint!(node, source);
      // The visible copy can expose static content. It cannot provide working host controls.
      if (readable && (source.matches(CONTROL) || WIDGET.test(source.getAttribute('role') ?? '') || source.localName.includes('-') || source.shadowRoot))
        node.setAttribute('inert', '');
    }
  });
  root.setAttribute(MOVE_CLONE, '');
  if (!readable || element.closest(INACCESSIBLE)) {
    root.setAttribute('aria-hidden', 'true');
    root.setAttribute('inert', '');
  }
  if (readable) root.setAttribute('contenteditable', 'false');
  return root;
}
