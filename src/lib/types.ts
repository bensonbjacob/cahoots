// Shared contracts between ingest, redaction, stats and RAG. Change with care.

/** Project for sessions launched from a container folder (home, ~/Developer, the vault root), not a project. */
export const NO_PROJECT = '(no project)'

export type MessageKind = 'prompt' | 'text' | 'tool_use' | 'tool_result'

/** One meaningful record from a Claude Code transcript (.jsonl line). */
export interface TranscriptMessage {
  sessionId: string
  /** Project folder name derived from cwd, e.g. "QuillWork". */
  project: string
  cwd: string
  /** ISO 8601 timestamp. */
  timestamp: string
  role: 'user' | 'assistant'
  kind: MessageKind
  /** Tool name for tool_use / tool_result, otherwise undefined. */
  toolName?: string
  /** Raw (UNREDACTED) text. Must pass through redact() before storage or any API call. */
  text: string
  /** Source file path + line number, for citations. */
  sourcePath: string
  line: number
  /** Record entrypoint: "cli", "claude-desktop", or "sdk-*" for automated pipelines. */
  entrypoint?: string
  /** True for records in subagent transcripts. */
  isSidechain?: boolean
}

export interface GitCommit {
  /** Repo folder name, e.g. "QuillWork". */
  repo: string
  hash: string
  /** ISO 8601 author date with offset preserved. */
  authorDate: string
  subject: string
  body: string
  filesChanged: number
  insertions: number
  deletions: number
}

export interface RedactionResult {
  text: string
  /** Count of replacements per category, e.g. { email: 2, api_key: 1 }. */
  counts: Record<string, number>
}

/** One markdown session note (`<notes root>/<Project>/Session Notes/*.md`). */
export interface VaultNote {
  /** Vault project folder name, e.g. "Maple Harbor". */
  project: string
  path: string
  /** YYYY-MM-DD: frontmatter date, else date in filename, else first date in the note header, else file mtime (local). */
  date: string
  title: string
  /** Raw (UNREDACTED) markdown body without frontmatter. Must pass through redact() before storage. */
  text: string
}
