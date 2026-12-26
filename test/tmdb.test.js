'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {TMDB,chooseMatch,imagePath,cacheImage}=require('../lib/tmdb');
const fs=require('node:fs/promises');
const path=require('node:path'),os=require('node:os');
test('exact matching refuses ambiguous remakes and wrong years',()=>{
  const results=[{id:1,title:'Дюна',release_date:'1984-01-01'},{id:2,title:'Дюна',release_date:'2021-01-01'}];
  assert.equal(chooseMatch({title:'Дюна',year:''},results),null);
  assert.equal(chooseMatch({title:'Дюна',year:'2021'},results).id,2);
  assert.equal(chooseMatch({title:'Дюна',year:'2020'},results),null);
});
test('rejects paths that would escape artwork host',()=>{
  for(const value of ['https://example.org/poster.jpg','/../../file.jpg','/x.svg','/image.jpg?x=1'])assert.equal(imagePath(value),'');
  assert.equal(imagePath('/abc.jpg'),'/abc.jpg');
});
test('TMDB sends only title and year, authenticates and normalizes credits',async()=>{
  const seen=[];
  const fetcher=async(url,options)=>{
    seen.push([url.toString(),options]);
    if(url.pathname.includes('search'))return Response.json({results:[{id:7,title:'Example',release_date:'2024-01-01'}]});
    return Response.json({id:7,title:'Example',release_date:'2024-01-01',overview:'Some story',poster_path:'/abc.jpg',backdrop_path:'/bg.jpg',genres:[{name:'Drama'}],credits:{cast:[{name:'Actor'}],crew:[{name:'Director',job:'Director'}]}});
  };
  const client=new TMDB('token',fetcher);
  const m=await client.match({title:'Example',year:'2024',kind:'movie',file:'C:\\private\\file.mkv'});
  assert.equal(m.title,'Example');assert.equal(m.director,'Director');assert.deepEqual(m.cast,['Actor']);
  assert.equal(seen[0][1].headers.Authorization,'Bearer token');assert.ok(!seen[0][0].includes('private'));
});
test('invalid credentials are reported',async()=>{
  const t=new TMDB('bad',async()=>new Response('',{status:401}));await assert.rejects(t.verify(),{status:401});
});
test('artwork is stored locally and reused without network',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'watch-art-'));t.after(()=>fs.rm(dir,{force:true,recursive:true}));
  let requests=0;const fetcher=async()=>{requests++;return new Response(new Uint8Array([255,216,255]),{headers:{'content-type':'image/jpeg'}});};
  const a=await cacheImage(dir,'/test.jpg','w500',undefined,fetcher);const b=await cacheImage(dir,'/test.jpg','w500',undefined,fetcher);
  assert.equal(a,b);assert.equal(requests,1);assert.equal((await fs.stat(path.join(dir,a))).size,3);
});
