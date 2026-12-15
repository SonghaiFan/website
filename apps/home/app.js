const stage = document.querySelector('#stage');
const conversation = document.querySelector('#conversation');
const opening = document.querySelector('.opening');
const form = document.querySelector('#composer');
const input = document.querySelector('#message');
const resetButton = document.querySelector('#reset');
const startButton = document.querySelector('#start-conversation');
const emailButton = document.querySelector('#start-email');
const chooseSonghai = document.querySelector('#choose-songhai');
const letterDialog = document.querySelector('#letter');
const letterForm = document.querySelector('#letter-form');
const letterMessage = document.querySelector('#letter-message');
const letterStatus = document.querySelector('#letter-status');
const letterSend = letterForm.querySelector('.letter-send');
let letterNote = letterStatus.textContent;
const emailName = document.querySelector('#email-name');
const emailAddress = document.querySelector('#email-address');
const emailWebsite = document.querySelector('#email-website');
const composerStatus = document.querySelector('#composer-status');
const sendButton = form.querySelector('.send-button');
const suggestionButtons = document.querySelectorAll('.suggestions button');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const introVideo = document.querySelector('.opening-video');
const cvUrl = '/assets/Songhai_Fan_Resume_2026.pdf';
const blogOrigin = document.querySelector('meta[name="songhai-blog-origin"]')?.content || 'https://blog.songhai.site';
const blogUrl = (url) => url.replace(/^https:\/\/blog\.songhai\.site(?=\/|$)/, blogOrigin);

const chatUrl = 'https://api.songhai.site/chat';
const contactUrl = 'https://api.songhai.site/contact';
const maxAiHistoryMessages = 20;
let aiHistory = [];
let pending = false;
let activeRequest;
let letterSending = false;
let language = 'en';
const languageToggle = document.querySelector('#language-toggle');
const localReplies = new Map();
const translatedNodes = [...document.querySelectorAll('[data-zh]')].map((node) => [node, node.innerHTML]);
const translatedAttributes = ['aria-label', 'placeholder', 'prompt'].flatMap((attribute) =>
  [...document.querySelectorAll(`[data-zh-${attribute}]`)].map((node) => [node, attribute === 'prompt' ? 'data-prompt' : attribute, node.getAttribute(attribute === 'prompt' ? 'data-prompt' : attribute), node.getAttribute(`data-zh-${attribute}`)]));
const uiText = (english, chinese) => language === 'zh' ? chinese : english;

function applyLanguage(next, remember = false) {
  if (remember) finishIntro();
  language = next === 'zh' ? 'zh' : 'en';
  const chinese = language === 'zh';
  document.documentElement.lang = chinese ? 'zh-CN' : 'en';
  document.dispatchEvent(new CustomEvent('songhai:language'));
  document.title = chinese ? '范松海 · 聊聊作品与想法' : 'Songhai Fan · A conversation';
  // These fragments are trusted static markup from index.html, never user input.
  translatedNodes.forEach(([node, english]) => { node.innerHTML = chinese ? node.dataset.zh : english; });
  translatedAttributes.forEach(([node, attribute, english, zh]) => node.setAttribute(attribute, chinese ? zh : english));
  document.querySelector('.journal-link').href = chinese ? `${blogOrigin}/zh/` : `${blogOrigin}/`;
  document.querySelector('.wordmark').href = chinese ? '/?lang=zh' : '/?lang=en';
  languageToggle.lang = chinese ? 'en' : 'zh-CN';
  languageToggle.setAttribute('aria-label', chinese ? 'Switch to English' : '切换到中文');
  document.querySelectorAll('.site-header [title]').forEach(node => {
    node.title = node.getAttribute('aria-label');
  });
  letterNote = uiText('Your email address is used only so I can reply.', '你的邮箱只用于回复这封信。');
  if (!letterSending && !letterStatus.classList.contains('is-error')) letterStatus.textContent = letterNote;
  letterSend.textContent = letterSending ? uiText('Posting…', '正在寄出…') : uiText('Post letter', '寄出');
  document.querySelectorAll('.assistant-label').forEach((node) => { node.textContent = uiText('f · AI FRIEND', 'f · AI 朋友'); });
  setBusy(form.dataset.busy || false);
  for (const [container, topic] of localReplies) {
    const body = el('div', 'localized-reply');
    container.replaceChildren(body);
    localRenderers[topic](body, chinese, true);
  }
  if (remember) {
    try { localStorage.setItem('frank-language', language); } catch {}
    const url = new URL(location.href);
    url.searchParams.set('lang', language);
    history.replaceState(null, '', url);
  }
}


function playIntroVideo() {
  if (!introVideo || reduceMotion.matches || stage.classList.contains('has-conversation')) return;
  introVideo.closest('.opening-media')?.classList.remove('is-hidden');
  if (introVideo.ended) introVideo.currentTime = 0;
  introVideo.play().catch(stopIntroVideo);
}

// Pausing alone leaves a frozen frame on screen, so stopping always hides it too.
function stopIntroVideo() {
  if (!introVideo) return;
  introVideo.pause();
  introVideo.closest('.opening-media')?.classList.remove('is-playing');
  introVideo.closest('.opening-media')?.classList.add('is-hidden');
}

let introTimer;
function finishIntro() {
  clearTimeout(introTimer);
  document.documentElement.classList.remove('intro-active');
  stopIntroVideo();
}

function startFirstIntro(replay = false) {
  let seen = false;
  try { seen = localStorage.getItem('frank-intro-seen') === '1'; } catch {}
  if ((!replay && seen) || reduceMotion.matches) return;
  finishIntro();
  if (introVideo) introVideo.currentTime = 0;
  // Commit the cleared animation state before replaying the introduction.
  void opening.offsetWidth;
  try { localStorage.setItem('frank-intro-seen', '1'); } catch {}
  document.documentElement.classList.add('intro-active');
  introTimer = setTimeout(playIntroVideo, 120);
}
introVideo?.addEventListener('playing', () => {
  introVideo.closest('.opening-media')?.classList.add('is-playing');
});
introVideo?.addEventListener('ended', finishIntro);
reduceMotion.addEventListener('change', (event) => { if (event.matches) finishIntro(); });

