import { ExtensionSettings, DEFAULT_SETTINGS, AIProviderConfig, AIProviderId } from './types';

export class AISettingsService {
  private static STORAGE_KEY = 'ai_summary_settings';
  private static SESSION_PREFIX = 'ai_key_session_';

  private static isUnavailableStorageContextError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return (
      message.includes('Access to storage is not allowed from this context') ||
      message.includes('Extension context invalidated')
    );
  }

  static async getSettings(): Promise<ExtensionSettings> {
    if (typeof chrome === 'undefined' || !chrome.storage) {
      return DEFAULT_SETTINGS;
    }

    try {
      const data = await chrome.storage.local.get(this.STORAGE_KEY);
      const savedSettings = data[this.STORAGE_KEY] as Partial<ExtensionSettings> | undefined;

      if (!savedSettings) {
        return DEFAULT_SETTINGS;
      }

      // Merge defaults with saved
      const merged: ExtensionSettings = {
        ...DEFAULT_SETTINGS,
        ...savedSettings,
        providers: {
          ...DEFAULT_SETTINGS.providers
        }
      };

      // Migration: eski defaultProviderId varsa defaultEngine'e çevir
      if (!savedSettings.defaultEngine && savedSettings.defaultProviderId) {
        if (savedSettings.defaultProviderId === 'gemini-api') {
          merged.defaultEngine = 'gemini-gem';
        } else if (savedSettings.defaultProviderId === 'openai-compatible') {
          merged.defaultEngine = 'openai-compatible';
        } else if (savedSettings.defaultProviderId === 'chrome-local') {
          merged.defaultEngine = 'gemini-gem';
        }
      }

      let needsMigrationSave = false;
      if (String(merged.defaultEngine) === 'chrome-local' || merged.defaultProviderId === 'chrome-local') { merged.defaultEngine = 'gemini-gem'; delete merged.defaultProviderId; needsMigrationSave = true; }
      if (savedSettings.providers?.['chrome-local']) needsMigrationSave = true;

      // Deep merge providers
      if (savedSettings.providers) {
        for (const [key, value] of Object.entries(savedSettings.providers)) {
          if (key === 'gemini-api' || key === 'chrome-local') continue; // Eski Gemini API provider'ı atla
          
          if (key === 'openai-compatible') {
            if (value.timeoutMs === 30000) {
              value.timeoutMs = 180000;
              needsMigrationSave = true;
            }
            if ((value.summaryCompatibilityVersion ?? 0) < 1) {
              value.summaryStreaming = true;
              value.summaryStreamOptions = true;
              value.summaryJsonMode = false;
              value.summaryCompatibilityVersion = 1;
              needsMigrationSave = true;
            }
            if ((value.correctionCompatibilityVersion ?? 0) < 2) {
              const previousMaxTokens = Number(value.correctionMaxTokens);
              if (
                !Number.isFinite(previousMaxTokens) ||
                previousMaxTokens === 32000 ||
                previousMaxTokens > 65_536
              ) {
                value.correctionMaxTokens = 16_384;
              }
              value.correctionCompatibilityVersion = 2;
              needsMigrationSave = true;
            }
            if ((value.correctionCompatibilityVersion ?? 0) < 3) {
              value.correctionJsonMode = false;
              value.correctionCompatibilityVersion = 3;
              needsMigrationSave = true;
            }
          }

          merged.providers[key] = {
            ...DEFAULT_SETTINGS.providers[key],
            ...value
          };
        }
      }

      if (needsMigrationSave) {
        // Save silently in the background
        chrome.storage.local.set({ [this.STORAGE_KEY]: merged }).catch(console.error);
      }

      // Restore session keys
      for (const [key, provider] of Object.entries(merged.providers)) {
        if (provider.isSessionStorage) {
          const sessionData = await chrome.storage.session.get(this.SESSION_PREFIX + key);
          const sessionKey = sessionData[this.SESSION_PREFIX + key];
          if (sessionKey) {
            provider.apiKey = sessionKey;
          } else {
            provider.apiKey = undefined;
          }
        }
      }

      return merged;
    } catch (e) {
      if (this.isUnavailableStorageContextError(e)) {
        return DEFAULT_SETTINGS;
      }
      console.error('Failed to get settings:', e);
      return DEFAULT_SETTINGS;
    }
  }

  static async saveSettings(settings: ExtensionSettings): Promise<void> {
    if (typeof chrome === 'undefined' || !chrome.storage) return;

    try {
      const localSettings: ExtensionSettings = JSON.parse(JSON.stringify(settings));

      // Separate session keys
      for (const [key, provider] of Object.entries(localSettings.providers)) {
        if (provider.isSessionStorage && provider.apiKey) {
          await chrome.storage.session.set({ [this.SESSION_PREFIX + key]: provider.apiKey });
          provider.apiKey = undefined;
        } else {
          await chrome.storage.session.remove(this.SESSION_PREFIX + key);
        }
      }

      await chrome.storage.local.set({ [this.STORAGE_KEY]: localSettings });
    } catch (e) {
      if (this.isUnavailableStorageContextError(e)) {
        return;
      }
      console.error('Failed to save settings:', e);
      throw e;
    }
  }

  private static preferenceQueue: Promise<void> = Promise.resolve();

  static patchSummaryPreference(key: 'defaultEngine' | 'defaultLength' | 'defaultLanguage', value: string): Promise<void> {
    const update = this.preferenceQueue.then(async () => {
      const data = await chrome.storage.local.get(this.STORAGE_KEY);
      const saved = data[this.STORAGE_KEY] || {};
      await chrome.storage.local.set({ [this.STORAGE_KEY]: { ...saved, [key]: value } });
    });
    this.preferenceQueue = update.catch(() => {});
    return update;
  }

  static async getProviderConfig(providerId: AIProviderId): Promise<AIProviderConfig> {
    const settings = await this.getSettings();
    return settings.providers[providerId] || DEFAULT_SETTINGS.providers[providerId];
  }
}
