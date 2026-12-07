import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import Panel from "@/app/components/panel";

const meta = {
  title: "Primitives/Panel",
  component: Panel,
  args: {
    name: "about",
    children: <p className="p-2 text-sm text-muted">Panel content sits inside the border.</p>,
  },
  decorators: [
    (Story) => (
      <div className="max-w-3xl p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Panel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Active: Story = {
  args: { active: true },
};

const onTagClick = fn();

export const WithTag: Story = {
  args: {
    tag: (
      <button onClick={onTagClick} className="px-1.5 hover:text-accent focus-visible:text-accent transition-colors cursor-pointer">
        [login]
      </button>
    ),
  },
  play: async ({ canvasElement }) => {
    const tag = within(canvasElement).getByRole("button", { name: "[login]" });
    await userEvent.tab();
    await expect(tag).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(onTagClick).toHaveBeenCalled();
  },
};

export const ActiveWithTag: Story = {
  args: { ...WithTag.args, active: true },
};

export const TagHiddenOnDesktop: Story = {
  args: {
    tag: <span className="px-1.5 sm:hidden">[login]</span>,
  },
};
