import { frameAt, replayInk, tileOffset, type Recording, type Stroke } from "./replayModel";
import { boardObjectNode } from "./boardObjects";
import roomStyles from "./styles.css?inline";

const toData = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

export async function downloadReplay(recording: Recording, title: string, audio: Blob, fetchPart: (part: string, page?: number) => Promise<Blob>, includeVideo = true) {
  const images: Record<string, string> = {};
  for (const asset of recording.assets) {
    const pages = [...new Set(recording.timeline.flatMap(({ payload }) =>
      payload.type === "page" && payload.assetId === asset.id ? [payload.page] : [],
    ))];
    if (!pages.length) continue;
    if (asset.mime !== "application/pdf") {
      const image = await toData(await fetchPart(asset.id));
      for (const page of pages) images[`${asset.id}/${page}`] = image;
      continue;
    }
    for (const number of pages) {
      images[`${asset.id}/${number}`] = await toData(await fetchPart(asset.id, number));
    }
  }
  const videos = includeVideo ? recording.videos ?? [] : [];
  const fonts = new Set<string>();
  function optimize(stroke: Stroke): Stroke {
    if (stroke.element?.type === "text") {
      const font = stroke.element.font;
      if (font === "vazir-bold") fonts.add("Vazir-Bold");
      else {
        fonts.add("Vazir");
        if (font === "sans" || font === "serif") fonts.add(font === "sans" ? "BoardSans" : "BoardSerif");
      }
    }
    return { ...stroke, points: stroke.points.map(([x, y]) => [Math.round(x * 100000) / 100000, Math.round(y * 100000) / 100000]) };
  }
  const timeline = recording.timeline.map(({ at, payload }) => ({
    at, payload: payload.type === "page" ? { ...payload, strokes: payload.strokes.map(optimize) }
      : payload.type === "stroke" ? { ...payload, stroke: optimize(payload.stroke) } : payload,
  }));
  const embeddedFonts = await Promise.all([
    ["Vazir", "300 600", "Vazir"], ["Vazir", "650 900", "Vazir-Bold"],
    ["Board Sans", "400", "BoardSans"], ["Board Serif", "400", "BoardSerif"],
  ].filter(([, , file]) => fonts.has(file)).map(async ([family, weight, file]) => {
    const response = await fetch(`/fonts/${file}.woff2`);
    if (!response.ok) throw new Error("recording_font_unavailable");
    return `@font-face{font-family:"${family}";font-weight:${weight};src:url("${await toData(await response.blob())}") format("woff2")}`;
  }));
  const fontNotices = await Promise.all(["Vazir", "BoardSans", "BoardSerif"]
    .filter((file) => fonts.has(file) || file === "Vazir" && fonts.has("Vazir-Bold")).map(async (file) => {
    const response = await fetch(`/fonts/${file}-LICENSE.txt`);
    if (!response.ok) throw new Error("recording_font_unavailable");
    return response.text();
  }));
  const json = JSON.stringify({
    title, audio: await toData(audio), images, timeline, participants: recording.participants ?? [],
    ownerId: recording.ownerId, videos, videoIncomplete: includeVideo && recording.videoIncomplete,
  }).replace(/</g, "\\u003c");
  const html = `<!doctype html><html dir="rtl" lang="fa"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>بازپخش کلاس</title><style>${roomStyles.replace(/@font-face\s*\{[^}]*\}/g, "")}${embeddedFonts.join("")}[hidden]{display:none!important}</style>
<main class="room fixed-room replay-room">
<header class="room-bar"><div class="room-title"><span class="star-motif" aria-hidden="true"></span><h1 id="title"></h1><span class="room-status">بازپخش</span></div></header>
<div id="workspace" class="class-workspace" data-view="stage">
<section class="teacher-dock" aria-label="مدرسان"><header><h2>مدرس</h2></header><div id="teachers" class="teacher-feed"></div><p id="no-teacher" class="teacher-empty" hidden>نام مدرسی در گزارش حضور ثبت نشده است.</p></section>
<nav class="mobile-class-nav" aria-label="بخش‌های بازپخش">
<button type="button" data-jump="stage" aria-pressed="true">صحنه</button><button type="button" data-jump="people" aria-pressed="false">افراد</button><button type="button" data-jump="chat" aria-pressed="false">گفت‌وگو</button>
</nav>
<section class="stage fixed-stage" aria-label="صحنه بازپخش">
<div class="stage-toolbar replay-stage-title"><h2 id="label">صحنه کلاس</h2></div>
<div id="share" class="replay-shares" hidden></div>
<p id="empty-stage" class="stage-empty">در این لحظه ارائه‌ای روی صحنه نیست.</p>
<div id="well" class="presentation-well" hidden><div id="paper" class="presentation-paper" style="--paper-ratio:1.333333"><img id="slide" class="slide-content" hidden alt="اسلاید"><svg id="ink" class="presentation-ink" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"></svg></div></div>
<div id="cameras" class="student-grid replay-students" hidden></div>
</section>
<div class="people-dock"><section class="panel" aria-label="شرکت‌کنندگان"><header class="panel-head"><h2>شرکت‌کنندگان</h2><span id="present-count"></span></header><div class="people-scroll"><p id="no-people" class="panel-empty" hidden>گزارش حضور این ضبط در دسترس نیست.</p><ul id="people" class="people-list"></ul></div></section></div>
<div class="chat-dock"><section class="panel" aria-label="گفت‌وگو"><header class="panel-head"><h2>گفت‌وگو</h2></header><ol id="chat" class="chat-list replay-chat-list"></ol></section></div>
</div>
<footer class="replay-transport" aria-label="کنترل بازپخش">
<audio id="audio" hidden preload="metadata"></audio>
<div class="replay-timeline"><bdi id="elapsed"></bdi><input id="seek" type="range" min="0" max="1" step=".05" value="0" disabled dir="ltr" aria-label="زمان بازپخش"><bdi id="duration"></bdi></div>
<div class="replay-actions">
<button id="play" class="presentation-button" type="button">پخش</button><button id="back" class="presentation-button" type="button">۱۰ ثانیه عقب</button><button id="stop" class="presentation-button" type="button">توقف</button><button id="forward" class="presentation-button" type="button">۱۰ ثانیه جلو</button>
<label>سرعت <select id="speed"><option value=".75">۰٫۷۵×</option><option value="1" selected>۱×</option><option value="1.25">۱٫۲۵×</option><option value="1.5">۱٫۵×</option><option value="1.75">۱٫۷۵×</option><option value="2">۲×</option></select></label>
</div><p id="error" class="presentation-error" role="alert" hidden>پخش شروع نشد. دوباره دکمهٔ پخش را بزنید.</p>
<p id="partial-video" class="replay-recording-note" hidden>بخشی از تصویر این ضبط در دسترس نیست.</p></footer>
</main>
<script id="font-licenses" type="application/json">${JSON.stringify(fontNotices).replace(/</g, "\\u003c")}</script>
<script id="data" type="application/json">${json}</script><!-- embedded-video --><script>
const boardObjectNode=(${boardObjectNode.toString()});
const tileOffset=(${tileOffset.toString()}), replayInk=(${replayInk.toString()}), frameAt=(${frameAt.toString()});
const get=id=>document.getElementById(id), data=JSON.parse(get('data').textContent), audio=get('audio'), paper=get('paper'), slide=get('slide'), ink=get('ink');
get('title').textContent=data.title;audio.src=data.audio;let shown=-2, file='';
const seek=get('seek'), play=get('play'), chat=get('chat'), teachers=get('teachers'), people=get('people');
const views=[...document.querySelectorAll('[data-jump]')];
for(const button of views)button.onclick=()=>{get('workspace').dataset.view=button.dataset.jump;for(const option of views)option.setAttribute('aria-pressed',String(option===button))};
const element=(tag,cls,value)=>{const node=document.createElement(tag);node.className=cls;if(value!==undefined)node.textContent=value;return node};
const roleName={teacher:'مدرس',assistant:'دستیار مدرس',student:'دانش‌آموز',observer:'ناظر'};
const rows=data.participants.map(member=>{
 const initials=member.name.trim().split(/\\s+/).slice(0,2).map(part=>part[0]).join('');
 const row=element('li','person'), badge=element('span','replay-member-state');
 const avatar=element('span','person-avatar',initials);avatar.setAttribute('aria-hidden','true');
 row.append(avatar,element('span','person-name',member.name),element('span','person-role',roleName[member.role]||''),badge);people.append(row);
 let tile, tileState;
 if(member.role==='teacher'){
  tile=element('figure','tile replay-avatar');tileState=element('span','replay-member-state');
  const media=element('div','tile-media'), portrait=element('div','tile-avatar'), name=element('figcaption','tile-name');
  portrait.setAttribute('aria-hidden','true');portrait.append(element('span','',initials));media.append(portrait);
  name.append(element('span','tile-name-text',member.name),tileState);tile.append(media,name);teachers.append(tile);
 }
 return {member,row,badge,tile,tileState};
});
get('partial-video').hidden=!data.videoIncomplete;
get('no-people').hidden=rows.length>0;
const mediaViews=new Map(), shares=get('share'), cameras=get('cameras');
function videosAt(time){
 const visible=new Map();
 for(let i=data.videos.length-1;i>=0;i--){
  const clip=data.videos[i];
  const key=clip.kind+':'+(clip.identity||clip.userId||'owner');
  if(!visible.has(key)&&time>=clip.start&&time<clip.start+clip.duration)visible.set(key,clip);
 }
 return visible;
}
function renderVideo(clip){
 const shared=clip.kind==='screen', teacher=(clip.role||'teacher')==='teacher';
 const figure=element('figure',shared?'replay-share':'tile');
 figure.toggleAttribute('data-teacher',teacher);
 const media=element('div',shared?'replay-screen':'tile-media'), video=document.createElement('video');
 video.playsInline=true;video.muted=true;video.preload='auto';
 if(shared)video.style.cssText='width:100%;height:100%;object-fit:contain';
 const owner=clip.userId||data.ownerId;
 const name=clip.name||rows.find(({member})=>member.id===owner)?.member.name||'مدرس';
 media.append(video);figure.append(media,element('figcaption',shared?'':'tile-name',name));
 (shared?shares:teacher?teachers:cameras).append(figure);
 const content=get('clip-'+clip.id).textContent;
 const parts=[];
 for(let offset=0;offset<content.length;offset+=65536){
  const bytes=atob(content.slice(offset,offset+65536));
  parts.push(Uint8Array.from(bytes,c=>c.charCodeAt(0)));
 }
 const url=URL.createObjectURL(new Blob(parts,{type:clip.mime}));
 video.onloadedmetadata=()=>syncVideo(video,clip);
 video.src=url;
 return {clip,video,figure,url};
}
function syncVideo(video,clip){
 if(!clip||!Number.isFinite(video.duration))return;
 const target=Math.max(0,Math.min(video.duration,audio.currentTime-clip.start/1000));
 if(!video.seeking&&Math.abs(video.currentTime-target)>(audio.paused ? .04 : .35))video.currentTime=target;
 video.playbackRate=audio.playbackRate;
 if(audio.paused)video.pause();
 else if(video.paused&&!video.ended)video.play().catch(()=>{});
}
function paintVideos(time){
 const visible=videosAt(time), filmedTeachers=new Set();
 let teacherShares=0, shareCount=0;
 for(const [key,view] of mediaViews){
  if(visible.get(key)===view.clip)continue;
  view.video.pause();view.video.removeAttribute('src');view.video.load();view.figure.remove();
  URL.revokeObjectURL(view.url);mediaViews.delete(key);
 }
 for(const [key,clip] of visible){
  if(!mediaViews.has(key))mediaViews.set(key,renderVideo(clip));
  syncVideo(mediaViews.get(key).video,clip);
  const teacher=(clip.role||'teacher')==='teacher';
  if(clip.kind==='screen'){shareCount++;if(teacher)teacherShares++;}
  else if(teacher)filmedTeachers.add(clip.userId||data.ownerId);
 }
 for(const {member,tile} of rows)if(tile)tile.hidden=filmedTeachers.has(member.id);
 teachers.hidden=teachers.childElementCount===0;get('no-teacher').hidden=!teachers.hidden;
 shares.hidden=shares.childElementCount===0;shares.toggleAttribute('data-mixed',teacherShares>0&&teacherShares<shareCount);
 cameras.hidden=cameras.childElementCount===0;
 return !shares.hidden||!cameras.hidden;
}
const format=sec=>{const n=Math.floor(sec);return Math.floor(n/60)+':'+String(n%60).padStart(2,'0')};
const jump=time=>{if(Number.isFinite(audio.duration)){audio.currentTime=Math.max(0,Math.min(audio.duration,time));paint()}};
seek.oninput=()=>jump(Number(seek.value));
play.onclick=()=>{if(!audio.paused){audio.pause();return}audio.play().then(()=>{get('error').hidden=true},()=>{get('error').hidden=false})};
audio.onplay=audio.onpause=audio.onended=()=>{play.textContent=audio.paused?'پخش':'مکث';paint()};
get('speed').onchange=e=>{audio.playbackRate=Number(e.target.value);paint()};
get('stop').onclick=()=>{audio.pause();jump(0)};
get('back').onclick=()=>jump(audio.currentTime-10);get('forward').onclick=()=>jump(audio.currentTime+10);
slide.onload=()=>{if(file&&slide.naturalHeight)paper.style.setProperty('--paper-ratio',slide.naturalWidth/slide.naturalHeight)};
function paint(){
 const time=audio.currentTime*1000, duration=Number.isFinite(audio.duration)?audio.duration:0;
 get('elapsed').textContent=format(audio.currentTime);get('duration').textContent=format(duration);
 seek.max=duration||1;seek.disabled=!duration;seek.value=audio.currentTime;seek.setAttribute('aria-valuetext',format(audio.currentTime));
 let count=0;
 for(const {member,row,badge,tile,tileState} of rows){
  const here=member.intervals.some(([start,end])=>time>=start&&time<end);
  if(here)count++;
  row.toggleAttribute('data-away',!here);badge.textContent=here?'حاضر':'خارج';
  if(tile){tile.toggleAttribute('data-away',!here);tileState.textContent=badge.textContent;}
 }
 get('present-count').textContent=count.toLocaleString('fa-IR')+' حاضر';
 const hasStageVideo=paintVideos(time);
 get('empty-stage').hidden=hasStageVideo||!get('well').hidden;
 let lo=0,hi=data.timeline.length;while(lo<hi){const i=(lo+hi)>>>1;if(data.timeline[i].at<=time)lo=i+1;else hi=i}
 const last=lo-1;if(last===shown)return;shown=last;
 const follow=chat.scrollHeight-chat.scrollTop-chat.clientHeight<48;
 const messages=data.timeline.slice(0,last+1).filter(e=>e.payload.type==='chat').map(e=>{
  const item=element('li','chat-item'), meta=element('div','chat-meta');
  meta.append(element('span','chat-author',e.payload.name),element('time','',format(e.at/1000)));
  item.append(meta,element('p','chat-body',e.payload.body));return item;
 });chat.replaceChildren(...(messages.length?messages:[element('li','panel-empty','تا این لحظه پیامی نیست.')]));if(follow)chat.scrollTop=chat.scrollHeight;
 const frame=frameAt(data.timeline,last), board=frame.mode==='board';
 get('well').hidden=frame.mode==='hidden';get('empty-stage').hidden=frame.mode!=='hidden'||hasStageVideo;
 paper.toggleAttribute('data-board',frame.mode==='board');
 get('label').textContent=frame.mode==='document'?'اسلاید · صفحه '+frame.page.toLocaleString('fa-IR'):frame.mode==='board'?'تخته سفید':'صحنه کلاس';
 const key=frame.mode==='document'&&frame.assetId?frame.assetId+'/'+frame.page:'';
 if(key!==file){
  file=key;slide.hidden=!data.images[key];paper.style.setProperty('--paper-ratio','1.333333');
  if(!slide.hidden)slide.src=data.images[key];else slide.removeAttribute('src');
 }
 const geometry=replayInk(frame.strokes,board,tileOffset), marks=document.createDocumentFragment();
 for(const s of geometry.lines){
  if(board && s.element){
   const holder=document.createElementNS('http://www.w3.org/2000/svg','g');
   holder.setAttribute('transform','scale(1.302083333 1.736111111)');
   holder.append(boardObjectNode(s.element));
   marks.append(holder);continue;
  }
  const line=document.createElementNS('http://www.w3.org/2000/svg','polyline');
  line.setAttribute('points',s.path);line.setAttribute('fill','none');line.setAttribute('stroke',s.color);line.setAttribute('stroke-width',s.width);line.setAttribute('stroke-linecap','round');line.setAttribute('stroke-linejoin','round');line.setAttribute('vector-effect','non-scaling-stroke');marks.append(line);
 }
 ink.replaceChildren(marks);ink.setAttribute('viewBox',geometry.viewBox);
 if(board)paper.style.setProperty('--paper-ratio',geometry.ratio);
}audio.addEventListener('timeupdate',paint);audio.addEventListener('seeked',paint);audio.addEventListener('durationchange',paint);paint();
</script></html>`;
  const marker = "<!-- embedded-video -->";
  const split = html.indexOf(marker);
  const parts: BlobPart[] = [html.slice(0, split)];
  for (const clip of videos) {
    const data = await toData(await fetchPart(`video-${clip.id}`));
    parts.push(new Blob([`<script type="application/octet-stream" id="clip-${clip.id}">`, data.slice(data.indexOf(",") + 1), "</script>"]));
  }
  parts.push(html.slice(split + marker.length));
  const href = URL.createObjectURL(new Blob(parts, { type: "text/html;charset=UTF-8" }));
  const link = document.createElement("a");
  link.href = href;
  link.download = (title.replace(/[<>:"/\\|?*]/g, "-").slice(0, 110) || "classroom-replay") + (includeVideo ? ".html" : "-کم‌حجم.html");
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 60000);
}
