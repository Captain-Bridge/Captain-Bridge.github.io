function setLanguage(lang) {
  const guide = document.querySelector('.run-guide');
  for (const panel of guide.querySelectorAll('[data-lang-panel]')) {
    panel.hidden = panel.dataset.langPanel !== lang;
  }
  for (const button of guide.querySelectorAll('[data-lang]')) {
    button.setAttribute('aria-pressed', String(button.dataset.lang === lang));
  }
}

(() => {
  const guide = document.querySelector('.run-guide');
  const cargo = guide.querySelectorAll('.rg-cargo');
  for (const link of guide.querySelectorAll('a[href$="-cargo"]')) {
    link.addEventListener('click', () => { document.getElementById(link.hash.slice(1)).open = true; });
  }
  const controls = guide.querySelector('.rg-tools [role=group]');
  controls.hidden = false;
  for (const button of controls.querySelectorAll('[data-lang]')) {
    button.onclick = () => {
      const lang = button.dataset.lang;
      const wasOpen = guide.querySelector('[data-lang-panel]:not([hidden]) .rg-cargo').open;
      for (const panel of cargo) panel.open = wasOpen;
      setLanguage(lang);
      if (/^#(zh|en)-/.test(location.hash)) {
        history.replaceState(null, '', '#' + lang + location.hash.slice(3));
      }
    };
  }
  // A link copied from the second language should reveal that panel too.
  function showTarget() {
    const target = document.getElementById(location.hash.slice(1));
    const panel = target?.closest('[data-lang-panel]');
    if (target?.matches('.rg-cargo')) target.open = true;
    if (panel?.hidden) {
      setLanguage(panel.dataset.langPanel);
      target.scrollIntoView();
    }
  }
  window.addEventListener('hashchange', showTarget);
  window.addEventListener('DOMContentLoaded', showTarget);

  const storageKey = 'marathon.guide.symbiosis.runs';
  let progress = 0;
  const boxes = guide.querySelectorAll('input[data-run]');
  function display() {
    for (const box of boxes) box.checked = Boolean(progress & (1 << box.dataset.run));
    for (const plan of guide.querySelectorAll('.rg-plan')) {
      plan.querySelector('output').value = plan.querySelectorAll('input:checked').length + ' / 5';
    }
  }
  function restore() {
    try { progress = Number(localStorage.getItem(storageKey)) & 31; } catch { /* Keep in memory. */ }
    display();
  }
  for (const box of boxes) box.onchange = () => {
    const bit = 1 << box.dataset.run;
    progress = box.checked ? progress | bit : progress & ~bit;
    display();
    try { localStorage.setItem(storageKey, String(progress)); } catch { /* Storage is optional. */ }
  };
  restore();
  window.addEventListener('pageshow', restore);
})();
