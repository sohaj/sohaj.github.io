(function () {
  'use strict';

  var root = document.documentElement;
  root.classList.remove('no-js');
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Page loader ---------- */
  var loader = document.querySelector('.page-loader');
  if (loader && root.classList.contains('is-loading')) {
    var chars = loader.querySelectorAll('.loader-char');
    chars.forEach(function (c, i) {
      setTimeout(function () { c.classList.add('visible'); }, 150 + i * 120);
    });
    setTimeout(function () {
      chars.forEach(function (c, i) {
        setTimeout(function () { c.classList.add('fade-out'); }, i * 60);
      });
      setTimeout(function () {
        loader.classList.add('loaded');
        window.__revealIntro();
      }, chars.length * 60 + 200);
    }, 150 + chars.length * 120 + 600);
  }

  /* ---------- Nav border on scroll ---------- */
  var nav = document.querySelector('.nav');
  if (nav) {
    var onScroll = function () { nav.classList.toggle('is-scrolled', window.scrollY > 8); };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  /* ---------- Reveal on scroll ---------- */
  var reveals = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window && !reduceMotion) {
    var revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-in');
        revealObserver.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    var observeReveals = function () { reveals.forEach(function (el) { revealObserver.observe(el); }); };
    if (root.classList.contains('is-loading')) window.addEventListener('intro:revealed', observeReveals, { once: true });
    else observeReveals();
  } else {
    reveals.forEach(function (el) { el.classList.add('is-in'); });
  }

  /* ---------- Videos: load + play only while visible ---------- */
  var videos = document.querySelectorAll('video[data-autoplay]');
  function startVideo(video) {
    if (video.dataset.loaded !== 'true') {
      video.querySelectorAll('source[data-src]').forEach(function (s) { s.src = s.dataset.src; });
      if (video.dataset.src) video.src = video.dataset.src;
      video.load();
      video.dataset.loaded = 'true';
    }
    var p = video.play();
    if (p && p.catch) p.catch(function () {});
  }
  if ('IntersectionObserver' in window && !reduceMotion) {
    var videoObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) startVideo(entry.target);
        else if (!entry.target.paused) entry.target.pause();
      });
    }, { rootMargin: '200px 0px', threshold: 0.15 });
    videos.forEach(function (v) { videoObserver.observe(v); });
  }

  /* ---------- Case study TOC highlighting ---------- */
  var tocLinks = document.querySelectorAll('.cs-toc a[href^="#"]');
  if (tocLinks.length && 'IntersectionObserver' in window) {
    var byId = {};
    tocLinks.forEach(function (a) { byId[a.getAttribute('href').slice(1)] = a; });
    var tocObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        tocLinks.forEach(function (a) { a.classList.remove('is-active'); });
        var link = byId[entry.target.id];
        if (link) link.classList.add('is-active');
      });
    }, { rootMargin: '-30% 0px -60% 0px' });
    Object.keys(byId).forEach(function (id) {
      var section = document.getElementById(id);
      if (section) tocObserver.observe(section);
    });
  }

  /* ---------- Hero "grow": a soft sheen follows the cursor ---------- */
  var growEl = document.querySelector('[data-grow]');
  if (growEl && !reduceMotion) {
    growEl.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse') return;
      var r = growEl.getBoundingClientRect();
      growEl.style.setProperty('--mx', ((e.clientX - r.left) / r.width * 100).toFixed(1) + '%');
      growEl.style.setProperty('--my', ((e.clientY - r.top) / r.height * 100).toFixed(1) + '%');
      growEl.classList.add('is-lit');
    });
    growEl.addEventListener('pointerleave', function () { growEl.classList.remove('is-lit'); });
  }

  /* ---------- Case study diagrams: hover, focus or tap to explore ---------- */
  function onPick(el, fn) {
    el.addEventListener('mouseenter', fn);
    el.addEventListener('focus', fn);
    el.addEventListener('click', fn);
  }

  document.querySelectorAll('[data-anatomy]').forEach(function (fig) {
    var buttons = fig.querySelectorAll('button[data-zone]');
    var zones = fig.querySelectorAll('.anatomy-zone');
    var current = 0;
    var timer = null;
    function show(n) {
      current = n;
      buttons.forEach(function (b) { b.classList.toggle('is-on', b.dataset.zone === String(n)); });
      zones.forEach(function (z) { z.classList.toggle('is-on', z.dataset.zone === String(n)); });
    }
    function stop() { clearInterval(timer); timer = null; }
    buttons.forEach(function (b) { onPick(b, function () { stop(); show(Number(b.dataset.zone)); }); });
    show(1);
    if (reduceMotion || !('IntersectionObserver' in window)) return;
    var interacted = false;
    fig.addEventListener('pointerdown', function () { interacted = true; });
    fig.addEventListener('mouseenter', function () { interacted = true; stop(); });
    new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting && !interacted && !timer) {
          timer = setInterval(function () { show(current % buttons.length + 1); }, 2800);
        } else if (!entry.isIntersecting) stop();
      });
    }, { threshold: 0.5 }).observe(fig);
  });

  document.querySelectorAll('[data-bubbles]').forEach(function (wrap) {
    var note = wrap.parentElement.querySelector('[data-bubbles-note]');
    var bubbles = wrap.querySelectorAll('.bubble');
    bubbles.forEach(function (b) {
      onPick(b, function () {
        bubbles.forEach(function (x) { x.classList.toggle('is-on', x === b); });
        if (note) note.textContent = b.dataset.note;
      });
    });
  });

  document.querySelectorAll('[data-funnel]').forEach(function (fig) {
    var cols = fig.querySelectorAll('.funnel-col');
    var stepEl = fig.querySelector('[data-f-step]');
    var beforeEl = fig.querySelector('[data-f-before]');
    var afterEl = fig.querySelector('[data-f-after]');
    function show(col) {
      cols.forEach(function (c) { c.classList.toggle('is-on', c === col); });
      stepEl.textContent = 'Step ' + col.dataset.step + ' · ' + col.dataset.title;
      beforeEl.textContent = col.dataset.before;
      afterEl.textContent = col.dataset.after;
    }
    cols.forEach(function (c) { onPick(c, function () { show(c); }); });
    if (cols.length) show(cols[0]);
  });

  /* ---------- Ask Sohaj's AI ---------- */
  var AI_ENDPOINT = 'https://curly-snow-5c1b.sohaj-1991.workers.dev';
  var dialog = document.getElementById('ask-dialog');
  if (!dialog) return;

  var messagesEl = dialog.querySelector('.ask-messages');
  var track = function (name, params) { if (typeof window.gtag === 'function') window.gtag('event', name, params || {}); };
  var sessionId = sessionStorage.getItem('ask-session');
  if (!sessionId) {
    sessionId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    sessionStorage.setItem('ask-session', sessionId);
  }
  var conversation = [];
  var sending = false;

  function renderMarkdown(text) {
    var d = document.createElement('div');
    d.textContent = text;
    return d.innerHTML
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/\n/g, '<br>');
  }

  var avatarSrc = dialog.querySelector('header img').getAttribute('src');

  function appendBubble(role, bubble) {
    var node = bubble;
    if (role === 'assistant') {
      node = document.createElement('div');
      node.className = 'msg-row msg-row--assistant';
      var img = document.createElement('img');
      img.src = avatarSrc;
      img.alt = '';
      node.append(img, bubble);
    }
    messagesEl.appendChild(node);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return node;
  }

  function addMessage(role, text) {
    var el = document.createElement('div');
    el.className = 'msg msg--' + role;
    if (role === 'assistant') el.innerHTML = renderMarkdown(text);
    else el.textContent = text;
    return appendBubble(role, el);
  }

  async function ask(text, source) {
    text = (text || '').trim();
    if (!text || sending) return;
    sending = true;
    track('ask_question', { source: source || 'dialog', turn: conversation.filter(function (m) { return m.role === 'user'; }).length + 1 });
    addMessage('user', text);
    conversation.push({ role: 'user', content: text });

    var typing = document.createElement('div');
    typing.className = 'msg msg--assistant msg--typing';
    typing.innerHTML = '<i></i><i></i><i></i>';
    var typingRow = appendBubble('assistant', typing);

    try {
      var res = await fetch(AI_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: conversation, sessionId: sessionId, page: location.pathname })
      });
      if (res.status === 429) {
        var limited = ((await res.json().catch(function () { return {}; })).error === 'limit');
        track('ask_reply', { status: limited ? 'visitor_limit' : 'busy' });
        typingRow.remove();
        addMessage('assistant', limited
          ? "That's all the questions I can answer for today. If you'd like to keep talking, email Sohaj at [sohaj.1991@gmail.com](mailto:sohaj.1991@gmail.com). He reads everything."
          : "I'm getting a lot of questions today, so I need a short break. Please try again later, or reach Sohaj directly at [sohaj.1991@gmail.com](mailto:sohaj.1991@gmail.com).");
        return;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      var reply = (data && data.reply) || "Sorry, I didn't catch that. Could you rephrase?";
      track('ask_reply', { status: 'ok' });
      typingRow.remove();
      addMessage('assistant', reply);
      conversation.push({ role: 'assistant', content: reply });
    } catch (err) {
      track('ask_reply', { status: 'error' });
      typingRow.remove();
      addMessage('assistant', "I can't connect right now. You can reach Sohaj directly at [sohaj.1991@gmail.com](mailto:sohaj.1991@gmail.com).");
    } finally {
      sending = false;
    }
  }

  function openDialog(initial, source) {
    if (!dialog.open) {
      dialog.showModal();
      track('ask_open', { source: source });
    }
    var input = dialog.querySelector('input');
    if (initial) ask(initial, source);
    setTimeout(function () { input && input.focus(); }, 50);
  }

  document.querySelectorAll('[data-ask-form]').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var input = form.querySelector('input');
      var value = input.value;
      input.value = '';
      if (form.closest('#ask-dialog')) ask(value, 'dialog');
      else openDialog(value, 'home_input');
    });
  });

  dialog.querySelectorAll('[data-ask-inline]').forEach(function (btn) {
    btn.addEventListener('click', function () { ask(btn.getAttribute('data-ask-inline'), 'starter'); });
  });

  document.querySelectorAll('[data-ask]').forEach(function (btn) {
    btn.addEventListener('click', function () { openDialog(btn.getAttribute('data-ask'), 'home_chip'); });
  });

  dialog.querySelector('.ask-close').addEventListener('click', function () { dialog.close(); });
  dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
})();
