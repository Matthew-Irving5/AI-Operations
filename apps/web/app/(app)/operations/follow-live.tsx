'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
export function FollowLive() {
  const [follow, setFollow] = useState(false);
  const router = useRouter();
  useEffect(() => {
    if (!follow) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, 15000);
    return () => clearInterval(timer);
  }, [follow, router]);
  return (
    <label>
      <input
        type="checkbox"
        checked={follow}
        onChange={(event) => setFollow(event.currentTarget.checked)}
      />{' '}
      Follow live · refresh every 15 seconds
    </label>
  );
}
