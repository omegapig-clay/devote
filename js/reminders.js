// RFC 5545 .ics calendar reminder exports & file download helpers for Devote

export function buildIcsContent({ uid, summary, description, timeStr, rrule }) {
  const [hh, mm] = (timeStr || '08:00').split(':').map((n) => parseInt(n, 10) || 0);
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0);
  if (start.getTime() < now.getTime()) {
    start.setDate(start.getDate() + 1);
  }

  const pad = (n) => String(n).padStart(2, '0');
  const dtStartLocal =
    `${start.getFullYear()}${pad(start.getMonth() + 1)}${pad(start.getDate())}` +
    `T${pad(start.getHours())}${pad(start.getMinutes())}00`;
  const dtStampUtc =
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`;

  const appUrl = `${window.location.origin}${window.location.pathname}`;
  const safeDesc = `${description}\\nOpen Devote: ${appUrl}`;

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Devote//Daily Reminders//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}@devote`,
    `DTSTAMP:${dtStampUtc}`,
    `DTSTART:${dtStartLocal}`,
    'DURATION:PT10M',
    `RRULE:${rrule}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${safeDesc}`,
    `URL:${appUrl}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${summary}`,
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
}

export function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportPrayerReminderIcs(settings, showToast) {
  const timeStr = settings.prayerReminderTime || '08:00';
  const ics = buildIcsContent({
    uid: 'daily-prayer-reminder',
    summary: 'Devote — Daily Prayer',
    description: 'Take a quiet moment for your daily prayer and daily verse.',
    timeStr,
    rrule: 'FREQ=DAILY'
  });
  downloadFile('devote-daily-prayer.ics', ics, 'text/calendar;charset=utf-8');
  showToast('Prayer reminder (.ics) downloaded.');
}

export function exportConfessionReminderIcs(settings, showToast) {
  const cadence = settings.confessionCadence || 'every3';
  if (cadence === 'off') {
    showToast('Set a Confession cadence first (Daily, Every 3 Days, or Weekly).');
    return;
  }
  const timeStr = settings.confessionReminderTime || '21:00';
  const day = settings.confessionDay || 'SU';
  const rrule =
    cadence === 'daily'
      ? 'FREQ=DAILY'
      : cadence === 'every3'
      ? 'FREQ=DAILY;INTERVAL=3'
      : `FREQ=WEEKLY;BYDAY=${day}`;

  const ics = buildIcsContent({
    uid: 'confession-checkin-reminder',
    summary: 'Devote — Confession Check-In',
    description: 'Check in, log what you are carrying, and review any pending resolutions.',
    timeStr,
    rrule
  });
  downloadFile('devote-confession-reminder.ics', ics, 'text/calendar;charset=utf-8');
  showToast('Confession reminder (.ics) downloaded.');
}
