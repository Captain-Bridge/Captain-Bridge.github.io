// Tuples contain the start and end in milliseconds for Chinese, then English.
// Use the newest speaker as the anchor if two conversations overlap.
export function positionAt(cues, ms, lang) {
  const k = lang === 'en' ? 2 : 0;
  let current = -1, previous = -1, next = -1, boundary = Infinity;
  const active = [];
  for (const [i, cue] of cues.entries()) {
    if (cue[k + 1] <= ms) {
      if (previous < 0 || cue[k + 1] > cues[previous][k + 1]) previous = i;
    } else if (cue[k] > ms) {
      if (next < 0 || cue[k] < cues[next][k]) next = i;
      boundary = Math.min(boundary, cue[k]);
    } else {
      active.push(i);
      if (current < 0 || cue[k] >= cues[current][k]) current = i;
      boundary = Math.min(boundary, cue[k + 1]);
    }
  }
  return { current, previous, next, active, boundary };
}

export function otherVoiceTime(cues, ms, lang) {
  const k = lang === 'en' ? 2 : 0, to = 2 - k;
  const { current, previous, next } = positionAt(cues, ms, lang);
  const cue = cues[current];
  if (cue) {
    const fraction = (ms - cue[k]) / (cue[k + 1] - cue[k]);
    return cue[to] + fraction * (cue[to + 1] - cue[to]);
  }
  // Keep a pause between the same two sentences, including the intro.
  const fromEnd = cues[previous]?.[k + 1] ?? 0;
  const toEnd = cues[previous]?.[to + 1] ?? 0;
  if (next < 0) return toEnd + ms - fromEnd;
  const fraction = (ms - fromEnd) / (cues[next][k] - fromEnd);
  return toEnd + fraction * (cues[next][to] - toEnd);
}

// The desktop terminal scrolls independently. On narrow screens and in
// standalone articles the document itself is the reading surface.
function followReader(panel, interrupt, signal) {
  const page = document.scrollingElement;
  const expected = new Map();
  let frame;
  const stop = () => {
    cancelAnimationFrame(frame);
    expected.clear();
  };
  const manual = () => {
    if (!expected.size) return;
    stop();
    interrupt();
  };
  const listen = (target, event, fn) => target.addEventListener(event, fn, { signal, passive: true });
  for (const target of [page, panel].filter(Boolean)) {
    listen(target === page ? document : target, 'scroll', () => {
      // Covers dragging the scrollbar and browser/assistive scroll commands.
      if (expected.has(target) && Math.abs(target.scrollTop - expected.get(target)) > 1) manual();
    });
  }
  listen(window, 'wheel', event => { if (!event.ctrlKey && event.deltaY) manual(); });
  listen(window, 'touchmove', event => { if (!event.target.closest('[data-audio-track]')) manual(); });
  listen(window, 'keydown', event => {
    if (!event.defaultPrevented && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)
        && !event.target.closest('button, input, textarea, [role="slider"]')) manual();
  });
  signal.addEventListener('abort', stop, { once: true });

  function watch() {
    expected.set(page, page.scrollTop);
    if (panel) expected.set(panel, panel.scrollTop);
  }
  function reveal(node) {
    const nested = panel && panel.scrollHeight > panel.clientHeight + 1 && getComputedStyle(panel).overflowY === 'auto';
    const target = nested ? panel : page;
    const bounds = node.getBoundingClientRect();
    const box = nested && panel.getBoundingClientRect();
    const height = nested ? panel.clientHeight : innerHeight;
    const top = bounds.top - (box ? box.top : 0);
    const moves = [];
    function move(element, distance) {
      const start = element.scrollTop;
      const end = Math.max(0, Math.min(start + distance, element.scrollHeight - element.clientHeight));
      if (Math.abs(end - start) > 1) moves.push({ element, start, end });
    }
    if (box && (box.top < 0 || box.bottom > innerHeight)) move(page, box.top - (innerHeight - height) / 2);
    // Keep several lines of context. No scrolling on every short utterance.
    if (top < height * .08 || top + bounds.height > height * .78) {
      move(target, top - Math.max(height * .1, height * .42 - bounds.height / 2));
    }
    if (!moves.length) return;
    cancelAnimationFrame(frame);
    const begin = performance.now();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    function tick(now) {
      const progress = reduce ? 1 : Math.min(1, Math.max(0, now - begin) / 280);
      for (const { element, start, end } of moves) {
        element.scrollTo({ top: start + (end - start) * (1 - (1 - progress) ** 3), behavior: 'instant' });
        expected.set(element, element.scrollTop);
      }
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    tick(begin);
  }
  return { watch, reveal, stop };
}

