-- Notes: a question with its answer, which comes back for review. They take the place of one text per day.
-- Some databases have the table of an earlier version, with a title and several notes per day, so this reads only the columns that both have.
ALTER TABLE notes RENAME TO daily_notes;
CREATE TABLE notes (
    id TEXT PRIMARY KEY,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    due_at INTEGER NOT NULL,
    -- What the reviews say about the memory of the user. NULL before the first one.
    stability REAL,
    difficulty REAL,
    reviewed_at INTEGER,
    created_at INTEGER NOT NULL
);
INSERT INTO notes (id, question, answer, due_at, created_at)
    SELECT id, 'What did you learn on ' || note_date || '?', body, created_at, created_at FROM daily_notes;
DROP TABLE daily_notes;
