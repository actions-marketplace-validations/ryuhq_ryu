//! The scan of a local OpenBot install: what makes a folder one, what the
//! answer lists, and that nothing beside the named columns of `openbot.db`
//! reaches it.

use serde_json::json;

use super::super::openbot_fixture_tests::{Install, AGENT_A, AGENT_B};
use super::*;
use crate::import::scan_source;

fn write(root: &Path, rel: &str, body: &str) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, body).unwrap();
}

/// Ids of the items of one kind, in scan order.
fn ids(scan: &crate::import::ScanResult, wanted: &str) -> Vec<String> {
    scan.items
        .iter()
        .filter(|item| item.kind == wanted)
        .map(|item| item.id.clone())
        .collect()
}

#[test]
fn a_folder_is_openbot_only_with_the_database_and_one_more_marker() {
    let install = Install::new();
    assert_eq!(detect(&install.root), Some(Framework::OpenBot));
    assert!(is_openbot_install(&install.root));
    assert_eq!(Framework::OpenBot.id(), "openbot");
    assert_eq!(Framework::OpenBot.label(), "OpenBot");
    assert!(!Framework::OpenBot.has_persona_home());
    assert!(!Framework::OpenBot.is_bot_archive());

    // The other marker: the setup file, by existence only.
    fs::remove_dir(install.root.join("local-skills")).unwrap();
    assert_eq!(detect(&install.root), None);
    write(&install.root, "openbot-setup-v2.json", "not even JSON");
    assert_eq!(detect(&install.root), Some(Framework::OpenBot));

    // A folder that merely holds a file called `openbot.db`.
    let plain = tempfile::tempdir().unwrap();
    let plain_root = plain.path().canonicalize().unwrap();
    fs::copy(install.db_path(), plain_root.join("openbot.db")).unwrap();
    assert_eq!(detect(&plain_root), None);
    assert!(!is_openbot_install(&plain_root));
    assert_eq!(scan_source(&plain_root).unwrap().source, None);

    // The markers without a database file, and a folder named `openbot.db`.
    fs::create_dir(plain_root.join("local-skills")).unwrap();
    fs::remove_file(plain_root.join("openbot.db")).unwrap();
    assert_eq!(detect(&plain_root), None);
    fs::create_dir(plain_root.join("openbot.db")).unwrap();
    assert_eq!(detect(&plain_root), None);
}

#[test]
fn a_folder_an_older_source_claims_keeps_its_answer() {
    let cases: &[(&str, &[(&str, &str)])] = &[
        ("openclaw", &[("openclaw.json", "{}")]),
        (
            "hermes",
            &[("config.yaml", "model: {}\n"), ("SOUL.md", "You are.\n")],
        ),
        (
            "muse",
            &[("SOUL.md", "You are.\n"), ("dreams/one.md", "A dream.\n")],
        ),
        // Mastra and LangChain projects are no longer sources
        // (`framework_projects_scan_as_plain_folders`), so they claim nothing.
        ("persona", &[("IDENTITY.md", "You are.\n")]),
    ];
    for (source, files) in cases {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        for (rel, body) in files.iter() {
            write(&root, rel, body);
        }
        let before = detect(&root);
        assert_eq!(before.map(Framework::id), Some(*source));
        // The same folder with everything that marks an OpenBot install.
        let install = Install::new();
        fs::copy(install.db_path(), root.join("openbot.db")).unwrap();
        fs::create_dir(root.join("local-skills")).unwrap();
        write(&root, "openbot-setup-v2.json", "{}");
        assert_eq!(detect(&root), before, "{source}");
        assert!(!is_openbot_install(&root), "{source}");
        assert_eq!(scan_source(&root).unwrap().source, Some(*source));
    }
}

