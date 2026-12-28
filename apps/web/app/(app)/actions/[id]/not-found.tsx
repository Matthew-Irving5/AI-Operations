import Link from 'next/link';
export default function ActionUnavailable() {
  return (
    <section className="card">
      <h1>Action unavailable</h1>
      <p>This action is missing or you do not have access.</p>
      <Link href="/reports">Back to reports</Link>
    </section>
  );
}
