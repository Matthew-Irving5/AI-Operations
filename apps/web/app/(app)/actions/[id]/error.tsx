'use client';
export default function ActionError({ reset }: { reset: () => void }) {
  return (
    <section className="card">
      <p role="alert">The action could not be loaded.</p>
      <button type="button" onClick={reset}>
        Try again
      </button>
    </section>
  );
}
