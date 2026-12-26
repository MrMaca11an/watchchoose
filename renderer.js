'use strict';
const $=id=>document.getElementById(id);
const ui=window.watch;
const emptyState={roots:[],groups:[],favorites:[],history:{},hasToken:false,minBytes:0,autoScan:true,vlc:'',progress:null};
let state=emptyState,view='all',layout='rail',selectedKey='',visible=[],limit=100,detailKey='',matchKey='',scanBusy=false,toastTimer,searchSequence=0,settingsBusy=false;
const views={all:'Обзор',movie:'Фильмы',tv:'Сериалы',favorites:'Избранное',recent:'Недавние',unmatched:'Без метаданных'};
const node=(tag,text='',className='')=>{const n=document.createElement(tag);if(text!==''&&text!=null)n.textContent=String(text);if(className)n.className=className;return n;};
const button=(text,fn,cls='glass')=>{const b=node('button',text,cls);b.type='button';b.onclick=fn;return b;};
const meta=g=>g.metadata||{};
const name=g=>meta(g).title||g.title;
const kind=g=>meta(g).kind||g.kind;
const year=g=>meta(g).year||g.year;
const saved=g=>state.favorites.includes(g.key);
const getGroup=k=>state.groups.find(g=>g.key===k);
const cleanError=e=>String(e?.message||e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'');
function toast(text){$('toast').textContent=text;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,5200);}
function run(fn,element,errorEl){return async()=>{if(element)element.disabled=true;try{await fn();}catch(e){const message=cleanError(e);if(errorEl)errorEl.textContent=message;else toast(message);}finally{if(element)element.disabled=false;}};}
const sizeLabel=n=>n>=1024**3?(n/1024**3).toFixed(1)+' ГБ':Math.round(n/1024**2)+' МБ';
function artwork(m,type,size){
  const local=m[type+'Cache'],remote=m[type];
  return {cache:typeof local==='string'&&/^[a-f0-9]{24}\.(jpg|jpeg|png|webp)$/i.test(local)?'watch-art://cache/'+local:'',
    online:typeof remote==='string'&&/^\/[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(remote)?'https://image.tmdb.org/t/p/'+size+remote:''};
}
function setImage(img,m,type,size,onFailure){
  const {cache,online}=artwork(m,type,size);img.onerror=null;
  if(!cache&&!online){img.hidden=true;img.removeAttribute('src');onFailure?.();return;}
  img.hidden=false;let fallback=false;
  img.onerror=()=>{if(!fallback&&cache&&online){fallback=true;img.src=online;}else{img.hidden=true;onFailure?.();}};
  const src=cache||online;if(img.getAttribute('src')!==src)img.src=src;
}
function titleCount(n){const r=n%10,h=n%100;return n+' '+(r===1&&h!==11?'тайтл':r>=2&&r<=4&&(h<12||h>14)?'тайтла':'тайтлов');}
function describe(g){const m=meta(g);return [year(g),kind(g)==='tv'?'Сериал':null,...(m.genres||[]),m.runtime?m.runtime+' мин':null].filter(Boolean).join(' · ');}
function credit(g){const m=meta(g);return [m.cast?.length?'В ролях: '+m.cast.join(', '):'',m.director?'Режиссёр: '+m.director:m.creators?'Создатели: '+m.creators:''].filter(Boolean).join(' · ');}
function selected(){return getGroup(selectedKey);}
function showHero(g){
  if(!g){$('hero').hidden=true;return;}
  selectedKey=g.key;
  $('hero').hidden=false;
  setImage($('hero-background'),meta(g),'backdrop','w1280');
  const m=meta(g),h=$('hero-meta');h.replaceChildren();
  if(m.rating>0)h.append(node('span','★ '+m.rating.toFixed(1),'rating'));
  if(describe(g))h.append(node('span',describe(g)));
  $('hero-title').textContent=name(g);
  $('hero-overview').textContent=m.overview||'Описание пока не найдено. Подключите TMDB или уточните название в карточке.';
  $('hero-credits').textContent=credit(g);
  $('hero-play').textContent=kind(g)==='tv'?'▶︎ Выбрать серию':'▶︎ Смотреть в VLC';
  $('hero-favorite').textContent=saved(g)?'♥':'♡';
  $('hero-favorite').classList.toggle('saved',saved(g));
  $('hero-favorite').setAttribute('aria-label',saved(g)?'Убрать из избранного':'Добавить в избранное');
  $('hero-index').textContent=(visible.findIndex(x=>x.key===g.key)+1)+' / '+visible.length;
  for(const c of $('rail').children)c.classList.toggle('active',c.dataset.key===g.key);
}
async function playFile(id){await ui.play(id);toast('Видео открыто в VLC');}
function playGroup(g){
  if(kind(g)==='tv'||g.files.length>1)return openDetails(g);
  return run(()=>playFile(g.files[0].id))();
}
function card(g){
  const m=meta(g),a=node('article','','card');a.dataset.key=g.key;a.classList.toggle('active',g.key===selectedKey);
  const poster=button('',()=>playGroup(g),'poster-button');poster.setAttribute('aria-label','Смотреть: '+name(g));
  const fallback=node('div','','poster-fallback');fallback.append(node('span','▷'),node('strong',name(g)),node('small',year(g)||'Локальное видео'));poster.append(fallback);
  const image=node('img');image.alt='';image.loading='lazy';image.decoding='async';setImage(image,m,'poster','w500');poster.append(image);
  if(m.rating>0)poster.append(node('span','★ '+m.rating.toFixed(1),'poster-badge'));
  const hover=node('div','','poster-hover');hover.append(node('strong',name(g)),node('p',m.overview||'Описание ещё не найдено'),node('span',kind(g)==='tv'?'Выбрать серию':'▶︎ Смотреть в VLC','watch-cta'));poster.append(hover);
  a.onmouseenter=()=>{if(selectedKey!==g.key)showHero(g);};poster.onfocus=()=>showHero(g);
  const label=node('div','','card-label'),text=node('div');text.append(node('span',name(g),'card-name'),node('div',[year(g),kind(g)==='tv'?g.files.length+' эп.':(m.genres||[])[0]||'Фильм'].filter(Boolean).join(' · '),'card-sub'));
  const fav=button(saved(g)?'♥':'♡',run(async()=>apply(await ui.favorite(g.key))),'favorite-button');
  fav.classList.toggle('saved',saved(g));fav.setAttribute('aria-label',saved(g)?'Убрать из избранного':'В избранное');
  label.append(text,fav);a.append(poster,label);
  a.oncontextmenu=e=>{e.preventDefault();openDetails(g);};
  return a;
}
function filter(){
  const query=$('search').value.trim().toLocaleLowerCase('ru'),genre=$('genre').value;
  const list=state.groups.filter(g=>{
    const m=meta(g);
    if(view==='movie'||view==='tv'){if(kind(g)!==view)return false;}
    if(view==='favorites'&&!saved(g))return false;
    if(view==='recent'&&!state.history[g.key])return false;
    if(view==='unmatched'&&g.metadata)return false;
    if(genre&&!m.genres?.includes(genre))return false;
    return !query||[name(g),g.title,m.originalTitle,year(g),...(m.genres||[]),...(m.cast||[]),m.director,m.creators,...g.files.map(f=>f.filename)].filter(Boolean).join(' ').toLocaleLowerCase('ru').includes(query);
  });
  const sort=$('sort').value;
  return list.sort((a,b)=>{
    if(view==='recent')return (state.history[b.key]?.at||0)-(state.history[a.key]?.at||0);
    if(sort==='year')return Number(year(b)||0)-Number(year(a)||0)||name(a).localeCompare(name(b),'ru');
    if(sort==='rating')return (meta(b).rating||0)-(meta(a).rating||0);
    if(sort==='added')return Math.max(...b.files.map(f=>f.mtime||0))-Math.max(...a.files.map(f=>f.mtime||0));
    return name(a).localeCompare(name(b),'ru',{numeric:true});
  });
}
function appendCards(){
  const rail=$('rail');const start=rail.querySelectorAll('.card').length;const old=rail.querySelector('.load-more');old?.remove();
  const frag=document.createDocumentFragment();for(const g of visible.slice(start,limit))frag.append(card(g));rail.append(frag);
  if(limit<visible.length){const more=button('Показать ещё',()=>{limit+=100;appendCards();},'glass load-more');rail.append(more);}
}
function render(reset=false){
  const rail=$('rail'),pos=rail.scrollLeft;
  const priorGenre=$('genre').value;
  const genres=[...new Set(state.groups.flatMap(g=>meta(g).genres||[]))].sort((a,b)=>a.localeCompare(b,'ru'));
  $('genre').replaceChildren(new Option('Все жанры',''),...genres.map(x=>new Option(x,x)));if(genres.includes(priorGenre))$('genre').value=priorGenre;
  visible=filter();if(reset)limit=100;
  $('page-title').textContent=views[view];
  $('subtitle').textContent=state.groups.length?titleCount(state.groups.length)+' · '+state.groups.reduce((n,g)=>n+g.files.length,0)+' видео':'Ваша коллекция';
  $('collection-title').textContent=view==='all'?'Моя коллекция':views[view];
  $('collection-count').textContent=titleCount(visible.length);
  const counts={all:state.groups.length,movie:state.groups.filter(g=>kind(g)==='movie').length,tv:state.groups.filter(g=>kind(g)==='tv').length,unmatched:state.groups.filter(g=>!g.metadata).length};
  for(const [k,n] of Object.entries(counts))$('count-'+k).textContent=n||'';
  for(const b of document.querySelectorAll('[data-view]')){b.classList.toggle('active',b.dataset.view===view);b.setAttribute('aria-pressed',String(b.dataset.view===view));}
  $('onboarding').hidden=state.groups.length>0;
  $('collection').hidden=!state.groups.length;
  $('empty').hidden=visible.length>0;
  if(!visible.some(g=>g.key===selectedKey))selectedKey=visible[0]?.key||'';
  rail.replaceChildren();appendCards();rail.scrollLeft=reset?0:pos;
  showHero(visible.find(g=>g.key===selectedKey));
  $('random').disabled=!visible.length;
  $('prev').disabled=$('next').disabled=!visible.length||layout==='grid';
  renderSources();
}
function renderSources(){
  const box=$('source-list');box.replaceChildren();
  if(!state.roots.length)box.append(node('p','Добавьте папку или диск','hint'));
  for(const root of state.roots){const r=node('div','','source-line');r.append(node('span','▱'),node('span',root,'source-path'));r.title=root;box.append(r);}
  if($('settings-dialog').open)renderSettings();
}
function renderSettings(){
  const list=$('settings-roots');list.replaceChildren();
  if(!state.roots.length)list.append(node('p','Источники пока не добавлены'));
  for(const root of state.roots){const row=node('div','','root-row');const s=node('span',root);s.title=root;const remove=button('Удалить',run(async()=>apply(await ui.removeRoot(root))));row.append(s,remove);list.append(row);}
  $('token-status').textContent=state.hasToken?'Подключено':'Не подключено';
  $('vlc-status').textContent=state.vlc?'Найден: '+state.vlc:'VLC пока не найден';
  $('min-size').value=String(state.minBytes||0);$('auto-scan').checked=state.autoScan!==false;
}
function apply(s){
  if(!s||!Array.isArray(s.groups))return;
  state={...emptyState,...s};render();setProgress(state.progress);
  if(detailKey&&$('detail-dialog').open&&getGroup(detailKey))fillDetails(getGroup(detailKey));
}
function setProgress(p){
  scanBusy=!!p;$('progress').hidden=!p;$('scan').disabled=!!p;$('scan-state').classList.toggle('busy',!!p);$('scan-label').textContent=p?'Сканирование…':'Локальная библиотека';
  if(!p)return;
  if(p.phase==='scan'){$('progress-title').textContent='Поиск видеофайлов';$('progress-detail').textContent=p.files+' видео · '+p.directories+' папок · пропущено '+p.skipped;$('progress-bar').removeAttribute('value');}
  else{$('progress-title').textContent='Поиск постеров и описаний';$('progress-detail').textContent=(p.done||0)+' / '+p.total+' · '+(p.title||'');$('progress-bar').max=Math.max(1,p.total);$('progress-bar').value=p.done;}
}
async function scan(refresh=false){
  if(!state.roots.length){openSettings();toast('Добавьте источник видео');return;}
  if(scanBusy)return;scanBusy=true;$('scan').disabled=true;
  try{const r=await ui.scan({refresh});apply({...r,progress:null});toast(r.cancelled?'Сканирование остановлено':(r.warning||'Готово: '+titleCount(state.groups.length)+(state.hasToken?' · '+state.groups.filter(g=>!g.metadata).length+' без совпадения':' · добавьте TMDB для постеров')));}
  finally{scanBusy=false;setProgress(null);}
}
function add(method){return run(async()=>{const r=await method();apply(r);if(r.added!==false){if($('settings-dialog').open)$('settings-dialog').close();await scan();}});}
function openSettings(){$('settings-message').textContent='';renderSettings();if(!$('settings-dialog').open)$('settings-dialog').showModal();}
function fillDetails(g){
  const m=meta(g);$('detail-title').textContent=name(g);$('detail-meta').textContent=describe(g);
  setImage($('detail-poster'),m,'poster','w500');
  $('detail-overview').textContent=m.overview||'Нет описания. Можно найти нужный тайтл вручную.';
  $('detail-credits').textContent=credit(g);
  $('detail-favorite').textContent=saved(g)?'♥ В избранном':'♡ В избранное';
  $('file-title').textContent=kind(g)==='tv'?'Сезоны и серии':'Видео на диске';
  const list=$('file-list');list.replaceChildren();
  let season=-1;
  for(const f of g.files){
    if(f.season!=null&&season!==f.season){season=f.season;list.append(node('h4','Сезон '+season,'season-title'));}
    const row=node('div','','file-row'),t=node('div','','file-name');
    const label=f.episode!=null?'Серия '+f.episode+(f.endEpisode?'–'+f.endEpisode:''):f.filename;
    t.append(node('strong',label+(f.offline?' · диск недоступен':'')),node('small',f.file+' · '+sizeLabel(f.size||0)));t.title=f.file;
    row.append(t,button('Папка',run(()=>ui.reveal(f.id))),button('▶︎ VLC',run(()=>playFile(f.id))));list.append(row);
  }
}
function openDetails(g){detailKey=g.key;fillDetails(g);if(!$('detail-dialog').open)$('detail-dialog').showModal();}
async function searchMatch(){
  const seq=++searchSequence,query=$('match-query').value.trim();
  if(!query){$('match-status').textContent='Введите название';return;}
  $('match-status').textContent='Поиск…';$('match-results').replaceChildren();
  try{
    const results=await ui.search(matchKey,query,$('match-kind').value);
    if(seq!==searchSequence)return;
    $('match-status').textContent=results.length?'Выберите точное совпадение':'Ничего не найдено. Попробуйте оригинальное название.';
    for(const x of results){
      const b=button('',run(async()=>{const snapshot=await ui.assign(matchKey,x.kind,x.id);apply(snapshot);$('match-dialog').close();if(getGroup(matchKey))openDetails(getGroup(matchKey));toast('Метаданные обновлены');},null,$('match-status')),'match-result');
      const img=node('img');img.alt='';setImage(img,x,'poster','w342');const t=node('span');t.append(node('strong',x.title),node('small',[x.originalTitle,x.year].filter(Boolean).join(' · ')),node('p',x.overview||''));b.append(img,t);$('match-results').append(b);
    }
  }catch(e){if(seq===searchSequence)$('match-status').textContent=cleanError(e);}
}
function openMatch(){
  const g=getGroup(detailKey);if(!g)return;
  matchKey=g.key;$('detail-dialog').close();$('match-query').value=g.title;$('match-kind').value=kind(g);
  $('match-results').replaceChildren();$('match-status').textContent='';$('match-dialog').showModal();searchMatch();
}
for(const b of document.querySelectorAll('[data-close]'))b.onclick=()=>b.closest('dialog').close();
for(const d of document.querySelectorAll('dialog'))d.addEventListener('click',e=>{if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close();}});
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>{view=b.dataset.view;$('genre').value='';render(true);};
$('search').addEventListener('input',()=>render(true));$('genre').onchange=()=>render(true);$('sort').onchange=()=>render(true);
$('layout').onclick=()=>{layout=layout==='rail'?'grid':'rail';$('rail').classList.toggle('grid',layout==='grid');$('layout').textContent=layout==='grid'?'▥':'▦';render(true);};
$('prev').onclick=()=>$('rail').scrollBy({left:-Math.max(300,$('rail').clientWidth*.8),behavior:'smooth'});
$('next').onclick=()=>$('rail').scrollBy({left:Math.max(300,$('rail').clientWidth*.8),behavior:'smooth'});
$('rail').addEventListener('wheel',e=>{const r=$('rail');if(layout==='rail'&&Math.abs(e.deltaY)>Math.abs(e.deltaX)&&r.scrollWidth>r.clientWidth+1){const canMove=e.deltaY>0?r.scrollLeft+r.clientWidth<r.scrollWidth-1:r.scrollLeft>0;if(canMove){e.preventDefault();r.scrollLeft+=e.deltaY;}}},{passive:false});
$('rail').addEventListener('scroll',()=>{const r=$('rail');if(layout==='rail'&&limit<visible.length&&r.scrollLeft+r.clientWidth>=r.scrollWidth-300){limit+=100;appendCards();}});
$('random').onclick=()=>{if(!visible.length)return;const g=visible[Math.floor(Math.random()*visible.length)];const index=visible.indexOf(g);if(index>=limit){limit=Math.ceil((index+1)/100)*100;appendCards();}showHero(g);[...$('rail').children].find(c=>c.dataset.key===g.key)?.scrollIntoView({behavior:'smooth',block:'nearest',inline:'center'});};
$('hero-play').onclick=()=>{const g=selected();if(g)playGroup(g);};$('hero-more').onclick=()=>{const g=selected();if(g)openDetails(g);};
$('hero-favorite').onclick=run(async()=>{const g=selected();if(g)apply(await ui.favorite(g.key));});
$('detail-favorite').onclick=run(async()=>{if(detailKey)apply(await ui.favorite(detailKey));});
$('settings').onclick=$('manage').onclick=$('about').onclick=openSettings;
$('add-folder').onclick=$('add-folder-small').onclick=$('settings-add').onclick=add(ui.addFolder);
$('add-drives').onclick=$('settings-drives').onclick=add(ui.addDrives);
$('add-defaults').onclick=add(ui.addDefaults);
$('scan').onclick=run(()=>scan());$('cancel').onclick=run(()=>ui.cancel(),$('cancel'));
$('get-token').onclick=run(()=>ui.external('tmdb'));$('get-vlc').onclick=run(()=>ui.external('vlc'));$('tmdb-link').onclick=run(()=>ui.external('attribution'));
$('save-token').onclick=run(async()=>{const t=$('token').value.trim();if(!t)throw Error('Вставьте ключ TMDB');$('settings-message').textContent='Проверка…';apply(await ui.token(t));$('token').value='';$('settings-message').textContent='Ключ принят. Обновите метаданные.';},$('save-token'),$('settings-message'));
$('clear-token').onclick=run(async()=>{apply(await ui.token(''));$('token').value='';$('settings-message').textContent='Ключ удалён';},$('clear-token'),$('settings-message'));
$('refresh-metadata').onclick=run(async()=>{$('settings-dialog').close();await scan(true);});
$('choose-vlc').onclick=run(async()=>apply(await ui.vlc()),$('choose-vlc'),$('settings-message'));
$('min-size').onchange=run(async()=>apply(await ui.minSize(Number($('min-size').value))),null,$('settings-message'));
$('auto-scan').onchange=run(async()=>apply(await ui.autoScan($('auto-scan').checked)),null,$('settings-message'));
$('correct').onclick=openMatch;$('match-search').onclick=searchMatch;$('match-query').onkeydown=e=>{if(e.key==='Enter')searchMatch();};
$('clear-match').onclick=run(async()=>{apply(await ui.clear(matchKey));$('match-dialog').close();if(getGroup(matchKey))openDetails(getGroup(matchKey));},null,$('match-status'));
ui.onUpdate(apply);ui.onProgress(setProgress);ui.onNotice(toast);
ui.library().then(apply).catch(e=>toast(cleanError(e)));
