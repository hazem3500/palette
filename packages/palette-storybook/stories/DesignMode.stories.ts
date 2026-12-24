import type { Meta, StoryObj } from "@storybook/html";
import { pageThreads } from "../lib/fixtures.ts";
import { renderScene, sleep, widgetArgs, widgetArgTypes, type Ui, type WidgetArgs } from "../lib/palette.ts";

/**
 * Design mode (D): pick any element and try new styles on the live page, then post
 * them as a comment an agent can apply. Off with `features: { designMode: false }`.
 */
const meta = {
  title: "Widget/Design mode",
  args: widgetArgs,
  argTypes: widgetArgTypes,
} satisfies Meta<WidgetArgs>;
export default meta;
type Story = StoryObj<WidgetArgs>;

const threads = (args: WidgetArgs) => pageThreads(args.language);
const design = async (ui: Ui) => {
  await ui.press("Design mode");
  // Design mode loads on first use; it is ready when the toolbar offers the way out.
  await ui.byName("Exit design mode", { timeout: 5000 });
  await sleep(300);
};
const pick = async (ui: Ui) => {
  await design(ui);
  // The customers card carries no pin, so the tap lands on the page itself.
  await ui.tap("#kpi-customers");
  await ui.find(".design-quickbar__open, .design-inspector");
};

/** On, nothing picked yet: hover outlines elements. */
export const On: Story = { render: renderScene({ threads, act: design }) };

/** An element picked: handles and the quick bar (fill, radius, size). */
export const Picked: Story = { render: renderScene({ threads, act: pick }) };

/** The full inspector panel for the picked element. */
export const Panel: Story = {
  render: renderScene({
    threads,
    act: async (ui) => {
      await pick(ui);
      await ui.press(/^(Open the full inspector|Open inspector)$/);
      await ui.find(".design-inspector");
    },
  }),
};
