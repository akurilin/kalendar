# Kalendar

Stop bouncing back and forth between Gmail and Google Calendar just to type out a few meeting times.

Kalendar is a browser extension that slides your week calendar right over Gmail's unused right-hand space. Click or drag across open windows, see them formatted in one or two timezones, and drop them straight into your reply.

![Kalendar side-by-side in Gmail](docs/screenshots/gmail-overlay.png)

## Why it exists

Suggesting meeting times over email usually means flipping tabs, mentally converting between timezones, checking both work and personal calendars, and typing out dates by hand.

With Kalendar:
- **See your full week next to your email** — press `Cmd+Shift+K` (or click the **Kalendar** tab on the right edge of Gmail) to open a resizable week grid.
- **Click or drag to pick availability** — pick a single slot or drag across open hours; back-to-back slots merge into a single range automatically.
- **Format for two timezones at once** — share times in both your timezone and theirs (e.g. `10:30–11:30am ET (7:30–8:30am PT)`), grouped cleanly by day.
- **Combine multiple Google accounts** — connect work and personal Google accounts together and toggle individual calendars on or off anytime.
- **Insert straight into Gmail** — drops the formatted times right where your cursor is (or copies to clipboard on any other site).

### Multi-Account Calendar Toggles

Switch individual calendars or entire Google accounts on and off right inside Gmail, or manage them from the Setup page.

![Multi-account calendar dropdown in Gmail](docs/screenshots/multi-account-calendars.png)

![Kalendar Setup page with multiple accounts and calendar toggles](docs/screenshots/options-page.png)

## Getting Started

```bash
npm install
npm run build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `dist/` folder.
3. Open Gmail and press `Cmd+Shift+K` (`Ctrl+Shift+K` on Windows/Linux).
4. Try **Demo Mode** right away, or click **Open Setup** — the built-in setup page walks you through connecting your Google account(s) in a couple of minutes.
