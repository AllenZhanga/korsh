use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{KorshError, Result};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct HostEntry {
    pub alias: String,
    pub hostname: String,
    pub user: Option<String>,
    pub port: u16,
    pub identity_files: Vec<String>,
    pub proxy_jump: Option<String>,
    pub forward_agent: bool,
    pub source: String,
}

#[derive(Debug, Clone, Default)]
struct HostBlock {
    patterns: Vec<String>,
    hostname: Option<String>,
    user: Option<String>,
    port: Option<u16>,
    identity_files: Vec<String>,
    proxy_jump: Option<String>,
    forward_agent: Option<bool>,
    source: String,
}

#[derive(Debug, Clone, Default)]
pub struct SshConfig {
    blocks: Vec<HostBlock>,
}

impl SshConfig {
    pub fn parse(input: &str) -> Result<Self> {
        Self::parse_with_source(input, "inline", None, 0)
    }

    pub fn load_default() -> Result<Self> {
        let Some(home) = dirs::home_dir() else {
            return Ok(Self::default());
        };
        let path = home.join(".ssh").join("config");
        if !path.exists() {
            return Ok(Self::default());
        }
        Self::load_from_path(&path)
    }

    pub fn load_from_path(path: &Path) -> Result<Self> {
        let content = std::fs::read_to_string(path)?;
        let base_dir = path.parent();
        let source = path.to_string_lossy().to_string();
        Self::parse_with_source(&content, &source, base_dir, 0)
    }

    fn parse_with_source(
        input: &str,
        source: &str,
        base_dir: Option<&Path>,
        depth: u8,
    ) -> Result<Self> {
        let mut blocks = Vec::new();
        let mut current: Option<HostBlock> = None;

        for (line_idx, raw_line) in input.lines().enumerate() {
            let line = strip_comment(raw_line).trim();
            if line.is_empty() {
                continue;
            }

            let Some((key, rest)) = split_directive(line) else {
                continue;
            };
            let key_lower = key.to_ascii_lowercase();

            if key_lower == "host" {
                if let Some(block) = current.take() {
                    blocks.push(block);
                }
                let patterns = tokenize_args(rest);
                if patterns.is_empty() {
                    return Err(KorshError::ConfigParse(format!(
                        "{}:{}: Host directive missing pattern",
                        source,
                        line_idx + 1
                    )));
                }
                current = Some(HostBlock {
                    patterns,
                    source: source.to_string(),
                    ..Default::default()
                });
                continue;
            }

            if key_lower == "match" {
                // Stop accumulating into the prior Host block when a Match section starts.
                if let Some(block) = current.take() {
                    blocks.push(block);
                }
                continue;
            }

            if key_lower == "include" && depth == 0 {
                if let Some(block) = current.take() {
                    blocks.push(block);
                }
                for pattern in tokenize_args(rest) {
                    for include_path in resolve_include_paths(&pattern, base_dir) {
                        if include_path.is_file() {
                            if let Ok(included) = std::fs::read_to_string(&include_path) {
                                let inc_src = include_path.to_string_lossy().to_string();
                                let inc_cfg = Self::parse_with_source(
                                    &included,
                                    &inc_src,
                                    include_path.parent(),
                                    depth + 1,
                                )?;
                                blocks.extend(inc_cfg.blocks);
                            }
                        }
                    }
                }
                continue;
            }

            let target = current.get_or_insert_with(|| HostBlock {
                patterns: vec!["*".to_string()],
                source: source.to_string(),
                ..Default::default()
            });

            match key_lower.as_str() {
                "hostname" => {
                    if target.hostname.is_none() {
                        if let Some(val) = first_arg(rest) {
                            target.hostname = Some(val);
                        }
                    }
                }
                "user" => {
                    if target.user.is_none() {
                        if let Some(val) = first_arg(rest) {
                            target.user = Some(val);
                        }
                    }
                }
                "port" => {
                    if target.port.is_none() {
                        if let Some(val) = first_arg(rest) {
                            let port = val.parse::<u16>().map_err(|_| {
                                KorshError::ConfigParse(format!(
                                    "{}:{}: invalid Port `{}`",
                                    source,
                                    line_idx + 1,
                                    val
                                ))
                            })?;
                            target.port = Some(port);
                        }
                    }
                }
                "identityfile" => {
                    if let Some(val) = first_arg(rest) {
                        target.identity_files.push(expand_tilde(&val));
                    }
                }
                "proxyjump" => {
                    if target.proxy_jump.is_none() {
                        if let Some(val) = first_arg(rest) {
                            if !val.eq_ignore_ascii_case("none") {
                                target.proxy_jump = Some(val);
                            }
                        }
                    }
                }
                "forwardagent" => {
                    if target.forward_agent.is_none() {
                        if let Some(val) = first_arg(rest) {
                            target.forward_agent = Some(parse_yes_no(&val));
                        }
                    }
                }
                _ => {}
            }
        }

        if let Some(block) = current.take() {
            blocks.push(block);
        }

        Ok(Self { blocks })
    }

