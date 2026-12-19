# People and Staff department v0

Status: draft. Synthetic cafe fixture only; not suitable for staff or payroll use. The fixture's rates, shift limits, minimum rate and overtime parameters are owner sets; legal review pending. They are examples, not legal advice or statements of applicable law.

The scheduler proposes shifts and lists uncovered slots. It checks daily hours, rest gaps and rolling hours against the previous-week shifts supplied by the caller. The caller must supply a complete prior week. Pay drafts aggregate daily attendance and show hours, regular pay, overtime, total and whether the owner's minimum is met. Amounts use JavaScript numbers and are not a production payroll or rounding implementation.

A pinned schedule tool can record an approved draft in an in-memory log only. No external publishing, payslip sending or payment is implemented. A real passkey is not implemented: the irreversible pay action is refused, and the approval for the schedule is an in-process demo stub that does not establish a person's identity. The schedule and pay checkers are separate from the action API; the API does not enforce a passing checker result before approval. Integration with a validated owner workflow remains open.

After a demo grant, action results and refusals use the existing bound-approval receipt format. Each department has its own chain and export; mixed-department exports are unsupported. Pre-grant refusals, including missing passkey and cost refusal, and draft creation are not recorded in that chain. The verifier checks consistency of the exported records, not whether their facts or approvals are genuine. The cost gate is an in-memory demo using caller-provided estimates, not trusted pricing or a persisted budget.

The planted audit covers twelve known synthetic examples against the six existing draft checker rules, with no survivors in this set. A disabled leave rule produces survivors. This is not a claim about unseen cases, cross-week limits, the action guard, cost gate, or receipts. Further tests and legal review are required.
