/**
 * 拾音展示站交互：内容绑定、导航、滚动显现、截图筛选与灯箱、复制命令。
 * 无第三方依赖，可直接部署到 GitHub Pages 或任意静态服务器。
 */
(() => {
  'use strict';

  const content = window.SHIYIN_CONTENT || {};
  const root = document.documentElement;
  root.classList.add('js');

  const readPath = (path) =>
    String(path)
      .split('.')
      .reduce((value, key) => (value && value[key] !== undefined ? value[key] : undefined), content);

  /* ---------- 内容绑定：发版时只改 assets/content.js ---------- */
  document.querySelectorAll('[data-content]').forEach((element) => {
    const value = readPath(element.dataset.content);
    if (value !== undefined && value !== null && value !== '') element.textContent = String(value);
  });
  document.querySelectorAll('[data-href]').forEach((element) => {
    const value = readPath(element.dataset.href);
    if (typeof value === 'string' && value) element.setAttribute('href', value);
  });
  document.querySelectorAll('[data-year]').forEach((element) => {
    element.textContent = String(new Date().getFullYear());
  });

  /* ---------- 顶栏滚动态 ---------- */
  const header = document.querySelector('.site-header');
  const updateHeader = () => {
    if (header) header.classList.toggle('is-scrolled', window.scrollY > 14);
  };
  updateHeader();
  window.addEventListener('scroll', updateHeader, { passive: true });

  /* ---------- 移动端导航 ---------- */
  const navToggle = document.querySelector('.nav-toggle');
  const navLinks = document.getElementById('nav-links');
  const closeMenu = () => {
    if (!navToggle || !navLinks) return;
    navToggle.setAttribute('aria-expanded', 'false');
    navLinks.classList.remove('is-open');
    header?.classList.remove('is-menu-open');
  };
  const openMenu = () => {
    if (!navToggle || !navLinks) return;
    navToggle.setAttribute('aria-expanded', 'true');
    navLinks.classList.add('is-open');
    header?.classList.add('is-menu-open');
  };
  navToggle?.addEventListener('click', () => {
    const expanded = navToggle.getAttribute('aria-expanded') === 'true';
    if (expanded) closeMenu();
    else openMenu();
  });
  navLinks?.querySelectorAll('a').forEach((link) => link.addEventListener('click', closeMenu));
  document.addEventListener('click', (event) => {
    if (!navLinks || !navToggle || !navLinks.classList.contains('is-open')) return;
    const target = event.target;
    if (target instanceof Node && !navLinks.contains(target) && !navToggle.contains(target)) closeMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenu();
  });
  window.addEventListener('resize', () => {
    if (window.innerWidth > 960) closeMenu();
  });

  /* ---------- 滚动显现 ---------- */
  const revealElements = Array.from(document.querySelectorAll('[data-reveal]'));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!('IntersectionObserver' in window) || reduceMotion) {
    revealElements.forEach((element) => element.classList.add('is-visible'));
  } else {
    const revealObserver = new IntersectionObserver(
      (entries, observer) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: '0px 0px -6% 0px', threshold: 0.08 }
    );
    revealElements.forEach((element) => revealObserver.observe(element));
  }

  /* ---------- 截图筛选 ---------- */
  const gallery = document.getElementById('gallery-grid');
  const filterButtons = Array.from(document.querySelectorAll('.filter-btn'));
  const shots = Array.from(document.querySelectorAll('.shot'));
  const applyFilter = (value) => {
    if (!gallery) return;
    gallery.dataset.filter = value;
    filterButtons.forEach((button) => {
      button.setAttribute('aria-pressed', button.dataset.filter === value ? 'true' : 'false');
    });
    shots.forEach((shot) => {
      shot.hidden = value !== 'all' && shot.dataset.cat !== value;
    });
  };
  filterButtons.forEach((button) => {
    button.addEventListener('click', () => applyFilter(button.dataset.filter || 'all'));
  });
  applyFilter('all');

  /* ---------- 截图灯箱 ---------- */
  const lightbox = document.getElementById('lightbox');
  const lbImage = document.getElementById('lightbox-image');
  const lbCat = document.getElementById('lightbox-cat');
  const lbTitle = document.getElementById('lightbox-title');
  const lbDesc = document.getElementById('lightbox-desc');
  const lbCount = document.getElementById('lightbox-count');
  const lbPrev = lightbox?.querySelector('.lb-prev');
  const lbNext = lightbox?.querySelector('.lb-next');
  const lbClose = lightbox?.querySelector('.lb-close');
  const categoryLabels = {
    player: '播放与逐字稿',
    library: '订阅与发现',
    insights: '笔记与洞察',
    detail: '主题与细节'
  };
  let currentShots = [];
  let currentIndex = -1;
  let lastTrigger = null;

  const visibleShots = () => shots.filter((shot) => !shot.hidden);
  const pad = (value) => String(value).padStart(2, '0');

  const paintLightbox = () => {
    const shot = currentShots[currentIndex];
    if (!shot || !lightbox || !lbImage) return;
    const image = shot.querySelector('img');
    lbImage.src = shot.dataset.src || (image ? image.getAttribute('src') : '') || '';
    lbImage.alt = image ? image.alt : shot.dataset.title || '';
    if (lbCat) lbCat.textContent = categoryLabels[shot.dataset.cat] || '界面预览';
    if (lbTitle) lbTitle.textContent = shot.dataset.title || '';
    if (lbDesc) lbDesc.textContent = shot.dataset.desc || '';
    if (lbCount) lbCount.textContent = `${pad(currentIndex + 1)} / ${pad(currentShots.length)}`;
    const single = currentShots.length < 2;
    if (lbPrev) lbPrev.disabled = single;
    if (lbNext) lbNext.disabled = single;
  };

  const openLightbox = (shot) => {
    if (!lightbox) return;
    currentShots = visibleShots();
    currentIndex = currentShots.indexOf(shot);
    if (currentIndex < 0) return;
    lastTrigger = shot;
    paintLightbox();
    lightbox.hidden = false;
    document.body.classList.add('is-lightbox-open');
    window.requestAnimationFrame(() => lightbox.classList.add('is-open'));
    lbClose?.focus({ preventScroll: true });
  };

  const closeLightbox = () => {
    if (!lightbox || lightbox.hidden) return;
    lightbox.classList.remove('is-open');
    document.body.classList.remove('is-lightbox-open');
    window.setTimeout(() => {
      lightbox.hidden = true;
      if (lastTrigger && typeof lastTrigger.focus === 'function') lastTrigger.focus({ preventScroll: true });
    }, 150);
  };

  const stepLightbox = (direction) => {
    if (!currentShots.length) return;
    currentIndex = (currentIndex + direction + currentShots.length) % currentShots.length;
    paintLightbox();
  };

  shots.forEach((shot) => {
    shot.addEventListener('click', () => openLightbox(shot));
  });
  lbClose?.addEventListener('click', closeLightbox);
  lbPrev?.addEventListener('click', () => stepLightbox(-1));
  lbNext?.addEventListener('click', () => stepLightbox(1));
  lightbox?.addEventListener('click', (event) => {
    if (event.target === lightbox) closeLightbox();
  });
  document.addEventListener('keydown', (event) => {
    if (!lightbox || lightbox.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeLightbox();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      stepLightbox(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      stepLightbox(1);
    } else if (event.key === 'Tab') {
      const focusable = Array.from(lightbox.querySelectorAll('button:not([disabled])'));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  /* ---------- 复制开发命令 ---------- */
  const copyButton = document.querySelector('.copy-btn');
  const copyLabel = copyButton?.querySelector('[data-copy-label]');
  const copyText = async (text) => {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    if (!ok) throw new Error('copy failed');
  };
  copyButton?.addEventListener('click', async () => {
    const targetSelector = copyButton.dataset.copyTarget;
    const target = targetSelector ? document.querySelector(targetSelector) : null;
    if (!target) return;
    const original = copyLabel ? copyLabel.textContent : '';
    try {
      await copyText(target.innerText.trim());
      if (copyLabel) copyLabel.textContent = '已复制';
      copyButton.classList.add('is-copied');
    } catch {
      if (copyLabel) copyLabel.textContent = '请手动复制';
    }
    window.setTimeout(() => {
      if (copyLabel) copyLabel.textContent = original || '复制';
      copyButton.classList.remove('is-copied');
    }, 1800);
  });
})();
