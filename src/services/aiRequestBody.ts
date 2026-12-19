/**
 * Bodies of Vaulto AI requests, kept pure so they are unit-tested
 * (tests/widgetSchema.test.cjs).
 */

/** Body of /ai/improve for an instruction; `model` only when one is asked for. */
export const buildInstructionBody = (text: string, instruction: string, json: boolean, model?: string): string =>
    JSON.stringify({ text, prompt: instruction, json_mode: json, ...(model ? { model } : {}) });

/**
 * Widgets go to a larger cloud model than the default: on hard requests (several things
 * at once, things the app cannot do) the small one built 50% right and faked data, a
 * larger one 80% and never faked (reports, 2026-12-19). Built once, never again.
 * The gateway accepts only models it allows and ignores other names (then picks by
 * length), so an older gateway that does not know this one still answers.
 */
export const WIDGET_CLOUD_MODEL = 'gpt-6-luna';