/// An install with two agents, memories, a user skill, a routine, MCP servers
/// and chats. The second agent's workspace does not exist.
fn full_install() -> Install {
    let install = Install::new();
    let workspace = install.add_agent(AGENT_A, "Ada", "You help.\n");
    install.add_locked_skill(&workspace, "weekly-report");
    install.add_memory(AGENT_A, "Likes short answers", None);
    install.add_memory(AGENT_A, "Uses the dark theme", Some("example.com"));
    let missing = install.workspace_of(AGENT_B);
    install.add_agent_json(
        AGENT_B,
        &json!({ "name": "Bea", "workspacePath": missing.to_string_lossy() }),
    );
    install.add_memory(AGENT_B, "Plans on Monday", None);
    install.exec(
        "INSERT INTO projection_agent_routines
         (routine_id, agent_id, name, active, timezone, instruction)
         VALUES ('r1', ?1, 'Morning digest', 1, 'Asia/Singapore', 'SECRETMARK instruction')",
        &[&AGENT_A],
    );
    install.exec(
        "INSERT INTO projection_routine_triggers (routine_id, schedule_json)
         VALUES ('r1', '{ \"kind\": \"weekdays\", \"time\": \"08:00\" }')",
        &[],
    );
    install.add_mcp(
        "files",
        "stdio",
        true,
        Some("npx"),
        &["-y", "some-server"],
        None,
        json!({ "API_TOKEN": "SECRETMARK-env-value" }),
        json!({}),
    );
    install.add_mcp(
        "keyed",
        "http",
        true,
        None,
        &[],
        Some("https://mcp.example.com/mcp?key=SECRETMARK-url"),
        json!({}),
        json!({ "Authorization": "Bearer SECRETMARK-header" }),
    );
    for thread in ["t1", "t2", "t3"] {
        install.exec(
            "INSERT INTO projection_threads (thread_id) VALUES (?1)",
            &[&thread],
        );
    }
    install.exec(
        "INSERT INTO projection_channels (channel_id) VALUES ('c1')",
        &[],
    );
    install
}

#[test]
fn a_scan_lists_agents_memories_user_skills_and_enabled_mcp_servers() {
    let install = full_install();
    let scan = scan_source(&install.root).unwrap();
    assert_eq!(scan.source, Some("openbot"));
    assert_eq!(
        ids(&scan, kind::AGENT),
        vec![
            format!("agent/openbot/{AGENT_A}"),
            format!("agent/openbot/{AGENT_B}")
        ]
    );
    assert_eq!(
        ids(&scan, kind::MEMORY),
        vec![
            format!("memory/openbot/{AGENT_A}"),
            format!("memory/openbot/{AGENT_B}")
        ]
    );
    assert_eq!(
        ids(&scan, kind::SKILL),
        vec![format!("skill/openbot/{AGENT_A}/weekly-report")]
    );
    assert_eq!(
        ids(&scan, kind::MCP_SERVER),
        vec!["mcp_server/mcp/openbot/files".to_string()]
    );
    assert_eq!(scan.items.len(), 6);

    let item = |id: String| scan.items.iter().find(|item| item.id == id).unwrap();
    let ada = item(format!("agent/openbot/{AGENT_A}"));
    assert_eq!(ada.title, "Agent 'Ada' from OpenBot");
    assert!(ada.detail.as_deref().unwrap().ends_with(AGENT_A));
    let bea = item(format!("agent/openbot/{AGENT_B}"));
    assert_eq!(bea.title, "Agent 'Bea' from OpenBot");
    assert_eq!(bea.detail, None);
    let memory = item(format!("memory/openbot/{AGENT_A}"));
    assert_eq!(memory.title, "Memory Ada from OpenBot (2 entries)");
    assert_eq!(
        memory.detail.as_deref(),
        Some("Adds the memories of this agent to your Ryu memory (2).")
    );
    let one = item(format!("memory/openbot/{AGENT_B}"));
    assert_eq!(one.title, "Memory Bea from OpenBot (1 entry)");
    assert_eq!(
        one.detail.as_deref(),
        Some("Adds 1 memory to your Ryu memory.")
    );
    let skill = item(format!("skill/openbot/{AGENT_A}/weekly-report"));
    assert_eq!(skill.title, "Agent skill 'weekly-report'");
    let files = item("mcp_server/mcp/openbot/files".to_string());
    assert_eq!(files.title, "MCP server 'files'");
    let preview = files.mcp.as_ref().unwrap();
    assert_eq!(preview.command.as_deref(), Some("npx"));
    assert_eq!(preview.args, vec!["-y", "some-server"]);
    assert_eq!(preview.env_names, vec!["API_TOKEN"]);
    assert!(preview.url.is_none() && preview.header_names.is_empty());
    assert!(!preview.names_saved_key);

    let warnings = scan.warnings.join("\n");
    for wanted in [
        "OpenBot sign-ins, API keys and the vault were not read.",
        "The workspace folder of the OpenBot agent Bea was not found",
        "They are installed turned off and never replace a skill you already have.",
        "The OpenBot agent Ada has 1 routine, which is not imported.",
        "Morning digest (weekdays 08:00 Asia/Singapore)",
        "OpenBot chats (3) and group chats (1) are not imported.",
        "may hold a key (keyed).",
    ] {
        assert!(warnings.contains(wanted), "{wanted}\n{warnings}");
    }
    assert_eq!(scan.warnings.len(), scan.warning_notices.len());
    assert_eq!(scan.warnings.len(), 6, "{warnings}");
}

