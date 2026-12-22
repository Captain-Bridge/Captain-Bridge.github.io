// Lay out just the selected document at a consistent width. Using the browser
// for line breaking preserves CJK punctuation, dialogue breaks and inline styles.
function makeSheet(stage, info) {
  const sheet = document.createElement('div');
  sheet.className = 'lore-sheet' + (info.log ? ' is-log' : '');
  sheet.setAttribute('aria-hidden', 'true');
  sheet.inert = true;
  const add = (parent, name, text = '') => {
    const el = document.createElement('div');
    el.className = name;
    el.textContent = text;
    parent.append(el);
    return el;
  };
  const top = add(sheet, 'ls-top');
  add(top, 'ls-brand', 'MARATHON');
  const count = info.sequence?.map(n => String(n).padStart(2, '0')).join(' / ');
  add(top, 'ls-code', (info.log ? 'CODEX  //  LOG' : 'CODEX  //  DATA') + (count ? '    ' + count : ''));
  const head = add(sheet, 'ls-head');
  const caption = add(head, 'ls-caption');
  add(caption, 'ls-path', info.path.join('  /  '));
  add(caption, 'ls-title', info.title);
  const tags = Array.from(stage.querySelectorAll('.meta-chip'), el => el.textContent.trim())
    .filter(tag => !info.path.includes(tag));
  if (tags.length) add(caption, 'ls-tags', tags.join('   ·   '));
  const artwork = add(head, 'ls-art');
  for (const src of [info.image, info.banner].filter(Boolean)) {
    const image = new Image();
    image.src = src;
    artwork.append(image);
  }
  const body = add(sheet, 'ls-body');
  const copy = stage.querySelector('.detail-copy').cloneNode(true);
  copy.querySelectorAll('.meta-list').forEach(el => el.remove());
  for (const list of copy.querySelectorAll('ol, ul')) {
    Array.from(list.children).forEach((el, i) => el.prepend(list.tagName === 'OL' ? (i + 1) + '. ' : '• '));
  }
  copy.querySelectorAll('[data-voice-cue]').forEach(el => el.replaceWith(...el.childNodes));
  // A few logs draw figures with widely spaced ASCII characters across paragraphs.
  // Give all rows the same character width so the drawing stays aligned.
  const drawing = Array.from(copy.querySelectorAll('p, pre')).filter(el =>
    /^[\x20-\x7e\n]+$/.test(el.textContent) && / {12}/.test(el.textContent));
  const columns = Math.max(1, ...drawing.flatMap(el => el.textContent.split('\n').map(line => line.length)));
  for (const line of drawing) {
    line.classList.add('ls-drawing');
    line.style.fontSize = Math.min(16, 960 / columns) + 'px';
  }
  const title = copy.querySelector('.markdown-body > h1:first-child');
  if (title?.textContent.trim() === info.title) title.remove();
  body.append(...copy.childNodes);
  const bottom = add(sheet, 'ls-bottom');
  add(bottom, 'ls-host', 'MARATHON.UESC.TOP');
  add(bottom, 'ls-end', 'END  //  ' + (info.log ? 'LOG' : 'DATA'));
  document.body.append(sheet);
  return sheet;
}

// DOM ranges give the actual positions of wrapped text. Paint runs instead
// of individual glyphs to preserve kerning and avoid splitting a surrogate.
function drawText(ctx, sheet, origin) {
  const walker = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.data.trim()) continue;
    const style = getComputedStyle(node.parentElement);
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    ctx.fillStyle = style.color;
    let first, last, offset = 0, run = '';
    function flush() {
      if (!first) return;
      if (run.trim()) ctx.fillText(run, first.left - origin.left, first.top - origin.top + first.height / 2,
        Math.max(1, last.right - first.left + 0.5));
      first = null;
      run = '';
    }
    for (const char of node.data) {
      range.setStart(node, offset);
      offset += char.length;
      range.setEnd(node, offset);
      const rect = range.getBoundingClientRect();
      if (first && Math.abs(first.top - rect.top) > 1) flush();
      if (!rect.width || !rect.height || char === '\n') continue;
      if (!first) first = rect;
      last = rect;
      run += char === '\t' ? '    ' : char;
    }
    flush();
  }
}

