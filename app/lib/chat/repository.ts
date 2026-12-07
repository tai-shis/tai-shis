import { and, desc, eq, gte, isNull, lt, ne, or, sql, sum } from "drizzle-orm";
import { db } from "@/app/lib/db";
import { chatConversations, chatMessages, chatUsage } from "@/app/lib/db/chat-schema";
import { user } from "@/app/lib/db/schema";

function getStartOfUtcDay(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Creates the conversation on first use. Resolves to false when it belongs to someone else. */
export async function claimConversation(conversationId: string, userId: string): Promise<boolean> {
  await db.insert(chatConversations).values({ id: conversationId, userId }).onConflictDoNothing();
  const [conversation] = await db
    .select({ userId: chatConversations.userId })
    .from(chatConversations)
    .where(eq(chatConversations.id, conversationId));
  return conversation?.userId === userId;
}

/**
 * Uses up one of today's messages. Resolves to how many are left, or null when none were.
 * The check and the increment are one statement, so concurrent requests can't overshoot.
 */
export async function claimDailyMessage(userId: string, limit: number): Promise<number | null> {
  const day = getStartOfUtcDay().toISOString().slice(0, 10);
  const [row] = await db
    .insert(chatUsage)
    .values({ userId, day, count: 1 })
    .onConflictDoUpdate({
      target: [chatUsage.userId, chatUsage.day],
      set: { count: sql`${chatUsage.count} + 1` },
      setWhere: lt(chatUsage.count, limit),
    })
    .returning({ count: chatUsage.count });
  return row ? limit - row.count : null;
}

/** How many of today's messages are left, without using one up. */
export async function getRemainingToday(userId: string, limit: number): Promise<number> {
  const day = getStartOfUtcDay().toISOString().slice(0, 10);
  const [row] = await db
    .select({ count: chatUsage.count })
    .from(chatUsage)
    .where(and(eq(chatUsage.userId, userId), eq(chatUsage.day, day)));
  return Math.max(0, limit - (row?.count ?? 0));
}

/** Whether this visitor message was already stored, which means it's being retried. */
export async function hasChatMessage(conversationId: string, clientMessageId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: chatMessages.id })
    .from(chatMessages)
    .where(and(eq(chatMessages.conversationId, conversationId), eq(chatMessages.clientMessageId, clientMessageId)));
  return Boolean(row);
}

export async function getSpendTodayUsd(): Promise<number> {
  const [row] = await db
    .select({ value: sum(chatMessages.costUsd) })
    .from(chatMessages)
    .where(gte(chatMessages.createdAt, getStartOfUtcDay()));
  return Number(row?.value ?? 0);
}

type NewChatMessage = {
  conversationId: string;
  userId: string;
  role: "user" | "assistant";
  clientMessageId?: string;
  content: string;
  costUsd?: number;
};

export async function insertChatMessage(message: NewChatMessage): Promise<void> {
  await db
    .insert(chatMessages)
    .values({ ...message, costUsd: message.costUsd?.toString() })
    .onConflictDoNothing();
}

const MAX_REPLY_PREVIEW_CHARS = 400;

export type VisitorQuestion = {
  question: string;
  /** The chat's reply, cut short. Null when the reply was never saved. */
  reply: string | null;
  timesAsked: number;
};

function normalizeQuestion(question: string): string {
  return question.toLowerCase().replace(/\s+/g, " ").replace(/[?.!\s]+$/, "").trim();
}

/**
 * The most recent questions from visitors who aren't admins, each with the chat's reply.
 * Repeats are merged and keep the newest reply. Most asked first, then newest first.
 */
export async function listRecentVisitorQuestions(limit: number): Promise<VisitorQuestion[]> {
  // The inner tables are aliased, so chat_messages here means the outer question row. A reply only counts
  // if it came before the visitor's next question, so a failed reply isn't filled in with a later answer.
  const reply = sql<string | null>`(
    select a.content from chat_messages a
    where a.conversation_id = chat_messages.conversation_id and a.role = 'assistant' and a.created_at > chat_messages.created_at
      and not exists (
        select 1 from chat_messages b
        where b.conversation_id = chat_messages.conversation_id and b.role = 'user'
          and b.created_at > chat_messages.created_at and b.created_at < a.created_at
      )
    order by a.created_at limit 1
  )`;
  const rows = await db
    .select({ question: chatMessages.content, reply })
    .from(chatMessages)
    .leftJoin(user, eq(user.id, chatMessages.userId))
    .where(and(eq(chatMessages.role, "user"), or(isNull(user.role), ne(user.role, "admin"))))
    .orderBy(desc(chatMessages.createdAt))
    .limit(limit);

  const byQuestion = new Map<string, VisitorQuestion>();
  for (const row of rows) {
    const key = normalizeQuestion(row.question);
    const seen = byQuestion.get(key);
    if (seen) {
      seen.timesAsked += 1;
      continue;
    }
    byQuestion.set(key, {
      question: row.question,
      reply: row.reply && row.reply.slice(0, MAX_REPLY_PREVIEW_CHARS),
      timesAsked: 1,
    });
  }
  return [...byQuestion.values()].sort((a, b) => b.timesAsked - a.timesAsked);
}
