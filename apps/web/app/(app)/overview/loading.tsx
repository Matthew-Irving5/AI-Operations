import { Heading } from '@ai-operations/ui';
export default function Loading() {
  return (
    <>
      <Heading level={1}>Overview</Heading>
      <p role="status">Loading your plan and outstanding items...</p>
    </>
  );
}
