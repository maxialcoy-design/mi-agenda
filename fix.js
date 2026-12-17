(function(){
'use strict';
const $=id=>document.getElementById(id);
function boot(){
 try{
  const backup=()=>{try{localStorage.setItem('mi_agenda_auto_backup_v1',JSON.stringify({app:'Mi Agenda',version:4,savedAt:new Date().toISOString(),items,deletedItems}));}catch(e){}};
  backup();
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
  const persist=()=>{localStorage.setItem(KEY,JSON.stringify(items));localStorage.setItem(DELETED_KEY,JSON.stringify(deletedItems));backup();};
  const sort=(a,b)=>(a.time||'99:99').localeCompare(b.time||'99:99')||String(a.title||'').localeCompare(String(b.title||''),'es');
  const pr=x=>priorityLabel(x.priority||'normal');
  const date=x=>x.unscheduled?'Sin fecha':fmtDate(x.date);
  const animateKatana=window.playDeleteKatanaAnimation;
  window.showTaskDetails=id=>{
   const x=items.find(v=>String(v.id)===String(id));if(!x)return;
   let d=$('taskDetailsDialog');if(!d){d=document.createElement('dialog');d.id='taskDetailsDialog';d.className='task-details-dialog';document.body.appendChild(d);}
   d.innerHTML='<div class="task-detail-card"><div class="task-detail-head"><h2>Detalles</h2><button class="close" onclick="document.getElementById(\'taskDetailsDialog\').close()">×</button></div><h3>'+esc(x.title)+'</h3><div class="task-detail-row"><span>Fecha</span><b>'+(x.unscheduled?'Sin fecha':new Intl.DateTimeFormat('es-ES',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date(x.date+'T12:00:00')))+'</b></div><div class="task-detail-row"><span>Hora</span><b>'+(x.allDay?'Todo el día':esc(x.time||'Sin hora'))+'</b></div><div class="task-detail-row"><span>Prioridad</span><b>'+esc(pr(x))+'</b></div>'+(x.notes?'<div class="task-detail-notes"><span>Observaciones</span><p>'+esc(x.notes)+'</p></div>':'')+'</div>';d.showModal();
  };
  window.openEditTask=id=>{
   const x=items.find(v=>String(v.id)===String(id));if(!x)return;window.editingAgendaId=String(x.id);openForm();
   $('formTitle').textContent='Editar tarea';$('title').value=x.title||'';$('date').value=x.date||today;$('time').value=x.time||'';$('allDay').checked=!!x.allDay;$('notes').value=x.notes||'';$('reminder').checked=!!x.reminder;$('priority').value=x.priority||'normal';if($('repeat'))$('repeat').value=x.repeat||'none';
   if($('noDate')){$('noDate').checked=!!x.unscheduled;$('noDate').dispatchEvent(new Event('change'));}updateFormType();
  };
  const form=$('itemForm');
  if(form&&!form.dataset.fixEdit){form.dataset.fixEdit='1';form.addEventListener('submit',e=>{
   if(!window.editingAgendaId)return;e.preventDefault();e.stopImmediatePropagation();
   const x=items.find(v=>String(v.id)===String(window.editingAgendaId));if(!x)return;
   const no=!!$('noDate')?.checked,all=!!$('allDay').checked;x.title=$('title').value.trim();x.unscheduled=no;x.date=no?'':$('date').value;x.time=(no||all)?'':$('time').value;x.allDay=!no&&all;x.notes=$('notes').value;x.reminder=!no&&$('reminder').checked;x.priority=$('priority').value||'normal';x.repeat=$('repeat')?.value||'none';window.editingAgendaId=null;persist();$('formDialog').close();render();
  },true);}
  window.restoreDeletedTask=id=>{
   const n=deletedItems.findIndex(x=>String(x.id)===String(id));if(n<0)return;const x=deletedItems[n],original=x.unscheduled?'':(x.date||today);
   const answer=prompt('Recuperar '+x.title+'. Fecha original: '+(original||'Sin fecha')+'. Escribe otra fecha AAAA-MM-DD o deja la original.',original);if(answer===null)return;const chosen=answer.trim();
   if(chosen&&!/^\d{4}-\d{2}-\d{2}$/.test(chosen)){alert('Formato de fecha no válido.');return;}
   if(chosen){const [y,m,d]=chosen.split('-').map(Number),dt=new Date(y,m-1,d);if(dt.getFullYear()!==y||dt.getMonth()!==m-1||dt.getDate()!==d){alert('Fecha no válida.');return;}}
   const [restored]=deletedItems.splice(n,1);delete restored.deletedAt;if(chosen){restored.date=chosen;restored.unscheduled=false;}if(!items.some(v=>String(v.id)===String(restored.id)))items.push(restored);persist();render();
  };
  window.showDeletedTasks=()=>{
   let d=$('deletedTasksDialog');if(d)d.remove();d=document.createElement('dialog');d.id='deletedTasksDialog';d.className='task-details-dialog';
   const rows=deletedItems.map(x=>'<div class="deleted-task-row"><div><b>'+esc(x.title)+'</b><small>'+date(x)+'</small></div><div class="deleted-task-actions"><button class="secondary-btn" data-restore-id="'+esc(x.id)+'">↩ Recuperar</button><button class="permanent-delete-btn" data-permanent-id="'+esc(x.id)+'">Eliminar definitivamente</button></div></div>').join('');
   d.innerHTML='<div class="task-detail-card"><div class="task-detail-head"><h2>Papelera</h2><button class="close" onclick="document.getElementById(\'deletedTasksDialog\').close()">×</button></div>'+(rows||'<p>No hay tareas eliminadas.</p>')+'</div>';document.body.appendChild(d);d.showModal();
   d.querySelectorAll('[data-restore-id]').forEach(b=>b.addEventListener('click',()=>window.restoreDeletedTask(b.dataset.restoreId)));d.querySelectorAll('[data-permanent-id]').forEach(b=>b.addEventListener('click',()=>window.deletePermanently(b.dataset.permanentId)));
  };
  window.deleteItem=id=>{const n=items.findIndex(x=>String(x.id)===String(id));if(n<0)return;const card=[...document.querySelectorAll('.agenda-task-card')].find(el=>el.querySelector('[data-task-id]')?.getAttribute('data-task-id')===String(id));if(card){card.style.pointerEvents='none';card.dataset.deleting='1';}const [x]=items.splice(n,1);deletedItems.unshift({...x,deletedAt:new Date().toISOString()});persist();deleteRemoteReminder(id);if(card&&typeof animateKatana==='function'){animateKatana(card);setTimeout(()=>render(),1100);}else render();};
  window.deletePermanently=id=>{const n=deletedItems.findIndex(x=>String(x.id)===String(id));if(n<0)return;if(!confirm('¿Eliminar definitivamente esta tarea? No se podrá recuperar.'))return;deletedItems.splice(n,1);persist();render();if($('deletedTasksDialog')?.open)window.showDeletedTasks();};
  window.itemHtml13=x=>'<article class="card agenda-task-card '+(x.done?'done ':'')+'priority-'+(x.priority||'normal')+'"><div class="item">'+(x.type==='task'?'<button class="check-btn '+(x.done?'done':'')+'" onclick="event.stopPropagation();toggleItem(\''+esc(x.id)+'\')"><span class="pokeball-bg"></span></button>':'<span class="check-btn"></span>')+'<div class="item-main agenda-item-open" role="button" tabindex="0" onclick="showTaskDetails(\''+esc(x.id)+'\')" onkeydown="if(event.key===\'Enter\'){showTaskDetails(\''+esc(x.id)+'\')}"><div class="item-title">'+esc(x.title)+'</div><div class="meta">'+(x.unscheduled?'':(x.allDay?'Todo el día':esc(x.time||'Sin hora'))+' · ')+esc(date(x))+' · '+esc(pr(x))+(x.done?' · ✓ Hecha':'')+'</div>'+(x.notes?'<div class="meta">'+esc(x.notes)+'</div>':'')+'</div><div class="item-actions"><button class="edit-task" onclick="event.stopPropagation();openEditTask(\''+esc(x.id)+'\')">✏️</button><button class="small-btn delete-task" data-task-id="'+esc(x.id)+'" onclick="event.stopPropagation();deleteItem(\''+esc(x.id)+'\')">🗑️</button></div></div></article>';
  sortAgenda=sort;itemHtml=window.itemHtml13;itemHtml13=window.itemHtml13;
  window.renderToday=app=>{
   const all=items.filter(x=>!x.unscheduled&&getAgendaDate(x)===today).sort(sort),pending=all.filter(x=>!x.done),done=all.filter(x=>x.done),removed=deletedItems.filter(x=>!x.unscheduled&&x.date===today);
   const d=new Intl.DateTimeFormat('es-ES',{weekday:'long',day:'numeric',month:'long'}).format(new Date());
   const history=(done.length||removed.length)?'<section class="today-history">'+(done.length?'<details class="today-history-group"><summary>✓ Completadas hoy <span>'+done.length+'</span></summary>'+done.map(window.itemHtml13).join('')+'</details>':'')+(removed.length?'<details class="today-history-group"><summary>🗑️ Eliminadas hoy <span>'+removed.length+'</span></summary>'+removed.map(x=>'<div class="today-deleted-row"><div><b>'+esc(x.title)+'</b></div><button class="secondary-btn" onclick="restoreDeletedTask(\''+esc(x.id)+'\')">↩ Recuperar</button></div>').join('')+'</details>':'')+'</section>':'';
   app.innerHTML='<div class="today-hero today-hero-compact"><div class="muted">'+d+'</div><h2>'+(all.length?'Tienes '+all.length+' '+(all.length===1?'cosa':'cosas')+' para hoy':'No tienes nada para hoy 🎉')+'</h2></div><div class="today-summary today-summary-compact"><div class="today-stat"><b>'+all.length+'</b><span>TOTAL</span></div><div class="today-stat"><b>'+pending.length+'</b><span>PENDIENTES</span></div><div class="today-stat"><b>'+done.length+'</b><span>HECHAS</span></div></div><div class="section-title"><h2>Lo de hoy</h2></div>'+(pending.length?pending.map(window.itemHtml13).join(''):'<div class="card empty">No tienes tareas pendientes para hoy.</div>')+history;
  };
  const calendarBase=renderCalendar;
  window.calendarDay=ds=>{const active=items.filter(x=>!x.unscheduled&&getAgendaDate(x)===ds).sort(sort),old=deletedItems.filter(x=>!x.unscheduled&&x.date===ds),node=$('selectedDay');if(!node)return;node.innerHTML='<div class="section-title"><h2>'+fmtDate(ds)+'</h2></div>'+(active.length?active.map(window.itemHtml13).join(''):'')+old.map(x=>'<div class="card deleted-calendar-card"><div class="item"><div class="item-main"><div class="item-title">'+esc(x.title)+'</div><div class="deleted-label">Eliminada · '+esc(x.date)+'</div></div><button class="secondary-btn" onclick="restoreDeletedTask(\''+esc(x.id)+'\')">↩ Recuperar</button></div></div>').join('')+(!active.length&&!old.length?'<div class="card empty">No hay tareas para este día.</div>':'');};
  window.render=()=>{
   const app=$('app');if(!app)return;$('pageTitle').textContent={today:'Hoy',calendar:'Calendario',tasks:'Agenda',shared:'Ajustes'}[currentView]||'Hoy';
   if(currentView==='today')window.renderToday(app);
   else if(currentView==='calendar'){calendarBase(app);app.querySelectorAll('.day[onclick]').forEach(el=>{const m=el.getAttribute('onclick')?.match(/calendarDay\('([^']+)'\)/);if(m&&deletedItems.some(x=>x.date===m[1])){const b=document.createElement('small');b.className='deleted-day-count';b.textContent='Eliminadas';el.appendChild(b);}});}
   else if(currentView==='tasks'){renderTasks(app);const b=document.createElement('button');b.className='secondary-btn';b.textContent='🗑️ Papelera · '+deletedItems.length;b.onclick=window.showDeletedTasks;app.appendChild(b);}
   else renderShared(app);
   document.querySelectorAll('.bottom-nav button').forEach(b=>b.classList.toggle('active',b.dataset.view===currentView));
  };
  render=window.render;renderToday=window.renderToday;calendarDay=window.calendarDay;deleteItem=window.deleteItem;
  const v=$('appVersion');if(v)v.textContent='v0.2.22';
  document.querySelectorAll('.bottom-nav button').forEach(b=>b.onclick=()=>{currentView=b.dataset.view;render();});
  render();console.info('Mi Agenda fix 0.2.22 activo');
 }catch(e){console.error('Mi Agenda fix error',e);const app=$('app');if(app)app.innerHTML='<div class="card empty">Error al cargar: '+String(e.message||e)+'</div>';}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
})();