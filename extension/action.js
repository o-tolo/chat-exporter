// The toolbar click grants activeTab on the source tab. No chat data goes in the new tab's URL.
chrome.action.onClicked.addListener(tab => {
  chrome.tabs.create({ url: chrome.runtime.getURL('export.html?tab=' + tab.id) });
});
