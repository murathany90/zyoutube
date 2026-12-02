/**
 * Gemini Gem Types
 * Gemini Gem tarayıcı otomasyonu için tip tanımları.
 * Bu bir API sağlayıcısı DEĞİLDİR — tarayıcı oturumu üzerinden çalışır.
 */

export type SummaryEngine = 'gemini-gem' | 'openai-compatible' | 'chrome-local';

export interface GemSettings {
  gemUrl: string;
  skillName?: string;
  tryBackgroundTab: boolean;
  fallbackToVisibleTab: boolean;
  autoCloseTab: boolean;
  newChatPerVideo: boolean;
  copyToClipboard: boolean;
  chunkLongTranscripts: boolean;
  responseTimeoutMs: number;
}

export const DEFAULT_GEM_SETTINGS: GemSettings = {
  gemUrl: 'https://gemini.google.com/app',
  skillName: 'youtube-özet',
  tryBackgroundTab: true,
  fallbackToVisibleTab: true,
  autoCloseTab: true,
  newChatPerVideo: true,
  copyToClipboard: true,
  chunkLongTranscripts: true,
  responseTimeoutMs: 600000,
};

export type GemStatus =
  | 'not_configured'      // Gem URL ayarlanmadı
  | 'url_valid'           // URL geçerli
  | 'tab_found'           // Gemini sekmesi bulundu
  | 'session_required'    // Google oturumu gerekli
  | 'gem_page_opened'     // Gem sayfası açıldı
  | 'preparing_transcript'// Transkript hazırlanıyor
  | 'sending_message'     // Mesaj gönderiliyor
  | 'waiting_response'    // Yanıt bekleniyor
  | 'response_received'   // Sonuç alındı
  | 'automation_failed'   // Otomasyon başarısız
  | 'user_action_needed'; // Kullanıcı işlemi gerekli

export interface GemStatusInfo {
  status: GemStatus;
  message: string;
  timestamp: number;
}

export interface PanelSettings {
  enabled: boolean;
  autoOpenOnWatchPage: boolean;
  defaultCollapsed: boolean;
  hideNativeTranscript: boolean;
}

export const DEFAULT_PANEL_SETTINGS: PanelSettings = {
  enabled: true,
  autoOpenOnWatchPage: true,
  defaultCollapsed: false,
  hideNativeTranscript: true,
};

// Gemini content script ile iletişim mesajları
export interface GemAutomationRequest {
  type: 'GEM_AUTOMATE';
  taskId: string;
  videoId: string;
  gemUrl: string;
  skillName?: string;
  prompt: string;
  maxPromptLength: number;
  timeoutMs?: number;
}

export interface GemAutomationResponse {
  type: 'GEM_AUTOMATION_RESULT';
  taskId: string;
  videoId: string;
  success: boolean;
  response?: string;
  error?: string;
  status: GemStatus;
}

export interface GemTabInfo {
  tabId: number;
  url: string;
  isGemPage: boolean;
}
