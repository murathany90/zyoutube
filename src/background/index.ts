import { setupMessageRouter } from './message-router';
import { AISettingsService } from '../settings/ai-settings';
import { GemSettingsService } from '../gem/settings';

console.log('Background service worker initialized.');

chrome.runtime.onInstalled.addListener(() => {
  console.log('ZYouTube Extension Installed.');
  
  void AISettingsService.getSettings().catch(()=>{});
  void chrome.storage.local.remove('localAiPreferences').catch(()=>{});
  void chrome.storage.session.get(null).then(data=>chrome.storage.session.remove(Object.keys(data).filter(k=>k.startsWith('local_job_')||(k.startsWith('summary_task_')&&data[k]?.engine==='chrome-local')))).catch(()=>{});
  // Default: panel enabled on first install
  chrome.storage.local.get('panelEnabled', (data) => {
    if (data['panelEnabled'] === undefined) {
      chrome.storage.local.set({ panelEnabled: true });
    }
  });
  
  GemSettingsService.migrateFromGeminiApi().then(r => {
    if (r.migrated) console.log('Migration:', r.message);
  });
});

// Tab updates for SPA navigation
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url && (tab.url?.includes('youtube.com/watch') || tab.url?.includes('localhost:3000'))) {
    chrome.tabs.sendMessage(tabId, { type: 'YOUTUBE_URL_CHANGED', url: changeInfo.url }).catch(() => {});
  }
});

// Single message router for all message types
setupMessageRouter();
