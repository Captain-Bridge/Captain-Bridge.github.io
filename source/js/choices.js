// Keep <select> as the source of truth. Several pages replace the options or the
// entire control as the user switches items, languages or map layers.
(() => {
  let active;
  const eligible = node => node instanceof HTMLSelectElement && !node.multiple &&
    node.size <= 1 && !node.matches(':disabled') && node.options.length > 0;
  const keys = ['Enter', ' ', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
  const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

  function show(select, firstKey) {
    const options = [...select.options].filter(option => !option.hidden);
    const enabled = options.filter(option => !option.matches(':disabled'));
    if (!enabled.length) return;
    const list = document.createElement('div');
    list.className = 'choice-list choice-popup';
    list.id = 'site-choices';
    list.setAttribute('role', 'listbox');
    const label = select.getAttribute('aria-label') || select.labels?.[0]?.querySelector('span')?.textContent;
    if (label) list.setAttribute('aria-label', label);
    const items = new Map();
    for (const option of options) {
      const item = document.createElement('button');
      item.type = 'button';
      item.tabIndex = -1;
      item.disabled = option.matches(':disabled');
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.selected));
      const serial = document.createElement('span');
      serial.textContent = String(option.index + 1).padStart(2, '0');
      // Contract locations already have a number in the closed control.
      item.append(serial, select.hasAttribute('data-site') ? option.label.replace(/^\d+\s*·\s*/, '') : option.label);
      item.onclick = () => {
        close(true);
        if (select.selectedIndex === option.index || !select.contains(option)) return;
        select.selectedIndex = option.index;
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
      };
      list.append(item);
      items.set(option, item);
    }

    const lifetime = new AbortController();
    const capture = { signal: lifetime.signal, capture: true };
    function close(restore) {
      lifetime.abort();
      active = null;
      select.removeAttribute('aria-controls');
      select.removeAttribute('aria-expanded');
      list.remove();
      if (restore) select.focus({ preventScroll: true });
    }
    function position() {
      const box = select.getBoundingClientRect();
      const viewport = window.visualViewport;
      const x = (viewport?.offsetLeft || 0) + 8;
      const y = (viewport?.offsetTop || 0) + 8;
      const width = (viewport?.width || innerWidth) - 16;
      const bottom = y + (viewport?.height || innerHeight) - 16;
      if (box.bottom <= y || box.top >= bottom || !box.width) return close(false);
      const above = box.top - y - 5;
      const below = bottom - box.bottom - 5;
      const minWidth = Math.min(width, Math.max(220, box.width));
      list.style.minWidth = minWidth + 'px';
      list.style.maxWidth = Math.min(width, Math.max(420, minWidth)) + 'px';
      list.style.maxHeight = Math.min(340, Math.max(above, below)) + 'px';
      const { width: w, height: h } = list.getBoundingClientRect();
      list.style.left = clamp(box.left, x, x + width - w) + 'px';
      list.style.top = (h > below && above > below ? box.top - h - 5 : box.bottom + 5) + 'px';
    }

    let cursor = Math.max(0, enabled.findIndex(o => o.selected));
    function focus(index) {
      cursor = (index + enabled.length) % enabled.length;
      const item = items.get(enabled[cursor]);
      item.focus({ preventScroll: true });
      const top = item.offsetTop;
      const bottom = top + item.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }

    // A modal map dialog makes everything outside it inert, including body-level controls.
    active = { select, close };
    select.setAttribute('aria-controls', list.id);
    select.setAttribute('aria-expanded', 'true');
    if (list.showPopover) list.popover = 'manual';
    (select.closest('dialog[open]') || document.fullscreenElement || document.body).append(list);
    list.showPopover?.();
    position();
    if (!list.isConnected) return;
    focus(firstKey === 'Home' ? 0 : firstKey === 'End' ? enabled.length - 1 : cursor);

    let prefix = '', lastTyped = 0;
    function onKey(event) {
      if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
      const key = event.key;
      if (key === 'Escape' || key === 'Tab') {
        if (key === 'Escape') event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      }
      if (key === 'Enter' || key === ' ') return; // Native activation of the focused button.
      const target = { ArrowDown: cursor + 1, ArrowUp: cursor - 1, Home: 0, End: enabled.length - 1 }[key];
      if (target !== undefined) focus(target);
      else if (key.length === 1) {
        const now = performance.now();
        prefix = (now - lastTyped > 750 ? '' : prefix) + key.toLowerCase();
        lastTyped = now;
        const match = enabled.findIndex(o => o.label.toLowerCase().startsWith(prefix));
        if (match !== -1) focus(match);
      } else return;
      event.preventDefault();
      event.stopPropagation();
    }
    function dismiss(event) {
      if (event.target !== select && !list.contains(event.target)) close(false);
    }
    window.addEventListener('keydown', onKey, capture);
    document.addEventListener('pointerdown', dismiss, capture);
    document.addEventListener('focusin', dismiss, capture);
    document.addEventListener('scroll', event => { if (!list.contains(event.target)) position(); }, capture);
    window.addEventListener('resize', position, capture);
    window.visualViewport?.addEventListener('resize', position, capture);
    window.addEventListener('pagehide', () => close(false), capture);
    select.closest('dialog')?.addEventListener('close', () => close(false), capture);
  }

  // Intercept only single-choice inputs. With scripting off the OS picker still works.
  document.addEventListener('mousedown', event => {
    if (event.button === 0 && eligible(event.target)) event.preventDefault();
  }, true);
  document.addEventListener('click', event => {
    if (!eligible(event.target)) return;
    event.preventDefault();
    if (active?.select === event.target) active.close(true);
    else show(event.target);
  }, true);
  document.addEventListener('keydown', event => {
    if (!eligible(event.target) || !keys.includes(event.key) || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    show(event.target, event.key);
  }, true);
  document.documentElement.classList.add('has-choices');
})();
