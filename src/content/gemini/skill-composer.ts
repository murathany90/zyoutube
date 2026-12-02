const normalizedName = (name: string) => name.trim().replace(/^@/, '').normalize('NFC').toLocaleLowerCase('tr-TR');

export function selectedSkill(input: HTMLElement, name: string): boolean {
  return Array.from(input.querySelectorAll('[data-at-mention-chip="true"]')).some(
    chip => normalizedName(chip.getAttribute('data-doc-chip-title') || '') === normalizedName(name)
  );
}

// Quill uses individual paragraphs and inserts invisible characters around chips.
// Do not count the selected Skill label as part of the user prompt.
export function draftText(input: HTMLElement): string {
  const copy = input.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.inline-chip, [data-at-mention-chip="true"]').forEach(el => el.remove());
  copy.querySelectorAll('br').forEach(el => el.replaceWith('\n'));
  copy.querySelectorAll('p, div, li').forEach(el => el.append('\n'));
  return (copy.textContent || '').replace(/[\u200b\ufeff]/g, '').replace(/\u00a0/g, ' ').trim();
}

export function samePrompt(actual: string, expected: string): boolean {
  const compact = (value: string) => value.normalize('NFC').replace(/[\s\u200b\ufeff]/gu, '');
  return compact(expected).length > 0 && compact(actual) === compact(expected);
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

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// Try each editor insertion mechanism only if the editor remains empty.
// Never append a second copy after a partial insertion or replace a Skill chip.
export async function insertPrompt(
  input: HTMLElement, prompt: string, name: string,
  locate: () => HTMLElement | null, cancelled: () => boolean
): Promise<boolean> {
  const current = () => locate() || (input.isConnected ? input : null);
  const ready = () => {
    const el = current();
    return el && !cancelled() && selectedSkill(el, name) && !draftText(el) ? el : null;
  };
  let el = ready();
  if (!el) return false;
  caretAtEnd(el);
  try {
    const data = new DataTransfer();
    data.setData('text/plain', ' ' + prompt);
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  } catch { /* Try native editing below, if still empty. */ }
  await pause(500);
  el = current();
  if (el && selectedSkill(el, name) && samePrompt(draftText(el), prompt)) return !cancelled();
  el = ready();
  if (!el) return false;
  caretAtEnd(el);
  try { el.ownerDocument.execCommand('insertText', false, ' ' + prompt); } catch { /* No unsafe DOM replacement. */ }
  await pause(500);
  el = current();
  return Boolean(el && !cancelled() && selectedSkill(el, name) && samePrompt(draftText(el), prompt));
}
