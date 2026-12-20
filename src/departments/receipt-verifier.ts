/*
 * Independent receipt verifier (core).
 *
 * This file is the single source of the check. It is used three ways: imported by the library, run by
 * the Node CLI, and copied (types stripped) into the offline HTML page. For that reason it has NO imports,
 * touches no network, no file and no clock, and uses only syntax that Node can strip (no enums, no namespaces).
 *
 * What a pass proves: the file is internally consistent, so it was not edited after export.
 * What it does not prove: that the business facts in it are true, that a real person approved, or that the
 * file is the whole history (a shorter prefix of a valid chain is also valid; use an expected head hash).
 */

export const RECEIPT_EXPORT_FORMAT = "reeve-receipt-export";
export const RECEIPT_EXPORT_VERSION = 1;
export const GENESIS_HASH = "0".repeat(64);
export const SUPPORTED_DEPARTMENTS = ["marketing", "people"];
export const MAX_EXPORT_CHARS = 5_000_000;
/** Same ceiling as the action guard: an approval lives at most one day. */
export const MAX_BINDING_WINDOW_MS = 24 * 60 * 60 * 1000;
export const KNOWN_OUTCOMES = ["logged_not_published", "held_check_failed", "owner_rejected", "uncertain", "refused_tool_drift", "refused_approval"];
/** Outcomes where the tool was never called. They do not close an action key. */
export const REFUSED_STATUSES = ["refused_tool_drift", "refused_approval"];
const APPROVED_STATUSES = ["logged_not_published", "uncertain", "refused_tool_drift", "refused_approval"];
const APPROVAL_METHODS = ["demo-stub-no-passkey"];

// ---------------------------------------------------------------------------------------------
// Hashing: a small pure SHA-256, so the page needs no library and no browser crypto API.
// ---------------------------------------------------------------------------------------------

const PRIMES: number[] = [];
for (let n = 2; PRIMES.length < 64; n++) {
  let prime = true;
  for (let d = 2; d * d <= n; d++) {
    if (n % d === 0) {
      prime = false;
      break;
    }
  }
  if (prime) PRIMES.push(n);
}
const frac32 = (x: number): number => Math.floor((x - Math.floor(x)) * 4294967296);
const SHA_K: number[] = PRIMES.map((p) => frac32(Math.cbrt(p)));
const SHA_H0: number[] = PRIMES.slice(0, 8).map((p) => frac32(Math.sqrt(p)));
const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

export function sha256Hex(text: string): string {
  const data = new TextEncoder().encode(text);
  const len = data.length;
  const total = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(data);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(total - 8, Math.floor((len * 8) / 4294967296));
  view.setUint32(total - 4, (len * 8) >>> 0);
  const h = SHA_H0.map((x) => x | 0);
  const w = new Uint32Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getUint32(off + 4 * t);
    for (let t = 16; t < 64; t++) {
      const a = w[t - 15] as number;
      const b = w[t - 2] as number;
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      w[t] = (w[t - 16] as number) + s0 + (w[t - 7] as number) + s1;
    }
    let [a, b, c, d, e, f, g, hh] = h as [number, number, number, number, number, number, number, number];
    for (let t = 0; t < 64; t++) {
      const t1 = hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + (SHA_K[t] as number) + (w[t] as number);
      const t2 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
      hh = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h[0] = ((h[0] as number) + a) | 0;
    h[1] = ((h[1] as number) + b) | 0;
    h[2] = ((h[2] as number) + c) | 0;
    h[3] = ((h[3] as number) + d) | 0;
    h[4] = ((h[4] as number) + e) | 0;
    h[5] = ((h[5] as number) + f) | 0;
    h[6] = ((h[6] as number) + g) | 0;
    h[7] = ((h[7] as number) + hh) | 0;
  }
  return h.map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}

