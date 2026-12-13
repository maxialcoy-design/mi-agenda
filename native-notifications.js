
import { LocalNotifications } from '@capacitor/local-notifications';
import { Capacitor } from '@capacitor/core';
const NativeNotifications={
 async requestPermissions(){let p=await LocalNotifications.checkPermissions();if(p.display!=='granted')p=await LocalNotifications.requestPermissions();return p;},
 async schedule(entries){return LocalNotifications.schedule({notifications:entries.map(n=>({id:n.id,title:n.title,body:n.body,schedule:{at:new Date(n.scheduleAt),allowWhileIdle:true},extra:n.extra||{}}))});},
 async cancel(ids){const p=await LocalNotifications.getPending(),existing=new Set((p.notifications||[]).map(n=>n.id)),notifications=ids.filter(id=>existing.has(id)).map(id=>({id}));if(notifications.length)await LocalNotifications.cancel({notifications});},
 async scheduleDaily(time){const [hour,minute]=String(time||'08:00').split(':').map(Number);await this.cancel([1999999999]);const now=new Date(),at=new Date();at.setHours(hour,minute,0,0);if(at<=now)at.setDate(at.getDate()+1);return LocalNotifications.schedule({notifications:[{id:1999999999,title:'Mi Agenda',body:'Tienes un nuevo día por delante. Revisa tus tareas.',schedule:{at,repeats:true,every:'day',allowWhileIdle:true}}]});}
};
window.NativeNotifications=NativeNotifications;