async function renderImage(sheet) {
  const log = sheet.classList.contains('is-log');
  const canvas = document.createElement('canvas');
  try {
    await Promise.all([document.fonts.ready, ...Array.from(sheet.querySelectorAll('img'), async image => {
      try { await image.decode(); } catch { image.remove(); }
    })]);
    const origin = sheet.getBoundingClientRect();
    const { width, height } = origin;
    // Bound peak canvas memory on phones even for the longest transcripts.
    const scale = Math.min(1080 / width, 12000 / height, Math.sqrt(10_000_000 / (width * height)));
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.scale(scale, scale);
    ctx.textBaseline = 'middle';
    function rect(node) {
      const r = node.getBoundingClientRect();
      return { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
    }
    function fill(color, x, y, w, h) {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    }
    const body = rect(sheet.querySelector('.ls-body'));
    const header = ctx.createLinearGradient(0, 0, width, body.y);
    header.addColorStop(0, '#0c0b21');
    header.addColorStop(0.65, '#1b1643');
    header.addColorStop(1, '#3a1ca0');
    fill('#0b0a1c', 0, 0, width + 1, height + 1);
    fill(header, 0, 0, width, body.y);
    fill('#c8ff00', 0, 0, width, rect(sheet.firstElementChild).h);
    fill(log ? '#091510' : '#15122a', 0, body.y, width, body.h);
    fill(log ? '#35ffc9' : '#5aefff', 0, body.y, width, 2);
    for (const el of sheet.querySelectorAll('[data-panel]')) {
      const { x, y, w, h } = rect(el);
      const style = getComputedStyle(el);
      fill(style.backgroundColor, x, y, w, h);
      if (el.hasAttribute('data-accent')) fill(style.getPropertyValue('--accent').trim(), x, y, 4, h);
    }
    for (const el of sheet.querySelectorAll('hr, blockquote')) {
      const { x, y, w, h } = rect(el);
      if (el.tagName === 'HR') fill(log ? '#246941' : '#48436a', x, y, w, 1);
      else fill('#5aefff', x, y, 3, h);
    }
    for (const image of sheet.querySelectorAll('img')) {
      const { x, y, w, h } = rect(image);
      const cover = getComputedStyle(image).objectFit === 'cover';
      const fit = (cover ? Math.max : Math.min)(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * fit, ih = image.naturalHeight * fit;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.drawImage(image, x + (w - iw) / 2, y + (cover ? 0 : (h - ih) / 2), iw, ih);
      ctx.restore();
    }
    for (let x = 0; x < 102; x += 6) fill('#ff65c9', width / 2 - 51 + x, height - 36, x % 4 ? 2 : 4, 15);
    drawText(ctx, sheet, origin);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG export failed')), 'image/png');
    });
  } finally {
    sheet.remove();
    canvas.width = canvas.height = 0;
  }
}

export function openLoreShare(stage, info) {
  return openImageShare(info.title, () => makeSheet(stage, info));
}

export async function openImageShare(title, createSheet, language = document.documentElement.lang) {
  const t = (zh, english, tw = zh) => language.startsWith('en') ? english : language === 'tw' ? tw : zh;
  const dialog = document.createElement('dialog');
  dialog.className = 'lore-export';
  dialog.setAttribute('aria-labelledby', 'lore-export-title');
  dialog.innerHTML = `<div class="le-heading"><strong id="lore-export-title">${t('分享图片', 'Share image', '分享圖片')}</strong>
    <button type="button" autofocus aria-label="${t('关闭', 'Close', '關閉')}">×</button></div>
    <div class="le-preview" tabindex="0"></div>
    <div class="le-status" role="status">${t('正在生成长图…', 'Rendering image…', '正在產生圖片…')}</div>
    <div class="le-actions" hidden>
      <button type="button" data-share hidden>${t('系统分享', 'Share', '系統分享')}</button>
      <button type="button" data-copy hidden>${t('复制图片', 'Copy image', '複製圖片')}</button>
      <a download>${t('保存图片', 'Save image', '儲存圖片')}</a>
    </div>`;
  const status = dialog.querySelector('[role=status]');
  let url;
  const close = () => dialog.close();
  dialog.querySelector('.le-heading button').onclick = close;
  dialog.onclick = event => { if (event.target === dialog) close(); };
  window.addEventListener('hashchange', close);
  dialog.onclose = () => {
    window.removeEventListener('hashchange', close);
    if (url) URL.revokeObjectURL(url);
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
  try {
    const blob = await renderImage(createSheet());
    if (!dialog.open) return;
    const image = new Image();
    image.alt = title;
    image.src = url = URL.createObjectURL(blob);
    dialog.querySelector('.le-preview').append(image);
    const save = dialog.querySelector('a');
    save.href = url;
    save.download = title.replace(/[\\/:*?"<>|]/g, '_') + '.png';
    dialog.querySelector('.le-actions').hidden = false;
    status.textContent = matchMedia('(pointer: coarse)').matches
      ? t('也可长按图片保存或分享', 'Touch and hold the image to save or share', '也可長按圖片儲存或分享') : '';
    const copy = dialog.querySelector('[data-copy]');
    if (navigator.clipboard?.write && window.ClipboardItem) {
      copy.hidden = false;
      copy.onclick = async () => {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          status.textContent = t('图片已复制', 'Image copied', '圖片已複製');
        } catch {
          status.textContent = t('未能复制，请保存图片。', 'Could not copy. Save the image instead.', '無法複製，請儲存圖片。');
        }
      };
    }
    const native = dialog.querySelector('[data-share]');
    if (navigator.share && navigator.canShare) {
      const files = [new File([blob], save.download, { type: blob.type })];
      if (navigator.canShare({ files })) {
        native.hidden = false;
        native.onclick = async () => {
          try { await navigator.share({ files, title }); }
          catch (error) {
            if (error.name !== 'AbortError') status.textContent = t('未能分享，请保存图片。', 'Could not share. Save the image instead.', '無法分享，請儲存圖片。');
          }
        };
      }
    }
  } catch {
    status.textContent = t('长图生成失败，请关闭后重试。', 'Could not render the image. Close and try again.', '圖片產生失敗，請關閉後重試。');
  }
}
