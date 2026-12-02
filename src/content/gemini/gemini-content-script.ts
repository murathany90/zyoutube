/**
 * Gemini Content Script
 * Gemini sayfasında prompt girişi ve yanıt alma otomasyonu.
 * Yalnızca gemini.google.com origin'inde çalışır.
 * API anahtarı kullanmaz, çerez okumaz, hesap bilgisi toplamaz.
 */

import { GemAutomationRequest } from '../../gem/types';
import { selectedSkill, draftText, caretAtEnd, samePrompt, insertPrompt, findComposerSendButton } from './skill-composer';
import {
  evaluateResponseSnapshot,
  type ResponseBaseline
} from './response-detector';

// Element bulma öncelikleri
function findPromptInput(): HTMLElement | null {
  const modern = document.querySelector<HTMLElement>('.ql-editor[role="textbox"][contenteditable="true"]');
  if (modern) return modern;
  // 1. ARIA role ile
  const ariaElement = document.querySelector('[role="textbox"][contenteditable="true"]') as HTMLElement;
  if (ariaElement) return ariaElement;

  // 2. contenteditable div
  const editables = document.querySelectorAll('[contenteditable="true"]');
  for (const el of editables) {
    const rect = (el as HTMLElement).getBoundingClientRect();
    // Görünür ve makul boyutta mı?
    if (rect.width > 100 && rect.height > 20) {
      return el as HTMLElement;
    }
  }

  // 3. textarea
  const textarea = document.querySelector('textarea:not([type="hidden"])') as HTMLElement;
  if (textarea) return textarea;

  // 4. Erişilebilirlik etiketleri
  const labeled = document.querySelector('[aria-label*="message" i], [aria-label*="mesaj" i], [aria-label*="prompt" i], [placeholder*="message" i]') as HTMLElement;
  if (labeled) return labeled;

  return null;
}

function findSendButton(): HTMLElement | null {
  const input = findPromptInput();
  return input ? findComposerSendButton(input) : null;
}

function getLatestResponseInternal(): string | null {
  // Strategy 1: Data attributes and strict tags
  const modelContainers = document.querySelectorAll(
    '[data-message-author-role="model"], ' +
    'message-content[data-message-author-role="model"], ' +
    '.model-response-text, ' +
    'model-message'
  );
  if (modelContainers.length > 0) {
    const last = modelContainers[modelContainers.length - 1] as HTMLElement;
    const text = last.innerText?.trim() || last.textContent?.trim() || null;
    if (text && text.length > 20) return text;
  }

  // Strategy 2: Common response classes in conversation area
  const turnContainers = document.querySelectorAll(
    '.conversation-container [class*="response"], ' +
    '.chat-history [class*="model"], ' +
    '[class*="turn-content"], ' +
    '[class*="response-content"], ' +
    '.markdown, ' +
    '.message-content'
  );
  
  if (turnContainers.length > 0) {
    for (let i = turnContainers.length - 1; i >= 0; i--) {
      const el = turnContainers[i] as HTMLElement;
      // Yan menüdeki geçmiş öğelerini atlamak için
      if (el.closest('nav') || el.closest('aside') || el.closest('drawers')) continue;
      
      const text = el.innerText?.trim() || el.textContent?.trim() || '';
      if (text.length > 50 && !el.closest('[contenteditable="true"]')) {
        return text;
      }
    }
  }

  // Strategy 3: Herhangi bir div içindeki en son uzun blok (Sidebar ve input hariç)
  const allDivs = document.querySelectorAll('div[class]');
  let bestCandidate: string | null = null;
  let bestIndex = -1;
  for (let i = allDivs.length - 1; i >= Math.max(0, allDivs.length - 60); i--) {
    const div = allDivs[i] as HTMLElement;
    if (div.closest('nav') || div.closest('aside') || div.closest('[contenteditable="true"]')) continue;
    
    const cls = div.className || '';
    if (typeof cls === 'string' && (cls.includes('message') || cls.includes('response') || 
        cls.includes('content') || cls.includes('text') ||
        cls.includes('output') || cls.includes('answer'))) {
      const text = div.innerText?.trim() || '';
      if (text.length > 100) {
        if (i > bestIndex) {
          bestCandidate = text;
          bestIndex = i;
        }
      }
    }
  }
  
  return bestCandidate;
}

