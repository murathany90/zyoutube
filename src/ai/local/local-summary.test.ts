import {afterEach,describe,expect,it,vi} from 'vitest';
import {packSegments,parseInsights,runLocalSummary,splitText} from './local-summary';
import {availability,summaryOptions} from './chrome-api';
import type {SummaryRequest} from '../types';
vi.mock('../cache',()=>({SummaryCache:{get:vi.fn(async()=>null),set:vi.fn(async()=>{})}}));
function req(languageCode='en',outputLanguage:'en'|'tr'|'tr-en'='tr-en'):SummaryRequest {
  return {taskId:'test',video:{videoId:'vid',title:'Power systems',url:'https://www.youtube.com/watch?v=vid'},
    transcript:{languageCode,sourceType:'manual',qualityLevel:'high',qualityReasons:[],segments:[
      {id:'1',sequence:1,startTimeMs:0,endTimeMs:1000,durationMs:1000,text:'FIRST '+ 'alpha '.repeat(12),cleanText:'FIRST '+ 'alpha '.repeat(12),languageCode},
      {id:'2',sequence:2,startTimeMs:1000,endTimeMs:2000,durationMs:1000,text:'LAST '+ 'beta '.repeat(12),cleanText:'LAST '+ 'beta '.repeat(12),languageCode}
    ]},options:{length:'standard',outputLanguage,includeSections:true,includeKeyIdeas:true,includeActionItems:true},engine:'chrome-local'};
}
afterEach(()=>{vi.unstubAllGlobals();vi.clearAllMocks();});
describe('Chrome local engine',()=>{
  it('checks modern APIs and explicitly declares output language',async()=>{
    vi.stubGlobal('Summarizer',{availability:vi.fn(async()=> 'available')});
    expect(await availability('Summarizer',summaryOptions())).toBe('available');
    expect(summaryOptions()).toMatchObject({outputLanguage:'en',expectedInputLanguages:['en']});
    vi.stubGlobal('LanguageModel',undefined);
    expect(await availability('LanguageModel')).toBe('missing');
  });
  it('splits oversized segments without dropping words or final timestamp',()=>{
    expect(splitText('alpha beta gamma delta',8).join('')).toBe('alpha beta gamma delta');
    const chunks=packSegments(req(),40);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks[0].start).toBe(0);
    expect(chunks.at(-1)?.end).toBe(2000);
    expect(chunks.map(c=>c.text).join(' ')).toContain('LAST');
  });
  it('produces bilingual output with measured token splitting and releases sessions',async()=>{
    const calls:string[]=[];
    const destroy=vi.fn();
    vi.stubGlobal('Summarizer',{create:vi.fn(async()=>({destroy,inputQuota:20,measureInputUsage:async(t:string)=>Math.ceil(t.length/4),summarize:async(t:string)=>{calls.push(t);return t.includes('LAST')?'last detail':t.includes('FIRST')?'first detail':'other detail';}}))});
    vi.stubGlobal('Translator',{create:vi.fn(async()=>({destroy,translate:async(t:string)=>'TR '+t}))});
    const result=await runLocalSummary(req(),new AbortController().signal,()=>{}, {cache:false,structured:false});
    expect(result.providerId).toBe('chrome-local');
    expect(result.summary.en).toBeTruthy();
    expect(result.summary.tr).toMatch(/^TR /);
    expect(calls.some(t=>t.includes('LAST'))).toBe(true);
    expect(calls.every(t=>Math.ceil(t.length/4)<=18)).toBe(true);
    expect(result.sections.at(-1)?.endTimeMs).toBe(2000);
    expect(destroy).toHaveBeenCalledTimes(2);
  });
  it('translates Turkish source to English locally',async()=>{
    const inputs:string[]=[];
    vi.stubGlobal('Translator',{create:vi.fn(async()=>({destroy:()=>{},translate:async(t:string)=>'EN '+t}))});
    vi.stubGlobal('Summarizer',{create:vi.fn(async()=>({destroy:()=>{},summarize:async(t:string)=>{inputs.push(t);return 'summary';}}))});
    const r=await runLocalSummary(req('tr','en'),new AbortController().signal,()=>{}, {cache:false,structured:false});
    expect(inputs[0]).toMatch(/^EN /);
    expect(r.summary.tr).toBeUndefined();
  });
  it('honors cancellation and cleans up the model',async()=>{
    const ctrl=new AbortController();const destroy=vi.fn();
    vi.stubGlobal('Summarizer',{create:vi.fn(async()=>({destroy,summarize:async()=>{ctrl.abort();return 'late';}}))});
    await expect(runLocalSummary(req('en','en'),ctrl.signal,()=>{}, {cache:false,structured:false})).rejects.toBeDefined();
    expect(destroy).toHaveBeenCalledOnce();
  });
  it('validates structured extraction and rejects invalid JSON',()=>{
    expect(parseInsights('{"terms":[{"term":"relay","explanation":"protection"},{"term":4}],"actions":["test",2]}')).toEqual({terms:[{term:'relay',explanation:'protection'}],actions:['test']});
    expect(()=>parseInsights('invalid')).toThrow();
  });
});