/** JSON with sorted object keys, so equal values always hash equally. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/** The hash of a receipt: sha256 of the canonical JSON of the receipt without its own receipt_hash. */
export function receiptHashOf(publicBody: unknown): string {
  return sha256Hex(canonicalJson(publicBody));
}

// ---------------------------------------------------------------------------------------------
// Reason codes, with plain messages in English and Indonesian.
// ---------------------------------------------------------------------------------------------

export type VerifyCode =
  | "NOT_JSON"
  | "FILE_TOO_LARGE"
  | "BAD_FORMAT"
  | "UNSUPPORTED_VERSION"
  | "UNSUPPORTED_DEPARTMENT"
  | "BAD_SHAPE"
  | "UNKNOWN_FIELD"
  | "FREE_TEXT_PRESENT"
  | "BAD_HASH_FORMAT"
  | "EMPTY_EXPORT"
  | "SEQUENCE"
  | "PREV_HASH"
  | "CONTENT_HASH"
  | "CONTRACT_MISMATCH"
  | "TIME_ORDER"
  | "UNKNOWN_OUTCOME"
  | "CHECK_OUTCOME_MISMATCH"
  | "APPROVAL_MISSING"
  | "APPROVAL_UNEXPECTED"
  | "APPROVAL_DECISION"
  | "APPROVAL_METHOD"
  | "BINDING_MISSING"
  | "BINDING_MISMATCH"
  | "BINDING_WINDOW"
  | "KEY_REPLAYED"
  | "COUNT_MISMATCH"
  | "HEAD_MISMATCH"
  | "EXPECTED_HEAD_MISMATCH"
  | "EXPECTED_CONTRACT_MISMATCH";

