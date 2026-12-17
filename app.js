const KEY='mi_agenda_items_v1';
let items=JSON.parse(localStorage.getItem(KEY)||'[]');
const DELETED_KEY='mi_agenda_deleted_items_v1';
let deletedItems=JSON.parse(localStorage.getItem(DELETED_KEY)||'[]');
if(!Array.isArray(deletedItems))deletedItems=[];
let currentView='today', calendarDate=new Date();

const $=id=>document.getElementById(id);
const iso=d=>{const x=new Date(d);return new Date(x.getTime()-x.getTimezoneOffset()*60000).toISOString().slice(0,10)};
const today=iso(new Date());
const PUSH_URL='https://mi-agenda-notificaciones.maxialcoy.workers.dev';
const PUSH_SUB_KEY='mi_agenda_push_subscription_id';
const DEFAULT_REMINDER_MINUTES=120;

function save(){localStorage.setItem(KEY,JSON.stringify(items));render()}

function base64urlToUint8Array(base64url){
  const padded=base64url+'='.repeat((4-(base64url.length%4))%4);
  const binary=atob(padded.replace(/-/g,'+').replace(/_/g,'/'));
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
  return bytes;
}

function isNativeNotifications(){return !!(window.NativeNotifications?.isNative?.()||window.Capacitor?.isNativePlatform?.());}
async function setupPush(){
  if(window.NativeNotifications && isNativeNotifications()){
    const result=await window.NativeNotifications.requestPermissions();
    if(result?.display!=='granted') throw new Error('Permiso de notificaciones no concedido.');
    return 'native';
  }
  if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window))throw new Error('Este navegador no admite notificaciones.');
  if(Notification.permission!=='granted'){const permission=await Notification.requestPermission();if(permission!=='granted')throw new Error('Permiso de notificaciones no concedido.');}
  const reg=await navigator.serviceWorker.ready;let subscription=await reg.pushManager.getSubscription();
  if(!subscription){const r=await fetch(PUSH_URL+'/public-key',{cache:'no-store'});if(!r.ok)throw new Error('No se pudo obtener la clave VAPID.');const data=await r.json();subscription=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:base64urlToUint8Array(data.publicKey)});}
  const subJson=subscription.toJSON();const response=await fetch(PUSH_URL+'/subscribe',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint:subJson.endpoint,expirationTime:subJson.expirationTime||null,keys:subJson.keys})});
  if(!response.ok)throw new Error('No se pudo registrar el móvil en el servidor.');const saved=await response.json();localStorage.setItem(PUSH_SUB_KEY,String(saved.subscriptionId));return saved.subscriptionId;
}
function nativeNotificationId(taskId,suffix){let h=2166136261;const str=String(taskId)+':'+suffix;for(let i=0;i<str.length;i++){h^=str.charCodeAt(i);h=Math.imul(h,16777619);}return (Math.abs(h)>>>0)%1900000000+1000;}
async function scheduleRemoteReminder(x){
  if(!x.reminder||!x.time||!x.date||x.unscheduled||x.done)return;
  const due=new Date(x.date+'T'+x.time+':00');if(!Number.isFinite(due.getTime())||due.getTime()<=Date.now()+5000)return;
  if(window.NativeNotifications&&isNativeNotifications()){
    try{
      await setupPush();
      const earlyMinutes=Number(x.reminderMinutes??DEFAULT_REMINDER_MINUTES);
      await window.NativeNotifications.cancel([nativeNotificationId(x.id,'exact'),nativeNotificationId(x.id,'early')]);
      const notifications=[{id:nativeNotificationId(x.id,'exact'),title:x.title,body:'Es la hora de tu tarea.',scheduleAt:due.toISOString(),extra:{taskId:x.id,kind:'exact'}}];
      if(earlyMinutes>0){const early=new Date(due.getTime()-earlyMinutes*60000);if(early.getTime()>Date.now()+5000)notifications.push({id:nativeNotificationId(x.id,'early'),title:'Próximamente: '+x.title,body:'Tu tarea es a las '+x.time+'.',scheduleAt:early.toISOString(),extra:{taskId:x.id,kind:'early'}});}
      await window.NativeNotifications.schedule(notifications);
    }catch(e){console.warn('No se pudo programar la notificación local:',e);}return;
  }
  try{const subscriptionId=await setupPush();const mins=Number(x.reminderMinutes??DEFAULT_REMINDER_MINUTES),dueAt=due.getTime()-mins*60000;if(dueAt<=Date.now()+5000)return;await fetch(PUSH_URL+'/reminder',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:x.id,subscriptionId,dueAt,title:x.title,itemTime:x.time})});}catch(e){console.warn('No se pudo programar el aviso push:',e);}
}
async function deleteRemoteReminder(id){
  if(window.NativeNotifications&&isNativeNotifications()){try{await window.NativeNotifications.cancel([nativeNotificationId(id,'exact'),nativeNotificationId(id,'early')]);}catch(e){console.warn(e);}return;}
  try{await fetch(PUSH_URL+'/reminder?id='+encodeURIComponent(id),{method:'DELETE'});}catch(e){}
}
async function scheduleAllNativeReminders(){if(!window.NativeNotifications||!isNativeNotifications())return;for(const x of items){if(x.reminder&&!x.done)await scheduleRemoteReminder(x);}}

