// The ba.md sections every analysis needs (impact groups, the classification check), for fixtures
// that test something else.
import { IMPACT_GROUPS } from '../../plugin/scripts/lib/bachecks.mjs';

export const BA_SECTIONS = `\n## Impact groups\n${IMPACT_GROUPS.map((g) => `- ${g}: none — not touched by this ticket`).join('\n')}\n## Can the data tell them apart\n- no rule depends on a classification — test fixture\n`;
