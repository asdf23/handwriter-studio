import { buildFont, type FontInput } from './core/font';
self.onmessage = (event: MessageEvent<FontInput>) => {
  try {
    const result = buildFont(event.data, (current, total) => self.postMessage({ type: 'progress', current, total }));
    self.postMessage({ type: 'complete', result }, { transfer: [result.bytes] });
  } catch (error) { self.postMessage({ type: 'error', error: error instanceof Error ? error.message : 'Unable to generate this font.' }); }
};