function fmtDate(s){return new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'short'}).format(new Date(s+'T12:00:00'))}
function esc(s){return String(s||'').replace(/[&<>\"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#039;'}[m]))}

function render(){
  normalizeFlexibleItems();
  const app=$('app'); $('pageTitle').textContent={today:'Hoy',calendar:'Calendario',tasks:'Agenda',shared:'Ajustes'}[currentView];
  if(currentView==='today') renderToday(app);
  if(currentView==='tasks') renderTasks(app);
  if(currentView==='calendar') renderCalendar(app);
  if(currentView==='shared') renderShared(app);
}
function priorityLabel(p){
  return p==='flexible'?'🟢 Flexible':p==='priority'?'🟠 Prioritaria':p==='urgent'?'🔴 Muy importante':'⚪ Normal';
}
function isFlexible(x){return !x.unscheduled && (x.priority||'normal')==='flexible' && !x.done;}
function getAgendaDate(x){
  if(x.unscheduled) return null;
  if(!isFlexible(x)) return x.date;
  const start=x.flexibleFrom||x.date;
  if(start<today) return today;
  return start;
}
function normalizeFlexibleItems(){
  let changed=false;
  items.forEach(x=>{
    if(isFlexible(x) && x.date!==today){
      if(!x.flexibleFrom) x.flexibleFrom=x.date;
      x.date=today;
      changed=true;
    }
  });
  if(changed) localStorage.setItem(KEY,JSON.stringify(items));
}
normalizeFlexibleItems();
function itemHtml(x, compact=false){
  const time=x.time?` · ${x.time}`:(x.type==='task'&&x.allDay?' · Todo el día':'');
  return `<div class="card ${compact?'upcoming-item ':''}${x.type==='event'?'event ':''}${x.done?'done ':''}priority-${x.priority||'normal'}">
    <div class="item">
      ${x.type==='task'?`<button class="check-btn ${x.done?'done':''}" onclick="toggleItem('${x.id}')" title="${x.done?'Marcar como pendiente':'Marcar como hecha'}"><span class="pokeball-bg"></span></button>`:`<div class="check-btn" style="border-color:#6d5dfc"></div>`}
      <div class="item-main"><div class="item-title">${esc(x.title)}</div><div class="meta">${x.time?'🕐 '+x.time+' · ':''}${x.allDay?'☀️ Todo el día · ':''}${fmtDate(x.date)}${x.priority&&x.priority!=='normal'?` · ${priorityLabel(x.priority)}`:''}${x.done?' · ✓ Hecha':''}</div>${x.notes?`<div class="meta">${esc(x.notes)}</div>`:''}</div>
      <button class="small-btn delete-task" onclick="deleteItem('${x.id}')" title="Eliminar">🗑️</button>
    </div>
  </div>`;
}
function renderToday(app){
  const todays=items.filter(x=>getAgendaDate(x)===today).sort(sortAgenda);
  const upcoming=items.filter(x=>getAgendaDate(x)>today).sort(sortAgenda).slice(0,5);
  const dateLabel=new Intl.DateTimeFormat('es-ES',{weekday:'long',day:'numeric',month:'long'}).format(new Date());
  app.innerHTML=`<div class="today-hero">
    <div class="muted">${dateLabel}</div>
    <h2>${todays.length?`Tienes ${todays.length} ${todays.length===1?'cosa':'cosas'} para hoy`:'No tienes nada para hoy 🎉'}</h2>
    <p>${todays.length?'Aquí tienes lo principal de hoy.':'Puedes añadir una tarea o una cita con el botón +.'}</p>
  </div>
  <div class="section-title"><h2>${todays.length?'Lo de hoy':'Tu día'}</h2></div>
  ${todays.length?todays.map(itemHtml).join(''):`<div class="card empty">✨ Día libre. No tienes tareas ni citas.</div>`}
  <div class="section-title"><h2>Próximamente</h2></div>
  ${upcoming.length?upcoming.map(x=>itemHtml(x,true)).join(''):`<div class="card empty">No hay nada programado todavía.</div>`}`;
  setTimeout(()=>showTodayPopup(todays),250);
}
function showTodayPopup(todays){
  if(sessionStorage.getItem('todayPopupShown')===today) return;
  sessionStorage.setItem('todayPopupShown',today);
  const existing=document.getElementById('todayPopup');
  if(existing) existing.remove();
  const box=document.createElement('div');
  box.id='todayPopup';
  box.className='today-popup';
  box.innerHTML=`<div class="popup-card">
    <button class="close popup-close" onclick="document.getElementById('todayPopup').remove()">×</button>
    <div class="popup-icon">${todays.length?'📋':'☀️'}</div>
    <div class="muted">Buenos días</div>
    <h2>${todays.length?`Esto es lo que tienes hoy`:'Hoy no tienes nada pendiente'}</h2>
    ${todays.length?`<div class="popup-list">${todays.map(x=>`<div><b>${x.time?x.time+' · ':''}${esc(x.title)}</b><small>${x.allDay?'Todo el día':(x.time?'Con hora':'Sin hora')}</small></div>`).join('')}</div>`:`<p class="muted">Disfruta del día. Si quieres, puedes añadir algo con el botón +.</p>`}
    <button class="primary" onclick="document.getElementById('todayPopup').remove()">Ver mi día</button>
  </div>`;
  document.body.appendChild(box);
}
function startOfWeek(date){
  const d=new Date(date);
  const day=(d.getDay()+6)%7;
  d.setHours(0,0,0,0);
  d.setDate(d.getDate()-day);
  return d;
}
function endOfWeek(date){
  const d=startOfWeek(date);
  d.setDate(d.getDate()+6);
  return d;
}
function dateKey(d){return iso(d)}
function labelForAgendaDay(date){
  if(date===today) return 'HOY';
  const tomorrow=iso(new Date(Date.now()+86400000));
  if(date===tomorrow) return 'MAÑANA';
  return new Intl.DateTimeFormat('es-ES',{weekday:'long',day:'numeric',month:'long'}).format(new Date(date+'T12:00:00'));
}
function renderTasks(app){
  const offset=window.agendaWeekOffset||0;
  const base=new Date(); base.setDate(base.getDate()+offset*7);
  const weekStart=startOfWeek(base), weekEnd=endOfWeek(base);
  const startKey=dateKey(weekStart), endKey=dateKey(weekEnd);
  const weekItems=items.filter(x=>getAgendaDate(x)>=startKey&&getAgendaDate(x)<=endKey)
    .sort((a,b)=>a.date.localeCompare(b.date)||(a.time||'99:99').localeCompare(b.time||'99:99')||(a.done-b.done));
  const pending=weekItems.filter(x=>!x.done).length;
  const groups={}; weekItems.forEach(x=>(groups[getAgendaDate(x)] ||= []).push(x));
  const sections=Object.keys(groups).sort().map(date=>`
    <section class="task-day"><div class="task-day-title"><div>${labelForAgendaDay(date)}</div><span>${groups[date].length} ${groups[date].length===1?'elemento':'elementos'}</span></div>
    ${groups[date].map(itemHtml).join('')}</section>`).join('');
  const monthLabel=new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'short'}).format(weekStart)+' – '+new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'short',year:'numeric'}).format(weekEnd);
  const future=items.filter(x=>getAgendaDate(x)>dateKey(endOfWeek(new Date()))).length;
  app.innerHTML=`<div class="week-switch">
    <button class="small-btn" onclick="changeAgendaWeek(-1)">‹</button>
    <div><h2>${offset===0?'Esta semana':monthLabel}</h2><span class="muted">${monthLabel} · ${pending} pendientes</span></div>
    <button class="small-btn" onclick="changeAgendaWeek(1)">›</button>
  </div>
  ${offset!==0?`<button class="secondary-btn" onclick="agendaWeekOffset=0;render()">↩ Volver a esta semana</button>`:''}
  ${weekItems.length?sections:`<div class="card empty">✨ No tienes nada programado esta semana.</div>`}
  <div class="week-summary card"><b>${future?`Tienes ${future} ${future===1?'elemento':'elementos'} en semanas futuras.`:'No tienes nada programado más adelante.'}</b>${future?`<button class="secondary-btn" onclick="showFutureItems()">Ver futuras →</button>`:''}</div>`;
}
function changeAgendaWeek(n){window.agendaWeekOffset=(window.agendaWeekOffset||0)+n;render()}
function renderCalendar(app){
  const y=calendarDate.getFullYear(),m=calendarDate.getMonth();
  const first=new Date(y,m,1), days=new Date(y,m+1,0).getDate();
  let start=(first.getDay()+6)%7;
  let cells='';
  for(let i=0;i<start;i++) cells+='<div class="day muted-day"></div>';
  for(let d=1;d<=days;d++){
    const ds=iso(new Date(y,m,d)), count=items.filter(x=>!x.unscheduled&&getAgendaDate(x)===ds).length;
    cells+=`<div class="day ${ds===today?'today':''}" onclick="calendarDay('${ds}')"><div class="daynum">${d}</div>${count?'<span class="dot"></span>'.repeat(Math.min(count,4)):''}</div>`;
  }
  app.innerHTML=`<div class="calendar-head"><h2>${new Intl.DateTimeFormat('es-ES',{month:'long',year:'numeric'}).format(first)}</h2><div class="month-nav"><button class="small-btn" onclick="changeMonth(-1)">‹</button><button class="small-btn" onclick="changeMonth(1)">›</button></div></div>
  <div class="weekdays">${['L','M','X','J','V','S','D'].map(x=>`<div class="weekday">${x}</div>`).join('')}</div><div class="days">${cells}</div>
  <div id="selectedDay"></div>`;
}
function calendarDay(ds){
  const found=items.filter(x=>getAgendaDate(x)===ds);
  $('selectedDay').innerHTML=`<div class="section-title"><h2>${fmtDate(ds)}</h2></div>${found.length?found.map(itemHtml).join(''):`<div class="card empty">No hay nada para este día.</div>`}`;
}
function changeMonth(n){calendarDate.setMonth(calendarDate.getMonth()+n);render()}
function renderShared(app){
  app.innerHTML=`<div class="share-card"><h2>⚙️ Ajustes</h2>
  <p>Tu agenda es local y tus datos se guardan en este dispositivo.</p>
  <button class="primary" onclick="enableDailyNotifications()">🔔 Activar aviso diario</button>
  <div class="settings-row"><div><b>Hora del aviso</b><div class="muted">Cuándo quieres recibir el resumen</div></div><input class="time-input" id="dailyTime" type="time" value="${localStorage.getItem('dailyTime')||'08:00'}" onchange="saveDailyTime(this.value)"></div>
  <p class="muted" style="margin-top:12px">El aviso diario resume lo que tienes programado para hoy.</p>
  </div>
  <div class="share-card">
    <h3>💾 Copias de seguridad</h3>
    <p class="muted">Guarda una copia completa de tus tareas y citas para poder recuperarlas si cambias de móvil, borras los datos o pasa cualquier cosa.</p>
    <div class="backup-actions">
      <button class="backup-btn" onclick="exportBackup()">⬇️ <b>Guardar copia</b><small>Descargar ahora</small></button>
      <button class="backup-btn" onclick="document.getElementById('backupFile').click()">⬆️ <b>Restablecer copia</b><small>Recuperar calendario</small></button>
    </div>
    <input id="backupFile" type="file" accept=".json,application/json" hidden onchange="importBackup(event)">
    <div class="backup-status" id="backupStatus">Puedes guardar una copia cuando quieras.</div>
  </div>`;
}

