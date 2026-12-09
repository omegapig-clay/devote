// In-app "How Devote Works" Guide & Role-Tailored Quick Tour

const TOURS = {
  acolyte: [
    {
      eyebrow: 'Step 1 of 4 · Daily Practice',
      title: 'Your Daily Sanctuary',
      body: 'Start on Today to read your Daily Prayer, practice your Daily Verse reps, and write a brief reflection. Tap Begin Service for a quiet, paced walkthrough—and if you run a second Service later in the day, Devote automatically brings up an unread prayer.'
    },
    {
      eyebrow: 'Step 2 of 4 · Library & Calendar',
      title: 'Library, Reflections & Streaks',
      body: 'Add your own prayers and verses in the Library, or pause any item to keep it out of daily rotation. Tap the Calendar icon in the top bar anytime to see your active devotion time, daily goal, streaks, and past reflections.'
    },
    {
      eyebrow: 'Step 3 of 4 · Confessions & Flock Board',
      title: 'Confessions, Flock Board & Penance',
      body: 'Log what is on your mind from Carried to Confessed to Resolved. Confessions shared with a Pastor also appear anonymously on their Flock Board (opt in to show your name) where members can tap Amen. Any assigned penance stays strictly private between you and your Pastor.'
    },
    {
      eyebrow: 'Step 4 of 4 · Privacy & Sync',
      title: 'Private by Default',
      body: 'Your prayers, reflections, and confessions stay on your device. From Settings you can add a 4-digit PIN lock, sync privately between your phone and laptop, or connect with a Pastor using a one-time 15-minute invite link.'
    }
  ],
  pastor: [
    {
      eyebrow: 'Step 1 of 4 · Flock Overview',
      title: 'Your Flock Dashboard',
      body: 'Your Flock tab gives you a calm overview of each Acolyte—their daily devotion time, active streak, and a clickable 7-day strip. Tap any day or expand a card to read their prayers, reflections, and shared confessions.'
    },
    {
      eyebrow: 'Step 2 of 4 · Connecting',
      title: 'Inviting Acolytes',
      body: 'Tap + Invite Acolyte to generate a one-time 15-minute link to send to an Acolyte, or open an invite link an Acolyte sends you. Once they join and sync, their name and daily progress appear automatically.'
    },
    {
      eyebrow: 'Step 3 of 4 · Assignments',
      title: 'Assigning Prayers & Verses',
      body: 'Send any saved prayer or verse straight from your Library using Send to Acolyte. You can also expand any Flock card, tap + Prayer or + Verse, and either pick from your Library or write a custom assignment.'
    },
    {
      eyebrow: 'Step 4 of 4 · Community & Oversight',
      title: 'Flock Confessions & Pastor Messages',
      body: 'Open Confessions to review private confessions and assign penance, or switch to Flock Board to read shared Flock confessions, post announcements via + Message Flock, and moderate posts without removing them from private records.'
    }
  ],
  both: [
    {
      eyebrow: 'Step 1 of 4 · Dual Sanctuary',
      title: 'Personal Devotion & Flock Oversight',
      body: 'You have full access to both sides of Devote: Today, Reflections, and the Devotion Calendar for your own daily practice, plus the Flock tab to oversee linked Acolytes.'
    },
    {
      eyebrow: 'Step 2 of 4 · Daily Service',
      title: 'Guided Service & Library',
      body: 'Tap Begin Service on Today for a paced devotional flow. In your Library, you can manage prayers and verses for yourself and send any of them to an Acolyte with Send to Acolyte.'
    },
    {
      eyebrow: 'Step 3 of 4 · Connecting',
      title: 'Pastors & Flock Invites',
      body: 'Use the Pastors shield icon in the top bar to link with your own Pastors or accept incoming assignments, and use + Invite Acolyte on the Flock tab to welcome new Acolytes.'
    },
    {
      eyebrow: 'Step 4 of 4 · Privacy & Sync',
      title: 'Private & Synced Across Devices',
      body: 'Your data stays on your device by default. Visit Settings anytime to enable a per-device 4-digit PIN, link your phone and laptop with Device Sync, or export a backup.'
    }
  ]
};

