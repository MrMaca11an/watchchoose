'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {spawn,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
async function findVlc(custom='',platform=process.platform,env=process.env,access=fs.access,run=exec){
  const candidates=[custom];
  if(platform==='win32'){
    for(const base of [env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA&&path.win32.join(env.LOCALAPPDATA,'Programs')])if(base)candidates.push(path.win32.join(base,'VideoLAN','VLC','vlc.exe'));
    const reg=path.win32.join(env.SystemRoot||'C:\\Windows','System32','reg.exe');
    for(const key of ['HKLM\\SOFTWARE\\VideoLAN\\VLC','HKLM\\SOFTWARE\\WOW6432Node\\VideoLAN\\VLC','HKCU\\SOFTWARE\\VideoLAN\\VLC']){
      try{const {stdout}=await run(reg,['query',key,'/ve'],{windowsHide:true,timeout:2000});const m=stdout.match(/REG_SZ\s+(.+?vlc\.exe)\s*$/im);if(m)candidates.push(m[1].trim());}catch{}
    }
  }else candidates.push('/usr/bin/vlc','/Applications/VLC.app/Contents/MacOS/VLC');
  for(const exe of candidates.filter(Boolean)){try{await access(exe);return exe;}catch{}}
  return '';
}
function launchVlc(exe,file,spawnFn=spawn){
  return new Promise((resolve,reject)=>{
    const c=spawnFn(exe,['--',file],{shell:false,detached:true,stdio:'ignore',windowsHide:false});
    c.once('error',reject);c.once('spawn',()=>{c.unref();resolve();});
  });
}
module.exports={findVlc,launchVlc};
