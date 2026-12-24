# Finance mapping acceptance runbook

Use this runbook for the `finance_mapping` Settings checklist item. Schedules
must remain disabled. Use a harmless synthetic CSV; do not paste bank
credentials or an unrestricted export into the browser.

## Configure the mapping

1. Open **Finance** and enter the institution, account label, account type,
   and `GBP` (or the real account currency).
2. Enter one category per line, for example `Salary`, `Groceries`, and
   `Transport`.
3. Select **Controlled CSV upload**. A Google Sheet option is available only
   for an approved read-only source and requires its spreadsheet ID.
4. Click **Save mapping**. The Finance page opens the fresh MFA challenge
   inline; enter the Microsoft Authenticator code once and the original form
   submits automatically. The server consumes the resulting one-time,
   user-bound gate, so the resumed request does not depend on the browser JWT
   still reporting AAL2. A successful response shows the account ID,
   category count, and source kind. If it fails, copy the complete diagnostic:
   `code`, `stage`, HTTP status, request ID, detail, and remediation. That
   identifies the exact boundary; do not retry blindly after an archive error.

## Import the bounded fixture

Create a CSV with this exact header and rows:

```csv
id,date,description,amount
fixture-001,2026-09-01,Salary,100.00
fixture-002,2026-09-05,Groceries,-25.00
fixture-003,2026-09-12,Transport,-10.00
```

Use opening balance `100.00` and closing balance `165.00`; the expected net
movement is `65.00`. Select the mapped account, provide a statement name, and
click **Import statement**. Complete the inline MFA challenge once; the
statement then submits automatically without re-entering the CSV. Success
requires:

- the response says the statement is parsed;
- three transactions are stored;
- the close is `ready` and `reconciled`;
- the calculated closing balance is `165.00`;
- no absolute local path or secret appears in the result.

Uploading the same bytes again must return `finance_statement_replay` and the
original statement ID, with no duplicate transactions. A wrong closing
balance returns a precise reconciliation diagnostic and leaves the checklist
locked.

## Complete the checklist

Open **Settings** and refresh the checklist state. The Finance checkbox is
disabled until the server has verified the active account, categories, parsed
statement, transaction count, and reconciled close period. Once enabled, click
it once. The stored checklist metadata must contain the evidence IDs and
verification time; a manually forced checkbox or an unverified success page
does not count.

## Statements with pending transactions

For a mixed statement, append a `status` column after `amount` or after the optional `balance_after` column. Use `pending` or `settled` on every row. Files without a status column are treated as settled.

```csv
id,date,description,amount,balance_after,status
fixture-004,2026-09-13,Transport,-5.00,160.00,settled
fixture-005,2026-09-14,Groceries,-12.00,,pending
```

With an opening balance of `165.00`, the settled closing balance is `160.00`. An all-pending statement cannot reconcile a close. When the bank settles a pending item, a later statement can retain its original transaction ID. Both observations retain their statement references.
