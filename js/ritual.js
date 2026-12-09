// Guided Daily Service (5-step flexible paced devotion flow) for Devote

import { getExaminationPrompts, getStillnessLine, getSealCompleteLine } from './voice.js?v=121';

export function createRitualController(ctx) {
  let step = 0; // 0: Stillness, 1: Prayer, 2: Verse, 3: Examination, 4: Seal
  let startedAt = 0;
  let prayerIdx = 0;
  let promptIdx = Math.floor(Date.now() / 86400000);
  let verseCooldown = false;
  let verseCooldownTimer = null;
  let recordedThisSession = false;
  let tickInterval = null;
  let breathPhase = 0;
  let breathInterval = null;

  const overlay = () => document.getElementById('ritual-overlay');

  function triggerHaptic(ms = 14) {
    try {
      const s = ctx.getState();
      if (s.settings?.haptics !== false && typeof navigator.vibrate === 'function') {
        navigator.vibrate(ms);
      }
    } catch {}
  }

  function updateElapsedBar() {
    const el = document.getElementById('ritual-elapsed');
    if (!el || !startedAt) return;
    const sec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    const todaySec = ctx.getTodayUsageSeconds();
    const goalSec = ctx.getDailyUsageGoalSeconds();
    const goalMins = Math.round(goalSec / 60);
    el.textContent = todaySec >= goalSec
      ? `Service ${ctx.formatUsageDuration(sec)} · ${goalMins}m goal met ✓`
      : `Service ${ctx.formatUsageDuration(sec)} · Today ${ctx.formatUsageDuration(todaySec)} / ${goalMins}m`;

    if (step === 4) {
      if (!recordedThisSession && typeof ctx.recordServiceCompleted === 'function') {
        recordedThisSession = true;
        ctx.recordServiceCompleted();
      }
      updateSealStatus();
    }
  }

  function updateSealStatus() {
    const todaySec = ctx.getTodayUsageSeconds();
    const goalSec = ctx.getDailyUsageGoalSeconds();
    const goalMins = Math.round(goalSec / 60);
    const pct = Math.min(100, Math.round((todaySec / goalSec) * 100));
    const fill = document.getElementById('ritual-seal-fill');
    const note = document.getElementById('ritual-seal-note');
    const title = document.getElementById('ritual-seal-title');
    if (!fill || !note || !title) return;

    fill.style.width = `${pct}%`;
    const name = ctx.getDisplayUserName();
    const nameTag = name ? `, ${name}` : '';
    if (todaySec >= goalSec) {
      title.textContent = `Devotion sealed${nameTag}.`;
      const dayNum = Math.floor(Date.now() / 86400000);
      note.textContent = getSealCompleteLine(dayNum, goalMins, ctx.formatUsageDuration(todaySec));
    } else {
      const rem = goalSec - todaySec;
      title.textContent = `Almost sealed${nameTag}.`;
      note.textContent = `${ctx.formatUsageDuration(rem)} of quiet stillness left to light up today's ${goalMins}-minute box — linger here as long as you like, or tap Done whenever you're ready.`;
    }
  }

  function startBreathLoop() {
    clearInterval(breathInterval);
    breathPhase = 0;
    const cueEl = document.getElementById('ritual-breath-cue');
    if (cueEl) cueEl.textContent = 'Breathe in slowly...';
    breathInterval = setInterval(() => {
      breathPhase = (breathPhase + 1) % 2;
      const el = document.getElementById('ritual-breath-cue');
      if (el) el.textContent = breathPhase === 0 ? 'Breathe in slowly...' : 'Exhale and let go...';
      if (step === 0) triggerHaptic(10);
    }, 4000);
  }

  function renderStep() {
    // Update step dots
    document.querySelectorAll('#ritual-step-dots .ritual-dot').forEach((dot, idx) => {
      dot.classList.toggle('is-active', idx === step);
      dot.classList.toggle('is-done', idx < step);
    });

    // Show active step panel
    for (let i = 0; i < 5; i++) {
      const panel = document.getElementById(`ritual-step-${i}`);
      if (panel) panel.hidden = i !== step;
    }

    const name = ctx.getDisplayUserName();
    const nameTag = name ? `, ${name}` : '';

    if (step === 0) {
      document.getElementById('ritual-stillness-title').textContent = `Be still${nameTag}.`;
      const subEl = document.querySelector('#ritual-step-0 .ritual-sub');
      if (subEl) subEl.textContent = getStillnessLine(Math.floor(Date.now() / 86400000));
      startBreathLoop();
    } else {
      clearInterval(breathInterval);
    }

    if (step === 1) {
      const active = ctx.getActivePrayers();
      const prayer = active.length > 0 ? active[((prayerIdx % active.length) + active.length) % active.length] : null;
      const nextPrayerBtn = document.getElementById('btn-ritual-another-prayer');
      if (prayer) {
        document.getElementById('ritual-prayer-tag').textContent = prayer.tag || 'Daily Prayer';
        document.getElementById('ritual-prayer-title').textContent = ctx.displayPublic(prayer.title);
        document.getElementById('ritual-prayer-body').textContent = ctx.displayPublic(prayer.body);
        document.getElementById('btn-ritual-prayer-done').textContent = 'Amen';
        nextPrayerBtn.hidden = active.length <= 1;
      } else {
        document.getElementById('ritual-prayer-tag').textContent = 'Prayer';
        document.getElementById('ritual-prayer-title').textContent = 'Quiet Prayer';
        document.getElementById('ritual-prayer-body').textContent = 'Take a quiet moment in personal prayer.';
        document.getElementById('btn-ritual-prayer-done').textContent = 'Amen';
        nextPrayerBtn.hidden = true;
      }
    }

    if (step === 2) {
      renderRitualVerse();
    }

    if (step === 3) {
      const prompts = getExaminationPrompts();
      const input = document.getElementById('ritual-reflection-input');
      input.placeholder = prompts[promptIdx % prompts.length];
      input.value = ctx.getTodayReflection() || '';
    }

    if (step === 4) {
      if (!recordedThisSession && typeof ctx.recordServiceCompleted === 'function') {
        recordedThisSession = true;
        ctx.recordServiceCompleted();
      }
      updateSealStatus();
    }

    updateElapsedBar();
    const ov = overlay();
    if (ov) ov.scrollTop = 0;
  }

  function renderRitualVerse() {
    const mantra = ctx.getDisplayedTodayMantra();
    const quoteEl = document.getElementById('ritual-verse-text');
    const tagEl = document.getElementById('ritual-verse-tag');
    const countEl = document.getElementById('ritual-verse-count');
    const dotsEl = document.getElementById('ritual-rep-dots');
    const tapBtn = document.getElementById('btn-ritual-verse-tap');
    const nextBtn = document.getElementById('btn-ritual-to-examine');

    if (!mantra) {
      tagEl.textContent = 'Verse';
      quoteEl.textContent = 'Hold a quiet intention in your mind.';
      countEl.textContent = '';
      if (dotsEl) dotsEl.innerHTML = '';
      tapBtn.hidden = true;
      nextBtn.classList.add('primary-btn');
      nextBtn.classList.remove('ghost-btn');
      return;
    }

    tapBtn.hidden = false;
    const count = ctx.getMantraProgress(mantra.id);
    const target = Number(mantra.targetReps) || 5;
    const done = count >= target;
    tagEl.textContent = mantra.tag || 'Daily Verse';
    quoteEl.textContent = `“${ctx.displayPublic(mantra.text)}”`;
    countEl.textContent = done
      ? `${count} of ${target} spoken ✓`
      : `${count} of ${target} spoken`;

    if (dotsEl) {
      const dotTotal = Math.min(target, 12);
      dotsEl.innerHTML = Array.from({ length: dotTotal }, (_, i) => {
        const filled = i < count;
        return `<span class="ritual-rep-dot${filled ? ' is-filled' : ''}"></span>`;
      }).join('');
    }

    if (done) {
      tapBtn.textContent = 'Amen ✓';
      tapBtn.disabled = false;
      tapBtn.classList.remove('primary-btn');
      tapBtn.classList.add('ghost-btn', 'is-done');
      nextBtn.classList.remove('ghost-btn');
      nextBtn.classList.add('primary-btn');
    } else {
      tapBtn.textContent = verseCooldown ? 'Breathe...' : 'Amen';
      tapBtn.disabled = verseCooldown;
      tapBtn.classList.add('primary-btn');
      tapBtn.classList.remove('ghost-btn', 'is-done');
      nextBtn.classList.add('ghost-btn');
      nextBtn.classList.remove('primary-btn');
    }
  }

  function open() {
    const ov = overlay();
    if (!ov) return;
    step = 0;
    startedAt = Date.now();
    const { index } = ctx.getDisplayedTodayPrayer();
    const active = ctx.getActivePrayers();
    let startIdx = index || 0;
    if (active.length > 1 && ctx.isPrayerReadInEntry(active[startIdx])) {
      // On a 2nd+ Service the same day, automatically pick the next unread prayer
      for (let offset = 1; offset < active.length; offset++) {
        const candIdx = (startIdx + offset) % active.length;
        if (!ctx.isPrayerReadInEntry(active[candIdx])) {
          startIdx = candIdx;
          break;
        }
      }
    }
    prayerIdx = startIdx;
    verseCooldown = false;
    recordedThisSession = false;
    ov.hidden = false;
    document.body.style.overflow = 'hidden';
    renderStep();
    clearInterval(tickInterval);
    tickInterval = setInterval(updateElapsedBar, 1000);
  }

  function close() {
    const ov = overlay();
    if (ov) ov.hidden = true;
    document.body.style.overflow = '';
    clearInterval(tickInterval);
    clearInterval(breathInterval);
    clearTimeout(verseCooldownTimer);
    verseCooldown = false;
    ctx.onClose();
  }

  function bind() {
    document.getElementById('btn-ritual-restart')?.addEventListener('click', () => {
      step = 0;
      startedAt = Date.now();
      const { index } = ctx.getDisplayedTodayPrayer();
      prayerIdx = index || 0;
      clearTimeout(verseCooldownTimer);
      verseCooldown = false;
      recordedThisSession = false;
      triggerHaptic(12);
      renderStep();
    });
    document.getElementById('btn-ritual-exit')?.addEventListener('click', close);
    document.getElementById('btn-ritual-start-prayer')?.addEventListener('click', () => {
      triggerHaptic(14);
      step = 1;
      renderStep();
    });
    document.getElementById('btn-ritual-another-prayer')?.addEventListener('click', () => {
      const active = ctx.getActivePrayers();
      const curr = active.length > 0 ? active[((prayerIdx % active.length) + active.length) % active.length] : null;
      if (curr && !ctx.isPrayerReadInEntry(curr)) {
        ctx.markPrayerRead(curr);
      }
      prayerIdx++;
      triggerHaptic(12);
      renderStep();
    });
    document.getElementById('btn-ritual-prayer-done')?.addEventListener('click', () => {
      const active = ctx.getActivePrayers();
      const curr = active.length > 0 ? active[((prayerIdx % active.length) + active.length) % active.length] : null;
      if (curr && !ctx.isPrayerReadInEntry(curr)) {
        ctx.markPrayerRead(curr);
      }
      triggerHaptic(16);
      step = 2;
      renderStep();
    });
    document.getElementById('btn-ritual-verse-tap')?.addEventListener('click', () => {
      if (verseCooldown) return;
      ctx.tapMantra();
      triggerHaptic(18);
      verseCooldown = true;
      renderRitualVerse();
      clearTimeout(verseCooldownTimer);
      verseCooldownTimer = setTimeout(() => {
        verseCooldown = false;
        if (step === 2) renderRitualVerse();
      }, 1500);
    });
    document.getElementById('btn-ritual-to-examine')?.addEventListener('click', () => {
      triggerHaptic(14);
      step = 3;
      renderStep();
    });
    document.getElementById('btn-ritual-shuffle-prompt')?.addEventListener('click', () => {
      const prompts = getExaminationPrompts();
      promptIdx = (promptIdx + 1) % prompts.length;
      const input = document.getElementById('ritual-reflection-input');
      if (input) input.placeholder = prompts[promptIdx];
    });
    document.getElementById('ritual-reflection-input')?.addEventListener('input', (e) => {
      ctx.saveReflection(e.target.value);
    });
    document.getElementById('btn-ritual-log-confession')?.addEventListener('click', () => {
      close();
      ctx.openNewConfession();
    });
    document.getElementById('btn-ritual-to-seal')?.addEventListener('click', () => {
      triggerHaptic(18);
      step = 4;
      renderStep();
    });
    document.getElementById('btn-ritual-finish')?.addEventListener('click', () => {
      if (!recordedThisSession && typeof ctx.recordServiceCompleted === 'function') {
        recordedThisSession = true;
        ctx.recordServiceCompleted();
      }
      triggerHaptic(22);
      close();
    });
  }

  return { open, close, bind, isOpen: () => Boolean(overlay() && !overlay().hidden) };
}
