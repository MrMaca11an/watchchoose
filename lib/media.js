'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);

const VIDEO = /\.(mkv|mp4|avi|mov|wmv|m4v|webm|ts|m2ts|mpg|mpeg|vob|flv|ogv|3gp|rmvb|asf|divx)$/i;
const SKIP = /^(?:\$recycle\.bin|system volume information|windows|program files(?: \(x86\))?|programdata|appdata|node_modules|\.git|\.cache|recovery|boot|winsxs)$/i;
const EXTRA = /^(?:sample|trailer|featurette|extras?|bonus|сэмпл|трейлер)(?:$|[ ._-])/i;
const TECH = /(?:^|[ ._\-\[(])(?:\d{3,4}p|4k|uhd|bluray|b[dr]rip|web[ ._-]?(?:dl|rip)|hdtv|dvdrip|remux|x26[45]|h\.?26[45]|hevc|av1|hdr10\+?|dolby[ ._-]?vision|10bit|dts|aac|truehd|atmos)(?=$|[ ._\-\])])/i;
const EPISODE = /(?:^|[ ._\-\[(])(?:s(\d{1,2})[ ._-]*e(\d{1,3})(?:[ ._-]*e(\d{1,3}))?|(\d{1,2})x(\d{1,3})|сезон[ ._-]*(\d{1,2})[ ._-]*(?:серия|эпизод)[ ._-]*(\d{1,3}))(?=$|[ ._\-\])])/i;
const SEASON = /^(?:(?:season|сезон|s)[ ._-]*(\d{1,2})|(\d{1,2})[ ._-]*(?:season|сезон))$/i;
const clean = s => s.replace(/^[\s._\-\[\]()]+|[\s._\-\[\]()]+$/g,'').replace(/[._]+/g,' ').replace(/\s+/g,' ').trim();
const normalize = s => String(s || '').normalize('NFKC').toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{N}]/gu,'');
const idFor = s => crypto.createHash('sha256').update(s).digest('hex').slice(0,24);
function titleYear(raw){
  let base=raw.replace(/^\[[^\]]{1,40}\]\s*/,'');
  const tech=base.match(TECH);
  if(tech) base=base.slice(0,tech.index);
  // A year must be after some title text: "1917" and "2001 A Space Odyssey" remain titles.
  const years=[...base.matchAll(/[ ._\[(\-]((?:19|20)\d{2})(?=$|[ ._\])\-])/g)];
  const y=years.findLast(m=>m.index>0 && Number(m[1])<=new Date().getFullYear()+2 && clean(base.slice(0,m.index)));
  if(y) base=base.slice(0,y.index);
  return {title:clean(base),year:y?.[1]||''};
}
function parseMedia(file){
  const posixLike=file.replace(/\\/g,'/');
  const parts=posixLike.split('/'); const filename=parts.pop();
  const original=filename.replace(/\.[^.]+$/,'');
  const ep=original.match(EPISODE);
  let season=ep?Number(ep[1]||ep[4]||ep[6]):null;
  let episode=ep?Number(ep[2]||ep[5]||ep[7]):null;
  let endEpisode=ep?.[3]?Number(ep[3]):null;
  const seasonIndex=parts.findLastIndex(x=>SEASON.test(x));
  const parent=parts.at(-1)||'';
  let raw=ep?original.slice(0,ep.index):original;
  if(seasonIndex>=0 && !ep){
    const simple=original.match(/^(?:e(?:p(?:isode)?)?|серия|эпизод)?[ ._-]*(\d{1,3})(?:$|[ ._-])/i);
    if(simple){season=Number(parts[seasonIndex].match(SEASON)[1]||parts[seasonIndex].match(SEASON)[2]);episode=Number(simple[1]);raw=parts[seasonIndex-1]||original;}
  }
  if(season!==null && !clean(raw)) raw=seasonIndex>=0?(parts[seasonIndex-1]||parent):parent;
  const parsed=titleYear(raw);
  const title=parsed.title||clean(original)||filename;
  const kind=season!==null?'tv':'movie';
  const key=kind+'|'+normalize(title)+'|'+parsed.year;
  return {id:idFor(file),file,title,year:parsed.year,kind,season,episode,endEpisode,key,filename};
}
async function discoverDrives(platform=process.platform, run=exec, access=fs.access){
  if(platform!=='win32')return [];
  const ps=path.win32.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  try{
    const {stdout}=await run(ps,['-NoProfile','-NonInteractive','-Command','Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -in 2,3 } | Select-Object -ExpandProperty DeviceID'],{windowsHide:true,timeout:10000});
    return [...new Set(stdout.split(/\r?\n/).map(s=>s.trim()).filter(s=>/^[A-Z]:$/i.test(s)).map(s=>s+'\\'))];
  }catch{
    // Only system drive fallback; never probe network drive letters.
    const root=(process.env.SystemDrive||'C:')+'\\';
    try{await access(root);return [root];}catch{return [];}
  }
}
async function scanRoots(roots,{signal,onProgress=()=>{},minBytes=0}={}){
  const files=new Map(),failed=[],failedDirs=[],seen=new Set(),stats={directories:0,skipped:0,files:0};
  for(const root of roots){
    const queue=[root];
    while(queue.length){
      if(signal?.aborted) return {files:[...files.values()],failed,failedDirs,stats,cancelled:true};
      const dir=queue.pop();
      try{
        const real=await fs.realpath(dir);const key=process.platform==='win32'?real.toLowerCase():real;
        if(seen.has(key))continue;seen.add(key);
        const dh=await fs.opendir(dir);stats.directories++;
        for await(const entry of dh){
          if(signal?.aborted)return {files:[...files.values()],failed,failedDirs,stats,cancelled:true};
          if(entry.isSymbolicLink()||SKIP.test(entry.name)||EXTRA.test(entry.name))continue;
          const p=path.join(dir,entry.name);
          if(entry.isDirectory())queue.push(p);
          else if(entry.isFile()&&VIDEO.test(entry.name)){
            try{
              const st=await fs.stat(p);
              if(st.size<minBytes)continue;
              const k=process.platform==='win32'?p.toLowerCase():p;
              files.set(k,{...parseMedia(p),size:st.size,mtime:st.mtimeMs,root});
              stats.files=files.size;
            }catch{stats.skipped++;}
          }
        }
      }catch{stats.skipped++;failedDirs.push(dir);if(dir===root)failed.push(root);}
      if(stats.directories%25===0)onProgress({...stats,root});
    }
    onProgress({...stats,root});
  }
  return {files:[...files.values()],failed,failedDirs,stats,cancelled:false};
}
function groupFiles(files,existing={}){
  const groups=new Map();
  for(const f of files){
    if(!groups.has(f.key)){
      const meta=existing[f.key]||null;
      groups.set(f.key,{id:idFor(f.key),key:f.key,title:f.title,year:f.year,kind:f.kind,metadata:meta,files:[]});
    }
    groups.get(f.key).files.push(f);
  }
  for(const g of groups.values())g.files.sort((a,b)=>(a.season??0)-(b.season??0)||(a.episode??0)-(b.episode??0)||a.filename.localeCompare(b.filename,'ru',{numeric:true}));
  return [...groups.values()].sort((a,b)=>a.title.localeCompare(b.title,'ru',{numeric:true}));
}
function isInside(file,root){
  const rel=path.relative(root,file);
  return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));
}
module.exports={VIDEO,normalize,parseMedia,titleYear,discoverDrives,scanRoots,groupFiles,isInside,idFor};
