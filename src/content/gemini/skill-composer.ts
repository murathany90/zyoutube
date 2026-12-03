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
type DraftRecord = { name:string; prompt:string; observed:string };
let ownedDraft: DraftRecord | null = null;

// Ownership is limited to this document and the exact observed draft. Never infer
// ownership just because a user's text happens to start like our prompt.
export function canResumeDraft(input:HTMLElement,name:string,prompt:string):boolean {
  return !!ownedDraft && ownedDraft.name===name && ownedDraft.prompt===prompt &&
    ownedDraft.observed===draftText(input) && selectedSkill(input,name);
}
export function forgetDraft(){ownedDraft=null;}

// Map the editor's normalized prefix back to a character boundary in the source.
export function prefixOffset(actual:string,expected:string):number {
  const prefix=canonical(actual), full=canonical(expected);
  if(!prefix) return 0;
  if(!full.startsWith(prefix)) return -1;
  if(prefix===full) return expected.length;
  let lo=0,hi=expected.length;
  while(lo<hi){const mid=Math.floor((lo+hi)/2);if(canonical(expected.slice(0,mid)).length<prefix.length)lo=mid+1;else hi=mid;}
  return canonical(expected.slice(0,lo))===prefix?lo:-1;
}

export async function waitForPrompt(locate:()=>HTMLElement|null,prompt:string,name:string,cancelled:()=>boolean,checks=16):Promise<boolean>{
  for(let i=0;i<checks;i++){if(cancelled())return false;const el=locate();if(el&&selectedSkill(el,name)&&samePrompt(draftText(el),prompt))return true;await pause(100);}
  return false;
}

export async function insertPrompt(input:HTMLElement,prompt:string,name:string,locate:()=>HTMLElement|null,cancelled:()=>boolean,onProgress?:(actual:number,total:number)=>void):Promise<boolean>{
  if(!selectedSkill(input,name)||cancelled())return false;
  const current=()=>locate()||(input.isConnected?input:null);
  let actual=draftText(input);
  if(samePrompt(actual,prompt))return !cancelled();
  if(actual&&!canResumeDraft(input,name,prompt))return false;
  ownedDraft={name,prompt,observed:actual};
  let offset=prefixOffset(actual,prompt);
  if(offset<0)return false;
  let stalled=0;
  while(offset<prompt.length){
    if(cancelled())return false;
    const el=current();
    if(!el||!selectedSkill(el,name)||draftText(el)!==ownedDraft?.observed)return false;
    // Start with clipboard event (Quill handles multiline paste); if truncated,
    // resume at the verified prefix, using bounded plain text chunks.
    const end=offset===0&&stalled===0?prompt.length:Math.min(prompt.length,offset+2048);
    let part=prompt.slice(offset,end);
    if(/[\uD800-\uDBFF]$/.test(part)&&end<prompt.length)part=part.slice(0,-1);
    caretAtEnd(el);
    try{
      if(stalled===0&&offset===0){
        const data=new DataTransfer();data.setData('text/plain',' '+part);
        el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));
      }else el.ownerDocument.execCommand('insertText',false,(offset===0?' ':'')+part);
    }catch{/* verify editor state; retry safely */}
    let next=current(), observed=next?draftText(next):'';
    for(let i=0;i<8;i++){
      if(cancelled())return false;
      await pause(90);
      next=current();
      if(!next||!selectedSkill(next,name))return false;
      const updated=draftText(next);
      if(updated===observed&&updated!==actual)break;
      observed=updated;
    }
    if(!next||!selectedSkill(next,name))return false;
    const newOffset=prefixOffset(observed,prompt);
    if(newOffset<offset || newOffset<0){forgetDraft();return false;}
    ownedDraft={name,prompt,observed};
    onProgress?.(newOffset,prompt.length);
    if(newOffset===offset){
      if(++stalled>=3)return false;
    }else stalled=0;
    offset=newOffset;actual=observed;
  }
  const final=current();
  return !!final&&!cancelled()&&selectedSkill(final,name)&&samePrompt(draftText(final),prompt);
}
