import { cache } from 'react';
import { digitalEstateData } from '../../../lib/platform-data';
import { DigitalEstateWorkspace } from './digital-estate-workspace';
import { scanPreview, scanPreviewEnabled } from './scan-preview';

const requestTime = cache(() => Date.now());

export default async function DigitalEstatePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const preview = scanPreviewEnabled(query.qa, process.env);
  const data = preview
    ? scanPreview(requestTime(), query.history === 'filtered')
    : await digitalEstateData(true);
  return <DigitalEstateWorkspace data={data} preview={preview} />;
}
