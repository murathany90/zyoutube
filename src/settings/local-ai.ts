import { probeLocal, type Availability } from '../ai/local/chrome-api';
export interface LocalAIStatus {
  isSupported: boolean;
  isReady: boolean;
  needsDownload: boolean;
  capabilities: Record<string,Availability>;
}
export class LocalAIChecker {
  static async checkStatus(): Promise<LocalAIStatus> {
    const capabilities=await probeLocal();
    const summary=capabilities.Summarizer;
    return {isSupported:['available','downloadable','downloading'].includes(summary),isReady:summary==='available',needsDownload:summary==='downloadable'||summary==='downloading',capabilities};
  }
}
