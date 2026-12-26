'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
function fresh(){return {version:2,roots:[],files:[],metadata:{},favorites:[],history:{},token:'',vlc:'',minBytes:0,autoScan:true,attempts:{}};}
async function readStore(file){
  try{
    const raw=JSON.parse(await fs.readFile(file,'utf8'));
    if(!raw||typeof raw!=='object')throw Error('Invalid index');
    // Migrate the previous prototype without losing configured directories or credentials.
    const out={...fresh(),...raw,roots:Array.isArray(raw.roots)?raw.roots:Array.isArray(raw.folders)?raw.folders:[]};
    for(const key of ['roots','files','favorites'])if(!Array.isArray(out[key]))out[key]=[];
    for(const key of ['metadata','history','attempts'])if(!out[key]||typeof out[key]!=='object'||Array.isArray(out[key]))out[key]={};
    return out;
  }catch(e){
    if(e.code!=='ENOENT'){
      try{await fs.rename(file,file+'.corrupt-'+Date.now());}catch{}
    }
    return fresh();
  }
}
function writer(file){
  let pending=Promise.resolve();
  return state=>{
    const data=JSON.stringify(state);
    const task=pending.then(async()=>{
      await fs.mkdir(path.dirname(file),{recursive:true});
      const tmp=file+'.tmp';await fs.writeFile(tmp,data,{mode:0o600});await fs.rename(tmp,file);
    });
    pending=task.catch(()=>{});
    return task;
  };
}
module.exports={fresh,readStore,writer};
