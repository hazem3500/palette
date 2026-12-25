import type { Meta, StoryObj } from "@storybook/html";
import { pageThreads } from "../lib/fixtures.ts";
import { renderScene, widgetArgs, widgetArgTypes, type WidgetArgs } from "../lib/palette.ts";

/**
 * The floating toolbar every page gets: browse, comment, Design mode, the comment
 * list, More, the reviewer's account and dismiss. Keys: V, C, D, L, H, ?.
 */
const meta = {
  title: "Widget/Toolbar",
  args: widgetArgs,
  argTypes: widgetArgTypes,
  parameters: {
    docs: {
      source: {
        code: `import { initPalette } from "@hazem3500/palette";\n\ninitPalette({ endpoint: "https://palette.example.com", project: "YOUR_PROJECT_KEY" });`,
      },
    },
  },
} satisfies Meta<WidgetArgs>;
export default meta;
type Story = StoryObj<WidgetArgs>;

const threads = (args: WidgetArgs) => pageThreads(args.language);

/** Signed in, five open comments on the page, nothing selected. */
export const Idle: Story = { render: renderScene({ threads }) };

/** C: the pointer picks an element or drags an area to comment on. */
export const CommentMode: Story = {
  name: "Comment mode",
  render: renderScene({ threads, act: (ui) => ui.press("Add comment").then(() => undefined) }),
};

/** More: every command with its key, grouped, and the pin size choice. */
export const MoreMenu: Story = {
  name: "More menu",
  render: renderScene({ threads, act: (ui) => ui.press("More review tools").then(() => undefined) }),
};

/** `showToolbar: false`: nothing shows until `controller.open()` or Shift+K. */
export const Hidden: Story = {
  render: renderScene({ threads, options: { showToolbar: false } }),
  parameters: { docs: { source: { code: `initPalette({ endpoint, project, showToolbar: false });` } } },
};
