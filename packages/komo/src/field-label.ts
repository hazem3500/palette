let id = 0;

/** Visible names come from field metadata, never from the current value. */
export function fieldLabel(control: HTMLElement, field: { property: string; label: string; kind?: string; min?: number; max?: number }, container: HTMLElement): HTMLLabelElement {
  container.dataset.fieldLabel = field.label;
  const label = document.createElement("label");
  label.className = "design-field__label";
  control.id ||= `palette-field-${++id}`;
  label.htmlFor = control.id;
  // Units show inside numeric fields (field-controls.ts); the label is the name alone.
  label.textContent = field.label;
  return label;
}