function exportBackup(){
  const backup={app:"Mi Agenda",version:3,exportedAt:new Date().toISOString(),items:items,deletedItems:deletedItems};
  const blob=new Blob([JSON.stringify(backup,null,2)],{type:"application/json"});
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a");
  const stamp=new Intl.DateTimeFormat("es-ES",{year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()).replace(/\//g,"-");
  a.href=url;
  a.download=`mi-agenda-copia-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  const status=document.getElementById("backupStatus");
  if(status) status.textContent="✅ Copia guardada correctamente.";
}
function importBackup(event){
  const file=event.target.files[0];
  if(!file) return;
  const reader=new FileReader();
  reader.onload=()=>{
    try{
      const data=JSON.parse(reader.result);
      if(!data || data.app!=="Mi Agenda" || !Array.isArray(data.items)) throw new Error("Archivo no válido");
      if(!confirm("Esto reemplazará las tareas y citas actuales por las de la copia. ¿Quieres continuar?")) return;
      items=data.items; deletedItems=Array.isArray(data.deletedItems)?data.deletedItems:[]; localStorage.setItem(DELETED_KEY,JSON.stringify(deletedItems)); save(); alert("✅ Copia restaurada correctamente.");
    }catch(e){alert("No se ha podido restaurar la copia. Comprueba que sea un archivo de Mi Agenda.");}
    finally{event.target.value="";}
  };
  reader.readAsText(file);
}


function installReminderControls(){
  const reminder=$('reminder');
  if(!reminder || $('reminderTimeWrap')) return;
  const label=document.createElement('label');
  label.id='reminderTimeWrap';
  label.textContent='Avisarme con antelación';
  const select=document.createElement('select');
  select.id='reminderMinutes';
  [
    ['5','5 minutos antes'],
    ['10','10 minutos antes'],
    ['15','15 minutos antes'],
    ['30','30 minutos antes'],
    ['60','1 hora antes'],
    ['120','2 horas antes'],
    ['1440','1 día antes']
  ].forEach(([value,text])=>{
    const option=document.createElement('option');
    option.value=value;
    option.textContent=text;
    if(value==='120') option.selected=true;
    select.appendChild(option);
  });
  label.appendChild(select);
  reminder.closest('label').insertAdjacentElement('afterend',label);
  const style=document.createElement('style');
  style.textContent=`
    dialog{border:0;outline:0;padding:0;background:transparent;max-width:calc(100vw - 20px);max-height:calc(100dvh - 20px);margin:auto;overflow:hidden}
    #formDialog .dialog-card{width:min(520px,calc(100vw - 20px));max-height:calc(100dvh - 20px);overflow-y:auto;-webkit-overflow-scrolling:touch;padding:18px;border-radius:22px}
    #formDialog .dialog-head{position:sticky;top:-18px;background:white;z-index:3;padding-top:2px;padding-bottom:8px}
    #formDialog #reminderTimeWrap{display:none}
    #formDialog #reminderTimeWrap select{margin-top:6px}
    @media(max-width:480px){
      #formDialog .dialog-card{padding:16px;border-radius:20px}
      #formDialog label{margin:9px 0}
      #formDialog input,#formDialog select,#formDialog textarea{padding:10px}
      #formDialog .primary{margin-top:5px}
    }
  `;
  document.head.appendChild(style);
}


function initTimePicker(){
  const h=$('pickerHour'),m=$('pickerMinute');
  if(!h||!m) return;
  if(!h.options.length){
    for(let i=0;i<24;i++){
      const o=document.createElement('option');
      o.value=String(i).padStart(2,'0'); o.textContent=String(i).padStart(2,'0'); h.appendChild(o);
    }
    for(let i=0;i<60;i++){
      const o=document.createElement('option');
      o.value=String(i).padStart(2,'0'); o.textContent=String(i).padStart(2,'0'); m.appendChild(o);
    }
  }
}
function openTimePicker(){
  initTimePicker();
  const current=$('time').value||'';
  const parts=current.split(':');
  const now=new Date();
  $('pickerHour').value=parts[0]||String(now.getHours()).padStart(2,'0');
  $('pickerMinute').value=parts[1]||String(now.getMinutes()).padStart(2,'0');
  $('timePickerDialog').showModal();
}
function confirmTimePicker(){
  $('time').value=$('pickerHour').value+':'+$('pickerMinute').value;
  $('timePickerDialog').close();
}

function openTaskForm(){addDialog.close();$('formTitle').textContent='Nueva tarea';$('itemType').value='task';openForm();updateFormType()}
function openForm(){
  
const themeStyle=document.createElement('style');
themeStyle.textContent=`
:root{
  --bg:#252923;--surface:#30352d;--surface2:#383d34;--text:#f0f1eb;--muted:#aeb4a7;
  --accent:#65783b;--accent2:#758a45;--border:#4a5144;--danger:#b86a63;--warn:#b28a4a;
}
body{background:var(--bg)!important;color:var(--text)!important}
.topbar{background:rgba(37,41,35,.94)!important}
.eyebrow{color:#aeb4a7}.topbar h1{color:var(--text)}
.icon-btn{background:var(--surface)!important;color:var(--text);box-shadow:0 2px 12px #0005!important;font-size:28px}
.content{color:var(--text)}
.card,.today-hero,.share-card,.popup-card,.dialog-card{background:var(--surface)!important;color:var(--text);box-shadow:0 5px 22px #0005!important}
.card.empty{color:var(--muted)}
.meta,.muted,.popup-list small{color:var(--muted)!important}
.bottom-nav{background:#20241f!important;border-color:#3c4239!important}
.bottom-nav button{color:#9da398}.bottom-nav button.active{color:#9aaa62}
.fab{background:var(--accent)!important;box-shadow:0 8px 24px #0008!important}
.primary{background:var(--accent)!important}
.secondary-btn{background:#3d4734!important;color:#c8d5a9!important}
.small-btn,.close{background:var(--surface2)!important;color:var(--text)}
.day,.weekday{background:var(--surface)!important;color:var(--text)}
.day.today{outline-color:var(--accent)!important}.dot{background:var(--accent)!important}
dialog{background:transparent!important}
input,textarea,select{background:#272c26!important;color:var(--text)!important;border-color:var(--border)!important}
input::placeholder,textarea::placeholder{color:#8f968a}
.choice{background:var(--surface2)!important;color:var(--text)}
#allDayWrap{background:var(--surface2)!important}
.menu-option{display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:14px;margin:7px 0;border-radius:14px;background:var(--surface2);color:var(--text);font-weight:700}
.menu-option span{flex:1}.menu-status{display:flex;align-items:center;gap:12px;padding:12px 0 8px;border-bottom:1px solid var(--border);margin-bottom:8px}
.menu-status>span{font-size:25px}.menu-status small{display:block;color:var(--muted);margin-top:2px}
.menu-btn{line-height:1}.menu-card{max-width:430px}
.priority-flexible{border-left:4px solid #65783b}.priority-priority{border-left:4px solid #b28a4a}.priority-urgent{border-left:4px solid #b86a63}
@media(max-width:480px){
  dialog{max-width:calc(100vw - 20px)!important;max-height:calc(100dvh - 20px)!important}
  #formDialog .dialog-card,#menuDialog .dialog-card{width:calc(100vw - 20px)!important;max-height:calc(100dvh - 20px)!important;overflow-y:auto}
}
`;
document.head.appendChild(themeStyle);

installReminderControls();
  $('itemForm').reset();
  $('date').value=today;
  $('time').value='';
  $('reminderMinutes').value='120';
  $('reminder').checked=true;
  updateFormType();
  $('formDialog').showModal();
}
function updateFormType(){
  $('endWrap').style.display='none';
  $('allDayWrap').style.display='flex';
  $('repeatWrap').style.display='block';
  $('timeWrap').style.display=$('allDay').checked?'none':'block';
  $('reminderTimeWrap').style.display=$('reminder').checked&&!$('allDay').checked?'block':'none';
}
$('allDay').addEventListener('change',()=>{
  $('timeWrap').style.display=$('allDay').checked?'none':'block';
  if($('allDay').checked)$('time').value='';
  updateFormType();
});
$('reminder').addEventListener('change',()=>updateFormType());
$('itemForm').addEventListener('submit',e=>{
 e.preventDefault();
 const isEvent=false;
 const allDay=$('allDay').checked;
 const x={
   id:crypto.randomUUID(),
   type:'task',
   title:$('title').value.trim(),
   date:$('date').value,
   time:allDay?'':$('time').value,
   endTime:'',
   allDay,
   notes:$('notes').value.trim(),
   reminder:$('reminder').checked,
   reminderMinutes:Number($('reminderMinutes').value||DEFAULT_REMINDER_MINUTES),
   priority:$('priority').value||'normal',
   flexibleFrom:($('priority').value==='flexible'?$('date').value:null),
   done:false
 };
 items.push(x);save();formDialog.close();scheduleRemoteReminder(x);
});
let katanaAudio=null;
function playKatanaSound(){
  try{
    if(!katanaAudio){
      katanaAudio=new Audio('katana.mp3');
      katanaAudio.preload='auto';
      katanaAudio.volume=0.08;
    }
    katanaAudio.currentTime=0;
    const promise=katanaAudio.play();
    if(promise&&promise.catch) promise.catch(()=>{});
  }catch(e){}
}

function playCompletionShot(id){
  // Intentionally empty: completion is now immediate, with no projectile or delay.
}

function playDeleteKatanaAnimation(card){
  if(!card) return;

  // Freeze the card's current size while the two halves animate.
  const rect=card.getBoundingClientRect();
  const height=card.offsetHeight;
  const width=card.offsetWidth;
  card.classList.add('katana-delete');
  card.style.height=height+'px';
  card.style.minHeight=height+'px';

  // Hide the original content: only the two clipped halves are shown.
  const original=card.querySelector(':scope > .item');
  if(original) original.style.visibility='hidden';

  const makePiece=(cls,clip)=>{
    const piece=document.createElement('div');
    piece.className='katana-split-piece '+cls;
    piece.style.width=width+'px';
    piece.style.height=height+'px';
    piece.style.clipPath=clip;
    piece.innerHTML='<div class="item">'+(original?original.innerHTML:'')+'</div>';
    piece.querySelectorAll('button').forEach(b=>{b.disabled=true;});
    card.appendChild(piece);
    return piece;
  };

  const top=makePiece('katana-split-top','inset(0 0 50% 0)');
  const bottom=makePiece('katana-split-bottom','inset(50% 0 0 0)');

  const blade=document.createElement('div');
  blade.className='katana-delete-blade';
  blade.innerHTML='<span class="katana-guard"></span><span class="katana-handle"></span>';
  card.appendChild(blade);

  playKatanaSound();
  requestAnimationFrame(()=>card.classList.add('katana-cut-start'));

  setTimeout(()=>{
    card.classList.add('katana-cut-done');
  },700);

  setTimeout(()=>{
    top.remove();
    bottom.remove();
    blade.remove();
    card.style.height='';
    card.style.minHeight='';
  },1050);
}

function toggleItem(id){
  const x=items.find(i=>i.id===id);
  if(!x) return;
  x.done=!x.done;
  localStorage.setItem(KEY,JSON.stringify(items));
  render();
}

let undoDeleteTimer=null;
let undoDeleteItem=null;

function showUndoDelete(item){
  const old=document.getElementById('undoDeleteBar');
  if(old) old.remove();
  const bar=document.createElement('div');
  bar.id='undoDeleteBar';
  bar.className='undo-delete-bar';
  bar.innerHTML=`<span>Tarea eliminada</span><button type="button" onclick="undoDelete()">Deshacer</button>`;
  document.body.appendChild(bar);
  undoDeleteItem=item;
  clearTimeout(undoDeleteTimer);
  undoDeleteTimer=setTimeout(()=>{
    undoDeleteItem=null;
    bar.classList.add('hide');
    setTimeout(()=>bar.remove(),220);
  },5000);
}

function undoDelete(){
  if(!undoDeleteItem) return;
  const restored={...undoDeleteItem};
  if(!items.some(i=>i.id===restored.id)){
    items.push(restored);
    items.sort((a,b)=>(a.date||'').localeCompare(b.date||'') || (a.time||'99:99').localeCompare(b.time||'99:99'));
    localStorage.setItem(KEY,JSON.stringify(items));
    render();
    scheduleRemoteReminder(restored);
  }
  undoDeleteItem=null;
  clearTimeout(undoDeleteTimer);
  const bar=document.getElementById('undoDeleteBar');
  if(bar){bar.classList.add('hide');setTimeout(()=>bar.remove(),220);}
}

function deleteItem(id){
  const x=items.find(i=>i.id===id);
  if(!x) return;
  const snapshot={...x};
  const btn=document.querySelector(`button[onclick="deleteItem('${id}')"]`);
  const card=btn?.closest('.card');
  if(card?.dataset.deleting==='1') return;
  if(card){
    card.dataset.deleting='1';
    card.style.pointerEvents='none';
  }

  deleteRemoteReminder(id);
  items=items.filter(item=>item.id!==id);
  localStorage.setItem(KEY,JSON.stringify(items));
  scheduleDailyAgendaDigest();

  if(card) playDeleteKatanaAnimation(card);
  else render();

  setTimeout(()=>render(),1100);
  showUndoDelete(snapshot);
}

function saveDailyTime(value){localStorage.setItem('dailyTime',value);if(window.NativeNotifications&&isNativeNotifications()&&notificationsAreOn())scheduleDailyAgendaDigest().catch(console.warn)}
function agendaDigestForDate(dateKeyValue){
 const dayItems=items.filter(x=>!x.done&&!x.unscheduled&&getAgendaDate(x)===dateKeyValue).sort((a,b)=>(a.time||'99:99').localeCompare(b.time||'99:99'));
 if(!dayItems.length)return 'No tienes tareas programadas para hoy. ☀️';
 const names=dayItems.slice(0,5).map(x=>(x.time?x.time+' · ':'')+x.title).join(' | ');
 return 'Tienes '+dayItems.length+' '+(dayItems.length===1?'tarea':'tareas')+': '+names+(dayItems.length>5?' y '+(dayItems.length-5)+' más.':'');
}
async function scheduleDailyAgendaDigest(){
 if(!window.NativeNotifications||!isNativeNotifications()||!notificationsAreOn())return;
 const [hour,minute]=String(localStorage.getItem('dailyTime')||'08:00').split(':').map(Number);
 const days=[];
 for(let offset=0;offset<21;offset++){
   const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()+offset);
   const dateKeyValue=iso(d),at=new Date(d);at.setHours(hour,minute,0,0);
   if(at.getTime()<=Date.now()+30000)continue;
   days.push({id:1990000000+offset,title:'Mi Agenda · '+new Intl.DateTimeFormat('es-ES',{weekday:'long',day:'numeric',month:'short'}).format(d),body:agendaDigestForDate(dateKeyValue),scheduleAt:at.toISOString(),extra:{kind:'daily-digest',date:dateKeyValue}});
 }
 await window.NativeNotifications.scheduleDaily(days);
}
function dailyNotificationText(){
  const todayItems=items.filter(x=>getAgendaDate(x)===today).sort((a,b)=>(a.time||'99:99').localeCompare(b.time||'99:99'));
  if(!todayItems.length) return 'Hoy no tienes nada programado. ☀️';
  const names=todayItems.slice(0,5).map(x=>`${x.time?x.time+' · ':''}${x.title}`).join(' | ');
  return `Hoy tienes ${todayItems.length} ${todayItems.length===1?'cosa':'cosas'}: ${names}`;
}

async function checkDailyNotification(){if(window.NativeNotifications&&isNativeNotifications())return;if(localStorage.getItem('dailyNotifications')!=='1'||!('Notification' in window)||Notification.permission!=='granted')return;const t=localStorage.getItem('dailyTime')||'08:00',now=new Date(),key=now.toISOString().slice(0,10);if(now.getHours()===Number(t.split(':')[0])&&now.getMinutes()===Number(t.split(':')[1])&&localStorage.getItem('dailySent')!==key){new Notification('Mi Agenda',{body:dailyNotificationText()});localStorage.setItem('dailySent',key);}}
setInterval(checkDailyNotification,30000);



async function requestNotifications(){
 try{await setupPush();localStorage.setItem('dailyNotifications','1');localStorage.setItem('dailyTime',localStorage.getItem('dailyTime')||'08:00');if(window.NativeNotifications&&isNativeNotifications()){await scheduleAllNativeReminders();await scheduleDailyAgendaDigest();}alert('Notificaciones activadas 🔔');updateMenuStatus();}
 catch(e){console.error('Error al activar notificaciones:',e);alert('No se han podido activar las notificaciones:\n\n'+(e?.message||String(e)));}
}
function notificationsAreOn(){if(isNativeNotifications())return localStorage.getItem('dailyNotifications')==='1';return ('Notification' in window&&Notification.permission==='granted'&&localStorage.getItem('dailyNotifications')==='1');}

function updateMenuStatus(){
  const dailyInput=$('dailyDigestTime');if(dailyInput)dailyInput.value=localStorage.getItem('dailyTime')||'08:00';
  const on=notificationsAreOn();
  const icon=$('menuNotificationIcon');
  const text=$('menuNotificationText');
  if(icon) icon.textContent=on?'🔔':'🔕';
  if(text) text.textContent=on?'Activadas':'Desactivadas';
}
async function toggleNotificationsFromMenu(){
  if(notificationsAreOn()){
    if(!confirm('Las notificaciones están activadas. ¿Quieres desactivarlas?')) return;
    localStorage.setItem('dailyNotifications','0');
    if(window.NativeNotifications&&isNativeNotifications())await window.NativeNotifications.cancelDaily();
    alert('Notificaciones desactivadas 🔕');
    updateMenuStatus();
    menuDialog.close();
    return;
  }
  if(!confirm('Las notificaciones están desactivadas. ¿Quieres activarlas?')) return;
  menuDialog.close();
  await requestNotifications();
  updateMenuStatus();
}
function enableDailyNotifications(){addDialog.close();requestNotifications()}
const AGENDA_VERSION='0.2.17';
  const versionNode=document.getElementById('appVersion');
  if(versionNode)versionNode.textContent='v'+AGENDA_VERSION;
  window.checkForUpdates=async function(){
    const button=document.querySelector('#menuDialog .menu-option:last-child');
    if(button)button.disabled=true;
    try{
      const response=await fetch('version.json?check='+Date.now(),{cache:'no-store'});
      if(!response.ok)throw new Error('No se pudo consultar la versión publicada.');
      const data=await response.json();
      const latest=String(data.version||'');
      if(!latest)throw new Error('La versión publicada no es válida.');
      if(latest===AGENDA_VERSION){
        alert('Tu Mi Agenda está actualizada. Versión '+AGENDA_VERSION+'.');
        return;
      }
      const accepted=confirm('Hay una actualización disponible (versión '+latest+'). ¿Quieres descargarla e instalarla ahora?');
      if(!accepted)return;
      if('serviceWorker' in navigator){
        const registration=await navigator.serviceWorker.getRegistration();
        if(registration)await registration.update();
      }
      location.reload();
    }catch(error){
      console.error('Error buscando actualizaciones:',error);
      alert('No se ha podido comprobar si hay actualizaciones. Comprueba tu conexión e inténtalo de nuevo.');
    }finally{
      if(button)button.disabled=false;
    }
  };

$('menuBtn').onclick=()=>{updateMenuStatus();menuDialog.showModal()};
$('addBtn').onclick=()=>addDialog.showModal();
document.querySelectorAll('.bottom-nav button').forEach(b=>b.onclick=()=>{currentView=b.dataset.view;document.querySelectorAll('.bottom-nav button').forEach(x=>x.classList.remove('active'));b.classList.add('active');render()});
if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js?version=0.2.17').then(r=>r.update()).catch(e=>console.warn('SW update',e));
installReminderControls();
updateMenuStatus(); // render único al final, después de registrar las vistas

/* ==========================================================
   Mi Agenda 1.0.14 — pulido y funciones de uso diario
   ========================================================== */
const AUTO_BACKUP_KEY='mi_agenda_auto_backup_v1';
function autoBackup(){
  try{
    const backup={app:'Mi Agenda',version:'1.0.15',savedAt:new Date().toISOString(),items:items,deletedItems:deletedItems};
    localStorage.setItem(AUTO_BACKUP_KEY,JSON.stringify(backup));
  }catch(e){}
}
function saveWithAutoBackup(){
  localStorage.setItem(KEY,JSON.stringify(items));
  autoBackup();
}
// Mantiene una copia local actualizada incluso cuando se usa una función que llama a save() directamente.
const _oldSave=save;
save=function(){localStorage.setItem(KEY,JSON.stringify(items));autoBackup();render()};
autoBackup();

function isOverdue(x){
  if(x.done) return false;
  const d=getAgendaDate(x);
  if(d<today) return true;
  if(d>today || !x.time || x.allDay) return false;
  const now=new Date();
  const [h,m]=x.time.split(':').map(Number);
  return now.getHours()*60+now.getMinutes() > h*60+m;
}
function togglePin(id){
  const x=items.find(i=>i.id===id); if(!x) return;
  x.pinned=!x.pinned;
  saveWithAutoBackup(); render();
}
function sortAgenda(a,b){
  return Number(!!b.pinned)-Number(!!a.pinned) || Number(a.done)-Number(b.done) || (a.time||'99:99').localeCompare(b.time||'99:99') || a.title.localeCompare(b.title,'es');
}
function itemHtml13(x,compact=false){
  const time=x.time?` · ${x.time}`:(x.type==='task'&&x.allDay?' · Todo el día':'');
  const overdue=isOverdue(x);
  return `<div class="card ${compact?'upcoming-item ':''}${x.type==='event'?'event ':''}${x.done?'done ':''}${x.pinned?'pinned-card ':''}priority-${x.priority||'normal'}">
    <div class="item">
      ${x.type==='task'?`<button class="check-btn ${x.done?'done':''}" onclick="toggleItem('${x.id}')" title="${x.done?'Marcar como pendiente':'Marcar como hecha'}"><span class="pokeball-bg"></span></button>`:`<div class="check-btn" style="border-color:#6d5dfc"></div>`}
      <div class="item-main"><div class="item-title">${esc(x.title)}</div><div class="meta">${x.time?'🕐 '+x.time+' · ':''}${x.allDay?'☀️ Todo el día · ':''}${fmtDate(x.date)}${x.priority&&x.priority!=='normal'?` · ${priorityLabel(x.priority)}`:''}${x.done?' · ✓ Hecha':''}${overdue?'<span class="overdue-badge">ATRASADA</span>':''}</div>${x.notes?`<div class="meta">${esc(x.notes)}</div>`:''}</div>
      <div class="item-actions"><button class="pin-btn ${x.pinned?'pinned':''}" onclick="togglePin('${x.id}')" title="${x.pinned?'Desfijar':'Fijar arriba'}">${x.pinned?'📌':'📍'}</button><button class="small-btn delete-task" onclick="deleteItem('${x.id}')" title="Eliminar">🗑️</button></div>
    </div>
  </div>`;
}
itemHtml=itemHtml13;

// Completar: la Poké Ball aparece directamente, sin disparo ni tick.
function toggleItem13(id){
  const x=items.find(i=>i.id===id); if(!x) return;
  x.done=!x.done; saveWithAutoBackup(); render();
}
toggleItem=toggleItem13;

function renderToday13(app){
  const todays=items.filter(x=>getAgendaDate(x)===today).sort(sortAgenda);
  const upcoming=items.filter(x=>getAgendaDate(x)>today).sort((a,b)=>a.date.localeCompare(b.date)||sortAgenda(a,b)).slice(0,5);
  const pending=todays.filter(x=>!x.done).length, done=todays.filter(x=>x.done).length;
  const overdue=todays.filter(isOverdue).length;
  const dateLabel=new Intl.DateTimeFormat('es-ES',{weekday:'long',day:'numeric',month:'long'}).format(new Date());
  app.innerHTML=`<div class="today-hero"><div class="muted">${dateLabel}</div><h2>${todays.length?`Tienes ${todays.length} ${todays.length===1?'cosa':'cosas'} para hoy`:'No tienes nada para hoy 🎉'}</h2><p>${todays.length?'Aquí tienes lo principal de hoy.':'Puedes añadir una tarea con el botón +.'}</p></div>
  <div class="today-summary"><div class="today-stat"><b>${todays.length}</b><span>TOTAL</span></div><div class="today-stat"><b>${pending}</b><span>PENDIENTES</span></div><div class="today-stat"><b>${done}</b><span>HECHAS</span></div></div>
  ${overdue?`<div class="muted" style="margin:0 4px 8px">⚠️ ${overdue} ${overdue===1?'tarea atrasada':'tareas atrasadas'}</div>`:''}
  <div class="section-title"><h2>${todays.length?'Lo de hoy':'Tu día'}</h2></div>
  ${todays.length?todays.map(itemHtml13).join(''):`<div class="card empty">✨ Día libre. No tienes tareas.</div>`}
  <div class="section-title"><h2>Próximamente</h2></div>
  ${upcoming.length?upcoming.map(x=>itemHtml13(x,true)).join(''):`<div class="card empty">No hay nada programado todavía.</div>`}`;
}
renderToday=renderToday13;

function renderTasks13(app){
  const offset=window.agendaWeekOffset||0; const base=new Date(); base.setDate(base.getDate()+offset*7);
  const weekStart=startOfWeek(base), weekEnd=endOfWeek(base), startKey=dateKey(weekStart), endKey=dateKey(weekEnd);
  const weekItems=items.filter(x=>getAgendaDate(x)>=startKey&&getAgendaDate(x)<=endKey).sort((a,b)=>getAgendaDate(a).localeCompare(getAgendaDate(b))||sortAgenda(a,b));
  const pending=weekItems.filter(x=>!x.done).length; const groups={}; weekItems.forEach(x=>(groups[getAgendaDate(x)] ||= []).push(x));
  const sections=Object.keys(groups).sort().map(date=>`<section class="task-day"><div class="task-day-title"><div>${labelForAgendaDay(date)}</div><span>${groups[date].length} ${groups[date].length===1?'elemento':'elementos'}</span></div>${groups[date].map(itemHtml13).join('')}</section>`).join('');
  const monthLabel=new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'short'}).format(weekStart)+' – '+new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'short',year:'numeric'}).format(weekEnd);
  const future=items.filter(x=>getAgendaDate(x)>dateKey(endOfWeek(new Date()))).length;
  app.innerHTML=`<div class="week-switch"><button class="small-btn" onclick="changeAgendaWeek(-1)">‹</button><div><h2>${offset===0?'Esta semana':monthLabel}</h2><span class="muted">${monthLabel} · ${pending} pendientes</span></div><button class="small-btn" onclick="changeAgendaWeek(1)">›</button></div>${offset!==0?`<button class="secondary-btn week-today-btn" onclick="agendaWeekOffset=0;render()">↩ Volver a esta semana</button>`:''}${weekItems.length?sections:`<div class="card empty">✨ No tienes nada programado esta semana.</div>`}<div class="week-summary card"><b>${future?`Tienes ${future} ${future===1?'elemento':'elementos'} en semanas futuras.`:'No tienes nada programado más adelante.'}</b>${future?`<button class="secondary-btn" onclick="showFutureItems()">Ver futuras →</button>`:''}</div>`;
}
renderTasks=renderTasks13;

function openAgendaSearch(){
  if(window.menuDialog?.open) menuDialog.close();
  searchDialog.showModal();
  $('agendaSearch').value=''; renderSearchResults('');
  setTimeout(()=>$('agendaSearch').focus(),80);
}
function renderSearchResults(q){
  const term=q.trim().toLocaleLowerCase('es');
  const found=items.filter(x=>!term || `${x.title} ${x.notes||''} ${x.date} ${x.time||''}`.toLocaleLowerCase('es').includes(term)).sort((a,b)=>sortAgenda(a,b));
  $('searchResults').innerHTML=found.length?found.slice(0,80).map(x=>`<div class="search-result" onclick="goToSearchItem('${x.id}')"><b>${x.pinned?'📌 ':''}${esc(x.title)}</b><small>${fmtDate(x.date)}${x.time?' · '+x.time:''}${x.done?' · ✓ Hecha':''}${isOverdue(x)?' · ATRASADA':''}</small></div>`).join(''):`<div class="search-empty">No he encontrado tareas.</div>`;
}
function goToSearchItem(id){
  const x=items.find(i=>i.id===id); if(!x) return;
  searchDialog.close();
  const d=new Date(x.date+'T12:00:00'); window.agendaWeekOffset=Math.floor((d-startOfWeek(new Date()))/86400000/7);
  currentView='tasks'; document.querySelectorAll('.bottom-nav button').forEach(b=>b.classList.toggle('active',b.dataset.view==='tasks')); render();
}
$('agendaSearch').addEventListener('input',e=>renderSearchResults(e.target.value));

// Ordenar fijadas arriba también en Hoy/Próximamente y calendario seleccionado.
const _oldCalendarDay=calendarDay;
calendarDay=function(ds){const found=items.filter(x=>getAgendaDate(x)===ds).sort(sortAgenda);$('selectedDay').innerHTML=`<div class="section-title"><h2>${fmtDate(ds)}</h2></div>${found.length?found.map(itemHtml13).join(''):`<div class="card empty">No hay nada para este día.</div>`}`};

// Copia automática al cerrar/ocultar la app.
window.addEventListener('pagehide',autoBackup); window.addEventListener('beforeunload',autoBackup);


/* Mi Agenda 0.2 — diseño, tareas sin fecha y confirmación al completar */
(function agenda02(){
  // Añade el modo de tarea sin fecha: pendientes que no pertenecen a un día.
  function installUnscheduledOption(){
    const form=$('itemForm'), two=form?.querySelector('.two');
    if(!form||!two||$('noDateWrap')) return;
    const wrap=document.createElement('label');
    wrap.id='noDateWrap'; wrap.className='check no-date-option';
    wrap.innerHTML='<input id="noDate" type="checkbox"> Guardar en Tareas (sin fecha)';
    two.insertAdjacentElement('beforebegin',wrap);
    $('noDate').addEventListener('change',()=>{
      const active=$('noDate').checked;
      two.style.display=active?'none':'grid';
      $('allDayWrap').style.display=active?'none':'flex';
      $('timeWrap').style.display=active?'none':($('allDay').checked?'none':'block');
      $('repeatWrap').style.display=active?'none':'block';
      $('reminder').closest('label').style.display=active?'none':'flex';
      $('reminderTimeWrap').style.display='none';
      $('date').required=!active;
    });
  }
  const oldOpenForm=openForm;
  openForm=function(){oldOpenForm();installUnscheduledOption();$('noDate').checked=false;$('date').required=true;$('noDate').dispatchEvent(new Event('change'));};

  // Intercepta el guardado para admitir tareas sin fecha sin alterar el resto del formulario.
  $('itemForm').addEventListener('submit',e=>{
    if(window.editingAgendaId) return;
    if(!$('noDate')?.checked) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const x={
      id:crypto.randomUUID(),type:'task',title:$('title').value.trim(),date:'',time:'',
      endTime:'',allDay:false,notes:$('notes').value.trim(),reminder:false,
      reminderMinutes:0,priority:$('priority').value||'normal',done:false,unscheduled:true
    };
    if(!x.title) return;
    items.push(x);saveWithAutoBackup();formDialog.close();
  },true);

  // Las tareas sin fecha se muestran arriba de la vista Tareas, separadas del calendario semanal.
  renderTasks=function(app){
    const unplanned=items.filter(x=>x.unscheduled&&!x.done).sort(sortAgenda);
    const completed=items.filter(x=>x.unscheduled&&x.done).sort(sortAgenda);
    const offset=window.agendaWeekOffset||0, base=new Date();base.setDate(base.getDate()+offset*7);
    const ws=startOfWeek(base),we=endOfWeek(base),start=dateKey(ws),end=dateKey(we);
    const week=items.filter(x=>!x.unscheduled&&x.date&&getAgendaDate(x)>=start&&getAgendaDate(x)<=end)
      .sort((a,b)=>getAgendaDate(a).localeCompare(getAgendaDate(b))||sortAgenda(a,b));
    const groups={};week.forEach(x=>(groups[getAgendaDate(x)] ||= []).push(x));
    const sections=Object.keys(groups).sort().map(d=>'<section class="task-day"><div class="task-day-title"><div>'+labelForAgendaDay(d)+'</div><span>'+groups[d].length+' elementos</span></div>'+groups[d].map(itemHtml13).join('')+'</section>').join('');
    const monthLabel=new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'short'}).format(ws)+' – '+new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'short',year:'numeric'}).format(we);
    app.innerHTML='<div class="tasks-intro"><span>🌿</span><div><h2>Tus tareas</h2><p>Apunta aquí lo que tienes pendiente, aunque todavía no tenga fecha.</p></div></div>'+
      '<div class="section-title"><h2>Sin fecha</h2><span class="muted">'+unplanned.length+' pendientes</span></div>'+
      (unplanned.length?unplanned.map(itemHtml13).join(''):'<div class="card empty">✨ No tienes tareas guardadas aquí.</div>')+
      (completed.length?'<details class="completed-tasks"><summary>Completadas ('+completed.length+')</summary>'+completed.map(itemHtml13).join('')+'</details>':'')+
      '<div class="section-title"><h2>Esta semana</h2></div>'+
      '<div class="week-switch"><button class="small-btn" onclick="changeAgendaWeek(-1)">‹</button><div><b>'+ (offset===0?'Esta semana':monthLabel)+'</b><div class="muted">'+monthLabel+'</div></div><button class="small-btn" onclick="changeAgendaWeek(1)">›</button></div>'+
      (offset!==0?'<button class="secondary-btn week-today-btn" onclick="agendaWeekOffset=0;render()">↩ Volver a esta semana</button>':'')+
      (week.length?sections:'<div class="card empty">No tienes tareas con fecha esta semana.</div>');
  };

  const oldItemHtml02=itemHtml13;
  itemHtml13=function(x,compact=false){
    if(x.unscheduled){const copy={...x,date:today};return oldItemHtml02(copy,compact).replace(fmtDate(today),'Sin fecha');}
    return oldItemHtml02(x,compact);
  };
  // La animación de completar es breve y táctil visualmente; borrar conserva la katana.
  toggleItem=function(id){
    const x=items.find(i=>i.id===id);if(!x)return;
    x.done=!x.done;saveWithAutoBackup();
    if(x.done)deleteRemoteReminder(id);else scheduleRemoteReminder(x);
    scheduleDailyAgendaDigest();
    const card=[...document.querySelectorAll('.card')].find(el=>el.querySelector('[onclick*="toggleItem(\''+id+'\')"]'));
    render();
    if(x.done){
      const button=[...document.querySelectorAll('.check-btn.done')].find(el=>el.getAttribute('onclick')?.includes(id));
      const target=button||document.querySelector('.card.done .check-btn');
      if(target){target.classList.remove('pokeball-confirm');void target.offsetWidth;target.classList.add('pokeball-confirm');}
    }
  };

  // No mezclar tareas sin fecha con los contadores ni el calendario.
  const oldRenderToday=renderToday;
  renderToday=function(app){
    const dated=items.filter(x=>!x.unscheduled);
    const original=items;items=dated;oldRenderToday(app);items=original;
  };
  const oldCalendarDay02=calendarDay;
  calendarDay=function(ds){
    const original=items;items=items.filter(x=>!x.unscheduled);oldCalendarDay02(ds);items=original;
  };
  const oldSearch=renderSearchResults;
  renderSearchResults=function(q){
    const term=q.trim().toLocaleLowerCase('es');
    const found=items.filter(x=>!term||[x.title,x.notes||'',x.date||'Sin fecha',x.time||''].join(' ').toLocaleLowerCase('es').includes(term)).sort(sortAgenda);
    $('searchResults').innerHTML=found.length?found.slice(0,80).map(x=>'<div class="search-result" onclick="goToSearchItem(\''+x.id+'\')"><b>'+(x.pinned?'📌 ':'')+esc(x.title)+'</b><small>'+(x.unscheduled?'Sin fecha':fmtDate(x.date)+(x.time?' · '+x.time:''))+(x.done?' · ✓ Hecha':'')+'</small></div>').join(''):'<div class="search-empty">No he encontrado tareas.</div>';
  };
  const oldGo=goToSearchItem;
  goToSearchItem=function(id){const x=items.find(i=>i.id===id);if(x?.unscheduled){searchDialog.close();currentView='tasks';document.querySelectorAll('.bottom-nav button').forEach(b=>b.classList.toggle('active',b.dataset.view==='tasks'));render();return;}oldGo(id);};
  // Evita que el formulario restaure fecha obligatoria al abrir una tarea nueva.
  installUnscheduledOption();
})();


/* Mi Agenda 0.2 — estructura final de pestañas y listado de próximas tareas */
(function agendaTasksView(){
  // El orden visual de las pestañas es Calendario | Hoy | Tareas.
  document.querySelectorAll('.bottom-nav button').forEach(b=>{
    b.onclick=()=>{
      currentView=b.dataset.view;
      document.querySelectorAll('.bottom-nav button').forEach(x=>x.classList.toggle('active',x.dataset.view===currentView));
      render();
    };
  });

  // Hoy contiene solo lo que corresponde al día actual.
  renderToday=function(app){
    const todays=items.filter(x=>!x.unscheduled&&getAgendaDate(x)===today).sort(sortAgenda);
    const pending=todays.filter(x=>!x.done).length,done=todays.filter(x=>x.done).length;
    const overdue=todays.filter(isOverdue).length;
    const dateLabel=new Intl.DateTimeFormat('es-ES',{weekday:'long',day:'numeric',month:'long'}).format(new Date());
    app.innerHTML=
      '<div class="today-hero"><div class="muted">'+dateLabel+'</div><h2>'+
      (todays.length?'Tienes '+todays.length+' '+(todays.length===1?'cosa':'cosas')+' para hoy':'No tienes nada para hoy 🎉')+
      '</h2><p>'+(todays.length?'Aquí tienes lo que toca hacer hoy.':'Disfruta del día o añade algo con el botón +.')+'</p></div>'+
      '<div class="today-summary"><div class="today-stat"><b>'+todays.length+'</b><span>TOTAL</span></div><div class="today-stat"><b>'+pending+'</b><span>PENDIENTES</span></div><div class="today-stat"><b>'+done+'</b><span>HECHAS</span></div></div>'+
      (overdue?'<div class="muted" style="margin:0 4px 8px">⚠️ '+overdue+' '+(overdue===1?'tarea atrasada':'tareas atrasadas')+'</div>':'')+
      '<div class="section-title"><h2>Tu día</h2></div>'+
      (todays.length?todays.map(itemHtml13).join(''):'<div class="card empty">✨ Día libre. No tienes tareas para hoy.</div>');
  };

  // Tareas incluye todo lo futuro y lo que aún no tiene fecha.
  window.tasksSortMode=window.tasksSortMode||'date';
  renderTasks=function(app){
    const undated=items.filter(x=>x.unscheduled&&!x.done);
    const future=items.filter(x=>!x.unscheduled&&x.date&&getAgendaDate(x)>today);
    const completed=items.filter(x=>(x.unscheduled||x.date>today)&&x.done);
    const mode=window.tasksSortMode;
    const rank={urgent:0,priority:1,normal:2,flexible:3};
    const sortList=(arr)=>arr.sort((a,b)=>{
      if(mode==='priority') return (rank[a.priority||'normal']-rank[b.priority||'normal'])||((a.date||'9999').localeCompare(b.date||'9999'))||sortAgenda(a,b);
      if(mode==='title') return a.title.localeCompare(b.title,'es');
      return (a.date||'9999').localeCompare(b.date||'9999')||(a.time||'99:99').localeCompare(b.time||'99:99')||sortAgenda(a,b);
    });
    const planned=sortList([...future]);
    const noDate=sortList([...undated]);
    const grouped={};
    planned.forEach(x=>(grouped[getAgendaDate(x)] ||= []).push(x));
    const sections=Object.keys(grouped).sort((a,b)=>mode==='date'?a.localeCompare(b):'').map(d=>
      '<section class="task-day"><div class="task-day-title"><div>'+labelForAgendaDay(d)+'</div><span>'+grouped[d].length+' '+(grouped[d].length===1?'tarea':'tareas')+'</span></div>'+
      grouped[d].map(itemHtml13).join('')+'</section>'
    ).join('');
    const completedHtml=completed.length?
      '<details class="completed-tasks"><summary>Completadas ('+completed.length+')</summary>'+completed.map(itemHtml13).join('')+'</details>':'';
    app.innerHTML=
      '<div class="tasks-intro"><span>🌿</span><div><h2>Próximas tareas</h2><p>Todo lo que tienes pendiente para los próximos días, organizado para que no se te escape nada.</p></div></div>'+
      '<div class="tasks-toolbar"><div><b>'+future.length+' '+(future.length===1?'programada':'programadas')+'</b><small>'+(undated.length?undated.length+' sin fecha':'')+'</small></div>'+
      '<label class="sort-control">Ordenar por<select aria-label="Ordenar tareas" onchange="window.tasksSortMode=this.value;render()">'+
      '<option value="date" '+(mode==='date'?'selected':'')+'>Fecha (próxima primero)</option>'+
      '<option value="priority" '+(mode==='priority'?'selected':'')+'>Importancia</option>'+
      '<option value="title" '+(mode==='title'?'selected':'')+'>Nombre A–Z</option></select></label></div>'+
      (noDate.length?'<div class="section-title"><h2>Sin fecha</h2><span class="muted">'+noDate.length+' pendientes</span></div>'+noDate.map(itemHtml13).join(''):'')+
      (planned.length?'<div class="section-title"><h2>Próximamente</h2></div>'+sections:'<div class="card empty">No tienes tareas programadas para otros días.</div>')+
      completedHtml;
  };

  // Mantiene el título y el estado de selección coherentes al renderizar o abrir una vista.
  const oldRender02=render;
  render=function(){
    oldRender02();
    document.querySelectorAll('.bottom-nav button').forEach(b=>b.classList.toggle('active',b.dataset.view===currentView));
  };
  const renderInitialHome=()=>{
    try{
      if(!currentView)currentView='today';
      render();
      const app=document.getElementById('app');
      if(app&&!app.children.length)throw new Error('La pantalla principal no se ha dibujado.');
    }catch(error){
      console.error('Error al iniciar Mi Agenda:',error);
      const app=document.getElementById('app');
      if(app)app.innerHTML='<div class="card empty">No se ha podido cargar la pantalla. Vuelve a abrir Mi Agenda.</div>';
    }
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',renderInitialHome,{once:true});
  else renderInitialHome();
  window.addEventListener('load',()=>setTimeout(renderInitialHome,180));
  window.addEventListener('pageshow',()=>setTimeout(renderInitialHome,80));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){renderInitialHome();scheduleAllNativeReminders();scheduleDailyAgendaDigest();}});
  const previousSave02=save;
  save=function(){previousSave02();if(notificationsAreOn()){scheduleAllNativeReminders();scheduleDailyAgendaDigest();}};
  const previousSaveBackup02=saveWithAutoBackup;
  saveWithAutoBackup=function(){previousSaveBackup02();if(notificationsAreOn()){scheduleAllNativeReminders();scheduleDailyAgendaDigest();}};
  scheduleAllNativeReminders();
  scheduleDailyAgendaDigest();

  sortAgenda=function(a,b){
    return (a.time||'99:99').localeCompare(b.time||'99:99') ||
      String(a.title||'').localeCompare(String(b.title||''),'es');
  };
  itemHtml13=function(x,compact=false){
    const overdue=isOverdue(x);
    const dateText=x.unscheduled?'Sin fecha':fmtDate(x.date);
    const timeText=x.allDay?'Todo el día':(x.time||'Sin hora');
    return '<div class="card agenda-task-card '+(x.type==='event'?'event ':'')+(x.done?'done ':'')+(x.pinned?'pinned-card ':'')+'priority-'+(x.priority||'normal')+'">'+
      '<div class="item">'+
      (x.type==='task'?'<button class="check-btn '+(x.done?'done':'')+'" onclick="event.stopPropagation();toggleItem(\''+x.id+'\')" title="'+(x.done?'Marcar como pendiente':'Marcar como hecha')+'"><span class="pokeball-bg"></span></button>':'<div class="check-btn" aria-hidden="true"></div>')+
      '<div class="item-main agenda-item-open" role="button" tabindex="0" onclick="showTaskDetails(\''+x.id+'\')" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();showTaskDetails(\''+x.id+'\')}">'+
      '<div class="item-title">'+esc(x.title)+'</div>'+
      '<div class="meta">'+(x.unscheduled?'':(x.allDay?'☀️ Todo el día':'🕐 '+(x.time||'Sin hora'))+' · ')+dateText+' · '+priorityLabel(x.priority||'normal')+(x.done?' · ✓ Hecha':'')+(overdue?'<span class="overdue-badge">ATRASADA</span>':'')+'</div>'+
      (x.notes?'<div class="meta agenda-note-preview">'+esc(x.notes)+'</div>':'')+
      '</div><div class="item-actions">'+

      '<button class="edit-task" onclick="event.stopPropagation();openEditTask(\''+x.id+'\')" title="Editar tarea" aria-label="Editar tarea">✏️</button>'+
      '<button class="small-btn delete-task" onclick="event.stopPropagation();deleteItem(\''+x.id+'\')" title="Eliminar">🗑️</button>'+
      '</div></div></div>';
  };
  itemHtml=itemHtml13;
  const ensureTaskDetailsDialog=()=>{
    let d=document.getElementById('taskDetailsDialog');
    if(d)return d;
    d=document.createElement('dialog');d.id='taskDetailsDialog';d.className='task-details-dialog';
    document.body.appendChild(d);d.addEventListener('click',e=>{if(e.target===d)d.close();});return d;
  };
  window.showTaskDetails=function(id){
    const x=items.find(i=>String(i.id)===String(id));if(!x)return;
    const d=ensureTaskDetailsDialog();
    const dateText=x.unscheduled?'Sin fecha':new Intl.DateTimeFormat('es-ES',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date(x.date+'T12:00:00'));
    const timeText=x.allDay?'Todo el día':(x.time||'Sin hora establecida');
    d.innerHTML='<div class="task-detail-card">'+
      '<div class="task-detail-head"><h2>Detalles de la tarea</h2><button class="close" type="button" onclick="document.getElementById(\'taskDetailsDialog\').close()" aria-label="Cerrar">×</button></div>'+
      '<h3>'+esc(x.title)+'</h3>'+
      '<div class="task-detail-row"><span>📅 Fecha</span><b>'+dateText+'</b></div>'+
      '<div class="task-detail-row"><span>🕒 Hora</span><b>'+timeText+'</b></div>'+
      '<div class="task-detail-row"><span>🎯 Prioridad</span><b>'+priorityLabel(x.priority||'normal')+'</b></div>'+
      (x.notes?'<div class="task-detail-notes"><span>📝 Observaciones</span><p>'+esc(x.notes)+'</p></div>':'')+
      '<div class="task-detail-actions"><button class="secondary-btn" type="button" onclick="document.getElementById(\'taskDetailsDialog\').close()">Cerrar</button><button class="primary" type="button" onclick="document.getElementById(\'taskDetailsDialog\').close();openEditTask(\''+x.id+'\')">✏️ Editar</button></div>'+
      '</div>';
    d.showModal();
  };
  window.openEditTask=function(id){
    const x=items.find(i=>String(i.id)===String(id));if(!x)return;
    window.editingAgendaId=String(x.id);
    $('formTitle').textContent='Editar tarea';openForm();
    if($('noDate')){$('noDate').checked=!!x.unscheduled;$('noDate').dispatchEvent(new Event('change'));}
    $('title').value=x.title||'';$('date').value=x.date||today;$('time').value=x.time||'';
    $('allDay').checked=!!x.allDay;$('notes').value=x.notes||'';
    $('reminder').checked=!!x.reminder;$('reminderMinutes').value=String(x.reminderMinutes??DEFAULT_REMINDER_MINUTES);
    $('priority').value=x.priority||'normal';if($('repeat'))$('repeat').value=x.repeat||'none';
    updateFormType();if(x.unscheduled&&$('noDate'))$('noDate').dispatchEvent(new Event('change'));
  };
  $('itemForm').addEventListener('submit',e=>{
    if(!window.editingAgendaId)return;
    e.preventDefault();e.stopImmediatePropagation();
    const x=items.find(i=>String(i.id)===String(window.editingAgendaId));if(!x){window.editingAgendaId=null;return;}
    const noDate=!!$('noDate')?.checked,allDay=$('allDay').checked,oldId=x.id;
    x.title=$('title').value.trim();x.unscheduled=noDate;x.date=noDate?'':$('date').value;
    x.time=(noDate||allDay)?'':$('time').value;x.allDay=!noDate&&allDay;x.notes=$('notes').value.trim();
    x.reminder=!noDate&&$('reminder').checked;x.reminderMinutes=Number($('reminderMinutes').value||DEFAULT_REMINDER_MINUTES);
    x.priority=$('priority').value||'normal';x.flexibleFrom=x.priority==='flexible'?(x.date||x.flexibleFrom||today):null;
    x.repeat=$('repeat')?.value||'none';window.editingAgendaId=null;
    deleteRemoteReminder(oldId);saveWithAutoBackup();formDialog.close();if(x.reminder)scheduleRemoteReminder(x);render();
  },true);


  // 0.2.15: mantener el orden de las tarjetas al completar.
  // Renderizado final consolidado: el estado completado nunca altera el orden.
  sortAgenda=function(a,b){
    return (a.time||'99:99').localeCompare(b.time||'99:99') ||
      String(a.title||'').localeCompare(String(b.title||''),'es');
  };

  itemHtml13=function(x,compact=false){
    const overdue=isOverdue(x);
    const dateText=x.unscheduled?'Sin fecha':fmtDate(x.date);
    const meta=(x.allDay?'Todo el día':(x.time||'Sin hora'))+' · '+dateText+' · '+priorityLabel(x.priority||'normal')+(x.done?' · ✓ Hecha':'')+(overdue?' · ATRASADA':'');
    return '<div class="card agenda-task-card '+(x.type==='event'?'event ':'')+(x.done?'done ':'')+'priority-'+(x.priority||'normal')+'">'+
      '<div class="item">'+
      (x.type==='task'?'<button class="check-btn '+(x.done?'done':'')+'" onclick="event.stopPropagation();toggleItem(\''+x.id+'\')" title="'+(x.done?'Marcar como pendiente':'Marcar como hecha')+'"><span class="pokeball-bg"></span></button>':'<div class="check-btn" aria-hidden="true"></div>')+
      '<div class="item-main agenda-item-open" role="button" tabindex="0" onclick="showTaskDetails(\''+x.id+'\')" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();showTaskDetails(\''+x.id+'\')}">'+
      '<div class="item-title">'+esc(x.title)+'</div><div class="meta">'+meta+'</div>'+
      (x.notes?'<div class="meta agenda-note-preview">'+esc(x.notes)+'</div>':'')+
      '</div><div class="item-actions">'+
      '<button class="edit-task" onclick="event.stopPropagation();openEditTask(\''+x.id+'\')" title="Editar tarea" aria-label="Editar tarea">✏️</button>'+
      '<button class="small-btn delete-task" onclick="event.stopPropagation();deleteItem(\''+x.id+'\')" title="Eliminar">🗑️</button>'+
      '</div></div></div>';
  };
  itemHtml=itemHtml13;

  toggleItem=function(id){
    const x=items.find(i=>String(i.id)===String(id));if(!x)return;
    x.done=!x.done;
    localStorage.setItem(KEY,JSON.stringify(items));autoBackup();
    if(x.done)deleteRemoteReminder(id);else scheduleRemoteReminder(x);
    scheduleDailyAgendaDigest();render();
  };

  const ensureTaskDetailsDialog=()=>{
    let d=document.getElementById('taskDetailsDialog');
    if(!d){d=document.createElement('dialog');d.id='taskDetailsDialog';d.className='task-details-dialog';document.body.appendChild(d);d.addEventListener('click',e=>{if(e.target===d)d.close();});}
    return d;
  };
  window.showTaskDetails=function(id){
    const x=items.find(i=>String(i.id)===String(id));if(!x)return;
    const d=ensureTaskDetailsDialog();
    const dateText=x.unscheduled?'Sin fecha':new Intl.DateTimeFormat('es-ES',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date(x.date+'T12:00:00'));
    const timeText=x.allDay?'Todo el día':(x.time||'Sin hora');
    d.innerHTML='<div class="task-detail-card">'+
      '<div class="task-detail-head"><h2>Detalles</h2><button class="close" type="button" onclick="document.getElementById(\'taskDetailsDialog\').close()" aria-label="Cerrar">×</button></div>'+
      '<h3>'+esc(x.title)+'</h3>'+
      '<div class="task-detail-row"><span>Fecha</span><b>'+dateText+'</b></div>'+
      '<div class="task-detail-row"><span>Hora</span><b>'+timeText+'</b></div>'+
      '<div class="task-detail-row"><span>Prioridad</span><b>'+priorityLabel(x.priority||'normal')+'</b></div>'+
      (x.notes?'<div class="task-detail-notes"><span>Observaciones</span><p>'+esc(x.notes)+'</p></div>':'')+
      '</div>';
    d.showModal();
  };

  window.openEditTask=function(id){
    const x=items.find(i=>String(i.id)===String(id));if(!x)return;
    window.editingAgendaId=String(x.id);$('formTitle').textContent='Editar tarea';openForm();
    if($('noDate')){$('noDate').checked=!!x.unscheduled;$('noDate').dispatchEvent(new Event('change'));}
    $('title').value=x.title||'';$('date').value=x.date||today;$('time').value=x.time||'';
    $('allDay').checked=!!x.allDay;$('notes').value=x.notes||'';
    $('reminder').checked=!!x.reminder;$('reminderMinutes').value=String(x.reminderMinutes??DEFAULT_REMINDER_MINUTES);
    $('priority').value=x.priority||'normal';if($('repeat'))$('repeat').value=x.repeat||'none';
    updateFormType();
    if(x.unscheduled&&$('noDate'))$('noDate').dispatchEvent(new Event('change'));
  };
  $('itemForm').addEventListener('submit',e=>{
    if(!window.editingAgendaId)return;
    e.preventDefault();e.stopImmediatePropagation();
    const x=items.find(i=>String(i.id)===String(window.editingAgendaId));
    if(!x){window.editingAgendaId=null;return;}
    const noDate=!!$('noDate')?.checked,allDay=$('allDay').checked,oldId=x.id;
    x.title=$('title').value.trim();x.unscheduled=noDate;x.date=noDate?'':$('date').value;
    x.time=(noDate||allDay)?'':$('time').value;x.allDay=!noDate&&allDay;x.notes=$('notes').value.trim();
    x.reminder=!noDate&&$('reminder').checked;x.reminderMinutes=Number($('reminderMinutes').value||DEFAULT_REMINDER_MINUTES);
    x.priority=$('priority').value||'normal';x.flexibleFrom=x.priority==='flexible'?(x.date||x.flexibleFrom||today):null;
    x.repeat=$('repeat')?.value||'none';window.editingAgendaId=null;
    deleteRemoteReminder(oldId);saveWithAutoBackup();formDialog.close();if(x.reminder)scheduleRemoteReminder(x);render();render();
  },true);

  function persistDeleted(){
    localStorage.setItem(KEY,JSON.stringify(items));
    localStorage.setItem(DELETED_KEY,JSON.stringify(deletedItems));
    autoBackup();
  }
  deleteItem=function(id){
    const index=items.findIndex(x=>String(x.id)===String(id));if(index<0)return;
    const [removed]=items.splice(index,1);
    deletedItems.unshift({...removed,deletedAt:new Date().toISOString()});
    deleteRemoteReminder(id);persistDeleted();scheduleDailyAgendaDigest();render();
  };
  window.restoreDeletedTask=function(id){
    const index=deletedItems.findIndex(x=>String(x.id)===String(id));if(index<0)return;
    const archived=deletedItems[index];
    const originalDate=archived.unscheduled?'':(archived.date||today);
    const choice=prompt('Recuperar "'+archived.title+'".\nEscribe una fecha AAAA-MM-DD. Fecha original: '+(originalDate||'Sin fecha')+'. Deja vacío para conservarla.',originalDate);
    if(choice===null)return;
    const chosen=choice.trim();
    if(chosen){
      if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(chosen)){alert('La fecha debe tener el formato AAAA-MM-DD.');return;}
      const [yy,mm,dd]=chosen.split('-').map(Number),valid=new Date(yy,mm-1,dd);
      if(valid.getFullYear()!==yy||valid.getMonth()!==mm-1||valid.getDate()!==dd){alert('Esa fecha no es válida.');return;}
    }
    const [restored]=deletedItems.splice(index,1);delete restored.deletedAt;
    if(chosen){restored.date=chosen;restored.unscheduled=false;}
    if(!items.some(x=>String(x.id)===String(restored.id)))items.push(restored);
    persistDeleted();if(restored.reminder&&!restored.done)scheduleRemoteReminder(restored);render();
  };

  window.showDeletedTasks=function(){
    let d=document.getElementById('deletedTasksDialog');if(d)d.remove();
    d=document.createElement('dialog');d.id='deletedTasksDialog';d.className='task-details-dialog';
    const rows=deletedItems.map(x=>'<div class="deleted-task-row"><div><b>'+esc(x.title)+'</b><small>'+(x.unscheduled?'Sin fecha':fmtDate(x.date))+(x.time?' · '+esc(x.time):'')+' · Eliminada</small></div><button class="secondary-btn" type="button" onclick="restoreDeletedTask(\''+String(x.id).replace(/'/g,'&#39;')+'\')">↩ Recuperar</button></div>').join('');
    d.innerHTML='<div class="task-detail-card"><div class="task-detail-head"><h2>Papelera</h2><button class="close" type="button" onclick="document.getElementById(\'deletedTasksDialog\').close()">×</button></div>'+(rows||'<p class="muted">No hay tareas eliminadas.</p>')+'</div>';
    document.body.appendChild(d);d.showModal();
  };

  const previousRenderTasks=renderTasks;
  renderTasks=function(app){
    previousRenderTasks(app);
    const button=document.createElement('button');button.className='secondary-btn';button.type='button';
    button.textContent='🗑️ Papelera · '+deletedItems.length;button.addEventListener('click',showDeletedTasks);app.appendChild(button);
  };

  const previousRenderCalendar=renderCalendar;
  renderCalendar=function(app){
    previousRenderCalendar(app);
    app.querySelectorAll('.day[onclick]').forEach(cell=>{
      const match=cell.getAttribute('onclick')?.match(/calendarDay\('([^']+)'\)/);if(!match)return;
      const count=deletedItems.filter(x=>!x.unscheduled&&x.date===match[1]).length;
      if(count){const marker=document.createElement('span');marker.className='deleted-day-count';marker.textContent='+'+count+' eliminada'+(count===1?'':'s');cell.appendChild(marker);}
    });
  };
  calendarDay=function(ds){
    window.selectedCalendarDate=ds;
    const active=items.filter(x=>getAgendaDate(x)===ds).sort(sortAgenda);
    const archived=deletedItems.filter(x=>!x.unscheduled&&x.date===ds);
    const history=archived.map(x=>'<div class="card deleted-calendar-card"><div class="item"><div class="item-main"><div class="item-title">'+esc(x.title)+'</div><div class="meta">'+(x.time?'🕒 '+esc(x.time)+' · ':'')+fmtDate(x.date)+' · '+priorityLabel(x.priority||'normal')+'</div><div class="deleted-label">Eliminada · permanece en el historial</div></div><button class="secondary-btn" type="button" onclick="restoreDeletedTask(\''+String(x.id).replace(/'/g,'&#39;')+'\')">↩ Recuperar</button></div></div>').join('');
    $('selectedDay').innerHTML='<div class="section-title"><h2>'+fmtDate(ds)+'</h2></div>'+
      (active.length?active.map(itemHtml13).join(''):'')+history+
      (!active.length&&!archived.length?'<div class="card empty">No hay tareas para este día.</div>':'');
  };

  renderToday=function(app){
    const todays=items.filter(x=>!x.unscheduled&&getAgendaDate(x)===today).sort(sortAgenda);
    const pending=todays.filter(x=>!x.done).length,done=todays.filter(x=>x.done).length;
    const dateLabel=new Intl.DateTimeFormat('es-ES',{weekday:'long',day:'numeric',month:'long'}).format(new Date());
    const removedToday=deletedItems.filter(x=>!x.unscheduled&&x.date===today);
    const deletedHtml=removedToday.length?'<section class="today-deleted"><div class="today-deleted-head"><span>🗑️ Tareas eliminadas de hoy</span><small>'+removedToday.length+'</small></div>'+
      removedToday.map(x=>'<div class="today-deleted-row"><div><b>'+esc(x.title)+'</b><small>'+(x.time?esc(x.time)+' · ':'')+priorityLabel(x.priority||'normal')+'</small></div><button type="button" class="secondary-btn" onclick="restoreDeletedTask(\''+String(x.id).replace(/'/g,'&#39;')+'\')">↩ Recuperar</button></div>').join('')+'</section>':'';
    app.innerHTML='<div class="today-hero today-hero-compact"><div class="muted">'+dateLabel+'</div><h2>'+(todays.length?'Tienes '+todays.length+' '+(todays.length===1?'cosa':'cosas')+' para hoy':'No tienes nada para hoy 🎉')+'</h2></div>'+
      '<div class="today-summary today-summary-compact"><div class="today-stat"><b>'+todays.length+'</b><span>TOTAL</span></div><div class="today-stat"><b>'+pending+'</b><span>PENDIENTES</span></div><div class="today-stat"><b>'+done+'</b><span>HECHAS</span></div></div>'+
      (todays.some(isOverdue)?'<div class="muted today-overdue">⚠️ '+todays.filter(isOverdue).length+' tarea(s) atrasada(s)</div>':'')+
      '<div class="section-title"><h2>'+(todays.length?'Lo de hoy':'Tu día')+'</h2></div>'+
      (todays.length?todays.map(itemHtml13).join(''):'<div class="card empty">✨ Día libre. No tienes tareas para hoy.</div>')+deletedHtml;
  };

  // La versión se mantiene sincronizada con los recursos publicados.
  const AGENDA_VERSION='0.2.17';
  const versionNode=document.getElementById('appVersion');if(versionNode)versionNode.textContent='v'+AGENDA_VERSION;
  render=function(){
    const app=$('app');$('pageTitle').textContent={today:'Hoy',calendar:'Calendario',tasks:'Agenda',shared:'Ajustes'}[currentView];
    if(currentView==='today')renderToday(app);
    if(currentView==='tasks')renderTasks(app);
    if(currentView==='calendar')renderCalendar(app);
    if(currentView==='shared')renderShared(app);
    document.querySelectorAll('.bottom-nav button').forEach(b=>b.classList.toggle('active',b.dataset.view===currentView));
  };
  render();

})();
