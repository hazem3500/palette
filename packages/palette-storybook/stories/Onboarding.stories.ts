import type { Meta, StoryObj } from "@storybook/html";
import { renderScene, widgetArgs, widgetArgTypes, type WidgetArgs } from "../lib/palette.ts";

/**
 * First run. `palette init` mounts Palette with `onboarding`, which opens the
 * project panel instead of comments until the owner finishes setup.
 */
const meta = {
  title: "Flows/Onboarding",
  args: widgetArgs,
  argTypes: widgetArgTypes,
} satisfies Meta<WidgetArgs>;
export default meta;
type Story = StoryObj<WidgetArgs>;

/** In the owner's own project, before sign-in: which sites should take feedback. */
export const Sites: Story = {
  render: renderScene({ user: null, options: { onboarding: { inProject: true, sites: ["https://northwind.example"] } } }),
};

/** Signed in to a workspace: usage and the approved sites. */
export const Workspace: Story = {
  render: renderScene({ options: { onboarding: { workspace: "northwind" } } }),
};
