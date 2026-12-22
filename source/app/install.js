(() => {
  const links = document.querySelector('.app-links');
  const guide = document.querySelector('#ios-guide');
  const english = document.documentElement.lang === 'en';
  if (navigator.userAgent.includes('UESCArchive/')) {
    guide?.remove();
    // Versions before 1.1.1 used ordinary WebView reload for the native button.
    const apk = links?.querySelector('.app-download');
    if (apk && /\bUESCArchive\/1(?:\.1)?(?:\s|$)/.test(navigator.userAgent)) {
      apk.firstChild.textContent = english ? 'Update APK' : '升级安卓版';
      apk.search = '?v=1.1.1';
      const hint = document.createElement('small');
      hint.textContent = english ? 'Refresh pages and offline data together' : '刷新网页时同步检查离线资料';
      links.replaceChildren(apk, hint);
    } else links?.remove();
    return;
  }

  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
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
  if (!('serviceWorker' in navigator)) {
    report('当前浏览器仅支持在线阅读', 'Online access only');
    return;
  }
  if (document.querySelector('.web-bar')) {
    document.addEventListener('click', event => {
      if (navigator.onLine !== false || !event.target.closest('a:not(.site-language)')) return;
      event.preventDefault();
      report('恢复联网后可打开网页', 'Reconnect to open the site');
    });
  }

  const interval = 30 * 60 * 1000;
  let checking = false;
  async function prepare(force = false) {
    if (checking || document.hidden) return;
    checking = true;
    const sw = navigator.serviceWorker;
    try {
      let registration = await sw.getRegistration('/');
      if (registration?.active) {
        report('离线资料已就绪', 'Offline guide ready', true);
        if (!navigator.onLine) return;
        try {
          const last = Number(sessionStorage.getItem('uesc.reader.checked'));
          if (!force && Date.now() - last < interval) return;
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
      try { sessionStorage.setItem('uesc.reader.checked', String(Date.now())); } catch {}
      report('离线资料已就绪', 'Offline guide ready', true);
    } catch {
      if (sw.controller) report('保留上次离线资料', 'Previous guide available', true);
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
})();