const FULL_GUIDE_SECTIONS = [
  {
    title: 'Daily Devotion & Guided Service',
    items: [
      '<strong>Today\'s Prayer &amp; Verse:</strong> Devote picks a prayer and verse from your active Library each day. Mark prayers read as you go, or tap a verse to count your daily reps.',
      '<strong>Guided Daily Service:</strong> Tap <em>Begin Service</em> for a quiet, five-step flow (Stillness, Prayer, Verse recitation, Examination, and Seal). Running a second Service on the same day automatically rotates to an unread prayer when available.',
      '<strong>Quiet Mode:</strong> Tap <em>Quiet Mode</em> on any prayer for a distraction-free, full-screen page.'
    ]
  },
  {
    title: 'Library (Prayers & Verses)',
    items: [
      '<strong>Custom &amp; Base Content:</strong> Add your own prayers and verses anytime, tag them by intention, or filter by tag and search.',
      '<strong>Pause from Rotation:</strong> Pause any prayer or verse to keep it saved in your Library without showing up in daily rotation.',
      '<strong>One-Off Sharing &amp; Assignments:</strong> Use <em>Share</em> to send a temporary private link to anyone, or <em>Send to Acolyte</em> (in Disciple / Pastor modes) to deliver it straight to a linked Acolyte\'s inbox.'
    ]
  },
  {
    title: 'Confessions, Flock Board & Penance',
    items: [
      '<strong>Status Lifecycle:</strong> Log what is weighing on you as <em>Carried</em>, move it to <em>Confessed</em> when shared, and mark it <em>Resolved</em> once complete.',
      '<strong>Flock Board (Anonymous by Default):</strong> Confessions shared with a linked Pastor also appear on that Pastor\'s encrypted Flock Board as <em>Anonymous Acolyte</em> unless you opt in to show your name. Members can tap <em>Amen</em> to encourage one another.',
      '<strong>Private Penance:</strong> Assigned penances live in their own <em>Penance</em> sub-tab and are visible only to you and the Pastor who assigned them—never on the group Flock Board.'
    ]
  },
  {
    title: 'Pastors, Disciples & Flock',
    items: [
      '<strong>Role Progression (Acolyte → Disciple → Pastor):</strong> Linked Acolytes can request the <em>Disciple</em> role from Settings, and linked Disciples can request the <em>Pastor</em> role—choosing which Pastor to ask if linked to more than one.',
      '<strong>Two Ways to Connect:</strong> An Acolyte can generate a short one-time 15-minute invite link from the <em>Pastor Link</em> shield menu, or a Pastor can tap <em>+ Invite Acolyte</em> on the <em>Flock</em> tab.',
      '<strong>Pastor Messages &amp; Moderation:</strong> Pastors can post announcements to their Flock via <em>+ Message Flock</em> and remove any post from the group Flock Board while keeping private confessions intact.',
      '<strong>Multi-Pastor Privacy:</strong> When linked to multiple Pastors, each Pastor only sees the prayers they assigned (plus general Base/personal prayers)—never another Pastor\'s private assignments.'
    ]
  },
  {
    title: 'Devotion Calendar & Streaks',
    items: [
      '<strong>Active Time:</strong> Devote counts active foreground time while the app is open and tracks progress toward your daily goal (5, 10, 15, or 30 minutes in Settings).',
      '<strong>Past Days:</strong> Tap any date on the Devotion Calendar to review that day\'s logged time, prayers read, Services completed, and reflection.',
      '<strong>Milestones:</strong> Keep your daily streak going to unlock 7, 14, 21, 30, 60, and 100-day milestones.'
    ]
  },
  {
    title: 'Installing Devote on Your Phone',
    items: [
      '<strong>iPhone (Safari):</strong> Open Devote in Safari, tap the <em>Share</em> icon at the bottom, and choose <em>Add to Home Screen</em>.',
      '<strong>Android (Chrome):</strong> Tap the <em>⋮</em> menu in the top-right corner and choose <em>Install app</em> or <em>Add to Home screen</em>.',
      '<strong>Offline Ready:</strong> Once installed, Devote opens full-screen like a native app and works even without an internet connection.'
    ]
  },
  {
    title: 'Privacy, PIN & How Sync Works',
    items: [
      '<strong>Local First:</strong> Your prayers, verses, confessions, and reflections are stored locally on your device. No account or email is required.',
      '<strong>Per-Device PIN:</strong> Enable a 4-digit PIN lock in Settings. Your PIN stays strictly on that device and is never uploaded.',
      '<strong>Private Links &amp; Device Sync:</strong> When you enable Phone ↔ Laptop Sync or connect with a Pastor, your data is encrypted on your device before it ever leaves—the sync server only holds unreadable ciphertext, and invite links burn automatically after one use or 15 minutes.'
    ]
  }
];

