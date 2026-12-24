// The offline file and the hosted page use the same API. No requests until opt-in.
const apiRoot=(location.protocol==='file:'?'https://marathon.uesc.top':'')+'/schemas/api/v1/';
const pendingCount=()=>cloud?Object.keys(cloud.pending).length:0;
function isCode(code){return typeof code==='string'&&/^SC1[0-9A-HJKMNP-TV-Z]{30}$/.test(code)}
let mode='normal',preview=null,showingCode=false,joining=false,creating=false,syncing=false;
let timer,retry=0,lastError='',joinId=0;

function readConnection(data){
 if(!data||!isCode(data.code)||
    !Number.isSafeInteger(data.rev)||data.rev<1)return null;
 const pending={};
 for(const [id,value] of Object.entries(data.pending||{})){
  if(typeof value==='boolean'&&syncIds.has(id))pending[canonical(id)]=value
 }
 return {code:data.code,rev:data.rev,pending,lastSync:Number(data.lastSync)||0}
}

function paintCloud(){
 const n=pendingCount(),offline=!navigator.onLine;
 const state=syncing||joining?'busy':!cloud?'local':offline||lastError||n?'waiting':'ok';
 const badge=joining?'正在连接':!cloud?'仅本机':syncing?'同步中':offline?'离线':lastError?'未同步':n?'待同步':'已同步';
 if(cloud)$('vault').dataset.sync=state;
 else delete $('vault').dataset.sync;
 $('vault').title='方案存档 · '+badge+(n?' · '+n+' 项待同步':'');
 $('vault').setAttribute('aria-label',$('vault').title);
 $('cloudBadge').dataset.state=state;
 $('cloudBadge').textContent=badge;
 let status='无需注册。开启后会将本赛季已解锁的方案编号保存到云端。换设备或清除数据后，凭恢复码找回进度。';
 if(cloud){
  const when=new Date(cloud.lastSync).toLocaleString('zh-CN',{hour12:false});
  status=(n?n+' 项修改等待同步。':'')+(offline?'联网后将自动同步。':n?'':'解锁和取消解锁都会自动同步。')+
   (cloud.lastSync?'上次同步于 '+when+'。':'')
 }else if(mode==='entry')status='恢复码可在已连接设备的「存档」中查看。';
 else if(mode==='preview')status='只合并已解锁的方案。两边已有的进度都会保留。';
 $('cloudStatus').textContent=status;
 $('cloudOff').hidden=!!cloud||mode!=='normal';
 $('cloudEntry').hidden=!!cloud||mode!=='entry';
 $('cloudPreview').hidden=!!cloud||mode!=='preview';
 $('cloudOn').hidden=!cloud;
 $('disconnectBox').hidden=mode!=='leave';
 $('disconnectSave').hidden=mode==='leave';
 $('disconnectText').textContent='请确认已另存恢复码。断开后保留本机和云端的进度，本机不再同步。'+(n?'仍有 '+n+' 项修改只保存在本机。':'');
 $('showCode').textContent=showingCode?'隐藏恢复码':'查看恢复码';
 $('showCode').setAttribute('aria-expanded',String(showingCode));
 $('codeBox').hidden=!cloud||!showingCode;
 $('recoveryCode').textContent=cloud&&showingCode?'SC1-'+cloud.code.slice(3).match(/.{5}/g).join('-'):'';
 $('cloudError').textContent=lastError;
 $('cloudError').hidden=!lastError;
 $('syncSave').disabled=$('disconnectSave').disabled=$('confirmDisconnect').disabled=syncing;
 for(const id of ['checkSave','createSave','recoverSave','mergeSave'])$(id).disabled=joining;
 $('cloudInput').disabled=joining
}
function resetPanel(){
 if(!creating){joinId++;joining=false}
 mode='normal';preview=null;showingCode=false;
 if(!cloud)lastError='';
 $('cloudInput').value='';
 $('copyCode').textContent='复制恢复码';
 paintCloud()
}
function updateGrid(){
 render();
 const members=[];
 for(const button of $('choices').querySelectorAll('button[data-id]')){
  const it=index.get(button.dataset.id);
  if(it){paintButton(button,it);members.push(it)}
 }
 if(members.length)paintProgress($('picture'),members)
}
// Read the latest pending edits before changing an item or applying a response.
// A stale tab must not reattach a code after another tab disconnected.
function refreshFromDisk(){
 if(!storageOK)return;
 try{
  const raw=localStorage.getItem(key);
  const before=cloud?.code;
  if(raw)loadProgress(raw);
  else if(before){cloud=null;unlocked=new Set()}
  if(before!==cloud?.code){
   lastError='';retry=0;clearTimeout(timer);resetPanel()
  }
 }catch{storageOK=false;notice()}
}
function saveChanges(ids){
 if(cloud)for(const id of ids)if(syncIds.has(id))cloud.pending[id]=unlocked.has(id);
 save();render();paintCloud();
 if(cloud)schedule(1100)
}

