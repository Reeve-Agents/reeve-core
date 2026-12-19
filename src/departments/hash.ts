import { createHash } from "node:crypto";
import { canonicalJson } from "./receipt-verifier";

// One source for the canonical form: the offline verifier page carries the very same function.
export { canonicalJson };

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function hashOf(value: unknown): string {
  return sha256(canonicalJson(value));
}
