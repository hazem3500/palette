import type { Meta, StoryObj } from "@storybook/html";
import { applyAccent } from "../../komo/src/accent.ts";
import { springStep } from "../../komo/src/card-motion.ts";
import * as drawerMotion from "../../komo/src/drawer-expand-motion.ts";
import { animate } from "../../komo/src/lazy-motion.ts";
import { ready } from "../lib/palette.ts";
import {
  DEFAULT_ACCENT,
  PRESETS,
  durations,
  easings,
  fontSizes,
  fontWeights,
  literalColours,
  radii,
  shadows,
  themeVariables,
} from "../lib/tokens.ts";

/**
 * Palette's look, read live from the widget's stylesheets (packages/komo/src/styles.ts,
 * design-mode-styles.ts, design-panel-styles.ts), accent.ts and the motion modules.
 * Counts say how many declarations use a value, so the common ones lead.
 */
const meta = {
  title: "Foundations",
  parameters: { layout: "padded", controls: { disable: true } },
} satisfies Meta;
export default meta;
type Story = StoryObj;

function h(tag: string, className = "", ...children: (Node | string)[]) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}
const page = (title: string, lede: string, ...sections: Node[]) => {
  const root = h("article", "spec", h("h1", "", title), h("p", "spec-lede", lede), ...sections);
  ready();
  return root;
};
const section = (title: string, note: string, ...children: Node[]) =>
  h("section", "spec-section", h("h2", "", title), ...(note ? [h("p", "spec-note", note)] : []), ...children);
const code = (text: string) => h("code", "", text);
const uses = (count: number) => h("span", "spec-count", `${count}×`);

function swatch(value: string, label: string, detail?: string) {
  const chip = h("span", "spec-chip");
  chip.style.background = value;
  return h("figure", "spec-swatch", chip, h("figcaption", "", h("b", "", label), code(value), ...(detail ? [h("small", "", detail)] : [])));
}

export const Colours: Story = {
  render: () => {
    const accents = h("div", "spec-grid");
    for (const [name, value] of PRESETS) {
      const chip = h("span", "spec-accent", "Aa");
      applyAccent(chip, value);
      accents.append(
        h("figure", "spec-swatch", chip, h("figcaption", "", h("b", "", name + (value === DEFAULT_ACCENT ? " (default)" : "")), code(value), h("small", "", `ink ${chip.style.color}`))),
      );
    }
    const table = h("table", "spec-table");
    table.append(h("thead", "", h("tr", "", h("th", "", "Variable"), h("th", "", "Dark (default)"), h("th", "", "Light"))));
    const body = h("tbody");
    for (const variable of themeVariables()) {
      const cell = (value?: string) => {
        if (!value) return h("td", "spec-dim", "same");
        const chip = h("span", "spec-dot");
        chip.style.background = value;
        return h("td", "", chip, code(value));
      };
      const dark = cell(variable.dark);
      dark.classList.add("on-dark");
      const light = cell(variable.light);
      light.classList.add("on-light");
      body.append(h("tr", "", h("td", "", code(variable.name)), dark, light));
    }
    table.append(body);
    const literals = h("div", "spec-grid small");
    for (const { value, count } of literalColours()) literals.append(swatch(value, `${count}×`));
    return page(
      "Colours",
      "Three panels stay dark on every page, so they stand out on light ones: the comment list (and a thread opened from it), the account card and the Design panel. Everything else follows the page: pins, a thread opened from a pin, the composer, the toolbar, the more menu and shortcut help. Reviewers pick one accent: it fills their pins and avatar, and rings focus.",
      section("Accents", "The six presets in the account panel. applyAccent() picks dark or white ink for each by luminance.", accents),
      section("Surfaces", "Custom properties on the widget's shadow host. The comment list stays dark on purpose, on every page, and a thread opened from it stays dark too, so the sheet never changes colour under you.", table),
      section("In the CSS", "Hex colours written straight into the stylesheets, most used first.", literals),
    );
  },
};

export const Type: Story = {
  render: () => {
    const scale = h("div", "spec-type");
    for (const { value, count } of fontSizes())
      scale.append(h("div", "spec-type-row", h("span", "spec-type-meta", code(value), uses(count)), h("span", "", Object.assign(h("span", "", "The chart legend overlaps the last bar"), { style: `font-size:${value}` }))));
    const weights = h("div", "spec-type");
    for (const { value, count } of fontWeights())
      weights.append(h("div", "spec-type-row", h("span", "spec-type-meta", code(value), uses(count)), Object.assign(h("span", "", "Resolve comment"), { style: `font-weight:${value};font-size:16px` })));
    return page(
      "Type",
      "Palette uses the system UI font (ui-sans-serif, system-ui), so it reads as part of the host's browser, not the host's brand. Comments are 13–14px; labels and timestamps 11–12px.",
      section("Sizes", "Every pixel font-size in the widget's CSS.", scale),
      section("Weights", "", weights),
    );
  },
};