// ── Pretext-style flowing Pool of Text & Variable Typographic Portrait ──
// Two-phase DOM-free text layout inspired by Cheng Lou's Pretext & Danqi's Pool of Text:
// 1. prepare(): segment Songhai's real bilingual prose via Intl.Segmenter and measure
//    every word + glyph width once on an offscreen canvas (zero DOM reflow).
// 2. layout(): subtract tight ink bounds of the page's real typography & controls on
//    each row, then flow complete words continuously into the open horizontal spans
//    so the background text wraps organically around every headline, sentence, and pill.
// 3. render(): modulate each character's weight & ink tone from the bottom-right video
//    or portrait luminance, with gentle fluid water-pool ripples under the pointer.
function setupAsciiBackdrop(video) {
  const canvas = document.querySelector('.ascii-backdrop');
  const media = video?.closest('.opening-media');
  const portrait = media?.querySelector('.opening-portrait');
  if (!canvas || !media) return;

  const ctx = canvas.getContext('2d');
  const sample = document.createElement('canvas');
  const sctx = sample.getContext('2d', { willReadFrequently: true });
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');

  const POOL_TEXT = {
    en:
      'Songhai Fan is an AI product researcher and prototyper. He turns complex information into things people can explore. ' +
      'Between language, interface, and code, he builds quiet tools for thinking and play — Frankie Cards, Blue Dictionary, Frankie One, notes, essays, and visual experiments. ' +
      'Ask f anything about his projects, CV, or writing, or write him a letter directly. ',
    zh:
      '范松海是一名 AI 产品研究者与原型开发者，喜欢把复杂的信息变成可以探索的界面。' +
      '在语言、设计与代码之间，他持续搭建安静而有温度的工具与实验——Frankie Cards、蓝色词典、Frankie One、随笔、项目与对话。' +
      '你可以直接向 f 提问他的作品、简历与文章，或者给他写一封信。',
  };

  const serifFamily = 'Georgia, "Songti SC", "STSong", "Noto Serif SC", "PingFang SC", serif';
  const fontSize = 11.5;
  const lineH = 13.5;

  // Tonal & weight bands: light ambient paper text -> deepest ink portrait text
  const bgFonts = [
    `400 ${fontSize}px ${serifFamily}`,
    `italic 400 ${fontSize}px ${serifFamily}`,
  ];
  const bgColors = ['#dfdbd2', '#d3cec3'];

  const fgFonts = [
    `400 ${fontSize}px ${serifFamily}`,
    `500 ${fontSize}px ${serifFamily}`,
    `600 ${fontSize}px ${serifFamily}`,
    `700 ${fontSize}px ${serifFamily}`,
    `900 ${fontSize}px ${serifFamily}`,
  ];
  const fgColors = ['#a6a096', '#726c64', '#48443f', '#2c2a27', '#1b1a18'];

  let vw = 0;
  let vh = 0;
  let scale = 1;
  let mediaRect = { left: 0, top: 0, width: 0, height: 0 };

  // Portrait luminance grid (high enough resolution to resolve glasses, eyes, fingers)
  const sampleCell = 6;
  let sCols = 0;
  let sRows = 0;
  let staticDark = new Float32Array(0);
  let videoDark = new Float32Array(0);
  let smoothDark = new Float32Array(0);
  let staticReady = false;

  // Phase 1 prepared word segments (cached per language)
  let preparedLang = '';
  let segments = [];

  // Phase 2 laid-out tokens across the full viewport
  let tokens = [];

  // A persistent damped wave field. Heights and velocities survive every
  // pointer pass and chat turn. One ghost cell surrounds it.
  const cell = 10;
  const step = 1000 / 60;
  let cols, rows, height, velocity, pressure, nextPressure, pendingWake;
  let lastStep = 0;
  let lastPointer;
  let rafId = 0;
  let chatting = stage.classList.contains('has-conversation');
  let trackUntil = 0;
  let surfaces = [];

  // Sample the animated DOM in viewport coordinates, including scroll. Only
  // changes in displaced volume excite waves. A resting edge still bends ink.
  const readSurfaces = () => {
    const selector = chatting
      ? '.user-line span, .assistant-avatar, .assistant-label, .assistant-copy, .assistant-small, .email-receipt > *, ' +
        '.project-tile, .project-list-item, .project-pagination, .about-card > *, .cv-card, .cv-actions > *, ' +
        '.reply-choices button, .post-item, .post-loading, .post-more a, .source-card, .source-label, ' +
        '.composer-meta span, #composer-status'
      : '.invite-pill';
    surfaces = [];
    document.querySelectorAll(selector + ', .goo-bar, .goo-send, .speaker-switch, .suggestions button').forEach(node => {
      const rect = node.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom < -30 || rect.top > vh + 30) return;
      const style = getComputedStyle(node);
      const parent = node.closest('.assistant-identity, .about-card, .opening-invitation, .composer-dock');
      const opacity = Number(style.opacity) * (parent ? Number(getComputedStyle(parent).opacity) : 1);
      if (!opacity || style.visibility === 'hidden') return;
      const radius = Math.min(rect.height / 2, rect.width / 2, parseFloat(style.borderTopLeftRadius) || 6);
      surfaces.push({ rect, radius, opacity });
    });
    const next = nextPressure.fill(0);
    for (const { rect, radius, opacity } of surfaces) {
      const hw = rect.width / 2, hh = rect.height / 2;
      for (let y = Math.max(0, Math.floor((rect.top - 20) / cell)); y <= Math.min(rows - 3, (rect.bottom + 20) / cell); y++) {
        const dy = Math.max(0, Math.abs(y * cell - rect.top - hh) - hh + radius);
        for (let x = Math.max(0, Math.floor((rect.left - 20) / cell)); x <= Math.min(cols - 3, (rect.right + 20) / cell); x++) {
          const dx = Math.max(0, Math.abs(x * cell - rect.left - hw) - hw + radius);
          const distance = Math.sqrt(dx * dx + dy * dy) - radius;
          const i = (y + 1) * cols + x + 1;
          next[i] = Math.max(next[i], opacity * Math.min(1, (18 - distance) / 24));
        }
      }
    }
    if (lastStep && !reduceMotion.matches) {
      for (let i = 0; i < next.length; i++) pendingWake[i] += (next[i] - pressure[i]) * 6.5;
    }
    nextPressure = pressure;
    pressure = next;
  };

  const advanceWater = now => {
    // Fixed time steps keep propagation speed independent of refresh rate.
    if (now - lastStep > 100) lastStep = now - step;
    let moving = true;
    while (now - lastStep >= step) {
      lastStep += step;
      moving = false;
      for (let y = 1; y < rows - 1; y++) {
        for (let i = y * cols + 1; i < (y + 1) * cols - 1; i++) {
          const lap = height[i - 1] + height[i + 1] + height[i - cols] + height[i + cols] - 4 * height[i];
          velocity[i] = (velocity[i] + 0.12 * lap) * 0.941;
          if (Math.abs(velocity[i]) > 0.012 || Math.abs(lap) > 0.04) moving = true;
        }
      }
      // Keep UI contours exact, but release their wake gradually over ~100 ms.
      for (let i = 0; i < height.length; i++) {
        const wake = pendingWake[i] * 0.16;
        pendingWake[i] -= wake;
        height[i] += velocity[i] + wake;
        if (Math.abs(wake) > 0.001) moving = true;
      }
    }
    return moving;
  };

  // Phase 1: Pretext-style prepare() — segment and measure widths once per language.
  // Chinese breaks naturally at single-character granularity (plus Latin words kept
  // intact) so lines wrap flush right up to tight contours with zero ragged gaps.
  const preparePool = (langCode) => {
    if (preparedLang === langCode && segments.length) return;
    preparedLang = langCode;
    const text = langCode === 'zh' ? POOL_TEXT.zh : POOL_TEXT.en;
    const isZh = langCode === 'zh';
    // Measure with medium-bold weight so bold portrait characters never crowd each other
    mctx.font = `600 ${fontSize}px ${serifFamily}`;

    const out = [];
    const pushUnit = (s) => {
      if (!s) return;
      const isSpace = /^\s+$/.test(s);
      const chars = [...s];
      const charWidths = chars.map((ch) => mctx.measureText(ch).width);
      const width = charWidths.reduce((a, b) => a + b, 0);
      out.push({ text: s, isSpace, width, chars, charWidths });
    };

    if (isZh) {
      // Keep Latin/number tokens intact (e.g. "Frankie", "AI"), split CJK per character
      const tokensZh = text.match(/[A-Za-z0-9]+|\s+|[^\sA-Za-z0-9]/g) || [];
      for (const s of tokensZh) pushUnit(s);
    } else if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      const seg = new Intl.Segmenter('en', { granularity: 'word' });
      for (const part of seg.segment(text)) pushUnit(part.segment);
    } else {
      for (const s of text.split(/(\s+)/)) pushUnit(s);
    }
    segments = out;
  };

  // Offscreen glyph-silhouette canvas for pixel-true contour wrapping around #greeting
  const glyphCanvas = document.createElement('canvas');
  const gctx = glyphCanvas.getContext('2d', { willReadFrequently: true });

  // Build exact per-row horizontal blocked intervals from:
  // 1. Pixel-true glyph silhouettes of the big #greeting headline (hugs real letter
  //    strokes, e.g. flows above the period 。 / lowercase x-height & tight to stems!)
  // 2. Tight ink boxes for body text lines (.opening-intro, .invite-lead, meta)
  // 3. True circular-chord curves for rounded pills and the composer bar
  const collectObstacles = () => {
    const boxes = [];
    const silhouette = { active: false, left: 0, top: 0, width: 0, height: 0, data: null };
    if (chatting) return { boxes, silhouette };

    // 1. Rasterize #greeting spans into a crisp 1:1 alpha bitmap for pixel-true contours
    const greeting = document.querySelector('#greeting');
    if (greeting) {
      const gRect = greeting.getBoundingClientRect();
      if (gRect.width > 2 && gRect.height > 2) {
        const pad = 12;
        const left = Math.max(0, Math.floor(gRect.left - pad));
        const top = Math.max(0, Math.floor(gRect.top - pad));
        const width = Math.min(vw - left, Math.ceil(gRect.width + pad * 2));
        const height = Math.min(vh - top, Math.ceil(gRect.height + pad * 2));
        if (width > 2 && height > 2) {
          glyphCanvas.width = width;
          glyphCanvas.height = height;
          gctx.clearRect(0, 0, width, height);
          gctx.textBaseline = 'alphabetic';
          gctx.fillStyle = '#000';

          greeting.querySelectorAll(':scope > span').forEach((span) => {
            const text = span.textContent || '';
            if (!text.trim()) return;
            const sr = span.getBoundingClientRect();
            const cs = getComputedStyle(span);
            const fs = parseFloat(cs.fontSize) || 64;
            gctx.font = `${cs.fontWeight} ${fs}px ${cs.fontFamily}`;
            if ('letterSpacing' in gctx) gctx.letterSpacing = cs.letterSpacing;
            const metrics = gctx.measureText(text);
            const ascent = metrics.actualBoundingBoxAscent || fs * 0.78;
            const descent = metrics.actualBoundingBoxDescent || fs * 0.16;
            const baselineY = sr.top - top + (sr.height + ascent - descent) / 2;
            gctx.fillText(text, sr.left - left, baselineY);
          });

          silhouette.active = true;
          silhouette.left = left;
          silhouette.top = top;
          silhouette.width = width;
          silhouette.height = height;
          silhouette.data = gctx.getImageData(0, 0, width, height).data;
        }
      }
    }

    // 2. Tight per-line ink bounds for body text (.opening-intro, .invite-lead, meta)
    const range = document.createRange();
    const textContainers = document.querySelectorAll(
      '.opening-intro, .invite-lead, .invite-or, .composer-meta span'
    );
    textContainers.forEach((node) => {
      const cs = getComputedStyle(node);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      const fs = parseFloat(cs.fontSize) || 16;
      mctx.font = `${cs.fontWeight} ${fs}px ${cs.fontFamily}`;
      const metrics = mctx.measureText(node.textContent?.trim() || 'Hg');
      const ascent = metrics.actualBoundingBoxAscent || fs * 0.75;
      const descent = metrics.actualBoundingBoxDescent || fs * 0.18;
      const inkH = ascent + descent;

      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      let tn;
      while ((tn = walker.nextNode())) {
        if (!tn.nodeValue || !tn.nodeValue.trim()) continue;
        range.selectNodeContents(tn);
        for (const rect of range.getClientRects()) {
          if (rect.width < 1 || rect.height < 1) continue;
          const extra = Math.max(0, rect.height - inkH);
          boxes.push({
            left: rect.left - 5,
            right: rect.right + 5,
            top: rect.top + extra * 0.45 - 2,
            bottom: rect.bottom - extra * 0.45 + 2,
            radius: 3,
          });
        }
      }
    });

    // 3. Rounded UI components (header, invitation pills, quick chips, composer bar)
    const controls = document.querySelectorAll(
      '.site-header, .opening-invitation .invite-pill, .suggestions button, #composer'
    );
    controls.forEach((node) => {
      const rect = node.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      const isHeader = node.classList.contains('site-header');
      const radius = isHeader ? 0 : Math.min(rect.height / 2, 28);
      boxes.push({
        left: isHeader ? 0 : rect.left - 5,
        right: isHeader ? vw : rect.right + 5,
        top: isHeader ? 0 : rect.top - 3,
        bottom: isHeader ? rect.bottom + 1 : rect.bottom + 3,
        radius,
      });
    });

    return { boxes, silhouette };
  };

  // Scan the rasterized #greeting silhouette over [y, y + lineH] and return tight
  // horizontal blocked intervals hugging the real glyph strokes (padX = 5px, padY = 3px)
  const silhouetteIntervalsForRow = (y, sil) => {
    if (!sil.active || !sil.data) return [];
    const padY = 4;
    const padX = 6;
    const rowTop = Math.floor(y - padY - sil.top);
    const rowBot = Math.ceil(y + lineH + padY - sil.top);
    if (rowBot <= 0 || rowTop >= sil.height) return [];

    const y0 = Math.max(0, rowTop);
    const y1 = Math.min(sil.height, rowBot);
    const w = sil.width;
    const data = sil.data;

    const runs = [];
    let inRun = false;
    let runStart = 0;

    for (let x = 0; x < w; x += 1) {
      let hit = false;
      for (let yy = y0; yy < y1; yy += 1) {
        if (data[(yy * w + x) * 4 + 3] > 28) {
          hit = true;
          break;
        }
      }
      if (hit && !inRun) {
        inRun = true;
        runStart = x;
      } else if (!hit && inRun) {
        inRun = false;
        runs.push([sil.left + runStart - padX, sil.left + x + padX]);
      }
    }
    if (inRun) {
      runs.push([sil.left + runStart - padX, sil.left + w + padX]);
    }
    if (!runs.length) return [];

    // Bridge tiny intra-word / inter-letter gaps (< 42px) so background text wraps
    // cleanly AROUND words rather than trapping stray letters between two strokes,
    // while still hugging outer contours tightly (like above 。 or next to Hi, I'm)!
    const bridged = [runs[0]];
    for (let i = 1; i < runs.length; i += 1) {
      const prev = bridged[bridged.length - 1];
      if (runs[i][0] - prev[1] < 42) {
        prev[1] = Math.max(prev[1], runs[i][1]);
      } else {
        bridged.push(runs[i]);
      }
    }
    return bridged;
  };

  // Subtract obstacle intervals (including exact circular chords for pills & pixel
  // silhouettes for #greeting) from [0, vw] for a horizontal row [y, y + lineH]
  const openSpansForRow = (y, obstacles) => {
    const { boxes, silhouette } = obstacles;
    const blocked = silhouetteIntervalsForRow(y, silhouette);
    const yc = y + lineH * 0.5;

    for (let i = 0; i < boxes.length; i += 1) {
      const b = boxes[i];
      if (b.bottom > y && b.top < y + lineH) {
        let l = b.left;
        let r = b.right;
        if (b.radius > 0) {
          const cy = (b.top + b.bottom) * 0.5;
          const hh = (b.bottom - b.top) * 0.5;
          const rad = Math.min(b.radius, hh);
          const dy = Math.max(0, Math.abs(yc - cy) - (hh - rad));
          if (dy < rad) {
            const inset = rad - Math.sqrt(Math.max(0, rad * rad - dy * dy));
            l += inset;
            r -= inset;
          }
        }
        if (r > l) blocked.push([Math.max(0, l), Math.min(vw, r)]);
      }
    }
    if (!blocked.length) return [[0, vw, false, false]];
    blocked.sort((a, b) => a[0] - b[0]);

    const merged = [blocked[0]];
    for (let i = 1; i < blocked.length; i += 1) {
      const prev = merged[merged.length - 1];
      if (blocked[i][0] <= prev[1] + 4) {
        prev[1] = Math.max(prev[1], blocked[i][1]);
      } else {
        merged.push(blocked[i]);
      }
    }

    const open = [];
    let cursor = 0;
    let leftTouch = false;
    for (const [l, r] of merged) {
      if (l - cursor >= 14) open.push([cursor, l, leftTouch, true]);
      cursor = Math.max(cursor, r);
      leftTouch = true;
    }
    if (vw - cursor >= 14) open.push([cursor, vw, leftTouch, false]);
    return open;
  };

  // Phase 2: Pretext-style layout() — flow complete words into every open row span,
  // with subtle editorial justification when a span hugs an obstacle so there is
  // zero awkward ragged margin next to large typography or rounded pills!
  const layoutPool = () => {
    preparePool(language);
    tokens = [];
    if (!vw || !vh || !segments.length) return;

    const obstacles = collectObstacles();
    const n = segments.length;
    let segIdx = 0;
    let rowIdx = 0;

    for (let y = 2; y < vh; y += lineH) {
      const spans = openSpansForRow(y, obstacles);
      for (const [spanL, spanR, touchesLeft, touchesRight] of spans) {
        const startX = touchesLeft ? spanL : spanL + 2;
        const maxX = touchesRight ? spanR : spanR - 2;
        const spanW = maxX - startX;
        let x = startX;

        while (segments[segIdx].isSpace) segIdx = (segIdx + 1) % n;

        const rowPlaced = [];
        let cursor = startX;
        while (cursor < maxX) {
          const seg = segments[segIdx];
          if (cursor + seg.width > maxX) {
            if (rowPlaced.length === 0) {
              // Advance past an overlong word only if needed, otherwise skip narrow gap
              break;
            }
            break;
          }
          rowPlaced.push({ seg, x: cursor });
          cursor += seg.width;
          segIdx = (segIdx + 1) % n;
        }

        // Trim any trailing space token in the span
        while (rowPlaced.length && rowPlaced[rowPlaced.length - 1].seg.isSpace) {
          rowPlaced.pop();
        }
        if (!rowPlaced.length) continue;

        // Subtle flush justification when hugging an obstacle on the right:
        // distributes leftover slack gently across tokens (capped so letters never look stretched)
        const last = rowPlaced[rowPlaced.length - 1];
        const usedW = last.x + last.seg.width - startX;
        const slack = Math.max(0, spanW - usedW);
        let extraPerStep = 0;
        let shiftLeft = 0;
        if (touchesRight && slack > 0.5) {
          const steps = rowPlaced.length - 1;
          if (steps >= 2 && slack <= steps * 2.4) {
            extraPerStep = slack / steps;
          } else if (!touchesLeft && slack <= 18) {
            // Short span against left viewport edge hugging an obstacle on its right:
            // nudge flush right so the prose kisses the obstacle's left contour!
            shiftLeft = slack;
          }
        }

        for (let k = 0; k < rowPlaced.length; k += 1) {
          const item = rowPlaced[k];
          const seg = item.seg;
          if (seg.isSpace) continue;
          const tx = item.x + shiftLeft + k * extraPerStep;
          const inMedia =
            tx + seg.width > mediaRect.left &&
            tx < mediaRect.left + mediaRect.width &&
            y + lineH > mediaRect.top &&
            y < mediaRect.top + mediaRect.height;
          const h = Math.sin(rowIdx * 19.19 + (segIdx + k) * 7.13) * 43758.5453;
          const rand = h - Math.floor(h);
          tokens.push({
            x: tx,
            y,
            text: seg.text,
            width: seg.width,
            chars: seg.chars,
            charWidths: seg.charWidths,
            inMedia,
            rand,
            row: rowIdx,
          });
        }
        void x;
      }
      rowIdx += 1;
    }
  };

  const sampleInto = (source, sw, sh, out) => {
    if (!sCols || !sRows || !sw || !sh) return false;
    const boxW = mediaRect.width;
    const boxH = mediaRect.height;
    const fit = Math.min(boxW / sw, boxH / sh);
    const drawW = (sw * fit) / sampleCell;
    const drawH = (sh * fit) / sampleCell;
    sctx.fillStyle = '#fff';
    sctx.fillRect(0, 0, sCols, sRows);
    sctx.drawImage(source, (sCols - drawW) / 2, sRows - drawH, drawW, drawH);
    const data = sctx.getImageData(0, 0, sCols, sRows).data;
    for (let i = 0; i < sCols * sRows; i += 1) {
      const lum = (data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722) / 255;
      out[i] = Math.max(0, (1 - lum - 0.068) / 0.932);
    }
    return true;
  };

  const sampleDarkAt = (px, py) => {
    const gx = Math.floor((px - mediaRect.left) / sampleCell);
    const gy = Math.floor((py - mediaRect.top) / sampleCell);
    if (gx < 0 || gx >= sCols || gy < 0 || gy >= sRows) return 0;
    return smoothDark[gy * sCols + gx] || 0;
  };

  const bakeStatic = () => {
    if (!portrait || !portrait.complete || !portrait.naturalWidth || !sCols || !sRows) return;
    staticDark = new Float32Array(sCols * sRows);
    staticReady = sampleInto(portrait, portrait.naturalWidth, portrait.naturalHeight, staticDark);
    if (staticReady && smoothDark.length === staticDark.length) {
      smoothDark.set(staticDark);
    }
    draw(performance.now(), true);
  };

  const resize = () => {
    vw = window.innerWidth;
    vh = window.innerHeight;
    scale = Math.min(window.devicePixelRatio || 1, 2);
    cols = Math.ceil(vw / cell) + 4;
    rows = Math.ceil(vh / cell) + 4;
    height = new Float32Array(cols * rows);
    velocity = new Float32Array(cols * rows);
    pressure = new Float32Array(cols * rows);
    nextPressure = new Float32Array(cols * rows);
    pendingWake = new Float32Array(cols * rows);
    lastStep = 0;
    readSurfaces();
    canvas.width = Math.round(vw * scale);
    canvas.height = Math.round(vh * scale);

    const r = media.getBoundingClientRect();
    mediaRect = { left: r.left, top: r.top, width: r.width, height: r.height };
    sCols = Math.max(1, Math.ceil(mediaRect.width / sampleCell));
    sRows = Math.max(1, Math.ceil(mediaRect.height / sampleCell));
    sample.width = sCols;
    sample.height = sRows;
    videoDark = new Float32Array(sCols * sRows);
    smoothDark = new Float32Array(sCols * sRows);
    layoutPool();
    bakeStatic();
    start();
  };

  const draw = (now, force = false) => {
    cancelAnimationFrame(rafId);
    rafId = 0;
    const isVideoPlaying = !chatting && !video.paused && !video.ended && video.videoWidth > 0 && !reduceMotion.matches;
    if (force || trackUntil) readSurfaces();
    if (now >= trackUntil) trackUntil = 0;
    const moving = !reduceMotion.matches && advanceWater(now);

    // Update smooth portrait/video luminance buffer
    let settling = false;
    if (isVideoPlaying) {
      sampleInto(video, video.videoWidth, video.videoHeight, videoDark);
    }
    const source = chatting ? null : isVideoPlaying ? videoDark : staticReady ? staticDark : null;
    if (source && smoothDark.length === source.length) {
      const lerp = force || reduceMotion.matches ? 1 : isVideoPlaying ? 0.45 : 0.24;
      for (let i = 0; i < smoothDark.length; i += 1) {
        const diff = source[i] - smoothDark[i];
        if (Math.abs(diff) > 0.008) settling = true;
        smoothDark[i] += diff * lerp;
      }
    }

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, vw, vh);
    ctx.textBaseline = 'top';

    // Batch draw calls by style bucket for silky 60fps rendering
    const bgPlain = [];
    const bgDeeper = [];
    const bgRipple = [];
    const fgBuckets = [[], [], [], [], []];

    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      let dx = 0;
      let dy = 0;
      let crest = 0;

      // Interpolate the slope between grid points so adjacent glyphs travel
      // together. Saturate smoothly even when several wakes meet.
      if (!reduceMotion.matches) {
        const x = (tok.x + tok.width / 2) / cell;
        const y = (tok.y + lineH / 2) / cell;
        const i = (1 + Math.floor(y)) * cols + 1 + Math.floor(x);
        const fx = x % 1, fy = y % 1;
        const a = height[i] + 3 * pressure[i];
        const b = height[i + 1] + 3 * pressure[i + 1];
        const c = height[i + cols] + 3 * pressure[i + cols];
        const d = height[i + cols + 1] + 3 * pressure[i + cols + 1];
        const sx = (a - b) * (1 - fy) + (c - d) * fy;
        const sy = (a - c) * (1 - fx) + (b - d) * fx;
        const gain = 9 / Math.sqrt(16 + sx * sx + sy * sy);
        dx = sx * gain;
        dy = sy * gain;
        crest = Math.min(1, (Math.abs(sx) + Math.abs(sy)) * 0.32);
      }

      if (!tok.inMedia || !source) {
        if (crest > 0.06) {
          bgRipple.push(tok.text, tok.x + dx, tok.y + dy, crest);
        }
        if (tok.rand > 0.62) {
          bgDeeper.push(tok.text, tok.x + dx, tok.y + dy);
        } else {
          bgPlain.push(tok.text, tok.x + dx, tok.y + dy);
        }
        continue;
      }

      // Token overlaps the bottom-right portrait/video region:
      // shade each character individually by exact luminance underneath so the
      // flowing prose seamlessly sculpts your glasses, eyes, hand, and blazer!
      let cx = tok.x;
      for (let c = 0; c < tok.chars.length; c += 1) {
        const ch = tok.chars[c];
        const cw = tok.charWidths[c];
        const dark = sampleDarkAt(cx + cw * 0.5, tok.y + lineH * 0.5);
        const drawX = cx + dx;
        const drawY = tok.y + dy;

        if (dark > 0.04) {
          const shaped = Math.pow(Math.min(1, dark), 0.78);
          const b =
            shaped > 0.74 ? 4 :
            shaped > 0.52 ? 3 :
            shaped > 0.32 ? 2 :
            shaped > 0.15 ? 1 : 0;
          fgBuckets[b].push(ch, drawX, drawY);
        } else {
          if (crest > 0.06) bgRipple.push(ch, drawX, drawY, crest);
          bgPlain.push(ch, drawX, drawY);
        }
        cx += cw;
      }
    }

    // 1. Light ambient flowing words across the warm paper
    ctx.font = bgFonts[0];
    if (bgPlain.length) {
      ctx.fillStyle = bgColors[0];
      for (let i = 0; i < bgPlain.length; i += 3) {
        ctx.fillText(bgPlain[i], bgPlain[i + 1], bgPlain[i + 2]);
      }
    }
    if (bgDeeper.length) {
      ctx.fillStyle = bgColors[1];
      for (let i = 0; i < bgDeeper.length; i += 3) {
        ctx.fillText(bgDeeper[i], bgDeeper[i + 1], bgDeeper[i + 2]);
      }
    }
    if (bgRipple.length) {
      ctx.fillStyle = '#8269ba';
      for (let i = 0; i < bgRipple.length; i += 4) {
        ctx.globalAlpha = 0.54 * bgRipple[i + 3];
        ctx.fillText(bgRipple[i], bgRipple[i + 1], bgRipple[i + 2]);
      }
    }

    ctx.globalAlpha = 1;

    // 2. Variable-weight dark ink words forming the bottom-right portrait & waving video
    for (let b = 0; b < fgBuckets.length; b += 1) {
      const list = fgBuckets[b];
      if (!list.length) continue;
      ctx.font = fgFonts[b];
      ctx.fillStyle = fgColors[b];
      for (let i = 0; i < list.length; i += 3) {
        ctx.fillText(list[i], list[i + 1], list[i + 2]);
      }
    }

    // Keep the underlying words anchored while the UI moves over them.
    // Clearing after displacement also catches glyphs carried into a bubble.
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    for (const { rect, radius, opacity } of surfaces) {
      ctx.globalAlpha = opacity;
      ctx.beginPath();
      ctx.roundRect(rect.left - 4, rect.top - 3, rect.width + 8, rect.height + 6, radius + 3);
      ctx.fill();
    }
    if (chatting) {
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, vw, Math.max(0, document.querySelector('.site-header').getBoundingClientRect().bottom));
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    if (trackUntil || isVideoPlaying || moving || settling) start();
  };

  const start = () => {
    if (!rafId) rafId = requestAnimationFrame(t => draw(t));
  };

  window.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || reduceMotion.matches) return;
    const x = event.clientX, y = event.clientY;
    const prev = lastPointer && event.timeStamp - lastPointer.time < 120 ? lastPointer : { x, y };
    lastPointer = { x, y, time: event.timeStamp };
    const length = Math.hypot(x - prev.x, y - prev.y);
    if (!length) return;
    // Deposit momentum along the path, proportional to distance, not event rate.
    const count = Math.ceil(length / cell);
    for (let k = 1; k <= count; k++) {
      const gx = (prev.x + (x - prev.x) * k / count) / cell + 1;
      const gy = (prev.y + (y - prev.y) * k / count) / cell + 1;
      for (let j = Math.max(1, Math.ceil(gy - 4)); j <= Math.min(rows - 2, gy + 4); j++) {
        for (let i = Math.max(1, Math.ceil(gx - 4)); i <= Math.min(cols - 2, gx + 4); i++) {
          const weight = Math.max(0, 1 - ((i - gx) ** 2 + (j - gy) ** 2) / 16);
          const index = j * cols + i;
          velocity[index] = Math.max(-7.5, velocity[index] - weight * weight * length / count * 0.125);
        }
      }
    }
    start();
  }, { passive: true });
  document.addEventListener('pointerleave', () => { lastPointer = null; });

  // Clicking on the bottom-right typographic portrait replays the live waving video
  window.addEventListener('click', (event) => {
    if (stage.classList.contains('has-conversation') || reduceMotion.matches) return;
    if (event.target.closest('a, button, input, textarea, dialog, form')) return;
    const { clientX: x, clientY: y } = event;
    if (
      x >= mediaRect.left &&
      x <= mediaRect.left + mediaRect.width &&
      y >= mediaRect.top &&
      y <= mediaRect.top + mediaRect.height
    ) {
      video.currentTime = 0;
      playIntroVideo();
      start();
    }
  });

  // Re-prepare & re-flow the entire text pool in the new language immediately on EN <-> ZH toggle
  document.addEventListener('songhai:language', () => {
    requestAnimationFrame(() => {
      layoutPool();
      draw(performance.now(), true);
    });
  });

  portrait?.addEventListener('load', bakeStatic);
  video.addEventListener('play', start);
  video.addEventListener('playing', start);
  video.addEventListener('ended', start);
  window.addEventListener('resize', resize, { passive: true });

  const trackUI = () => {
    trackUntil = performance.now() + (reduceMotion.matches ? 1 : 1000);
    start();
  };
  new MutationObserver(() => {
    chatting = stage.classList.contains('has-conversation');
    layoutPool();
    trackUI();
  }).observe(stage, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(trackUI).observe(conversation, { childList: true, subtree: true });
  const observer = new ResizeObserver(trackUI);
  observer.observe(conversation);
  observer.observe(form);
  form.addEventListener('transitionrun', event => {
    if (event.propertyName === 'right') trackUI();
  });
  conversation.addEventListener('animationstart', event => {
    if (event.animationName !== 'breathe') trackUI();
  });
  document.addEventListener('animationend', event => {
    if (!chatting && event.animationName.startsWith('opening-reveal')) {
      layoutPool();
      trackUI();
    }
  });
  opening.addEventListener('transitionend', event => {
    if (!chatting && event.target === opening && event.propertyName === 'grid-template-rows') {
      layoutPool();
      start();
    }
  });
  window.addEventListener('scroll', trackUI, { passive: true });
  reduceMotion.addEventListener('change', resize);

  if (document.fonts?.ready) {
    document.fonts.ready.then(() => {
      layoutPool();
      draw(performance.now(), true);
    });
  }

  resize();
  start();
}

