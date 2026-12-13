export const MAX_INPUT_WORDS = 350;

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

/**
 * Truncates text cleanly to at most maxWords words while preserving trailing spacing if under limit.
 */
export function clampToMaxWords(text: string, maxWords = MAX_INPUT_WORDS): {
  text: string;
  wordCount: number;
  wasTruncated: boolean;
} {
  const words = countWords(text);
  if (words <= maxWords) {
    return { text, wordCount: words, wasTruncated: false };
  }

  // Match first maxWords non-whitespace runs preserving preceding whitespace
  const regex = /\S+/g;
  let match: RegExpExecArray | null;
  let count = 0;
  let cutIndex = text.length;

  while ((match = regex.exec(text)) !== null) {
    count += 1;
    if (count === maxWords) {
      cutIndex = match.index + match[0].length;
      break;
    }
  }

  return {
    text: text.slice(0, cutIndex),
    wordCount: maxWords,
    wasTruncated: true,
  };
}
