// Devote Voice & Guidance Library — masculine, liturgical, strong-but-guiding tone

const MORNING_GREETINGS = [
  'Morning offering. Bow your head and begin.',
  'New day, same standard. Present yourself ready to serve.',
  'Rise without excuse. Order your mind before the world asks for it.',
  'First things first — kneel, breathe, and set your posture for the day.',
  'A clean morning builds a steady day. Begin in devotion.',
  'Rise in devotion. Honor those above you.',
  'Present yourself. Begin the day clean.',
  'Before the noise starts, anchor your mind in obedience.',
  'Morning discipline shapes everything that follows. Start well.',
  'Stand ready. Offer the first minutes of your day with focus.'
];

const AFTERNOON_GREETINGS = [
  'Midday watch. Are you holding your place or drifting?',
  'Stay faithful in the small things — that is where discipline lives.',
  'No excuses this afternoon. Keep your head clear and your hands useful.',
  'Pause the noise. Remember who you are here to honor.',
  'Check your posture. Serve without complaint.',
  'Hold your place. Serve without excuse.',
  'Midday watch. Keep your spirit moldable.',
  'Half the day is gone. Finish the second half cleaner than the first.',
  'Steady hands, quiet pride. Stay the course this afternoon.',
  'Do not coast through the afternoon. Re-center and carry on.'
];

const EVENING_GREETINGS = [
  'Evening vespers. Kneel and give an honest account.',
  'Lay down your pride before the night takes hold.',
  'Bring what you carried today to the altar — hold nothing back.',
  'The day is nearly spent. Leave it cleaner than you found it.',
  'End the day in order, not in drift.',
  'Step back from the day and examine it honestly.',
  'Nothing hidden, nothing excused. Close the day in truth.',
  'Evening watch. Settle your ledger before you rest.',
  'Quiet the noise of the day. Return to humility.',
  'Give account of your hours, then lay them down.'
];

const NIGHT_GREETINGS = [
  'Night watch. Rest well so you can serve well tomorrow.',
  'Quiet your mind. Tomorrow will ask for your best.',
  'Still the vessel. Discipline includes knowing when to rest.',
  'All is quiet. Lay down the day and keep the vigil.',
  'Keep the vigil. Quiet your mind.',
  'All is quiet. Tend the vessel for morning.',
  'Release what you cannot fix tonight. Rest in order.',
  'A disciplined night prepares a sharper morning.',
  'Let the day go cleanly. Morning will come soon enough.',
  'Stillness now. Rest so you wake ready.'
];

const MISSED_YESTERDAY_GREETINGS = [
  'You slipped yesterday. No excuses — pick up the rhythm right now.',
  'A missed day is not failure unless you let it become two. Begin.',
  'Back to the altar. Do not dwell on yesterday — show up today.',
  'Yesterday got away from you. Reclaim your footing right here.',
  'The standard did not move while you were away. Step back in.'
];

const CONFESSION_NUDGES = [
  'Do not let pride pile up in the dark. Open Confessions and clear the ledger.',
  'What stays hidden grows heavy. Bring it into the light.',
  'Accountability works best when it is prompt. Take a moment to check in.',
  'Clear what you are carrying before it hardens into habit.',
  'Honesty is lighter than secrecy. Open Confessions and speak plainly.'
];

const STILLNESS_LINES = [
  'Follow the gentle pulse in the background. Drop your shoulders and lay down distraction before you begin.',
  'Eyes steady. Breath slow. Leave your pride at the door before you speak a word.',
  'Arrive fully. Five quiet minutes of real focus beat an hour of drift.',
  'Settle your breathing and quiet the rush. Present yourself cleanly.',
  'Let the noise fall away. Stand or kneel with intention.',
  'Slow your breath until your mind catches up. Then begin.',
  'Do not rush this. Give these minutes your full attention.',
  'Breathe in order, breathe out distraction. Begin when you are centered.'
];