function getLatestResponse(): string | null {
  const text = getLatestResponseInternal();
  if (!text) return null;
  
  // Gemini'nin kod yürütme bloklarını yoksaymak için, son "📝 Genel Özet"i bul ve oradan sonrasını al
  const marker = "📝 Genel Özet";
  const lastIndex = text.lastIndexOf(marker);
  if (lastIndex !== -1) {
    return text.substring(lastIndex);
  }
  return text;
}

function isLoginPage(): boolean {
  const url = window.location.href;
  return url.includes('accounts.google.com') ||
    url.includes('/signin') ||
    !!document.querySelector('input[type="email"], input[type="password"]');
}

interface BaselineState extends ResponseBaseline {
  lastResponseElement: HTMLElement | null;
}

function captureResponseState(): BaselineState {
  const modelContainers = document.querySelectorAll(
    '[data-message-author-role="model"], ' +
    'message-content[data-message-author-role="model"], ' +
    '.model-response-text, ' +
    'model-message'
  );
  
  const lastElement = modelContainers.length > 0 ? modelContainers[modelContainers.length - 1] as HTMLElement : null;
  const lastText = getLatestResponse() ||
    (lastElement ? (lastElement.innerText?.trim() || lastElement.textContent?.trim() || '') : '');
  
  return {
    modelTurnCount: modelContainers.length,
    lastResponseText: lastText,
    lastResponseElement: lastElement
  };
}

function isStreamingActive(): boolean {
  // Streaming göstergesi kontrolü (genişletilmiş)
  const stopBtn = document.querySelector(
    '[aria-label*="Stop" i], [aria-label*="Durdur" i], [aria-label*="cancel" i], [aria-label*="yanıtı durdur" i], ' +
    'button[data-testid*="stop" i]'
  );
  if (stopBtn) {
    const rect = (stopBtn as HTMLElement).getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return true;
  }

  const matIcons = document.querySelectorAll('mat-icon');
  for (const icon of matIcons) {
    const text = icon.textContent?.toLowerCase() || '';
    if (text.includes('stop') || text.includes('cancel')) {
      const rect = (icon as HTMLElement).getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return true;
    }
  }

  // Loading spinner
  const spinners = document.querySelectorAll(
    '.loading-indicator, .typing-indicator, [role="progressbar"], [aria-busy="true"], ' +
    '.response-streaming, [data-is-streaming="true"], .streaming-response'
  );
  for (const spinner of spinners) {
    const rect = (spinner as HTMLElement).getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return true;
  }

  // Gemini animasyonlu nokta göstergesi
  const dotsList = document.querySelectorAll('.thinking-indicator, .dot-animation, .loading-dots');
  for (const dots of dotsList) {
    const rect = (dots as HTMLElement).getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return true;
  }

  return false;
}

/**
 * Yanıtın tamamlanmasını bekle.
 * Birden fazla sinyale dayanır: streaming durumu, DOM kararlılığı.
 */
