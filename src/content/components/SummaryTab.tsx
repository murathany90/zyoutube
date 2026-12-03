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
  const [currentTranscript, setCurrentTranscript] = useState<TranscriptSegment[] | null>(null);
  const currentTranscriptRef = useRef<TranscriptSegment[] | null>(null);

  useEffect(() => {
    currentTranscriptRef.current = currentTranscript;
  }, [currentTranscript]);

  const completeSummary = useCallback((summaryResult: SummaryResult) => {
    setResult(summaryResult);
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
  }, [externalTranscript, videoId, title, url]);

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
    const timeoutMs = activeEngineRef.current === 'chrome-local' ? 3600000 : activeEngineRef.current === 'gemini-gem' ? 1800000 : 240000;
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

    // Reconnect to an active task or replay a durable terminal result.
    sendRuntimeMessage({ type: 'GET_SUMMARY_TASK_STATE', videoId }).then(res => {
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
  }, [videoId, completeSummary]);

  // İlerleme ve sonuç dinleyicisi
  useEffect(() => {
    const listener = (message: any) => {
      if (!activeTaskIdRef.current || message.taskId !== activeTaskIdRef.current) return;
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
    try {
      setIsProcessing(true);
      setError(null);
      setStatus('preparing');
      setProgressPercent(null);
      activeEngineRef.current=selectedEngine;
      setProgressMessage('Transkript çekiliyor...');

      let requestTranscript: any = null;
      
      if (externalTranscript && externalTranscript.segments && externalTranscript.segments.length > 0) {
        requestTranscript = {
          languageCode: externalTranscript.selectedTrack?.languageCode || 'tr',
          sourceType: externalTranscript.selectedTrack?.sourceType || 'unknown',
          qualityLevel: externalTranscript.quality?.level || 'medium',
          qualityReasons: externalTranscript.quality?.reasons || [],
          segments: externalTranscript.segments,
        };
        setCurrentTranscript(externalTranscript.segments);
      } else {
        const provider = new YouTubeTranscriptProvider();
        const tracks = await provider.getAvailableTracks(videoId);
        
        const preferredLang = selectedEngine === 'chrome-local' ? 'en' : selectedLanguage.includes('tr') ? 'tr' : 'en';
        let track = tracks.find(t => t.languageCode === preferredLang && t.sourceType === 'manual');
        if (!track) track = tracks.find(t => t.languageCode === preferredLang);
        if (!track) track = tracks.find(t => t.sourceType === 'manual');
        if (!track) track = tracks[0];
        
        const transcriptResult = await provider.fetchTranscript(videoId, track);
        requestTranscript = {
          languageCode: track?.languageCode || 'tr',
          sourceType: track?.sourceType || 'unknown',
          qualityLevel: transcriptResult.quality?.level || 'medium',
          qualityReasons: transcriptResult.quality?.reasons || [],
          segments: transcriptResult.segments,
        };
        setCurrentTranscript(transcriptResult.segments);
      }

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
      };

      setTaskId(request.taskId);
      activeTaskIdRef.current = request.taskId;
      setProgressMessage(selectedEngine === 'gemini-gem' ? 'Gemini Skill başlatılıyor...' : selectedEngine === 'chrome-local' ? 'Yerel AI çalışma sekmesi açılıyor...' : 'AI Sağlayıcı aranıyor...');

      const startResponse = await sendRuntimeMessage({
        type: 'START_SUMMARY',
        request,
      });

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
      setError(msg);
      setIsProcessing(false);
      setStatus('failed');
    }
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
    'chrome-local': 'Yerel AI',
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

  const renderSelectors = () => (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px', marginBottom: '12px' }}>
      <div>
        <label style={{ fontSize: '11px', fontWeight: 600, display: 'block', marginBottom: '3px', color: 'var(--zy-text-muted, #6b7280)' }}>Motor</label>
        <select value={selectedEngine} onChange={e => handleEngineChange(e.target.value as SummaryEngine)}
          style={{ width: '100%', fontSize: '12px', padding: '5px', border: '1px solid var(--zy-border, #d1d5db)', borderRadius: '4px', backgroundColor: 'var(--zy-card-bg, #fff)', color: 'var(--zy-text, #111827)' }}
        >
          <option value="gemini-gem">Gemini Skill</option>
          <option value="openai-compatible">API</option>
          <option value="chrome-local">Yerel AI</option>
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
    </div>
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
          {selectedEngine === 'gemini-gem' ? 'Gemini Skill ile Özetle' : selectedEngine === 'chrome-local' ? 'Yerel AI ile Özetle' : 'Şimdi Özetle'}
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
          {activeEngineRef.current==='chrome-local' && <p style={{fontSize:11}}>Yerel AI çalışma sekmesinde indirme ve işlem durumunu izleyebilirsiniz.</p>}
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
        <p>İşlem kullanıcı tarafından iptal edildi.</p>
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
                  let rawText = (isDual || hasTr) ? (result.summary.tr || '') : (result.summary.en || '');
                  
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

        {/* Meta bilgi */}
        <div style={{ fontSize: '11px', color: 'var(--zy-text-muted, #9ca3af)', display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--zy-border, #e5e7eb)', paddingTop: '8px' }}>
          <span>Motor: {engineLabels[result.providerId as SummaryEngine] || result.providerId}</span>
          {result.usage && <span>Tokens: {result.usage.inputTokens} / {result.usage.outputTokens}</span>}
        </div>
      </div>
    );
  }

  return null;
};



