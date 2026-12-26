'use strict';
const {app,BrowserWindow,ipcMain,dialog,safeStorage,protocol,net,shell,session}=require('electron');
const fs=require('node:fs/promises');
const fsSync=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {pathToFileURL}=require('node:url');
const {scanRoots,discoverDrives,groupFiles,isInside,VIDEO}=require('./lib/media');
const {TMDB,cacheImage,FreeMetadata,cacheFreeImage}=require('./lib/tmdb');
const {fresh,readStore,writer}=require('./lib/storage');
const {findVlc,launchVlc}=require('./lib/vlc');

protocol.registerSchemesAsPrivileged([{scheme:'watch-art',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
const smoke=process.argv.includes('--smoke-test');
if(smoke)app.setPath('userData',fsSync.mkdtempSync(path.join(os.tmpdir(),'watchchoose-smoke-')));
const gotLock=app.requestSingleInstanceLock();
let win,state=fresh(),save=async()=>{},controller=null,progress=null,artDir='',groups=[],vlcPath='',settingsBusy=false;
const MAX_AGE=30*24*3600*1000;
const settingsUrl='https://www.themoviedb.org/settings/api';
const vlcUrl='https://www.videolan.org/vlc/';
const tmdbUrl='https://www.themoviedb.org/';
function emit(channel,payload){if(win&&!win.isDestroyed())win.webContents.send(channel,payload);}
function rebuild(){groups=groupFiles(state.files,state.metadata);}
function snapshot(){
  return {roots:state.roots,groups,hasToken:!!state.token,vlc:vlcPath||state.vlc,favorites:state.favorites,history:state.history,minBytes:state.minBytes,autoScan:state.autoScan,progress};
}
function notify(){emit('library:update',snapshot());}
function update(p){progress=p;emit('library:progress',p);}
function api(){
  if(!state.token)return new FreeMetadata();
  if(!safeStorage.isEncryptionAvailable())throw Error('Защищённое хранилище недоступно');
  try{return new TMDB(safeStorage.decryptString(Buffer.from(state.token,'base64')));}catch{throw Error('Не удалось расшифровать ключ TMDB. Введите его заново.');}
}
function idle(){if(controller||settingsBusy)throw Error('Дождитесь текущей операции или остановите сканирование.');}
function trusted(event){
  if(!win||win.isDestroyed()||event.sender!==win.webContents||event.senderFrame?.routingId!==win.webContents.mainFrame.routingId||event.senderFrame?.processId!==win.webContents.mainFrame.processId)throw Error('Запрос отклонён');
}
function handle(name,fn){ipcMain.handle(name,async(event,...args)=>{trusted(event);return fn(...args);});}
function group(key){const g=groups.find(x=>x.key===key);if(!g)throw Error('Объект не найден');return g;}
async function cacheArtwork(m,signal){
  if(m.posterUrl){try{m.posterCache=await cacheFreeImage(artDir,m.posterUrl,signal);}catch{}return m;}
  const jobs=[['posterCache',m.poster,'w500'],['backdropCache',m.backdrop,'w1280']];
  await Promise.all(jobs.map(async([field,p,size])=>{
    if(!p)return;
    try{m[field]=await cacheImage(artDir,p,size,signal);}catch{/* Online artwork remains usable. */}
  }));
  return m;
}
function addRoots(paths){state.roots=[...new Set([...state.roots,...paths])];}
async function runScan({refresh=false,automatic=false}={}){
  idle();controller=new AbortController();const signal=controller.signal;
  let matched=0,unmatched=0,errors=0,warning='';
  try{
    if(!state.roots.length)throw Error('Сначала добавьте папку или выберите сканирование дисков.');
    update({phase:'scan',files:0,directories:0,skipped:0});
    const r=await scanRoots(state.roots,{signal,minBytes:state.minBytes,onProgress:p=>update({phase:'scan',...p})});
    if(r.cancelled)return {cancelled:true,...snapshot()};
    // Preserve previous entries on offline/unavailable roots; absence from a successfully scanned root removes an entry.
    const found=new Set(r.files.map(x=>process.platform==='win32'?x.file.toLowerCase():x.file));
    const offline=state.files.filter(f=>r.failedDirs.some(dir=>isInside(f.file,dir))&&!found.has(process.platform==='win32'?f.file.toLowerCase():f.file));
    state.files=[...r.files,...offline.map(f=>({...f,offline:true}))];
    rebuild();await save(state);notify();
    if(r.failed.length)warning='Недоступные источники: '+r.failed.join(', ')+'. Сохранён предыдущий индекс.';
    else if(r.failedDirs.length)warning='Пропущено недоступных папок: '+r.failedDirs.length;
    let client=null;
    try{client=api();}catch(e){warning=e.message;}
    const total=groups.length;
    if(client&&!smoke){
      for(let i=0;i<total;i++){
        if(signal.aborted)break;
        const g=groups[i];
        update({phase:'metadata',done:i,total,matched,unmatched,errors,title:g.title});
        let m=state.metadata[g.key];
        try{
          if(!m||!m.posterCache||refresh||Date.now()-(m.updatedAt||0)>MAX_AGE){
            if(!m&&automatic&&!refresh&&Date.now()-(state.attempts[g.key]||0)<24*3600*1000){unmatched++;continue;}
            let result=m?.id&&client.details?await client.details(m.kind,m.id,signal):await client.match(g,signal);
            if(!result&&!(client instanceof FreeMetadata))result=await new FreeMetadata().match(g,signal);
            state.attempts[g.key]=Date.now();
            if(result){m=await cacheArtwork(result,signal);state.metadata[g.key]=m;g.metadata=m;}
          }else if(!m.posterCache||!m.backdropCache){
            await cacheArtwork(m,signal);
          }
          if(m)matched++;else unmatched++;
        }catch(e){
          if(signal.aborted)break;
          errors++;warning=e.message;
          if(e.status===401||e.status===403||e.status===429)break;
        }
        if(i%12===0){await save(state);notify();}
      }
    }else unmatched=groups.filter(g=>!g.metadata).length;
    await save(state);return {cancelled:signal.aborted,warning,matched,unmatched,errors,skipped:r.stats.skipped,...snapshot()};
  }finally{controller=null;progress=null;rebuild();update(null);notify();}
}
function register(){
  handle('library:get',()=>snapshot());
  handle('sources:add',async()=>{
    idle();settingsBusy=true;
    try{const r=await dialog.showOpenDialog(win,{properties:['openDirectory','multiSelections'],title:'Выберите папки с фильмами или корень диска'});
      if(!r.canceled){addRoots(r.filePaths);await save(state);}return {added:!r.canceled,...snapshot()};
    }finally{settingsBusy=false;}
  });
  handle('sources:drives',async()=>{
    idle();settingsBusy=true;
    try{
      const roots=await discoverDrives();
      if(!roots.length)throw Error('Локальные диски не обнаружены. Добавьте папку вручную.');
      const r=await dialog.showMessageBox(win,{type:'question',buttons:['Сканировать','Отмена'],defaultId:0,cancelId:1,title:'Сканирование локальных дисков',message:'Добавить все найденные локальные диски?',detail:roots.join('   ')+'\nБудут прочитаны имена видеофайлов. Системные папки пропускаются. Файлы не изменяются.'});
      if(r.response===0){addRoots(roots);await save(state);}
      return {added:r.response===0,...snapshot()};
    }finally{settingsBusy=false;}
  });
  handle('sources:remove',async(root)=>{
    idle();if(!state.roots.includes(root))throw Error('Источник не найден');
    state.roots=state.roots.filter(x=>x!==root);
    state.files=state.files.filter(f=>state.roots.some(r=>isInside(f.file,r))).map(f=>({...f,root:state.roots.find(r=>isInside(f.file,r))}));
    rebuild();await save(state);notify();return snapshot();
  });
  handle('sources:defaults',async()=>{
    idle();const roots=[app.getPath('videos'),app.getPath('downloads')];addRoots(roots);await save(state);return snapshot();
  });
  handle('library:scan',opts=>runScan({refresh:opts?.refresh===true}));
  handle('library:cancel',()=>{controller?.abort();return true;});
  handle('settings:token',async(value)=>{
    idle();settingsBusy=true;
    try{
      const token=typeof value==='string'?value.trim():'';
      if(!token){state.token='';await save(state);return snapshot();}
      if(token.length>4096||/\s/.test(token))throw Error('Некорректный формат ключа');
      if(!safeStorage.isEncryptionAvailable())throw Error('Защищённое хранилище недоступно');
      await new TMDB(token).verify();
      state.token=safeStorage.encryptString(token).toString('base64');await save(state);return snapshot();
    }finally{settingsBusy=false;}
  });
  handle('settings:minSize',async(bytes)=>{
    idle();if(![0,50*1024*1024,150*1024*1024,500*1024*1024].includes(bytes))throw Error('Некорректный размер');
    state.minBytes=bytes;await save(state);return snapshot();
  });
  handle('settings:autoScan',async(value)=>{idle();if(typeof value!=='boolean')throw Error('Некорректное значение');state.autoScan=value;await save(state);return snapshot();});
  handle('settings:vlc',async()=>{
    idle();settingsBusy=true;
    try{
      const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'VLC',extensions:process.platform==='win32'?['exe']:['*']}]});
      if(!r.canceled){if(!/^vlc(?:\.exe)?$/i.test(path.basename(r.filePaths[0])))throw Error('Выберите vlc.exe');state.vlc=r.filePaths[0];vlcPath=state.vlc;await save(state);}
      return snapshot();
    }finally{settingsBusy=false;}
  });
  handle('external:open',async(which)=>{
    const urls={tmdb:settingsUrl,vlc:vlcUrl,attribution:tmdbUrl};if(!urls[which])throw Error('Недопустимая ссылка');await shell.openExternal(urls[which]);
  });
  handle('metadata:search',async(key,query,kind)=>{
    idle();group(key);const client=api();if(!client?.search)throw Error('Добавьте ключ TMDB в настройках');
    const result=await client.search(query,kind);return result.map(x=>({id:x.id,kind:x.kind,title:x.title,originalTitle:x.original_title||x.original_name,year:x.year,poster:x.poster,overview:x.overview}));
  });
  handle('metadata:assign',async(key,kind,id)=>{
    idle();settingsBusy=true;
    try{group(key);const client=api();if(!client)throw Error('Добавьте ключ TMDB');state.metadata[key]=await cacheArtwork(await client.details(kind,id));delete state.attempts[key];rebuild();await save(state);notify();return snapshot();}
    finally{settingsBusy=false;}
  });
  handle('metadata:clear',async(key)=>{idle();group(key);delete state.metadata[key];delete state.attempts[key];rebuild();await save(state);notify();return snapshot();});
  handle('favorite:toggle',async(key)=>{
    group(key);state.favorites=state.favorites.includes(key)?state.favorites.filter(x=>x!==key):[...state.favorites,key];await save(state);notify();return snapshot();
  });
  handle('file:reveal',async(id)=>{
    const f=state.files.find(x=>x.id===id);if(!f)throw Error('Файл не найден');await fs.access(f.file);shell.showItemInFolder(f.file);
  });
  handle('file:play',async(id)=>{
    const f=state.files.find(x=>x.id===id);
    if(!f||!VIDEO.test(f.file)||!state.roots.some(r=>isInside(f.file,r)))throw Error('Файл не входит в медиатеку');
    const st=await fs.stat(f.file);if(!st.isFile())throw Error('Видео недоступно');
    const real=await fs.realpath(f.file);const roots=await Promise.all(state.roots.map(r=>fs.realpath(r).catch(()=>null)));if(!roots.some(r=>r&&isInside(real,r)))throw Error('Файл находится за пределами разрешённых источников');
    vlcPath=await findVlc(state.vlc);if(!vlcPath)throw Error('VLC не найден. Установите VLC или укажите путь в настройках.');
    await launchVlc(vlcPath,f.file);state.history[f.key]={fileId:f.id,at:Date.now()};await save(state);notify();return true;
  });
}
async function open(){
  const dir=app.getPath('userData');artDir=path.join(dir,'artwork');
  state=await readStore(path.join(dir,'library.json'));save=writer(path.join(dir,'library.json'));rebuild();
  protocol.handle('watch-art',request=>{
    const u=new URL(request.url),name=u.pathname.slice(1);
    if(u.hostname!=='cache'||!/^([0-9a-f]{24})\.(jpg|jpeg|png|webp)$/i.test(name)||u.search||u.hash)return new Response('Not found',{status:404});
    return net.fetch(pathToFileURL(path.join(artDir,name)).href);
  });
  win=new BrowserWindow({width:1440,height:920,minWidth:900,minHeight:640,show:false,backgroundColor:'#101117',title:'WatchChoose',
    titleBarStyle:process.platform==='win32'?'hidden':'default',
    ...(process.platform==='win32'?{titleBarOverlay:{color:'#111219',symbolColor:'#dce2ee',height:38},autoHideMenuBar:true,...(Number(os.release().split('.')[2])>=22621?{backgroundMaterial:'mica'}:{})}:{}),
    webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,spellcheck:false}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.webContents.on('will-attach-webview',e=>e.preventDefault());
  session.defaultSession.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
  register();
  win.once('ready-to-show',()=>win.show());
  await win.loadFile('index.html');
  findVlc(state.vlc).then(p=>{vlcPath=p;notify();}).catch(()=>{});
  if(!smoke&&state.autoScan&&state.roots.length){setTimeout(()=>{if(!controller&&!settingsBusy)runScan({automatic:true}).then(r=>{if(r.warning)emit('library:notice',r.warning);}).catch(e=>emit('library:notice',e.message));},900);}
  if(smoke){
    try{
      const fixture=path.join(dir,'fixture');await fs.mkdir(fixture,{recursive:true});
      for(const file of ['Example Movie.2024.mkv','Example Show.S01E01.mkv','Example Show.S01E02.mkv'])await fs.writeFile(path.join(fixture,file),'test fixture');
      state.roots=[fixture];await save(state);notify();
      const ok=await win.webContents.executeJavaScript(`(async()=>{
        const assert=(v,m)=>{if(!v)throw Error(m)};
        const initial=await window.watch.library();assert(initial.roots.length===1,'IPC library');
        const result=await window.watch.scan({});assert(result.groups.length===2,'Scan/group');
        await new Promise(r=>setTimeout(r,200));
        assert(document.querySelectorAll('.card').length===2,'Library render');
        document.querySelector('[data-view=tv]').click();assert(document.querySelectorAll('.card').length===1,'TV filter');
        document.querySelector('.poster-button').click();assert(document.querySelector('#detail-dialog').open,'Episode dialog');
        assert(document.querySelectorAll('.file-row').length===2,'Episode list');
        document.querySelector('#detail-dialog [data-close]').click();
        document.querySelector('[data-view=all]').click();
        const search=document.querySelector('#search');search.value='Movie';search.dispatchEvent(new Event('input'));
        assert(document.querySelectorAll('.card').length===1,'Search');
        await window.watch.favorite(result.groups.find(g=>g.kind==='movie').key);
        await new Promise(r=>setTimeout(r,100));
        document.querySelector('[data-view=favorites]').click();assert(document.querySelectorAll('.card').length===1,'Favorites');
        document.querySelector('#settings').click();assert(document.querySelector('#settings-dialog').open,'Settings');
        document.querySelector('#settings-dialog [data-close]').click();
        return true;
      })()`);
      if(!ok)throw Error('Smoke test failed');
      console.log('PASS Electron startup, IPC, scan, groups, episode modal, search, favorites, settings');
      app.exit(0);
    }catch(e){console.error(e);app.exit(1);}
  }
}
if(!gotLock)app.quit();
else{
  app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.focus();}});
  app.whenReady().then(open).catch(e=>{console.error(e);dialog.showErrorBox('WatchChoose',String(e.message));app.exit(1);});
  app.on('window-all-closed',()=>{controller?.abort();app.quit();});
}
