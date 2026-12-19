import { GENESIS_HASH, receiptHashOf, sha256Hex, verifyReceiptExport, type VerifyCode, type VerifyOptions } from "./receipt-verifier";

/*
 * Planted defects for the receipt verifier. Like an auditor, we take an export that passes, tamper with
 * it in one known way, and see whether the verifier names the right break at the right receipt.
 *   caught    = refused with the code (and receipt number) the defect was planted for
 *   survivors = anything else (accepted, or refused for another reason)
 * A survivor means the verifier cannot be trusted for that defect yet. The test suite also weakens the
 * verifier on purpose to prove that survivors are reported.
 *
 * Several defects are "forgeries": the tamperer recomputes the hashes, as someone with this very code could.
 * The chain alone cannot catch a forger who rewrites everything; those cases are caught by the structural
 * rules, or (for a full rewrite) only with a head hash obtained somewhere else. The audit says which.
 */

// The export is plain JSON, so the audit handles it as untyped data on purpose.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;

export interface ReceiptAuditResult {
  total: number;
  caught: string[];
  survivors: string[];
  skipped: string[];
  clean_ok: boolean;
}

export interface PlantedReceiptDefect {
  id: string;
  describe: string;
  /** The reason code the verifier must give. */
  expect: VerifyCode;
  /** Return null when the defect makes no sense for this export. */
  mutate(clean: J): { text: string; opts?: VerifyOptions; position?: number | null } | null;
}

const clone = <T>(x: T): T => structuredClone(x);
const text = (doc: J): string => JSON.stringify(doc, null, 2);
const OTHER_HASH = sha256Hex("a different hash than the real one");

/** What a forger does to one receipt: recompute its own hash. */
function reseal(r: J): void {
  const { receipt_hash: _old, ...body } = r;
  r.receipt_hash = receiptHashOf(body);
}

/** What a thorough forger does: recompute every link and hash, and fix the header. */
function rechain(doc: J, o: { renumber?: boolean; header?: boolean } = {}): void {
  let prev = GENESIS_HASH;
  doc.receipts.forEach((r: J, i: number) => {
    if (o.renumber) r.seq = i + 1;
    r.prev_hash = prev;
    reseal(r);
    prev = r.receipt_hash;
  });
  if (o.header !== false) {
    doc.receipt_count = doc.receipts.length;
    doc.head_hash = prev;
  }
}

const findIdx = (doc: J, status: string): number => doc.receipts.findIndex((r: J) => r.action.status === status);
const mid = (doc: J): number => Math.floor(doc.receipts.length / 2);

/** A defect on one receipt that the forger hides by rechaining everything. */
function forged(id: string, describe: string, expect: VerifyCode, pick: (doc: J) => number, edit: (r: J, doc: J) => void, field?: string): PlantedReceiptDefect {
  void field;
  return {
    id,
    describe,
    expect,
    mutate(clean) {
      const doc = clone(clean);
      const i = pick(doc);
      if (i < 0) return null;
      edit(doc.receipts[i], doc);
      rechain(doc);
      return { text: text(doc), position: i + 1 };
    },
  };
}

/** A defect on one receipt that the tamperer does not hide: the hashes are left as they were. */
function edited(id: string, describe: string, expect: VerifyCode, pick: (doc: J) => number, edit: (r: J, doc: J) => void): PlantedReceiptDefect {
  return {
    id,
    describe,
    expect,
    mutate(clean) {
      const doc = clone(clean);
      const i = pick(doc);
      if (i < 0) return null;
      edit(doc.receipts[i], doc);
      return { text: text(doc), position: i + 1 };
    },
  };
}

const withBinding = (status: string) => (doc: J): number => doc.receipts.findIndex((r: J) => r.action.status === status && r.approval?.action);
const anyApproved = (doc: J): number => withBinding("logged_not_published")(doc);

