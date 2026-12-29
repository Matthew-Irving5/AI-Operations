import React from 'react';
import type { SpendBreakdown, SpendBreakdownGroup } from '../../../lib/spend-breakdown';
import { titleCase } from '../../../lib/worker-state';

function BreakdownTable({
  title,
  groups,
  formatLabel,
}: Readonly<{
  title: string;
  groups: SpendBreakdownGroup[];
  formatLabel: (label: string) => string;
}>) {
  return (
    <div className="stack">
      <h3>{title}</h3>
      <div className="spend-table" role="region" aria-label={title} tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Known actual</th>
              <th scope="col">Estimated</th>
              <th scope="col">Calls</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <tr key={group.label}>
                <th scope="row">{formatLabel(group.label)}</th>
                <td>
                  {group.actual ?? 'Not reconciled'}
                  {group.unreconciled > 0 && <span> ({group.unreconciled} unreconciled)</span>}
                </td>
                <td>{group.estimated}</td>
                <td>{group.calls}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function SpendCostBreakdown({
  breakdown,
}: Readonly<{
  breakdown: { data: SpendBreakdown | null; error: string | null };
}>) {
  return (
    <section className="stack" aria-label="Recent call cost breakdown">
      <h2>Recent call cost breakdown</h2>
      <p>Up to 50 most recent calls. Manager attribution follows the owning workflow run.</p>
      {breakdown.error ? (
        <p role="alert">{breakdown.error}</p>
      ) : !breakdown.data ? (
        <p>No call cost breakdown is available yet.</p>
      ) : (
        <>
          <BreakdownTable
            title="By model"
            groups={breakdown.data.models}
            formatLabel={(label) => label}
          />
          <BreakdownTable
            title="By run manager"
            groups={breakdown.data.managers}
            formatLabel={titleCase}
          />
        </>
      )}
    </section>
  );
}
