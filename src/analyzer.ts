import OpenAI from "openai";
import { DecisionSchema, type Decision } from "./types.js";
import { SYSTEM_PROMPT } from "./prompt.js";

export class Analyzer {
  private client: OpenAI;
  constructor(apiKey: string, private model: string) {
    this.client = new OpenAI({ apiKey });
  }

  async analyze(labels: string[], frames: Buffer[]): Promise<Decision> {
    const content: any[] = [
      {
        type: "input_text",
        text: `${SYSTEM_PROMPT}\n\nProposed labels:\n${labels.map((x, i) => `${i + 1}. ${x}`).join("\n")}\n\nThe attached images are chronological frames from the same short video segment.`
      }
    ];

    for (const frame of frames) {
      content.push({
        type: "input_image",
        image_url: `data:image/jpeg;base64,${frame.toString("base64")}`,
        detail: "high"
      });
    }

    const response = await this.client.responses.create({
      model: this.model,
      input: [{ role: "user", content }]
    });

    let text = response.output_text.trim();
    text = text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const parsed = JSON.parse(text);
    return DecisionSchema.parse(parsed);
  }
}
