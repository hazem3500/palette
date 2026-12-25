import type { Meta, StoryObj } from "@storybook/html";
import { LONG_TEXT, pageThreads } from "../lib/fixtures.ts";
import { renderScene, widgetArgs, widgetArgTypes, type Ui, type WidgetArgs } from "../lib/palette.ts";

/** A new comment on an element: the composer opens beside it, with tags and an image. */
const meta = {
  title: "Widget/Composer",
  args: widgetArgs,
  argTypes: widgetArgTypes,
  parameters: {
    docs: { source: { code: `const palette = initPalette({ endpoint, project });\n// Start a comment on an element from your own UI:\npalette.comment(document.querySelector("#kpi-churn"));` } },
  },
} satisfies Meta<WidgetArgs>;
export default meta;
type Story = StoryObj<WidgetArgs>;

const compose = (text?: string) => async (ui: Ui) => {
  ui.controller.comment(document.querySelector("#kpi-churn")!);
  const field = await ui.find<HTMLTextAreaElement>("textarea");
  if (text) await ui.type(field, text);
};
const threads = (args: WidgetArgs) => pageThreads(args.language);

/** `controller.comment(element)` or C, then a click: an empty draft. */
export const Empty: Story = { render: renderScene({ threads, act: compose() }) };

/** A sentence in progress: Send is ready. */
export const Typing: Story = {
  render: renderScene({ threads, act: compose("Churn should say which month it covers, like the revenue card.") }),
};

/** Six sentences and a link: the field grows, then scrolls. */
export const VeryLong: Story = { name: "Very long text", render: renderScene({ threads, act: compose(LONG_TEXT) }) };

/** Arabic text on an Arabic page. */
export const Arabic: Story = {
  name: "Arabic (right to left)",
  args: { language: "ar" },
  render: renderScene({ threads: () => pageThreads("ar"), act: compose("يجب أن يوضّح معدل الإلغاء الشهر الذي يغطيه، مثل بطاقة الإيرادات.") }),
};
