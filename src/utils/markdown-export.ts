import type {SummaryResult} from '../ai/types';
import type {TranscriptSegment} from '../transcript/types';
import {GemPromptBuilder} from '../gem/prompt-builder';
export type ExportKind='transkript'|'ozet'|'ai_prompt'|'tam_icerik';
export interface ExportData {
 videoId:string; title:string; url:string; channelName?:string; durationMs?:number;
 languageCode?:string; sourceType?:string; quality?:string; segments:TranscriptSegment[];
 summary?:SummaryResult; length:'short'|'standard'|'detailed'; outputLanguage:'tr'|'en'|'tr-en'; customInstructions?:string;
}
export function summaryMarkdown(result:SummaryResult):string {
 const lines:string[]=['# Video özeti'];
 for(const lang of ['tr','en'] as const){
  if(result.summary[lang])lines.push('## '+(lang==='tr'?'Türkçe':'English'),result.summary[lang]!);
  for(const s of result.sections||[])if(s.summary[lang])lines.push('### '+(s.title[lang]||s.title.tr||s.title.en||'Bölüm')+(s.startTimeMs!=null?' ['+GemPromptBuilder.formatTime(s.startTimeMs)+']':''),s.summary[lang]!);
  for(const k of result.keyIdeas||[])if(k.description[lang])lines.push('- '+(k.title[lang]||k.title.tr||k.title.en||'')+(k.startTimeMs!=null?' ['+GemPromptBuilder.formatTime(k.startTimeMs)+']':'')+': '+k.description[lang]);
  for(const t of result.importantTerms||[])if(t.explanation[lang])lines.push('- '+t.term+': '+t.explanation[lang]);
  for(const item of result.actionItems||[])if(item[lang])lines.push('- '+item[lang]);
 }
 for(const w of result.warnings||[])lines.push('> '+[w.tr,w.en].filter(Boolean).join(' / '));
 return lines.join('\n\n');
}
export function buildMarkdown(kind:ExportKind,d:ExportData):string{
 const meta=['# '+d.title,'- Video ID: '+d.videoId,'- URL: '+d.url,'- Kanal: '+(d.channelName||'Bilinmiyor'),'- Süre: '+(d.durationMs!=null?GemPromptBuilder.formatTime(d.durationMs):'Bilinmiyor'),'- Transkript dili: '+(d.languageCode||'unknown'),'- Kaynak: '+(d.sourceType||'unknown'),'- Kalite: '+(d.quality||'Bilinmiyor'),'- Segment: '+d.segments.length,'- Dışa aktarma: '+new Date().toISOString()].join('\n');
 const transcript=d.segments.map(s=>'['+GemPromptBuilder.formatTime(s.startTimeMs)+'] '+(s.cleanText||s.text)+(s.secondaryText?'\n  '+s.secondaryText:'')).join('\n');
 const prompt=()=>GemPromptBuilder.buildPrompt(d.segments,{videoTitle:d.title,videoUrl:d.url,channelName:d.channelName,languageCode:d.languageCode||'unknown',sourceType:d.sourceType||'unknown',durationMs:d.durationMs,summaryLength:d.length,outputLanguage:d.outputLanguage,customInstructions:d.customInstructions});
 if(kind==='ozet'){if(!d.summary)throw new Error('Henüz özet yok.');return meta+'\n\n'+summaryMarkdown(d.summary);}
 if(!d.segments.length)throw new Error('Transkript bulunamadı.');
 if(kind==='transkript')return meta+'\n\n## Transkript\n\n'+transcript;
 return meta+'\n\n'+prompt()+(kind==='tam_icerik'&&d.summary?'\n\n---\n\n'+summaryMarkdown(d.summary):'');
}
export function downloadText(filename:string,text:string,mime='text/markdown'){
 const blob=new Blob([text],{type:mime+';charset=utf-8'});const url=URL.createObjectURL(blob);
 const a=document.createElement('a');a.href=url;a.download=filename.replace(/[^\p{L}\p{N}_.-]/gu,'_');document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
