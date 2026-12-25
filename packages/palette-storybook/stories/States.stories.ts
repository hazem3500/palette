import type { Meta, StoryObj } from "@storybook/html";
import { pageThreads } from "../lib/fixtures.ts";
import { renderScene, widgetArgs, widgetArgTypes, type Ui, type WidgetArgs } from "../lib/palette.ts";

/** What a reviewer sees when the server is slow, broken, unreachable or empty. */
const meta = {
  title: "States",
  args: widgetArgs,
  argTypes: widgetArgTypes,
} satisfies Meta<WidgetArgs>;
export default meta;
type Story = StoryObj<WidgetArgs>;

const openList = async (ui: Ui) => {
  ui.controller.open();
  await ui.find(".list, .panel");
};
const threads = (args: WidgetArgs) => pageThreads(args.language);

/** The first request hasn't answered: the list is busy. */
export const Loading: Story = { render: renderScene({ threads, network: "pending", act: openList }) };

/** The server answers 500. */
export const ServerError: Story = { name: "Server error", render: renderScene({ threads, network: "error", act: openList }) };

/** The browser is offline. */
export const Offline: Story = { render: renderScene({ threads, network: "offline", act: openList }) };

/** A new project: no comments yet. */
export const EmptyProject: Story = { name: "Empty project", render: renderScene({ act: openList }) };

/** Signed out: sign-in options and guest names. */
export const SignedOut: Story = { name: "Signed out", render: renderScene({ threads, user: null, act: openList }) };
