(() => {
  const links = document.querySelector('.app-links');
  const guide = document.querySelector('#ios-guide');
  const english = document.documentElement.lang === 'en';
  if (navigator.userAgent.includes('UESCArchive/')) {
    links?.remove();
    guide?.remove();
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

  async function prepare() {
    report('正在保存离线资料…', 'Saving offline guide…');
    try {
      const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      const pending = registration.installing;
      if (pending && !registration.active) {
        await new Promise((resolve, reject) => {
          function changed() {
            if (pending.state === 'activated') resolve();
            if (pending.state === 'redundant') reject();
          }
          pending.addEventListener('statechange', changed);
          changed();
        });
      }
      await navigator.serviceWorker.ready;
      report('离线资料已就绪', 'Offline guide ready', true);
    } catch {
      report('未保存，请联网后重试', 'Reconnect and retry');
    }
  }
  prepare();
  window.addEventListener('online', prepare);
})();
