import {buildMarkdown, downloadText, type ExportKind, type ExportData} from '../../utils/markdown-export';
import {HistoryService} from '../../settings/history';
import { useState, useEffect, useRef, useCallback } from 'react';
import { SummaryResult, AITaskStatus, SummaryRequest } from '../../ai/types';
import { YouTubeTranscriptProvider } from '../../transcript/youtube-provider';
import { SummaryEngine } from '../../gem/types';
import { sendRuntimeMessage } from '../runtime-messenger';
import { TranscriptSegment, TranscriptResult } from '../../transcript/types';
import { renderSimpleMarkdown } from '../../utils/formatters';
import { persistDeliveredSummary } from '../summary-result-delivery';

export const SummaryTab = ({ videoId, title, url, activeSection = 'summary', currentTranscript: externalTranscript }: { videoId: string; title: string; url: string; activeSection?: 'summary' | 'sonuc' | 'cikarimlar' | 'arastir'; currentTranscript?: TranscriptResult | null }) => {
  const [status, setStatus] = useState<AITaskStatus>('queued');
  const [progressMessage, setProgressMessage] = useState<string>('');
  const [progressPercent,setProgressPercent]=useState<number|null>(null);
  const activeEngineRef=useRef<SummaryEngine>('gemini-gem');
  const [result, setResult] = useState<SummaryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [persistenceWarning, setPersistenceWarning] = useState<string | null>(null);

  const [isProcessing, setIsProcessing] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const activeTaskIdRef = useRef<string | null>(null);
  const watchdogTimerRef = useRef<number | null>(null);
  const absoluteTimeoutRef = useRef<number | null>(null);
  const [exportOpen,setExportOpen]=useState(false);
  const [exportBusy,setExportBusy]=useState(false);
  const [exportError,setExportError]=useState('');
  const [customInstructions,setCustomInstructions]=useState('');
  const [promptOpen,setPromptOpen]=useState(false);
  const [savedAvailable,setSavedAvailable]=useState(false);
  const transcriptSnapshot=useRef<TranscriptResult|null>(null);
  const sourceVideoRef=useRef(videoId);sourceVideoRef.current=videoId;
  const starting=useRef(false);
  const [currentTranscript, setCurrentTranscript] = useState<TranscriptSegment[] | null>(null);
  const currentTranscriptRef = useRef<TranscriptSegment[] | null>(null);

  useEffect(() => {
    currentTranscriptRef.current = currentTranscript || externalTranscript?.segments || null;
  }, [currentTranscript,externalTranscript]);

  const completeSummary = useCallback((summaryResult: SummaryResult) => {
    setResult(summaryResult);
    setSavedAvailable(true);
    setStatus('completed');
    setIsProcessing(false);
    setPersistenceWarning(null);
    clearTimers();

    const transcript =
      currentTranscriptRef.current ||
      externalTranscript?.segments ||
      [];

    persistDeliveredSummary({
      result: summaryResult,
      videoInfo: { videoId, title, url },
      transcript
    }).catch(() => {
      setPersistenceWarning(
        'Özet tamamlandı fakat geçmişe kaydedilemedi. Sonuç bu ekranda korunuyor.'
      );
    });
  }, [videoId, title, url]);

  const clearTimers = () => {
    if (watchdogTimerRef.current) {
      window.clearTimeout(watchdogTimerRef.current);
      watchdogTimerRef.current = null;
    }
    if (absoluteTimeoutRef.current) {
      window.clearTimeout(absoluteTimeoutRef.current);
      absoluteTimeoutRef.current = null;
    }
  };

  const startHeartbeatTimer = () => {
    if (watchdogTimerRef.current) window.clearTimeout(watchdogTimerRef.current);
    watchdogTimerRef.current = window.setTimeout(() => {
      setIsProcessing(false);
      setStatus('failed');
      setError('Bağlantı koptu (Heartbeat alınamadı). Lütfen tekrar deneyin.');
      if (activeTaskIdRef.current) {
        sendRuntimeMessage({ type: 'CANCEL_SUMMARY', taskId: activeTaskIdRef.current }).catch(console.error);
        activeTaskIdRef.current = null;
      }
    }, 45000);
  };

  const startAbsoluteTimer = () => {
    if (absoluteTimeoutRef.current) window.clearTimeout(absoluteTimeoutRef.current);
    const timeoutMs = activeEngineRef.current === 'gemini-gem' ? 1800000 : 240000;
    absoluteTimeoutRef.current = window.setTimeout(() => {
      setIsProcessing(false);
      setStatus('failed');
      setError('Özetleme zaman aşımı: '+ Math.round(timeoutMs/60000) +' dakika.');
      if (activeTaskIdRef.current) {
        sendRuntimeMessage({ type: 'CANCEL_SUMMARY', taskId: activeTaskIdRef.current }).catch(console.error);
        activeTaskIdRef.current = null;
      }
    }, timeoutMs);
  };

  useEffect(() => {
    if (!isProcessing) {
      clearTimers();
    }
    return () => clearTimers();
  }, [isProcessing]);

  const [selectedEngine, setSelectedEngine] = useState<SummaryEngine>('gemini-gem');
  const [selectedLength, setSelectedLength] = useState<'short' | 'standard' | 'detailed'>('standard');
  const [selectedLanguage, setSelectedLanguage] = useState<'tr' | 'en' | 'tr-en'>('tr-en');

  useEffect(() => {
    sendRuntimeMessage({ type: 'GET_SUMMARY_PREFERENCES' }).then(s => {
      if (!s?.success) return;
      setSelectedEngine(s.defaultEngine);
      setSelectedLength(s.defaultLength);
      setSelectedLanguage(s.defaultLanguage);
    }).catch(console.error);
  }, []);

  // Video değişiminde sıfırla
  useEffect(() => {
    setStatus('queued');
    setProgressMessage('');
    setProgressPercent(null);
    setResult(null);
    setError(null);
    setPersistenceWarning(null);
    setIsProcessing(false);
    setTaskId(null);
    activeTaskIdRef.current = null;
    setCurrentTranscript(null);
    transcriptSnapshot.current=null;starting.current=false;setSavedAvailable(false);
    void HistoryService.getSummaryByVideoId(videoId).then(s=>{if(sourceVideoRef.current===videoId)setSavedAvailable(!!s?.summary);});

    // Reconnect to an active task or replay a durable terminal result.
    sendRuntimeMessage({ type: 'GET_SUMMARY_TASK_STATE', videoId }).then(res => {
       if (sourceVideoRef.current!==videoId) return;
       if (res?.success && res.task) {
          activeEngineRef.current=res.task.engine || 'gemini-gem';
          setTaskId(res.task.taskId);
          activeTaskIdRef.current = res.task.taskId;
          if (res.task.terminalMessage?.type === 'SUMMARY_COMPLETED') {
            completeSummary(res.task.terminalMessage.result);
            return;
          }
          if (res.task.terminalMessage?.type === 'SUMMARY_FAILED') {
            setError(
              res.task.terminalMessage.error?.userMessage ||
              'Bir hata oluştu.'
            );
            setStatus('failed');
            setIsProcessing(false);
            sendRuntimeMessage({
              type: 'ACK_SUMMARY_TERMINAL',
              taskId: res.task.taskId
            }).catch(() => undefined);
            return;
          }
          setIsProcessing(true);
          setStatus(res.task.status || 'preparing');
          setProgressMessage('İşleme devam ediliyor...');
          startHeartbeatTimer();
          startAbsoluteTimer();
       }
    }).catch(console.error);
  }, [videoId]);

  // İlerleme ve sonuç dinleyicisi
  useEffect(() => {
    const listener = (message: any) => {
      if (!activeTaskIdRef.current || message.taskId !== activeTaskIdRef.current || (message.videoId && message.videoId!==videoId)) return;
      if (message.type === 'SUMMARY_PROGRESS') {
        setStatus(message.status);
        if (message.message) setProgressMessage(message.message);
        if (typeof message.progress==='number') setProgressPercent(Math.max(0,Math.min(100,message.progress)));
        startHeartbeatTimer();
      } else if (message.type === 'GEMINI_PROGRESS') {
        const p = message.payload;
        setStatus(p.status);
        const mins = Math.floor(p.elapsedMs / 60000);
        const secs = Math.floor((p.elapsedMs % 60000) / 1000);
        const timeStr = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
        setProgressMessage(`${p.message}\nGeçen süre: ${timeStr}\nAlınan metin: ${p.responseCharacters.toLocaleString('tr-TR')} karakter`);
        startHeartbeatTimer();
      } else if (message.type === 'API_SUMMARY_HEARTBEAT' || message.type === 'API_SUMMARY_ACCEPTED') {
        startHeartbeatTimer();
      } else if (message.type === 'SUMMARY_COMPLETED') {
        completeSummary(message.result);
      } else if (message.type === 'SUMMARY_FAILED') {
        setError(message.error?.userMessage || 'Bir hata oluştu.');
        setStatus('failed');
        setIsProcessing(false);
        clearTimers();
        sendRuntimeMessage({
          type: 'ACK_SUMMARY_TERMINAL',
          taskId: message.taskId
        }).catch(() => undefined);
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [videoId, completeSummary]);

  const startSummary = async () => {
    if(starting.current||isProcessing)return;starting.current=true;
    try {
      setIsProcessing(true);
      setError(null);
      setStatus('preparing');
      setProgressPercent(null);
      activeEngineRef.current=selectedEngine;
      setProgressMessage('Transkript çekiliyor...');

      let requestTranscript: SummaryRequest['transcript'];
      
      const existing=externalTranscript?.videoId===videoId&&externalTranscript.segments.length?externalTranscript:transcriptSnapshot.current?.videoId===videoId?transcriptSnapshot.current:null;
      if (existing && existing.segments.length > 0) {
        requestTranscript = {
          languageCode: existing.selectedTrack?.languageCode || 'tr',
          sourceType: existing.selectedTrack?.sourceType || 'unknown',
          qualityLevel: existing.quality?.level || 'medium',
          qualityReasons: existing.quality?.reasons || [],
          segments: existing.segments,
        };
        transcriptSnapshot.current=existing;currentTranscriptRef.current=existing.segments;setCurrentTranscript(existing.segments);
      } else {
        const provider = new YouTubeTranscriptProvider();
        const tracks = await provider.getAvailableTracks(videoId);
        
        const preferredLang = selectedLanguage.includes('tr') ? 'tr' : 'en';
        let track = tracks.find(t => t.languageCode === preferredLang && t.sourceType === 'manual');
        if (!track) track = tracks.find(t => t.languageCode === preferredLang);
        if (!track) track = tracks.find(t => t.sourceType === 'manual');
        if (!track) track = tracks[0];
        
        if(!track)throw new Error('Transkript kaynağı bulunamadı.');
        const transcriptResult = await provider.fetchTranscript(videoId, track);
        if(sourceVideoRef.current!==videoId) return;
        transcriptSnapshot.current=transcriptResult;currentTranscriptRef.current=transcriptResult.segments;
        requestTranscript = {
          languageCode: track?.languageCode || 'tr',
          sourceType: track?.sourceType || 'unknown',
          qualityLevel: transcriptResult.quality?.level || 'medium',
          qualityReasons: transcriptResult.quality?.reasons || [],
          segments: transcriptResult.segments,
        };
        setCurrentTranscript(transcriptResult.segments);
      }

      if(sourceVideoRef.current!==videoId)return;
      if(!requestTranscript.segments.length)throw new Error('Transkript boş.');
      const request: SummaryRequest = {
        taskId: `task_${crypto.randomUUID()}`,
        video: { videoId, title, url },
        transcript: requestTranscript,
        options: {
          length: selectedLength,
          outputLanguage: selectedLanguage,
          includeKeyIdeas: true,
          includeSections: true,
          includeActionItems: true,
        },
        engine: selectedEngine,
        customInstructions:customInstructions.trim()||undefined,
      };

      setTaskId(request.taskId);
      activeTaskIdRef.current = request.taskId;
      setProgressMessage(selectedEngine === 'gemini-gem' ? 'Gemini Skill başlatılıyor...' : 'AI Sağlayıcı aranıyor...');

      const startResponse = await sendRuntimeMessage({
        type: 'START_SUMMARY',
        request,
      }, {timeoutMs:15000});

      if (!startResponse?.success) {
        throw new Error(startResponse?.error || 'Özet görevi başlatılamadı.');
      }

      if (startResponse.taskId && startResponse.taskId !== request.taskId) {
        setTaskId(startResponse.taskId);
        activeTaskIdRef.current = startResponse.taskId;
      }
      
      if (startResponse?.accepted) {
        startHeartbeatTimer();
        startAbsoluteTimer();
      }
    } catch (e: any) {
      let msg = e.message || 'Transkript çekilemedi.';
      if (e.diagnostics) {
         msg += `\n[Tanılama: ${e.diagnostics.extractionSource}, Tracks: ${e.diagnostics.trackCount}]`;
      }
      if(sourceVideoRef.current!==videoId)return;
      setError(msg);
      setIsProcessing(false);
      setStatus('failed');
    } finally {starting.current=false;}
  };

  const cancelSummary = () => {
    if (taskId) {
      sendRuntimeMessage({ type: 'CANCEL_SUMMARY', taskId }).catch(console.error);
      setIsProcessing(false);
      setStatus('cancelled');
      setProgressMessage('İptal edildi.');
      activeTaskIdRef.current = null;
    }
  };

  const handleTimeClick = (ms: number | undefined | null) => {
    if (ms == null) return;
    const seconds = Math.floor(ms / 1000);
    const videoElement = document.querySelector('video');
    if (videoElement) {
      videoElement.currentTime = seconds;
      videoElement.play();
    }
  };

  const engineLabels: Record<SummaryEngine, string> = {
    'gemini-gem': 'Gemini Skill',
    'openai-compatible': 'API',
  };

  const handleEngineChange = async (val: SummaryEngine) => {
    setSelectedEngine(val);
    await sendRuntimeMessage({ type: 'SET_SUMMARY_PREFERENCE', key: 'defaultEngine', value: val }).catch(console.error);
  };
  const handleLengthChange = async (val: 'short'|'standard'|'detailed') => {
    setSelectedLength(val);
    await sendRuntimeMessage({ type: 'SET_SUMMARY_PREFERENCE', key: 'defaultLength', value: val }).catch(console.error);
  };
  const handleLanguageChange = async (val: 'tr'|'en'|'tr-en') => {
    setSelectedLanguage(val);
    await sendRuntimeMessage({ type: 'SET_SUMMARY_PREFERENCE', key: 'defaultLanguage', value: val }).catch(console.error);
  };

  const getExportData=async(kind:ExportKind):Promise<ExportData>=>{
    let snapshot=externalTranscript?.videoId===videoId&&externalTranscript.segments.length?externalTranscript:transcriptSnapshot.current;
    const saved=await HistoryService.getSummaryByVideoId(videoId);
    let segments=snapshot?.segments?.length?snapshot.segments:currentTranscriptRef.current?.length?currentTranscriptRef.current:saved?.transcript||[];
    if(!segments.length&&kind!=='ozet'){
      const provider=new YouTubeTranscriptProvider();const tracks=await provider.getAvailableTracks(videoId);
      const track=tracks.find(t=>t.sourceType==='manual')||tracks[0];if(!track)throw new Error('Transkript bulunamadı.');
      snapshot=await provider.fetchTranscript(videoId,track);segments=snapshot.segments;
      if(sourceVideoRef.current===videoId)transcriptSnapshot.current=snapshot;
    }
    if(sourceVideoRef.current!==videoId)throw new Error('Video değişti.');
    return {videoId,title,url,channelName:document.querySelector('#owner #channel-name')?.textContent?.trim(),durationMs:snapshot?.videoDurationMs,segments,languageCode:snapshot?.selectedTrack?.languageCode||saved?.transcriptLanguageCode||segments[0]?.languageCode,sourceType:snapshot?.selectedTrack?.sourceType||saved?.transcriptSourceType,quality:snapshot?.quality?.level,summary:result||saved?.summary,length:selectedLength,outputLanguage:selectedLanguage,customInstructions};
  };
  const exportMd=async(kind:ExportKind)=>{
    if(exportBusy)return;setExportBusy(true);setExportError('');
    try{downloadText(videoId+'_'+kind+'.md',buildMarkdown(kind,await getExportData(kind)));}catch(e){setExportError((e as Error).message);}finally{setExportBusy(false);}
  };
  const renderExports=()=> <div style={{position:'relative',display:'flex',alignItems:'center',gap:6,flexWrap:'wrap',marginBottom:8}}>
    <button aria-label="Markdown indir" title="Markdown indir" onClick={()=>setExportOpen(v=>!v)} style={{background:'none',color:'var(--zy-text,#111827)',border:'1px solid var(--zy-border,#ddd)',borderRadius:6,padding:5,cursor:'pointer'}}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg></button>
    <button onClick={()=>setPromptOpen(v=>!v)} style={{fontSize:11}}>Prompt</button>
    {savedAvailable&&!isProcessing&&<button onClick={()=>void HistoryService.getSummaryByVideoId(videoId).then(s=>{if(s?.summary&&sourceVideoRef.current===videoId){setResult(s.summary);setError(null);setStatus('completed');}})} style={{fontSize:11}}>Kayıtlı özet</button>}
    <button title="Gemini sekmesine git" onClick={()=>void sendRuntimeMessage({type:'OPEN_GEMINI_TAB'})} style={{fontSize:11}}>Gemini ↗</button>
    <button title="Tanılama JSON" onClick={()=>downloadText(videoId+'_diagnostic.json',JSON.stringify({version:chrome.runtime.getManifest().version,videoId,status,engine:selectedEngine,taskId,progressPercent,segmentCount:currentTranscriptRef.current?.length||0,errorCode:error?'SUMMARY_FAILED':null},null,2),'application/json')} style={{fontSize:11}}>Tanılama</button>
    {exportOpen&&<div style={{width:'100%',display:'grid',gap:5,padding:8,border:'1px solid var(--zy-border,#ddd)',borderRadius:6}}>
      {([['transkript','Transkript indir'],['ozet','Video özeti indir'],['ai_prompt','AI analiz paketi indir'],['tam_icerik','Tam içerik indir']] as const).map(([kind,label])=><button key={kind} disabled={exportBusy||(kind==='ozet'&&!result&&!savedAvailable)} onClick={()=>void exportMd(kind)}>{label} · .md</button>)}
      <div style={{display:'flex',flexWrap:'wrap',gap:5}}>{[['ChatGPT','https://chatgpt.com'],['Claude','https://claude.ai'],['Gemini','https://gemini.google.com/app'],['NotebookLM','https://notebooklm.google.com'],['DeepSeek','https://chat.deepseek.com']].map(([label,href])=><a key={label} href={href} target="_blank" rel="noopener noreferrer" style={{color:'var(--zy-text,#111827)',fontSize:11}}>{label} ↗</a>)}</div>
    </div>}
    {promptOpen&&<textarea value={customInstructions} onChange={e=>setCustomInstructions(e.target.value)} placeholder="Ek analiz talimatı (isteğe bağlı)" disabled={isProcessing} maxLength={8000} style={{width:'100%',minHeight:65,background:'var(--zy-card-bg,#fff)',color:'var(--zy-text,#111827)'}}/>}
    {exportError&&<p style={{fontSize:11}}>{exportError}</p>}
  </div>;
  const renderSelectors = () => (<>
    {renderExports()}
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px', marginBottom: '12px' }}>
      <div>
        <label style={{ fontSize: '11px', fontWeight: 600, display: 'block', marginBottom: '3px', color: 'var(--zy-text-muted, #6b7280)' }}>Motor</label>
        <select value={selectedEngine} onChange={e => handleEngineChange(e.target.value as SummaryEngine)}
          style={{ width: '100%', fontSize: '12px', padding: '5px', border: '1px solid var(--zy-border, #d1d5db)', borderRadius: '4px', backgroundColor: 'var(--zy-card-bg, #fff)', color: 'var(--zy-text, #111827)' }}
        >
          <option value="gemini-gem">Gemini Skill</option>
          <option value="openai-compatible">API</option>
        </select>
      </div>
      <div>
        <label style={{ fontSize: '11px', fontWeight: 600, display: 'block', marginBottom: '3px', color: 'var(--zy-text-muted, #6b7280)' }}>Uzunluk</label>
        <select value={selectedLength} onChange={e => handleLengthChange(e.target.value as any)}
          style={{ width: '100%', fontSize: '12px', padding: '5px', border: '1px solid var(--zy-border, #d1d5db)', borderRadius: '4px', backgroundColor: 'var(--zy-card-bg, #fff)', color: 'var(--zy-text, #111827)' }}
        >
          <option value="short">Kısa</option>
          <option value="standard">Standart</option>
          <option value="detailed">Ayrıntılı</option>
        </select>
      </div>
      <div>
        <label style={{ fontSize: '11px', fontWeight: 600, display: 'block', marginBottom: '3px', color: 'var(--zy-text-muted, #6b7280)' }}>Dil</label>
        <select value={selectedLanguage} onChange={e => handleLanguageChange(e.target.value as any)}
          style={{ width: '100%', fontSize: '12px', padding: '5px', border: '1px solid var(--zy-border, #d1d5db)', borderRadius: '4px', backgroundColor: 'var(--zy-card-bg, #fff)', color: 'var(--zy-text, #111827)' }}
        >
          <option value="tr">Türkçe</option>
          <option value="en">English</option>
          <option value="tr-en">Türkçe + English</option>
        </select>
      </div>
    </div></>
  );

  // ─── İlk ekran: motor seçimi ve başlatma ───
  if (!isProcessing && !result && status !== 'cancelled' && status !== 'failed') {
    return (
      <div style={{ fontSize: '13px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {renderSelectors()}
        <p style={{ color: 'var(--zy-text-muted, #6b7280)', fontSize: '12px' }}>Bu video için henüz bir özet oluşturulmadı.</p>
        <button onClick={startSummary}
          style={{
            padding: '8px 20px', backgroundColor: '#ef4444', color: '#ffffff', border: 'none',
            borderRadius: '20px', fontWeight: 600, fontSize: '13px', cursor: 'pointer',
            transition: 'background 0.15s', alignSelf: 'flex-start',
          }}
        >
          {selectedEngine === 'gemini-gem' ? 'Gemini Skill ile Özetle' : 'Şimdi Özetle'}
        </button>
      </div>
    );
  }

  // ─── İşleniyor ───
  if (isProcessing) {
    return (
      <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
        {renderSelectors()}
        <div style={{
          width: '32px', height: '32px', border: '3px solid var(--zy-border, #fecaca)', borderTop: '3px solid #ef4444',
          borderRadius: '50%', animation: 'spin 1s linear infinite'
        }} />
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        <div style={{ textAlign: 'center' }}>
          <p style={{ fontWeight: 700, fontSize: '14px', margin: '0 0 4px' }}>İşleniyor</p>
          <p style={{ fontSize: '12px', color: 'var(--zy-text-muted, #6b7280)', whiteSpace: 'pre-wrap' }}>{progressMessage}</p>
          {progressPercent !== null && <progress max={100} value={progressPercent} style={{width:'100%',accentColor:'#ef4444'}}/>}
        </div>
        <button onClick={cancelSummary}
          style={{
            padding: '5px 14px', fontSize: '12px', color: 'var(--zy-text-muted, #6b7280)', background: 'none',
            border: '1px solid var(--zy-border, #d1d5db)', borderRadius: '4px', cursor: 'pointer',
          }}
        >İptal Et</button>
      </div>
    );
  }

  // ─── Hata ───
  if (error) {
    return (
      <div style={{ padding: '12px', border: '1px solid var(--zy-error-border, #fecaca)', backgroundColor: 'var(--zy-error-bg, #fef2f2)', borderRadius: '8px', fontSize: '13px', color: 'var(--zy-error-text, #dc2626)' }}>
        {renderSelectors()}
        <p style={{ fontWeight: 700, marginBottom: '6px' }}>Özetleme Başarısız</p>
        <p>{error}</p>
        <button onClick={startSummary}
          style={{ marginTop: '10px', padding: '5px 12px', fontSize: '12px', backgroundColor: 'var(--zy-error-bg, #fef2f2)', border: 'none', borderRadius: '4px', fontWeight: 600, cursor: 'pointer' }}
        >Tekrar Dene</button>
      </div>
    );
  }

  // ─── İptal ───
  if (status === 'cancelled') {
    return (
      <div style={{ padding: '12px', fontSize: '13px', color: 'var(--zy-text-muted, #6b7280)' }}>
        {renderExports()}<p>İşlem kullanıcı tarafından iptal edildi.</p>
        <button onClick={startSummary}
          style={{ marginTop: '8px', padding: '5px 12px', fontSize: '12px', backgroundColor: 'var(--zy-item-bg, #f3f4f6)', border: 'none', borderRadius: '4px', fontWeight: 600, cursor: 'pointer' }}
        >Tekrar Dene</button>
      </div>
    );
  }

  // ─── Sonuç ───
  if (result) {
    const isDual = result.outputLanguage === 'tr-en';
    const hasTr = result.outputLanguage.includes('tr');

    return (
      <div style={{ fontSize: '13px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {renderSelectors()}

        {persistenceWarning && (
          <div style={{ padding: '8px 10px', border: '1px solid #f59e0b', backgroundColor: '#fffbeb', color: '#92400e', borderRadius: '6px', fontSize: '12px' }}>
            {persistenceWarning}
          </div>
        )}
        
        <div>
          <button onClick={startSummary}
            style={{
              padding: '8px 20px', backgroundColor: '#ef4444', color: '#ffffff', border: 'none',
              borderRadius: '20px', fontWeight: 600, fontSize: '13px', cursor: 'pointer',
              transition: 'background 0.15s', alignSelf: 'flex-start', marginBottom: '8px'
            }}
          >
            Yeniden Oluştur
          </button>
        </div>

        {/* Eski JSON yapısı (Geriye Dönük Uyumluluk) */}
        {result.providerId==='chrome-local' ? (
          <div style={{display:'flex',flexDirection:'column',gap:12}}>
            {activeSection==='summary' && <>
              {(['tr','en'] as const).map(lang=>result.summary[lang] && <div key={lang} style={{padding:10,border:'1px solid var(--zy-border,#e5e7eb)',borderRadius:8}}>
                <h3>{lang==='tr'?'Türkçe özet':'English summary'}</h3>
                <div className="zy-markdown-body" dangerouslySetInnerHTML={{__html:renderSimpleMarkdown(result.summary[lang]!)}}/>
              </div>)}
              {result.sections.map(section=><div key={section.id} style={{padding:8,border:'1px solid var(--zy-border,#e5e7eb)',borderRadius:6}}>
                <button onClick={()=>handleTimeClick(section.startTimeMs)} style={{color:'var(--zy-text,#111827)',fontWeight:600}}>{section.title.tr||section.title.en} · {Math.floor((section.startTimeMs||0)/60000)}:{String(Math.floor((section.startTimeMs||0)/1000)%60).padStart(2,'0')}</button>
                {(['tr','en'] as const).map(lang=>section.summary[lang]&&<div key={lang} className="zy-markdown-body" dangerouslySetInnerHTML={{__html:renderSimpleMarkdown(section.summary[lang]!)}}/>)}
              </div>)}
            </>}
            {activeSection==='sonuc' && <>
              <h3>Genel değerlendirme</h3>
              {(['tr','en'] as const).map(lang=>result.summary[lang]&&<div key={lang} className="zy-markdown-body" dangerouslySetInnerHTML={{__html:renderSimpleMarkdown(result.summary[lang]!)}}/>)}
            </>}
            {activeSection==='cikarimlar' && <>
              <h3>Ana fikirler</h3>
              {result.keyIdeas.map(idea=><div key={idea.id}><button onClick={()=>handleTimeClick(idea.startTimeMs)}>{idea.title.tr||idea.title.en}</button>{(['tr','en'] as const).map(lang=>idea.description[lang]&&<p key={lang} style={{whiteSpace:'pre-wrap'}}>{idea.description[lang]}</p>)}</div>)}
              <h3>Belirtilen eylemler</h3>
              {result.actionItems.length?result.actionItems.map((item,i)=><p key={i}>{[item.tr,item.en].filter(Boolean).join(' / ')}</p>):<p>Doğrulanmış eylem çıkarımı bulunmadı.</p>}
            </>}
            {activeSection==='arastir' && <>
              <h3>Teknik terimler</h3>
              {result.importantTerms.length?result.importantTerms.map((term,i)=><div key={i}><strong>{term.term}</strong><p>{[term.explanation.tr,term.explanation.en].filter(Boolean).join(' / ')}</p></div>):<p>Teknik terim çıkarımı bulunmadı.</p>}
              <p style={{fontSize:11}}>Yerel motor web araştırması yapmaz.</p>
            </>}
            {result.warnings.map((w,i)=><p key={i} style={{fontSize:11,color:'var(--zy-text-muted,#6b7280)'}}>{hasTr?w.tr||w.en:w.en||w.tr}</p>)}
          </div>
        ) : (result.keyIdeas?.length > 0 || result.sections?.length > 0) ? (
          <>
            <div style={{ backgroundColor: 'var(--zy-card-inner, rgba(0,0,0,0.03))', padding: '12px', borderRadius: '8px', border: '1px solid var(--zy-border, rgba(0,0,0,0.06))' }}>
              <h3 style={{ fontWeight: 700, fontSize: '15px', marginBottom: '8px' }}>Özet</h3>
              {(isDual || hasTr) && (
                <div className="zy-markdown-body" dangerouslySetInnerHTML={{ __html: renderSimpleMarkdown(result.summary.tr || result.summary.en || '') }} />
              )}
            </div>
            {result.keyIdeas?.length > 0 && (
              <div>
                <h3 style={{ fontWeight: 700, fontSize: '15px', marginBottom: '8px' }}>💡 Ana Fikirler</h3>
                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {result.keyIdeas.map((ki, idx) => (
                    <li key={idx} style={{ padding: '8px', backgroundColor: 'var(--zy-card-bg, #fff)', border: '1px solid var(--zy-border, #e5e7eb)', borderRadius: '6px' }}>
                      <strong>{(isDual || hasTr) ? (ki.title?.tr || ki.title?.en) : (ki.title?.en || ki.title?.tr)}</strong>
                      <p style={{ margin: '4px 0 0', color: 'var(--zy-text-muted, #6b7280)', fontSize: '12px' }}>
                        {(isDual || hasTr) ? (ki.description?.tr || ki.description?.en) : (ki.description?.en || ki.description?.tr)}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          /* Yeni Markdown Yapı (Ana Sekmelere Bağlı) */
          <div>
            <div 
              className="zy-markdown-body" 
              style={{ lineHeight: '1.7', color: 'var(--zy-text, #374151)', wordBreak: 'break-word', overflowWrap: 'break-word' }} 
              onClick={(e) => {
                const target = e.target as HTMLElement;
                if (target.classList.contains('zy-timestamp-link')) {
                  const timeStr = target.getAttribute('data-time');
                  if (timeStr) {
                    const parts = timeStr.split(':').map(Number);
                    let seconds = 0;
                    if (parts.length === 3) seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
                    else if (parts.length === 2) seconds = parts[0] * 60 + parts[1];
                    handleTimeClick(seconds * 1000);
                  }
                }
              }}
              dangerouslySetInnerHTML={{ 
                __html: renderSimpleMarkdown((() => {
                  let rawText = [result.summary.tr,result.summary.en].filter(Boolean).join('\n\n');
                  
                  // Sekmelere göre parçalama (Bitişik başlıkları da ayrıştırarak düzgün markdown H3'e çeviririz)
                  const getSection = (startMarker: string, endMarkers: string[]) => {
                    let startIndex = rawText.indexOf(startMarker);
                    if (startIndex === -1) return '';
                    let endIndex = rawText.length;
                    for (const em of endMarkers) {
                      const idx = rawText.indexOf(em, startIndex + startMarker.length);
                      if (idx !== -1 && idx < endIndex) {
                        endIndex = idx;
                      }
                    }
                    return rawText.substring(startIndex, endIndex).trim();
                  };

                  let sectionText = rawText;
                  if (activeSection === 'summary') {
                    const p1 = getSection('📝 Genel Özet', ['🎯 Sonuç', '💡 Çıkarımlar', '🔍 Araştır']);
                    sectionText = p1 || rawText; // Bulamazsa tümünü göster
                  } else if (activeSection === 'sonuc') {
                    sectionText = getSection('🎯 Sonuç', ['💡 Çıkarımlar', '🔍 Araştır', '📝 Genel Özet']);
                  } else if (activeSection === 'cikarimlar') {
                    sectionText = getSection('💡 Çıkarımlar', ['🔍 Araştır', '📝 Genel Özet', '🎯 Sonuç']);
                  } else if (activeSection === 'arastir') {
                    sectionText = getSection('🔍 Araştır', ['📝 Genel Özet', '🎯 Sonuç', '💡 Çıkarımlar']);
                  }
                  
                  // Başlıkların başına ve sonuna yeni satır ekleyip markdown başlığı (##) yapıyoruz
                  // Böylece scraper newline'ları silmiş olsa bile görüntü düzeliyor
                  return sectionText
                    .replace(/\s*(📝 Genel Özet)\s*/g, '\n\n## $1\n\n')
                    .replace(/\s*(⏱️ Zaman Damgalı Detaylı Özet)\s*/g, '\n\n## $1\n\n')
                    .replace(/\s*(🎯 Sonuç)\s*/g, '\n\n## $1\n\n')
                    .replace(/\s*(💡 Çıkarımlar)\s*/g, '\n\n## $1\n\n')
                    .replace(/\s*(🔍 Araştır)\s*/g, '\n\n## $1\n\n')
                    .trim();
                })())
              }} 
            />
          </div>
        )}

        {result.warnings?.map((w,i)=><p key={i} style={{fontSize:11,color:'var(--zy-text-muted,#6b7280)'}}>{w.tr||w.en}</p>)}
        {/* Meta bilgi */}
        <div style={{ fontSize: '11px', color: 'var(--zy-text-muted, #9ca3af)', display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--zy-border, #e5e7eb)', paddingTop: '8px' }}>
          <span>Motor: {engineLabels[result.providerId as SummaryEngine] || 'Eski kayıt'}</span>
          {result.usage && <span>Tokens: {result.usage.inputTokens} / {result.usage.outputTokens}</span>}
        </div>
      </div>
    );
  }

  return null;
};



