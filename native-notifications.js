import { LocalNotifications } from '@capacitor/local-notifications';
import { Capacitor } from '@capacitor/core';
const CHANNEL_ID='mi-agenda-alerts-v2';
const NativeNotifications={
 isNative(){return Capacitor.isNativePlatform();},
 async ensureChannel(){
   if(!Capacitor.isNativePlatform()||!LocalNotifications.createChannel)return;
   await LocalNotifications.createChannel({id:CHANNEL_ID,name:'Mi Agenda',description:'Avisos de tareas y citas',importance:5,sound:'mi_agenda_alert',vibration:true,visibility:1,lights:true,lightColor:'#79D65A'});
 },
 async requestPermissions(){await this.ensureChannel();let p=await LocalNotifications.checkPermissions();if(p.display!=='granted')p=await LocalNotifications.requestPermissions();return p;},
 async schedule(entries){if(!entries?.length)return;await this.ensureChannel();return LocalNotifications.schedule({notifications:entries.map(n=>({id:n.id,title:n.title,body:n.body,schedule:{at:new Date(n.scheduleAt),allowWhileIdle:true},channelId:CHANNEL_ID,sound:'mi_agenda_alert',extra:n.extra||{}}))});},
 async cancel(ids){const p=await LocalNotifications.getPending(),existing=new Set((p.notifications||[]).map(n=>n.id)),notifications=ids.filter(id=>existing.has(id)).map(id=>({id}));if(notifications.length)await LocalNotifications.cancel({notifications});},
 async scheduleDaily(entries){if(!Array.isArray(entries))throw new TypeError('scheduleDaily espera una lista de notificaciones');await this.ensureChannel();const p=await LocalNotifications.getPending(),notifications=(p.notifications||[]).filter(n=>n.id>=1990000000&&n.id<=1990000020).map(n=>({id:n.id}));if(notifications.length)await LocalNotifications.cancel({notifications});if(!entries?.length)return;return LocalNotifications.schedule({notifications:entries.map(n=>({id:n.id,title:n.title,body:n.body,schedule:{at:new Date(n.scheduleAt),allowWhileIdle:true},extra:n.extra||{}}))});},
 async cancelDaily(){const p=await LocalNotifications.getPending(),notifications=(p.notifications||[]).filter(n=>n.id>=1990000000&&n.id<=1990000020).map(n=>({id:n.id}));if(notifications.length)await LocalNotifications.cancel({notifications});}
};
window.NativeNotifications=NativeNotifications;
