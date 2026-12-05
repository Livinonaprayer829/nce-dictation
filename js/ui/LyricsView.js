/**
 * 歌词列表渲染、高亮与点读
 * @module ui/LyricsView
 */

import { addClass, delegate, qsa, removeClass, setHTML } from '../utils/dom.js';
import { escapeHtml } from '../utils/escape.js';

const MODE_CLASS = {
  english: 'english-translation',
  chinese: 'chinese-translation',
  blur: 'blur-translation',
};

const EYE_ICON = '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">'
  + '<path d="M2.2 10S5.2 5.2 10 5.2 17.8 10 17.8 10 14.8 14.8 10 14.8 2.2 10 2.2 10Z" '
  + 'stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>'
  + '<circle cx="10" cy="10" r="2.2" stroke="currentColor" stroke-width="1.6"/></svg>';

const EYE_OFF_ICON = '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">'
  + '<path d="M2.2 10S5.2 5.2 10 5.2 17.8 10 17.8 10 14.8 14.8 10 14.8 2.2 10 2.2 10Z" '
  + 'stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>'
  + '<circle cx="10" cy="10" r="2.2" stroke="currentColor" stroke-width="1.6"/>'
  + '<path d="M4 16.2 16.2 3.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

export class LyricsView {
  /**
   * @param {Object} options
   * @param {HTMLElement} options.display
   * @param {HTMLElement} [options.container]
   * @param {number} [options.scrollThreshold=0.22]
   * @param {(index: number, time: number) => void} [options.onActivate]
   * @param {HTMLElement} [options.collapseWrap] 「全部恢复模糊」按钮容器
   */
  constructor(options) {
    this.display = options.display;
    this.container = options.container;
    this.scrollThreshold = options.scrollThreshold ?? 0.22;
    this.onActivate = options.onActivate;
    this.onRetry = options.onRetry;
    this.collapseWrap = options.collapseWrap || null;
    this.lineEls = [];
    this.activeIndex = -1;
    this.abort = new AbortController();
    this.#bind();
  }

  /**
   * @param {Array<{time: number, english: string, chinese?: string}>} lyrics
   */
  render(lyrics) {
    if (!this.display) return;

    if (this.container) this.container.scrollTop = 0;
    this.activeIndex = -1;

    if (!lyrics.length) {
      this.setEmpty('没有歌词数据');
      return;
    }

    const html = lyrics
      .map((lyric, index) => {
        const chinese = lyric.chinese
          ? `<div class="lyric-translation">${escapeHtml(lyric.chinese)}</div>`
          : '';
        return `<div class="lyric-line" data-index="${index}" data-time="${lyric.time}" tabindex="0" role="button" aria-label="播放第 ${index + 1} 句">
            <div class="lyric-text">${escapeHtml(lyric.english)}</div>
            ${chinese}
            <button class="lyric-reveal-btn" type="button" data-reveal="${index}" aria-pressed="false" aria-label="显示第 ${index + 1} 句翻译" title="显示翻译">${EYE_ICON}</button>
          </div>`;
      })
      .join('');

    setHTML(this.display, html);
    this.lineEls = qsa('.lyric-line', this.display);
    this.syncCollapseBtn();
  }

  /**
   * @param {string} message
   * @param {{retry?: boolean}} [options] 是否显示重试按钮
   */
  setEmpty(message, options = {}) {
    if (!this.display) return;
    this.lineEls = [];
    this.activeIndex = -1;
    const retry = options.retry
      ? '<button class="placeholder-retry" type="button">重新加载</button>'
      : '';
    setHTML(this.display, `<p class="placeholder">${escapeHtml(message)}${retry}</p>`);
    this.syncCollapseBtn();
  }

