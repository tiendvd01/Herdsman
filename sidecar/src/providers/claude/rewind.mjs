import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';

async function hasPrompt(cwd, sessionId, id) {
  const messages = await getSessionMessages(sessionId, { dir: cwd });
  return messages.some((message) => message.type === 'user' && message.uuid === id);
}

/**
 * The journal of an edit. Claude gets the shorter conversation together with the new message, so the log only follows
 * when Claude has that message. Until then the journal holds what it takes to finish the edit or to drop it.
 */
export function createRewind(session) {
  async function recover() {
    const rewind = session.meta.pending_claude_rewind;
    if (!rewind) return;
    let marked = false;
    let accepted = false;
    for (const event of session.log.readFrom()) {
      if (event.type === 'history_rewind' && event.edit_id === rewind.id) marked = true;
      if (event.type === 'user_message' && event.submission_id === rewind.id) accepted = true;
    }
    if (!accepted && (marked || await hasPrompt(session.cwd, rewind.session_id, rewind.id))) {
      if (session.meta.engine_session_id !== rewind.session_id) {
        session.saveMeta({ engine_session_id: rewind.session_id, assigning_engine_id: false });
        session.emit('engine_session', { engine_session_id: rewind.session_id });
      }
      if (!marked) session.emit('history_rewind', { before_seq: rewind.before_seq, edit_id: rewind.id });
      session.emit('user_message', rewind.message);
    }
    session.saveMeta({ pending_claude_rewind: null });
  }

  return {
    // The recovery can change the thread that the engine goes on with.
    recoverBefore: recover,
    async start(engine, { id, target, history, text, rewound }) {
      if (!rewound) {
        const sessionId = await engine.rewindBefore(target, undefined, history);
        session.saveMeta({ pending_claude_rewind: {
          id, before_seq: target.seq, session_id: sessionId,
          message: { text, source: 'app', submission_id: id, images: target.images ?? [], files: target.files ?? [] },
        } });
      }
      return {
        beforeAccept: () => session.emit('history_rewind', { before_seq: target.seq, edit_id: id }),
        onAccepted: () => {
          if (session.meta.pending_claude_rewind) session.saveMeta({ pending_claude_rewind: null });
        },
      };
    },
    undo: recover,
  };
}