export function syncDialogue(host, audio, labels, togglePlayback, signal) {
  const scope = host.closest('.detail-stage-body, .lore-log');
  if (!scope) return null;
  const spans = [...scope.querySelectorAll('[data-voice-cue]')];
  if (!spans.length) return null;
  const cues = spans.map(span => span.dataset.voiceCue.split(',').map(Number));
  const follow = document.createElement('button');
  follow.type = 'button';
  follow.className = 'voice-follow';
  host.querySelector('.voice-transport').append(follow);

  // Keep pause/resume and the return-to-dialogue action within reach when
  // the normal player has scrolled out of the viewport.
  const dock = document.createElement('div');
  dock.className = 'detail-audio voice-dock';
  dock.hidden = true;
  const play = host.querySelector('.voice-play').cloneNode(true);
  const returnToText = follow.cloneNode();
  dock.append(play, returnToText);
  let visible = true, enabled = true, listening = false, timer, current = -1;
  let highlighted = [];
  const reader = followReader(scope.querySelector('.detail-copy'), () => setFollow(false), signal);
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= .5;
    dock.hidden = visible || !listening;
  }, { threshold: .5 });
  observer.observe(host.querySelector('.voice-transport'));
  function setFollow(value) {
    enabled = value;
    for (const button of [follow, returnToText]) {
      button.setAttribute('aria-pressed', String(enabled));
      button.textContent = enabled ? labels.follow : labels.resume;
      button.title = enabled ? labels.stopFollow : labels.resume;
    }
    if (!enabled) reader.stop();
    else if (listening) {
      reader.watch();
      if (current >= 0) reader.reveal(spans[current]);
    }
  }
  setFollow(true);
  for (const button of [follow, returnToText]) {
    button.addEventListener('click', () => setFollow(!enabled), { signal });
  }
  play.addEventListener('click', togglePlayback, { signal });

  function clear() {
    clearTimeout(timer);
    for (const i of highlighted) mark(i, false);
    highlighted = [];
    current = -1;
    listening = false;
    reader.stop();
    dock.remove();
  }
  function mark(i, value) {
    spans[i].classList.toggle('voice-current', value);
    if (value) spans[i].setAttribute('aria-current', 'true');
    else spans[i].removeAttribute('aria-current');
  }
  function refresh() {
    clearTimeout(timer);
    if (!listening || signal.aborted) return;
    if (audio.ended || audio.error) return clear();
    dock.dataset.playing = String(!audio.paused);
    play.setAttribute('aria-label', audio.paused ? labels.play : labels.pause);
    const ms = audio.currentTime * 1000;
    const pos = positionAt(cues, ms, audio.lang);
    for (const i of highlighted) if (!pos.active.includes(i)) mark(i, false);
    for (const i of pos.active) if (!highlighted.includes(i)) mark(i, true);
    highlighted = pos.active;
    if (enabled && pos.current >= 0 && current !== pos.current && !audio.paused) {
      reader.reveal(spans[pos.current]);
    }
    current = pos.current;
    if (!audio.paused && audio.playbackRate > 0 && Number.isFinite(pos.boundary)) {
      timer = setTimeout(refresh, Math.max(25, (pos.boundary - ms) / audio.playbackRate));
    }
  }
  function activate() {
    if (!listening) {
      listening = true;
      document.body.append(dock);
      dock.hidden = visible;
      if (enabled) reader.watch();
    }
    current = -1;
    refresh();
  }
  signal.addEventListener('abort', () => { observer.disconnect(); clear(); }, { once: true });
  return {
    activate, refresh, clear,
    suspend: () => clearTimeout(timer),
    translate: (ms, lang) => otherVoiceTime(cues, ms, lang),
  };
}