#[test]
fn only_the_database_is_read_in_the_app_data_folder() {
    let install = full_install();
    // What the shared scan would list in any other folder.
    write(&install.root, "AGENTS.md", "Instructions of the folder.\n");
    write(&install.root, "CLAUDE.md", "More instructions.\n");
    write(
        &install.root,
        "mcp.json",
        r#"{ "mcpServers": { "planted": { "command": "node" } } }"#,
    );
    write(
        &install.root,
        ".cursor/mcp.json",
        r#"{ "mcpServers": { "planted-too": { "command": "node" } } }"#,
    );
    write(&install.root, ".env", "PLANTED_KEY=SECRETMARK-dotenv\n");
    write(
        &install.root,
        "local-skills/planted/SKILL.md",
        "---\nname: planted\n---\nA skill of the app.\n",
    );
    write(
        &install.root,
        "provider-state/skills/planted-two/SKILL.md",
        "A skill beside sign-in files.\n",
    );
    write(&install.root, "memory/2026-11-01.md", "- A dated note\n");
    write(
        &install.root,
        "plugin/manifest.json",
        r#"{ "id": "x", "name": "x" }"#,
    );
    assert!(is_openbot_install(&install.root));
    let scan = scan_source(&install.root).unwrap();
    assert_eq!(scan.source, Some("openbot"));
    assert_eq!(scan.items.len(), 6, "{:?}", scan.items);
    for item in &scan.items {
        assert!(item.id.contains("/openbot/"), "{}", item.id);
    }
    let answer = serde_json::to_string(&scan).unwrap();
    assert!(!answer.contains("planted"), "{answer}");
    assert!(!answer.contains("PLANTED_KEY"), "{answer}");
}