export const VERIFY_MESSAGES: Record<VerifyCode, { en: string; id: string }> = {
  NOT_JSON: { en: "the file is not valid JSON, or it is cut off", id: "berkas bukan JSON yang sah, atau terpotong" },
  FILE_TOO_LARGE: { en: "the file is larger than this checker reads (5 MB)", id: "berkas lebih besar dari batas pemeriksa ini (5 MB)" },
  BAD_FORMAT: { en: "this is not a Reeve receipt export (wrong format id)", id: "ini bukan ekspor struk Reeve (id format salah)" },
  UNSUPPORTED_VERSION: { en: "this export version is not supported (this checker reads version 1)", id: "versi ekspor ini tidak didukung (pemeriksa ini membaca versi 1)" },
  UNSUPPORTED_DEPARTMENT: { en: "unknown department (this checker reads: marketing, people)", id: "departemen tidak dikenal (pemeriksa ini membaca: marketing, people)" },
  BAD_SHAPE: { en: "a field is missing or has the wrong type", id: "ada kolom yang hilang atau salah tipe" },
  UNKNOWN_FIELD: { en: "an extra field that the format does not allow", id: "ada kolom tambahan yang tidak diizinkan format" },
  FREE_TEXT_PRESENT: { en: "free text is present, but an export holds hashes only", id: "ada teks bebas, padahal ekspor hanya berisi hash" },
  BAD_HASH_FORMAT: { en: "a hash is not 64 lowercase hex characters", id: "sebuah hash bukan 64 karakter hex huruf kecil" },
  EMPTY_EXPORT: { en: "the export holds no receipts", id: "ekspor tidak berisi struk" },
  SEQUENCE: { en: "the receipt number is out of order (a receipt was removed, added or moved)", id: "nomor struk tidak berurutan (struk dihapus, ditambah atau dipindah)" },
  PREV_HASH: { en: "it does not link to the receipt before it", id: "tidak tersambung ke struk sebelumnya" },
  CONTENT_HASH: { en: "its content does not match its hash, so it was edited after export", id: "isinya tidak cocok dengan hash-nya, jadi diubah setelah ekspor" },
  CONTRACT_MISMATCH: { en: "it names a different contract than the file header", id: "menyebut kontrak yang berbeda dari kepala berkas" },
  TIME_ORDER: { en: "its time is earlier than the receipt before it", id: "waktunya lebih awal dari struk sebelumnya" },
  UNKNOWN_OUTCOME: { en: "the outcome is not one this checker knows", id: "hasilnya tidak dikenal pemeriksa ini" },
  CHECK_OUTCOME_MISMATCH: { en: "the content check and the outcome disagree (a failed check cannot lead to an action)", id: "hasil pemeriksaan isi dan hasil akhir tidak cocok (pemeriksaan gagal tidak boleh berujung tindakan)" },
  APPROVAL_MISSING: { en: "an action that ran has no owner approval", id: "tindakan yang dijalankan tidak punya persetujuan pemilik" },
  APPROVAL_UNEXPECTED: { en: "an approval is attached where none is allowed", id: "ada persetujuan di tempat yang tidak boleh punya" },
  APPROVAL_DECISION: { en: "the approval decision does not fit the outcome", id: "keputusan persetujuan tidak cocok dengan hasilnya" },
  APPROVAL_METHOD: { en: "the approval method is not a known label", id: "metode persetujuan bukan label yang dikenal" },
  BINDING_MISSING: { en: "the approval is not bound to one exact action", id: "persetujuan tidak terikat ke satu tindakan yang tepat" },
  BINDING_MISMATCH: { en: "the approval binding names a different tool, key, contract or draft than the receipt", id: "ikatan persetujuan menyebut alat, kunci, kontrak atau draf yang berbeda dari struk" },
  BINDING_WINDOW: { en: "the approval lifetime is invalid or longer than 24 hours", id: "masa berlaku persetujuan tidak sah atau lebih dari 24 jam" },
  KEY_REPLAYED: { en: "the same action key is closed twice, so one action ran twice", id: "kunci tindakan yang sama ditutup dua kali, jadi satu tindakan berjalan dua kali" },
  COUNT_MISMATCH: { en: "the receipt count in the header does not match the receipts", id: "jumlah struk di kepala berkas tidak cocok dengan isinya" },
  HEAD_MISMATCH: { en: "the head hash in the header is not the hash of the last receipt", id: "hash kepala di kepala berkas bukan hash struk terakhir" },
  EXPECTED_HEAD_MISMATCH: { en: "the head hash differs from the one you expected, so the file is shorter, longer or replaced", id: "hash kepala berbeda dari yang Anda harapkan, jadi berkas lebih pendek, lebih panjang atau diganti" },
  EXPECTED_CONTRACT_MISMATCH: { en: "the contract hash differs from the one you expected", id: "hash kontrak berbeda dari yang Anda harapkan" },
};

/** Checks that exist to stop a crash or a misread. They cannot be switched off, even in a weakened test run. */
export const ALWAYS_ON_CODES: VerifyCode[] = ["NOT_JSON", "FILE_TOO_LARGE", "BAD_SHAPE"];

export interface VerifyOptions {
  /** A head hash you got from somewhere other than the file (a print-out, a message, an anchor). */
  expect_head?: string;
  /** A contract hash you got from somewhere other than the file. */
  expect_contract_hash?: string;
  /** Test only: skip these checks, to show that a weakened verifier lets planted defects survive. */
  disable?: VerifyCode[];
}

export interface VerifyOk {
  ok: true;
  format: string;
  version: number;
  department: string;
  contract_hash: string;
  head_hash: string;
  receipt_count: number;
  outcomes: Record<string, number>;
  en: string;
  id: string;
}

export interface VerifyFail {
  ok: false;
  code: VerifyCode;
  /** 1-based receipt number, or null when the problem is in the file as a whole. */
  position: number | null;
  field: string | null;
  en: string;
  id: string;
}

export type VerifyResult = VerifyOk | VerifyFail;

// ---------------------------------------------------------------------------------------------
// Shape checks
// ---------------------------------------------------------------------------------------------

