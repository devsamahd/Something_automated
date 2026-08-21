# Atlas Verifier Agent — Mac MVP

A local TypeScript/Playwright agent that:

1. attaches over Chrome DevTools Protocol (CDP) to an Atlas tab already open in installed Google Chrome;
2. reads the proposed action labels;
3. seeks through the task video and captures chronological frames;
4. asks a vision-capable OpenAI model to judge each label;
5. pauses on low-confidence tasks;
6. optionally clicks the decisions;
7. optionally submits and moves to the next task.

## Safety defaults

The first run is deliberately **analysis-only**:

- `APPLY_CLICKS=false`
- `AUTO_SUBMIT=false`
- `LOOP=false`
- `CONFIDENCE_THRESHOLD=0.93`

Turn features on one at a time after you verify the model behaves correctly on your tasks.

## Install on macOS

Requirements: Node.js 20+ and an OpenAI API key.

```bash
cd atlas-verifier-agent
npm install
cp .env.example .env
```

Edit `.env` and set:

```env
OPENAI_API_KEY=your_key_here
```

The agent does not launch Playwright Chromium and does not create a browser profile. It connects to the installed Google Chrome instance that you start yourself.

## Start Chrome and run the agent

Use this sequence each time:

```bash
# 1. Completely close the dedicated Atlas Chrome window if already open.

# 2. Launch installed Google Chrome for Atlas automation.
/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
  --remote-debugging-port=9222 \
  --user-data-dir="$HOME/.atlas-chrome-profile"

# 3. In that Chrome window:
#    - open https://audit.atlascapture.io/
#    - complete Cloudflare verification manually
#    - log in manually
#    - open a verifier task

# 4. In another Terminal:
cd atlas-verifier-agent
npm run dev
```

Keep that Chrome window open while the agent is running. The agent finds the existing Atlas task tab and operates only on that tab; it does not navigate a new tab, close Chrome, or touch unrelated tabs.

`$HOME/.atlas-chrome-profile` is a dedicated Chrome profile, separate from your normal profile. Because the same directory is reused, the Atlas login should persist across runs when the site session remains valid. You normally need to complete Cloudflare and log in only when that saved session expires.

Do not use your default Chrome profile for remote debugging. The command above starts actual installed Google Chrome with the required dedicated profile.

## Connection settings

The relevant `.env` values are:

```env
CHROME_CDP_URL=http://127.0.0.1:9222
ATLAS_URL=https://audit.atlascapture.io
```

If `CHROME_CDP_URL` is omitted, the agent uses `http://127.0.0.1:9222`. `ATLAS_URL` identifies which existing tab to select; the agent does not automatically navigate to it.

When more than one Atlas tab is open, the agent prefers the visible task tab. If active state cannot be detected, it prefers a task tab and then the first matching Atlas tab. It prints the selected URL before doing any work.

## Recommended rollout

### Stage 1 — analysis only

```env
APPLY_CLICKS=false
AUTO_SUBMIT=false
LOOP=false
```

Run `npm run dev`. Compare the terminal decision with what you would choose manually.

### Stage 2 — let it click, but you submit

```env
APPLY_CLICKS=true
AUTO_SUBMIT=false
LOOP=false
```

It selects 👍/👎, error reason, and Yes/No. You inspect the page and submit yourself.

### Stage 3 — one fully automatic task

```env
APPLY_CLICKS=true
AUTO_SUBMIT=true
LOOP=false
```

### Stage 4 — continuous mode

Only after substantial testing:

```env
APPLY_CLICKS=true
AUTO_SUBMIT=true
LOOP=true
```

Any label below the confidence threshold stops the loop and leaves the task on screen for manual review.

## Model choice

Default is `gpt-5.6-terra`, which is a sensible balance for repeated multimodal work. You can change `MODEL` in `.env`.

For cheaper testing, try a lower-cost vision-capable model available to your API account. For difficult hand/object distinctions, use the stronger model and compare accuracy before optimizing cost.

## Debug files

Every analyzed task creates a `debug/` bundle containing:

- full page screenshot;
- each extracted video frame;
- model decision JSON.

This makes mistakes reproducible and lets us improve the prompt based on real examples.

## If the Atlas DOM changes

Run:

```bash
npm run inspect
```

It saves:

- `atlas-dom-report.json`
- `atlas-inspect.png`

Those reveal the current buttons, visible page text, and video element. They can be used to adjust selectors without guessing.

`npm run inspect` uses the same CDP connection and existing Atlas tab. It also leaves Chrome open.

## Connection troubleshooting

If the agent cannot reach Chrome on port 9222, completely close the dedicated Chrome window and start it again with the exact command above. If Chrome connects but no Atlas tab is found, open `https://audit.atlascapture.io/`, log in, navigate to a verifier task, and rerun the agent.

Cloudflare verification, CAPTCHA, and login are always manual. The agent contains no fingerprint spoofing, challenge solving, or anti-detection behavior. If a security or automation challenge appears while it is running, it stops with an error and leaves Chrome open.

## Important

Use automation only where the platform permits it. This project intentionally starts in human-review mode rather than silently submitting work. Pressing Ctrl+C stops only the Node agent; it does not close the connected Chrome window or any tabs.
