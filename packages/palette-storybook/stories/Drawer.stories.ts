import type { Meta, StoryObj } from "@storybook/html";
import { manyThreads, pageThreads } from "../lib/fixtures.ts";
import { renderScene, widgetArgs, widgetArgTypes, type Ui, type WidgetArgs } from "../lib/palette.ts";

type Args = WidgetArgs & { comments: number };

/**
 * The comment list (L): a floating sidebar on desktop, a bottom drawer on a phone.
 * Search, filters, tags, pages and copy-for-agent live in its header.
 */
const meta = {
  title: "Widget/Drawer",
  args: { ...widgetArgs, comments: 40 },
  argTypes: { ...widgetArgTypes, comments: { control: { type: "range", min: 0, max: 120, step: 1 }, description: "Threads on the server." } },
} satisfies Meta<Args>;
export default meta;
type Story = StoryObj<Args>;

const openList = {
  act: async (ui: Ui) => {
    ui.controller.open();
    await ui.find(".thread-card, .list");
  },
};

/** Forty threads, a fifth of them resolved, with tags. Use the Comments control for more. */
export const ManyComments: Story = {
  name: "Many comments",
  render: (args) => renderScene({ threads: () => manyThreads(args.comments), ...openList })(args),
};

/** The everyday list: five threads on this page. */
export const FewComments: Story = {
  name: "Few comments",
  render: renderScene({ threads: (args) => pageThreads(args.language), ...openList }),
};

/** The same list in Arabic. */
export const Arabic: Story = {
  name: "Arabic (right to left)",
  args: { language: "ar" },
  render: renderScene({ threads: () => pageThreads("ar"), ...openList }),
};
