'use strict';
const {normalize}=require('./media');
const fs=require('node:fs/promises');
const path=require('node:path');
const {idFor}=require('./media');
class ApiError extends Error {
  constructor(status,message){super(message);this.status=status;}
}
const imagePath=p=>typeof p==='string'&&/^\/[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(p)?p:'';
const yearOf=x=>(x.release_date||x.first_air_date||'').slice(0,4);
const titleOf=x=>x.title||x.name||'';
function chooseMatch(group,results){
  const n=normalize(group.title);
  const exact=results.filter(x=>[titleOf(x),x.original_title,x.original_name].some(t=>normalize(t)===n)
    &&(!group.year||yearOf(x)===group.year));
  // Never silently choose between remakes with the same name.
  return exact.length===1?exact[0]:null;
}
class TMDB {
  constructor(token,fetcher=fetch){this.token=token;this.fetcher=fetcher;this.last=0;this.queue=Promise.resolve();}
  async get(route,params={},signal){
    const task=this.queue.then(async()=>{
      if(signal?.aborted)throw new Error('Отменено');
      const wait=Math.max(0,180-(Date.now()-this.last));if(wait)await new Promise(r=>setTimeout(r,wait));
      this.last=Date.now();
      const url=new URL('https://api.themoviedb.org/3/'+route);
      for(const [k,v] of Object.entries(params))if(v!==''&&v!=null)url.searchParams.set(k,String(v));
      const headers={accept:'application/json'};
      if(/^[a-f0-9]{32}$/i.test(this.token))url.searchParams.set('api_key',this.token);
      else headers.Authorization='Bearer '+this.token;
      const timeout=AbortSignal.timeout(15000);
      const response=await this.fetcher(url,{headers,signal:signal?AbortSignal.any([signal,timeout]):timeout,redirect:'error'});
      if(!response.ok)throw new ApiError(response.status, response.status===401?'Проверьте ключ TMDB в настройках':response.status===429?'TMDB ограничил частоту запросов. Повторите позже.':'TMDB: HTTP '+response.status);
      return response.json();
    });
    this.queue=task.catch(()=>{});
    return task;
  }
  async verify(){await this.get('configuration');}
  async search(query,kind,year='',signal){
    const q=String(query).trim().slice(0,200);
    if(!q||!['movie','tv'].includes(kind))return [];
    const results=await this.get('search/'+kind,{query:q,language:'ru-RU',include_adult:false,[kind==='movie'?'year':'first_air_date_year']:year},signal);
    return (results.results||[]).filter(x=>Number.isInteger(x.id)).slice(0,20).map(x=>({...x,kind,title:titleOf(x),year:yearOf(x),poster:imagePath(x.poster_path)}));
  }
  async details(kind,id,signal){
    if(!['movie','tv'].includes(kind)||!Number.isSafeInteger(id)||id<=0)throw new Error('Некорректный идентификатор TMDB');
    const d=await this.get(kind+'/'+id,{language:'ru-RU',append_to_response:'credits'},signal);
    let fallback={};
    if(!d.overview||!d.poster_path||!d.backdrop_path){
      try{fallback=await this.get(kind+'/'+id,{language:'en-US'},signal);}catch(e){if(signal?.aborted)throw e;}
    }
    const cast=(d.credits?.cast||[]).slice(0,5).map(x=>x.name).filter(Boolean);
    const directors=[...new Set((d.credits?.crew||[]).filter(x=>x.job==='Director').map(x=>x.name))];
    const creators=(d.created_by||[]).map(x=>x.name);
    return {source:'TMDB',id,kind,title:titleOf(d)||titleOf(fallback),originalTitle:d.original_title||d.original_name||'',year:yearOf(d),overview:d.overview||fallback.overview||'',genres:(d.genres||[]).map(g=>g.name),cast,director:directors.join(', '),creators:creators.join(', '),poster:imagePath(d.poster_path||fallback.poster_path),backdrop:imagePath(d.backdrop_path||fallback.backdrop_path),rating:Number(d.vote_average)||0,runtime:d.runtime||d.episode_run_time?.[0]||0,updatedAt:Date.now()};
  }
  async match(group,signal){
    let results=await this.search(group.title,group.kind,group.year,signal);
    const hit=chooseMatch(group,results);
    return hit?this.details(hit.kind,hit.id,signal):null;
  }
}
async function cacheImage(dir,p,size,signal,fetcher=fetch){
  if(!imagePath(p)||!['w342','w500','w1280'].includes(size))return '';
  const name=idFor(size+p)+path.extname(p).toLowerCase();const dest=path.join(dir,name);
  try{const st=await fs.stat(dest);if(st.size>0)return name;}catch{}
  const res=await fetcher('https://image.tmdb.org/t/p/'+size+p,{signal:signal?AbortSignal.any([signal,AbortSignal.timeout(12000)]):AbortSignal.timeout(12000),redirect:'error'});
  if(!res.ok)throw new Error('Image '+res.status);
  if(!/^image\/(jpeg|png|webp)(?:;|$)/i.test(res.headers.get('content-type')||''))throw new Error('Unexpected image format');
  const max=12*1024*1024;
  if(Number(res.headers.get('content-length'))>max)throw new Error('Image too large');
  const chunks=[];let total=0;
  for await(const chunk of res.body){total+=chunk.length;if(total>max)throw new Error('Image too large');chunks.push(chunk);}
  await fs.mkdir(dir,{recursive:true});
  const tmp=dest+'.'+Math.random().toString(36).slice(2)+'.tmp';
  try{await fs.writeFile(tmp,Buffer.concat(chunks));await fs.rename(tmp,dest);}finally{await fs.rm(tmp,{force:true}).catch(()=>{});}
  return name;
}
class FreeMetadata {
  async match(g,signal){
    const get=async(url)=>{const timeout=AbortSignal.timeout(10000);const r=await fetch(url,{signal:signal?AbortSignal.any([signal,timeout]):timeout,headers:{'User-Agent':'WatchChoose/0.2.2 (https://github.com/MrMaca11an/watchchoose)'}});if(!r.ok)throw Error('Metadata HTTP '+r.status);return r.json();};
    if(g.kind==='tv'){
      try{
        const rows=await get('https://api.tvmaze.com/search/shows?q='+encodeURIComponent(g.title));
        const hits=rows.map(x=>x.show).filter(x=>normalize(x.name)===normalize(g.title)&&(!g.year||x.premiered?.slice(0,4)===g.year));
        if(hits.length===1&&hits[0].image?.original){
          const x=hits[0];const cast=await get('https://api.tvmaze.com/shows/'+x.id+'/cast').catch(()=>[]);
          return {source:'TVmaze',kind:'tv',title:x.name,year:x.premiered?.slice(0,4)||'',overview:(x.summary||'').replace(/<[^>]*>/g,''),genres:x.genres||[],cast:cast.slice(0,5).map(c=>c.person.name),director:'',posterUrl:x.image.original,updatedAt:Date.now()};
        }
      }catch(e){if(signal?.aborted)throw e;}
    }
    for(const lang of ['ru','en']){
      const u=new URL('https://'+lang+'.wikipedia.org/w/api.php');
      const query=g.title+' '+(g.year||'')+' '+(lang==='ru'?(g.kind==='tv'?'сериал':'фильм'):(g.kind==='tv'?'television series':'film'));
      for(const [k,v] of Object.entries({action:'query',generator:'search',gsrsearch:query,gsrlimit:'8',prop:'pageimages|extracts',piprop:'original',exintro:'1',explaintext:'1',format:'json'}))u.searchParams.set(k,v);
      const data=await get(u);const hits=Object.values(data.query?.pages||{}).filter(x=>{
        const title=x.title.replace(/\s*\([^)]*\)\s*$/,'');
        return normalize(title)===normalize(g.title)&&x.original?.source&&(!g.year||String(x.extract).includes(g.year))&&(g.kind==='tv'?/сериал|television series|TV series/i:/фильм|film|movie/i).test(x.extract||'');
      });
      if(hits.length===1){const x=hits[0];return {source:'Wikipedia',kind:g.kind,title:g.title,year:g.year,overview:(x.extract||'').slice(0,1200),genres:[],cast:[],director:'',posterUrl:x.original.source,updatedAt:Date.now()};}
    }
    return null;
  }
}
async function cacheFreeImage(dir,url,signal){
  const u=new URL(url);
  if(u.protocol!=='https:'||!['static.tvmaze.com','upload.wikimedia.org'].includes(u.hostname))return '';
  const res=await fetch(u,{redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(12000)]):AbortSignal.timeout(12000)});
  if(!res.ok)return '';
  const ext=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp'})[(res.headers.get('content-type')||'').split(';')[0]];
  if(!ext)return '';
  const name=idFor(url)+'.'+ext;const chunks=[];let total=0;
  for await(const chunk of res.body){total+=chunk.length;if(total>12*1024*1024)throw Error('Image too large');chunks.push(chunk);}
  await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,name),Buffer.concat(chunks));return name;
}
module.exports={FreeMetadata,cacheFreeImage,TMDB,chooseMatch,imagePath,cacheImage,ApiError};
