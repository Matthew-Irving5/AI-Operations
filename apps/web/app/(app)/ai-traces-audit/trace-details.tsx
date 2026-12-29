import React from 'react';
export function TraceDetails({ value }: { value: string | undefined }) {
  if (!value) return <p>No displayable redacted details.</p>;
  const content = <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{value}</pre>;
  return value.length > 240 ? (
    <details>
      <summary>Show redacted details</summary>
      {content}
    </details>
  ) : (
    content
  );
}
