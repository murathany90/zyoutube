// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { draftText, selectedSkill, samePrompt, caretAtEnd } from './skill-composer';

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
  it('places the caret after, not inside, the immutable chip', () => {
    const el = fixture();
    caretAtEnd(el);
    const selection = document.getSelection();
    expect(selection?.anchorNode).toBe(el.firstElementChild);
    expect(selection?.anchorOffset).toBe(el.firstElementChild?.childNodes.length);
    el.remove();
  });
});
