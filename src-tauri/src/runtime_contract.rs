use serde_json::Value;
use std::sync::LazyLock;

static CONTRACT: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../sidecar/src/runtime-contract.json"))
        .expect("valid runtime contract")
});

fn matches(value: &Value, rule: &Value) -> bool {
    match rule {
        Value::String(kind) => {
            if let Some(kind) = kind.strip_suffix("|null") {
                return value.is_null() || matches_kind(value, kind);
            }
            matches_kind(value, kind)
        }
        Value::Array(rules) if rules.len() == 1 => value
            .as_array()
            .is_some_and(|items| items.iter().all(|item| matches(item, &rules[0]))),
        Value::Array(rules) => rules.contains(value),
        Value::Object(fields) if fields.contains_key("@kind") => value["kind"]
            .as_str()
            .filter(|kind| !kind.is_empty())
            .is_some_and(|kind| {
                fields["@kind"]
                    .get(kind)
                    .is_none_or(|rule| matches(value, rule))
            }),
        Value::Object(fields) => {
            value.is_object()
                && fields.iter().all(|(key, rule)| {
                    if let Some(field) = key.strip_suffix('?') {
                        value.get(field).is_none_or(|field| matches(field, rule))
                    } else {
                        value.get(key).is_some_and(|field| matches(field, rule))
                    }
                })
        }
        _ => false,
    }
}

fn matches_kind(value: &Value, kind: &str) -> bool {
    match kind {
        key if key.starts_with('$') => matches(value, &CONTRACT["definitions"][kind]),
        "object" => value.is_object(),
        "any" => true,
        "integer" => safe_integer(value).is_some(),
        "number" => value.is_number(),
        "boolean" => value.is_boolean(),
        "string" => value.is_string(),
        _ => false,
    }
}

pub(super) fn safe_integer(value: &Value) -> Option<u64> {
    // JavaScript decodes integral numeric spellings such as 1 and 1.0 identically.
    value
        .as_f64()
        .filter(|n| (0.0..=9_007_199_254_740_991.0).contains(n) && n.fract() == 0.0)
        .map(|n| n as u64)
}

pub(crate) fn proto() -> u64 {
    CONTRACT["proto"]
        .as_u64()
        .expect("runtime contract version")
}

pub(super) fn valid_command(value: &Value) -> bool {
    value["cmd"]
        .as_str()
        .filter(|s| !s.is_empty())
        .is_some_and(|kind| {
            value
                .get("req")
                .is_none_or(|req| req.is_string() || matches_kind(req, "integer"))
                && CONTRACT["commands"]
                    .get(kind)
                    .is_none_or(|rule| matches(value, rule))
        })
}

pub(super) fn valid_reply(value: &Value) -> bool {
    value["type"]
        .as_str()
        .and_then(|kind| CONTRACT["replies"].get(kind))
        .is_some_and(|rule| matches(value, rule))
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Event {
    Known,
    Optional,
    Unsupported,
    Invalid,
}

pub(super) fn event_disposition(value: &Value) -> Event {
    let Some(kind) = value["type"].as_str().filter(|s| !s.is_empty()) else {
        return Event::Invalid;
    };
    if !value
        .get("seq")
        .is_some_and(|seq| seq.is_null() || safe_integer(seq).is_some_and(|n| n > 0))
        || !matches_kind(&value["ts"], "integer")
        || value.get("required").is_some_and(|v| !v.is_boolean())
    {
        return Event::Invalid;
    }
    match CONTRACT["events"].get(kind) {
        Some(rule) if matches(value, rule) => Event::Known,
        Some(_) => Event::Invalid,
        None if value["required"] == true => Event::Unsupported,
        None => Event::Optional,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_shared_runtime_contract_fixtures() {
        let fixtures: Value = serde_json::from_str(include_str!(
            "../../sidecar/test/fixtures/runtime-contract.json"
        ))
        .unwrap();
        for entry in fixtures["commands"].as_array().unwrap() {
            assert_eq!(
                valid_command(&entry["value"]),
                entry["valid"].as_bool().unwrap(),
                "{entry}"
            );
        }
        for entry in fixtures["replies"].as_array().unwrap() {
            assert_eq!(
                valid_reply(&entry["value"]),
                entry["valid"].as_bool().unwrap(),
                "{entry}"
            );
        }
        for entry in fixtures["events"].as_array().unwrap() {
            let disposition = event_disposition(&entry["value"]);
            assert_eq!(
                format!("{disposition:?}").to_lowercase(),
                entry["disposition"].as_str().unwrap(),
                "{entry}",
            );
        }
    }
}
