import {
  createPickerTokenClientConfig,
  type PickerTokenClientConfig,
} from './google-picker-request';

export const PICKER_GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

export type PickerGisTokenClient = { requestAccessToken: () => void };

type GisBrowser = Window & {
  google?: {
    accounts?: {
      oauth2?: { initTokenClient?: (config: PickerTokenClientConfig) => PickerGisTokenClient };
    };
  };
};

const loads = new WeakMap<Document, Promise<void>>();

function loadGisScript(document: Document): Promise<void> {
  const existing = loads.get(document);
  if (existing) return existing;

  const loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.async = true;
    script.src = PICKER_GIS_SCRIPT_URL;
    script.onload = () => {
      script.onload = null;
      script.onerror = null;
      resolve();
    };
    script.onerror = () => {
      script.onload = null;
      script.onerror = null;
      script.remove();
      reject(new Error('picker_gis_load_failed'));
    };
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    loads.delete(document);
    throw error;
  });
  loads.set(document, loading);
  return loading;
}

/** Prepare the client on demand. The caller must request a token in a user gesture. */
export async function preparePickerTokenClient(
  input: Parameters<typeof createPickerTokenClientConfig>[0],
  browser: Window = window,
): Promise<PickerGisTokenClient> {
  const config = createPickerTokenClientConfig(input);
  await loadGisScript(browser.document);
  const oauth2 = (browser as GisBrowser).google?.accounts?.oauth2;
  if (typeof oauth2?.initTokenClient !== 'function') throw new Error('picker_gis_unavailable');
  return oauth2.initTokenClient(config);
}
