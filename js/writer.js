import { escapeHtml, toRelAsset } from './reader.js';

export function countEnglishWords(text) {
  const cleaned = (text || '').trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

export function renderWritingWorkspace(container, task, ctx) {
  const { savedDraft, onSaveDraft, hideModel = false } = ctx;

  let remainSec = 15 * 60;
  let timerId = null;
  let showModel = false;
  let saveTimer = null;

  const split = document.createElement('div');
  split.className = 'split-pane';

  const leftPane = document.createElement('section');
  leftPane.className = 'pane-left';
  leftPane.setAttribute('aria-label', '写作题干区');

  const rightPane = document.createElement('section');
  rightPane.className = 'pane-right';
  rightPane.setAttribute('aria-label', '作答编辑区');

  split.append(leftPane, rightPane);
  container.appendChild(split);

  // Left: Prompt (text or scan image) + Strategy tips + Optional Model Essay
  function renderLeft() {
    leftPane.innerHTML = '';
    if (task.mode === 'image') {
      const stack = document.createElement('div');
      stack.className = 'scan-stack';
      for (const src of task.images || []) {
        const wrap = document.createElement('div');
        wrap.className = 'scan-img-wrap';
        wrap.innerHTML = `<img class="scan-img" src="${escapeHtml(toRelAsset(src))}" alt="${escapeHtml(task.title)}" />`;
        stack.appendChild(wrap);
      }
      leftPane.appendChild(stack);
    } else {
      const prose = document.createElement('article');
      prose.className = 'passage-prose';
      (task.promptBlocks || []).forEach((blk, idx) => {
        const p = document.createElement('p');
        const label = idx === 0 ? 'Professor' : `Student ${idx}`;
        p.innerHTML = `<span class="p-idx">${label}</span>${escapeHtml(blk)}`;
        prose.appendChild(p);
      });
      leftPane.appendChild(prose);
    }

    if (!hideModel) {
      const panel = document.createElement('div');
      panel.className = 'model-panel';
      const mw = countEnglishWords(task.modelEssay || '');
      panel.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
          <h3>破题思路与高分示范范文</h3>
          <button type="button" class="btn" id="btnToggleModel">${showModel ? '收起范文' : `展开参考范文（${mw} 词）`}</button>
        </div>
        <p style="margin:6px 0 0;font-size:var(--text-sm);color:var(--ink-secondary);">${escapeHtml(task.tips || '')}</p>
        ${showModel ? `<p class="model-essay">${escapeHtml(task.modelEssay || '')}</p>` : ''}
      `;
      panel.querySelector('#btnToggleModel').addEventListener('click', () => {
        showModel = !showModel;
        renderLeft();
      });
      leftPane.appendChild(panel);
    }
  }

  // Right: Countdown timer + Live word counter + Auto-saved textarea
  const hdr = document.createElement('div');
  hdr.className = 'writer-header';

  const wordMeter = document.createElement('div');
  wordMeter.className = 'word-meter';

  const timerWrap = document.createElement('div');
  timerWrap.style.cssText = 'display:flex;align-items:center;gap:8px;';
  const clockEl = document.createElement('span');
  clockEl.className = 'tabular';
  clockEl.style.cssText = 'font-weight:700;font-size:var(--text-base);color:var(--ink);min-width:56px;';
  clockEl.textContent = '15:00';

  const btnTimer = document.createElement('button');
  btnTimer.type = 'button';
  btnTimer.className = 'btn';
  btnTimer.textContent = '开始 15 分钟计时';

  const btnResetClock = document.createElement('button');
  btnResetClock.type = 'button';
  btnResetClock.className = 'btn';
  btnResetClock.textContent = '重置';

  timerWrap.append(clockEl, btnTimer, btnResetClock);
  hdr.append(wordMeter, timerWrap);

  const ta = document.createElement('textarea');
  ta.className = 'writer-textarea';
  ta.placeholder = '在此输入你的 Academic Discussion 英文讨论帖（要求至少 100 词，建议写到 135–160 词：亮立场 + 回应同学观点 + 新论据与具体例子）...';
  ta.value = savedDraft?.text || '';

  const footer = document.createElement('div');
  footer.style.cssText = 'margin-top:10px;display:flex;justify-content:space-between;align-items:center;font-size:var(--text-sm);color:var(--ink-muted);';
  const statusSpan = document.createElement('span');
  statusSpan.textContent = savedDraft?.updatedAt ? `上次保存：${new Date(savedDraft.updatedAt).toLocaleString()}` : '草稿将自动保存到本地';

  const btnCopy = document.createElement('button');
  btnCopy.type = 'button';
  btnCopy.className = 'btn';
  btnCopy.textContent = '复制正文';
  btnCopy.addEventListener('click', () => {
    navigator.clipboard?.writeText(ta.value || '');
    btnCopy.textContent = '已复制';
    setTimeout(() => { btnCopy.textContent = '复制正文'; }, 1200);
  });
  footer.append(statusSpan, btnCopy);

  rightPane.append(hdr, ta, footer);

  function updateMeter() {
    const wc = countEnglishWords(ta.value);
    wordMeter.textContent = `当前字数：${wc} / 100 词${wc >= 100 ? '（已达标）' : ''}`;
    wordMeter.classList.toggle('pass', wc >= 100);
  }

  ta.addEventListener('input', () => {
    updateMeter();
    clearTimeout(saveTimer);
    statusSpan.textContent = '正在保存草稿...';
    saveTimer = setTimeout(() => {
      const wc = countEnglishWords(ta.value);
      onSaveDraft(task.id, ta.value, wc);
      statusSpan.textContent = `已自动保存（${wc} 词 · ${new Date().toLocaleTimeString()}）`;
    }, 800);
  });

  function renderClock() {
    const m = Math.floor(remainSec / 60);
    const s = remainSec % 60;
    clockEl.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    clockEl.style.color = remainSec <= 120 ? 'var(--err)' : 'var(--ink)';
  }

  btnTimer.addEventListener('click', () => {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
      btnTimer.textContent = '继续计时';
    } else {
      btnTimer.textContent = '暂停计时';
      timerId = setInterval(() => {
        if (remainSec > 0) {
          remainSec -= 1;
          renderClock();
        } else {
          clearInterval(timerId);
          timerId = null;
          btnTimer.textContent = '时间到';
        }
      }, 1000);
    }
  });

  btnResetClock.addEventListener('click', () => {
    clearInterval(timerId);
    timerId = null;
    remainSec = 15 * 60;
    btnTimer.textContent = '开始 15 分钟计时';
    renderClock();
  });

  updateMeter();
  renderLeft();

  return {
    destroy() {
      clearInterval(timerId);
      clearTimeout(saveTimer);
    },
  };
}
