(() => {
  const get = (id) => document.getElementById(id);
  const start = get('start');
  const reset = get('reset');
  const silk = get('silk');
  const phase = get('phase');
  const count = get('count');
  const progress = get('progress');
  const rhythms = document.querySelector('.controls fieldset');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let elapsed = 0;
  let started = 0;
  let frame;
  let wake;
  let running = false;
  let inhale = 5;

  function text(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }

  function stop() {
    running = false;
    cancelAnimationFrame(frame);
    clearTimeout(wake);
    silk.style.transform = '';
    elapsed = 0;
    phase.textContent = 'Ready?';
    count.textContent = '30 seconds';
    start.textContent = 'Start';
    reset.hidden = true;
    progress.textContent = '';
    rhythms.disabled = false;
  }

  function draw() {
    if (!running) return;
    const seconds = (performance.now() - started) / 1000;
    if (seconds >= 30) {
      stop();
      phase.textContent = 'All done';
      count.textContent = '3 breaths';
      start.textContent = 'Again';
      progress.textContent = 'Practice complete';
      return;
    }
    const beat = seconds % 10;
    const rising = beat < inhale;
    const fraction = rising ? beat / inhale : (10 - beat) / (10 - inhale);
    const cue = rising ? 'Inhale' : 'Exhale';
    text(phase, cue);
    text(count, Math.ceil((rising ? inhale : 10) - beat) + 's');
    text(progress, cue + ' · ' + (1 + Math.floor(seconds / 10)) + ' of 3');
    silk.style.transform = reduce.matches
      ? ''
      : 'scale(' + (0.835 - 0.165 * Math.cos(fraction * Math.PI)) + ')';
    if (reduce.matches) wake = setTimeout(draw, 200);
    else frame = requestAnimationFrame(draw);
  }

  function pause() {
    if (!running) return;
    running = false;
    elapsed = performance.now() - started;
    cancelAnimationFrame(frame);
    clearTimeout(wake);
    start.textContent = 'Resume';
    phase.textContent = 'Paused';
    progress.textContent = 'Paused';
  }

  function play() {
    inhale = Number(rhythms.querySelector(':checked').value);
    started = performance.now() - elapsed;
    running = true;
    start.textContent = 'Pause';
    reset.hidden = false;
    rhythms.disabled = true;
    draw();
  }

  document.querySelector('.controls').hidden = false;
  start.addEventListener('click', () => (running ? pause() : play()));
  reset.addEventListener('click', () => {
    stop();
    start.focus();
  });
  get('try').addEventListener('click', (event) => {
    event.preventDefault();
    get('practice').scrollIntoView({ behavior: 'instant', block: 'center' });
    start.focus({ preventScroll: true });
    if (!running) play();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
  });
  if ('IntersectionObserver' in window) {
    // Adjacent sections can share a single pixel at an anchor boundary.
    new IntersectionObserver(
      (entries) => {
        if (entries.at(-1).intersectionRatio < 0.05) pause();
      },
      { threshold: 0.05 }
    ).observe(get('practice'));
  }

  // Plain links still lead to the release when JavaScript, CORS, or the API is unavailable.
  async function downloads() {
    const owner = 'doublesharp/breath-in-flow';
    try {
      const response = await fetch('https://api.github.com/repos/' + owner + '/releases/latest', {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) return;
      const { tag_name: tag, assets } = await response.json();
      if (!/^v\d+\.\d+\.\d+$/.test(tag) || !Array.isArray(assets) || !assets.length) return;
      const labels = document.querySelectorAll('[data-version]');
      // GitHub's cached latest response can lag a newly published site.
      const current = labels[0]?.textContent.trim();
      if (current && tag.localeCompare(current, 'en', { numeric: true }) < 0) return;
      const version = tag.slice(1);
      const desktop = 'Breath.in.Flow-' + version;
      const lower = 'breath-in-flow-' + version;
      const names = {
        arm: desktop + '-arm64.dmg',
        intel: desktop + '.dmg',
        win: 'Breath.in.Flow.Setup.' + version + '.exe',
        portable: 'Breath.in.Flow.' + version + '.exe',
        linux: lower + '-x86_64.AppImage',
        deb: lower + '-amd64.deb',
        apk: lower + '.apk',
      };
      const available = new Set(assets.map((asset) => asset.name));
      for (const link of document.querySelectorAll('[data-asset]')) {
        const name = names[link.dataset.asset];
        if (available.has(name)) {
          link.href = 'https://github.com/' + owner + '/releases/download/' + tag + '/' + name;
        } else {
          link.insertBefore(document.createTextNode(' · View releases'), link.querySelector('svg'));
        }
      }
      for (const label of labels) label.textContent = tag;
    } catch {
      // Keep the working links and instructions in the original HTML.
    }
  }
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        void downloads();
      }
    });
    observer.observe(get('download'));
  }
})();
