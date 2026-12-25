export const designModeStyles = `
/* Design mode is deliberately an in-page preview: all controls remain in the
   widget shadow root and never become site styles. */
.design-outline {
  position:fixed; z-index:1; pointer-events:none; box-sizing:border-box;
  outline:2px solid var(--palette-selection,var(--komo-selection,#0c93f5)); outline-offset:2px;
  transition:opacity 80ms ease;
}
.design-outline[data-kind="hover"] { outline-style:dashed; opacity:.8; }
.design-outline--prospective[data-kind="hover"] { opacity:.55; }
/* The inspector replaces the Comments view inside Palette's shared sidebar surface. */
:host(.design-active) .toolbar { z-index:10; }
.design-inspector {
  position:absolute; inset:0; z-index:9;
  display:flex; flex-direction:column; overflow:hidden; color:#e9e6e1;
  background:#0d0d0d; border-radius:inherit;
  font:12px/1.4 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif; color-scheme:dark;
  opacity:0; translate:0 6px; pointer-events:none;
  transition:opacity .15s var(--ease-smooth-out),translate .25s var(--ease-smooth-out);
}
.design-inspector[hidden] { display:none; }
.design-inspector__grab { display:none; }
/* Frame docks the inspector in the sidebar column beside the scaled page. */
:host([data-sidebar="background"]) .design-inspector { position:fixed; inset:0 0 0 auto; width:380px; border-radius:0; }
/* The floating inspector drags by its heading, like the comment sidebar's grip. */
:host([data-sidebar="edge"]) .design-inspector__heading { cursor:grab; touch-action:none; padding-top:22px; }
/* The sidebar's own grip stays visible above the inspector, as it is above Comments. */
:host(.design-active[data-sidebar="edge"]) .edge-sidebar .edge-sidebar-grip { z-index:10; opacity:1 !important; }
.design-inspector[data-state="active"] { opacity:1; translate:0 0; pointer-events:auto; }
.design-inspector[data-state="closing"] { opacity:0; translate:0 4px; }
.design-inspector button { cursor:pointer; }
/* Header and icon buttons match the Comments panel's title and icons, on the inspector's 12px gutter. */
.design-inspector .design-inspector__heading:focus { outline:none; }
.design-inspector__heading { flex:none; display:flex; align-items:center; gap:4px; min-height:54px; padding:0 8px 0 12px; }
.design-inspector__identity { min-width:0; flex:1; display:flex; align-items:baseline; gap:6px; white-space:nowrap; }
.design-inspector__parent { flex:0 99 auto; min-width:4ch; overflow:hidden; text-overflow:ellipsis; margin-left:-6px; padding:2px 6px; border-radius:7px; color:#909090; font-size:15px; font-weight:500; }
.design-inspector__parent::after { content:'/'; margin-left:6px; color:#555; }
.design-inspector__target { min-width:0; overflow:hidden; text-overflow:ellipsis; color:#fff; font-weight:600; font-size:15px; }
.design-inspector__name { order:-1; flex:1 1 100%; min-width:0; overflow:hidden; text-overflow:ellipsis; color:#fff; font-weight:600; font-size:15px; line-height:1.3; }
.design-inspector__name:empty, .design-inspector[data-tokens] .design-inspector__name { display:none; }
/* A named element: the spoken name on its own line, the selector (in full) and classes beneath it. */
.design-inspector:not([data-tokens]) [data-named] { flex-wrap:wrap; column-gap:6px; row-gap:0; }
.design-inspector:not([data-tokens]) [data-named] :is(.design-inspector__target, small) { flex:0 1 auto; color:#909090; font-weight:400; font-size:12px; }
/* Its parent becomes an up-arrow icon button among the heading's actions, so no second tag word competes with the element's own. */
.design-inspector__heading > .design-inspector__parent { flex:none; display:grid; place-items:center; width:28px; min-width:28px; height:28px; margin:0; padding:0; }
.design-inspector__heading > .design-inspector__parent::after { content:none; }
.design-inspector__heading > .design-inspector__parent svg { width:16px; height:16px; }
.design-inspector__heading > .design-inspector__parent[hidden] { display:none; }
.design-inspector__heading small { min-width:0; flex-shrink:999; overflow:hidden; text-overflow:ellipsis; color:#909090; font-size:13px; }
.design-inspector__back,.design-inspector__close,.design-inspector__actions button { flex:none; display:grid; place-items:center; min-width:28px; height:28px; border-radius:7px; color:#909090; }
.design-inspector__back svg,.design-inspector__close svg,.design-inspector__actions svg { width:16px; height:16px; }
.design-inspector__back svg { rotate:90deg; }
.design-inspector__back[hidden] { display:none; }
@media (hover:hover) and (pointer:fine) { .design-inspector__back:hover,.design-inspector__parent:hover,.design-inspector__close:hover,.design-inspector__actions button:hover:not(:disabled) { background:#161616; color:#eee; } }
.design-inspector__controls { flex:1; min-height:0; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin; }
/* Empty state: the floating sidebar fits a compact, centered hint instead of an empty column. */
:host([data-sidebar="edge"]) .edge-sidebar[data-design-empty]:not([data-morphing]) { height:auto !important; }
:host([data-sidebar="edge"]) [data-design-empty] > .design-inspector { position:relative; inset:auto; }
.design-inspector[data-empty]:not([data-tokens]) .design-inspector__identity { opacity:0; pointer-events:none; }
.design-inspector[data-empty]:not([data-tokens]) .design-inspector__identity:focus-within { opacity:1; }
.design-inspector[data-empty] .design-inspector__controls { display:grid; place-items:center; }
.design-inspector[data-empty] .design-inspector__bar:not([data-changes],[data-message]) { display:none; }
/* One slim bar: a quiet Comment action, plus a change count and tools once something changed. */
.design-inspector__bar { flex:none; display:flex; flex-wrap:wrap; align-items:center; gap:8px; min-height:36px; padding:10px 12px; border-top:1px solid #ffffff0d; color:#909090; font-size:12px; container-type:inline-size; }
.design-inspector__count:empty { display:none; }
.design-inspector__actions { display:flex; align-items:center; gap:2px; margin-left:auto; }
.design-inspector__actions button:disabled { cursor:default; opacity:.35; }
/* Comment is Palette's primary action, as on the Comments panel. */
.design-inspector__actions button:last-child { position:relative; flex:none; white-space:nowrap; min-height:34px; margin-left:6px; padding:0 14px; border-radius:8px; background:var(--accent,#bda6ef); color:#211b2d; font-size:12px; font-weight:500; }
.design-inspector__actions button:last-child:hover:not(:disabled) { background:var(--accent,#bda6ef); color:#211b2d; filter:brightness(1.08); }
@media (pointer:coarse) { .design-inspector__actions button:last-child { min-height:44px; min-width:44px; } }
@container (max-width:419px) { .design-inspector__actions { flex-basis:calc(100% + 6px); margin-left:-6px; } .design-inspector__actions button:last-child { margin-left:auto; } }
.design-inspector :focus-visible { outline:2px solid var(--accent,#bda6ef); outline-offset:2px; }
@media (max-width:760px), (max-width:1000px) and (max-height:500px) {
  /* The element's own name wins the narrow heading. */
  .design-inspector .design-inspector__parent { display:none; }
  /* Leave the toolbar reachable beneath the sheet. */
  .design-inspector {
    position:fixed; inset:auto 12px calc(76px + env(safe-area-inset-bottom,0px));
    max-height:min(58dvh,560px);
    border-radius:24px; box-shadow:0 -1px 0 #ffffff24,0 16px 48px #0005;
    transition:translate 320ms cubic-bezier(.22,1,.36,1),scale 320ms cubic-bezier(.22,1,.36,1),opacity 150ms ease,transform .25s var(--ease-smooth-out);
    transform-origin:bottom center;
  }
  /* The 44px grab strip sits above the breadcrumb, never over it. */
  .design-inspector__heading { padding:34px 8px 0 18px; }
  .design-inspector__grab { display:block; position:absolute; top:0; left:50%; translate:-50% 0; width:68px; height:44px; touch-action:none; background:linear-gradient(#ffffff40,#ffffff40) 16px 12px/36px 4px no-repeat; }
  .design-inspector[data-empty]:not([data-tokens]) .design-inspector__identity { opacity:1; pointer-events:auto; }
  .design-inspector .design-field { height:34px; }
  /* Comment pins stay under the sheet. */
  :host(.design-active) .pins { z-index:0; }
  /* While the sheet is open, notices become a full-width strip tucked under its top edge, clear of the page header and the Comment button. */
  .design-inspector { anchor-name:--palette-sheet; }
  :host(.design-active) div:has(.design-inspector[data-state="active"]) ~ .toast:not([data-attached="true"]) { z-index:8; left:12px; right:12px; bottom:calc(52px + env(safe-area-inset-bottom,0px) + min(58dvh,560px)); width:auto; max-width:none; padding-bottom:34px; transform:none; }
  @supports (anchor-name:--a) { :host(.design-active) div:has(.design-inspector[data-state="active"]) ~ .toast:not([data-attached="true"]) { position-anchor:--palette-sheet; bottom:calc(anchor(top) - 24px); } }
}
@media (max-width:520px) and (pointer:coarse) { .design-inspector .design-field { height:44px; } }
@media (prefers-reduced-motion:reduce) {
  .design-outline,.design-inspector,.design-inspector__status { transition:none; animation:none; }
}
`;