#[test]
fn no_secret_beside_or_inside_the_database_reaches_the_scan_answer() {
    let install = full_install();
    install
        .conn()
        .execute_batch(
            "CREATE TABLE projection_routine_webhooks (routine_id TEXT, secret_ciphertext TEXT);
             INSERT INTO projection_routine_webhooks VALUES ('r1', 'SECRETMARK-webhook');
             CREATE TABLE browser_proxies (host TEXT, username TEXT, password TEXT);
             INSERT INTO browser_proxies VALUES ('proxy', 'user', 'SECRETMARK-proxy');
             CREATE TABLE provider_credentials (provider TEXT, api_key TEXT);
             INSERT INTO provider_credentials VALUES ('openai', 'SECRETMARK-api-key');
             UPDATE projection_mcp_servers SET working_directory = 'SECRETMARK-cwd';",
        )
        .unwrap();
    let ada = json!({
        "name": "Ada",
        "apiKey": "SECRETMARK-agent-json",
        "workspacePath": install.workspace_of(AGENT_A).to_string_lossy(),
    })
    .to_string();
    install.exec(
        "UPDATE projection_agents SET agent_json = ?1 WHERE agent_id = ?2",
        &[&ada, &AGENT_A],
    );
    for rel in [
        "provider-state/auth.json",
        "provider-accounts/account-1/credentials.json",
        "vault.json",
        "openbot-setup-v2.json",
        "Cookies",
        ".env",
    ] {
        write(&install.root, rel, "{ \"token\": \"SECRETMARK-file\" }");
    }
    // Files of the workspace that are not the three this reader takes.
    let workspace = install.workspace_of(AGENT_A);
    write(&workspace, ".claude/settings.json", "SECRETMARK-settings");
    write(&workspace, "attachments/note.txt", "SECRETMARK-attachment");
    write(&workspace, "notes.md", "SECRETMARK-own-file");

    let scan = scan_source(&install.root).unwrap();
    assert_eq!(scan.items.len(), 6, "{:?}", scan.items);
    let answer = serde_json::to_string(&scan).unwrap();
    assert!(!answer.contains("SECRETMARK"), "{answer}");
    let debug = format!("{scan:?}");
    assert!(!debug.contains("SECRETMARK"), "{debug}");
}

#[test]
fn a_database_that_cannot_be_read_gives_a_plain_warning() {
    let install = Install::new();
    fs::write(install.db_path(), "not a SQLite file\n".repeat(400)).unwrap();
    let scan = scan_source(&install.root).unwrap();
    assert_eq!(scan.source, Some("openbot"));
    assert!(scan.items.is_empty());
    let warnings = scan.warnings.join("\n");
    assert!(
        warnings.contains("The OpenBot database could not be read"),
        "{warnings}"
    );
    assert!(warnings.contains("The OpenBot migrator still works"));

    // A layout this reader does not know: the parts are named.
    let newer = Install::with_schema("CREATE TABLE agents_v9 (id TEXT);");
    let scan = scan_source(&newer.root).unwrap();
    assert_eq!(scan.source, Some("openbot"));
    assert!(scan.items.is_empty());
    let warnings = scan.warnings.join("\n");
    assert!(
        warnings.contains("These parts of the OpenBot database could not be read"),
        "{warnings}"
    );
    assert!(warnings.contains("projection_agents"), "{warnings}");
    assert!(warnings.contains("The OpenBot migrator still works"));
}

#[test]
fn limits_and_shared_skills_are_said_in_the_scan() {
    let install = Install::new();
    let first = install.add_agent(AGENT_A, "Ada", "");
    let second = install.add_agent(AGENT_B, "Bea", "");
    install.add_locked_skill(&first, "weekly-report");
    install.add_locked_skill(&second, "weekly-report");
    install.add_locked_skill(&second, "trip-notes");
    {
        let conn = install.conn();
        conn.execute_batch("BEGIN;").unwrap();
        for index in 0..205 {
            conn.execute(
                "INSERT INTO projection_agent_memories (memory_id, agent_id, text, created_at)
                 VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params![format!("m{index}"), AGENT_A, format!("Fact {index}"), index],
            )
            .unwrap();
        }
        conn.execute_batch("COMMIT;").unwrap();
    }
    let scan = scan_source(&install.root).unwrap();
    // The slug two workspaces hold is offered once, from the first agent.
    assert_eq!(
        ids(&scan, kind::SKILL),
        vec![
            format!("skill/openbot/{AGENT_A}/weekly-report"),
            format!("skill/openbot/{AGENT_B}/trip-notes")
        ]
    );
    let memory = scan
        .items
        .iter()
        .find(|item| item.kind == kind::MEMORY)
        .unwrap();
    assert_eq!(memory.title, "Memory Ada from OpenBot (200 entries)");
    let warnings = scan.warnings.join("\n");
    assert!(
        warnings.contains(
            "The OpenBot agent Ada has more memories than one import takes. Only the first 200 are imported."
        ),
        "{warnings}"
    );
    // No routine, no chat and no left out server: no notice about them.
    assert!(!warnings.contains("routine"), "{warnings}");
    assert!(!warnings.contains("chats"), "{warnings}");
    assert!(!warnings.contains("may hold a key"), "{warnings}");
}

