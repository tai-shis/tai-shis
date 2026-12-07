import { after } from "next/server";
import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  safeValidateUIMessages,
  streamText,
  tool,
  toUIMessageStream,
} from "ai";
import { z } from "zod";
import { auth } from "@/app/lib/auth";
import { createCostCounter } from "@/app/lib/ai/cost";
import { PUBLIC_CHAT_PRICES, publicChatModel } from "@/app/lib/ai/models";
import { buildChatInstructions } from "@/app/lib/chat/prompt";
import {
  claimConversation,
  claimDailyMessage,
  getRemainingToday,
  getSpendTodayUsd,
  hasChatMessage,
  insertChatMessage,
} from "@/app/lib/chat/repository";
import { joinReplyTexts } from "@/app/lib/chat/reply-text";
import {
  DAILY_MESSAGE_LIMIT,
  DAILY_SPEND_CAP_USD,
  MAX_MESSAGE_CHARS,
  MAX_TURNS,
  type ChatMessageMetadata,
  type ChatUIMessage,
} from "@/app/lib/chat/limits";
import { searchVisibleProfileNotes } from "@/app/lib/profile/repository";

export const maxDuration = 30;

// History comes from the browser, so its total size is capped: a forged history could
// otherwise make every request arbitrarily expensive.
const MAX_BODY_CHARS = 60_000;
const MAX_REPLY_TOKENS = 500;
const MAX_STEPS = 3;
const SEARCH_RESULT_LIMIT = 6;

const searchProfile = tool({
  description:
    "Search Tai's written answers to interview questions and other notes about Tai. Use a few keywords from the visitor's question.",
  inputSchema: z.object({
    query: z.string().min(1).max(200).describe("A few keywords, like 'favorite language typescript'."),
  }),
  execute: async ({ query }) => {
    const matches = await searchVisibleProfileNotes(query, SEARCH_RESULT_LIMIT);
    return matches.length > 0 ? matches.map((match) => match.text) : "No matching notes.";
  },
});

const tools = { search_profile: searchProfile };

const requestSchema = z.object({
  id: z.uuid(),
  messages: z
    .array(
      z.looseObject({
        id: z.string().min(1).max(100),
        role: z.enum(["user", "assistant"]),
        parts: z.array(z.looseObject({ type: z.string(), text: z.unknown().optional() })),
      }),
    )
    .min(1)
    .max(MAX_TURNS * 2 - 1),
});

type RequestMessage = z.infer<typeof requestSchema>["messages"][number];

// Visitors send text only. Earlier replies keep their text and searches, so a follow-up can
// still see what an answer was based on. Every other part type is dropped.
const ALLOWED_PART_TYPES: Record<RequestMessage["role"], Set<string>> = {
  user: new Set(["text"]),
  assistant: new Set(["step-start", "text", "tool-search_profile"]),
};

function keepAllowedParts(messages: RequestMessage[]): RequestMessage[] {
  return messages.map((message) => ({
    ...message,
    parts: message.parts.filter((part) => ALLOWED_PART_TYPES[message.role].has(part.type)),
  }));
}

function getText(message: RequestMessage): string {
  return message.parts
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("")
    .trim();
}

function isValidConversation(messages: RequestMessage[]): boolean {
  if (messages.at(-1)?.role !== "user") return false;
  const userMessages = messages.filter((message) => message.role === "user");
  if (userMessages.length > MAX_TURNS) return false;
  return userMessages.every((message) => {
    const text = getText(message);
    return text.length > 0 && text.length <= MAX_MESSAGE_CHARS;
  });
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function textResponse(status: number, message: string): Response {
  return new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

const badRequest = () => textResponse(400, "That message couldn't be sent. Start a new chat and try again.");

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return textResponse(401, "Sign in to chat.");

  const body = await request.text();
  if (body.length > MAX_BODY_CHARS) return badRequest();
  const parsed = requestSchema.safeParse(parseJson(body));
  if (!parsed.success) return badRequest();
  const messages = keepAllowedParts(parsed.data.messages);
  if (!isValidConversation(messages)) return badRequest();
  const validated = await safeValidateUIMessages<ChatUIMessage>({ messages, tools });
  if (!validated.success) return badRequest();

  const conversationId = parsed.data.id;
  const userId = session.user.id;
  const isAdmin = session.user.role === "admin";

  if (!(await claimConversation(conversationId, userId))) {
    return textResponse(403, "This chat belongs to another account. Start a new chat.");
  }

  // Checked before claiming a message, so a day the chat is closed doesn't use up anyone's messages.
  if ((await getSpendTodayUsd()) >= DAILY_SPEND_CAP_USD) {
    return textResponse(503, "The chat is taking a break for today. Try again tomorrow.");
  }
  const question = messages.at(-1)!;
  // A retry after a failed reply resends the same message, which was already stored and counted.
  const isRetry = await hasChatMessage(conversationId, question.id);
  let remainingToday: number | null = null;
  if (!isAdmin) {
    remainingToday = isRetry
      ? await getRemainingToday(userId, DAILY_MESSAGE_LIMIT)
      : await claimDailyMessage(userId, DAILY_MESSAGE_LIMIT);
    if (remainingToday === null) {
      return textResponse(429, `You've used today's ${DAILY_MESSAGE_LIMIT} messages. Come back tomorrow.`);
    }
  }

  if (!isRetry) {
    await insertChatMessage({ conversationId, userId, role: "user", clientMessageId: question.id, content: getText(question) });
  }
  const metadata: ChatMessageMetadata = { remainingToday };
  const cost = createCostCounter(PUBLIC_CHAT_PRICES);
  const stepTexts: string[] = [];

  const result = streamText({
    model: publicChatModel,
    instructions: await buildChatInstructions(),
    messages: await convertToModelMessages(validated.data, { tools, ignoreIncompleteToolCalls: true }),
    tools,
    stopWhen: isStepCount(MAX_STEPS),
    // The last step can't search, so the visitor always gets an answer.
    prepareStep: ({ stepNumber }) => (stepNumber === MAX_STEPS - 1 ? { toolChoice: "none" } : undefined),
    maxOutputTokens: MAX_REPLY_TOKENS,
    onStepEnd: (step) => {
      cost.add(step);
      stepTexts.push(step.text);
    },
  });

  // Runs the reply to the end even if the visitor leaves. Steps that finished are saved and
  // counted toward the spend cap even when a later step fails.
  after(async () => {
    try {
      await result.consumeStream();
    } finally {
      await insertChatMessage({ conversationId, userId, role: "assistant", content: joinReplyTexts(stepTexts), costUsd: cost.totalUsd });
    }
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      messageMetadata: ({ part }) => (part.type === "start" ? metadata : undefined),
      onError: (error) => {
        console.error("Public chat failed", error);
        return "Something went wrong. Try again.";
      },
    }),
  });
}
