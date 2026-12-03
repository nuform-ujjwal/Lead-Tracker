import {Mic,Sparkles,Square} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {supabase} from './supabaseClient';
import {Btn,Field,Select} from './ui';
import type {Lead} from './types';

type DraftFields=Partial<Pick<Lead,'name'|'company'|'designation'|'email'|'phone'|'painPoint'|'remarks'|'nextAction'>>;
type SpeechResult={isFinal:boolean;0:{transcript:string}};
type SpeechRecognizer={
 lang:string;
 continuous:boolean;
 interimResults:boolean;
 onresult:((event:{resultIndex:number;results:ArrayLike<SpeechResult>})=>void)|null;
 onerror:((event:{error:string})=>void)|null;
 onend:(()=>void)|null;
 start:()=>void;
 stop:()=>void;
 abort:()=>void;
};
type SpeechWindow=Window&{
 SpeechRecognition?:new()=>SpeechRecognizer;
 webkitSpeechRecognition?:new()=>SpeechRecognizer;
};

export function LeadDraft({onDraft,onEdit,startOpen=false}:{onDraft:(draft:DraftFields)=>void;onEdit:()=>void;startOpen?:boolean}){
 const [notes,setNotes]=useState(''),[language,setLanguage]=useState('en-IN'),[recording,setRecording]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('');
 const recognition=useRef<SpeechRecognizer|null>(null);
 const request=useRef<AbortController|null>(null);
 const speech=window as SpeechWindow;
 const Recognizer=speech.SpeechRecognition||speech.webkitSpeechRecognition;
 useEffect(()=>()=>{request.current?.abort();const running=recognition.current;if(running){running.onend=null;running.onerror=null;running.onresult=null;running.abort();}},[]);

 function speak(){
  if(recording){recognition.current?.stop();return;}
  if(!Recognizer)return;
  const current=new Recognizer();
  current.lang=language;
  current.continuous=true;
  current.interimResults=false;
  current.onresult=event=>{
   const text=Array.from(event.results).slice(event.resultIndex).filter(result=>result.isFinal).map(result=>result[0].transcript.trim()).filter(Boolean).join(' ');
   if(text){setNotes(previous=>[previous.trimEnd(),text].filter(Boolean).join(' ').slice(0,5000));onEdit();}
  };
  current.onerror=({error:reason})=>{
   const problems:Record<string,string>={
    'not-allowed':'Microphone access is blocked. Allow it in your browser or type your notes.',
    'audio-capture':'No microphone is available. You can still type your notes.',
    'no-speech':'No speech was detected. Try again or type your notes.',
   };
   if(reason!=='aborted')setError(problems[reason]||'Dictation stopped. Try again or type your notes.');
  };
  current.onend=()=>{recognition.current=null;setRecording(false);};
  setError('');setStatus('');
  try{current.start();recognition.current=current;setRecording(true);}
  catch{setError('Could not start dictation. Try again or type your notes.');}
 }

 async function generate(){
  if(!supabase||busy||notes.trim().length<10||recording)return;
  const pending=new AbortController();
  request.current=pending;
  setBusy(true);setStatus('');setError('');
  try{
   const {data}=await supabase.auth.getSession();
   if(!data.session)throw Error('Sign in again to draft a lead.');
   const response=await fetch('/api/lead-draft',{
    method:'POST',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},
    body:JSON.stringify({notes}),
    signal:pending.signal,
   });
   const payload=await response.json().catch(()=>null);
   if(!response.ok||!payload?.draft)throw Error(payload?.error||'Could not draft the lead. Try again.');
   onDraft(payload.draft);
   setStatus('Draft filled in below. Review the details before saving.');
  }catch(problem){
   if(!pending.signal.aborted)setError(problem instanceof Error?problem.message:'Could not draft the lead. Try again.');
  }finally{
   if(!pending.signal.aborted)setBusy(false);
   request.current=null;
  }
 }

 return <details className="lead-draft" open={startOpen||undefined}>
  <summary><Sparkles size={17}/> Draft with Claude</summary>
  <div className="lead-draft-body">
   <Field label="Conversation notes"><textarea rows={4} maxLength={5000} disabled={busy} value={notes} onChange={event=>{setNotes(event.target.value);onEdit();setStatus('');}} placeholder="Who did you speak with, what did they need, and what did you agree to do next?"/></Field>
   <div className="toolbar lead-draft-actions">
    <Btn onClick={speak} disabled={!Recognizer||busy}>{recording?<Square size={16}/>:<Mic size={16}/>} {recording?'Stop dictation':'Speak'}</Btn>
    {Recognizer&&<Select label="Dictation language" value={language} disabled={busy||recording} options={[{value:'en-IN',label:'English (India)'},{value:'hi-IN',label:'Hindi'}]} onChange={setLanguage}/>}
    <Btn kind="primary" disabled={!supabase||busy||recording||notes.trim().length<10} onClick={()=>void generate()}>{busy?'Drafting…':'Generate draft'}</Btn>
   </div>
   {recording&&<small role="status">Listening…</small>}
   {!Recognizer&&<small>Dictation is unavailable in this browser. You can type or paste your notes.</small>}
   <small>Submitted notes are sent to Claude.</small>
   {status&&<p role="status">{status}</p>}
   {error&&<p className="error" role="alert">{error}</p>}
  </div>
 </details>;
}