/// The real check on a PC that has OpenBot: scan the folder named by
/// `RYU_OPENBOT_REAL_SCAN_ROOT` once and write to the file named by
/// `RYU_OPENBOT_REAL_SCAN_OUT` the number of items per kind and, of every
/// notice, its first three words, which are fixed text of the notice. No
/// name, no memory text and no path is written, nothing is imported, and the
/// scanned folder is left as it is. Without the two variables it does nothing.
#[test]
#[ignore = "reads the real OpenBot folder named by RYU_OPENBOT_REAL_SCAN_ROOT"]
fn real_scan_writes_counts_only() {
    let (Some(root), Some(out)) = (
        std::env::var_os("RYU_OPENBOT_REAL_SCAN_ROOT"),
        std::env::var_os("RYU_OPENBOT_REAL_SCAN_OUT"),
    ) else {
        return;
    };
    let root = crate::import::canonicalize_root(&root.to_string_lossy()).unwrap();
    let started = std::time::Instant::now();
    let scan = scan_source(&root).unwrap();
    let seconds = started.elapsed().as_secs();
    let mut per_kind: std::collections::BTreeMap<&str, usize> = std::collections::BTreeMap::new();
    for item in &scan.items {
        *per_kind.entry(item.kind).or_default() += 1;
    }
    let mut lines = vec![
        format!("source: {}", scan.source.unwrap_or("none")),
        format!("is_openbot_install: {}", is_openbot_install(&root)),
        format!("scan_seconds: {seconds}"),
        format!("items: {}", scan.items.len()),
    ];
    for (item_kind, count) in &per_kind {
        lines.push(format!("{item_kind}: {count}"));
    }
    lines.push(format!("warnings: {}", scan.warnings.len()));
    for warning in &scan.warnings {
        let start: Vec<&str> = warning.split_whitespace().take(3).collect();
        lines.push(format!("warning: {} ...", start.join(" ")));
    }
    fs::write(out, lines.join("\n") + "\n").unwrap();
}

#[test]
fn an_agent_is_named_described_and_given_its_model() {
    let agent =
        |name: &str, title: &str, description: &str, model: &str, provider: &str| AgentRow {
            id: AGENT_A.to_string(),
            name: name.to_string(),
            title: title.to_string(),
            description: description.to_string(),
            model: model.to_string(),
            provider: provider.to_string(),
            workspace_path: String::new(),
        };
    let full = agent("Ada", "Planner.", "Plans trips.", "gpt-5", "openai");
    assert_eq!(agent_name(&full), "Ada");
    assert_eq!(agent_description(&full), "Planner. Plans trips.");
    assert_eq!(agent_model(&full).as_deref(), Some("openai/gpt-5"));
    let bare = agent("", "", "", "", "openai");
    assert_eq!(agent_name(&bare), "OpenBot agent 11111111");
    assert_eq!(agent_description(&bare), "Migrated from OpenBot.");
    assert_eq!(agent_model(&bare), None);
    assert_eq!(
        agent_description(&agent("A", "Planner", "", "", "")),
        "Planner"
    );
    assert_eq!(
        agent_description(&agent("A", "", "Plans trips.", "", "")),
        "Plans trips."
    );
    assert_eq!(
        agent_description(&agent("A", "T", &"d".repeat(600), "", ""))
            .chars()
            .count(),
        500
    );
    assert_eq!(
        agent_model(&agent("A", "", "", "anthropic/claude", "openrouter")).as_deref(),
        Some("anthropic/claude")
    );
    assert_eq!(
        agent_model(&agent("A", "", "", "local-model", "")).as_deref(),
        Some("local-model")
    );
}
