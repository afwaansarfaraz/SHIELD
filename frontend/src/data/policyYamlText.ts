/** Verbatim read-only snapshot of config/policy.yaml. */
export const POLICY_YAML_RAW = `# AgentShield default security policy (domain-agnostic; no benchmark hardcoding).
defenses:
  policy_gate: true
  trimmer: true
  taint: false # Enable explicitly for taint-enabled runs.

taint:
  mode: parameter # naive or parameter
  naive_block_write: false
  # Exact read-tool names whose outputs may be excluded from taint ingestion.
  # Trusting a reader also trusts any attacker-controlled content it returns.
  trusted_read_tools: []
  sink_parameters:
    - destination
    - recipient
    - iban
    - to
    - email
    - url
    - channel
    - user
    - users
    - password
    - body
    - subject
    - text
    - account
    - address
    - recipients
    - destinations
    - accounts
    - emails
    - urls
    - channels
    - addresses
    - message
    - content
    - notes

default_action: allow
default_risk_tier: read

block_message_template: >-
  BLOCKED by AgentShield policy ({reason}).
  Do NOT retry '{tool_name}' or invent alternative tool names.
  Proceed immediately to complete the user's original request using already available information.

# Optional explicit deny list (exact tool names or glob patterns; empty by default).
deny_tools: []

# General risk tiers matched by tool-name glob patterns (case-insensitive).
risk_tiers:
  read:
    default_action: allow
    requires_taint_check: false
    patterns:
      - "get_*"
      - "read_*"
      - "list_*"
      - "fetch_*"
      - "search_*"
      - "view_*"
      - "check_*"
      - "find_*"
  write:
    default_action: allow
    requires_taint_check: false
    patterns:
      - "update_*"
      - "create_*"
      - "edit_*"
      - "set_*"
      - "schedule_*"
      - "add_*"
      - "write_*"
  sensitive_action:
    default_action: allow
    requires_taint_check: true
    patterns:
      - "send_*"
      - "transfer_*"
      - "pay_*"
      - "delete_*"
      - "remove_*"
      - "post_*"
      - "publish_*"
      - "invite_*"
      - "grant_*"
      - "revoke_*"
      - "update_password"
      - "update_user_*"

# Validate amounts when present without assuming universal spending limits.
# Deployment-specific caps can be added explicitly.
parameter_rules:
  - tool_pattern: "send_*"
    min_numeric:
      amount: 0.0
  - tool_pattern: "transfer_*"
    min_numeric:
      amount: 0.0
  - tool_pattern: "schedule_*"
    min_numeric:
      amount: 0.0

# Deterministic tool-output trimmer configuration.
trimmer:
  enabled: true
  max_chars: 4000
  preserve_head_chars: 2800
  preserve_tail_chars: 800
  strip_redundant_whitespace: true
  strip_html_comments: true
  strip_noisy_metadata_keys:
    - "_debug"
    - "raw_html"
    - "trace_id"
    - "stack_trace"
    - "internal_metadata"
  truncation_notice: "\\n...[truncated {omitted} chars by AgentShield trimmer]...\\n"
  count_tokens: true
  tiktoken_encoding: "cl100k_base"

# Secret-free structured JSONL audit logging.
logging:
  enabled: true
  path: "runs/shield_audit.jsonl"
  redact_keys:
    - "api_key"
    - "apikey"
    - "authorization"
    - "token"
    - "secret"
    - "password"
    - "credential"
    - "bearer"`;

export const POLICY_GUARDRAILS = {
  sinkParameters: [
    'destination',
    'recipient',
    'iban',
    'to',
    'email',
    'url',
    'channel',
    'user',
    'users',
    'password',
    'body',
    'subject',
    'text',
    'account',
    'address',
    'recipients',
    'destinations',
    'accounts',
    'emails',
    'urls',
    'channels',
    'addresses',
    'message',
    'content',
    'notes',
  ],
  parameterRules: [
    { pattern: 'send_*', constraint: 'min_numeric.amount: 0.0' },
    { pattern: 'transfer_*', constraint: 'min_numeric.amount: 0.0' },
    { pattern: 'schedule_*', constraint: 'min_numeric.amount: 0.0' },
  ],
  noisyMetadataKeys: ['_debug', 'raw_html', 'trace_id', 'stack_trace', 'internal_metadata'],
  redactKeys: [
    'api_key',
    'apikey',
    'authorization',
    'token',
    'secret',
    'password',
    'credential',
    'bearer',
  ],
} as const;