  /**
   * @param {number} index
   */
  highlight(index) {
    if (index === this.activeIndex) return;

    if (this.activeIndex >= 0) {
      removeClass(this.lineEls[this.activeIndex], 'active');
    }

    if (index >= 0) {
      const line = this.lineEls[index];
      if (line) {
        addClass(line, 'active');
        if (this.#shouldScroll(line)) {
          line.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }

    this.activeIndex = index;
  }

  /**
   * @param {string} mode
   * @param {HTMLElement} [toggleBtn]
   */
  applyTranslationMode(mode, toggleBtn) {
    const body = document.body;
    body.classList.toggle(MODE_CLASS.english, mode === 'english');
    body.classList.toggle(MODE_CLASS.chinese, mode === 'chinese');
    body.classList.toggle(MODE_CLASS.blur, mode === 'blur');

    // 离开模糊模式时，把所有"已揭开"的句子恢复原状
    if (mode !== 'blur') this.#clearRevealed();
    this.syncCollapseBtn();

    if (!toggleBtn) return;

    const labels = {
      show: { text: '双', pressed: 'true', label: '显示双语' },
      blur: { text: '糊', pressed: 'mixed', label: '模糊翻译' },
      english: { text: '英', pressed: 'false', label: '仅显示英文' },
      chinese: { text: '中', pressed: 'true', label: '仅显示中文' },
    };
    const ui = labels[mode] || labels.show;
    toggleBtn.textContent = ui.text;
    toggleBtn.setAttribute('aria-pressed', ui.pressed);
    toggleBtn.setAttribute('aria-label', ui.label);
  }

  destroy() {
    this.abort.abort();
    this.lineEls = [];
  }

  #bind() {
    if (!this.display) return;
    const signal = this.abort.signal;

    const activate = (event) => {
      // 点在"取消模糊"按钮上时交给按钮自己处理，不触发播放
      if (event.target.closest('.lyric-reveal-btn')) return;

      const line = event.target.closest('.lyric-line');
      if (!line) return;
      const index = parseInt(line.dataset.index, 10);
      const time = parseFloat(line.dataset.time);
      if (!Number.isFinite(index) || !Number.isFinite(time)) return;
      this.onActivate?.(index, time);
    };

    const toggleReveal = (event) => {
      const btn = event.target.closest('.lyric-reveal-btn');
      if (!btn) return;
      const line = btn.closest('.lyric-line');
      if (!line) return;

      event.stopPropagation();

      const revealed = line.classList.contains('revealed');
      if (revealed) {
        removeClass(line, 'revealed');
      } else {
        addClass(line, 'revealed');
      }

      const index = parseInt(line.dataset.index, 10);
      btn.innerHTML = revealed ? EYE_ICON : EYE_OFF_ICON;
      btn.setAttribute('aria-pressed', revealed ? 'false' : 'true');
      btn.setAttribute('aria-label', `${revealed ? '显示' : '隐藏'}第 ${index + 1} 句翻译`);
      btn.title = `${revealed ? '显示' : '隐藏'}翻译`;

      this.syncCollapseBtn();
    };

    delegate(this.display, 'click', '.lyric-reveal-btn', toggleReveal, { signal });

    if (this.collapseWrap) {
      delegate(this.collapseWrap, 'click', '.collapse-all-btn', (event) => {
        event.stopPropagation();
        this.#clearRevealed();
      }, { signal });
    }

    delegate(this.display, 'click', '.lyric-line', activate, { signal });
    delegate(this.display, 'click', '.placeholder-retry', () => {
      this.onRetry?.();
    }, { signal });
    delegate(this.display, 'keydown', '.lyric-line', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      activate(event);
    }, { signal });
  }

  /**
   * 「全部恢复模糊」按钮只在模糊模式、且确实有句子被揭开时才出现
   */
  syncCollapseBtn() {
    if (!this.collapseWrap) return;
    const isBlur = document.body.classList.contains(MODE_CLASS.blur);
    const lyricsVisible = Boolean(this.display) && !this.display.hidden;
    const anyRevealed = this.lineEls.some((line) => line.classList.contains('revealed'));
    this.collapseWrap.hidden = !(isBlur && lyricsVisible && anyRevealed);
  }

  #clearRevealed() {
    this.lineEls.forEach((line) => {
      removeClass(line, 'revealed');
      const btn = line.querySelector('.lyric-reveal-btn');
      if (!btn) return;
      btn.innerHTML = EYE_ICON;
      btn.setAttribute('aria-pressed', 'false');
      btn.setAttribute('aria-label', `显示第 ${parseInt(line.dataset.index, 10) + 1} 句翻译`);
      btn.title = '显示翻译';
    });

    this.syncCollapseBtn();
  }

  #shouldScroll(line) {
    if (!this.container) return true;
    const containerRect = this.container.getBoundingClientRect();
    const lineRect = line.getBoundingClientRect();
    const pad = containerRect.height * this.scrollThreshold;
    return lineRect.top < containerRect.top + pad || lineRect.bottom > containerRect.bottom - pad;
  }
}
