import { places as destinations } from './places.js';
import { PanoramaEngine } from './panorama-engine.js';
import { createCatGuide } from './cat-guide.js';

const $ = id => document.getElementById(id);
const places = [...destinations];
const storage = { get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }, set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} } };
const savedFavorites = storage.get('paworama.favorites', []);
const favorites = new Set((Array.isArray(savedFavorites) ? savedFavorites : []).filter(id => typeof id === 'string' && destinations.some(place => place.id === id)));
const state = { current:null, pending:null, loading:false, revision:0, category:'Все', region:'all', favoritesOnly:false, speaking:false, contextInterrupted:false, localUrls:new Set() };
let engine, cat, toastTimer, hintTimer, voiceRevision = 0;

function el(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; }
function toast(message) { clearTimeout(toastTimer); $('toast').textContent = message; $('toast').hidden = false; toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4200); }
function safeLink(url, label) { const a = el('a', '', label); if (/^https?:\/\//i.test(url || '')) { a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; } return a; }
function photo(place, lazy = true) { const img = el('img'); img.src = place.thumbnail || place.image; img.alt = ''; img.loading = lazy ? 'lazy' : 'eager'; img.decoding = 'async'; img.addEventListener('error', () => { img.hidden = true; img.parentElement?.classList.add('image-failed'); }, {once:true}); return img; }
function placeCard(place, catalog = false) {
  if (!catalog) {
    const button = el('button', 'destination-card'); button.type = 'button'; button.dataset.id = place.id;
    button.setAttribute('aria-label', `Отправиться: ${place.name}, ${place.country}`); button.setAttribute('aria-current', String(place.id === state.current?.id));
    button.append(photo(place, false)); const label = el('span', 'card-label'); const copy = el('span'); copy.append(el('strong', '', place.name), el('small', '', place.country)); label.append(copy, el('span', 'card-arrow', '↗')); button.append(label); button.addEventListener('click', () => choose(place)); return button;
  }
  const article = el('article', 'catalog-card'); const button = el('button', 'catalog-open'); button.type='button';
  button.setAttribute('aria-label', `Открыть панораму: ${place.name}, ${place.country}`);
  const image = el('div', 'catalog-image'); image.append(photo(place), el('span', 'tag', '360°'));
  const copy = el('div', 'catalog-copy'); copy.append(el('strong', '', place.name), el('small', '', `${place.country} · ${place.category}`)); button.append(image,copy);
  button.addEventListener('click', () => choose(place));
  const save = el('button', 'catalog-save', favorites.has(place.id) ? '♥' : '♡'); save.type='button'; save.setAttribute('aria-label', `В избранное: ${place.name}`); save.setAttribute('aria-pressed',String(favorites.has(place.id))); save.addEventListener('click', () => toggleFavorite(place));
  article.append(button, save); return article;
}
function renderDock() {
  const selected = state.current;
  const categories = new Set(); const featured = [];
  // A small, varied next-stop shelf; the complete collection lives in the catalog.
  for (const place of places.filter(p => p.popular).concat(places)) {
    if (place.id === selected?.id || featured.includes(place)) continue;
    if (!categories.has(place.category) || featured.length >= 5) { categories.add(place.category); featured.push(place); }
    if (featured.length === 7) break;
  }
  for (const p of places) { if (featured.length >= 7) break; if (p.id !== selected?.id && !featured.includes(p)) featured.push(p); }
  $('destination-strip').replaceChildren(...featured.map(p => placeCard(p)));
  $('total-count').textContent = places.length;
}
function renderFavorites() {
  // Uploaded files are session-only; their object URLs cannot survive a reload.
  storage.set('paworama.favorites', [...favorites].filter(id => destinations.some(place => place.id === id)));
  $('favorite-count').textContent = favorites.size; $('favorite-count').hidden = !favorites.size;
  const selected = favorites.has(state.current?.id); $('save-place').setAttribute('aria-pressed', String(selected)); $('save-icon').textContent = selected ? '♥' : '♡'; $('save-text').textContent = selected ? 'В избранном' : 'Сохранить место';
}
function toggleFavorite(place) { if (!place) return; if (favorites.has(place.id)) favorites.delete(place.id); else favorites.add(place.id); renderFavorites(); if ($('catalog-dialog').open) renderCatalog(); }
function renderCategories() {
  $('category-filters').replaceChildren(...['Все', ...new Set(places.map(p => p.category))].map(name => { const b=el('button','filter-chip',name); b.type='button'; b.setAttribute('aria-pressed',String(state.category===name)); b.addEventListener('click',()=>{state.category=name;renderCategories();renderCatalog();});return b; }));
}
function renderCatalog() {
  const query = $('place-search').value.trim().toLocaleLowerCase('ru');
  const results = places.filter(p => (state.category==='Все'||p.category===state.category) && (state.region==='all'||p.region===state.region) && (!state.favoritesOnly||favorites.has(p.id)) && `${p.name} ${p.country} ${p.region} ${p.category}`.toLocaleLowerCase('ru').includes(query));
  $('results-count').textContent = `${results.length} из ${places.length} направлений`;
  $('favorites-filter').setAttribute('aria-pressed',String(state.favoritesOnly));
  $('catalog-grid').replaceChildren(...results.map(p => placeCard(p,true))); $('empty-results').hidden=results.length>0;
}
function openCatalog(favoritesOnly = false) { state.favoritesOnly=favoritesOnly; renderCatalog(); if (!$('catalog-dialog').open) $('catalog-dialog').showModal(); }
function updateView(view) { $('compass-needle').style.transform=`rotate(${-view.yaw}deg)`; $('gyro-button').setAttribute('aria-pressed',String(view.gyroEnabled)); }
function updateQuality(info) { const k = info.textureWidth >= 1000 ? `${(info.textureWidth/1024).toFixed(1).replace('.0','')}K` : `${info.textureWidth}px`; $('resolution-label').textContent=info.textureWidth ? `${k} · ${info.pixelRatio}×` : 'Высокая чёткость'; $('quality-select').title=`Текстура ${info.textureWidth} × ${info.textureHeight}. Экран ${info.canvasWidth} × ${info.canvasHeight}.`; }
function showLoading(place) { $('loading').hidden=false; $('loading-title').textContent=`Отправляемся: ${place.name}`; $('loading-message').textContent='Загружаем панораму в высокой чёткости…'; $('loading').querySelector('.loader').hidden=false; $('error-actions').hidden=true; }
function showError(message) { $('loading').hidden=false; $('loading-title').textContent='Не удалось открыть панораму'; $('loading-message').textContent=message; $('loading').querySelector('.loader').hidden=true; $('error-actions').hidden=false; $('retry-button').disabled=!engine||engine.contextLost||!state.pending; }
function updateStory() { if (!state.current) return; $('cat-story').textContent=state.current.story; $('cat-fact').textContent=state.current.fact || ''; $('cat-fact').hidden=!state.current.fact; }
function writeRoute(place) { history.replaceState(null,'',`${location.pathname}${location.search}${place&&!place.local?`#${encodeURIComponent(place.id)}`:''}`); }
async function choose(place, { updateHash=true } = {}) {
  if (!place || !engine) return false;
  const revision=++state.revision; state.pending=place; state.loading=true; stopSpeech();
  if ($('catalog-dialog').open) $('catalog-dialog').close();
  showLoading(place);
  try {
    await engine.load(place.image,{yaw:place.yaw||0,pitch:place.pitch||0});
    if (revision!==state.revision) return false;
    state.current=place; state.pending=null; state.loading=false; state.contextInterrupted=false; $('loading').hidden=true; $('place-name').textContent=place.name; $('place-region').textContent=`${place.country.toLocaleUpperCase('ru')} · ${place.category.toLocaleUpperCase('ru')}`; $('place-description').textContent=place.description;
    document.title=`${place.name} — Paworama`; updateStory(); renderFavorites(); renderDock();
    if (updateHash || place.local) writeRoute(place);
    cat?.greet();
    return true;
  } catch(error) {
    if (revision===state.revision) state.loading=false;
    if (error.name!=='AbortError' && revision===state.revision) {
      if (state.current) writeRoute(state.current);
      if (place.local) {
        // A rejected upload is released by the file handler. Never leave Retry
        // pointing at a revoked object URL or hide the still-valid previous view.
        state.pending=null;
        if (state.current && !engine.contextLost) { $('loading').hidden=true; toast(error.message); }
        else showError(error.message);
      } else showError(error.message);
    }
    return false;
  }
}
function setCatOpen(open) { $('cat-dialogue').hidden=!open; $('cat-button').setAttribute('aria-expanded',String(open)); $('cat-hint').hidden=true; if (open) { updateStory();cat?.greet(); } else stopSpeech(); }
function stopSpeech() { voiceRevision++; if ('speechSynthesis' in window) window.speechSynthesis.cancel(); state.speaking=false;cat?.setTalking(false);$('speak-button').textContent='▷ Послушать';$('speak-button').setAttribute('aria-pressed','false'); }
function speak() {
  if (state.speaking) return stopSpeech();
  if (!state.current) return;
  if (!('speechSynthesis' in window)) return toast('На этом устройстве рассказ доступен текстом.');
  const revision=++voiceRevision; const utterance=new SpeechSynthesisUtterance(`${state.current.name}. ${state.current.story} ${state.current.fact||''}`);
  utterance.lang='ru-RU';utterance.rate=.98; const voices=speechSynthesis.getVoices();const ru=voices.find(v=>v.lang.toLowerCase().startsWith('ru')); if(ru) utterance.voice=ru;
  state.speaking=true;cat?.setTalking(true);$('speak-button').textContent='Ⅱ Остановить';$('speak-button').setAttribute('aria-pressed','true');
  const done=()=>{if(revision===voiceRevision){state.speaking=false;cat?.setTalking(false);$('speak-button').textContent='▷ Послушать';$('speak-button').setAttribute('aria-pressed','false');}};
  utterance.onend=done;utterance.onerror=e=>{done();if(e.error!=='interrupted'&&e.error!=='canceled')toast('Озвучка недоступна. Рассказ можно прочитать в облачке Миро.');}; speechSynthesis.speak(utterance);
}
function showInfo(title, content) { const body=$('info-body');const heading=el('h2','',title);heading.id='info-title';body.replaceChildren(heading,...content);if(!$('info-dialog').open)$('info-dialog').showModal(); }
function sourceInfo() {
  const p=state.current;if(!p)return;const source=p.source||{};const rows=[el('p','',`${p.name} · ${p.country}`),el('p','',`Фото: ${source.author||'Ваш снимок'}. ${source.license||'Личная панорама'}.`)];
  if(source.url){const para=el('p');para.append(safeLink(source.url,source.title||'Открыть исходный снимок'));rows.push(para);}if(source.licenseUrl){const para=el('p');para.append(safeLink(source.licenseUrl,'Условия лицензии'));rows.push(para);}
  const q=engine.qualityInfo;rows.push(el('p','',`Исходник: ${q.sourceWidth} × ${q.sourceHeight} пикселей. Сейчас показано: ${q.textureWidth} × ${q.textureHeight}. Плотность отрисовки: ${q.pixelRatio}×.`));
  rows.push(el('p','',q.sourceWidth>q.textureWidth?'Размер текстуры ограничен выбранным режимом или возможностями устройства. Попробуйте качество «Максимум».':'Панорама показана в разрешении исходного снимка.'));
  showInfo('За этим видом — настоящий снимок.',rows);
}
function help() {
  const list=el('ol');for(const [heading,text] of [['Оглянитесь.','Потяните изображение пальцем или мышью. Колёсико и жест двумя пальцами меняют масштаб. На клавиатуре работают стрелки и + / −.'],['Возьмите телефон.','Откройте проект по HTTPS, нажмите кнопку «Движение телефона» и разрешите доступ к датчикам. Поворачивайте телефон, чтобы смотреть вокруг.'],['Познакомьтесь с Миро.','Нажмите на объёмного котика: он расскажет о месте. Кнопка «Послушать» включает голос, если браузер поддерживает русскую озвучку.'],['Продолжайте путешествие.','Откройте «Исследовать»: ищите страны и места, выбирайте категории, сохраняйте любимые виды.']]){const li=el('li');li.append(el('strong','',heading),document.createTextNode(` ${text}`));list.append(li);}
  showInfo('Весь мир — одним движением.',[list,el('p','','Можно открыть собственную сферическую панораму: JPG, PNG или WebP с соотношением сторон 2:1. Кнопка «Своя панорама» доступна в меню ниже.'),Object.assign(el('button','primary-button','Открыть свою панораму 360°'),{type:'button',onclick:()=>{$('info-dialog').close();$('panorama-file').click();}})]);
}

$('explore-button').addEventListener('click',()=>openCatalog(false));$('all-places').addEventListener('click',()=>openCatalog(false));$('error-explore').addEventListener('click',()=>openCatalog(false));$('favorites-button').addEventListener('click',()=>openCatalog(true));$('catalog-close').addEventListener('click',()=>$('catalog-dialog').close());$('info-close').addEventListener('click',()=>$('info-dialog').close());
$('catalog-upload').addEventListener('click',()=>{$('catalog-dialog').close();$('panorama-file').click();});
$('catalog-help').addEventListener('click',()=>{$('catalog-dialog').close();help();});
for(const dialog of [$('catalog-dialog'),$('info-dialog')])dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
$('place-search').addEventListener('input',renderCatalog);$('region-select').addEventListener('change',e=>{state.region=e.target.value;renderCatalog();});$('favorites-filter').addEventListener('click',()=>{state.favoritesOnly=!state.favoritesOnly;renderCatalog();});$('clear-filters').addEventListener('click',()=>{state.category='Все';state.region='all';state.favoritesOnly=false;$('place-search').value='';$('region-select').value='all';renderCategories();renderCatalog();});
$('save-place').addEventListener('click',()=>toggleFavorite(state.current));$('source-button').addEventListener('click',sourceInfo);$('help-button').addEventListener('click',help);$('retry-button').addEventListener('click',()=>choose(state.pending));$('reset-button').addEventListener('click',()=>engine?.reset());$('zoom-in').addEventListener('click',()=>engine?.zoom(-8));$('zoom-out').addEventListener('click',()=>engine?.zoom(8));
$('gyro-button').addEventListener('click',async()=>{if(!engine)return;if(engine.gyroEnabled){engine.disableGyro();toast('Управление пальцем включено.');return;}try{if(await engine.enableGyro()){toast('Датчики включены. Поворачивайте телефон.');$('view-hint').textContent='Поворачивайте телефон и оглядывайтесь вокруг';}}catch(error){toast(error.message);}});
$('quality-select').addEventListener('change',e=>{try{engine?.setQuality(e.target.value);storage.set('paworama.quality',e.target.value);}catch(error){e.target.value=engine?.quality||'auto';toast(error.message);}});
$('fullscreen-button').addEventListener('click',async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else if($('experience').requestFullscreen)await $('experience').requestFullscreen();else toast('На iPhone откройте страницу через «Поделиться → На экран Домой».');}catch{toast('Полный экран недоступен в этом браузере.');}});
$('cat-button').addEventListener('click',()=>setCatOpen($('cat-dialogue').hidden));$('cat-close').addEventListener('click',()=>setCatOpen(false));$('speak-button').addEventListener('click',speak);$('cat-next').addEventListener('click',()=>{const other=places.filter(p=>p.id!==state.current?.id);choose(other[Math.floor(Math.random()*other.length)]);});
$('share-place').addEventListener('click',async()=>{if(!state.current)return;if(state.current.local)return toast('Свою панораму можно передать вместе с исходным файлом.');const url=new URL(location.href);url.hash=encodeURIComponent(state.current.id);const data={title:`${state.current.name} · Paworama`,text:`Посмотри вокруг: ${state.current.name}, ${state.current.country}`,url:url.href};try{if(navigator.share)await navigator.share(data);else{await navigator.clipboard.writeText(data.url);toast('Ссылка на место скопирована.');}}catch(error){if(error.name!=='AbortError')toast('Скопируйте адрес страницы из строки браузера.');}});
$('upload-button').addEventListener('click',()=>$('panorama-file').click());$('panorama-file').addEventListener('change',async e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;if(file.size>128*1024*1024)return toast('Выберите панораму размером до 128 МБ.');if(!/^image\/(jpeg|png|webp)$/.test(file.type))return toast('Нужен снимок в формате JPG, PNG или WebP.');const url=URL.createObjectURL(file);state.localUrls.add(url);const place={id:`local-${Date.now()}`,name:file.name.replace(/\.[^.]+$/,''),country:'Личная коллекция',region:'',category:'Свои',description:'Ваше собственное окно в мир. Смотрите вокруг и сохраняйте впечатления.',story:'Мяу! Это твоя собственная круговая панорама. Потяни изображение или включи управление телефоном, чтобы рассмотреть всё вокруг. Какое красивое воспоминание!',fact:'Личная фотография остаётся в этом браузере: мы никуда её не загружаем.',image:url,thumbnail:url,local:true,source:{author:'Личная коллекция',license:'Ваш файл'}};try{await choose(place,{updateHash:false});if(state.current===place){places.unshift(place);renderCategories();renderDock();}else{URL.revokeObjectURL(url);state.localUrls.delete(url);}}catch{URL.revokeObjectURL(url);state.localUrls.delete(url);}});
document.addEventListener('keydown',e=>{if(e.key==='/'&&!$('catalog-dialog').open&&!$('info-dialog').open&&!['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)){e.preventDefault();openCatalog(false);$('place-search').focus();}});
window.addEventListener('hashchange',()=>{let id;try{id=decodeURIComponent(location.hash.slice(1));}catch{writeRoute(state.current);return;}const p=places.find(p=>p.id===id);if(p&&p!==state.current)choose(p,{updateHash:false});else if(!p&&state.current)writeRoute(state.current);});
window.addEventListener('pagehide',()=>{stopSpeech();});
window.addEventListener('beforeunload',()=>{cat?.dispose();engine?.dispose();for(const url of state.localUrls)URL.revokeObjectURL(url);clearTimeout(hintTimer);clearTimeout(toastTimer);});

try { cat=createCatGuide($('cat-canvas')); } catch { $('cat-canvas').hidden=true;toast('Миро расскажет о местах текстом. Нажмите на его имя.'); }
try {
  engine=new PanoramaEngine($('panorama'),{onView:updateView,onQuality:updateQuality,onStatus:status=>{
    if(status.type==='error'&&engine?.contextLost){state.contextInterrupted=true;showError(status.message);}
    else if(status.type==='ready'&&state.contextInterrupted){
      state.contextInterrupted=false;
      if(state.loading&&state.pending)showLoading(state.pending);
      else if(state.current){state.pending=null;$('loading').hidden=true;writeRoute(state.current);}
      else $('retry-button').disabled=!state.pending;
    } else if(status.type==='error'&&!state.pending)toast(status.message);
    if(status.type==='gyro'){$('gyro-button').setAttribute('aria-pressed',String(status.enabled));$('view-hint').textContent=status.enabled?'Поворачивайте телефон и оглядывайтесь вокруг':'Оглянитесь: потяните панораму мышью или пальцем';}
  }});
  const quality=storage.get('paworama.quality','auto');if(['auto','high','ultra'].includes(quality)){engine.setQuality(quality);$('quality-select').value=quality;}
  renderCategories();renderFavorites();renderDock();
  let id;try{id=decodeURIComponent(location.hash.slice(1));}catch{id='';}
  const first=places.find(p=>p.id===id)||places.find(p=>p.featured)||places.find(p=>p.popular)||places[0];
  if(first)choose(first);else showError('В каталоге пока нет панорам. Можно открыть собственный снимок через справку.');
} catch(error) { showError(error.message); }
hintTimer=setTimeout(()=>{$('cat-hint').hidden=true;},14000);
