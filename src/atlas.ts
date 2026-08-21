import { chromium, type Locator, type Page } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import type { Decision } from "./types.js";

export const MACOS_CHROME_COMMAND = `/Applications/Google\\ Chrome.app/Contents/MacOS/Google\\ Chrome \\
  --remote-debugging-port=9222 \\
  --user-data-dir="$HOME/.atlas-chrome-profile"`;

function chromeConnectionError(cdpUrl: string) {
  let location = cdpUrl;
  try {
    const endpoint = new URL(cdpUrl);
    location = endpoint.port ? `port ${endpoint.port} (${cdpUrl})` : cdpUrl;
  } catch {
    // The connection error should still show the original configured value.
  }
  return new Error(
    `Could not connect to Chrome on ${location}.\n\n` +
    `Start Chrome with:\n\n${MACOS_CHROME_COMMAND}`
  );
}

function atlasTabError(atlasUrl: string) {
  return new Error(
    `Chrome connected, but no Atlas tab was found.\n\n` +
    `Open:\n${atlasUrl}\n\n` +
    "Log in and navigate to a verifier task, then run the agent again."
  );
}

async function tabState(page: Page) {
  try {
    return await page.evaluate(() => ({
      visible: document.visibilityState === "visible",
      task: [...document.querySelectorAll("*")].some(
        el => (el.textContent || "").trim() === "Verify what the hands are doing"
      ) && Boolean(document.querySelector("video"))
    }));
  } catch {
    return { visible: false, task: false };
  }
}

export async function connectToAtlas(cdpUrl: string, atlasUrl: string) {
  console.log(`Connecting to Chrome at ${cdpUrl}...`);

  let browser;
  try {
    browser = await chromium.connectOverCDP(cdpUrl, { timeout: 10_000 });
  } catch {
    throw chromeConnectionError(cdpUrl);
  }

  const contexts = browser.contexts();
  if (!contexts.length) {
    throw new Error("No Chrome browser context found in the connected browser.");
  }
  console.log("Connected to existing Google Chrome.");

  let atlasHostname: string;
  try {
    atlasHostname = new URL(atlasUrl).hostname;
  } catch {
    throw new Error(`ATLAS_URL is not a valid URL: ${atlasUrl}`);
  }

  const candidates = contexts
    .flatMap(context => context.pages())
    .filter(page => {
      try {
        return new URL(page.url()).hostname === atlasHostname;
      } catch {
        return false;
      }
    });

  if (!candidates.length) throw atlasTabError(atlasUrl);

  const ranked = await Promise.all(candidates.map(async (page, index) => ({
    page,
    index,
    ...await tabState(page)
  })));
  ranked.sort((a, b) =>
    Number(b.visible && b.task) - Number(a.visible && a.task) ||
    Number(b.visible) - Number(a.visible) ||
    Number(b.task) - Number(a.task) ||
    a.index - b.index
  );

  const page = ranked[0].page;
  console.log(`Found Atlas tab:\n${page.url()}\n`);
  return { browser, context: page.context(), page };
}

async function assertNoSecurityChallenge(page: Page) {
  if (page.isClosed()) throw new Error("The selected Atlas tab was closed. Open it again and restart the agent.");

  let challenge = false;
  try {
    challenge = await page.evaluate(() => {
      const title = document.title;
      const text = (document.body?.innerText || "").slice(0, 20_000);
      return /just a moment|attention required|access denied/i.test(title) ||
        /verify you are human|performing security verification|sorry, you have been blocked|unusual traffic|automation (?:was )?detected/i.test(text);
    });
  } catch {
    if (page.isClosed()) throw new Error("The selected Atlas tab was closed. Open it again and restart the agent.");
    return; // A normal task navigation can replace the execution context briefly.
  }

  if (challenge) {
    throw new Error(
      "Atlas or Cloudflare is showing a security or automation challenge. " +
      "Complete any permitted verification manually in Chrome, then restart the agent. " +
      "The agent will not attempt to bypass it."
    );
  }
}

export async function waitForTask(page: Page) {
  while (true) {
    await assertNoSecurityChallenge(page);
    const headingVisible = await page.getByText(/Verify what the hands are doing/i).first().isVisible().catch(() => false);
    const videoVisible = await page.locator("video").first().isVisible().catch(() => false);
    if (headingVisible && videoVisible) return;
    await page.waitForTimeout(750);
  }
}

function normalize(s: string) {
  return s.replace(/\s+/g, " ").trim();
}