export const RadiusAndShadows: Story = {
  name: "Radius and shadows",
  render: () => {
    const corners = h("div", "spec-grid");
    for (const { value, count } of radii()) {
      const box = h("span", "spec-radius");
      box.style.borderRadius = value;
      corners.append(h("figure", "spec-swatch", box, h("figcaption", "", code(value), h("small", "", `${count}×`))));
    }
    const lifts = h("div", "spec-grid wide");
    for (const { value, count } of shadows().slice(0, 12)) {
      const box = h("span", "spec-shadow");
      box.style.boxShadow = value;
      lifts.append(h("figure", "spec-swatch", box, h("figcaption", "", code(value), h("small", "", `${count}×`))));
    }
    return page(
      "Radius and shadows",
      "Round, soft and close to the page: pins are circles, cards 12–16px, the toolbar a pill.",
      section("Corner radius", "border-radius values, smallest first.", corners),
      section("Shadows", "Drop shadows on cards, menus and pins (hairline insets left out).", lifts),
    );
  },
};

type Tween = { duration?: number; ease?: unknown; delay?: number; type?: string; bounce?: number };
const springs = (Object.entries(drawerMotion) as [string, unknown][]).filter(
  (entry): entry is [string, Tween] => typeof entry[1] === "object" && entry[1] !== null,
);

export const Motion: Story = {
  render: () => {
    const runs: (() => void)[] = [];
    const lane = (label: Node, detail: string, play: (ball: HTMLElement, track: HTMLElement) => void) => {
      const ball = h("span", "spec-ball");
      const track = h("span", "spec-track", ball);
      runs.push(() => play(ball, track));
      return h("div", "spec-lane", h("span", "spec-lane-label", label, h("small", "", detail)), track);
    };
    const travel = (track: HTMLElement) => track.clientWidth - 20;
    const css = h("div", "spec-lanes");
    for (const { value, count } of easings().slice(0, 8))
      css.append(
        lane(code(value), `${count}× · shown over 600ms`, (ball, track) =>
          ball.animate([{ transform: "translateX(0)" }, { transform: `translateX(${travel(track)}px)` }], { duration: 600, easing: value, fill: "forwards" }),
        ),
      );
    const times = h("div", "spec-lanes");
    for (const { value, count, ms } of durations().slice(0, 10))
      times.append(
        lane(code(value), `${count}× · ease-out`, (ball, track) =>
          ball.animate([{ transform: "translateX(0)" }, { transform: `translateX(${travel(track)}px)` }], { duration: ms, easing: "ease-out", fill: "forwards" }),
        ),
      );
    const js = h("div", "spec-lanes");
    for (const [name, options] of springs)
      js.append(
        lane(code(name), JSON.stringify(options).replaceAll('"', "").replaceAll(",", ", "), (ball, track) => {
          ball.style.transform = "translateX(0)";
          animate(ball, { transform: ["translateX(0px)", `translateX(${travel(track)}px)`] }, options as never);
        }),
      );
    js.append(
      lane(code("cardMotion springStep"), "stiffness 600, damping 34: the open card follows its pin", (ball, track) => {
        let x = 0,
          v = 0,
          last = performance.now();
        const target = travel(track);
        const tick = (now: number) => {
          const dt = Math.min((now - last) / 1000, 0.032);
          last = now;
          for (let i = 0; i < 4; i++) ({ value: x, velocity: v } = springStep(x, v, target, dt / 4));
          ball.style.transform = `translateX(${x}px)`;
          if (Math.abs(target - x) > 0.1 || Math.abs(v) > 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    );
    const replay = h("button", "spec-replay", "Replay");
    replay.setAttribute("type", "button");
    replay.addEventListener("click", () => runs.forEach((run) => run()));
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const root = page(
      "Motion",
      "Short and settled: most transitions run 150–250ms on cubic-bezier(0.22, 1, 0.36, 1), and the drawer and cards use springs. With reduced motion on, Palette swaps moves for fades or nothing.",
      replay,
      section("CSS easings", "Timing functions in the stylesheets, most used first.", css),
      section("CSS durations", "Each lane runs for its real duration.", times),
      section("Springs and tweens", "From drawer-expand-motion.ts and card-motion.ts, run with Motion as the widget does.", js),
    );
    if (!reduced) requestAnimationFrame(() => runs.forEach((run) => run()));
    return root;
  },
};
