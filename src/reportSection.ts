// Keeps the morning report short: a long list shows its first lines and leaves the rest for the end.
const SHOWN = 8;

/** A titled section. What does not fit goes into `details`, which the report prints last. */
export function section(title: string, lines: string[], details: string[]): string[] {
  const head = ["", `## ${title}`, ...lines.slice(0, SHOWN)];
  const rest = lines.slice(SHOWN);
  if (rest.length === 0) return head;
  details.push("", `### ${title}: ${rest.length} more`, ...rest);
  return [...head, `- ${rest.length} more in Details, at the end.`];
}

export function detailsBlock(details: string[]): string[] {
  if (details.length === 0) return [];
  return ["", "<details>", "<summary>Details</summary>", ...details, "", "</details>"];
}
