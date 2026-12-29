import { readCards, type ScanRequest } from './readCards';

self.onmessage = async ({ data }: MessageEvent<ScanRequest>) => {
  try {
    self.postMessage(await readCards(data));
  } catch {
    self.postMessage(null);
  }
};
