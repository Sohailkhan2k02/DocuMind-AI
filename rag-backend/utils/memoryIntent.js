
const MEMORY_INTENT_PATTERNS = [
  /\bwhat\s+(?:do you|can you)\s+remember\b/i,
  /\bwhat\s+do\s+i\s+remember\b/i,
  /\bwhat\s+is\s+my\b/i,
  /\bwhat\s+are\s+my\b/i,
  /\bwho\s+am\s+i\b/i,
  /\bmy\s+(?:name|email|father|mother|family|preferences|preference|details|information|profile)\b/i,
  /\b(?:saved|stored)\s+(?:memory|memories|information|details)\b/i,
  /\b(?:remember|recall)\s+(?:that|what|my|about)\b/i,
  /\bforget\s+(?:that|my|the|this)\b/i,
];

export function needsPersonalMemory(question) {
  if (typeof question !== "string") return false;

  return MEMORY_INTENT_PATTERNS.some((pattern) =>
    pattern.test(question.trim())
  );
}