export const plantedReceiptDefects: PlantedReceiptDefect[] = [
  // ---- edits that leave the hashes alone
  edited("outcome_edited", "a rejected draft is relabeled as logged", "CONTENT_HASH", (d) => findIdx(d, "owner_rejected"), (r) => { r.action.status = "logged_not_published"; }),
  edited("amount_edited", "the cost of one receipt is lowered by one rupiah", "CONTENT_HASH", mid, (r) => { r.usage.cost_idr += 1; }),
  edited("argument_hash_edited", "the hash of the tool arguments is replaced", "CONTENT_HASH", anyApproved, (r) => { r.approval.action.args_hash = OTHER_HASH; }),
  edited("artifact_hash_edited", "the hash of the approved draft is replaced", "CONTENT_HASH", mid, (r) => { r.artifact_hash = OTHER_HASH; }),
  edited("approval_binding_stripped", "the action binding is removed from an approved write", "CONTENT_HASH", anyApproved, (r) => { delete r.approval.action; }),
  edited("approval_removed_unhashed", "the whole approval is removed from an executed write", "CONTENT_HASH", anyApproved, (r) => { r.approval = null; }),
  edited("contract_hash_swapped_one_receipt", "one receipt names another contract, hashes untouched", "CONTENT_HASH", mid, (r) => { r.contract_hash = OTHER_HASH; }),
  edited("check_flag_flipped", "a failed content check is marked as passed", "CONTENT_HASH", (d) => findIdx(d, "held_check_failed"), (r) => { r.check.passed = true; }),
  edited("free_text_added", "the owner's rejection note is written back into a receipt", "FREE_TEXT_PRESENT", (d) => findIdx(d, "owner_rejected"), (r) => { r.action.detail = "a free text note"; }),
  edited("fallback_text_added", "an error message is written back into the usage block", "FREE_TEXT_PRESENT", mid, (r) => { r.usage.fallback = "WRITER_ERROR: something"; }),
  edited("unknown_field_added", "a receipt gets a field the format does not have", "UNKNOWN_FIELD", mid, (r) => { r.note = "x"; }),
  edited("hash_uppercase", "a receipt hash is written in capital letters", "BAD_HASH_FORMAT", mid, (r) => { r.receipt_hash = r.receipt_hash.toUpperCase(); }),
  edited("hash_short", "a previous-hash is cut short", "BAD_HASH_FORMAT", mid, (r) => { r.prev_hash = r.prev_hash.slice(0, 40); }),
  edited("field_missing", "a receipt loses its slot id", "BAD_SHAPE", mid, (r) => { delete r.slot_id; }),
  edited("wrong_type", "the cost is written as text", "BAD_SHAPE", mid, (r) => { r.usage.cost_idr = "0"; }),

  // ---- edits where the tamperer recomputes only the changed receipt
  {
    id: "outcome_edited_hash_recomputed_middle",
    describe: "a middle receipt is edited and its own hash recomputed; the next receipt no longer links to it",
    expect: "PREV_HASH",
    mutate(clean) {
      const doc = clone(clean);
      const i = findIdx(doc, "logged_not_published");
      if (i < 0 || i === doc.receipts.length - 1) return null;
      doc.receipts[i].action.status = "uncertain";
      reseal(doc.receipts[i]);
      return { text: text(doc), position: i + 2 };
    },
  },
  {
    id: "outcome_edited_hash_recomputed_last",
    describe: "the last receipt is edited and its own hash recomputed; the header head no longer matches",
    expect: "HEAD_MISMATCH",
    mutate(clean) {
      const doc = clone(clean);
      const r = doc.receipts[doc.receipts.length - 1];
      r.usage.cost_idr += 1000;
      reseal(r);
      return { text: text(doc), position: null };
    },
  },

  // ---- removed, reordered, duplicated, inserted
  {
    id: "receipt_removed_middle",
    describe: "one receipt in the middle is removed",
    expect: "SEQUENCE",
    mutate(clean) {
      const doc = clone(clean);
      const i = mid(doc);
      doc.receipts.splice(i, 1);
      return { text: text(doc), position: i + 1 };
    },
  },
  {
    id: "receipt_removed_first",
    describe: "the first receipt is removed",
    expect: "SEQUENCE",
    mutate(clean) {
      const doc = clone(clean);
      doc.receipts.shift();
      return { text: text(doc), position: 1 };
    },
  },
  {
    id: "receipt_removed_last_header_kept",
    describe: "the last receipt is removed and the header is left as it was",
    expect: "COUNT_MISMATCH",
    mutate(clean) {
      const doc = clone(clean);
      doc.receipts.pop();
      return { text: text(doc), position: null };
    },
  },
  {
    id: "receipts_reordered",
    describe: "two neighbouring receipts swap places",
    expect: "SEQUENCE",
    mutate(clean) {
      const doc = clone(clean);
      const i = mid(doc);
      [doc.receipts[i], doc.receipts[i + 1]] = [doc.receipts[i + 1], doc.receipts[i]];
      return { text: text(doc), position: i + 1 };
    },
  },
  {
    id: "receipt_duplicated",
    describe: "one receipt is copied and placed right after itself",
    expect: "SEQUENCE",
    mutate(clean) {
      const doc = clone(clean);
      const i = mid(doc);
      doc.receipts.splice(i + 1, 0, clone(doc.receipts[i]));
      return { text: text(doc), position: i + 2 };
    },
  },
  {
    id: "forged_receipt_inserted_wrong_prev",
    describe: "a forged receipt with a correct own hash and number, but it does not link to the receipt before it",
    expect: "PREV_HASH",
    mutate(clean) {
      const doc = clone(clean);
      const i = mid(doc);
      const f = clone(doc.receipts[i]);
      f.seq = i + 1;
      f.prev_hash = OTHER_HASH;
      f.idempotency_key = OTHER_HASH;
      if (f.approval?.action) f.approval.action.idempotency_key = OTHER_HASH;
      reseal(f);
      doc.receipts.splice(i, 0, f);
      return { text: text(doc), position: i + 1 };
    },
  },
  {
    id: "forged_receipt_inserted_rest_not_renumbered",
    describe: "a forged receipt links correctly, but the receipts after it keep their old numbers",
    expect: "SEQUENCE",
    mutate(clean) {
      const doc = clone(clean);
      const i = mid(doc);
      const f = clone(doc.receipts[i - 1]);
      f.seq = i + 1;
      f.prev_hash = doc.receipts[i - 1].receipt_hash;
      f.idempotency_key = OTHER_HASH;
      if (f.approval?.action) f.approval.action.idempotency_key = OTHER_HASH;
      f.at = doc.receipts[i - 1].at;
      reseal(f);
      doc.receipts.splice(i, 0, f);
      return { text: text(doc), position: i + 2 };
    },
  },

  // ---- header and file level
  {
    id: "head_hash_swapped",
    describe: "the head hash in the header names another receipt",
    expect: "HEAD_MISMATCH",
    mutate(clean) {
      const doc = clone(clean);
      doc.head_hash = doc.receipts[0].receipt_hash;
      return { text: text(doc), position: null };
    },
  },
  {
    id: "count_edited",
    describe: "the receipt count in the header is raised",
    expect: "COUNT_MISMATCH",
    mutate(clean) {
      const doc = clone(clean);
      doc.receipt_count += 1;
      return { text: text(doc), position: null };
    },
  },
  {
    id: "contract_hash_swapped_header",
    describe: "the header names another contract than the receipts",
    expect: "CONTRACT_MISMATCH",
    mutate(clean) {
      const doc = clone(clean);
      doc.contract_hash = OTHER_HASH;
      return { text: text(doc), position: 1 };
    },
  },
  {
    id: "version_bumped",
    describe: "the export version is raised to 2",
    expect: "UNSUPPORTED_VERSION",
    mutate(clean) {
      const doc = clone(clean);
      doc.version = 2;
      return { text: text(doc), position: null };
    },
  },
  {
    id: "format_id_changed",
    describe: "the format id names something else",
    expect: "BAD_FORMAT",
    mutate(clean) {
      const doc = clone(clean);
      doc.format = "some-other-export";
      return { text: text(doc), position: null };
    },
  },
  {
    id: "department_changed",
    describe: "the department is one this checker does not know",
    expect: "UNSUPPORTED_DEPARTMENT",
    mutate(clean) {
      const doc = clone(clean);
      doc.department = "payroll";
      return { text: text(doc), position: null };
    },
  },
  {
    id: "header_field_added",
    describe: "the header gets a field the format does not have",
    expect: "UNKNOWN_FIELD",
    mutate(clean) {
      const doc = clone(clean);
      doc.owner_note = "x";
      return { text: text(doc), position: null };
    },
  },
  {
    id: "no_receipts",
    describe: "the file has a header and an empty list",
    expect: "EMPTY_EXPORT",
    mutate(clean) {
      const doc = clone(clean);
      doc.receipts = [];
      doc.receipt_count = 0;
      return { text: text(doc), position: null };
    },
  },
  {
    id: "file_truncated",
    describe: "the file is cut in half",
    expect: "NOT_JSON",
    mutate(clean) {
      const t = text(clean);
      return { text: t.slice(0, Math.floor(t.length / 2)), position: null };
    },
  },
  { id: "empty_file", describe: "the file is empty", expect: "NOT_JSON", mutate: () => ({ text: "", position: null }) },
  { id: "non_json", describe: "the file is plain text", expect: "NOT_JSON", mutate: () => ({ text: "these are my receipts, trust me", position: null }) },
  { id: "json_array", describe: "the file is a JSON list, not an export", expect: "BAD_SHAPE", mutate: (clean) => ({ text: JSON.stringify(clean.receipts), position: null }) },

  // ---- forgeries with every hash recomputed: only the rules about meaning can catch them
  forged("seq_gap", "a receipt number skips ahead and every hash is recomputed", "SEQUENCE", mid, (r) => { r.seq += 1; }),
  forged("approval_binding_stripped_rechained", "the binding is removed from an approved write and all hashes recomputed", "BINDING_MISSING", anyApproved, (r) => { delete r.approval.action; }),
  forged("approval_removed_rechained", "the approval is removed from an executed write and all hashes recomputed", "APPROVAL_MISSING", anyApproved, (r) => { r.approval = null; }),
  forged("approval_method_upgraded", "a receipt claims a passkey approval that the system never had", "APPROVAL_METHOD", anyApproved, (r) => { r.approval.method = "passkey-verified"; }),
  forged("approval_decision_flipped", "a rejection is rewritten as an approval", "APPROVAL_DECISION", (d) => findIdx(d, "owner_rejected"), (r) => { r.approval.decision = "approve"; }),
  forged("approval_on_held_draft", "a draft that failed the check gets an approval attached", "APPROVAL_UNEXPECTED", (d) => findIdx(d, "held_check_failed"), (r, d) => { r.approval = clone(d.receipts[findIdx(d, "logged_not_published")].approval); }),
  forged("failed_check_but_logged", "a draft that failed its check is relabeled as logged", "CHECK_OUTCOME_MISMATCH", (d) => findIdx(d, "held_check_failed"), (r) => { r.action.status = "logged_not_published"; }),
  forged("binding_tool_swapped", "the approval is bound to a different tool than the one that ran", "BINDING_MISMATCH", anyApproved, (r) => { r.approval.action.tool = "drive.delete_file"; }),
  forged("binding_key_swapped", "the approval is bound to a different action key", "BINDING_MISMATCH", anyApproved, (r) => { r.approval.action.idempotency_key = OTHER_HASH; }),
  forged("approval_artifact_swapped", "the approval names a different draft than the receipt", "BINDING_MISMATCH", anyApproved, (r) => { r.approval.artifact_hash = OTHER_HASH; }),
  forged("binding_window_too_long", "the approval lives for a week", "BINDING_WINDOW", anyApproved, (r) => { r.approval.action.expires_at = new Date(Date.parse(r.approval.action.issued_at) + 7 * 24 * 3600 * 1000).toISOString(); }),
  forged("binding_window_inverted", "the approval expires before it was issued", "BINDING_WINDOW", anyApproved, (r) => { r.approval.action.expires_at = new Date(Date.parse(r.approval.action.issued_at) - 1000).toISOString(); }),
  forged("contract_hash_swapped_rechained", "one receipt names another contract and all hashes are recomputed", "CONTRACT_MISMATCH", mid, (r) => { r.contract_hash = OTHER_HASH; }),
  forged("time_goes_backwards", "a receipt is dated before the one that precedes it", "TIME_ORDER", mid, (r) => { r.at = "2020-01-01T00:00:00.000Z"; }),
  forged("unknown_outcome", "a receipt carries an outcome nobody defined", "UNKNOWN_OUTCOME", mid, (r) => { r.action.status = "published_to_instagram"; }),
  {
    id: "action_key_replayed",
    describe: "a closed action key appears again, so one action ran twice, and all hashes are recomputed",
    expect: "KEY_REPLAYED",
    mutate(clean) {
      const doc = clone(clean);
      const i = findIdx(doc, "logged_not_published");
      if (i < 0) return null;
      const copy = clone(doc.receipts[i]);
      copy.at = doc.receipts[doc.receipts.length - 1].at;
      doc.receipts.push(copy);
      rechain(doc, { renumber: true });
      return { text: text(doc), position: doc.receipts.length };
    },
  },

  // ---- what the chain cannot catch alone: a complete rewrite. Only an out-of-band head hash or contract hash does.
  {
    id: "tail_truncated_header_rewritten",
    describe: "the last receipts are cut off and the header rewritten to match (caught only with an expected head hash)",
    expect: "EXPECTED_HEAD_MISMATCH",
    mutate(clean) {
      const doc = clone(clean);
      doc.receipts.splice(-3);
      rechain(doc);
      return { text: text(doc), opts: { expect_head: clean.head_hash }, position: null };
    },
  },
  {
    id: "forged_receipt_appended_rechained",
    describe: "a well-formed forged receipt is appended and the header rewritten (caught only with an expected head hash)",
    expect: "EXPECTED_HEAD_MISMATCH",
    mutate(clean) {
      const doc = clone(clean);
      const last = doc.receipts[doc.receipts.length - 1];
      const f = clone(last);
      f.idempotency_key = OTHER_HASH;
      if (f.approval?.action) f.approval.action.idempotency_key = OTHER_HASH;
      doc.receipts.push(f);
      rechain(doc, { renumber: true });
      return { text: text(doc), opts: { expect_head: clean.head_hash }, position: null };
    },
  },
  {
    id: "contract_swapped_everywhere",
    describe: "every receipt and the header name another contract, all hashes recomputed (caught only with an expected contract hash)",
    expect: "EXPECTED_CONTRACT_MISMATCH",
    mutate(clean) {
      const doc = clone(clean);
      doc.contract_hash = OTHER_HASH;
      for (const r of doc.receipts) {
        r.contract_hash = OTHER_HASH;
        if (r.approval) {
          r.approval.contract_hash = OTHER_HASH;
          if (r.approval.action) r.approval.action.contract_hash = OTHER_HASH;
        }
      }
      rechain(doc);
      return { text: text(doc), opts: { expect_contract_hash: clean.contract_hash }, position: null };
    },
  },
  {
    id: "wrong_expected_contract",
    describe: "a clean file, checked against a contract hash that belongs to another contract",
    expect: "EXPECTED_CONTRACT_MISMATCH",
    mutate: (clean) => ({ text: text(clean), opts: { expect_contract_hash: OTHER_HASH }, position: null }),
  },
];

/**
 * Runs every planted defect against the verifier. Pass `disable` to weaken the verifier on purpose:
 * the defects it can no longer see must then show up as survivors.
 */
export function auditReceiptVerifier(cleanText: string, opts: { disable?: VerifyCode[] } = {}): ReceiptAuditResult {
  const clean = JSON.parse(cleanText) as J;
  const baseline = verifyReceiptExport(cleanText, { disable: opts.disable });
  const result: ReceiptAuditResult = { total: 0, caught: [], survivors: [], skipped: [], clean_ok: baseline.ok };
  for (const d of plantedReceiptDefects) {
    const m = d.mutate(clone(clean));
    if (!m) {
      result.skipped.push(d.id);
      continue;
    }
    result.total += 1;
    const verdict = verifyReceiptExport(m.text, { ...m.opts, disable: opts.disable });
    const right = !verdict.ok && verdict.code === d.expect && (m.position === undefined || verdict.position === m.position);
    (right ? result.caught : result.survivors).push(d.id);
  }
  return result;
}
