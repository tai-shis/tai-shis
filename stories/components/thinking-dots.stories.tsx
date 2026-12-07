import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import ThinkingDots from "@/app/components/thinking-dots";

const meta = {
  title: "Composites/ThinkingDots",
  component: ThinkingDots,
  decorators: [(Story) => <p className="text-muted">ai › <Story /></p>],
} satisfies Meta<typeof ThinkingDots>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("thinking")).toHaveClass("sr-only");
  },
};
