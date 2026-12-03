import './style.css';
import { availability, createLocal, probeLocal, summaryOptions, promptOptions, translationOptions } from '../ai/local/chrome-api';
import { runLocalSummary, LOCAL_DEFAULTS, type LocalPreferences } from '../ai/local/local-summary';
import type { SummaryRequest } from '../ai/types';

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = el('status'), output = el('output'), bar = el<HTMLProgressElement>('progress');
const startBtn = el<HTMLButtonElement>('start'), cancelBtn = el<HTMLButtonElement>('cancel'), backBtn = el<HTMLButtonElement>('back');
const taskId = new URLSearchParams(location.search).get('task');
let request: SummaryRequest | undefined;
let sourceTab: number | undefined;
let controller: AbortController | null = null;
let terminal = false;
const send = (type:string, data:Record<string,unknown> = {}) => chrome.runtime.sendMessage({type,taskId,...data});
function update(message:string, progress?:number) {
  status.textContent = message;
  if(progress !== undefined) bar.value = progress;
  if(taskId && !terminal) void send('LOCAL_SUMMARY_PROGRESS',{message,progress}).catch(()=>{});
}
async function refresh() {
  const models = el('models');
  const values = await probeLocal();
  models.replaceChildren();
  for (const [label,value] of Object.entries(values)) {
    const row = document.createElement('div'); row.className='model';
    const title = document.createElement('span'); title.textContent=label;
    const state = document.createElement('span'); state.textContent=value;
    state.style.color=value==='available'?'#16803c':value==='downloadable'||value==='downloading'?'#ca8a04':'#64748b';
    row.append(title,state);
    if(value==='downloadable'||value==='downloading') {
      const btn=document.createElement('button'); btn.textContent='Hazırla / indir';
      btn.onclick=()=>void prepare(label,btn); row.append(btn);
    }
    models.append(row);
  }
}
function spec(label:string): [string,Record<string,unknown>] {
  if(label==='Summarizer') return ['Summarizer',summaryOptions()];
  if(label==='LanguageModel') return ['LanguageModel',promptOptions];
  if(label==='Translator EN → TR') return ['Translator',translationOptions('en','tr')];
  if(label==='Translator TR → EN') return ['Translator',translationOptions('tr','en')];
  if(label==='Proofreader') return ['Proofreader',{expectedInputLanguages:['en']}];
  return ['LanguageDetector',{}];
}
async function prepare(label:string,btn:HTMLButtonElement) {
  if(controller) return;
  const ctrl=new AbortController(); controller=ctrl; btn.disabled=true; cancelBtn.hidden=false;
  try {
    const [name,opts]=spec(label);
    const s=await createLocal(name,opts,ctrl.signal,m=>update(m)); s.destroy();
    update(label+' hazır.');
  } catch(e) {update((e as Error).message||'Model hazırlanamadı.');}
  finally {controller=null; cancelBtn.hidden=!request||terminal; btn.disabled=false; await refresh();}
}
async function run() {
  if(!request||controller||terminal) return;
  const ctrl=new AbortController(); controller=ctrl; startBtn.disabled=true; cancelBtn.hidden=false;
  try {
    const prefs = {...LOCAL_DEFAULTS,...(await chrome.storage.local.get('localAiPreferences')).localAiPreferences} as LocalPreferences;
    const result=await runLocalSummary(request,ctrl.signal,update,prefs);
    ctrl.signal.throwIfAborted();
    const ack=await send('LOCAL_SUMMARY_COMPLETED',{result});
    if(!ack?.success) throw new Error('Görev artık aktif değil veya sonuç teslim edilemedi.');
    terminal=true; output.textContent=[result.summary.tr,result.summary.en].filter(Boolean).join('\n\n');
    update('Özet tamamlandı; YouTube paneline aktarıldı.',100);
    backBtn.hidden=false; startBtn.hidden=true;
  } catch(e) {
    const err=e as Error;
    const msg=ctrl.signal.aborted?'Yerel işlem iptal edildi.':err.message||'Yerel AI işlemi başarısız.';
    const activation=!ctrl.signal.aborted && (err.name==='NotAllowedError'||/activation|user gesture|user interaction/i.test(msg));
    if(activation) {update('Model indirmesi için kullanıcı etkileşimi gerekli. Aşağıdaki modelleri hazırlayın ve yeniden başlatın.');}
    else {
      terminal=true;
      await send('LOCAL_SUMMARY_FAILED',{error:{code:ctrl.signal.aborted?'REQUEST_CANCELLED':'UNKNOWN_ERROR',userMessage:msg,retryable:!ctrl.signal.aborted}}).catch(()=>{});
      update(msg); backBtn.hidden=false; startBtn.hidden=true;
    }
  } finally {controller=null;startBtn.disabled=false;cancelBtn.hidden=terminal;void refresh();}
}
cancelBtn.onclick=()=>{if(controller) controller.abort();else if(taskId&&!terminal){terminal=true;void send('LOCAL_SUMMARY_FAILED',{error:{code:'REQUEST_CANCELLED',userMessage:'Yerel görev iptal edildi.',retryable:false}});update('İptal edildi.');startBtn.hidden=true;cancelBtn.hidden=true;backBtn.hidden=false;}};
backBtn.onclick=()=>{if(sourceTab!==undefined) void chrome.tabs.update(sourceTab,{active:true});};
startBtn.onclick=()=>void run();
el('refresh').onclick=()=>void refresh();
chrome.runtime.onMessage.addListener((m,sender)=>{
  if(sender.id===chrome.runtime.id&&m.type==='LOCAL_SUMMARY_CANCEL'&&m.taskId===taskId){
    terminal=true;controller?.abort();startBtn.hidden=true;cancelBtn.hidden=true;update('İptal edildi.');backBtn.hidden=false;
  }
});
async function test(proofread=false) {
  if(controller || (request&&!terminal)) return;
  const ctrl=new AbortController();controller=ctrl;cancelBtn.hidden=false;
  const sessions: Awaited<ReturnType<typeof createLocal>>[]=[];
  const t=performance.now();
  try {
    if(proofread){
      const p=await createLocal('Proofreader',{expectedInputLanguages:['en']},ctrl.signal,update);sessions.push(p);
      const r=await p.proofread!('The relay distinguish faults from power swings.');
      output.textContent=r.correctedInput;
    }else{
      const s=await createLocal('Summarizer',summaryOptions(),ctrl.signal,update);sessions.push(s);
      const text=await s.summarize!('Power system stability is the ability to regain equilibrium after a disturbance. Distance relays distinguish faults from stable power swings.',{signal:ctrl.signal});
      const tr=await createLocal('Translator',translationOptions('en','tr'),ctrl.signal,update);sessions.push(tr);
      output.textContent=text+'\n\n'+await tr.translate!(text,{signal:ctrl.signal});
    }
    update('Yerel test tamamlandı: '+((performance.now()-t)/1000).toFixed(2)+' sn',100);
  }catch(e){update((e as Error).message||'Test başarısız.');}
  finally{for(const s of sessions.reverse())s.destroy();controller=null;cancelBtn.hidden=true;void refresh();}
}
el('benchmark').onclick=()=>void test();
el('proofread').onclick=()=>void test(true);
async function init() {
  void refresh();
  if(!taskId){update('Yerel AI modellerini kontrol edin veya test edin.');return;}
  let job:any;
  for(let i=0;i<30;i++){job=await send('LOCAL_SUMMARY_LOAD').catch(()=>null);if(job?.success)break;await new Promise(r=>setTimeout(r,200));}
  if(!job?.success){update('Yerel görev bulunamadı veya sona erdi.');return;}
  request=job.request as SummaryRequest;sourceTab=job.sourceTab;
  el('jobTitle').textContent=request.video.title;startBtn.hidden=false;cancelBtn.hidden=false;backBtn.hidden=false;
  const heartbeat=setInterval(()=>{
    if(terminal){clearInterval(heartbeat);return;}
    // tabs.sendMessage targets content scripts; the job store is the authoritative
    // cancellation channel for this extension document, even across worker restarts.
    void send('LOCAL_SUMMARY_HEARTBEAT').then(ack=>{
      if(ack?.success===false&&!terminal){
        terminal=true;controller?.abort();startBtn.hidden=true;cancelBtn.hidden=true;
        update('Yerel görev kapatıldı veya iptal edildi.');backBtn.hidden=false;
        clearInterval(heartbeat);
      }
    }).catch(()=>{});
  },3000);
  const lang=request.transcript.languageCode.toLowerCase().split('-')[0];
  const states=await Promise.all([availability('Summarizer',summaryOptions(request.options.length)),
    ...(request.options.outputLanguage==='en'?[]:[availability('Translator',translationOptions('en','tr'))]),
    ...(lang==='en'?[]:[availability('Translator',translationOptions(lang,'en'))])]);
  if(states.every(s=>s==='available')) void run();
  else update('Model hazırlığı gerekebilir. Yerel özetlemeyi başlatın veya aşağıdaki modelleri hazırlayın.');
}
void init();
