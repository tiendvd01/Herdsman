// Prepares a compaction while Claude works: the summary of the conversation is written in the background, so that Claude
// only has to add what happened since when it compacts. Every failure here ends in a compaction as Claude does it alone.

/** The part of the size at which Claude compacts by itself from which the summary is written. */
const START = 0.75;
/** Claude cuts what one hook adds at 10,000 characters, so the text goes in with several. */
const PART = 9_500;
const PARTS = 4;

const QUESTION = 'Write a summary of the conversation so far. It will stand in place of everything above, together with a second note about what happened after this point, and you will go on with the work from the two. You have no tools here. '
  + 'Keep every request of the user word for word, with all of its conditions and where it ends; decisions and their reasons; the files, commands and values that count; and what is done so far, with the result of the last step. '
  + 'The work goes on after this point, so do not write a next step. Stay under 35000 characters. Answer with the summary only.';

const summary = ({ step, text }) => `Summary of the first part of this conversation, up to and including ${step}. The summary above tells what happened after that, and it is the newer one. The requests of the user below still stand until all of them are done.\n\n${text}`;

// Without the word <summary>, Claude often leaves the block out, and Claude Code asks for the whole summary again.
const instructions = ({ step }) => `A complete summary of this conversation up to and including ${step} is already written and will be put right after yours. Do not repeat any of it. Skip the analysis and the sections named above, and answer with one <summary> block only. `
  + 'In it, write the request of the user that you are working on word for word, what happened after that with every value and decision that counts, what is still left to do, and the exact next step.';

/**
 * @param {{ask: (question: string) => Promise<{response: string, synthetic?: boolean}|null>,
 *   saved?: {session: string, step: string, text: string}, save: (summary?: object) => void}} ctx
 */
export function prepareCompactions({ ask, saved, save }) {
  /** What is written ahead for the next compaction: up to which step it goes, and in which session of Claude. */
  let ready = saved;
  /** The summary that the running compaction uses. */
  let used;
  /** The session for which a summary was asked since the last compaction. */
  let asked;
  /** Goes up when the conversation that a question is about is gone. */
  let round = 0;

  function keep(value) {
    if (!value && !ready) return;
    ready = value;
    save(value);
  }

  return {
    hooks: {
      PreCompact: [{ hooks: [async ({ agent_id, session_id, custom_instructions }) => {
        if (agent_id) return {};
        round++;
        // The user said what to keep, so Claude has to look at the whole conversation.
        used = ready?.session === session_id && !custom_instructions?.trim() ? ready : undefined;
        return used ? { systemMessage: instructions(used) } : {};
      }] }],
      SessionStart: [{ matcher: 'compact', hooks: Array.from({ length: PARTS }, (_, part) => async ({ agent_id }) => {
        const additionalContext = !agent_id && used ? summary(used).slice(part * PART, (part + 1) * PART) : '';
        return additionalContext ? { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } } : {};
      }) }],
    },
    /** A reply of the main conversation is in, which holds `tokens` by now. `step` is the last one that Claude knew when it replied. */
    async reached({ tokens, compactsAt, session, step }) {
      if (!step || !compactsAt || !(tokens >= compactsAt * START) || asked === session || ready?.session === session) return;
      asked = session;
      const started = round;
      try {
        const answer = await ask(QUESTION);
        if (started !== round || !answer?.response || answer.synthetic) return;
        const next = { session, step, text: answer.response };
        if (summary(next).length <= PART * PARTS) keep(next);
      } catch {
        // The next compaction is one without a prepared summary.
      }
    },
    /** The conversation is no longer the one that was summarized. */
    forget() {
      round++;
      asked = undefined;
      keep(undefined);
    },
  };
}