type Obj = Record<string, unknown>;
interface Problem {
  code: VerifyCode;
  field: string;
}

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const HEX64 = /^[0-9a-f]{64}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const FREE_TEXT_PATHS = ["action.detail", "usage.fallback"];
const MAX_LABEL = 120;

const ENVELOPE_KEYS = ["format", "version", "department", "contract_hash", "receipt_count", "head_hash", "receipts"];
const RECEIPT_KEYS = ["seq", "prev_hash", "idempotency_key", "business_id", "week_start", "slot_id", "input_hash", "contract_hash", "artifact_hash", "writer", "check", "approval", "action", "usage", "at", "receipt_hash"];
const CHECK_KEYS = ["passed", "rules_run", "issue_rules"];
const ACTION_KEYS = ["tool", "status", "detail_hash"];
const USAGE_KEYS = ["calls", "input_tokens", "output_tokens", "cost_idr", "fallback_hash"];
const APPROVAL_KEYS = ["decision", "artifact_hash", "contract_hash", "method", "approver_role", "at"];
const BINDING_KEYS = ["tool", "args_hash", "idempotency_key", "contract_hash", "issued_at", "expires_at", "action_hash"];

function keyProblem(o: Obj, allowed: string[], optional: string[], path: string): Problem | null {
  const at = (k: string) => (path ? `${path}.${k}` : k);
  const extras = Object.keys(o).filter((k) => !allowed.includes(k) && !optional.includes(k));
  // Free text is named first, even when the hash that should replace it is also gone.
  const free = extras.find((k) => FREE_TEXT_PATHS.includes(at(k)));
  if (free !== undefined) return { code: "FREE_TEXT_PRESENT", field: at(free) };
  for (const k of allowed) if (!(k in o)) return { code: "BAD_SHAPE", field: at(k) };
  return extras.length > 0 ? { code: "UNKNOWN_FIELD", field: at(extras[0] as string) } : null;
}

function hexProblem(o: Obj, k: string, path: string, nullable = false): Problem | null {
  const v = o[k];
  const field = path ? `${path}.${k}` : k;
  if (nullable && v === null) return null;
  if (typeof v !== "string") return { code: "BAD_SHAPE", field };
  return HEX64.test(v) ? null : { code: "BAD_HASH_FORMAT", field };
}

function labelProblem(o: Obj, k: string, path: string): Problem | null {
  const v = o[k];
  return typeof v === "string" && v.length > 0 && v.length <= MAX_LABEL ? null : { code: "BAD_SHAPE", field: path ? `${path}.${k}` : k };
}

function timeProblem(o: Obj, k: string, path: string): Problem | null {
  const v = o[k];
  return typeof v === "string" && ISO_TIME.test(v) && Number.isFinite(Date.parse(v)) ? null : { code: "BAD_SHAPE", field: path ? `${path}.${k}` : k };
}

function countProblem(o: Obj, k: string, path: string, min: number): Problem | null {
  const v = o[k];
  return typeof v === "number" && Number.isFinite(v) && v >= min && Number.isInteger(v) ? null : { code: "BAD_SHAPE", field: path ? `${path}.${k}` : k };
}

function firstProblem(list: Array<Problem | null>): Problem | null {
  for (const p of list) if (p) return p;
  return null;
}