async function waitForResponse(options: {
  baseline: BaselineState;
  timeoutMs: number;
  taskId: string;
  videoId: string;
}): Promise<{ completed: boolean; text: string; diagnostics?: any } | { timeout: true; partialText: string; diagnostics?: any }> {
  const { baseline, timeoutMs, taskId, videoId } = options;
  const startTime = Date.now();
  
  let generationStarted = false;
  let lastText = '';
  let lastChangeAt = Date.now();
  let stablePollCount = 0;
  let notStreamingPollCount = 0;
  
  // Observer setup
  const conversationArea = document.querySelector('.conversation-container, .chat-history, main') || document.body;
  const observer = new MutationObserver((mutations) => {
    let changed = false;
    for (const m of mutations) {
      if (m.type === 'childList' || m.type === 'characterData') {
        changed = true; break;
      }
    }
    if (changed) {
      const currentText = getLatestResponse() || '';
      if (currentText !== lastText) {
        lastChangeAt = Date.now();
      }
    }
  });
  
  observer.observe(conversationArea, { childList: true, subtree: true, characterData: true });

  const CHECK_INTERVAL = 2000;

  try {
    while (Date.now() - startTime < timeoutMs) {
      if (activeSkillTask?.taskId === taskId && activeSkillTask.cancelled) throw new Error('İşlem iptal edildi.');
      const streaming = isStreamingActive();
      const currentContent = getLatestResponse() || '';
      
      const modelContainers = document.querySelectorAll(
        '[data-message-author-role="model"], ' +
        'message-content[data-message-author-role="model"], ' +
        '.model-response-text, ' +
        'model-message'
      );
      
      const currentElement = modelContainers.length > 0 ? modelContainers[modelContainers.length - 1] as HTMLElement : null;
      
      if (!generationStarted) {
        if (modelContainers.length > baseline.modelTurnCount || currentElement !== baseline.lastResponseElement || (currentContent.length > 10 && currentContent !== baseline.lastResponseText)) {
          generationStarted = true;
          console.log('[ZYouTube Gemini] Generation started');
        }
      }

      if (currentContent !== lastText) {
        lastText = currentContent;
        lastChangeAt = Date.now();
        stablePollCount = 0;
      } else {
        stablePollCount++;
      }
      
      if (!streaming) {
        notStreamingPollCount++;
      } else {
        notStreamingPollCount = 0;
      }

      const elapsedMs = Date.now() - startTime;
      const stableForMs = Date.now() - lastChangeAt;
      const responseCharacters = currentContent.length;

      // Report progress to background
      chrome.runtime.sendMessage({
        type: 'GEMINI_PROGRESS',
        taskId,
        videoId,
        payload: {
          status: 'waiting_response',
          message: 'Gemini yanıt üretiyor…',
          elapsedMs,
          responseCharacters,
          streamingActive: streaming,
          stableForMs
        }
      }).catch(() => {});
      
      console.log(`[ZYouTube Gemini] Response progress { elapsedMs: ${elapsedMs}, responseCharacters: ${responseCharacters}, streamingActive: ${streaming}, stableForMs: ${stableForMs} }`);

      const decision = evaluateResponseSnapshot({
        baseline,
        currentText: currentContent,
        currentModelTurnCount: modelContainers.length,
        currentElementChanged: Boolean(
          currentElement && currentElement !== baseline.lastResponseElement
        ),
        streamingActive: streaming,
        stableForMs,
        stablePollCount,
        notStreamingPollCount,
        generationAlreadyStarted: generationStarted
      });
      generationStarted = decision.generationStarted;

      if (decision.completed) {
        console.log(`[ZYouTube Gemini] Response completed { elapsedMs: ${elapsedMs}, responseCharacters: ${responseCharacters}, stableForMs: ${stableForMs} }`);
        return {
          completed: true,
          text: currentContent,
          diagnostics: {
            generationStarted,
            stableForMs,
            stablePollCount,
            notStreamingPollCount,
            elapsedMs,
            responseCharacters
          }
        };
      }

      await new Promise(r => setTimeout(r, CHECK_INTERVAL));
    }

    // Timeout
    const elapsedMs = Date.now() - startTime;
    console.log(`[ZYouTube Gemini] Response timeout { elapsedMs: ${elapsedMs}, partialCharacters: ${lastText.length} }`);
    return {
      timeout: true,
      partialText: lastText,
      diagnostics: {
        generationStarted,
        stableForMs: Date.now() - lastChangeAt,
        stablePollCount,
        notStreamingPollCount,
        elapsedMs,
        responseCharacters: lastText.length
      }
    };
  } finally {
    observer.disconnect();
  }
}


let activeSkillTask: { taskId: string; cancelled: boolean; submitted: boolean } | null = null;

function visible(el: HTMLElement): boolean {
  return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
}

