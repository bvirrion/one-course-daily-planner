//! "Suggest my day" with Grok: the API key lives in the OS keychain and every
//! call to the xAI API is made from here, so the key never reaches the webview.

use serde_json::{json, Value};
use std::time::{Duration, Instant};

const SERVICE: &str = "one-course-daily-planner";
const USER: &str = "grok-api-key";
const API: &str = "https://api.x.ai/v1";
/// Seconds allowed for a planning answer (reasoning models can be slow).
const CHAT_TIMEOUT_S: u64 = 120;

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, USER).map_err(|e| format!("Keychain unavailable: {e}"))
}

fn key() -> Result<String, String> {
    match entry()?.get_password() {
        Ok(k) => Ok(k),
        Err(keyring::Error::NoEntry) => Err("No Grok API key saved (Settings).".into()),
        Err(e) => Err(format!("Could not read the Grok API key: {e}")),
    }
}

fn client(timeout_s: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(timeout_s))
        .build()
        .map_err(|e| e.to_string())
}

/// Turn an HTTP error into a sentence for the UI.
async fn http_error(resp: reqwest::Response) -> String {
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    let detail = serde_json::from_str::<Value>(&body)
        .ok()
        .and_then(|v| {
            v.get("error")
                .and_then(|e| e.as_str().map(String::from).or_else(|| e.get("message").and_then(|m| m.as_str()).map(String::from)))
        })
        .unwrap_or_else(|| body.chars().take(300).collect());
    let hint = match status.as_u16() {
        400 => "bad request",
        401 | 403 => "the API key was refused",
        404 => "unknown model or endpoint",
        429 => "rate limit or credits exhausted",
        _ => "request failed",
    };
    format!("Grok: {hint} ({status}). {detail}")
}

#[tauri::command]
pub fn grok_key_set(key: String) -> Result<String, String> {
    let key = key.trim().to_string();
    if key.is_empty() {
        return Err("The key is empty.".into());
    }
    entry()?.set_password(&key).map_err(|e| format!("Could not save the key: {e}"))?;
    Ok(hint_of(&key))
}

#[tauri::command]
pub fn grok_key_delete() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Could not remove the key: {e}")),
    }
}

/// Last 4 characters of the saved key, or None when there is none.
#[tauri::command]
pub fn grok_key_hint() -> Option<String> {
    key().ok().map(|k| hint_of(&k))
}

fn hint_of(key: &str) -> String {
    let n = key.chars().count();
    key.chars().skip(n.saturating_sub(4)).collect()
}

/// Model ids available to the key (Settings → Test).
#[tauri::command]
pub async fn grok_models() -> Result<Vec<String>, String> {
    let key = key()?;
    let resp = client(20)?
        .get(format!("{API}/models"))
        .bearer_auth(key)
        .send()
        .await
        .map_err(|e| format!("Could not reach api.x.ai: {e}"))?;
    if !resp.status().is_success() {
        return Err(http_error(resp).await);
    }
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    let mut ids: Vec<String> = v
        .get("data")
        .and_then(|d| d.as_array())
        .map(|a| a.iter().filter_map(|m| m.get("id").and_then(|i| i.as_str()).map(String::from)).collect())
        .unwrap_or_default();
    ids.sort();
    Ok(ids)
}

/// One chat completion constrained to a JSON schema; returns the message content.
/// A chat answer: the message content, plus what the call cost (for the UI).
#[derive(serde::Serialize)]
pub struct ChatAnswer {
    content: String,
    /// Model that actually answered (may be the full id of an alias).
    model: String,
    prompt_tokens: u64,
    completion_tokens: u64,
    /// Hidden "thinking" tokens of reasoning models (0 when not reported).
    reasoning_tokens: u64,
}

async fn chat(
    model: &str,
    system: &str,
    user: &str,
    schema: Value,
    name: &str,
    timeout_s: u64,
    reasoning_effort: Option<&str>,
) -> Result<ChatAnswer, String> {
    let key = key()?;
    let mut body = json!({
        "model": model,
        "temperature": 0.2,
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": user }
        ],
        "response_format": {
            "type": "json_schema",
            "json_schema": { "name": name, "strict": true, "schema": schema }
        }
    });
    // Only sent when chosen in Settings: not every model accepts it (the API then says so).
    if let Some(effort) = reasoning_effort.map(str::trim).filter(|e| !e.is_empty()) {
        body["reasoning_effort"] = json!(effort);
    }
    let resp = client(timeout_s)?
        .post(format!("{API}/chat/completions"))
        .bearer_auth(key)
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                format!("No answer from Grok ({model}) after {timeout_s} s. Try a faster model, or Retry.")
            } else {
                format!("Could not reach api.x.ai: {e}")
            }
        })?;
    if !resp.status().is_success() {
        return Err(http_error(resp).await);
    }
    let v: Value = resp.json().await.map_err(|e| {
        if e.is_timeout() {
            format!("Grok ({model}) took more than {timeout_s} s to answer.")
        } else {
            e.to_string()
        }
    })?;
    let content = v
        .pointer("/choices/0/message/content")
        .and_then(|c| c.as_str())
        .map(String::from)
        .ok_or_else(|| "Grok returned no content.".to_string())?;
    let n = |p: &str| v.pointer(p).and_then(|x| x.as_u64()).unwrap_or(0);
    Ok(ChatAnswer {
        content,
        model: v.get("model").and_then(|m| m.as_str()).unwrap_or(model).to_string(),
        prompt_tokens: n("/usage/prompt_tokens"),
        completion_tokens: n("/usage/completion_tokens"),
        reasoning_tokens: n("/usage/completion_tokens_details/reasoning_tokens"),
    })
}

/// The day plan request (Suggest my day).
#[tauri::command]
pub async fn grok_chat(
    model: String,
    system: String,
    user: String,
    schema: Value,
    reasoning_effort: Option<String>,
) -> Result<ChatAnswer, String> {
    chat(&model, &system, &user, schema, "day_plan", CHAT_TIMEOUT_S, reasoning_effort.as_deref()).await
}

#[derive(serde::Serialize)]
pub struct PingResult {
    ms: u64,
    reasoning_tokens: u64,
}

/// Settings → Test: a tiny structured request to `model`; returns how long it took in ms.
#[tauri::command]
pub async fn grok_ping(model: String, reasoning_effort: Option<String>) -> Result<PingResult, String> {
    let schema = json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["ok"],
        "properties": { "ok": { "type": "boolean" } }
    });
    let t = Instant::now();
    let out = chat(
        &model,
        "Reply with the JSON object {\"ok\": true}.",
        "ping",
        schema,
        "ping",
        30,
        reasoning_effort.as_deref(),
    )
    .await?;
    if !out.content.contains("true") {
        return Err(format!("Unexpected answer from {model}: {}", out.content.chars().take(120).collect::<String>()));
    }
    Ok(PingResult {
        ms: t.elapsed().as_millis() as u64,
        reasoning_tokens: out.reasoning_tokens,
    })
}