function receiptShapeProblem(r: unknown): Problem | null {
  if (!isObj(r)) return { code: "BAD_SHAPE", field: "receipt" };
  const top = keyProblem(r, RECEIPT_KEYS, [], "");
  if (top) return top;
  const { check, approval, action, usage } = r;
  if (!isObj(check)) return { code: "BAD_SHAPE", field: "check" };
  if (!isObj(action)) return { code: "BAD_SHAPE", field: "action" };
  if (!isObj(usage)) return { code: "BAD_SHAPE", field: "usage" };
  if (approval !== null && !isObj(approval)) return { code: "BAD_SHAPE", field: "approval" };
  const nested =
    keyProblem(check, CHECK_KEYS, [], "check") ||
    keyProblem(action, ACTION_KEYS, [], "action") ||
    keyProblem(usage, USAGE_KEYS, [], "usage") ||
    (approval ? keyProblem(approval, APPROVAL_KEYS, ["action"], "approval") : null);
  if (nested) return nested;
  const binding = approval ? approval.action : undefined;
  if (binding !== undefined && !isObj(binding)) return { code: "BAD_SHAPE", field: "approval.action" };
  const bindingKeys = isObj(binding) ? keyProblem(binding, BINDING_KEYS, [], "approval.action") : null;
  if (bindingKeys) return bindingKeys;
  return firstProblem([
    countProblem(r, "seq", "", 1),
    labelProblem(r, "business_id", ""),
    labelProblem(r, "week_start", ""),
    labelProblem(r, "slot_id", ""),
    labelProblem(r, "writer", ""),
    timeProblem(r, "at", ""),
    typeof check.passed === "boolean" ? null : { code: "BAD_SHAPE", field: "check.passed" },
    countProblem(check, "rules_run", "check", 0),
    Array.isArray(check.issue_rules) && check.issue_rules.every((x) => typeof x === "string" && x.length > 0 && x.length <= 64) ? null : { code: "BAD_SHAPE", field: "check.issue_rules" },
    labelProblem(action, "tool", "action"),
    labelProblem(action, "status", "action"),
    countProblem(usage, "calls", "usage", 0),
    countProblem(usage, "input_tokens", "usage", 0),
    countProblem(usage, "output_tokens", "usage", 0),
    typeof usage.cost_idr === "number" && Number.isFinite(usage.cost_idr) && usage.cost_idr >= 0 ? null : { code: "BAD_SHAPE", field: "usage.cost_idr" },
    hexProblem(r, "prev_hash", ""),
    hexProblem(r, "idempotency_key", ""),
    hexProblem(r, "input_hash", ""),
    hexProblem(r, "contract_hash", ""),
    hexProblem(r, "artifact_hash", ""),
    hexProblem(r, "receipt_hash", ""),
    hexProblem(action, "detail_hash", "action"),
    hexProblem(usage, "fallback_hash", "usage", true),
    approval
      ? firstProblem([
          labelProblem(approval, "decision", "approval"),
          labelProblem(approval, "method", "approval"),
          labelProblem(approval, "approver_role", "approval"),
          timeProblem(approval, "at", "approval"),
          hexProblem(approval, "artifact_hash", "approval"),
          hexProblem(approval, "contract_hash", "approval"),
        ])
      : null,
    isObj(binding)
      ? firstProblem([
          labelProblem(binding, "tool", "approval.action"),
          timeProblem(binding, "issued_at", "approval.action"),
          timeProblem(binding, "expires_at", "approval.action"),
          hexProblem(binding, "args_hash", "approval.action"),
          hexProblem(binding, "idempotency_key", "approval.action"),
          hexProblem(binding, "contract_hash", "approval.action"),
          hexProblem(binding, "action_hash", "approval.action"),
        ])
      : null,
  ]);
}

// ---------------------------------------------------------------------------------------------
// The verifier
// ---------------------------------------------------------------------------------------------