setupAsciiBackdrop(introVideo);


function rememberAiTurn(message, answer) {
  aiHistory.push(
    { role: 'user', content: message.slice(0, 500) },
    { role: 'assistant', content: answer.slice(0, 800) },
  );
  aiHistory = aiHistory.slice(-maxAiHistoryMessages);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function link(label, href, className = 'assistant-link') {
  href = blogUrl(href);
  const node = el('a', className, label);
  node.href = href;
  if (href.startsWith('https://') || href.endsWith('.pdf')) {
    node.target = '_blank';
    node.rel = 'noopener noreferrer';
  }
  return node;
}

function copy(target, text, className = 'assistant-copy') {
  target.append(el('p', className, text));
}

function classify(message) {
  const text = message.trim().toLowerCase().replace(/[?？。.！!]$/u, '');
  // Quick asks speak about Songhai in the third person, since the visitor is
  // talking to f; the older second-person phrasings still route the same way.
  const whose = "(?:your|his|songhai(?: fan)?['’]?s)";
  if (new RegExp(`^(show me ${whose} (cv|resume)|cv|resume|résumé|给我看看你的简历|看看你的简历|看看他的简历|范松海的简历|给我简历|简历)$`, 'u').test(text)) return 'cv';
  if (/^(tell me about (yourself|him|songhai( fan)?)|who is songhai( fan)?|about|about you|about songhai( fan)?|介绍一下你自己|介绍一下范松海|关于你|关于范松海|你是谁|范松海是谁)$/u.test(text)) return 'about';
  if (new RegExp(`^(show me ${whose} projects|projects|portfolio|看看范松海的项目|范松海的项目|他的项目|你的项目|项目|作品)$`, 'u').test(text)) return 'projects';
  if (new RegExp(`^(show me ${whose} notes|where can i read ${whose} writing|notes|writing|blog|journal|看看范松海的随笔|范松海的随笔|他的随笔|随笔|文章|博客|你的文章|他的文章)$`, 'u').test(text)) return 'notes';
  if (/^(contact|email|联系方式|联系你)$/u.test(text)) return 'contact';
  if (/^(hi|hello|hey|hi f|hello f|你好|您好|嗨|哈喽)$/u.test(text)) return 'greeting';
  return 'ai';
}

function renderProjects(target, projects) {
  const grid = el('div', 'project-grid');
  projects.forEach((project, index) => {
    const card = link('', project.url, 'project-tile');
    card.style.setProperty('--order', String(index));
    card.setAttribute('aria-label', `${project.title} project details`);
    const image = el('img');
    image.src = blogUrl(project.image);
    image.alt = '';
    image.loading = index < 3 ? 'eager' : 'lazy';
    image.width = 1000;
    image.height = 1000;
    card.append(image, el('span', 'tile-title', project.title));
    grid.append(card);
  });
  target.append(grid);
}

function renderCv(target, chinese, assistant = false) {
  copy(target, assistant
    ? (chinese ? '这是范松海的简历。' : "Here is Songhai Fan's CV.")
    : (chinese ? '这是我的简历。' : 'Here is my CV.'));
  // One sheet of paper and a caption: the page preview already says whose CV
  // it is, so there is no frame around it and no header above it.
  const card = el('figure', 'cv-card');
  const previewLink = link('', cvUrl, 'cv-preview-link');
  previewLink.setAttribute('aria-label', chinese ? '打开完整简历 PDF' : 'Open the full CV PDF');
  const preview = el('img', 'cv-preview');
  preview.src = '/assets/cv-preview.png';
  preview.alt = chinese ? '简历 PDF 的第一页预览' : 'Preview of the first page of the CV PDF';
  preview.width = 840;
  preview.height = 1188;
  previewLink.append(preview);
  const caption = el('figcaption', 'cv-caption');
  const title = el('span', 'cv-title', chinese ? '范松海 · 简历' : 'Songhai Fan · CV');
  title.append(el('small', '', 'PDF · 2026'));
  const actions = el('span', 'cv-links');
  const download = link(chinese ? '下载 ↓' : 'Download ↓', cvUrl, 'cv-link');
  download.removeAttribute('target');
  download.setAttribute('download', 'Songhai_Fan_Resume_2026.pdf');
  actions.append(link(chinese ? '打开' : 'Open', cvUrl, 'cv-link'), download);
  caption.append(title, actions);
  card.append(previewLink, caption);
  target.append(card);
}

// A small profile card in the same quiet register as the CV: the portrait
// as a photo, not a banner, and the facts set out as labelled lines.
function renderAbout(target, chinese) {
  copy(target, chinese ? '范松海是一名 AI 产品研究者，也叫 Frank。' : 'Songhai Fan is an AI product researcher. You can call him Frank.');
  const card = el('figure', 'about-card');
  const image = el('img', 'about-photo');
  image.src = '/assets/profile.png';
  image.alt = chinese ? '范松海的照片' : 'Portrait of Songhai Fan';
  image.width = 570;
  image.height = 570;
  const body = el('figcaption', 'about-body');
  const name = el('p', 'about-name', chinese ? '范松海 ' : 'Songhai Fan ');
  name.append(el('span', '', 'Frank'));
  const facts = el('dl', 'about-facts');
  [
    [chinese ? '方向' : 'Focus', chinese ? '人机交互、数据可视化、AI 原型' : 'Human–AI interaction, visualisation, AI prototyping'],
    [chinese ? '学历' : 'Study', chinese ? '莫纳什大学 以人为本计算 博士' : 'PhD, Human-Centred Computing, Monash'],
  ].forEach(([term, detail]) => facts.append(el('dt', '', term), el('dd', '', detail)));
  const links = el('p', 'cv-links about-links');
  const projectsButton = el('button', 'cv-link', chinese ? '看看项目' : 'See projects');
  projectsButton.type = 'button';
  projectsButton.addEventListener('click', () => ask(chinese ? '看看范松海的项目' : 'Show me Songhai’s projects'));
  const notesButton = el('button', 'cv-link', chinese ? '读他的随笔' : 'Read his notes');
  notesButton.type = 'button';
  notesButton.addEventListener('click', () => ask(chinese ? '看看范松海的随笔' : 'Show me Songhai’s notes'));
  links.append(projectsButton, notesButton);
  body.append(
    name,
    el('p', 'about-role', chinese ? 'AI 产品研究者 · 墨尔本' : 'AI product researcher · Melbourne'),
    el('p', 'about-bio', chinese
      ? '他研究以人为本的 AI、数据可视化与交互设计，喜欢把复杂问题变成可以探索的界面。'
      : 'He works across human-centred AI, data visualisation and interaction design, turning complex questions into interfaces people can explore.'),
    facts,
    links,
  );
  card.append(image, body);
  target.append(card);
}

// The latest notes, read from the blog's own public index so new writing
// shows up here as soon as the blog publishes it. The index holds projects
// too, so only entries typed as notes count; undated drafts are left out.
const postsUrl = `${blogOrigin}/api/search-index.json`;
let recentPostsRequest;

function recentPosts() {
  recentPostsRequest ??= fetch(postsUrl)
    .then((response) => {
      if (!response.ok) throw new Error('Journal index unavailable');
      return response.json();
    })
    .then((index) => {
      const notes = (Array.isArray(index.posts) ? index.posts : [])
        .filter((post) => post.type === 'note' && post.date && post.title && post.url && !/^untitled/i.test(post.title))
        .sort((a, b) => new Date(b.date) - new Date(a.date));
      return notes;
    })
    .catch((error) => {
      recentPostsRequest = undefined;
      throw error;
    });
  return recentPostsRequest;
}

// the first line of a post, with the Markdown punctuation taken out
function excerpt(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

function renderNotes(target, chinese) {
  copy(target, chinese ? '这些是范松海最近的中文随笔：' : "These are Songhai's recent English notes:");
  const list = el('ol', 'post-list');
  const loading = el('li', 'post-loading', chinese ? '正在读取随笔…' : 'Reading notes…');
  list.append(loading);
  const more = el('p', 'cv-links post-more');
  more.append(link(chinese ? '在博客中查看全部随笔' : 'All notes in the Blog', chinese ? `${blogOrigin}/zh/?type=note` : `${blogOrigin}/?type=note`, 'cv-link'));
  target.append(list, more);
  const dateFormat = new Intl.DateTimeFormat(chinese ? 'zh-CN' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  recentPosts().then((allPosts) => {
    const posts = allPosts.filter((post) => post.locale === (chinese ? 'zh' : 'en')).slice(0, 5);
    if (!posts.length) throw new Error('No dated posts');
    list.replaceChildren(...posts.map((post, index) => {
      const item = el('li', 'post-item');
      item.style.setProperty('--order', String(index));
      const row = link('', post.url, 'post-link');
      const date = el('time', 'post-date', dateFormat.format(new Date(post.date)));
      date.dateTime = post.date;
      const title = el('span', 'post-title', post.title);
      title.append(el('small', 'post-lang', post.locale === 'zh' ? '中文' : 'English'));
      row.append(date, title);
      const line = excerpt(post.content);
      if (line) row.append(el('span', 'post-excerpt', line));
      item.append(row);
      return item;
    }));
  }).catch(() => {
    list.remove();
  });
}

// Read the blog index directly so language fallback retains editorial order.
const projectsUrl = `${blogOrigin}/api/projects.json`;
let projectsRequest;

async function publicProjects(locale) {
  projectsRequest ??= fetch(projectsUrl)
    .then((response) => {
      if (!response.ok) throw new Error('Projects unavailable');
      return response.json();
    })
    .then((data) => (Array.isArray(data.projects) ? data.projects : [])
      .filter((project) => ['en', 'zh'].includes(project.locale) && project.title && project.url && project.image))
    .catch((error) => {
      projectsRequest = undefined;
      throw error;
    });
  const projects = await projectsRequest;
  const selected = new Map();
  // Paired project pages share a slug. Prefer the requested translation.
  for (const project of projects) {
    const key = decodeURIComponent(new URL(project.url).pathname).replace(/^\/zh\//, '/').replace(/\/$/, '');
    if (!selected.has(key) || project.locale === locale) selected.set(key, project);
  }
  const order = (project) => project.order != null && String(project.order).trim() !== '' && Number.isFinite(Number(project.order))
    ? Number(project.order) : Infinity;
  return [...selected.values()].sort((a, b) => {
    const aOrder = order(a);
    const bOrder = order(b);
    return aOrder === bOrder ? a.title.localeCompare(b.title, locale) : aOrder - bOrder;
  });
}

function renderProjectList(target, chinese) {
  copy(target, chinese ? '这些是范松海的项目：' : "These are Songhai's projects:");
  const loading = el('p', 'post-loading', chinese ? '正在读取项目…' : 'Fetching the projects…');
  const more = el('p', 'cv-links post-more');
  more.append(link(chinese ? '在博客中查看全部项目' : 'All projects in the Blog', chinese ? `${blogOrigin}/zh/?type=project` : `${blogOrigin}/?type=project`, 'cv-link'));
  target.append(loading, more);
  publicProjects(chinese ? 'zh' : 'en').then((projects) => {
    if (!projects.length) throw new Error('No projects');
    const list = el('ol', 'post-list project-list');
    const items = projects.map((project) => {
      const item = el('li', 'project-list-item');
      const row = link('', project.url, 'project-list-link');
      const image = el('img', 'project-list-image');
      image.alt = '';
      image.width = 160;
      image.height = 120;
      image.loading = 'lazy';
      image.addEventListener('error', () => { image.hidden = true; });
      image.src = blogUrl(project.image);
      const body = el('span', 'project-list-body');
      body.append(el('span', 'project-list-title', project.title));
      if (project.description) body.append(el('span', 'project-list-description', project.description));
      row.append(image, body);
      item.append(row);
      return item;
    });
    const pageSize = 5;
    let page = 0;
    const pager = el('nav', 'project-pagination');
    pager.setAttribute('aria-label', chinese ? '项目分页' : 'Project pages');
    const previous = el('button', '', chinese ? '上一页' : 'Previous');
    const next = el('button', '', chinese ? '下一页' : 'Next');
    previous.type = next.type = 'button';
    const status = el('span', 'project-page-status');
    status.setAttribute('role', 'status');
    const renderPage = () => {
      const start = page * pageSize;
      list.replaceChildren(...items.slice(start, start + pageSize));
      list.start = start + 1;
      status.textContent = `${start + 1}–${Math.min(start + pageSize, items.length)} / ${items.length}`;
      previous.disabled = page === 0;
      next.disabled = start + pageSize >= items.length;
    };
    previous.addEventListener('click', () => { page -= 1; renderPage(); });
    next.addEventListener('click', () => { page += 1; renderPage(); });
    pager.append(status, previous, next);
    renderPage();
    loading.replaceWith(...(items.length > pageSize ? [pager, list] : [list]));
  }).catch(() => {
    loading.textContent = chinese ? '项目暂时无法加载，请通过下方链接查看。' : 'Projects are unavailable right now. You can browse them below.';
  });
}

// f's opening line, answered on the page so the first hello is instant. Same
// words as the worker's small-talk reply, so it reads the same either way.
function renderGreeting(target, chinese) {
  copy(target, chinese
    ? '你好，我是 f。我可以介绍范松海、展示他的项目或简历，也能根据他的文章回答问题，并附上原文链接。'
    : "Hi, I'm f. I can introduce Songhai, show his projects or CV, and answer questions about his writing with links to the original posts.");
}

function renderContact(target, chinese) {
  copy(target, chinese ? '可以在这些地方联系范松海。' : 'You can reach Songhai here.');
  const actions = el('div', 'cv-actions');
  const email = el('button', 'assistant-link', chinese ? '给他发邮件' : 'Email him');
  email.type = 'button';
  email.addEventListener('click', openLetter);
  actions.append(email, link('GitHub', 'https://github.com/SonghaiFan'), link('LinkedIn', 'https://linkedin.com/in/songhaifan'));
  target.append(actions);
}

function renderAiAnswer(target, answer, sources, showSourceCards = true) {
  const bubble = el('p', 'assistant-copy ai-answer');
  const verified = new Map(sources.map((source) => [source.number, source]));
  const marker = /\[(\d+)\]/g;
  let start = 0;
  for (const match of answer.matchAll(marker)) {
    bubble.append(document.createTextNode(answer.slice(start, match.index)));
    const source = verified.get(Number(match[1]));
    bubble.append(source ? link(`[${source.number}]`, source.url, 'citation-link') : document.createTextNode(match[0]));
    start = match.index + match[0].length;
  }
  bubble.append(document.createTextNode(answer.slice(start)));
  target.append(bubble);
  if (showSourceCards && sources.length) {
    const citedSources = sources.filter((source) => answer.includes(`[${source.number}]`));
    const visibleSources = citedSources.length ? citedSources : sources;
    const list = el('div', 'source-list');
    list.append(el('span', 'source-label', 'ORIGINAL PAGES'));
    visibleSources.forEach((source, index) => {
      const card = link('', source.url, 'source-card');
      card.style.setProperty('--order', String(index));
      card.append(el('span', 'source-card-title', `[${source.number}] ${source.title}`));
      if (source.snippet) card.append(el('span', 'source-card-snippet', source.snippet));
      list.append(card);
    });
    target.append(list);
  }
}

// While a reply is coming the composer says so: the send button turns into a
// stop button with a ring, the quick asks rest, and the placeholder explains.
// Typing stays open so a visitor can draft the next question.
function setBusy(state) {
  pending = Boolean(state);
  if (state) form.dataset.busy = state;
  else delete form.dataset.busy;
  sendButton.setAttribute('aria-label', state === 'reply' ? uiText('Stop the reply', '停止回答') : uiText('Send message', '发送消息'));
  languageToggle.disabled = pending || letterSending;
  suggestionButtons.forEach((button) => { button.disabled = pending; });
  input.placeholder = state === 'reply' ? uiText('f is answering… you can type your next question', 'f 正在回答，你可以先输入下一个问题') : uiText('Ask f about Songhai…', '向 f 了解范松海……');
}

// A long wait reads as broken unless the words move on. Each step is what the
// worker is plausibly doing by then, and the last one admits it is slow.
const thinkingSteps = [
  [0, 'Looking through the published work…', '正在查看公开内容…'],
  [2500, 'Reading the most relevant posts…', '正在阅读相关文章…'],
  [7000, 'Putting an answer together…', '正在整理回答…'],
  [15000, 'Still working — this one is taking a little longer.', '还在整理，这个问题需要多一点时间。'],
];
// Above the worker's worst case: two model calls of up to 25s each.
const replyTimeout = 60000;

function showThinking(target, chinese) {
  const bubble = el('div', 'assistant-copy ai-thinking');
  bubble.setAttribute('role', 'status');
  const dots = el('span', 'thinking-dots');
  dots.setAttribute('aria-hidden', 'true');
  dots.append(el('i'), el('i'), el('i'));
  let text = el('span', 'thinking-text', thinkingSteps[0][chinese ? 2 : 1]);
  bubble.append(dots, text);
  target.append(bubble);
  const timers = thinkingSteps.slice(1).map(([delay, en, zh]) => setTimeout(() => {
    const next = el('span', 'thinking-text', chinese ? zh : en);
    text.replaceWith(next);
    text = next;
  }, delay));
  return { bubble, stop: () => timers.forEach(clearTimeout) };
}

function stopReply() {
  if (!activeRequest) return;
  activeRequest.stoppedByUser = true;
  activeRequest.abort();
}

async function renderAi(target, message, chinese) {
  const thinking = showThinking(target, chinese);
  const loading = thinking.bubble;
  const controller = new AbortController();
  activeRequest = controller;
  setBusy('reply');
  const timeout = setTimeout(() => {
    controller.timedOut = true;
    controller.abort();
  }, replyTimeout);
  try {
    const response = await fetch(chatUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, history: aiHistory.slice(-maxAiHistoryMessages) }),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || 'Chat unavailable'), { status: response.status });
    if (controller.signal.aborted) return;
    if (data.action !== 'show_cv' && typeof data.answer !== 'string') throw new Error('Invalid chat response');
    loading.remove();
    if (data.action === 'show_cv') renderCv(target, chinese, true);
    else if (data.action === 'show_projects') {
      if (!Array.isArray(data.projects)) throw new Error('Missing project cards');
      renderAiAnswer(target, data.answer, Array.isArray(data.sources) ? data.sources : [], false);
      renderProjects(target, data.projects);
    }
    else renderAiAnswer(target, data.answer, Array.isArray(data.sources) ? data.sources : []);
    const historyAnswer = data.action === 'show_cv' ? "I showed Songhai Fan's CV."
      : data.action === 'show_projects'
        ? `${data.answer}\nShown project cards: ${data.projects.map((project) => `${project.title} (${project.url.split('/').at(-1)})`).join('; ')}`
        : data.answer;
    rememberAiTurn(message, historyAnswer);
  } catch (error) {
    if (controller.stoppedByUser) {
      loading.className = 'assistant-copy ai-loading';
      loading.textContent = chinese ? '已停止。' : 'Stopped.';
      return;
    }
    if (controller.signal.aborted && !controller.timedOut) return;
    loading.className = 'assistant-copy ai-loading';
    // Say which failure it was: being asked to slow down is not the same as being broken.
    loading.textContent = controller.timedOut
      ? (chinese ? '这次等得太久了，回答没有出来。' : 'That took too long and no answer came back.')
      : error.status === 429
        ? (chinese ? '问得有点快了，请等一分钟再试。' : 'That’s a lot of questions in a minute. Give it a moment, then try again.')
        : (chinese ? '这次没能回答，再试一次通常就好。' : 'Something went wrong on my side. Trying again usually works.');
    const actions = el('div', 'cv-actions ai-retry');
    const retry = el('button', 'assistant-link', chinese ? '再试一次' : 'Try again');
    retry.type = 'button';
    retry.addEventListener('click', () => {
      if (pending) return;
      loading.remove();
      actions.remove();
      renderAi(target, message, chinese);
    });
    actions.append(retry, link(chinese ? '打开博客' : 'Open the journal', chinese ? `${blogOrigin}/zh/` : `${blogOrigin}/`));
    target.append(actions);
    console.error('Chat request failed:', error);
  } finally {
    clearTimeout(timeout);
    thinking.stop();
    composerStatus.hidden = true;
    if (activeRequest === controller) {
      activeRequest = undefined;
      setBusy(false);
    }
  }
}

const localRenderers = { cv: renderCv, about: renderAbout, projects: renderProjectList, notes: renderNotes, contact: renderContact, greeting: renderGreeting };

function ask(message) {
  const value = message.trim();
  if (!value || pending) return;
  const chinese = language === 'zh';
  const topic = classify(value);
  const firstTurn = conversation.childElementCount === 0;
  const turn = el('section', 'turn');
  const user = el('div', 'user-line');
  user.append(el('span', '', value));
  const assistant = el('div', 'assistant-line');
  const identity = el('div', 'assistant-identity');
  const avatar = el('img', 'assistant-avatar');
  avatar.src = '/assets/dialog-avatar.png';
  avatar.alt = '';
  avatar.width = 42;
  avatar.height = 42;
  identity.append(avatar, el('p', 'assistant-label', uiText('f · AI FRIEND', 'f · AI 朋友')));
  assistant.append(identity);
  if (topic === 'ai') renderAi(assistant, value, chinese);
  else {
    const container = el('div', 'localized-reply-container');
    const body = el('div', 'localized-reply');
    container.append(body);
    assistant.append(container);
    localReplies.set(container, topic);
    localRenderers[topic](body, chinese, true);
    const summaries = {
      cv: chinese ? '我展示了范松海的简历 PDF。' : "I showed Songhai Fan's CV PDF.",
      about: chinese ? '范松海是一名 AI 产品研究者，研究以人为本的 AI、数据可视化和交互设计。' : 'Songhai Fan is an AI product researcher working on human-centred AI, data visualization, and interaction design.',
      projects: chinese ? '我展示了范松海的全部项目卡片。' : "I showed cards for all of Songhai Fan's projects.",
      notes: chinese ? '我列出了范松海最近的五篇 Journal 随笔。' : "I listed Songhai Fan's five most recent Journal notes.",
      contact: chinese ? '我展示了联系范松海的方式，包括邮件。' : "I showed ways to contact Songhai Fan, including email.",
      greeting: chinese ? '我打了招呼，并说明了我能做什么。' : 'I said hello and explained what I can do.',
    };
    rememberAiTurn(value, summaries[topic]);
  }
  turn.append(user, assistant);
  conversation.append(turn);
  startConversation();
  if (!firstTurn) requestAnimationFrame(() => turn.scrollIntoView({ behavior: reduceMotion.matches ? 'instant' : 'smooth', block: 'start' }));
}

// Focus opens the send button in CSS; text keeps it open and fills it.
function syncArmed() {
  form.toggleAttribute('data-armed', Boolean(input.value.trim()));
}

function clearInput() {
  input.value = '';
  input.style.height = '';
  syncArmed();
}

// ── the letter ──
// Chat and email are different acts, so they have different surfaces: the
// bar at the bottom is only ever chat, and writing to Songhai opens a modal
// with an envelope in it. The dialog is native, so Escape, focus trapping and
// returning focus to the button that opened it come for free.
function openLetter() {
  if (letterDialog.open) return;
  letterStatus.textContent = letterNote;
  letterStatus.classList.remove('is-error');
  letterDialog.showModal();
  (emailName.value ? letterMessage : emailName).focus();
}

function closeLetter() {
  if (!letterSending) letterDialog.close();
}

function startConversation() {
  finishIntro();
  stage.classList.add('has-conversation');
  stopIntroVideo();
  opening.inert = true;
  opening.setAttribute('aria-hidden', 'true');
  resetButton.hidden = false;
}

// Posting: the filled-in envelope is lifted out of the modal and goes
// straight up out of the window as the modal closes behind it.
function postLetter() {
  if (reduceMotion.matches) return;
  const rect = letterForm.getBoundingClientRect();
  const copy = letterForm.cloneNode(true);
  copy.removeAttribute('id');
  copy.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  copy.querySelector('.letter-foot')?.remove();
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  Object.assign(copy.style, {
    position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`,
    margin: '0', zIndex: '20', pointerEvents: 'none',
  });
  document.body.append(copy);
  const dy = -(rect.top + rect.height + 40);
  copy.animate([
    { transform: 'none', easing: 'cubic-bezier(.2,.8,.3,1)' },
    { transform: 'translateY(8px)', offset: 0.18, easing: 'cubic-bezier(.6,0,.85,.25)' },
    { transform: `translateY(${dy}px)` },
  ], { duration: 800, fill: 'forwards' }).finished.then(() => copy.remove(), () => copy.remove());
}

async function sendLetter() {
  const name = emailName.value.trim();
  const email = emailAddress.value.trim();
  const message = letterMessage.value.trim();
  letterSending = true;
  letterForm.dataset.busy = '';
  letterSend.textContent = uiText('Posting…', '正在寄出…');
  languageToggle.disabled = true;
  letterStatus.classList.remove('is-error');
  letterStatus.textContent = uiText('Posting your letter…', '正在寄出你的信…');
  try {
    const response = await fetch(contactUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, message, website: emailWebsite.value }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.sent) throw new Error(data.error || 'Email unavailable');
    postLetter();
    letterSending = false;
    letterDialog.close();
    const turn = el('section', 'turn email-turn');
    const user = el('div', 'user-line');
    user.append(el('span', '', message));
    const receipt = el('div', 'email-receipt');
    const photo = el('img');
    photo.src = '/assets/profile.png';
    photo.alt = '';
    receipt.append(photo, el('p', '', uiText(`Your letter is on its way to me. I'll reply to ${email}.`, `你的信已寄出。我会回复至 ${email}。`)));
    turn.append(user, receipt);
    conversation.append(turn);
    startConversation();
    emailWebsite.value = '';
    letterMessage.value = '';
    requestAnimationFrame(() => turn.scrollIntoView({ behavior: reduceMotion.matches ? 'instant' : 'smooth', block: 'start' }));
  } catch (error) {
    letterStatus.classList.add('is-error');
    letterStatus.textContent = uiText('Your letter was not sent. It is still here; please try again.', '信件未能寄出，内容已保留，请再试一次。');
    console.error('Email request failed:', error);
  } finally {
    letterSending = false;
    delete letterForm.dataset.busy;
    letterSend.textContent = uiText('Post letter', '寄出');
    languageToggle.disabled = pending;
  }
}

// "Chat with f" starts the conversation instead of only focusing the field:
// the visitor says hello and f answers, so the chat has already begun.
startButton.addEventListener('click', () => {
  ask(uiText('Hello', '你好'));
  if (window.innerWidth >= 760) input.focus({ preventScroll: true });
});
emailButton.addEventListener('click', openLetter);
chooseSonghai.addEventListener('click', openLetter);
document.querySelector('#letter-cancel').addEventListener('click', closeLetter);
// A letter is posted by pressing Post letter, never by Enter: Enter in the
// letter is a new line, and Enter in an address line moves on to the next
// line instead of the browser's implicit submit.
letterForm.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.isComposing || event.target.tagName !== 'INPUT') return;
  event.preventDefault();
  (event.target === emailName ? emailAddress : letterMessage).focus();
});
letterForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!letterSending) sendLetter();
});
// A click on the dimmed page around the envelope puts it down.
letterDialog.addEventListener('click', (event) => {
  if (event.target === letterDialog) closeLetter();
});
letterDialog.addEventListener('cancel', (event) => {
  if (letterSending) event.preventDefault();
});

