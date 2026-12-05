chrome.action.onClicked.addListener(async (tab) => {
  const page = new URL(chrome.runtime.getURL('exportar.html'));
  page.searchParams.set('origen', String(tab.id));
  await chrome.tabs.create({ url: page.href, index: tab.index + 1 });
});
