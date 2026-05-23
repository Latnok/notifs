import type { EvaluationInput, Preference, QuietHours } from "../domain/types.js";

export const requireUserId = (params: unknown): string => {
  const userId = (params as { id?: unknown }).id;
  if (typeof userId !== "string" || userId.trim() === "") {
    throw new Error("user id is required");
  }
  return userId;
};

export type PreferencesUpdateBody = {
  preferences?: Preference[];
  quietHours?: QuietHours;
};

export const validatedPreferencesUpdate = (body: unknown): PreferencesUpdateBody => body as PreferencesUpdateBody;

export const validatedEvaluationInput = (body: unknown): EvaluationInput => body as EvaluationInput;
