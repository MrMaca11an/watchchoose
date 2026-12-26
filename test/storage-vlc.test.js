'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path'),os=require('node:os');
const {EventEmitter}=require('node:events');
const {readStore,writer}=require('../lib/storage');
const {launchVlc,findVlc}=require('../lib/vlc');
test('atomic writes are serialized, and old settings migrate',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'watch-store-'));t.after(()=>fs.rm(root,{force:true,recursive:true}));
  const file=path.join(root,'library.json');await fs.writeFile(file,JSON.stringify({folders:['D:\\'],token:'encrypted'}));
  const old=await readStore(file);assert.deepEqual(old.roots,['D:\\']);assert.equal(old.token,'encrypted');
  const save=writer(file);await Promise.all([save({...old,minBytes:1}),save({...old,minBytes:2})]);assert.equal((await readStore(file)).minBytes,2);
});
test('VLC uses argument vector, no shell, and preserves unicode paths',async()=>{
  const file='D:\\Фильмы\\My Movie & friends.mkv';
  await launchVlc('C:\\VLC\\vlc.exe',file,(exe,args,opts)=>{
    assert.equal(exe,'C:\\VLC\\vlc.exe');assert.deepEqual(args,['--',file]);assert.equal(opts.shell,false);
    const c=new EventEmitter();c.unref=()=>{};queueMicrotask(()=>c.emit('spawn'));return c;
  });
});
test('VLC discovery accepts explicit executable',async()=>{
  const custom='D:\\Apps\\vlc.exe';const a=await findVlc(custom,'win32',{},async p=>{if(p!==custom)throw Error('missing');},async()=>{throw Error('missing');});assert.equal(a,custom);
});
