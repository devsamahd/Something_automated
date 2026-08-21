import { z } from "zod";

export const ReasonSchema = z.enum([
  "Wrong action",
  "Wrong object",
  "Added object",
  "Missed object",
  "Added action",
  "Wrong hand",
  "Grammar / spelling",
  "Other"
]);

export const DecisionSchema = z.object({
  labels: z.array(z.object({
    index: z.number().int().positive(),
    label: z.string(),
    correct: z.boolean(),
    reason: ReasonSchema.nullable(),
    confidence: z.number().min(0).max(1),
    note: z.string().default("")
  })),
  important_action_missing: z.boolean(),
  missing_action_confidence: z.number().min(0).max(1),
  missing_action_note: z.string().default(""),
  overall_confidence: z.number().min(0).max(1)
});

export type Decision = z.infer<typeof DecisionSchema>;
