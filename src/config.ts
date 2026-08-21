import "dotenv/config";

const bool = (v: string | undefined, fallback = false) =>
  v == null ? fallback : ["1", "true", "yes", "on"].includes(v.toLowerCase());

export const config = {
  apiKey: process.env.OPENAI_API_KEY ?? "",
  atlasUrl: process.env.ATLAS_URL ?? "https://audit.atlascapture.io",
  model: process.env.MODEL ?? "gpt-5.6-terra",
  frameCount: Number(process.env.FRAME_COUNT ?? 8),
  confidenceThreshold: Number(process.env.CONFIDENCE_THRESHOLD ?? 0.93),
  applyClicks: bool(process.env.APPLY_CLICKS, false),
  autoSubmit: bool(process.env.AUTO_SUBMIT, false),
  loop: bool(process.env.LOOP, false),
  chromeCdpUrl: process.env.CHROME_CDP_URL ?? "http://127.0.0.1:9222"
};
