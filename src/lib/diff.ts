import type { DiffLine } from "@/types/domain";

const MAX_DIFF_LINES = 600;

/**
 * Computes a clean line-by-line diff between two strings using LCS on bounded inputs.
 */
export function computeLineDiff(beforeText: string, afterText: string): DiffLine[] {
  const beforeLines = beforeText === "" ? [] : beforeText.replace(/\r\n/g, "\n").split("\n");
  const afterLines = afterText === "" ? [] : afterText.replace(/\r\n/g, "\n").split("\n");

  if (beforeLines.length === 0 && afterLines.length === 0) {
    return [];
  }

  if (beforeLines.length > MAX_DIFF_LINES || afterLines.length > MAX_DIFF_LINES) {
    const output: DiffLine[] = [];
    beforeLines.slice(0, MAX_DIFF_LINES).forEach((text, index) => {
      output.push({ type: "remove", lineNumberOld: index + 1, text });
    });
    afterLines.slice(0, MAX_DIFF_LINES).forEach((text, index) => {
      output.push({ type: "add", lineNumberNew: index + 1, text });
    });
    return output;
  }

  const m = beforeLines.length;
  const n = afterLines.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (beforeLines[i] === afterLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const diff: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let oldLine = 1;
  let newLine = 1;

  while (i < m && j < n) {
    if (beforeLines[i] === afterLines[j]) {
      diff.push({
        type: "context",
        lineNumberOld: oldLine,
        lineNumberNew: newLine,
        text: beforeLines[i],
      });
      i += 1;
      j += 1;
      oldLine += 1;
      newLine += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      diff.push({
        type: "remove",
        lineNumberOld: oldLine,
        text: beforeLines[i],
      });
      i += 1;
      oldLine += 1;
    } else {
      diff.push({
        type: "add",
        lineNumberNew: newLine,
        text: afterLines[j],
      });
      j += 1;
      newLine += 1;
    }
  }

  while (i < m) {
    diff.push({
      type: "remove",
      lineNumberOld: oldLine,
      text: beforeLines[i],
    });
    i += 1;
    oldLine += 1;
  }

  while (j < n) {
    diff.push({
      type: "add",
      lineNumberNew: newLine,
      text: afterLines[j],
    });
    j += 1;
    newLine += 1;
  }

  return diff;
}