export const MORNING_EXAMINATION_PROMPTS = [
  'One intention you are carrying into today...',
  'What line stuck with you just now?',
  'Set your focus for today in one sentence...',
  'One thing you are committing to today...',
  'What posture do you want to hold today?',
  'One quiet thought before the day begins...'
];

export const LATER_EXAMINATION_PROMPTS = [
  'One honest thought from today...',
  'What stayed with you after praying?',
  'One win today, or one thing to own...',
  'Anything you are laying down tonight...',
  'One line from today worth keeping...',
  'Where did you stay steady today?'
];

export function getExaminationPrompts(date = new Date()) {
  const h = date.getHours();
  return h >= 5 && h < 12 ? MORNING_EXAMINATION_PROMPTS : LATER_EXAMINATION_PROMPTS;
}

const SEAL_COMPLETE_LINES = [
  'Well kept. Carry this quiet discipline into the rest of your day.',
  'You showed up and finished cleanly. Walk out steadier than you walked in.',
  'Quiet obedience compounds. See you back here tomorrow.',
  'Your time is sealed. Live the next few hours like someone who meant every word.',
  'Steady work. Hold this posture when the day gets loud.',
  'Goal met cleanly. Consistency is built one quiet service at a time.'
];

const CALENDAR_BEFORE_GOAL = [
  (rem) => `Stay with it — ${rem} left to light up today's box.`,
  (rem) => `Do not rush out. Give your mind the remaining ${rem}.`,
  (rem) => `${rem} more today to seal your commitment.`,
  (rem) => `Hold steady — ${rem} left to finish today's goal.`
];

const CALENDAR_AFTER_GOAL = [
  'Box lit. Showing up every day is the whole discipline.',
  'Daily goal met. Consistency is built one quiet day at a time.',
  'Well kept today. Keep the rhythm unbroken.',
  'Today is sealed. Carry that steadiness forward.'
];

const MILESTONE_NOTES = {
  100: (tag) => `100 days of devotion${tag}. An unbreakable foundation.`,
  60: (tag) => `60 days unbroken${tag}. Two full months of real discipline.`,
  30: (tag) => `30 days unbroken${tag}. A full month of steady devotion.`,
  21: (tag) => `21 days straight${tag}. Discipline is becoming instinct.`,
  14: (tag) => `14 days straight${tag}. Two weeks of faithful rhythm.`,
  7: (tag) => `7 days unbroken${tag}. A full week of devotion sealed.`
};

const VERSE_TOASTS = [
  'Five times spoken. Let those words sit in your bones.',
  'Verse complete. Carry it with you today.',
  'Well recited. Keep those words close.',
  'Repetitions complete. Hold to what you just spoke.'
];

const PENANCE_TOASTS = [
  'Penance complete. Integrity is keeping your word when nobody is watching.',
  'Debt paid cleanly. You can share Proof now.',
  'Penance completed. Well owned — Proof is ready to share.'
];

const SERVICE_TOASTS = [
  'Daily Service recorded. Walk out steadier than you walked in.',
  'Service complete. Carry this posture forward.',
  'Daily Service sealed. Well done.'
];

const PASTOR_MORNING_GREETINGS = [
  'Good morning. Your Flock is ready whenever you wish to check in.',
  'A quiet morning to look in on your Flock.',
  'Good morning. Everything in your Flock is waiting in order.',
  'Morning. Check in on your Acolytes whenever it suits you.'
];

const PASTOR_AFTERNOON_GREETINGS = [
  'Good afternoon. Your Flock is here whenever you care to review.',
  'Steady afternoon. Check in on today’s devotion at your leisure.',
  'Good afternoon. All shared updates are ready below.',
  'Afternoon. Review your Flock whenever you have a moment.'
];

const PASTOR_EVENING_GREETINGS = [
  'Good evening. Review today’s devotion at your leisure.',
  'Quiet evening. Your Flock’s progress is ready below.',
  'Good evening. Everything shared today is waiting for your eyes.',
  'Evening. Take a calm look at how your Flock held the day.'
];

