/**
 * Builds a widget from words: the provider chosen in Settings (Vaulto AI with
 * the cloud consent, the person's own key, or the on-device model), then the
 * validator. AI is needed only here; the saved widget never calls it again.
 */
import { generateWidgetJson } from '../services/AIService';
import { getEffectiveAIProvider, isLocalLLMReady } from '../services/effectiveProvider';
import { getErrorMessage } from '../utils/errorMessage';
import i18n from 'i18next';
import { buildWidgetInstruction, buildWidgetRequest, WIDGET_JSON_SCHEMA } from './widgetPrompt';
import { parseWidgetReply, type ValidationIssue, type WidgetSchema } from './widgetSchema';

export type WidgetGeneration =
    | { ok: true; schema: WidgetSchema; warnings: ValidationIssue[]; onDevice: boolean }
    | { ok: false; reason: 'invalid' | 'consent' | 'failed'; message: string; canTryOnDevice: boolean };

const isLocal = (provider: unknown) => provider === 'local' || provider === 'local_llm';

export async function generateWidget(
    description: string,
    options: { current?: WidgetSchema; onDeviceOnly?: boolean } = {},
): Promise<WidgetGeneration> {
    const provider = options.onDeviceOnly ? 'local' : await getEffectiveAIProvider();
    const onDevice = isLocal(provider);
    const canTryOnDevice = !onDevice && (await isLocalLLMReady());
    // The app's language, not the description's: the widget is read in the app's words.
    const language = i18n.language || 'en';
    const instruction = buildWidgetInstruction(new Date(), language);
    const request = buildWidgetRequest(description, options.current, language);
    let lastError = '';
    // A reply that is not a usable widget is asked for once more: small models slip.
    for (let attempt = 0; attempt < 2; attempt++) {
        let raw: string;
        try {
            raw = await generateWidgetJson(instruction, request, { jsonSchema: WIDGET_JSON_SCHEMA, onDeviceOnly: onDevice });
        } catch (error) {
            const name = (error as { name?: string } | null)?.name;
            return {
                ok: false,
                reason: name === 'CloudAIConsentRequired' ? 'consent' : 'failed',
                message: getErrorMessage(error),
                canTryOnDevice,
            };
        }
        const result = parseWidgetReply(raw);
        if (result.ok) {
            // Privacy switches are the person's, never the model's: kept from the widget being changed.
            const { includeProtected: _p, titlesWhenLocked: _t, ...schema } = result.schema;
            const kept = {
                ...schema,
                ...(options.current?.privacy === 'counts' ? { privacy: 'counts' as const } : {}),
                ...(options.current?.includeProtected ? { includeProtected: true } : {}),
                ...(options.current?.titlesWhenLocked ? { titlesWhenLocked: true } : {}),
            };
            return { ok: true, schema: kept, warnings: result.warnings, onDevice };
        }
        lastError = result.errors.map(issue => issue.code).join(', ');
    }
    return { ok: false, reason: 'invalid', message: lastError, canTryOnDevice };
}