export async function extractLabels(page: Page): Promise<string[]> {
  await assertNoSecurityChallenge(page);
  const result = await page.evaluate(() => {
    return [...document.querySelectorAll("fieldset")].flatMap(fieldset => {
      const buttonTexts = [...fieldset.querySelectorAll("button")]
        .map(button => (button.innerText || button.getAttribute("aria-label") || "").trim());
      if (!buttonTexts.includes("👍") || !buttonTexts.includes("👎")) return [];

      // Atlas renders each clause as a fieldset whose direct children are:
      // an accessible legend, its number, the label container, and the buttons.
      const labelElement = [...fieldset.children].find(element => {
        const text = (element.textContent || "").replace(/\s+/g, " ").trim();
        return element.tagName !== "LEGEND" &&
          !element.querySelector("button") &&
          !/^\d+$/.test(text) &&
          text.length > 0;
      });
      const label = (labelElement?.textContent || "").replace(/\s+/g, " ").trim();
      return label ? [label] : [];
    });
  });

  const cleaned = [...new Set(result.map(normalize))].filter(x =>
    !/^(yes|no|present|missing)$/i.test(x) &&
    !/important action missing/i.test(x)
  );

  if (cleaned.length) return cleaned;

  const decisionButtons = page.locator("button").filter({ hasText: /👍|👎/ });
  if (await decisionButtons.count()) {
    throw new Error("Could not reliably extract label text. Run `npm run inspect` and use the DOM report to tune selectors.");
  }
  return [];
}

export async function captureVideoFrames(page: Page, count: number): Promise<Buffer[]> {
  await assertNoSecurityChallenge(page);
  const video = page.locator("video").first();
  const duration = await video.evaluate((v: HTMLVideoElement) => v.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error(`Invalid video duration: ${duration}`);

  const segmentSlider = page.locator('input[type="range"][aria-label="Segment position"]').first();
  let segmentStart = 0;
  let segmentEnd = duration;
  if (await segmentSlider.count()) {
    const bounds = await segmentSlider.evaluate((slider: HTMLInputElement) => ({
      min: Number(slider.min),
      max: Number(slider.max)
    }));
    if (Number.isFinite(bounds.min) && Number.isFinite(bounds.max) && bounds.max > bounds.min) {
      segmentStart = bounds.min;
      segmentEnd = bounds.max;
    }
  }

  const frames: Buffer[] = [];
  const positions = Array.from(
    { length: count },
    (_, i) => segmentStart + ((i + 0.5) / count) * (segmentEnd - segmentStart)
  );

  for (const t of positions) {
    await video.evaluate((v: HTMLVideoElement, time: number) => {
      v.pause();
      if (Math.abs(v.currentTime - time) >= 0.03) v.currentTime = time;
    }, t);
    await video.waitForFunction(
      (v: HTMLVideoElement, time: number) =>
        !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - time) < 0.03,
      t,
      { timeout: 10_000 }
    );
    await page.waitForTimeout(120);
    frames.push(await video.screenshot({ type: "jpeg", quality: 86 }));
  }
  return frames;
}

async function rowForLabel(page: Page, label: string): Promise<Locator> {
  const text = page.getByText(label, { exact: true }).first();
  await text.waitFor({ state: "visible" });
  const row = text.locator("xpath=ancestor::fieldset[1]");
  if (!await row.count()) throw new Error(`Cannot find action row for: ${label}`);
  return row;
}

export async function applyDecision(page: Page, decision: Decision) {
  await assertNoSecurityChallenge(page);
  for (const item of decision.labels) {
    const row = await rowForLabel(page, item.label);
    const thumbsUp = row.getByRole("button", { name: "👍", exact: true });
    const thumbsDown = row.getByRole("button", { name: "👎", exact: true });
    if (await thumbsUp.count() !== 1 || await thumbsDown.count() !== 1) {
      throw new Error(`Expected one 👍 and one 👎 button for: ${item.label}`);
    }

    if (item.correct) {
      await thumbsUp.click();
    } else {
      await thumbsDown.click();
      if (item.reason && item.reason !== "Other") {
        const reason = page.getByText(item.reason, { exact: true }).last();
        await reason.waitFor({ state: "visible", timeout: 3000 });
        await reason.click();
      }
    }
    await page.waitForTimeout(120);
  }

  const q = page.getByText(/Is any important action missing\?/i).first();
  const qContainer = q.locator("xpath=ancestor::*[.//button[normalize-space()='Yes'] and .//button[normalize-space()='No']][1]");
  if (await qContainer.count()) {
    await qContainer.getByRole("button", { name: decision.important_action_missing ? "Yes" : "No", exact: true }).click();
  }
}

export async function submitCurrentTask(page: Page) {
  await assertNoSecurityChallenge(page);
  const submit = page.getByRole("button", { name: /submit|next|continue/i }).filter({ visible: true }).last();
  if (!await submit.count()) throw new Error("Could not find Submit/Next/Continue button.");
  await submit.click();
}

export async function saveDebug(page: Page, frames: Buffer[], decision: Decision) {
  const dir = path.resolve("debug");
  await fs.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await page.screenshot({ path: path.join(dir, `${stamp}-page.png`), fullPage: true });
  await fs.writeFile(path.join(dir, `${stamp}-decision.json`), JSON.stringify(decision, null, 2));
  await Promise.all(frames.map((f, i) => fs.writeFile(path.join(dir, `${stamp}-frame-${i + 1}.jpg`), f)));
}
