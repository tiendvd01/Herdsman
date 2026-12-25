const text = (value) => typeof value === 'string' && value.trim() ? value.trim() : undefined;

/** Brings the questions of an engine into one form, without answers that it has filled in. */
export function userQuestions(questions) {
  if (!Array.isArray(questions) || !questions.length) return null;
  const result = [];
  const ids = new Set();
  for (const question of questions) {
    if (typeof question?.id !== 'string' || !question.id || ids.has(question.id) ||
        typeof question.question !== 'string' || !question.question.trim()) return null;
    ids.add(question.id);
    const header = text(question.header);
    const options = Array.isArray(question.options) ? question.options
      .filter((option) => typeof option?.label === 'string' && option.label.trim())
      .map(({ label, description, preview }) => ({
        label, description: typeof description === 'string' ? description : '',
        ...(text(preview) && { preview }),
      })) : [];
    result.push({
      id: question.id,
      question: question.question,
      ...(header && { header }),
      options,
      multiSelect: question.multiSelect === true,
      isSecret: question.isSecret === true,
    });
  }
  return result;
}

/** What the conversation keeps of questions that have ended. A secret answer stays out of the event log. */
export function questionRecord(questions, answers) {
  return questions.map(({ id, question, isSecret }) => ({
    question, ...(!isSecret && answers?.[id] && { answers: answers[id] }),
  }));
}