function apiError(status){
 const reasons={
  400:'当前进度格式不兼容，请先导出本地存档。',401:'恢复码格式不正确。',
  404:'找不到本赛季的云存档，请核对恢复码。',413:'存档过大，请先导出本地存档。',
  429:'操作过于频繁，请稍后再试。'
 };
 return Object.assign(new Error(reasons[status]||'暂时无法连接云端，请稍后重试。'),{status})
}
async function requestSave(action,code,fields={},keepalive=false){
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),12000);
 try{
  const headers={'Content-Type':'application/json'};
  if(code)headers.Authorization='Bearer '+code;
  const response=await fetch(apiRoot+action,{method:'POST',headers,body:JSON.stringify({season,...fields}),
   credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',keepalive,signal:controller.signal});
  const conflict=action==='write'&&response.status===409;
  if(!response.ok&&!conflict)throw apiError(response.status);
  const data=await response.json();
  if(!Number.isSafeInteger(data.rev)||data.rev<1||!Array.isArray(data.unlocked)||
   data.unlocked.length>2048||action==='create'&&!isCode(data.code))throw apiError(503);
  return {...data,unlocked:new Set(data.unlocked.map(canonical)),conflict}
 }catch(e){throw e.status?e:apiError(503)}
 finally{clearTimeout(timeout)}
}
function schedule(delay){
 clearTimeout(timer);
 if(cloud&&navigator.onLine)timer=setTimeout(()=>sync(),delay)
}
function applySnapshot(snapshot){
 const next=new Set(snapshot.unlocked);
 for(const id of unlocked)if(!syncIds.has(id))next.add(id);
 for(const [id,on] of Object.entries(cloud.pending)){
  if(on)next.add(id);else next.delete(id)
 }
 const changed=next.size!==unlocked.size||[...next].some(id=>!unlocked.has(id));
 unlocked=next;cloud.rev=snapshot.rev;
 if(!snapshot.conflict)cloud.lastSync=Date.now();
 save();
 if(changed)updateGrid()
}
async function sync(keepalive=false){
 clearTimeout(timer);
 if(!cloud||syncing||!navigator.onLine){paintCloud();return}
 syncing=true;lastError='';paintCloud();
 try{
  // Only retry version conflicts. Other devices' untouched items come from
  // the newest server snapshot, never from a stale local copy.
  for(let attempt=0;attempt<4;attempt++){
   refreshFromDisk();
   if(!cloud)return;
   const {code,rev}=cloud,sent=Object.entries(cloud.pending);
   const add=[],remove=[];
   for(const [id,on] of sent)(on?add:remove).push(id);
   const data=sent.length?await requestSave('write',code,{rev,add,remove},keepalive):
    await requestSave('read',code,{},keepalive);
   refreshFromDisk();
   if(!cloud||cloud.code!==code||cloud.rev!==rev)return;
   if(!data.conflict){
    for(const [id,on] of sent)if(cloud.pending[id]===on)delete cloud.pending[id]
   }
   applySnapshot(data);
   retry=0;
   if(!data.conflict)return
  }
  throw apiError(503)
 }catch(e){
  lastError=e.message;
  retry=e.status===429?65000:Math.min(180000,retry?retry*2:12000)
 }finally{
  syncing=false;paintCloud();
  if(cloud&&(lastError||pendingCount()))schedule(lastError?retry:1100)
 }
}

function attach(code,snapshot,changes){
 cloud={code,rev:snapshot.rev,pending:changes,lastSync:Date.now()};
 lastError='';retry=0;
 applySnapshot(snapshot);resetPanel();
 if(pendingCount())schedule(100)
}
async function join(create){
 if(joining||cloud)return;
 const code=$('cloudInput').value.toUpperCase().replace(/[\s-]/g,'');
 if(!create&&!isCode(code)){lastError='请填写完整的 SC1 恢复码。';paintCloud();return}
 if(!navigator.onLine){lastError='请联网后再连接云存档。';paintCloud();return}
 refreshFromDisk();
 if(cloud)return;
 if(!storageOK){lastError='浏览器限制本地存储，请先允许保存数据。';paintCloud();return}
 const id=++joinId,before=new Set(unlocked);
 joining=true;creating=create;lastError='';paintCloud();
 try{
  const data=await requestSave(create?'create':'read',create?null:code,create?{unlocked:[...before].filter(k=>syncIds.has(k))}:{});
  refreshFromDisk();
  if(cloud||id!==joinId&&!create)return;
  if(create){
   const changes={};
   for(const k of syncIds)if(before.has(k)!==unlocked.has(k))changes[k]=unlocked.has(k);
   attach(data.code,data,changes);
   if($('modal').open&&!$('files').hidden)showingCode=true;
   else toast('云存档已开启，请到「存档」另存恢复码。')
  }else{
   preview={code,data};mode='preview';
   $('cloudInput').value='';
   const count=ids=>[...ids].filter(k=>index.has(k)).length;
   $('mergeText').textContent='本机 '+count(unlocked)+' 项　/　云端 '+count(data.unlocked)+' 项　/　合并后 '+
    count(new Set([...unlocked,...data.unlocked]))+' 项'
  }
 }catch(e){if(id===joinId)lastError=e.message}
 finally{if(id===joinId)joining=creating=false;paintCloud()}
}
function startCloud(){
 $('modal').addEventListener('close',resetPanel);
 $('createSave').onclick=()=>join(true);
 $('recoverSave').onclick=()=>{mode='entry';lastError='';paintCloud();$('cloudInput').focus()};
 $('checkSave').onclick=()=>join(false);
 $('cloudInput').onkeydown=e=>{if(e.key==='Enter')join(false)};
 $('backSave').onclick=$('cancelMerge').onclick=$('cancelDisconnect').onclick=resetPanel;
 $('mergeSave').onclick=()=>{
  refreshFromDisk();
  if(cloud||!preview)return;
  const {code,data}=preview;
  const extra={};
  for(const id of unlocked)if(syncIds.has(id)&&!data.unlocked.has(id))extra[id]=true;
  attach(code,data,extra);
  if(!pendingCount())schedule(100)
 };
 $('syncSave').onclick=()=>sync();
 $('showCode').onclick=()=>{showingCode=!showingCode;$('copyCode').textContent='复制恢复码';paintCloud()};
 $('copyCode').onclick=async()=>{
  const text=$('recoveryCode').textContent;
  if(!text)return;
  try{
   await navigator.clipboard.writeText(text);
   $('copyCode').textContent='已复制，请妥善保存'
  }catch{
   const range=document.createRange();range.selectNodeContents($('recoveryCode'));
   getSelection().removeAllRanges();getSelection().addRange(range);
   $('copyCode').textContent='请手动复制选中的恢复码'
  }
 };
 $('disconnectSave').onclick=()=>{mode='leave';paintCloud()};
 $('confirmDisconnect').onclick=()=>{
  refreshFromDisk();
  if(mode!=='leave'||syncing)return;
  clearTimeout(timer);cloud=null;lastError='';retry=0;save();resetPanel()
 };
 window.addEventListener('storage',e=>{
  if(e.key!==key&&e.key!==null)return;
  refreshFromDisk();updateGrid();paintCloud();
  if(pendingCount()&&!syncing)schedule(1800)
 });
 window.addEventListener('offline',()=>{clearTimeout(timer);paintCloud()});
 window.addEventListener('online',()=>{paintCloud();schedule(100)});
 const resume=()=>{if(cloud&&(pendingCount()||Date.now()-cloud.lastSync>15000))schedule(250)};
 window.addEventListener('focus',resume);
 window.addEventListener('pageshow',e=>{if(e.persisted){refreshFromDisk();updateGrid();paintCloud();resume()}});
 const flush=()=>{if(pendingCount())sync(true)};
 window.addEventListener('pagehide',flush);
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden){showingCode=false;paintCloud();flush()}else resume()
 });
 setInterval(()=>{if(cloud&&!document.hidden&&Date.now()-cloud.lastSync>=120000&&!retry&&!pendingCount())sync()},120000);
 paintCloud();schedule(100)
}
