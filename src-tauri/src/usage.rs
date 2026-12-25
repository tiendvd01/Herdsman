//! The tokens of agent turns, for the Dashboard.
use crate::error::AppResult;
use crate::state::AppState;
use crate::store::Session;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;
use std::sync::Arc;

/// The provider that ran the events of a batch: the session's, until a `session_started` names another.
pub(crate) struct Agent {
    pub provider_id: String,
    pub engine: String,
}

impl Agent {
    pub fn of(session: &Session) -> Self {
        Self { provider_id: session.provider_id.clone(), engine: session.engine.clone() }
    }
}

#[derive(Debug, Default, Clone, Copy, PartialEq)]
struct Tokens {
    /// Without cache reads and cache writes.
    input: i64,
    cache_read: i64,
    cache_write: i64,
    output: i64,
}

impl Tokens {
    fn any(&self) -> bool {
        self.input + self.cache_read + self.cache_write + self.output > 0
    }

    /// One model of the SDK's cumulative `modelUsage`, whose input has no cache in it.
    fn cumulative(value: &Value) -> Self {
        Self {
            input: count(&value["inputTokens"]),
            cache_read: count(&value["cacheReadInputTokens"]),
            cache_write: count(&value["cacheCreationInputTokens"]),
            output: count(&value["outputTokens"]),
        }
    }

    /// The `usage` of one turn, whose input has cache reads and writes in it.
    fn turn(value: &Value) -> Self {
        let cache_read = count(&value["cache_read_input_tokens"]);
        let cache_write = count(&value["cache_creation_input_tokens"]);
        Self {
            input: (count(&value["input_tokens"]) - cache_read - cache_write).max(0),
            cache_read,
            cache_write,
            output: count(&value["output_tokens"]),
        }
    }
}

fn count(value: &Value) -> i64 {
    value.as_i64().or_else(|| value.as_f64().map(|n| n as i64)).unwrap_or(0).max(0)
}