    /// Resolve effective SSH options for a concrete host alias using OpenSSH first-match-wins rules.
    pub fn resolve(&self, alias: &str) -> HostEntry {
        let mut hostname: Option<String> = None;
        let mut user: Option<String> = None;
        let mut port: Option<u16> = None;
        let mut identity_files: Vec<String> = Vec::new();
        let mut proxy_jump: Option<String> = None;
        let mut forward_agent: Option<bool> = None;
        let mut source: Option<String> = None;

        for block in &self.blocks {
            if !block_matches(&block.patterns, alias) {
                continue;
            }
            if source.is_none() {
                source = Some(block.source.clone());
            }
            if hostname.is_none() {
                hostname = block.hostname.clone();
            }
            if user.is_none() {
                user = block.user.clone();
            }
            if port.is_none() {
                port = block.port;
            }
            for id in &block.identity_files {
                if !identity_files.contains(id) {
                    identity_files.push(id.clone());
                }
            }
            if proxy_jump.is_none() {
                proxy_jump = block.proxy_jump.clone();
            }
            if forward_agent.is_none() {
                forward_agent = block.forward_agent;
            }
        }

        HostEntry {
            alias: alias.to_string(),
            hostname: hostname.unwrap_or_else(|| alias.to_string()),
            user,
            port: port.unwrap_or(22),
            identity_files,
            proxy_jump,
            forward_agent: forward_agent.unwrap_or(false),
            source: source.unwrap_or_else(|| "default".to_string()),
        }
    }

    /// List all concrete (non-wildcard) host entries with wildcard defaults merged in.
    pub fn list_concrete_hosts(&self) -> Vec<HostEntry> {
        let mut seen = HashSet::new();
        let mut entries = Vec::new();

        for block in &self.blocks {
            for pattern in &block.patterns {
                if is_concrete_alias(pattern) && seen.insert(pattern.clone()) {
                    entries.push(self.resolve(pattern));
                }
            }
        }

        entries
    }
}

pub fn expand_tilde(path: &str) -> String {
    if path == "~" {
        if let Some(home) = dirs::home_dir() {
            return home.to_string_lossy().to_string();
        }
    } else if let Some(rest) = path.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest).to_string_lossy().to_string();
        }
    }
    path.to_string()
}

fn is_concrete_alias(pattern: &str) -> bool {
    !pattern.is_empty()
        && !pattern.starts_with('!')
        && !pattern.contains('*')
        && !pattern.contains('?')
}

fn block_matches(patterns: &[String], alias: &str) -> bool {
    let mut matched_positive = false;
    for pattern in patterns {
        if let Some(neg) = pattern.strip_prefix('!') {
            if glob_match(neg, alias) {
                return false;
            }
        } else if glob_match(pattern, alias) {
            matched_positive = true;
        }
    }
    matched_positive
}

fn glob_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let (mut star_idx, mut match_idx) = (None, 0usize);

    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_idx = Some(pi);
            match_idx = ti;
            pi += 1;
        } else if let Some(star) = star_idx {
            pi = star + 1;
            match_idx += 1;
            ti = match_idx;
        } else {
            return false;
        }
    }

    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }

    pi == p.len()
}

fn strip_comment(line: &str) -> &str {
    let mut in_single = false;
    let mut in_double = false;
    for (idx, ch) in line.char_indices() {
        match ch {
            '\'' if !in_double => in_single = !in_single,
            '"' if !in_single => in_double = !in_double,
            '#' if !in_single && !in_double => return &line[..idx],
            _ => {}
        }
    }
    line
}

fn split_directive(line: &str) -> Option<(&str, &str)> {
    let bytes = line.as_bytes();
    let mut i = 0;
    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'=' {
        i += 1;
    }
    if i == 0 {
        return None;
    }
    let key = &line[..i];
    let mut rest = line[i..].trim_start();
    if let Some(after_eq) = rest.strip_prefix('=') {
        rest = after_eq.trim_start();
    }
    if rest.is_empty() {
        return None;
    }
    Some((key, rest))
}

