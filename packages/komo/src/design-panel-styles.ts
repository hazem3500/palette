export const designPanelStyles = `
.design-inspector__controls > * + * { border-top:1px solid #ffffff0d; }
.design-group { --palette-inset:12px; padding:0 var(--palette-inset) 10px; }
.design-section > .design-group { padding-bottom:12px; }
.design-group summary { cursor:pointer; display:flex; align-items:center; gap:4px; height:36px; color:#e9e6e1; font-size:11px; font-weight:600; list-style:none; }
.design-group summary::-webkit-details-marker { display:none; }
.design-group summary::after { content:''; width:5px; height:5px; margin:-2px 0 0 3px; border:solid #77736f; border-width:0 1.2px 1.2px 0; rotate:45deg; opacity:0; transition:opacity .12s,rotate .2s var(--ease-smooth-out); }
.design-group:not([open]) summary::after { rotate:-45deg; margin:0 0 0 2px; }
.design-group summary:is(:hover,:focus-visible)::after,.design-group:not([open]) summary::after { opacity:1; }
.design-group summary:focus-visible { outline-offset:-2px; border-radius:6px; }
.design-section { position:relative; --palette-inset:12px; }
.design-section__title { display:flex; align-items:center; height:36px; padding:0 var(--palette-inset); color:#898680; font-size:11px; font-weight:600; }
.design-section__tools { position:absolute; z-index:1; top:6px; right:calc(var(--palette-inset) - 4px); display:flex; gap:2px; }
.design-section__tools button { display:grid; place-items:center; width:24px; height:24px; border-radius:6px; color:#898680; font-size:16px; line-height:1; }
.design-section__tools button:hover { background:#ffffff12; color:#f1efeb; }
.design-text-edit { font-size:0 !important; }
.design-text-edit::before { content:'T'; font:600 13px/1 Georgia,"Times New Roman",serif; }
.design-text-edit[aria-label^="Finish"] { background:#bda6ef33; color:#e6dcfb !important; }
.design-text-edit:disabled { opacity:.35; cursor:default; }
.design-grid { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:6px; align-items:end; }
.design-field { position:relative; --lead:4px; min-width:0; height:32px; display:flex; align-items:center; border-radius:8px; background:#ffffff10; color:#aaa7a2; box-shadow:inset 0 1px #ffffff08; }
@media (prefers-reduced-motion:no-preference) { .design-field { transition:background-color .12s var(--ease-smooth-out),box-shadow .12s var(--ease-smooth-out); } }
@media (hover:hover) and (pointer:fine) { .design-field:hover { background-color:#ffffff18; } }
.design-field[data-scrubbing] { background-color:#bda6ef33; }
.design-quickbar .design-field__label { position:absolute; }
.design-field__label { white-space:nowrap; color:#c2bfc7; font-size:11px; line-height:14px; padding-left:9px; }
.design-field:has(>.design-field__glyph) > :is(label,.design-field__glyph) { cursor:ew-resize; user-select:none; touch-action:pan-y; }
.design-field__glyph,.design-field input[type=color] { order:-1; }
.design-inspector .design-field__glyph + input { text-align:right; }
.design-field:has(>.design-field__glyph) > label { padding-left:6px; display:flex; align-items:center; height:100%; }
.design-field:is(:has(>.design-token-binding,>.design-segments),[data-field-property=font-family]):not(.design-box__body *) { margin-top:20px; }
.design-field:is(:has(>.design-token-binding,>.design-segments),[data-field-property=font-family]):not(.design-box__body *) > label { position:absolute; inset:auto 0 calc(100% + 4px); height:auto; padding:0; }
.design-field--color > [data-property],.design-field > select { text-align:right; }
.design-field[data-field-property=opacity] { background-image:linear-gradient(90deg,#bda6ef38 var(--level,0%),transparent 0); }
.design-field__unit{flex:none;padding-right:8px;color:#aaa7b0;font-size:10px;pointer-events:none}
.design-field__unit:empty{display:none}
.design-field.design-field:has(>.design-field__unit:not(:empty))>input[data-property]{padding-right:2px}
.design-inspector :is(.design-box__link[aria-pressed=true],.design-segments button[aria-checked=true]) { color:#ede5ff; background-color:#bda6ef30; border-radius:6px; }
.design-field:focus-within { box-shadow:inset 0 0 0 1px #bda6ef; }
.design-field:has([aria-invalid="true"]) { box-shadow:inset 0 0 0 1px #fda29b; }
.design-field[data-wide] { grid-column:1/-1; }
.design-field:has(.design-field__glyph) { --lead:22px; }
.design-field--color { --lead:26px; }
.design-field > input:not([type="color"]),.design-field > select { flex:1; box-sizing:border-box; width:100%; min-width:0; height:100%; margin:0; padding:0 8px; border:0; border-radius:6px; outline:0; box-shadow:none; background:none; color:#f1efeb; font:inherit; font-size:11px; font-variant-numeric:tabular-nums; text-overflow:ellipsis; }
.design-field input[type="number"] { appearance:textfield; -moz-appearance:textfield; }
.design-field input::-webkit-inner-spin-button { appearance:none; }
.design-field__glyph { flex:none; display:grid; place-items:center; width:22px; height:100%; margin-right:-6px; color:#a09ca7; font-size:10px; font-weight:600; }
@media (hover:hover) and (pointer:fine) {
  .design-field:has(> :is(label,.design-field__glyph):hover) > .design-field__glyph { color:#dec7ff; }
}
.design-inspector [data-field-property=opacity] label { flex:2; }
.design-inspector [data-field-property=opacity] label::after { content:"↔"; margin-left:6px; font-size:14px; }
@media (max-width:380px) { .design-inspector .design-field:focus-within > label:not([style]) { max-width:40%; overflow:hidden; text-overflow:ellipsis; } }
.design-field__glyph svg { width:12px; height:12px; fill:none; stroke:currentColor; stroke-width:1.1; }
.design-field input[type="color"] { flex:none; width:16px; height:16px; margin:0 -2px 0 6px; padding:0; border:0; border-radius:4px; box-shadow:inset 0 0 0 1px #ffffff26; background:none; cursor:pointer; }
.design-field input[type="color"]::-webkit-color-swatch-wrapper { padding:0; }
.design-field input[type="color"]::-webkit-color-swatch { border:0; border-radius:4px; box-shadow:inset 0 0 0 1px #ffffff4d; }
.design-field input[type="color"]::-moz-color-swatch { border:0; border-radius:4px; }
.design-field input[data-clear]::-webkit-color-swatch { background:repeating-conic-gradient(#999 0 25%,#eee 0 50%) 0 0/8px 8px!important; }
.design-box { grid-column:1/-1; min-width:0; }

@media (max-width:520px) and (pointer:coarse) { .design-box__body .design-field { height:44px; } .design-inspector :is(.design-text-edit,.design-inspector__eye) { min-width:44px; min-height:44px; } }
/* Coarse pointers get 44px hit areas around slim visuals. */
@media (pointer:coarse) { .design-inspector .design-field > input[data-property]:focus { font-size:16px; } .design-section__title { height:44px; } .design-section__tools { top:0; right:calc(var(--palette-inset) - 10px); gap:0; } .design-section__tools button { width:44px; height:44px; border-radius:12px; }
.design-field input[type="color"] { position:relative; z-index:1; width:44px; height:44px; margin:-14px -16px -14px -8px; box-shadow:none; } .design-field input[type="color"]::-webkit-color-swatch-wrapper { padding:14px; }
.design-field:has(>.design-segments) { grid-column:1/-1; height:44px; } }
`;
