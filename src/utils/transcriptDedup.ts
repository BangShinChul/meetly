/**
 * Transcript deduplication utilities.
 *
 * Whisper streaming uses overlapping sliding windows (5-second window
 * advancing every 2.5 seconds). This causes each chunk to re-transcribe
 * audio that was already in the previous chunk. Naive concatenation
 * produces visible repetition:
 *
 *   Chunk A: "예약 처리 할까요?"
 *   Chunk B: "예약 처리할까요? 이거 정부에 대해서..."
 *   → concatenated has "예약 처리 할까요? 예약 처리할까요?"
 *
 * Separately, whisper occasionally enters a decoding loop and emits the
 * same phrase back-to-back within a single chunk:
 *
 *   "강제하게 합니다. 강제하게 합니다"
 *
 * Naive exact-match comparison fails because whisper's word boundaries,
 * whitespace, and punctuation vary between iterations of the same speech
 * (e.g. "처리 할까요" vs "처리할까요"). We therefore compare a
 * **normalized** view (whitespace + punctuation stripped, lowercased)
 * while outputting the raw text with its original spaces.
 */

/** True if text contains Hangul, Hiragana/Katakana, or Han characters. */
function isCjkHeavy(s: string): boolean {
  return /[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/.test(s);
}

/**
 * Characters treated as "noise" during comparison — stripped from the
 * normalized string but preserved in the raw output. Korean/English
 * punctuation, whitespace, and a few common symbols.
 */
const NOISE_CHAR_RE = /[\s.,!?~\-·:;'"()\u3002\uFF0C\uFF01\uFF1F]/;

function isNoise(ch: string): boolean {
  return NOISE_CHAR_RE.test(ch);
}

/**
 * Build the normalized string for a raw string + a map from raw index to
 * normalized index. Allows us to run overlap detection on the normalized
 * form and then map results back to raw positions for extraction.
 */
function analyze(text: string): {
  raw: string;
  norm: string;
  /** map[rawIdx] = number of content chars in raw[0..rawIdx). Length raw.length+1. */
  map: number[];
} {
  const map: number[] = new Array(text.length + 1);
  let norm = "";
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    map[i] = n;
    const c = text[i];
    if (!isNoise(c)) {
      norm += c.toLowerCase();
      n++;
    }
  }
  map[text.length] = n;
  return { raw: text, norm, map };
}

/** Return the smallest raw index i such that map[i] >= targetNorm. */
function rawIndexForNorm(map: number[], targetNorm: number): number {
  let i = 0;
  while (i < map.length && map[i] < targetNorm) i++;
  return i;
}

/**
 * Strip a word of surrounding punctuation and lowercase it for comparison.
 * Used in the word-level path (English and other space-separated scripts).
 */
function normalizeWord(w: string): string {
  return w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").toLowerCase();
}

/**
 * Merge `incoming` onto `accumulated`, removing overlap caused by the
 * sliding-window transcription. Returns only the non-overlapping tail to
 * append — NOT the full merged string.
 *
 * Returns "" if `incoming` is fully contained in the tail of `accumulated`.
 *
 * Matching uses a normalized view (whitespace + punctuation stripped) so
 * whitespace variations ("예약 처리 할까요" vs "예약 처리할까요") and
 * punctuation variations ("할까요?" vs "할까요") don't prevent dedup.
 */
export function dedupNewChunk(
  accumulated: string,
  incoming: string
): string {
  const inc = incoming.trim();
  if (!inc) return "";
  if (!accumulated) return inc;

  if (isCjkHeavy(inc)) {
    const a = analyze(accumulated);
    const b = analyze(inc);
    // Minimum 4 content-chars to avoid false matches on single particles.
    const maxN = Math.min(a.norm.length, b.norm.length, 300);
    for (let n = maxN; n >= 4; n--) {
      if (a.norm.endsWith(b.norm.slice(0, n))) {
        const rawStart = rawIndexForNorm(b.map, n);
        // Drop any leading punctuation/space from what remains.
        return inc
          .slice(rawStart)
          .replace(/^[\s.,!?~\-·:;'"()]+/, "")
          .trim();
      }
    }
    return inc;
  }

  // Word-level (Latin / mixed).
  const accWords = accumulated.split(/\s+/).filter((w) => w.length > 0);
  const newWords = inc.split(/\s+/).filter((w) => w.length > 0);
  const accNorm = accWords.map(normalizeWord);
  const newNorm = newWords.map(normalizeWord);
  const maxN = Math.min(accNorm.length, newNorm.length, 50);
  for (let n = maxN; n >= 1; n--) {
    const suffix = accNorm.slice(-n).join("");
    const prefix = newNorm.slice(0, n).join("");
    if (suffix && suffix === prefix) {
      return newWords.slice(n).join(" ").trim();
    }
  }
  return inc;
}

/**
 * Collapse consecutive identical N-grams within a single chunk. Handles
 * two causes of within-chunk repetition:
 *   1. Whisper decoding loops that emit the same phrase back-to-back.
 *   2. Small-stride windowing having already nearly-duplicated text within
 *      a single window output.
 *
 * Uses the same normalized-compare approach as dedupNewChunk so whitespace
 * and punctuation differences don't defeat the match.
 */
export function collapseInternalRepeats(text: string): string {
  if (!text) return text;
  if (isCjkHeavy(text)) {
    return collapseCjkNormalized(text);
  }
  return collapseWordLevel(text);
}

/**
 * Iterative collapse: find a repeat span in the normalized view, delete
 * the corresponding raw range, re-normalize, repeat. Bounded iterations
 * to prevent pathological loops on degenerate input.
 */
function collapseCjkNormalized(text: string): string {
  let result = text;
  const MAX_ITER = 12;
  for (let iter = 0; iter < MAX_ITER; iter++) {
    const a = analyze(result);
    if (a.norm.length < 6) break;
    let didDelete = false;
    // Try larger N first to catch longer repeats cleanly.
    outer: for (let n = 15; n >= 3; n--) {
      if (a.norm.length < 2 * n) continue;
      for (let i = 0; i + 2 * n <= a.norm.length; i++) {
        if (a.norm.slice(i, i + n) === a.norm.slice(i + n, i + 2 * n)) {
          const rawStart = rawIndexForNorm(a.map, i + n);
          const rawEnd = rawIndexForNorm(a.map, i + 2 * n);
          result = result.slice(0, rawStart) + result.slice(rawEnd);
          didDelete = true;
          break outer;
        }
      }
    }
    if (!didDelete) break;
  }
  // Clean up any double-punctuation or double-space artifacts from deletion.
  return result
    .replace(/\s+/g, " ")
    .replace(/([.,!?])[\s]*\1+/g, "$1")
    .trim();
}

function collapseWordLevel(text: string): string {
  let words = text.split(/\s+/).filter((w) => w.length > 0);
  if (words.length < 3) return text;

  // Pass 1: drop 3+ consecutive tokens with identical normalized form.
  const collapsed: string[] = [];
  for (const w of words) {
    const nw = normalizeWord(w);
    const lastN = collapsed.length > 0 ? normalizeWord(collapsed[collapsed.length - 1]) : "";
    const secondLastN =
      collapsed.length > 1 ? normalizeWord(collapsed[collapsed.length - 2]) : "";
    if (nw.length > 0 && nw === lastN && nw === secondLastN) {
      continue;
    }
    collapsed.push(w);
  }
  words = collapsed;

  // Pass 2: N-gram repeats from N=8 down to 2 (n=1 would kill legitimate
  // single-word emphasis like "very very good"). The pre-pass already
  // collapses 3+ consecutive identical tokens, so standalone double-words
  // that are likely whisper loops will still be reduced.
  for (let n = Math.min(8, Math.floor(words.length / 2)); n >= 2; n--) {
    let i = 0;
    while (i + 2 * n <= words.length) {
      const g1 = words.slice(i, i + n).map(normalizeWord).join(" ");
      const g2 = words.slice(i + n, i + 2 * n).map(normalizeWord).join(" ");
      if (g1 && g1 === g2) {
        words.splice(i + n, n);
      } else {
        i++;
      }
    }
  }
  return words.join(" ");
}

/**
 * Combined pipeline helper: collapse within-chunk repeats first, then
 * strip overlap against the running accumulated transcript.
 */
export function cleanIncomingChunk(
  accumulated: string,
  incoming: string
): string {
  const collapsed = collapseInternalRepeats(incoming);
  return dedupNewChunk(accumulated, collapsed);
}
