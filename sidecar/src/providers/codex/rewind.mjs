/**
 * The journal of an edit. Codex shortens its thread before it gets the new message, so the log follows at once.
 * After a crash in between, the thread says whether the turn is gone.
 */
export function createRewind(session) {
  async function recover(engine) {
    const rewind = session.meta.pending_codex_rewind;
    if (!rewind) return;
    try {
      let marked = false;
      for (const event of session.log.readFrom()) {
        if (event.type === 'history_rewind' && event.edit_id === rewind.edit_id) {
          marked = true;
          break;
        }
      }
      if (!marked && !(await engine.hasTurn(rewind.turn_id))) {
        session.emit('history_rewind', { before_seq: rewind.before_seq, edit_id: rewind.edit_id });
      }
      session.saveMeta({ pending_codex_rewind: null });
    } catch {
      throw Object.assign(new Error('Could not reconcile the previous edit. Restart the agent to retry.'), { code: 'rewind_recovery' });
    }
  }

  return {
    // Only the running agent knows its thread.
    recoverAfter: recover,
    async start(engine, { id, target, history, rewound }) {
      if (!rewound) {
        await engine.rewindBefore(target, (turnId) => {
          session.saveMeta({ pending_codex_rewind: { before_seq: target.seq, edit_id: id, turn_id: turnId } });
        }, history);
        session.emit('history_rewind', { before_seq: target.seq, edit_id: id });
        session.saveMeta({ pending_codex_rewind: null });
      }
      return {};
    },
    undo: recover,
  };
}
