# Staging approval accessibility preview

After normal staging sign-in and MFA, open
`/approvals?qa=approvals` on the staging application. The preview is available
only when the deployment marker, configured application origin and Supabase
project all match staging. The normal `/approvals` route remains unchanged.

The two synthetic pending subjects are **Review synthetic report** and
**Review synthetic schedule**. They exist in memory only. The shared decision
form runs in preview mode, which displays a local message and makes no
decision request. No action, approval, permission or execution is persisted.

Use Tab to move through each note field and its Approve and Reject buttons.
Inspect the accessibility tree or use a screen reader. Pass when each button
announces its action and the corresponding subject, for example
“Approve Review synthetic report” and “Reject Review synthetic schedule”.
Fail when the name is generic or refers to the other subject. No submission
is needed. This preview does not exercise the decision API or MFA challenge.

To remove the preview, remove the query handling and synthetic rows from
`apps/web/app/(app)/approvals`, remove the form's preview-only branch and
the associated tests and this document. No database cleanup is required.
