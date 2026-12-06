import type { PageProduct } from '@product-recommender/shared';

/** Open the extension side panel when the toolbar icon is clicked. */
chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
  // Ignore if running in a test environment without sidePanel support.
});

/** Extract product metadata & INCI text from the currently active tab. */
async function extractActiveTabProduct(): Promise<PageProduct> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) {
    throw new Error('No active tab found.');
  }
  if (!/^https?:\/\//i.test(tab.url)) {
    throw new Error('Open a regular http/https product webpage first (Chrome system pages cannot be read).');
  }

  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ['content/extractor.js'],
  });

  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => (globalThis as { __productExtracted?: PageProduct }).__productExtracted ?? null,
  });

  if (!result?.result) {
    throw new Error('Could not extract product data from this page.');
  }

  return result.result as PageProduct;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'EXTRACT_ACTIVE_PAGE') {
    extractActiveTabProduct()
      .then((product) => sendResponse({ ok: true, product }))
      .catch((err: unknown) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
      );
    return true; // Keep message channel open for async response.
  }
  return false;
});
