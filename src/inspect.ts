import { config } from "./config.js";
import { connectToAtlas, waitForTask } from "./atlas.js";
import fs from "node:fs/promises";

async function main() {
  const { page } = await connectToAtlas(config.chromeCdpUrl, config.atlasUrl);
  await waitForTask(page);

  const report = await page.evaluate(() => ({
    url: location.href,
    buttons: [...document.querySelectorAll("button")].map((b, i) => ({ i, text: (b.innerText || b.getAttribute("aria-label") || "").trim() })),
    fieldsets: [...document.querySelectorAll("fieldset")].map((fieldset, i) => ({
      i,
      children: [...fieldset.children].map(element => ({
        tag: element.tagName,
        text: (element.textContent || "").replace(/\s+/g, " ").trim()
      }))
    })),
    videos: [...document.querySelectorAll("video")].map((v: any, i) => ({ i, duration: v.duration, currentTime: v.currentTime, src: v.currentSrc || v.src })),
    text: document.body.innerText
  }));

  await fs.writeFile("atlas-dom-report.json", JSON.stringify(report, null, 2));
  await page.screenshot({ path: "atlas-inspect.png", fullPage: true });
  console.log("Saved atlas-dom-report.json and atlas-inspect.png");
  console.log("Chrome and all of its tabs will remain open.");
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.log(`\nReceived ${signal}; stopping without closing Chrome.`);
    process.exit(signal === "SIGINT" ? 130 : 143);
  });
}

main()
  .then(() => process.exit(0))
  .catch(error => {
    console.error(`\nERROR: ${error instanceof Error ? error.message : String(error)}`);
    console.log("Chrome and all of its tabs remain open.");
    process.exit(1);
  });
