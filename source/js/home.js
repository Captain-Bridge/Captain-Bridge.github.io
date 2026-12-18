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
  const picker = controls.querySelector('select');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const number = n => String(n).padStart(2, '0');
  let current = 0;
  let pending;
  let fade;
  let visible = true;
  let paused = motion.matches;

  // The progress bar is the clock, so a pause preserves the remaining time.
  const clock = controls.querySelector('.plate-meter').animate(
    { transform: ['scaleX(0)', 'scaleX(1)'] }, { duration: 6000, fill: 'both' }
  );
  const canPlay = () => !paused && visible && !document.hidden && !reel.contains(document.activeElement);
  const pickerOpen = () => CSS.supports('selector(select:open)') && picker.matches(':open');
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
  counter.textContent = number(1);
  controls.querySelector('.plate-counter span').textContent = ' / ' + number(plates.length);
  plates.forEach((plate, index) => {
    const title = plate.querySelector('span').firstChild.textContent.trim();
    picker.add(new Option(number(index + 1) + '  ' + title, index));
  });
  controls.hidden = false;
  controls.querySelector('.plate-prev').addEventListener('click', () => step(-1));
  controls.querySelector('.plate-next').addEventListener('click', () => step(1));
  picker.addEventListener('change', () => change(picker.selectedIndex));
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
    counter.textContent = number(index + 1);
    const duration = motion.matches ? 0 : automatic ? 650 : 220;
    fade = next.animate({ opacity: [0, 1] }, { duration, easing: 'ease-in-out' });
    fade.onfinish = () => {
      previous.hidden = true;
      previous.inert = false;
      fade = null;
    };
  }

  const wrap = index => (index + plates.length) % plates.length;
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
      if (!automatic || (canPlay() && !pickerOpen())) display(index, automatic);
      break;
    }
    pending = null;
    picker.selectedIndex = current;
    sync();
  }

  clock.onfinish = () => {
    if (clock.playState !== 'finished') return;
    // Leave the selection alone while the visitor is reading the list.
    if (pickerOpen()) clock.currentTime = 0;
    else change(wrap(current + 1), 1, true);
  };
  setPaused(paused);
}

if (Element.prototype.animate) startSlideshow();