// Stop has to act on the click itself: the empty textarea is required, so the
// browser's validation would swallow a submit before the handler below runs.
sendButton.addEventListener('click', (event) => {
  if (form.dataset.busy !== 'reply') return;
  event.preventDefault();
  stopReply();
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (pending) {
    if (form.dataset.busy === 'reply') stopReply();
    return;
  }
  const value = input.value.trim();
  if (!value) return;
  clearInput();
  ask(value);
  if (window.innerWidth < 760) input.blur();
});

input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    // Enter while f is answering must not stop the reply; only the button does.
    if (pending) {
      composerStatus.textContent = uiText('f is still answering. Your question will be ready to send when it finishes.', 'f 还在回答。完成后就可以发送你的下一个问题。');
      composerStatus.hidden = false;
      return;
    }
    form.requestSubmit();
  }
});
input.addEventListener('input', () => {
  syncArmed();
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
});

document.querySelectorAll('[data-prompt]').forEach((button) => {
  button.addEventListener('click', () => {
    ask(button.dataset.prompt);
  });
});

function resetHome() {
  finishIntro();
  activeRequest?.abort();
  activeRequest = undefined;
  setBusy(false);
  aiHistory = [];
  conversation.replaceChildren();
  localReplies.clear();
  stage.classList.remove('has-conversation');
  opening.inert = false;
  opening.removeAttribute('aria-hidden');
  resetButton.hidden = true;
  window.scrollTo({ top: 0, behavior: reduceMotion.matches ? 'instant' : 'smooth' });
  clearInput();
}

resetButton.addEventListener('click', resetHome);
document.querySelector('.wordmark').addEventListener('click', (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  resetHome();
  window.scrollTo({ top: 0, behavior: 'instant' });
  startFirstIntro(true);
});

languageToggle.addEventListener('click', () => applyLanguage(language === 'en' ? 'zh' : 'en', true));
let savedLanguage;
try { savedLanguage = localStorage.getItem('frank-language'); } catch {}
applyLanguage(new URLSearchParams(location.search).get('lang') || savedLanguage || 'en');

startFirstIntro();
