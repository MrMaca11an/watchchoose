'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path'),os=require('node:os');
const {parseMedia,scanRoots,groupFiles,discoverDrives,isInside}=require('../lib/media');
test('cleans release names with year, technical tags and Unicode',()=>{
  const x=parseMedia('D:\\Movies\\Дюна.Часть.вторая.(2024).2160p.WEB-DL.mkv');
  assert.equal(x.title,'Дюна Часть вторая');assert.equal(x.year,'2024');assert.equal(x.kind,'movie');
});
test('preserves numeric title',()=>{
  assert.equal(parseMedia('/movies/1917.2019.1080p.mkv').title,'1917');
  assert.equal(parseMedia('/movies/2001.A.Space.Odyssey.1968.mkv').title,'2001 A Space Odyssey');
});
test('recognizes episode names, multi-episode and season folders',()=>{
  const a=parseMedia('/TV/The.Show.S02E03E04.1080p.mkv');
  assert.equal(a.title,'The Show');assert.equal(a.season,2);assert.equal(a.episode,3);assert.equal(a.endEpisode,4);
  const b=parseMedia('/TV/Example Show/Season 02/03 - Pilot.mp4');
  assert.equal(b.title,'Example Show');assert.equal(b.season,2);assert.equal(b.episode,3);
  const c=parseMedia('/TV/Example Show/Season 02/S02E03.mp4');assert.equal(c.title,'Example Show');
  const d=parseMedia('/TV/Example Show/Example.Show.2x09.720p.mkv');assert.equal(d.episode,9);
});
test('groups episodes and sorts by season/episode',()=>{
  const files=['/TV/Show.S02E10.mkv','/TV/Show.S01E02.mkv','/TV/Show.S01E01.mkv'].map(parseMedia);
  const g=groupFiles(files);assert.equal(g.length,1);assert.deepEqual(g[0].files.map(f=>f.episode),[1,2,10]);
});
test('scanner ignores symlinks, system folders, sample files and duplicates',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'watchchoose-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const media=path.join(root,'movies');await fs.mkdir(media);await fs.writeFile(path.join(media,'Movie.2022.mkv'),'video');
  await fs.writeFile(path.join(media,'sample.mp4'),'sample');await fs.writeFile(path.join(media,'readme.txt'),'no');
  await fs.mkdir(path.join(root,'Windows'));await fs.writeFile(path.join(root,'Windows','Video.mp4'),'no');
  try{await fs.symlink(root,path.join(media,'cycle'),'junction');}catch{}
  const result=await scanRoots([root,media,path.join(root,'missing')]);assert.equal(result.files.length,1);
  assert.deepEqual(result.failed,[path.join(root,'missing')]);assert.equal(result.files[0].title,'Movie');
});
test('scanner cancellation and min size',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'watchchoose-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.writeFile(path.join(root,'small.mp4'),'x');assert.equal((await scanRoots([root],{minBytes:2})).files.length,0);
  const c=new AbortController();c.abort();assert.equal((await scanRoots([root],{signal:c.signal})).cancelled,true);
});
test('drive discovery only accepts valid local roots returned by powershell',async()=>{
  const r=await discoverDrives('win32',async()=>({stdout:'C:\r\nD:\r\nnot-drive\r\nC:\r\n'}));assert.deepEqual(r,['C:\\','D:\\']);
});
test('path containment rejects sibling and traversal',()=>{
  const base=path.resolve('media');assert.equal(isInside(path.join(base,'x.mkv'),base),true);
  assert.equal(isInside(base+'-other/x.mkv',base),false);assert.equal(isInside(path.join(base,'..','x.mkv'),base),false);
});
test('Russian numbered season folders resolve correctly',()=>{
  const g=parseMedia('D:\\Сериалы\\Название сериала\\2 сезон\\03 серия.mkv');
  assert.equal(g.title,'Название сериала');assert.equal(g.season,2);assert.equal(g.episode,3);
});
