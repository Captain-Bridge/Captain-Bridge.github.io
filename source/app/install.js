(() => {
  const links = document.querySelector('.app-links');
  const guide = document.querySelector('#ios-guide');
  const english = document.documentElement.lang === 'en';
  const native = navigator.userAgent.match(/\bUESCArchive\/([\d.]+)/);
  const [major,minor] = native ? native[1].split('.').map(Number) : [];
  const app = native && (major > 1 || major === 1 && minor >= 2);
  if (native) guide?.remove();
  if (native && !app) {
    const apk = links?.querySelector('.app-download');
    if (apk) {
      apk.firstChild.textContent = english ? 'Update APK' : '升级安卓版';
      apk.search = '?v=1.2.0';
      const hint = document.createElement('small');
      hint.textContent = english ? 'Faster startup and downloads' : '本地启动与资源下载';
      links.replaceChildren(apk, hint);
    } else links?.remove();
    return;
  }

  const standalone = app || navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (!standalone && guide) {
    const install = document.querySelector('.ios-install');
    const copy = guide.querySelector('.copy-install-url');
    const field = guide.querySelector('input');
    const original = copy.textContent;
    field.value = new URL(english ? '/en/' : '/', location.origin).href;
    install.hidden = false;
    install.onclick = () => {
      field.hidden = true;
      copy.textContent = original;
      guide.showModal();
    };
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(field.value);
        copy.textContent = english ? 'Link copied' : '网址已复制';
      } catch {
        field.hidden = false;
        field.focus();
        field.select();
      }
    };
    guide.onclick = event => {
      if (event.target !== guide) return;
      const rect = guide.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) guide.close();
    };
    return;
  }

  if (links) {
    links.hidden = true;
    document.querySelector('.installed-links').hidden = false;
  }
  const status = document.querySelector('#offline-status');
  function report(zh, en, ready = false) {
    if (!status) return;
    status.textContent = english ? en : zh;
    status.toggleAttribute('data-ready', ready);
  }
  let watch;
  if (standalone && links) watch=setupDownloads();
  if (app) return;
  if (!('serviceWorker' in navigator)) {
    report('当前浏览器仅支持在线阅读', 'Online access only');
    return;
  }

  const interval = 30 * 60 * 1000;
  function autoDownload() {
    if (standalone) command('auto').then(()=>watch?.()).catch(()=>{});
  }
  let checking = false;
  async function prepare(force = false) {
    if (checking || document.hidden) return;
    checking = true;
    const sw = navigator.serviceWorker;
    try {
      let registration = await sw.getRegistration('/');
      if (registration?.active) {
        if (!watch) report('离线资料已就绪', 'Offline guide ready', true);
        if (!navigator.onLine) return;
        try {
          const last = Number(sessionStorage.getItem('uesc.reader.checked'));
          if (!force && Date.now() - last < interval) {
            autoDownload();
            return;
          }
        } catch { /* Storage is optional. */ }
        await registration.update();
      } else {
        report('正在保存离线资料…', 'Saving offline guide…');
        registration = await sw.register('/sw.js', { updateViaCache: 'none' });
      }
      const pending = registration.installing;
      if (pending) {
        if (registration.active) report('正在更新离线资料…', 'Updating offline guide…');
        await new Promise((resolve, reject) => {
          function changed() {
            if (pending.state === 'activated' || pending.state === 'redundant') {
              pending.removeEventListener('statechange', changed);
              if (pending.state === 'activated') resolve();
              else reject(new Error('Incomplete offline update'));
            }
          }
          pending.addEventListener('statechange', changed);
          changed();
        });
      }
      await sw.ready;
      autoDownload();
      try { sessionStorage.setItem('uesc.reader.checked', String(Date.now())); } catch {}
      if (!watch) report('离线资料已就绪', 'Offline guide ready', true);
    } catch {
      if (sw.controller) {
        report('保留上次离线资料', 'Previous guide available', true);
        autoDownload();
      }
      else report('未保存，请联网后重试', 'Reconnect and retry');
    } finally {
      checking = false;
    }
  }
  prepare();
  window.addEventListener('online', () => prepare(true));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) prepare(true); });
  window.addEventListener('pageshow', e => { if (e.persisted) prepare(true); });
  setInterval(() => prepare(), interval);

  async function command(action) {
    if (app) {
      const res = await fetch('/app/local-cache',{method:'POST',cache:'no-store',credentials:'omit',
        redirect:'error',headers:{'X-UESC-Library':action}});
      if (!res.ok) throw Error('Unavailable');
      return res.json();
    }
    const worker = (await navigator.serviceWorker.getRegistration('/'))?.active;
    if (!worker) throw Error('Not active');
    const link = new MessageChannel();
    const type = navigator.connection?.type || 'unknown';
    const network = type === 'ethernet' ? 'wifi' : type;
    return new Promise((resolve,reject)=>{
      const timer = setTimeout(()=>{link.port1.close();reject(Error('timeout'));},10000);
      link.port1.onmessage = e=>{clearTimeout(timer);link.port1.close();resolve(e.data);};
      worker.postMessage({type:'uesc-library',command:action,network},[link.port2]);
    });
  }

  function setupDownloads() {
    const open = document.getElementById('cache-open');
    if (!open) return;
    const t = (cn,en)=>english?en:cn;
    const dialog = document.createElement('dialog');
    dialog.id='cache-dialog';
    dialog.setAttribute('aria-labelledby','cache-heading');
    const size = bytes => (bytes/1048576).toFixed(1)+' MB';
    function add(parent,tag,content,cls) {
      const node=document.createElement(tag);
      if (content) node.textContent=content;
      if (cls) node.className=cls;
      parent.append(node);
      return node;
    }
    function button(parent,label,action) {
      const b=add(parent,'button',label);
      b.type='button';b.onclick=action;
      return b;
    }
    const header=add(dialog,'header');
    const heading=add(header,'h2',open.firstChild.textContent.trim());
    heading.id='cache-heading';
    const close=button(header,'×',()=>dialog.close());
    close.setAttribute('aria-label',t('关闭','Close'));
    const box=add(dialog,'div','','cache-body');
    const summary=add(box,'div','','cache-summary');
    const usage=add(summary,'strong','—');
    const update=button(summary,t('检查更新','Check now'),()=>send('sync'));
    const info=add(box,'p',t('正在读取本地资料…','Reading local data…'));
    info.setAttribute('role','status');
    const meter=add(box,'progress');meter.hidden=true;
    const preference=add(box,'label');
    const wifi=add(preference,'input');wifi.type='checkbox';
    add(preference,'span',t('仅 Wi-Fi 自动更新','Auto-update on Wi-Fi only'));
    wifi.onchange=()=>send('wifi:'+(wifi.checked?'1':'0'));
    const hint=add(box,'p');
    const list=add(box,'div','','cache-list');
    const tail=add(box,'footer');
    const clear=button(tail,t('清理可选缓存','Clear optional files'),()=>confirmAction('clear'));
    const again=button(tail,t('取消','Cancel'),dismiss);
    again.hidden=true;
    const explain=add(box,'p');
    document.body.append(dialog);
    let last='', armed='', timer, active=false;
    function dismiss() {
      armed='';again.hidden=true;
      clear.textContent=t('清理可选缓存','Clear optional files');
      explain.textContent=t('清理会移除配图、选装资源和浏览图片缓存，保留基础资料、收藏、配装和方案进度。',
        'Clearing removes illustrations, optional downloads and recent images. Essential data, favorites, loadouts and schema progress stay on this device.');
    }
    function confirmAction(action) {
      if (armed===action) {dismiss();send(action);return;}
      armed=action;again.hidden=false;
      clear.textContent=t('确认清理','Confirm');
    }
    dismiss();
    function paint(s) {
      const busy=s.busy, groups=s.groups;
      const selected=groups.find(g=>g.id===busy?.id);
      usage.textContent=size(groups.reduce((n,g)=>n+g.saved,s.recent||0));
      update.textContent=busy?t('停止下载','Stop'):t('检查更新','Check now');
      update.onclick=()=>send(busy?'cancel':'sync');
      clear.disabled=!!busy;
      wifi.disabled=!!busy && !busy.automatic;
      wifi.checked=s.wifi;
      hint.textContent=s.wifi && s.network==='unknown' ?
        t('系统无法识别网络类型，已暂停资料包自动下载。可手动检查更新。','Network type unavailable. Automatic downloads paused. Use Check now.') :
        t('新内容将在下次打开页面时生效。手动下载可能使用移动数据。','Changes apply next time you open a page. Manual downloads may use mobile data.');
      meter.hidden=!selected;
      if (selected) {meter.max=busy.size;meter.value=busy.done;}
      const err={space:t('存储空间不足，请清理后重试。','Storage full. Free space and retry.'),
        failed:t('更新中断，已保留原有资料。','Update interrupted. Previous data retained.'),
        cancel:t('已停止下载。','Download stopped.'),offline:t('当前离线，已保存的内容仍可使用。','Offline. Saved files are available.')};
      const offline=navigator.onLine===false||s.network==='offline';
      const line=busy?(selected?selected.label[Number(english)]+'  '+Math.min(100,Math.floor(100*busy.done/busy.size))+'%':t('正在检查更新…','Checking…')):
        err[s.error]||(offline?err.offline:s.checked?t('上次检查 ','Last checked ')+new Date(s.checked).toLocaleString(english?'en':'zh-CN'):
        t('可手动检查并下载最新资料。','Check now to get the latest data.'));
      info.textContent=line;
      info.classList.toggle('warning',!!s.error);
      const ready=groups.some(g=>g.id==='base'&&g.saved);
      if (selected || s.error || offline || !ready) report(line,line,!s.error && ready);
      else report('本地资料已就绪','Local files ready',true);
      try {localStorage.setItem('uesc.local.packs',JSON.stringify(groups.filter(g=>g.saved&&g.current).map(g=>g.id)));} catch {}
      const key=JSON.stringify([groups,s.recent,!!busy]);
      if (key===last) return;
      last=key;list.replaceChildren();
      for (const g of groups) {
        const title={home:t('常用资料','Essentials'),'map-perimeter':t('三维地图','3D maps'),
          'lore-zh':t('语音与视频','Audio & video'),looks:t('图片 · 浏览时自动缓存','Images · Also saved as you browse')}[g.id];
        if (title) add(list,'h3',title);
        const row=add(list,'div','','cache-row');
        const name=add(row,'span',g.label[Number(english)]);
        add(name,'small',size(g.size)+(g.saved&&!g.current?t(' · 有更新',' · Update available'):''));
        if (g.saved && g.current && ['home','base'].includes(g.id)) add(row,'b',t('已保存','Saved'));
        else {
          const remove=g.saved && g.current;
          const b=button(row,remove?t('移除','Remove'):g.saved?t('更新','Update'):t('下载','Save'),
            ()=>{dismiss();send((remove?'remove:':'get:')+g.id);});
          b.disabled=!!busy;b.dataset.group=g.id;
          b.classList.toggle('saved',!!remove);
          b.setAttribute('aria-label',b.textContent+' '+g.label[Number(english)]);
        }
      }
      add(list,'p',t('最近浏览的图片 ','Recent images ')+size(s.recent||0)+t('　/　上限 48 MB',' / 48 MB limit'));
    }
    async function send(action='status') {
      clearTimeout(timer);
      if (active && action==='status') return;
      active=true;
      let delay=2200;
      try {
        const s=await command(action);
        paint(s);
        if (s.busy || action!=='status') delay=550;
        else if (!dialog.open) return;
      } catch {
        info.textContent=!app && !navigator.serviceWorker?.controller && navigator.onLine ?
          t('首次保存中，请保持联网…','Preparing downloads. Stay online…') :
          t('缓存服务尚未就绪，请联网后重试。','Downloads are not ready yet. Reconnect and retry.');
        if (!dialog.open) return;
      } finally {active=false;}
      timer=setTimeout(()=>send(),delay);
    }
    open.onclick=()=>{dismiss();dialog.showModal();send();};
    dialog.onclose=()=>{dismiss();};
    window.addEventListener('online',()=>setTimeout(()=>send(),750));
    window.addEventListener('offline',()=>send());
    document.addEventListener('visibilitychange',()=>{if (!document.hidden) setTimeout(()=>send(),750);});
    if (app) setTimeout(()=>send(),500);
    else if (navigator.serviceWorker) navigator.serviceWorker.ready.then(()=>setTimeout(()=>send(),400));
    return send;
  }
})();
