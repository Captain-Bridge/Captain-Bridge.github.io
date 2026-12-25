const traditional = globalThis.document?.documentElement?.lang === 'zh-Hant';
const voiceKey = traditional ? 'marathon.intros.voice.tw' : 'marathon.intros.voice';
const voiceVersion = new URL(import.meta.url).search;

export function introSource(clip, lang, files) {
  return files ? files[lang][clip] : '/map/atlas/intro/' + (lang === 'en' ? 'en/' : '') + clip + '.m4a' + voiceVersion;
}

// One entry event can queue several recordings. Only the current clip changes
// when switching dubs, leaving its queue, subtitles and search results alone.
export function setupIntroVoice(control, audio, english, { files, changed, failed }) {
  const text = english
    ? { voice: 'Voice', zh: 'Chinese audio', en: 'English audio' }
    : { voice: '语音', zh: '中文语音', en: '英文语音' };
  control.setAttribute('role', 'group');
  control.setAttribute('aria-label', text.voice);
  control.innerHTML = `<span aria-hidden="true">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M1 6v4M4.5 2v12M8 0v16M11.5 3v10M15 6v4"/>
      </svg>${text.voice}</span>
    <button type="button" data-voice="zh" aria-label="${text.zh}" title="${text.zh}">${english ? 'ZH' : '中文'}</button>
    <button type="button" data-voice="en" aria-label="${text.en}" title="${text.en}">EN</button>`;
  const buttons = control.querySelectorAll('[data-voice]');
  let loaded = null, pending = null, localURL = null;
  audio.preload = 'none';

  function url(clip) {
    return introSource(clip, audio.lang, files);
  }
  function release() {
    if (localURL) URL.revokeObjectURL(localURL);
    localURL = null;
  }
  function stop() {
    pending = loaded = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.preload = 'none';
    audio.load();
    release();
  }
  function play(clip) {
    if (loaded !== clip || audio.error) {
      release();
      pending = null;
      loaded = clip;
      audio.src = url(clip);
    }
    const lang = audio.lang;
    audio.play().catch(error => {
      if (loaded === clip && audio.lang === lang && error.name !== 'AbortError') failed();
    });
  }
  function select(lang) {
    if (lang === audio.lang) return;
    audio.lang = lang;
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.voice === lang));
    changed?.(lang);
    if (!loaded) return;
    if (audio.ended) {
      stop();
      return;
    }
    // Preserve the fraction within this line through rapid language changes.
    // A paused player needs metadata but must not begin playing on its own.
    release();
    replaceSource(url(loaded));
  }
  function replaceSource(src) {
    const resume = !audio.paused;
    if (pending == null && audio.duration > 0) pending = audio.currentTime / audio.duration;
    audio.pause();
    audio.preload = 'metadata';
    audio.src = src;
    if (resume) play(loaded);
  }
  audio.addEventListener('loadedmetadata', async () => {
    // Some static servers return a full 200 response to a Range request.
    // Chromium then reports a zero-length seekable range even after buffering.
    // Only materialize the current short recording on those servers.
    const src = audio.currentSrc;
    if (!files && !localURL && audio.seekable.length && audio.seekable.end(0) === 0 && audio.duration > 0) {
      try {
        const response = await fetch(src);
        const blob = response.ok && await response.blob();
        if (src !== audio.src || audio.ended) return;
        if (blob && !localURL) {
          localURL = URL.createObjectURL(blob);
          replaceSource(localURL);
          return;
        }
      } catch { /* Keep the original stream playable when seeking is unavailable. */ }
      if (src !== audio.src) return;
    }
    if (pending != null && Number.isFinite(audio.duration)) audio.currentTime = pending * audio.duration;
    pending = null;
  });
  function restore() {
    let lang = traditional ? 'en' : 'zh';
    try {
      const saved = localStorage.getItem(voiceKey);
      if (saved === 'zh' || saved === 'en') lang = saved;
    }
    catch { if (audio.lang) return; }
    select(lang);
  }
  for (const button of buttons) button.onclick = () => {
    const lang = button.dataset.voice;
    try { localStorage.setItem(voiceKey, lang); } catch { /* File URLs may disable storage. */ }
    select(lang);
  };
  restore();
  window.addEventListener('pageshow', event => { if (event.persisted) restore(); });
  return { play, stop, url, get clip() { return loaded; } };
}
