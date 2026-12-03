// Chrome document APIs: never run inference in the MV3 service worker.
export type Availability = 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'missing' | 'error';
export type Monitor = (message: string) => void;
export interface LocalSession {
  destroy(): void;
  summarize?(text: string, options?: {signal?: AbortSignal}): Promise<string>;
  translate?(text: string, options?: {signal?: AbortSignal}): Promise<string>;
  prompt?(text: string, options?: {signal?: AbortSignal}): Promise<string>;
  detect?(text: string): Promise<Array<{detectedLanguage: string; confidence: number}>>;
  proofread?(text: string): Promise<{correctedInput: string}>;
  measureInputUsage?(text: string): Promise<number>;
  inputQuota?: number;
  measureContextUsage?(text: string): Promise<number>;
  contextWindow?: number;
  contextUsage?: number;
}
export interface LocalAPI {
  availability(options?: Record<string, unknown>): Promise<string>;
  create(options?: Record<string, unknown>): Promise<LocalSession>;
}
export function api(name: string): LocalAPI | undefined {
  return (globalThis as unknown as Record<string, LocalAPI | undefined>)[name];
}
export const summaryOptions = (length: 'short'|'standard'|'detailed' = 'standard') => ({
  type: 'key-points', format: 'markdown',
  length: length === 'standard' ? 'medium' : length === 'detailed' ? 'long' : 'short',
  expectedInputLanguages: ['en'], outputLanguage: 'en'
});
export const promptOptions = {
  expectedInputs: [{type: 'text', languages: ['en']}],
  expectedOutputs: [{type: 'text', languages: ['en']}]
};
export const translationOptions = (sourceLanguage: string, targetLanguage: string) => ({sourceLanguage, targetLanguage});
export async function availability(name: string, options?: Record<string, unknown>): Promise<Availability> {
  const target = api(name);
  if (!target?.availability) return 'missing';
  try {
    const state = await target.availability(options);
    return ['available','downloadable','downloading','unavailable'].includes(state) ? state as Availability : 'error';
  } catch { return 'error'; }
}
export async function createLocal(name: string, options: Record<string, unknown>, signal: AbortSignal, progress: Monitor): Promise<LocalSession> {
  signal.throwIfAborted();
  const target = api(name);
  if (!target?.create) throw new Error(name + ' bu Chrome bağlamında bulunamadı.');
  const session = await target.create({...options, signal, monitor(m: EventTarget) {
    m.addEventListener('downloadprogress', (event: Event) => {
      const loaded = (event as Event & {loaded: number}).loaded;
      if (Number.isFinite(loaded)) progress(name + ' indirme: %' + Math.round(loaded * 100));
    });
  }});
  if (signal.aborted) { session.destroy(); signal.throwIfAborted(); }
  return session;
}
export async function probeLocal() {
  const entries = await Promise.all([
    ['Summarizer', summaryOptions()], ['LanguageModel', promptOptions],
    ['Translator EN → TR', translationOptions('en','tr')],
    ['Translator TR → EN', translationOptions('tr','en')],
    ['LanguageDetector', {}], ['Proofreader', {expectedInputLanguages: ['en']}]
  ].map(async ([label, options]) => {
    const name = String(label).startsWith('Translator') ? 'Translator' : String(label);
    return [String(label), await availability(name, options as Record<string, unknown>)] as const;
  }));
  return Object.fromEntries(entries);
}
