import { config } from "./config.js";
import { Analyzer } from "./analyzer.js";
import { applyDecision, captureVideoFrames, connectToAtlas, extractLabels, saveDebug, submitCurrentTask, waitForTask } from "./atlas.js";

function exitWithoutClosingChrome(code: number): never {
  console.log("The agent has disconnected. Your Chrome window and tabs remain open.");
  process.exit(code);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.log(`\nReceived ${signal}; stopping the agent without closing Chrome.`);
    exitWithoutClosingChrome(signal === "SIGINT" ? 130 : 143);
  });
}

async function main() {
  if (!config.apiKey) {
    throw new Error("Missing OPENAI_API_KEY. Copy .env.example to .env and add your key.");
  }

  const analyzer = new Analyzer(config.apiKey, config.model);
  const { page } = await connectToAtlas(config.chromeCdpUrl, config.atlasUrl);
  await waitForTask(page);
  console.log("Atlas session appears authenticated.");
  console.log("Ready to analyze current task.\n");

  console.log("Atlas Verifier Agent started.");
  console.log(`Mode: ${config.applyClicks ? "APPLY CLICKS" : "ANALYZE ONLY"}; auto-submit=${config.autoSubmit}; threshold=${config.confidenceThreshold}`);

  let taskNo = 0;
  while (true) {
    taskNo++;
    await waitForTask(page);
    console.log(`\n--- Task ${taskNo} ---`);

    const labels = await extractLabels(page);
    if (!labels.length) throw new Error("No labels found on task page.");
    console.log("Labels:", labels);

    const frames = await captureVideoFrames(page, config.frameCount);
    console.log(`Captured ${frames.length} video frames.`);

    const decision = await analyzer.analyze(labels, frames);
    console.dir(decision, { depth: null });
    await saveDebug(page, frames, decision);

    const lowConfidence = decision.overall_confidence < config.confidenceThreshold ||
      decision.labels.some(x => x.confidence < config.confidenceThreshold) ||
      decision.missing_action_confidence < config.confidenceThreshold;

    if (lowConfidence) {
      console.warn(`PAUSED: confidence below ${config.confidenceThreshold}. Review this task manually.`);
      await page.bringToFront();
      break;
    }

    if (!config.applyClicks) {
      console.log("Analysis complete. APPLY_CLICKS=false, so nothing was clicked.");
      break;
    }

    await applyDecision(page, decision);
    console.log("Decisions applied to page.");

    if (!config.autoSubmit) {
      console.log("AUTO_SUBMIT=false. Review the selected answers and submit manually.");
      break;
    }

    await submitCurrentTask(page);
    console.log("Task submitted.");

    if (!config.loop) break;
    await page.waitForTimeout(1200);
  }
}

main()
  .then(() => exitWithoutClosingChrome(0))
  .catch(error => {
    console.error(`\nERROR: ${error instanceof Error ? error.message : String(error)}`);
    exitWithoutClosingChrome(1);
  });
