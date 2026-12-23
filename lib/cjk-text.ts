/** Chinese and Japanese are written without spaces between words; Korean is not, so Hangul is left out. */
const UNSPACED = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー、。，．・：；！？「」『』（）《》【】";
const ENDS_UNSPACED = new RegExp(`[${UNSPACED}]$`, "u");
const STARTS_UNSPACED = new RegExp(`^[${UNSPACED}]`, "u");
const SINGLE_SPACE = new RegExp(`(?<=[${UNSPACED}]) (?=[${UNSPACED}])`, "gu");

/** True when `left` and `right` are adjoining Chinese or Japanese text. */
export function isUnspacedPair(left: string, right: string) {
  return ENDS_UNSPACED.test(left) && STARTS_UNSPACED.test(right);
}

/** Drops the single spaces OCR puts between characters. Wider gaps are layout and stay. */
export function removeOcrCharacterSpaces(text: string) {
  return text.replace(SINGLE_SPACE, "");
}
