# The Boibible

A private, offline-first daily prayer, micro-prayer, and confession web app (PWA) designed with an Obsidian & Cobalt aesthetic.

## Features
- **Daily Prayer Rotation (`Today`)**: Automatic daily rotation (cycle or shuffle), Quiet Mode, daily check-in rhythm & 7-day dot strip, and auto-saving daily reflection notes.
- **Daily Micro-Prayers / Affirmations**: Interactive **Mantra Repeat Counter** on the Today view with quick shuffle, plus full management under `Prayers → Micro-Prayers`.
- **Shareable Confessions**: Log confessions with categories, timestamps, status lifecycle (**Carried → Confessed → Resolved**), optional **Penance / Resolution checkboxes**, individual sharing, and one-tap **Share Carried Bundle**.
- **Reminders & Calendar Export**: Configure Daily Prayer time and Confession cadence, export recurring `.ics` calendar reminders for native phone alerts, plus in-app overdue nudges and browser notifications.
- **Privacy & Sharing**:
  - **4-Digit PIN Lock** (local SHA-256 hash, zero server)
  - **Discreet Mode** (blurs confessions/reflections with tap-to-peek and swaps the header to *"Daily Notes"*)
  - **Shareable Prayer Links** (`#share=...` one-tap import)
  - **JSON Export / Import** local backups
- **Auto-Loaded Base Content**: Non-destructive sync via `base-content.js` so new base prayers/micro-prayers can be added without overwriting personal edits.

## Install on Phone
- **iPhone (Safari):** Open the live link, tap **Share**, then **Add to Home Screen**.
- **Android (Chrome):** Open the live link, tap **⋮**, then **Install app** / **Add to Home screen**.

All personal prayers, confessions, reflections, and PIN settings stay **100% local in your browser (`localStorage`)**.

## Credits
- **Created by:** pigClay
- **Main influence:** Pastor Jay