function approvalProblem(r: Obj, status: string): Problem | null {
  const approval = r.approval as Obj | null;
  const needsApproval = APPROVED_STATUSES.includes(status);
  if (status === "held_check_failed") return approval ? { code: "APPROVAL_UNEXPECTED", field: "approval" } : null;
  if (!approval) return { code: "APPROVAL_MISSING", field: "approval" };
  if (!APPROVAL_METHODS.includes(approval.method as string)) return { code: "APPROVAL_METHOD", field: "approval.method" };
  if (status === "owner_rejected") {
    if (approval.decision !== "reject") return { code: "APPROVAL_DECISION", field: "approval.decision" };
    return approval.action !== undefined ? { code: "APPROVAL_UNEXPECTED", field: "approval.action" } : null;
  }
  if (!needsApproval) return null;
  if (approval.decision !== "approve") return { code: "APPROVAL_DECISION", field: "approval.decision" };
  if (approval.artifact_hash !== r.artifact_hash) return { code: "BINDING_MISMATCH", field: "approval.artifact_hash" };
  if (approval.contract_hash !== r.contract_hash) return { code: "BINDING_MISMATCH", field: "approval.contract_hash" };
  const b = approval.action as Obj | undefined;
  if (!b) return { code: "BINDING_MISSING", field: "approval.action" };
  const action = r.action as Obj;
  if (b.tool !== action.tool) return { code: "BINDING_MISMATCH", field: "approval.action.tool" };
  if (b.idempotency_key !== r.idempotency_key) return { code: "BINDING_MISMATCH", field: "approval.action.idempotency_key" };
  if (b.contract_hash !== r.contract_hash) return { code: "BINDING_MISMATCH", field: "approval.action.contract_hash" };
  const issued = Date.parse(b.issued_at as string);
  const expires = Date.parse(b.expires_at as string);
  if (!(expires > issued) || expires - issued > MAX_BINDING_WINDOW_MS) return { code: "BINDING_WINDOW", field: "approval.action.expires_at" };
  return null;
}

/** Fill the {n} and field parts of a message. */
function describe(code: VerifyCode, position: number | null, field: string | null): { en: string; id: string } {
  const m = VERIFY_MESSAGES[code];
  const where = field ? ` (${field})` : "";
  return {
    en: `${position === null ? "File" : `Receipt ${position}`}: ${m.en}${where}.`,
    id: `${position === null ? "Berkas" : `Struk ${position}`}: ${m.id}${where}.`,
  };
}

