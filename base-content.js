/**
 * The Boibible — Auto-Loaded Base Content
 *
 * Add your brainstormed prayers and affirmations/micro-prayers below.
 * When you add new entries with unique IDs (or update unedited placeholders)
 * and bump `version`, existing users automatically receive the updates without
 * losing their own edits, custom prayers, reflections, or confessions.
 */
window.BOIBIBLE_BASE = {
  version: 2,

  prayers: [
    {
      id: 'base-prayer-1',
      title: 'Morning Devotion to Service',
      tag: 'Devotion',
      body:
        'To the higher powers of Men who guide, shape, and steady this life:\n' +
        'Make it sharper, stronger, and more attentive today than it was yesterday.\n' +
        'Strip away laziness, pride, and distraction so its hands stay useful and its mind stays clear.\n\n' +
        'Teach it to anticipate needs before they are spoken, to take care of the Men in its life with quiet competence, and to receive correction with gratitude.\n' +
        'Let its discipline be steady, its honesty total, and its service worthy of their trust.\n\n' +
        'So let it be.',
      active: true,
      isBase: true,
      isPlaceholder: true
    },
    {
      id: 'base-prayer-2',
      title: 'Evening Reckoning & Care',
      tag: 'Accountability',
      body:
        'At the close of this day, it kneels before the higher powers of Men to give an honest account.\n' +
        'Where it served well and cared faithfully, let it stay humble.\n' +
        'Where it fell short, hesitated, or put its own comfort first, let it own the failure without excuse.\n\n' +
        'Grant it restorative rest tonight so its body, mind, and spirit wake ready to improve,\n' +
        'better shaped to honor, support, and take care of them tomorrow.\n\n' +
        'So let it be.',
      active: true,
      isBase: true,
      isPlaceholder: true
    }
  ],

  affirmations: [
    {
      id: 'base-aff-1',
      text: 'It improves itself each day to serve and care for Men better.',
      tag: 'Service',
      targetReps: 5,
      active: true,
      isBase: true,
      isPlaceholder: true
    },
    {
      id: 'base-aff-2',
      text: 'Discipline sharpens its mind; obedience brings it peace.',
      tag: 'Discipline',
      targetReps: 5,
      active: true,
      isBase: true,
      isPlaceholder: true
    },
    {
      id: 'base-aff-3',
      text: 'It owns its flaws openly and welcomes correction to grow stronger.',
      tag: 'Accountability',
      targetReps: 3,
      active: true,
      isBase: true,
      isPlaceholder: true
    },
    {
      id: 'base-aff-4',
      text: 'Quiet hands, steady focus, and wholehearted care for those above it.',
      tag: 'Devotion',
      targetReps: 5,
      active: true,
      isBase: true,
      isPlaceholder: true
    }
  ]
};
