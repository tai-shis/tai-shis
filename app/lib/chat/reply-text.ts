/** One reply's text from each step, with a blank line between, so text written before a search doesn't run into the answer. */
export function joinReplyTexts(texts: string[]): string {
  return texts
    .map((text) => text.trim())
    .filter((text) => text !== "")
    .join("\n\n");
}
