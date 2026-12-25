import type { Meta, StoryObj } from "@storybook/html";
import { pageThreads } from "../lib/fixtures.ts";
import { renderScene, sleep, widgetArgs, widgetArgTypes, type WidgetArgs } from "../lib/palette.ts";

/** The reviewer's account: name, accent colour, sidebar mode, usage and project settings. */
const meta = {
  title: "Widget/Account",
  args: widgetArgs,
  argTypes: widgetArgTypes,
} satisfies Meta<WidgetArgs>;
export default meta;
type Story = StoryObj<WidgetArgs>;

const threads = (args: WidgetArgs) => pageThreads(args.language);

/** The profile with the six preset accents. Change Accent in Controls to see it follow. */
export const Profile: Story = {
  render: renderScene({ threads, act: async (ui) => void (await ui.press(/Account$/)) }),
};

/** The custom accent picker. Its eyedropper is stubbed here: Storybook never opens the system one. */
export const AccentPicker: Story = {
  name: "Accent picker",
  render: renderScene({
    threads,
    act: async (ui) => {
      await ui.press(/Account$/);
      await ui.press("Custom accent color");
    },
  }),
};

/** Project settings opened and scrolled into view: access, webhooks, members and invites. */
export const ProjectSettings: Story = {
  name: "Project settings",
  render: renderScene({
    threads,
    act: async (ui) => {
      await ui.press(/Account$/);
      await ui.press("Project settings");
      // The widget scrolls the opened section into view once it has grown.
      await sleep(700);
    },
  }),
};