async function ensureSkill(input: HTMLElement, name: string, prompt: string): Promise<HTMLElement> {
  if (selectedSkill(input, name) && (!draftText(input) || samePrompt(draftText(input), prompt))) return input;
  if (draftText(input)) throw new Error('Gemini mesaj alanında farklı veya eksik bir taslak var. Taslağı kontrol edip temizleyin; mevcut metne dokunulmadı.');
  await chrome.runtime.sendMessage({ type: 'ACTIVATE_CURRENT_TAB' }).catch(() => {});
  await new Promise(r => setTimeout(r, 300));
  if (input.querySelector('[data-at-mention-chip="true"]')) throw new Error('Farklı bir Skill seçili. Lütfen @' + name + ' seçin.');
  caretAtEnd(input);
  // Real editor input triggers Gemini's mention picker; never forge an internal chip.
  document.execCommand('insertText', false, '@');
  await new Promise(r => setTimeout(r, 400));
  document.execCommand('insertText', false, name);
  for (let i = 0; i < 30; i++) {
    if (activeSkillTask?.cancelled) throw new Error('İşlem iptal edildi.');
    const current = findPromptInput() || input;
    if (selectedSkill(current, name)) return current;
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(
      '[role="option"], [role="menuitem"], mat-option, [data-test-id*="mention" i] button, [data-testid*="mention" i] button'
    ));
    const option = candidates.find(el => visible(el) && (
      (el.textContent || '').trim().normalize('NFC').toLocaleLowerCase('tr-TR') === name.normalize('NFC').toLocaleLowerCase('tr-TR') ||
      (el.getAttribute('aria-label') || '').trim().toLocaleLowerCase() === name.toLocaleLowerCase() ||
      Array.from(el.querySelectorAll('span')).some(span => span.textContent?.trim().toLocaleLowerCase() === name.toLocaleLowerCase())
    ));
    if (option) option.click();
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error('Skill doğrulanamadı. Açık Gemini sekmesinde @' + name + ' seçip tekrar deneyin.');
}

// Mesaj dinleyici
declare global {
  interface Window {
    __ZYOUTUBE_GEMINI_AUTOMATION_LOADED__?: boolean;
  }
}

if (!window.__ZYOUTUBE_GEMINI_AUTOMATION_LOADED__) {
  window.__ZYOUTUBE_GEMINI_AUTOMATION_LOADED__ = true;
  registerGeminiMessageListener();
}

