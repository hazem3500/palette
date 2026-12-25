import type { Meta, StoryObj } from "@storybook/html";
import { longThread, pageThreads, richThread } from "../lib/fixtures.ts";
import { renderScene, sleep, widgetArgs, widgetArgTypes, type Ui, type WidgetArgs } from "../lib/palette.ts";

/** An open thread: the conversation card beside its pin, with reply, reactions, tags and resolve. */
const meta = {
  title: "Widget/Thread",
  args: widgetArgs,
  argTypes: widgetArgTypes,
} satisfies Meta<WidgetArgs>;
export default meta;
type Story = StoryObj<WidgetArgs>;

/** The element each thread's pin hangs on. */
const targets: Record<string, string> = { "t-chart": "#chart", "t-long": "#chart", "t-hero": "#hero-title", "t-cta": "#cta" };
const open = (id: string) => async (ui: Ui) => {
  // In a short frame (the docs pages) the pin can start below the fold, where it isn't drawn.
  // Only this frame scrolls: scrollIntoView would also scroll the docs page around it.
  const target = document.querySelector(targets[id] ?? "");
  if (target) scrollBy(0, target.getBoundingClientRect().top - innerHeight / 2);
  await sleep(120);
  (await ui.find(`.pin[data-thread="${id}"]`)).click();
  await ui.find(".dialog");
};

/** Four comments: replies, reactions, an edited comment, a mention and an attached screenshot. */
export const Conversation: Story = {
  render: renderScene({ threads: () => [richThread()], act: open("t-chart") }),
};

/** A short thread on the page's other pins, for comparison. */
export const Simple: Story = {
  render: renderScene({ threads: (args) => pageThreads(args.language), act: open("t-hero") }),
};

/** A six-sentence comment, a long name, one unbroken word and a long tag. */
export const LongText: Story = {
  name: "Long text",
  render: renderScene({ threads: () => [longThread()], act: open("t-long") }),
};

/** Arabic feedback on an Arabic page (`dir="rtl"`). */
export const Arabic: Story = {
  name: "Arabic (right to left)",
  args: { language: "ar" },
  render: renderScene({ threads: () => pageThreads("ar"), act: open("t-chart") }),
};

/** After Resolve: the thread leaves the page and the list's open count. */
export const Resolved: Story = {
  render: renderScene({
    threads: (args) => pageThreads(args.language),
    act: async (ui) => {
      await open("t-cta")(ui);
      await ui.press("Resolve comment");
    },
  }),
};
