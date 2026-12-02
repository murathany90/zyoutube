// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { draftText, selectedSkill, samePrompt, caretAtEnd, findComposerSendButton, insertPrompt } from './skill-composer';

const fixture = () => {
  const el = document.createElement('div');
  el.contentEditable = 'true';
  el.innerHTML = '<p><span class="inline-chip"><span contenteditable="false"><span data-at-mention-chip="true" data-doc-chip-title="youtube-özet">youtube-özet</span></span></span> </p>';
  document.body.append(el);
  return el;
};
describe('Gemini Skill composer', () => {
  it('recognizes the new Unicode Skill and rejects plain text and legacy name', () => {
    const el = fixture();
    expect(selectedSkill(el, '@youtube-o\u0308zet')).toBe(true);
    expect(selectedSkill(el, 'sesleyazma')).toBe(false);
    expect(selectedSkill(document.createElement('div'), 'youtube-özet')).toBe(false);
    expect(draftText(el)).toBe('');
    el.remove();
  });
  it('verifies multiline Quill content without counting the chip', () => {
    const el = fixture();
    el.firstElementChild?.append('İlk satır');
    const second = document.createElement('p');
    second.textContent = 'İkinci satır';
    el.append(second);
    expect(samePrompt(draftText(el), 'İlk satır\nİkinci satır')).toBe(true);
    expect(samePrompt(draftText(el), 'İlk satır\nİkinci satır\nEksik')).toBe(false);
    expect(samePrompt(draftText(el), 'İlk satır')).toBe(false);
    el.remove();
  });
  it('accepts Gemini rich list and bold conversion without losing transcript content', () => {
    const el = fixture();
    el.firstElementChild?.append('Aşağıdaki YouTube videosunu özetle.');
    const rest = document.createElement('div');
    rest.innerHTML = '<p>## Video Bilgileri</p><ol><li data-list="bullet"><span class="ql-ui" contenteditable="false"></span>Başlık: Test</li><li data-list="bullet">URL: <a href="https://www.youtube.com/watch?v=abc">https://www.youtube.com/watch?v=abc</a></li></ol><ol><li data-list="ordered"><strong>Genel Özet</strong>: Açıkla.</li></ol><p>[00:00] İlk cümle.</p><p>[00:01] Son cümle.</p>';
    el.append(rest);
    const expected = 'Aşağıdaki YouTube videosunu özetle.\n\n## Video Bilgileri\n- Başlık: Test\n- URL: https://www.youtube.com/watch?v=abc\n1. **Genel Özet**: Açıkla.\n[00:00] İlk cümle.\n[00:01] Son cümle.';
    expect(samePrompt(draftText(el), expected)).toBe(true);
    expect(samePrompt(draftText(el), expected.replace('Son cümle.', 'Farklı cümle.'))).toBe(false);
    expect(samePrompt(draftText(el), expected + '\n[00:02] Eksik')).toBe(false);
    el.remove();
  });
  it('reuses an already verified draft instead of inserting a duplicate', async () => {
    const el = fixture();
    el.firstElementChild?.append('Mevcut tam transkript');
    expect(await insertPrompt(el, 'Mevcut tam transkript', 'youtube-özet', () => el, () => false)).toBe(true);
    expect(draftText(el)).toBe('Mevcut tam transkript');
    el.remove();
  });
  it('chooses only the enabled send button in the same composer', () => {
    const el = fixture();
    const wrapper = document.createElement('div');
    wrapper.className = 'text-input-field';
    wrapper.append(el);
    const button = document.createElement('button');
    button.setAttribute('aria-label', 'Mesaj gönder');
    Object.defineProperty(button, 'getClientRects', { value: () => [{width:32,height:32}] });
    wrapper.append(button);
    document.body.append(wrapper);
    expect(findComposerSendButton(el)).toBe(button);
    button.setAttribute('aria-disabled', 'true');
    expect(findComposerSendButton(el)).toBeNull();
    wrapper.remove();
  });
  it('places the caret after, not inside, the immutable chip', () => {
    const el = fixture();
    caretAtEnd(el);
    const selection = document.getSelection();
    expect(selection?.anchorNode).toBe(el.firstElementChild);
    expect(selection?.anchorOffset).toBe(el.firstElementChild?.childNodes.length);
    el.remove();
  });
});