/// Records what one new event says about tokens. Each event must come once and in order.
pub(crate) fn record(db: &Connection, session: &Session, agent: &mut Agent, seq: i64, event: &Value) -> AppResult<()> {
    match event["type"].as_str() {
        Some("session_started") => {
            if let Some(engine) = event["engine"].as_str() {
                agent.engine = engine.into();
                agent.provider_id = event["provider_id"].as_str().unwrap_or(engine).into();
            }
            // A new conversation starts at zero; a resumed one goes on from what the cursor holds.
            if event["resumed"] == false {
                set_cursor(db, &session.id, &agent.provider_id, &Value::Object(Default::default()))?;
            }
        }
        // The conversation goes on from an earlier total that the app has not seen.
        Some("history_rewind") => {
            db.execute("DELETE FROM usage_cursors WHERE session_id = ?1", [&session.id])?;
        }
        Some("turn_end") => {
            let model = event["model"].as_str().unwrap_or_default();
            let main_loop = || {
                let tokens = Tokens::turn(&event["usage"]);
                if tokens.any() { vec![(model.to_owned(), tokens)] } else { vec![] }
            };
            let rows = match event.get("model_usage").filter(|totals| totals.is_object()) {
                Some(totals) => {
                    let cursor: Option<String> = db.query_row(
                        "SELECT totals FROM usage_cursors WHERE session_id = ?1 AND provider_id = ?2",
                        params![session.id, agent.provider_id],
                        |row| row.get(0),
                    ).optional()?;
                    let since = cursor.and_then(|text| serde_json::from_str::<Value>(&text).ok());
                    set_cursor(db, &session.id, &agent.provider_id, totals)?;
                    since.and_then(|since| differences(totals, &since)).unwrap_or_else(main_loop)
                }
                None => main_loop(),
            };
            let ended_at = event["completed_at"].as_i64().or_else(|| event["ts"].as_i64()).unwrap_or_else(crate::store::now_ms);
            for (model, tokens) in rows {
                db.execute(
                    "INSERT OR IGNORE INTO usage_turns (session_id, seq, model, project_id, provider_id, engine, ended_at,
                       input_tokens, cache_read_tokens, cache_write_tokens, output_tokens)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![session.id, seq, model, session.project_id, agent.provider_id, agent.engine, ended_at,
                        tokens.input, tokens.cache_read, tokens.cache_write, tokens.output],
                )?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn set_cursor(db: &Connection, session: &str, provider: &str, totals: &Value) -> AppResult<()> {
    db.execute(
        "INSERT OR REPLACE INTO usage_cursors (session_id, provider_id, totals) VALUES (?1, ?2, ?3)",
        params![session, provider, totals.to_string()],
    )?;
    Ok(())
}

/// What each model used since the cursor. None when a number went down: the total restarted from a point the app has not seen.
fn differences(totals: &Value, since: &Value) -> Option<Vec<(String, Tokens)>> {
    let totals = totals.as_object()?;
    let since = since.as_object()?;
    if since.iter().any(|(model, before)| Tokens::cumulative(before).any() && !totals.contains_key(model)) {
        return None;
    }
    let mut rows = Vec::new();
    for (model, now) in totals {
        let now = Tokens::cumulative(now);
        let before = since.get(model).map(Tokens::cumulative).unwrap_or_default();
        let diff = Tokens {
            input: now.input - before.input,
            cache_read: now.cache_read - before.cache_read,
            cache_write: now.cache_write - before.cache_write,
            output: now.output - before.output,
        };
        if diff.input < 0 || diff.cache_read < 0 || diff.cache_write < 0 || diff.output < 0 {
            return None;
        }
        if diff.any() {
            rows.push((model.clone(), diff));
        }
    }
    Some(rows)
}

/// The tokens of one session, provider and model in one UTC hour.
#[derive(Debug, Serialize, PartialEq)]
pub struct UsageRow {
    /// The start of the hour, in milliseconds.
    pub hour: i64,
    pub session_id: String,
    pub project_id: String,
    /// None when the project was deleted for good.
    pub project_name: Option<String>,
    pub project_removed: bool,
    pub provider_id: String,
    pub engine: String,
    pub model: String,
    pub input_tokens: i64,
    pub cache_read_tokens: i64,
    pub cache_write_tokens: i64,
    pub output_tokens: i64,
}

fn report(db: &Connection, since: i64) -> AppResult<Vec<UsageRow>> {
    let mut query = db.prepare(
        "SELECT u.ended_at / 3600000 * 3600000 AS hour, u.session_id, u.project_id, p.name, p.removed_at IS NOT NULL,
           u.provider_id, u.engine, u.model,
           SUM(u.input_tokens), SUM(u.cache_read_tokens), SUM(u.cache_write_tokens), SUM(u.output_tokens)
         FROM usage_turns u LEFT JOIN projects p ON p.id = u.project_id
         WHERE u.ended_at >= ?1
         GROUP BY hour, u.session_id, u.provider_id, u.model
         ORDER BY hour",
    )?;
    let rows = query.query_map([since], |r| Ok(UsageRow {
        hour: r.get(0)?,
        session_id: r.get(1)?,
        project_id: r.get(2)?,
        project_name: r.get(3)?,
        project_removed: r.get(4)?,
        provider_id: r.get(5)?,
        engine: r.get(6)?,
        model: r.get(7)?,
        input_tokens: r.get(8)?,
        cache_read_tokens: r.get(9)?,
        cache_write_tokens: r.get(10)?,
        output_tokens: r.get(11)?,
    }))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// The tokens since a time, by hour, session, provider and model.
#[tauri::command]
pub fn usage_report(st: tauri::State<'_, Arc<AppState>>, since: i64) -> AppResult<Vec<UsageRow>> {
    report(&st.db.lock(), since)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store;
    use serde_json::json;

    struct Log {
        db: Connection,
        session: Session,
        agent: Agent,
        seq: i64,
    }

    impl Log {
        fn new(provider: &str) -> Self {
            let db = store::open_memory().unwrap();
            let project = store::project_add(&db, "demo", "/demo").unwrap();
            let session = store::session_insert(&db, &store::Folder::project(&project), provider, "ask", None).unwrap();
            let agent = Agent::of(&session);
            Self { db, session, agent, seq: 0 }
        }

        fn add(&mut self, event: Value) -> &mut Self {
            self.seq += 1;
            let mut event = event;
            event["seq"] = json!(self.seq);
            event["ts"] = json!(self.seq * 1000);
            record(&self.db, &self.session, &mut self.agent, self.seq, &event).unwrap();
            self
        }

        fn start(&mut self, resumed: bool) -> &mut Self {
            let engine = self.session.engine.clone();
            self.add(json!({"type": "session_started", "engine": engine, "model": null, "cwd": "/demo", "permission_mode": "ask", "resumed": resumed}))
        }

        /// (seq, model, input, cache read, cache write, output)
        fn rows(&self) -> Vec<(i64, String, i64, i64, i64, i64)> {
            let mut query = self.db.prepare(
                "SELECT seq, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens FROM usage_turns ORDER BY seq, model",
            ).unwrap();
            query.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
                .unwrap().map(Result::unwrap).collect()
        }
    }

    fn model(input: i64, cache_read: i64, cache_write: i64, output: i64) -> Value {
        json!({"inputTokens": input, "cacheReadInputTokens": cache_read, "cacheCreationInputTokens": cache_write, "outputTokens": output})
    }

    /// A Claude turn end with its main-loop usage and the cumulative usage of each model.
    fn claude_end(usage: Value, totals: Option<Value>) -> Value {
        let mut event = json!({"type": "turn_end", "interrupted": false, "usage": usage, "model": "opus"});
        if let Some(totals) = totals {
            event["model_usage"] = totals;
        }
        event
    }

    fn main_loop(input: i64, cache_read: i64, output: i64) -> Value {
        json!({"input_tokens": input + cache_read, "cache_read_input_tokens": cache_read, "output_tokens": output})
    }

    #[test]
    fn a_new_claude_session_counts_the_difference_of_each_turn_with_its_subagents() {
        let mut log = Log::new("claude");
        log.start(false)
            .add(claude_end(main_loop(10, 100, 5), Some(json!({"opus": model(10, 100, 20, 5)}))))
            // The second turn runs a subagent on Haiku.
            .add(claude_end(main_loop(4, 120, 2), Some(json!({"opus": model(14, 220, 20, 7), "haiku": model(50, 0, 0, 9)}))))
            .add(claude_end(main_loop(1, 230, 1), Some(json!({"opus": model(15, 450, 20, 8), "haiku": model(50, 0, 0, 9)}))));
        assert_eq!(log.rows(), [
            (2, "opus".into(), 10, 100, 20, 5),
            (3, "haiku".into(), 50, 0, 0, 9),
            (3, "opus".into(), 4, 120, 0, 2),
            (4, "opus".into(), 1, 230, 0, 1),
        ]);
        let stored: (String, String) = log.db.query_row("SELECT project_id, provider_id FROM usage_turns LIMIT 1", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!(stored, (log.session.project_id.clone(), "claude".into()));
    }

    #[test]
    fn a_woken_session_goes_on_from_its_cursor() {
        let mut log = Log::new("claude");
        log.start(false)
            .add(claude_end(main_loop(10, 100, 5), Some(json!({"opus": model(10, 100, 0, 5)}))))
            // The agent slept; the transcript gives the resumed conversation its earlier total.
            .start(true)
            .add(claude_end(main_loop(3, 110, 4), Some(json!({"opus": model(13, 210, 0, 9)}))));
        assert_eq!(log.rows(), [(2, "opus".into(), 10, 100, 0, 5), (4, "opus".into(), 3, 110, 0, 4)]);
    }

    #[test]
    fn a_fork_counts_its_main_loop_once_and_then_the_differences() {
        let mut log = Log::new("claude");
        // The fork's total already holds the turns of the original conversation.
        log.start(true)
            .add(claude_end(main_loop(3, 500, 2), Some(json!({"opus": model(900, 9000, 300, 400)}))))
            .add(claude_end(main_loop(2, 600, 1), Some(json!({"opus": model(902, 9600, 300, 401)}))));
        assert_eq!(log.rows(), [(2, "opus".into(), 3, 500, 0, 2), (3, "opus".into(), 2, 600, 0, 1)]);
    }

    #[test]
    fn a_rewind_or_a_total_that_went_down_falls_back_to_the_main_loop() {
        let mut log = Log::new("claude");
        log.start(false)
            .add(claude_end(main_loop(10, 100, 5), Some(json!({"opus": model(10, 100, 0, 5)}))))
            .add(json!({"type": "history_rewind", "before_seq": 2, "edit_id": "e1"}))
            // The total of the transcript at the rewind point is what the app saw before.
            .add(claude_end(main_loop(4, 50, 3), Some(json!({"opus": model(14, 150, 0, 8)}))))
            // A /clear starts the total again.
            .add(claude_end(main_loop(6, 0, 2), Some(json!({"opus": model(6, 0, 0, 2)}))));
        assert_eq!(log.rows(), [
            (2, "opus".into(), 10, 100, 0, 5),
            (4, "opus".into(), 4, 50, 0, 3),
            (5, "opus".into(), 6, 0, 0, 2),
        ]);
    }

    #[test]
    fn a_stopped_turn_counts_with_the_next_one() {
        let mut log = Log::new("claude");
        log.start(false)
            .add(json!({"type": "turn_end", "interrupted": true, "is_error": false, "usage": null, "model": "opus"}))
            .add(claude_end(main_loop(4, 50, 3), Some(json!({"opus": model(9, 80, 0, 7)}))));
        assert_eq!(log.rows(), [(3, "opus".into(), 9, 80, 0, 7)]);
    }

    #[test]
    fn codex_and_turns_without_usage() {
        let mut log = Log::new("codex");
        log.start(false)
            .add(json!({"type": "turn_end", "interrupted": false, "usage": {"input_tokens": 1000, "cache_read_input_tokens": 800, "output_tokens": 50}, "model": "gpt-5"}))
            .add(json!({"type": "turn_end", "interrupted": false, "usage": null, "model": "gpt-5"}))
            .add(json!({"type": "turn_end", "interrupted": false, "is_error": true, "model": "gpt-5"}));
        assert_eq!(log.rows(), [(2, "gpt-5".into(), 200, 800, 0, 50)]);
        let engine: String = log.db.query_row("SELECT engine FROM usage_turns", [], |r| r.get(0)).unwrap();
        assert_eq!(engine, "codex");
    }

    #[test]
    fn an_event_seen_twice_adds_nothing_and_input_is_clamped() {
        let mut log = Log::new("codex");
        let end = json!({"type": "turn_end", "seq": 1, "ts": 5, "interrupted": false, "model": "gpt-5",
            "usage": {"input_tokens": 10, "cache_read_input_tokens": 30, "output_tokens": 1}});
        for _ in 0..2 {
            record(&log.db, &log.session, &mut log.agent, 1, &end).unwrap();
        }
        assert_eq!(log.rows(), [(1, "gpt-5".into(), 0, 30, 0, 1)]);
    }

    #[test]
    fn a_turn_belongs_to_the_provider_that_the_last_start_named() {
        let mut log = Log::new("claude");
        log.add(json!({"type": "session_started", "engine": "codex", "provider_id": "work", "model": null, "cwd": "/demo", "permission_mode": "ask", "resumed": false}))
            .add(json!({"type": "turn_end", "interrupted": false, "usage": {"input_tokens": 5, "output_tokens": 1}, "model": "gpt-5"}));
        let stored: (String, String) = log.db.query_row("SELECT provider_id, engine FROM usage_turns", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!(stored, ("work".into(), "codex".into()));
    }

    #[test]
    fn the_report_sums_each_hour_and_names_removed_and_deleted_projects() {
        let db = store::open_memory().unwrap();
        let open = store::project_add(&db, "open", "/open").unwrap();
        let removed = store::project_add(&db, "removed", "/removed").unwrap();
        store::project_delete(&db, &removed.id).unwrap();
        let insert = |session: &str, seq: i64, model: &str, project: &str, ended_at: i64, input: i64| {
            db.execute(
                "INSERT INTO usage_turns (session_id, seq, model, project_id, provider_id, engine, ended_at,
                   input_tokens, cache_read_tokens, cache_write_tokens, output_tokens)
                 VALUES (?1, ?2, ?3, ?4, 'claude', 'claude', ?5, ?6, 10, 1, 2)",
                params![session, seq, model, project, ended_at, input],
            ).unwrap();
        };
        let hour = 3_600_000;
        insert("a", 1, "opus", &open.id, 5 * hour + 10, 1);
        insert("a", 2, "opus", &open.id, 5 * hour + 20, 2);
        insert("a", 2, "haiku", &open.id, 5 * hour + 20, 4);
        insert("a", 3, "opus", &open.id, 6 * hour, 8);
        insert("b", 1, "opus", &removed.id, 6 * hour + 1, 16);
        insert("c", 1, "opus", "purged", 6 * hour + 2, 32);
        insert("old", 1, "opus", &open.id, 4 * hour, 64);
        let rows: Vec<_> = report(&db, 5 * hour).unwrap().into_iter()
            .map(|row| (row.hour / hour, row.session_id, row.model, row.project_name, row.project_removed, row.input_tokens, row.cache_read_tokens))
            .collect();
        let named = |name: &str| Some(name.to_owned());
        let mut expected = vec![
            (5, "a".to_owned(), "haiku".to_owned(), named("open"), false, 4, 10),
            (5, "a".into(), "opus".into(), named("open"), false, 3, 20),
            (6, "a".into(), "opus".into(), named("open"), false, 8, 10),
            (6, "b".into(), "opus".into(), named("removed"), true, 16, 10),
            (6, "c".into(), "opus".into(), None, false, 32, 10),
        ];
        let mut rows = rows;
        rows.sort();
        expected.sort();
        assert_eq!(rows, expected);
    }
}