function registerGeminiMessageListener() {
  chrome.runtime.onMessage.addListener((message: GemAutomationRequest | any, sender, sendResponse) => {
    if (message.type === 'GEM_AUTOMATION_PING') {
      sendResponse({ success: true, version: 4 });
      return true;
    }
  if (message.type === 'GEM_CANCEL' && sender.id === chrome.runtime.id) {
    const currentTask = activeSkillTask;
    if (currentTask && currentTask.taskId === message.taskId) {
      currentTask.cancelled = true;
      if (currentTask.submitted) {
        const stop = Array.from(document.querySelectorAll<HTMLElement>('button[aria-label*="Stop" i], button[aria-label*="Durdur" i], button[data-testid*="stop" i]')).find(visible);
        stop?.click();
      }
    }
    sendResponse({ success: true });
    return true;
  }
  if (message.type !== 'GEM_AUTOMATE') return;

  // Güvenlik: Yalnızca eklentinin kendi mesajlarını kabul et
  if (!sender.id || sender.id !== chrome.runtime.id) return;

  // Doğrulama
  if (!message.taskId || !message.videoId || !message.prompt) {
    sendResponse({ success: false, error: 'Eksik parametreler.' });
    return;
  }

  if (message.prompt.length > (message.maxPromptLength || 1000000)) {
    sendResponse({ success: false, error: 'Prompt çok uzun.' });
    return;
  }

  // Login sayfası mı?
  if (isLoginPage()) {
    sendResponse({ success: false, needsLogin: true, error: 'Google oturumu gerekli.' });
    return;
  }

  if (activeSkillTask) { sendResponse({ success: false, error: 'Gemini sekmesinde başka bir görev çalışıyor.' }); return; }
  activeSkillTask = { taskId: message.taskId, cancelled: false, submitted: false };
  // Asenkron otomasyon
  (async () => {
    try {
      // Prompt alanını 10 saniye boyunca bekle, gerekirse Gem onay butonuna tıkla
      let input: HTMLElement | null = null;
      for (let i = 0; i < 20; i++) {
        if (activeSkillTask?.cancelled) throw new Error('İşlem iptal edildi.');
        input = findPromptInput();
        if (input) break;
        await new Promise(r => setTimeout(r, 500));
      }

      if (!input) {
        sendResponse({ success: false, error: 'Prompt giriş alanı bulunamadı.' });
        return;
      }

      if (isStreamingActive()) throw new Error('Gemini yanıt üretiyor; mevcut sohbet korunuyor.');
      const skillName = String(message.skillName || 'youtube-özet').replace(/^@/, '').normalize('NFC');
      input = await ensureSkill(input, skillName, message.prompt);
      if (activeSkillTask?.cancelled) throw new Error('İşlem iptal edildi.');
      const baseline = captureResponseState();
      // Foreground activation BEFORE insertion, even for an already-selected chip.
      await chrome.runtime.sendMessage({ type: 'ACTIVATE_CURRENT_TAB' }).catch(() => {});
      await new Promise(r => setTimeout(r, 350));
      input = findPromptInput();
      if (!input || !selectedSkill(input, skillName)) throw new Error('Gemini Skill seçimi kayboldu; mesaj gönderilmedi.');
      if (activeSkillTask?.cancelled) throw new Error('İşlem iptal edildi.');
      const inserted = await insertPrompt(input, message.prompt, skillName, findPromptInput, () => Boolean(activeSkillTask?.cancelled));
      input = findPromptInput();
      if (!inserted || !input || !selectedSkill(input, skillName) || !samePrompt(draftText(input), message.prompt)) {
        const actualLength = input ? draftText(input).length : 0;
        sendResponse({ success: false, error: 'Gemini metni doğrulanamadı (beklenen: ' + message.prompt.length + ', editörde: ' + actualLength + ' karakter). @' + skillName + ' seçimini ve taslağı kontrol edin. Eksik veya yinelenen mesaj gönderilmedi.' });
        return;
      }

      if (activeSkillTask?.cancelled) throw new Error('İşlem iptal edildi.');
      if (!selectedSkill(input, skillName)) throw new Error('Skill seçimi kayboldu; mesaj gönderilmedi.');
      // Gönder butonunu bul ve tıkla
      await new Promise(r => setTimeout(r, 300));
      let sendBtn = findSendButton();
      for (let i = 0; i < 40 && (!sendBtn || sendBtn.hasAttribute('disabled') || sendBtn.getAttribute('aria-disabled') === 'true'); i++) {
        if (activeSkillTask?.cancelled) throw new Error('İşlem iptal edildi.');
        await new Promise(r => setTimeout(r, 200));
        sendBtn = findSendButton();
      }
      if (sendBtn) {
        // Disabled kontrolü
        if (sendBtn.hasAttribute('disabled')) {
          // Buton henüz aktif değilse kısa bekle
          await new Promise(r => setTimeout(r, 1000));
        }
        if (activeSkillTask?.cancelled || sendBtn.hasAttribute('disabled') || sendBtn.getAttribute('aria-disabled') === 'true') throw new Error('Gönderme düğmesi hazır değil.');
        const currentInput = findPromptInput();
        if (!currentInput || !selectedSkill(currentInput, skillName) || !samePrompt(draftText(currentInput), message.prompt)) throw new Error('Mesaj gönderilmeden önce değişti.');
        if (activeSkillTask) activeSkillTask.submitted = true;
        sendBtn.click();
        // Confirm Gemini accepted the submission rather than silently waiting on an unchanged draft.
        let acknowledged = false;
        for (let i = 0; i < 40; i++) {
          if (activeSkillTask?.cancelled) throw new Error('İşlem iptal edildi.');
          const editor = findPromptInput();
          const current = captureResponseState();
          if (isStreamingActive() || current.modelTurnCount > baseline.modelTurnCount ||
              (editor && !draftText(editor))) {
            acknowledged = true;
            break;
          }
          await new Promise(r => setTimeout(r, 250));
        }
        if (!acknowledged) throw new Error('Gemini gönderme düğmesine basıldı ancak mesajın kabul edildiği doğrulanamadı. Yinelenen gönderim önlendi.');
      } else {
        throw new Error('Gemini mesaj gönderme düğmesi bulunamadı.');
      }

      // Yanıt bekle
      const response = await waitForResponse({
        baseline,
        timeoutMs: message.timeoutMs || 600000,
        taskId: message.taskId,
        videoId: message.videoId
      });
      
      if ('completed' in response && response.completed) {
        sendResponse({ success: true, completed: true, text: response.text, diagnostics: response.diagnostics });
      } else if ('timeout' in response && response.timeout) {
        sendResponse({ success: false, completed: false, partialText: response.partialText, error: 'Gemini yanıtı belirtilen sürede tamamlanmadı.', diagnostics: response.diagnostics });
      } else {
        sendResponse({ success: false, error: 'Bilinmeyen yanıt hatası.' });
      }
    } catch (e: any) {
      sendResponse({ success: false, error: e.message || 'Otomasyon hatası.' });
    } finally {
      if (activeSkillTask?.taskId === message.taskId) activeSkillTask = null;
    }
  })();

  return true; // Async response
  });
}

console.log('[ZYouTube] Gemini content script loaded.');
