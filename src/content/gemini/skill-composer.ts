const normalizedName = (name: string) => name.trim().replace(/^@/, '').normalize('NFC').toLocaleLowerCase('tr-TR');

export function selectedSkill(input: HTMLElement, name: string): boolean {
  const chips = Array.from(input.querySelectorAll('[data-at-mention-chip="true"]'));
  return chips.length === 1 && normalizedName(chips[0].getAttribute('data-doc-chip-title') || '') === normalizedName(name);
}

// Recover the textual content of Quill's rich editor, not the rendered bullet icons.
export function draftText(input: HTMLElement): string {
  const copy = input.cloneNode(true) as HTMLElement;
  for (const chip of copy.querySelectorAll('.inline-chip')) {
    if (chip.querySelector('[data-at-mention-chip="true"]')) chip.remove();
    else {
      const raw = chip.getAttribute('data-chip-raw-text');
      if (raw) chip.replaceWith(raw);
    }
  }
  copy.querySelectorAll('[data-at-mention-chip="true"], .ql-ui, [data-ql-ui]').forEach(el => el.remove());
  // Preserve full URL when Gemini linkifies a URL into a shortened display label.
  for (const a of copy.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href) && a.textContent?.trim().match(/^(?:https?:\/\/|www\.)/i)) a.replaceWith(href);
  }
  copy.querySelectorAll('br').forEach(el => el.replaceWith('\n'));
  copy.querySelectorAll('p, div, li, h1, h2, h3, h4, h5, h6, blockquote').forEach(el => el.append('\n'));
  return (copy.textContent || '').replace(/[\u200b\ufeff]/g, '').replace(/\u00a0/g, ' ').trim();
}

// Rich paste may transform Markdown bullets, heading syntax and bold markers.
// Normalize only recognized formatting; do not accept substring/length-only matches.
function canonical(value: string): string {
  return value.normalize('NFC')
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+•◦▪]\s+/gm, '')
    .replace(/^\s*\d{1,3}[.)]\s+/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/\s/gu, '');
}

export function samePrompt(actual: string, expected: string): boolean {
  const normalized = canonical(expected);
  return normalized.length > 0 && canonical(actual) === normalized;
}

export function caretAtEnd(input: HTMLElement): void {
  input.focus();
  const range = input.ownerDocument.createRange();
  const last = input.lastElementChild;
  const block = last && last.matches('p, div') && last.getAttribute('contenteditable') !== 'false' ? last : input;
  range.selectNodeContents(block);
  range.collapse(false);
  const selection = input.ownerDocument.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

export function findComposerSendButton(input: HTMLElement): HTMLButtonElement | null {
  const scope = input.closest('.text-input-field, fieldset.input-area-fieldset, input-area-v2, .input-area');
  if (!scope) return null;
  const candidates = Array.from(scope.querySelectorAll<HTMLButtonElement>(
    'button[aria-label="Mesaj gönder"], button[aria-label="Gönder"], button[aria-label="Send message" i], button[aria-label="Send" i], [data-test-id="send-button-container"] button, .send-button button, button[data-test-id="send-button"], button[data-testid="send-button"]'
  ));
  return candidates.find(button => button.isConnected && !button.disabled && button.getAttribute('aria-disabled') !== 'true' && button.getClientRects().length > 0) || null;
}

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export async function waitForPrompt(
  locate: () => HTMLElement | null, prompt: string, name: string, cancelled: () => boolean, checks = 16
): Promise<boolean> {
  for (let i = 0; i < checks; i++) {
    if (cancelled()) return false;
    const el = locate();
    if (el && selectedSkill(el, name) && samePrompt(draftText(el), prompt)) return true;
    await pause(250);
  }
  return false;
}

export async function insertPrompt(
  input: HTMLElement, prompt: string, name: string,
  locate: () => HTMLElement | null, cancelled: () => boolean
): Promise<boolean> {
  const current = () => locate() || (input.isConnected ? input : null);
  const ready = () => {
    const el = current();
    return el && !cancelled() && selectedSkill(el, name) && !draftText(el) ? el : null;
  };
  // Retry the same task without appending a duplicate if its full draft remains.
  if (selectedSkill(input, name) && samePrompt(draftText(input), prompt)) return !cancelled();
  let el = ready();
  if (!el) return false;
  caretAtEnd(el);
  // Prefer native plain text insertion over rich paste.
  try { el.ownerDocument.execCommand('insertText', false, ' ' + prompt); } catch { /* try paste only if empty */ }
  if (await waitForPrompt(current, prompt, name, cancelled, 12)) return true;
  el = ready();
  if (!el) return false;
  caretAtEnd(el);
  try {
    const data = new DataTransfer();
    data.setData('text/plain', ' ' + prompt);
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  } catch { /* preserve existing draft */ }
  return waitForPrompt(current, prompt, name, cancelled, 24);
}
