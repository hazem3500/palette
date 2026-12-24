import type { Meta, StoryObj } from "@storybook/html";
import { manyThreads, pageThreads } from "../lib/fixtures.ts";
import { renderScene, widgetArgs, widgetArgTypes, type WidgetArgs } from "../lib/palette.ts";

/** Pins mark each open thread on the element it is about, in its author's accent. */
const meta = {
  title: "Widget/Pins",
  args: widgetArgs,
  argTypes: widgetArgTypes,
  render: renderScene({ threads: (args) => pageThreads(args.language) }),
} satisfies Meta<WidgetArgs>;
export default meta;
type Story = StoryObj<WidgetArgs>;

/** The default: each author's initials, on the element they picked. */
export const OnThePage: Story = { name: "On the page" };

/** `pins.size: "compact"`: a small initial; full size on hover or focus. */
export const Compact: Story = { args: { pins: "compact" } };

/** `pins.size: "dot"`: an accent dot, strong while unread. */
export const Dots: Story = { args: { pins: "dot" } };

/** Twenty-four threads on eight targets: same-target pins stack, overlapping ones merge into a count. */
export const Crowded: Story = { render: renderScene({ threads: () => manyThreads(24) }) };
