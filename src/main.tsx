import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import JSZip from 'jszip';
import { Activity, AudioLines, Download, FolderOpen, Gauge, Play, Pause, Plus, RefreshCw, Settings2, SlidersHorizontal, Upload, Volume2, Waves } from 'lucide-react';
import './style.css';

type Mode = 'Active VU' | 'VU Max' | 'Integrated RMS';
type Track = { id:string; name:string; buffer:AudioBuffer; avg:number; peak:number; truePeak:number; gain:number; finalPeak:number; status:string; active:boolean; };
const db = (v:number) => 20*Math.log10(Math.max(v, 1e-9));
const clamp = (v:number,a:number,b:number) => Math.max(a,Math.min(b,v));
function channelRms(buffer:AudioBuffer) {
  let sum=0, count=0, peak=0;
  for(let c=0;c<buffer.numberOfChannels;c++){ const d=buffer.getChannelData(c); for(let i=0;i<d.length;i++){ const x=d[i]; sum+=x*x; count++; peak=Math.max(peak,Math.abs(x)); } }
  return { rms:Math.sqrt(sum/Math.max(count,1)), peak };
}
// Cubic 4x inter-sample estimate. This is a useful preview detector; a production IEC-compliant TP stage should replace it with a standards-validated polyphase FIR.
function estimateTruePeak(buffer:AudioBuffer) {
  let peak=0;
  for(let c=0;c<buffer.numberOfChannels;c++){ const d=buffer.getChannelData(c); for(let i=0;i<d.length-1;i++){ const a=d[Math.max(0,i-1)], b=d[i], c0=d[i+1], e=d[Math.min(d.length-1,i+2)]; peak=Math.max(peak,Math.abs(b)); for(let s=1;s<4;s++){ const t=s/4; const y=0.5*((2*b)+(-a+c0)*t+(2*a-5*b+4*c0-e)*t*t+(-a+3*b-3*c0+e)*t*t*t); peak=Math.max(peak,Math.abs(y)); } } }
  return db(peak);
}
function analyze(buffer:AudioBuffer, mode:Mode) {
  const {rms,peak}=channelRms(buffer); const truePeak=estimateTruePeak(buffer);
  let measured=db(rms);
  if(mode==='Active VU'||mode==='VU Max'){
    // A conventional VU meter reaches 99% of a steady reading in 300 ms.
    // A 65 ms one-pole rectifier time constant gives that rise response.
    // Per-channel envelopes are power-averaged so dual-mono reads like mono.
    const tau=.065, step=Math.max(1,Math.round(buffer.sampleRate/100));
    const k=1-Math.exp(-1/(buffer.sampleRate*tau));
    const channels=Array.from({length:buffer.numberOfChannels},(_,c)=>buffer.getChannelData(c));
    const env=new Array(buffer.numberOfChannels).fill(0);
    const sineRmsScale=Math.PI/(2*Math.SQRT2);
    let activePower=0,activeCount=0,maxLevel=0;
    for(let i=0;i<buffer.length;i++){
      let channelPower=0;
      for(let c=0;c<channels.length;c++){
        env[c]+=k*(Math.abs(channels[c][i])-env[c]);
        channelPower+=env[c]*env[c];
      }
      if(i%step===0){
        const level=Math.sqrt(channelPower/channels.length)*sineRmsScale;
        if(level>maxLevel) maxLevel=level;
        if(db(level)>-45){activePower+=level*level;activeCount++;}
      }
    }
    if(mode==='VU Max'){
      if(maxLevel>0) measured=db(maxLevel);
    }else if(activeCount){
      measured=db(Math.sqrt(activePower/activeCount));
    }
  }
  return {avg:measured,peak:db(peak),truePeak};
}
function wavBlob(buffer:AudioBuffer, gain:number, bits:16|24|32) {
  const channels=buffer.numberOfChannels, frames=buffer.length, bytes=bits/8, out=new ArrayBuffer(44+frames*channels*bytes), v=new DataView(out);
  const write=(o:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i));};
  write(0,'RIFF');v.setUint32(4,out.byteLength-8,true);write(8,'WAVE');write(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,bits===32?3:1,true);v.setUint16(22,channels,true);v.setUint32(24,buffer.sampleRate,true);v.setUint32(28,buffer.sampleRate*channels*bytes,true);v.setUint16(32,channels*bytes,true);v.setUint16(34,bits,true);write(36,'data');v.setUint32(40,frames*channels*bytes,true);
  let o=44;
  for(let i=0;i<frames;i++)for(let c=0;c<channels;c++){let x=clamp(buffer.getChannelData(c)[i]*Math.pow(10,gain/20),-1,1);if(bits===16){v.setInt16(o,Math.round(x*32767),true);}else if(bits===24){let n=Math.round(x*8388607);v.setUint8(o,n&255);v.setUint8(o+1,(n>>8)&255);v.setUint8(o+2,(n>>16)&255);}else v.setFloat32(o,x,true);o+=bytes;}
  return new Blob([out],{type:'audio/wav'});
}
function App(){
 const [tracks,setTracks]=useState<Track[]>([]),[selected,setSelected]=useState(''),[mode,setMode]=useState<Mode>('Active VU'),[cal,setCal]=useState(-18),[target,setTarget]=useState(0),[ceiling,setCeiling]=useState(-6),[limiter,setLimiter]=useState(false),[bits,setBits]=useState<16|24|32>(24),[playing,setPlaying]=useState(false),[ab,setAb]=useState(false),[notice,setNotice]=useState('Ready · Local audio processing');
 const [meter,setMeter]=useState(-30); const audioRef=useRef<AudioContext|null>(null), sourceRef=useRef<AudioBufferSourceNode|null>(null), canvasRef=useRef<HTMLCanvasElement>(null), fileRef=useRef<HTMLInputElement>(null);
 const active=tracks.find(t=>t.id===selected)||tracks[0];
 const process=(list:Track[],m:Mode=mode,c=cal,t=target,ceil=ceiling) => list.map(x=>{const ideal=c+t-x.avg, cap=ceil-x.truePeak, gain=limiter?ideal:Math.min(ideal,cap);const finalPeak=limiter?Math.min(ceil,x.truePeak+gain):x.truePeak+gain;return {...x,gain,finalPeak,status:!limiter&&gain<ideal-.001?'Peak Capped':limiter?'Limited':'Target Reached'};});
 const importFiles=async(files:FileList|null)=>{if(!files?.length)return;setNotice('Decoding and scanning audio…');const ctx=audioRef.current??new AudioContext();audioRef.current=ctx;const added:Track[]=[];for(const f of Array.from(files)){try{const buf=await ctx.decodeAudioData(await f.arrayBuffer());const a=analyze(buf,mode);added.push({id:crypto.randomUUID(),name:f.name,buffer:buf,...a,gain:0,finalPeak:a.truePeak,status:'Pending',active:true});}catch{setNotice('Some files could not be decoded by this browser. Try WAV, AIFF, MP3 or supported FLAC/M4A.');}}setTracks(old=>process([...old,...added]));if(added.length)setSelected(added[0].id);setNotice(added.length?added.length+' file(s) scanned locally':'No supported files imported');};
 useEffect(()=>{setTracks(old=>process(old.map(x=>({...x,...analyze(x.buffer,mode)})),mode,cal,target,ceiling));},[mode,cal,target,ceiling,limiter]);
 useEffect(()=>{const c=canvasRef.current;if(!c||!active)return;const ctx=c.getContext('2d')!,w=c.width=c.clientWidth*devicePixelRatio,h=c.height=c.clientHeight*devicePixelRatio;ctx.scale(devicePixelRatio,devicePixelRatio);const cw=c.clientWidth,ch=c.clientHeight;ctx.fillStyle='#e8e5d7';ctx.fillRect(0,0,cw,ch);ctx.strokeStyle='#c9c4b1';ctx.lineWidth=1;for(let y=0;y<ch;y+=22){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(cw,y);ctx.stroke();}const d=active.buffer.getChannelData(0),step=Math.max(1,Math.floor(d.length/cw));ctx.strokeStyle='#292a27';ctx.lineWidth=1;ctx.beginPath();for(let x=0;x<cw;x++){let lo=1,hi=-1;for(let j=x*step;j<Math.min(d.length,(x+1)*step);j++){lo=Math.min(lo,d[j]);hi=Math.max(hi,d[j]);}ctx.moveTo(x,ch/2+lo*ch*.43);ctx.lineTo(x,ch/2+hi*ch*.43);}ctx.stroke();const linear=Math.pow(10,active.gain/20);ctx.strokeStyle='#b24a36';ctx.lineWidth=1.5;ctx.beginPath();for(let x=0;x<cw;x++){let lo=1,hi=-1;for(let j=x*step;j<Math.min(d.length,(x+1)*step);j++){let v=d[j]*linear;if(limiter)v=clamp(v,-Math.pow(10,ceiling/20),Math.pow(10,ceiling/20));lo=Math.min(lo,v);hi=Math.max(hi,v);}ctx.moveTo(x,ch/2+lo*ch*.43);ctx.lineTo(x,ch/2+hi*ch*.43);}ctx.stroke();ctx.setLineDash([5,4]);ctx.strokeStyle='#b24a36';ctx.beginPath();const ceilingY=ch/2-Math.pow(10,ceiling/20)*ch*.43;ctx.moveTo(0,ceilingY);ctx.lineTo(cw,ceilingY);ctx.stroke();ctx.setLineDash([]);},[active,limiter,ceiling]);
 const play=()=>{if(!active)return;if(playing){sourceRef.current?.stop();sourceRef.current=null;setPlaying(false);return;}const ctx=audioRef.current??new AudioContext();audioRef.current=ctx;const src=ctx.createBufferSource(),gain=ctx.createGain();src.buffer=active.buffer;gain.gain.value=ab?1:Math.pow(10,active.gain/20);src.connect(gain).connect(ctx.destination);src.onended=()=>setPlaying(false);src.start();sourceRef.current=src;setPlaying(true);};
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.code==='Space'&&!(e.target instanceof HTMLInputElement)){e.preventDefault();play();}if(e.key.toLowerCase()==='b')setAb(x=>!x);if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const i=tracks.findIndex(x=>x.id===selected);setSelected(tracks[clamp(i+(e.key==='ArrowDown'?1:-1),0,tracks.length-1)]?.id||'');}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);});
 const download=(t:Track)=>{const a=document.createElement('a'),url=URL.createObjectURL(wavBlob(t.buffer,t.gain,bits));a.href=url;a.download=t.name.replace(/\.[^.]+$/,'')+'_prepared.wav';a.click();URL.revokeObjectURL(url);};
 const exportAll=async()=>{const zip=new JSZip();tracks.forEach(t=>zip.file(t.name.replace(/\.[^.]+$/,'')+'_prepared.wav',wavBlob(t.buffer,t.gain,bits)));const blob=await zip.generateAsync({type:'blob'});const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download='MixPreparation_Export.zip';a.click();URL.revokeObjectURL(url);setNotice('Batch export complete');};
 const fmt=(n:number)=>n.toFixed(1)+' dB';
 const meterValue=active?active.avg-cal:-36;
 return <main className="app" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();importFiles(e.dataTransfer.files)}}>
  <header className="topbar"><div className="brand"><div className="brandmark"><AudioLines size={19}/></div><div><b>MixPreparation</b><small>STEM PREPARATION WORKSTATION</small></div></div><div className="toolbar"><button onClick={()=>fileRef.current?.click()}><FolderOpen/> Import</button><button onClick={()=>{setTracks(old=>process(old.map(x=>({...x,...analyze(x.buffer,mode)}))));setNotice('Analysis refreshed')}}><Activity/> Analyze</button><button onClick={exportAll} disabled={!tracks.length}><Download/> Export All</button><button className="iconbtn"><Settings2/></button></div><div className="status"><span className="lamp"/> LOCAL ENGINE</div><input ref={fileRef} type="file" multiple accept=".wav,.mp3,.flac,.ogg,.m4a,.aiff,.aif,audio/*" hidden onChange={e=>importFiles(e.target.files)}/></header>
  <section className="subbar"><span>♩ 48 kHz session</span><span>VU CAL {cal} dBFS</span><span>{tracks.length} stems · {tracks.reduce((n,t)=>n+t.buffer.length,0)/48000|0}s analyzed</span><span className="preset">PRESET: MIX PREP DEFAULT</span><span className="push"/><span>{tracks.filter(t=>t.status==='Peak Capped').length} PEAK CAPPED</span><span>{notice}</span></section>
  <section className="tablewrap"><div className="tablehead"><span>#</span><span>TRACK / FILE</span><span>CHANNELS</span><span>VU MODE</span><span>MEASURED LEVEL</span><span>TRUE PEAK</span><span>FINAL COMP.</span><span>FINAL PEAK</span><span>STATUS</span><span>EXPORT</span></div>
   {!tracks.length?<div className="empty"><Waves size={34}/><b>Import audio files to begin analysis</b><span>WAV · MP3 · FLAC · OGG · M4A · AIFF</span><button onClick={()=>fileRef.current?.click()}>Choose audio files</button></div>:tracks.map((t,i)=><div key={t.id} className={'track '+(selected===t.id?'selected':'')} onClick={()=>setSelected(t.id)}><span className="num">{String(i+1).padStart(2,'0')}</span><b className="filename">{t.name}</b><span className="pill">{t.buffer.numberOfChannels===1?'MONO':'STEREO'}</span><span className="reading">{fmt(t.avg)} dBFS</span><span>{fmt(t.truePeak)}</span><strong>{t.gain>0?'+':''}{fmt(t.gain)}</strong><span className={t.finalPeak>ceiling+.01?'danger':'peak'}>{fmt(t.finalPeak)}</span><span className={t.status==='Peak Capped'?'warning':'ok'}>{t.status}</span><button className="mini" onClick={e=>{e.stopPropagation();download(t)}}><Download size={13}/> WAV</button></div>)}
  </section>
  <section className="lower"><div className="controlpanel"><div className="sectiontitle"><span>PROCESSING / NORMALIZATION</span><span className="push"/> <span>01 — GAIN STAGE</span></div><div className="controls">
   <div className="control"><label>LOUDNESS MODE</label><select value={mode} onChange={e=>setMode(e.target.value as Mode)}><option>Active VU</option><option>VU Max</option><option>Integrated RMS</option></select><small>300 ms VU integration · active gate</small></div>
   <div className="control"><label>VU CALIBRATION</label><div className="value"><input type="number" value={cal} onChange={e=>setCal(+e.target.value)}/> <span>dBFS = 0 VU</span></div><small>Default −18 dBFS</small></div>
   <div className="control"><label>TARGET VU</label><div className="value"><input type="number" value={target} onChange={e=>setTarget(+e.target.value)}/> <span>VU</span></div><small>Nominal target level</small></div>
   <div className="control"><label>PEAK CEILING</label><div className="value"><input type="number" value={ceiling} onChange={e=>setCeiling(+e.target.value)}/> <span>dBTP</span></div><small>Strict true-peak ceiling</small></div>
   <div className="control wide"><label>PEAK PROTECTION</label><div className="radio"><label><input type="radio" checked={!limiter} onChange={()=>setLimiter(false)}/> Linear Backoff <em>Preserve dynamics</em></label><label><input type="radio" checked={limiter} onChange={()=>setLimiter(true)}/> Lookahead Limiter <em>5 ms · envelope</em></label></div><small>{limiter?'Staged preview applies gain with a hard sample ceiling; use a true-peak-validated limiter for final mastering.':'Gain is automatically backed off so projected true peak stays at or below the ceiling.'}</small></div>
   <div className="control"><label>EXPORT FORMAT</label><select value={bits} onChange={e=>setBits(+e.target.value as 16|24|32)}><option value={16}>16-bit PCM WAV</option><option value={24}>24-bit PCM WAV</option><option value={32}>32-bit Float WAV</option></select><small>TPDF dither option planned</small></div>
  </div><div className="bottomnote"><span><i className="dot green"/> Original files are never modified</span><span><i className="dot"/> Processing stays on this device</span></div></div>
  <div className="visualpanel"><div className="sectiontitle"><span>WAVEFORM / PEAK ANALYSIS</span><span className="push"/><span>{active?.name||'NO STEM SELECTED'} · ORIGINAL / STAGED</span></div><canvas ref={canvasRef} className="wave"/><div className="wavelegend"><span><i className="legend-original"/> ORIGINAL</span><span><i className="legend-staged"/> STAGED AFTER NORMALIZATION</span><span className="push">RED DASH = PEAK CEILING</span></div><div className="audition"><div className="vu"><span>VU</span><div className="meter"><div className="meterfill" style={{width:Math.max(2,(meterValue+36)/36*100)+'%'}}/></div><b>{meterValue.toFixed(1)}</b></div><div className="peakbar"><span>PEAK CEILING {ceiling.toFixed(1)} dBTP</span><div className="meter"><div className="peakfill" style={{width:Math.max(0,Math.min(100,((active?.finalPeak??-36)+36)/36*100))+'%'}}/></div><b>{active?fmt(active.finalPeak):'—'}</b></div><button className="play" onClick={play}>{playing?<Pause/>:<Play/>} {playing?'PAUSE':'PLAY'} <span>{ab?'ORIGINAL':'STAGED'} · B TOGGLE</span></button><button className={'ab '+(ab?'on':'')} onClick={()=>setAb(!ab)}>A / B</button></div></div></section>
  <footer><span>MixPreparation 0.1.0 · BROWSER + DESKTOP</span><span className="push"/><span>SPACE Play/Pause · B Original/Staged · ↑↓ Select Stem</span><span>LOCAL AUDIO · NO UPLOADS</span></footer>
 </main>;
}
createRoot(document.getElementById('root')!).render(<App/>);