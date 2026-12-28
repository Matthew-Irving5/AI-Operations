import { notFound } from 'next/navigation';
import { deliveryActionData } from '../../../../lib/platform-data';
export default async function DeliveryAction({ params }: { params: Promise<{ id: string }> }) {
  const action = await deliveryActionData((await params).id);
  if (!action) notFound();
  return (
    <article className="card">
      <h1>{action.title}</h1>
      <p>Action status · {action.status}</p>
    </article>
  );
}
