const quote = document.querySelector('.home-original-quote');
if (quote && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    quote.classList.add('nearby');
    observer.disconnect();
  }, { rootMargin: '280px' });
  observer.observe(quote);
} else {
  quote?.classList.add('nearby');
}

function startSlideshow() {
  const reel = document.querySelector('.plate-reel');
  const plates = [...reel.querySelectorAll('.plate')];
  const controls = document.querySelector('.plate-controls');
  const control = controls.querySelector('.plate-playback');
  const picker = controls.querySelector('.plate-picker');
  const menu = controls.querySelector('.plate-options');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const number = n => String(n).padStart(2, '0');
  const wrap = index => (index + plates.length) % plates.length;
  let current = 0;
  let pending;
  let fade;
  let visible = true;
  let paused = motion.matches;

  // The progress bar is the clock, so a pause preserves the remaining time.
  const clock = controls.querySelector('.plate-meter').animate(
    { transform: ['scaleX(0)', 'scaleX(1)'] }, { duration: 6000, fill: 'both' }
  );
  const canPlay = () => menu.hidden && !paused && visible && !document.hidden && !reel.contains(document.activeElement);
  function sync() {
    if (pending) return;
    if (canPlay()) clock.play();
    else clock.pause();
  }

  function setPaused(value) {
    paused = value;
    control.toggleAttribute('data-paused', paused);
    control.title = paused ? control.dataset.play : control.dataset.pause;
    control.setAttribute('aria-label', control.title);
    sync();
  }

  const counter = controls.querySelector('.plate-counter b');
  controls.querySelector('.plate-counter span').textContent = ' / ' + number(plates.length);
  const choices = plates.map((plate, index) => {
    const title = plate.querySelector('span').firstChild.textContent.trim();
    const item = document.createElement('button');
    item.type = 'button';
    item.id = 'plate-option-' + index;
    item.tabIndex = -1;
    item.setAttribute('role', 'option');
    const serial = document.createElement('span');
    serial.textContent = number(index + 1);
    item.append(serial, title);
    item.addEventListener('click', () => {
      setMenuOpen(false, true);
      change(index);
    });
    menu.append(item);
    return item;
  });
  function markCurrent() {
    counter.textContent = number(current + 1);
    picker.setAttribute('aria-describedby', choices[current].id);
    choices.forEach((item, i) => item.setAttribute('aria-selected', String(i === current)));
  }
  markCurrent();

  function setMenuOpen(open, restoreFocus = false) {
    menu.hidden = !open;
    picker.setAttribute('aria-expanded', String(open));
    sync();
    if (open) {
      const selected = choices[current];
      selected.focus({ preventScroll: true });
      // On short landscape screens scroll only the list, never the page.
      menu.scrollTop = selected.offsetTop + selected.offsetHeight - menu.clientHeight;
    } else if (restoreFocus) picker.focus({ preventScroll: true });
  }
  picker.addEventListener('click', () => setMenuOpen(menu.hidden));
  picker.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    setMenuOpen(true);
  });
  menu.addEventListener('keydown', event => {
    const i = choices.indexOf(event.target);
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      setMenuOpen(false, true);
      return;
    }
    const target = { ArrowDown: wrap(i + 1), ArrowUp: wrap(i - 1), Home: 0, End: choices.length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    choices[target].focus();
  });
  function dismissMenu(event) {
    if (!menu.hidden && !menu.contains(event.target) && !picker.contains(event.target)) setMenuOpen(false);
  }
  document.addEventListener('pointerdown', dismissMenu);
  document.addEventListener('focusin', dismissMenu);

  controls.hidden = false;
  controls.querySelector('.plate-prev').addEventListener('click', () => step(-1));
  controls.querySelector('.plate-next').addEventListener('click', () => step(1));
  control.addEventListener('click', () => setPaused(!paused));
  motion.addEventListener('change', () => setPaused(motion.matches));
  document.addEventListener('visibilitychange', sync);
  reel.addEventListener('focusin', sync);
  reel.addEventListener('focusout', sync);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    }).observe(reel);
  }

  function display(index, automatic) {
    const previous = plates[current];
    const next = plates[index];
    if (fade) {
      fade.onfinish = null;
      fade.cancel();
    }
    for (const plate of plates) {
      plate.hidden = plate !== next && plate !== previous;
      plate.inert = plate === previous;
    }
    current = index;
    markCurrent();
    const duration = motion.matches ? 0 : automatic ? 650 : 220;
    fade = next.animate({ opacity: [0, 1] }, { duration, easing: 'ease-in-out' });
    fade.onfinish = () => {
      previous.hidden = true;
      previous.inert = false;
      fade = null;
    };
  }

  function step(direction) {
    const from = pending && !pending.automatic ? pending.index : current;
    change(wrap(from + direction), direction);
  }

  async function change(index, direction = 0, automatic = false) {
    // A later click supersedes an earlier request, even if the images decode out of order.
    const request = { index, automatic };
    pending = request;
    clock.pause();
    clock.currentTime = 0;
    while (index !== current) {
      const image = plates[index].querySelector('img');
      if (!image.hasAttribute('src')) image.src = image.dataset.src;
      try {
        await image.decode();
      } catch {
        if (pending !== request) return;
        if (!direction) break;
        index = wrap(index + direction);
        continue;
      }
      if (pending !== request) return;
      if (!automatic || canPlay()) display(index, automatic);
      break;
    }
    pending = null;
    sync();
  }

  clock.onfinish = () => {
    if (clock.playState === 'finished' && canPlay()) change(wrap(current + 1), 1, true);
  };
  setPaused(paused);
}

if (Element.prototype.animate) startSlideshow();
