import type { Meta, StoryObj } from "@storybook/html";
import { pageThreads } from "../lib/fixtures.ts";
import { renderScene, widgetArgs, widgetArgTypes, type WidgetArgs } from "../lib/palette.ts";

/** Every command with its configured key, from More › Keyboard shortcuts or ?. */
const meta = {
  title: "Widget/Shortcut help",
  args: widgetArgs,
  argTypes: widgetArgTypes,
  parameters: { docs: { source: { code: `initPalette({ endpoint, project, shortcuts: { design: "Shift+D", comments: false } });` } } },
} satisfies Meta<WidgetArgs>;
export default meta;
type Story = StoryObj<WidgetArgs>;

const threads = (args: WidgetArgs) => pageThreads(args.language);

/** Browsing: General and Comments groups. */
export const Browsing: Story = {
  render: renderScene({
    threads,
    act: async (ui) => {
      await ui.press("More review tools");
      await ui.press("Keyboard shortcuts");
    },
  }),
};

/** With custom keys: Design mode on Shift+D, the list key turned off. */
export const CustomKeys: Story = {
  name: "Custom keys",
  render: renderScene({
    threads,
    options: { shortcuts: { design: "Shift+D", comments: false } },
    act: async (ui) => {
      await ui.press("More review tools");
      await ui.press("Keyboard shortcuts");
    },
  }),
};