fn tokenize_args(input: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;

    for ch in input.chars() {
        match (quote, ch) {
            (Some(q), c) if c == q => {
                quote = None;
            }
            (Some(_), c) => current.push(c),
            (None, '"' | '\'') => {
                quote = Some(ch);
            }
            (None, c) if c.is_whitespace() => {
                if !current.is_empty() {
                    args.push(std::mem::take(&mut current));
                }
            }
            (None, c) => current.push(c),
        }
    }
    if !current.is_empty() {
        args.push(current);
    }
    args
}

fn first_arg(input: &str) -> Option<String> {
    tokenize_args(input).into_iter().next()
}

fn parse_yes_no(val: &str) -> bool {
    matches!(
        val.to_ascii_lowercase().as_str(),
        "yes" | "true" | "1" | "on"
    )
}

fn resolve_include_paths(pattern: &str, base_dir: Option<&Path>) -> Vec<PathBuf> {
    let expanded = expand_tilde(pattern);
    let candidate = PathBuf::from(&expanded);
    let full = if candidate.is_absolute() {
        candidate
    } else if let Some(dir) = base_dir {
        dir.join(candidate)
    } else if let Some(home) = dirs::home_dir() {
        home.join(".ssh").join(candidate)
    } else {
        candidate
    };

    let Some(file_name) = full.file_name().and_then(|n| n.to_str()) else {
        return Vec::new();
    };
    if !file_name.contains('*') && !file_name.contains('?') {
        return vec![full];
    }

    let Some(parent) = full.parent() else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(parent) else {
        return Vec::new();
    };

    let mut matched: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|de| de.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|name| glob_match(file_name, name))
        })
        .collect();
    matched.sort();
    matched
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_hosts_wildcards_equals_quotes_and_first_match_wins() {
        let raw = r#"
# Production cluster
Host web-1.prod web-2.prod
    HostName=10.0.1.15
    User="deploy"
    Port 2222
    ProxyJump ops@bastion.corp:2200
    IdentityFile "~/.ssh/id_prod"

Host *.prod !web-2.prod
    User ignored-later
    ForwardAgent yes
    IdentityFile ~/.ssh/id_shared

Host *
    User fallback
    Port 22
"#;

        let cfg = SshConfig::parse(raw).expect("parse ssh config");
        let hosts = cfg.list_concrete_hosts();
        assert_eq!(hosts.len(), 2);

        let web1 = &hosts[0];
        assert_eq!(web1.alias, "web-1.prod");
        assert_eq!(web1.hostname, "10.0.1.15");
        assert_eq!(web1.user.as_deref(), Some("deploy"));
        assert_eq!(web1.port, 2222);
        assert_eq!(web1.proxy_jump.as_deref(), Some("ops@bastion.corp:2200"));
        assert!(web1.forward_agent);
        assert_eq!(web1.identity_files.len(), 2);

        let web2 = &hosts[1];
        assert_eq!(web2.alias, "web-2.prod");
        assert!(!web2.forward_agent);
        assert_eq!(web2.identity_files.len(), 1);
    }

    #[test]
    fn resolves_single_level_include() {
        let temp = std::env::temp_dir().join(format!("korsh-ssh-test-{}", uuid::Uuid::new_v4()));
        let conf_d = temp.join("conf.d");
        std::fs::create_dir_all(&conf_d).expect("create temp dir");

        let included = conf_d.join("10-staging.conf");
        std::fs::write(
            &included,
            "Host staging-api\n  HostName 192.168.10.20\n  User ubuntu\n",
        )
        .expect("write included file");

        let main_cfg = temp.join("config");
        std::fs::write(&main_cfg, "Include conf.d/*.conf\n\nHost *\n  Port 2202\n")
            .expect("write main config");

        let parsed = SshConfig::load_from_path(&main_cfg).expect("load main config");
        let hosts = parsed.list_concrete_hosts();
        assert_eq!(hosts.len(), 1);
        assert_eq!(hosts[0].alias, "staging-api");
        assert_eq!(hosts[0].hostname, "192.168.10.20");
        assert_eq!(hosts[0].user.as_deref(), Some("ubuntu"));
        assert_eq!(hosts[0].port, 2202);

        let _ = std::fs::remove_dir_all(&temp);
    }
}
