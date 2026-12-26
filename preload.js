'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const invoke=(channel,...args)=>ipcRenderer.invoke(channel,...args);
const listen=(channel,fn)=>{if(typeof fn==='function')ipcRenderer.on(channel,(_event,value)=>fn(value));};
contextBridge.exposeInMainWorld('watch',Object.freeze({
  library:()=>invoke('library:get'),
  addFolder:()=>invoke('sources:add'),addDrives:()=>invoke('sources:drives'),addDefaults:()=>invoke('sources:defaults'),removeRoot:r=>invoke('sources:remove',r),
  scan:opts=>invoke('library:scan',opts),cancel:()=>invoke('library:cancel'),
  token:t=>invoke('settings:token',t),minSize:b=>invoke('settings:minSize',b),autoScan:v=>invoke('settings:autoScan',v),vlc:()=>invoke('settings:vlc'),external:v=>invoke('external:open',v),
  search:(k,q,t)=>invoke('metadata:search',k,q,t),assign:(k,t,id)=>invoke('metadata:assign',k,t,id),clear:k=>invoke('metadata:clear',k),
  favorite:k=>invoke('favorite:toggle',k),play:id=>invoke('file:play',id),reveal:id=>invoke('file:reveal',id),
  onUpdate:f=>listen('library:update',f),onNotice:f=>listen('library:notice',f),onProgress:f=>listen('library:progress',f)
}));