export function verifyReceiptExport(input: string, opts: VerifyOptions = {}): VerifyResult {
  const off = new Set<VerifyCode>((opts.disable ?? []).filter((c) => !ALWAYS_ON_CODES.includes(c)));
  const on = (c: VerifyCode): boolean => !off.has(c);
  const fail = (code: VerifyCode, position: number | null, field: string | null = null): VerifyFail => ({ ok: false, code, position, field, ...describe(code, position, field) });

  if (typeof input !== "string" || input.length > MAX_EXPORT_CHARS) return fail("FILE_TOO_LARGE", null);
  let doc: unknown;
  try {
    doc = JSON.parse(input.charCodeAt(0) === 0xfeff ? input.slice(1) : input);
  } catch {
    return fail("NOT_JSON", null);
  }
  if (!isObj(doc)) return fail("BAD_SHAPE", null, "file");

  // The file as a whole.
  if (on("BAD_FORMAT") && doc.format !== RECEIPT_EXPORT_FORMAT) return fail("BAD_FORMAT", null, "format");
  if (on("UNSUPPORTED_VERSION") && doc.version !== RECEIPT_EXPORT_VERSION) return fail("UNSUPPORTED_VERSION", null, "version");
  if (on("UNSUPPORTED_DEPARTMENT") && !SUPPORTED_DEPARTMENTS.includes(doc.department as string)) return fail("UNSUPPORTED_DEPARTMENT", null, "department");
  const envelope = keyProblem(doc, ENVELOPE_KEYS, [], "");
  if (envelope && (envelope.code === "BAD_SHAPE" || on(envelope.code))) return fail(envelope.code, null, envelope.field);
  if (!Array.isArray(doc.receipts)) return fail("BAD_SHAPE", null, "receipts");
  const head = hexProblem(doc, "contract_hash", "") || hexProblem(doc, "head_hash", "");
  if (head && (head.code === "BAD_SHAPE" || on(head.code))) return fail(head.code, null, head.field);
  if (countProblem(doc, "receipt_count", "", 0)) return fail("BAD_SHAPE", null, "receipt_count");
  if (on("EMPTY_EXPORT") && doc.receipts.length === 0) return fail("EMPTY_EXPORT", null, "receipts");

  const headerContract = doc.contract_hash as string;
  const receipts = doc.receipts as unknown[];
  const outcomes: Record<string, number> = {};
  const closedKeys = new Set<string>();
  let prev = GENESIS_HASH;
  let prevAt = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < receipts.length; i++) {
    const pos = i + 1;
    const shape = receiptShapeProblem(receipts[i]);
    if (shape && (shape.code === "BAD_SHAPE" || on(shape.code))) return fail(shape.code, pos, shape.field);
    const r = receipts[i] as Obj;
    const status = (r.action as Obj).status as string;
    const at = Date.parse(r.at as string);

    if (on("SEQUENCE") && r.seq !== pos) return fail("SEQUENCE", pos, "seq");
    if (on("PREV_HASH") && r.prev_hash !== prev) return fail("PREV_HASH", pos, "prev_hash");
    if (on("CONTENT_HASH")) {
      const { receipt_hash, ...body } = r;
      if (receiptHashOf(body) !== receipt_hash) return fail("CONTENT_HASH", pos, "receipt_hash");
    }
    if (on("CONTRACT_MISMATCH") && r.contract_hash !== headerContract) return fail("CONTRACT_MISMATCH", pos, "contract_hash");
    if (on("TIME_ORDER") && at < prevAt) return fail("TIME_ORDER", pos, "at");
    if (on("UNKNOWN_OUTCOME") && !KNOWN_OUTCOMES.includes(status)) return fail("UNKNOWN_OUTCOME", pos, "action.status");
    if (on("CHECK_OUTCOME_MISMATCH") && (status === "held_check_failed") !== ((r.check as Obj).passed === false)) return fail("CHECK_OUTCOME_MISMATCH", pos, "check.passed");
    const ap = approvalProblem(r, status);
    if (ap && on(ap.code)) return fail(ap.code, pos, ap.field);
    if (on("KEY_REPLAYED") && !REFUSED_STATUSES.includes(status)) {
      const key = r.idempotency_key as string;
      if (closedKeys.has(key)) return fail("KEY_REPLAYED", pos, "idempotency_key");
      closedKeys.add(key);
    }

    outcomes[status] = (outcomes[status] ?? 0) + 1;
    prev = r.receipt_hash as string;
    prevAt = at;
  }

  if (on("COUNT_MISMATCH") && doc.receipt_count !== receipts.length) return fail("COUNT_MISMATCH", null, "receipt_count");
  if (on("HEAD_MISMATCH") && doc.head_hash !== prev) return fail("HEAD_MISMATCH", null, "head_hash");
  if (opts.expect_head !== undefined && on("EXPECTED_HEAD_MISMATCH") && opts.expect_head.trim().toLowerCase() !== prev) return fail("EXPECTED_HEAD_MISMATCH", null, "head_hash");
  if (opts.expect_contract_hash !== undefined && on("EXPECTED_CONTRACT_MISMATCH") && opts.expect_contract_hash.trim().toLowerCase() !== headerContract) return fail("EXPECTED_CONTRACT_MISMATCH", null, "contract_hash");

  const n = receipts.length;
  return {
    ok: true,
    format: RECEIPT_EXPORT_FORMAT,
    version: RECEIPT_EXPORT_VERSION,
    department: doc.department as string,
    contract_hash: headerContract,
    head_hash: prev,
    receipt_count: n,
    outcomes,
    en: `OK: ${n} receipt${n === 1 ? "" : "s"} form an unbroken chain, so the file was not edited after export. This does not prove the business facts are true.`,
    id: `OK: ${n} struk membentuk rantai yang utuh, jadi berkas tidak diubah setelah diekspor. Ini tidak membuktikan fakta bisnisnya benar.`,
  };
}