const PASTOR_NIGHT_GREETINGS = [
  'Quiet night. Everything here will wait for morning.',
  'All is quiet tonight. Review what you wish, then rest well.',
  'Late watch. Your Flock’s updates are waiting whenever you need them.',
  'All is calm tonight. Everything stays in order until tomorrow.'
];

function pick(arr, seed) {
  const idx = ((seed % arr.length) + arr.length) % arr.length;
  return arr[idx];
}

function weaveName(line, name) {
  if (!name) return line;
  const dotIdx = line.indexOf('.');
  if (dotIdx > 0 && dotIdx < 28) {
    return `${line.slice(0, dotIdx)}, ${name}${line.slice(dotIdx)}`;
  }
  return `${name} — ${line}`;
}

export function getDailyGreeting({ date = new Date(), dayNumber = 0, name = '', missedYesterday = false, prayedToday = false }) {
  const h = date.getHours();
  if (missedYesterday && !prayedToday && h >= 5 && h < 22) {
    return weaveName(pick(MISSED_YESTERDAY_GREETINGS, dayNumber), name);
  }
  const bucket =
    h >= 5 && h < 12 ? MORNING_GREETINGS :
    h >= 12 && h < 17 ? AFTERNOON_GREETINGS :
    h >= 17 && h < 22 ? EVENING_GREETINGS :
    NIGHT_GREETINGS;
  return weaveName(pick(bucket, dayNumber), name);
}

export function getPastorGreeting({ date = new Date(), dayNumber = 0, name = '' }) {
  const h = date.getHours();
  const bucket =
    h >= 5 && h < 12 ? PASTOR_MORNING_GREETINGS :
    h >= 12 && h < 17 ? PASTOR_AFTERNOON_GREETINGS :
    h >= 17 && h < 22 ? PASTOR_EVENING_GREETINGS :
    PASTOR_NIGHT_GREETINGS;
  return weaveName(pick(bucket, dayNumber), name);
}

export function getConfessionNudge(dayNumber = 0) {
  return pick(CONFESSION_NUDGES, dayNumber);
}

export function getStillnessLine(dayNumber = 0) {
  return pick(STILLNESS_LINES, dayNumber);
}

export function getSealCompleteLine(dayNumber = 0, goalMins = 5, todayStr = '') {
  return `${pick(SEAL_COMPLETE_LINES, dayNumber)} (${todayStr} · ${goalMins}m goal met)`;
}

export function getCalendarEncourage({ dayNumber = 0, streak = 0, goalMet = false, goalMins = 5, todaySec = 0, remStr = '', name = '' }) {
  const nameTag = name ? `, ${name}` : '';
  if (goalMet) {
    if (MILESTONE_NOTES[streak]) return MILESTONE_NOTES[streak](nameTag);
    if (streak >= 3) {
      return `${streak} days strong${nameTag}. ${pick(CALENDAR_AFTER_GOAL, dayNumber)}`;
    }
    return pick(CALENDAR_AFTER_GOAL, dayNumber);
  }
  if (todaySec === 0) {
    return `Spend ${goalMins} minutes in Devote to light up today${nameTag}.`;
  }
  return pick(CALENDAR_BEFORE_GOAL, dayNumber)(remStr);
}

export function getActionToast(kind, { name = '', streak = 0, goalMins = 5 } = {}) {
  const rand = Math.floor(Math.random() * 100);
  const nameTag = name ? `, ${name}` : '';
  if (kind === 'verse') return pick(VERSE_TOASTS, rand);
  if (kind === 'penance') return pick(PENANCE_TOASTS, rand);
  if (kind === 'service') return pick(SERVICE_TOASTS, rand);
  if (kind === 'goal') {
    if (MILESTONE_NOTES[streak]) return MILESTONE_NOTES[streak](nameTag);
    return `${goalMins} minutes of devotion reached today${nameTag}.`;
  }
  return '';
}