function roleLabel(role) {
  if (role === 'pastor') return 'Pastor Mode';
  if (role === 'both') return 'Disciple Mode';
  return 'Acolyte Mode';
}

export function createGuideController({ getRole }) {
  const modal = document.getElementById('guide-modal');
  const tabTour = document.getElementById('guide-tab-tour');
  const tabFull = document.getElementById('guide-tab-full');
  const panelTour = document.getElementById('guide-panel-tour');
  const panelFull = document.getElementById('guide-panel-full');
  const rolePill = document.getElementById('guide-role-pill');
  const eyebrowEl = document.getElementById('guide-tour-eyebrow');
  const titleEl = document.getElementById('guide-tour-title');
  const bodyEl = document.getElementById('guide-tour-body');
  const dotsEl = document.getElementById('guide-step-dots');
  const prevBtn = document.getElementById('btn-guide-prev');
  const nextBtn = document.getElementById('btn-guide-next');
  const accordionEl = document.getElementById('guide-accordion');
  const closeBtn = document.getElementById('btn-close-guide');

  let activeTab = 'tour';
  let stepIndex = 0;
  let fullRendered = false;

  function getSteps() {
    const r = getRole();
    return TOURS[r] || TOURS.acolyte;
  }

  function renderTourStep() {
    const steps = getSteps();
    if (stepIndex < 0) stepIndex = 0;
    if (stepIndex >= steps.length) stepIndex = steps.length - 1;
    const step = steps[stepIndex];

    if (rolePill) rolePill.textContent = roleLabel(getRole());
    if (eyebrowEl) eyebrowEl.textContent = step.eyebrow;
    if (titleEl) titleEl.textContent = step.title;
    if (bodyEl) bodyEl.textContent = step.body;

    if (dotsEl) {
      dotsEl.innerHTML = steps
        .map((_, idx) => `<span class="guide-dot${idx === stepIndex ? ' is-active' : ''}"></span>`)
        .join('');
    }
    if (prevBtn) prevBtn.hidden = stepIndex === 0;
    if (nextBtn) {
      nextBtn.textContent = stepIndex === steps.length - 1 ? 'Done' : 'Next';
    }
  }

  function renderFullGuide() {
    if (fullRendered || !accordionEl) return;
    accordionEl.innerHTML = FULL_GUIDE_SECTIONS.map((sec, idx) => `
      <details class="guide-section"${idx === 0 ? ' open' : ''}>
        <summary class="guide-section-summary">${sec.title}</summary>
        <ul class="guide-section-list">
          ${sec.items.map((item) => `<li>${item}</li>`).join('')}
        </ul>
      </details>
    `).join('');
    fullRendered = true;
  }

  function switchTab(tab) {
    activeTab = tab === 'full' ? 'full' : 'tour';
    const isTour = activeTab === 'tour';
    if (tabTour) {
      tabTour.classList.toggle('is-active', isTour);
      tabTour.setAttribute('aria-selected', String(isTour));
    }
    if (tabFull) {
      tabFull.classList.toggle('is-active', !isTour);
      tabFull.setAttribute('aria-selected', String(!isTour));
    }
    if (panelTour) panelTour.hidden = !isTour;
    if (panelFull) panelFull.hidden = isTour;

    if (isTour) renderTourStep();
    else renderFullGuide();
  }

  function open(initialTab = 'full') {
    if (!modal) return;
    stepIndex = 0;
    switchTab(initialTab);
    modal.hidden = false;
  }

  function close() {
    if (!modal) return;
    modal.hidden = true;
  }

  function isOpen() {
    return Boolean(modal && !modal.hidden);
  }

  // Bind internal guide controls
  tabTour?.addEventListener('click', () => switchTab('tour'));
  tabFull?.addEventListener('click', () => switchTab('full'));
  closeBtn?.addEventListener('click', close);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });
  prevBtn?.addEventListener('click', () => {
    if (stepIndex > 0) {
      stepIndex -= 1;
      renderTourStep();
    }
  });
  nextBtn?.addEventListener('click', () => {
    const steps = getSteps();
    if (stepIndex < steps.length - 1) {
      stepIndex += 1;
      renderTourStep();
    } else {
      close();
    }
  });

  return { open, close, isOpen };
}
