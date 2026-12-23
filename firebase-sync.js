// Realtime Database + Firebase Authentication; imports load directly in the browser.
import {initializeApp} from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-app.js';
import {initializeAuth,inMemoryPersistence,onAuthStateChanged,signInWithEmailAndPassword,signOut} from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js';
import {getDatabase,ref,onValue,get,set,remove,update} from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-database.js';

const config=window.YIHUI_INTERVIEW_FIREBASE_CONFIG;
const emit=(event,detail={})=>window.dispatchEvent(new CustomEvent('yihui-interview-'+event,{detail}));
const required=['apiKey','authDomain','databaseURL','projectId','appId','adminUid'];
const configured=!!config && required.every(k=>typeof config[k]==='string'&&!!config[k].trim()&&!/^(PASTE_|YOUR_)/.test(config[k])&&!config[k].includes('YOUR_'));

if(!configured){
  emit('unconfigured');
} else {
  try {
    const app=initializeApp(config);
    // Do not persist administrator credentials across page reloads or closed tabs.
    const auth=initializeAuth(app,{persistence:inMemoryPersistence});
    const db=getDatabase(app);
    const candidates=ref(db,'candidates');
    const safeKey=id=>encodeURIComponent(String(id)).replace(/\./g,'%2E');
    const assertAdmin=()=>{if(sessionLocked||auth.currentUser?.uid!==config.adminUid)throw Error('Not authorized as interview administrator')};
    let unsubscribe=()=>{},connectionUnsubscribe=()=>{},generation=0,sessionLocked=true,signOutTask=null;
    function stopSession(){++generation;unsubscribe();unsubscribe=()=>{};connectionUnsubscribe();connectionUnsubscribe=()=>{};}
    function lockSession(){
      sessionLocked=true;stopSession();emit('auth',{authorized:false,uid:null});
      if(!signOutTask)signOutTask=signOut(auth).finally(()=>{signOutTask=null});
      return signOutTask;
    }
    const lockCachedPage=event=>{if(event.persisted&&(!sessionLocked||auth.currentUser))lockSession().catch(error=>emit('error',{message:error.message||String(error)}));};
    window.addEventListener('pagehide',lockCachedPage);
    window.addEventListener('pageshow',lockCachedPage);
    window.YihuiInterviewFirebase={
      signIn:async(email,password)=>{
        if(signOutTask)await signOutTask;
        sessionLocked=false;
        const {user}=await signInWithEmailAndPassword(auth,email,password);
        if(sessionLocked){await lockSession();throw Error('Session ended. Sign in again.')}
        if(user.uid!==config.adminUid){await lockSession();throw Error('This account does not match the authorized interview admin UID')}
        return user;
      },
      signOut:lockSession,
      saveRecord:r=>{assertAdmin();if(!r||typeof r.id!=='string'||!r.id)throw Error('Missing candidate ID');return set(ref(db,'candidates/'+safeKey(r.id)),r)},
      deleteRecord:id=>{assertAdmin();return remove(ref(db,'candidates/'+safeKey(id)))},
      importRecords:rs=>{assertAdmin();if(!Array.isArray(rs)||!rs.length)return Promise.resolve();const patch={};for(const r of rs){if(!r||typeof r.id!=='string'||!r.id)throw Error('Imported candidate is missing an ID');patch[safeKey(r.id)]=r}return update(candidates,patch)}
    };
    onAuthStateChanged(auth,user=>{
      stopSession();const session=generation;
      if(user&&sessionLocked){lockSession().catch(error=>emit('error',{message:error.message||String(error)}));return;}
      const authorized=!!(user&&user.uid===config.adminUid&&!sessionLocked);
      emit('auth',{authorized,uid:user?.uid||null});
      if(authorized){
        let connected=false,starting=false,subscribed=false;
        const fail=error=>{if(session===generation)emit('error',{message:error.message||String(error)})};
        const accept=snapshot=>{
          if(session!==generation||!connected)return;
          const value=snapshot.val();
          if(value!==null&&typeof value!=='object'){fail(Error('The candidate records have an unexpected format.'));return}
          const records=value?Object.values(value):[];
          emit('data',{records});
        };
        connectionUnsubscribe=onValue(ref(db,'.info/connected'),async connection=>{
          if(session!==generation)return;
          connected=connection.val()===true;
          if(!connected||starting||subscribed)return;
          starting=true;
          try{
            const snapshot=await get(candidates);
            if(session!==generation||!connected)return;
            accept(snapshot);
            const initialKey=JSON.stringify(snapshot.val());let first=true;
            subscribed=true;unsubscribe=onValue(candidates,snapshot=>{
              if(session!==generation||!connected)return;
              if(first){first=false;if(JSON.stringify(snapshot.val())===initialKey)return;}
              accept(snapshot);
            },fail);
          }catch(error){fail(error)}finally{starting=false}
        },fail);
      } else if(user){
        lockSession().catch(error=>emit('error',{message:error.message||String(error)}));
      }
    },error=>emit('error',{message:error.message||String(error)}));
  }catch(error){emit('error',{message:error.message||String(error)})}
}
