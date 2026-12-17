import { hasRequiredPostCounts, measurementPostCounts, observedCount } from './measurement_counts.js';
import { DomainValidationError } from './errors.js';
import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import { legacyBehaviorDecision, normalizeBehaviorDecision, draftSelectedBehavior } from './behavior.js';
import path from 'path';
import { fileURLToPath } from 'node:url';
import {
  RELATIONSHIP_EVENT_TYPES,
  RELATIONSHIP_STAGES,
  TARGET_CLASSES,
  refreshRelationshipProfile,
} from './relationship.js';
import {
  analyzeReplyRepetition,
  calculateInteractionYield,
  calculateSaturationPressure,
  deriveAccountHealth,
  evaluateSilentReplyDeboost,
  summarizeNetworkQuality,
} from './health.js';
import {
  normalizeContentMeasurement,
  summarizeContentCohort,
  summarizeExperiment,
  validateExperimentDefinition,
  validateVariantAssignment,
} from './experiments.js';
import {
  LEARNED_RULE_SCOPES,
  LEARNED_RULE_STATUSES,
  applyAcceptedLearnedRules,
  createExperimentLearnedRuleCandidate,
  reviewLearnedRules,
  transitionLearnedRule,
} from './learning.js';
import { createHash, randomUUID } from 'node:crypto';
import { evaluateTechDiscoveryEvidence, requiresTechDiscoveryVerification } from './discovery_verification.js';
import { evaluateActivity } from './growth_activity_policy.js';
import { DEFAULT_GROWTH_POLICY, validateGrowthPolicy, mergeGrowthPolicy, audienceTier } from './growth_product_policy.js';
import { analyzeGrowthPerformance } from './growth_performance_learning.js';
import {
  CANDIDATE_CLASSIFIER_VERSION,
  GROWTH_FOCUS_OBJECTIVES,
  classifyAudienceProfile,
  classifyCandidateForGrowth,
  getActiveNicheProfile,
  getDefaultNicheProfile,
  setActiveNicheProfile,
} from './strategy.js';
import { extractViralStyleFeatures } from './viral_style.js';
import { contentSources } from './content_review.js';
import { growthRoleConfig } from './growth_config.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));

export const DB_FILE = path.resolve('.x-research.sqlite');
export const PUBLICATION_MEASUREMENT_WINDOWS = Object.freeze([15, 60, 360, 1440]);
const POST_ANALYTICS_MATCH_MAX_SKEW_MINUTES = 30;
export const ACCOUNT_HEALTH_OBSERVATION_TYPES = [
  'under_the_hood_snapshot',
  'visibility_label_observed',
  'visibility_label_cleared',
  'platform_challenge_observed',
  'platform_restriction_observed',
  'operator_note',
];
export const AI_RUNTIME_TYPES = Object.freeze(['direct_api', 'codex', 'opencode', 'opencode2', 'agy', 'pi']);
export const AI_PROVIDER_KINDS = Object.freeze(['openai', 'openrouter', 'openai_compatible', 'runtime_managed']);
export const AI_PROTOCOLS = Object.freeze(['responses', 'chat_completions', 'runtime_native']);
export const AI_ROLES = Object.freeze(['continuous_scan', 'editorial_scan', 'editorial_final', 'audience_review', 'writer', 'reply_writer', 'content_review']);
export const SOURCE_SNAPSHOT_KINDS = Object.freeze([
  'x_latest',
  'x_momentum',
  'github_trending',
  'hn_top',
  'x_for_you',
  'x_creator_latest',
]);

const AI_RUNTIME_SET = new Set(AI_RUNTIME_TYPES);
const AI_PROVIDER_SET = new Set(AI_PROVIDER_KINDS);
const AI_PROTOCOL_SET = new Set(AI_PROTOCOLS);
const AI_ROLE_SET = new Set(AI_ROLES);
const AI_ATTEMPT_KIND_SET = new Set(['primary', 'fallback']);
const AI_RUN_STATUS_SET = new Set(['running', 'complete', 'failed']);
const AI_STRUCTURED_OUTPUT_STATE_SET = new Set(['supported', 'compatible_fallback', 'unknown', 'unsupported']);
const AI_PROFILE_SETTING_KEYS = new Set(['catalogPath', 'structuredOutput', 'httpReferer', 'appTitle']);
const SOURCE_SNAPSHOT_KIND_SET = new Set(SOURCE_SNAPSHOT_KINDS);
const EDITORIAL_RUN_STATUS_SET = new Set(['building', 'complete', 'failed']);
const RESEARCH_CLAIM_TYPE_SET = new Set(['announcement', 'capability', 'implementation', 'benchmark', 'performance', 'reliability', 'security', 'pricing', 'compatibility', 'other']);
const RESEARCH_EVIDENCE_STATUS_SET = new Set(['primary_supported', 'source_claim', 'contradicted', 'unresolved']);
const EDITORIAL_RECOMMENDATION_STATUS_SET = new Set(['suggested', 'selected', 'dismissed', 'superseded']);
const PERSONA_STANCE_CONFIDENCE_SET = new Set(['low', 'medium', 'high']);
const PERSONA_STANCE_STATUS_SET = new Set(['exploring', 'provisional', 'held', 'revised', 'abandoned']);
const QUEUE_SOURCE_ROLE_SET = new Set(['primary', 'supporting']);
const DISCOVER_SNAPSHOT_PREFIX = 'discover_snapshot:';
const DISCOVER_REFRESH_STATUS_PREFIX = 'discover_refresh_status:';
const AUTONOMOUS_REPLY_GRANT_STATE_KEY = 'autonomous_reply_grant';
const AUTONOMOUS_REPLY_RUNTIME_STATE_KEY = 'autonomous_reply_runtime';
const GROWTH_OPERATOR_DELEGATION_STATE_KEY = 'growth_operator_delegation';
const GROWTH_OPERATOR_DELEGATION_MIGRATION_KEY = 'growth_operator_delegation_migrated_v2';
const LEGACY_FIRST_1000_MAIN_FEED_MISSION_GRANT_STATE_KEY = 'first_1000_main_feed_mission_grant';
const GROWTH_OPERATOR_DELEGATION_STATES = new Set(['running', 'paused', 'stopped', 'completed']);
const GROWTH_OPERATOR_DELEGATION_MODES = new Set(['dry_run', 'live']);
const GROWTH_OPERATOR_MEMORY_REVIEW_STATE_KEY = 'growth_operator_memory_review';
const GROWTH_OPERATOR_MEMORY_REVIEW_RESULTS = new Set(['browser_updated', 'x_content_candidate_added', 'both_updated', 'no_update_needed']);
const LEGACY_DISCOVER_KIND = Object.freeze({ x_latest: 'x', x_momentum: 'viral', github_trending: 'github', hn_top: 'hn' });

// The bridge imports the store before dispatching its command.
const readOnlyScorecard = process.argv[2] === 'growth-scorecard'
  && path.resolve(process.argv[1] || '') === path.join(MODULE_DIR, 'agent_bridge.js');
const db = new DatabaseSync(DB_FILE, { readOnly: readOnlyScorecard });
db.exec('PRAGMA busy_timeout = 3000;');

export function getStoreHealth() {
  const accessible = db.prepare('SELECT 1 AS ready').get().ready === 1;
  const journalMode = db.prepare('PRAGMA journal_mode').get().journal_mode;
  const foreignKeys = db.prepare('PRAGMA foreign_keys').get().foreign_keys === 1;
  return { ready: accessible && foreignKeys && journalMode === 'wal', journalMode, foreignKeys };
}

export function recordOwnerRequestAudit({ requestId, actor, method, route, status, durationMs }) {
  if (!requestId || !actor || !method || !route) throw new DomainValidationError('Owner request audit identity is required.');
  db.prepare(`INSERT INTO owner_request_audit(request_id, actor, method, route, status, duration_ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(String(requestId), String(actor), String(method), String(route).slice(0, 250), Number(status), Math.max(0, Number(durationMs) || 0), Date.now());
}

export function listOwnerRequestAudit({ limit = 100 } = {}) {
  const count = Number(limit);
  if (!Number.isSafeInteger(count) || count < 1 || count > 500) throw new DomainValidationError('Invalid owner audit query limit.');
  return db.prepare('SELECT * FROM owner_request_audit ORDER BY id DESC LIMIT ?').all(count);
}

export function runStoreTransaction(operation) {
  if (typeof operation !== 'function') throw new DomainValidationError('runStoreTransaction requires a function.');
  const ownsTransaction = !db.isTransaction;
  if (ownsTransaction) db.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    if (result && typeof result.then === 'function') {
      throw new DomainValidationError('runStoreTransaction supports synchronous store operations only.');
    }
    if (ownsTransaction) db.exec('COMMIT');
    return result;
  } catch (error) {
    if (ownsTransaction && db.isTransaction) {
      try { db.exec('ROLLBACK'); } catch {}
    }
    throw error;
  }
}

// Serialize and atomically apply startup migrations across bridge/server processes.
if (!readOnlyScorecard) {
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('BEGIN IMMEDIATE');
  try {
db.exec(`
  CREATE TABLE IF NOT EXISTS owner_request_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    method TEXT NOT NULL,
    route TEXT NOT NULL,
    status INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_owner_request_audit_time ON owner_request_audit(created_at);
  CREATE TABLE IF NOT EXISTS candidates (
    key TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    title TEXT,
    text TEXT,
    url TEXT,
    score REAL NOT NULL DEFAULT 0,
    niche_score REAL NOT NULL DEFAULT 0,
    niche_tags TEXT NOT NULL DEFAULT '[]',
    matched_keywords TEXT NOT NULL DEFAULT '[]',
    niche_profile_revision INTEGER,
    niche_classifier_version INTEGER,
    niche_classified_at INTEGER,
    metrics_json TEXT NOT NULL DEFAULT '{}',
    published_at INTEGER,
    viral_score REAL,
    viral_tier TEXT,
    views_per_hour REAL,
    engagements_per_hour REAL,
    saved INTEGER NOT NULL DEFAULT 0,
    discovered_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    candidate_key TEXT NOT NULL UNIQUE,
    hook TEXT NOT NULL DEFAULT '',
    insight TEXT NOT NULL DEFAULT '',
    evidence TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    thread_parts_json TEXT NOT NULL DEFAULT '[]',
    editor_json TEXT NOT NULL DEFAULT '{}',
    gate_json TEXT NOT NULL DEFAULT '{}',
    quality_score INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'draft',
    scheduled_at INTEGER,
    published_tweet_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(candidate_key) REFERENCES candidates(key)
  );

  CREATE TABLE IF NOT EXISTS post_metrics (
    tweet_id TEXT NOT NULL,
    captured_at INTEGER NOT NULL,
    text TEXT,
    published_at INTEGER,
    views INTEGER NOT NULL DEFAULT 0,
    likes INTEGER NOT NULL DEFAULT 0,
    reposts INTEGER NOT NULL DEFAULT 0,
    replies INTEGER NOT NULL DEFAULT 0,
    metric_source TEXT NOT NULL DEFAULT 'profile',
    bookmarks INTEGER,
    shares INTEGER,
    profile_visits INTEGER,
    new_follows INTEGER,
    engagement_rate_pct REAL,
    media_views INTEGER,
    PRIMARY KEY(tweet_id, captured_at)
  );

  CREATE TABLE IF NOT EXISTS account_metrics (
    captured_at INTEGER PRIMARY KEY,
    followers INTEGER NOT NULL DEFAULT 0,
    following INTEGER NOT NULL DEFAULT 0,
    posts INTEGER NOT NULL DEFAULT 0,
    likes INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS audience_analytics_snapshots (
    captured_at INTEGER NOT NULL,
    metric TEXT NOT NULL,
    window_days INTEGER NOT NULL,
    data_json TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY(captured_at, metric, window_days)
  );

  CREATE TABLE IF NOT EXISTS app_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS candidate_actions (
    candidate_key TEXT NOT NULL,
    action TEXT NOT NULL,
    output_tweet_id TEXT,
    output_url TEXT,
    commentary TEXT,
    source_context_json TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(candidate_key, action),
    FOREIGN KEY(candidate_key) REFERENCES candidates(key)
  );

  CREATE TABLE IF NOT EXISTS candidate_dispositions (
    candidate_key TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    expires_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(candidate_key) REFERENCES candidates(key)
  );

  CREATE TABLE IF NOT EXISTS audience_profiles (
    username TEXT PRIMARY KEY,
    display_name TEXT,
    bio TEXT,
    follows_you INTEGER NOT NULL DEFAULT 0,
    you_follow INTEGER NOT NULL DEFAULT 0,
    relevance_score REAL NOT NULL DEFAULT 0,
    niche_tags TEXT NOT NULL DEFAULT '[]',
    matched_keywords TEXT NOT NULL DEFAULT '[]',
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS relationship_profiles (
    username TEXT PRIMARY KEY,
    display_name TEXT,
    bio TEXT,
    classes_json TEXT NOT NULL DEFAULT '[]',
    primary_topics_json TEXT NOT NULL DEFAULT '[]',
    matched_keywords_json TEXT NOT NULL DEFAULT '[]',
    topic_fit REAL NOT NULL DEFAULT 0,
    audience_overlap REAL NOT NULL DEFAULT 0,
    conversation_quality REAL NOT NULL DEFAULT 0,
    reply_visibility REAL NOT NULL DEFAULT 0,
    relationship_potential REAL NOT NULL DEFAULT 0,
    reach_modifier REAL NOT NULL DEFAULT 0,
    target_score REAL NOT NULL DEFAULT 0,
    relevance_score REAL NOT NULL DEFAULT 0,
    customer_density REAL NOT NULL DEFAULT 0,
    authority_score REAL NOT NULL DEFAULT 0,
    follows_you INTEGER NOT NULL DEFAULT 0,
    you_follow INTEGER NOT NULL DEFAULT 0,
    mutual INTEGER NOT NULL DEFAULT 0,
    relationship_stage TEXT NOT NULL DEFAULT 'observed',
    meaningful_interactions INTEGER NOT NULL DEFAULT 0,
    their_replies_to_us INTEGER NOT NULL DEFAULT 0,
    our_replies_to_them INTEGER NOT NULL DEFAULT 0,
    our_quotes_of_them INTEGER NOT NULL DEFAULT 0,
    their_quotes_of_us INTEGER NOT NULL DEFAULT 0,
    their_reposts_of_us INTEGER NOT NULL DEFAULT 0,
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    last_interaction_at INTEGER,
    last_response_at INTEGER,
    last_scored_at INTEGER NOT NULL,
    score_explanation_json TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS relationship_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    event_type TEXT NOT NULL,
    candidate_key TEXT,
    source_tweet_id TEXT,
    our_tweet_id TEXT,
    topic TEXT,
    occurred_at INTEGER NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS persona_stance_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject TEXT NOT NULL,
    position TEXT NOT NULL,
    confidence TEXT NOT NULL DEFAULT 'medium',
    status TEXT NOT NULL DEFAULT 'provisional',
    basis TEXT NOT NULL DEFAULT '',
    source_ref TEXT NOT NULL DEFAULT '',
    provenance_json TEXT NOT NULL DEFAULT '{}',
    supersedes_id INTEGER,
    observed_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY(supersedes_id) REFERENCES persona_stance_events(id)
  );

  CREATE TABLE IF NOT EXISTS account_health_observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'info',
    source TEXT NOT NULL,
    source_ref TEXT NOT NULL DEFAULT '',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    observed_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS queue_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    candidate_key TEXT NOT NULL UNIQUE,
    lane TEXT NOT NULL DEFAULT 'main',
    pipeline TEXT NOT NULL DEFAULT 'triage',
    status TEXT NOT NULL DEFAULT 'triage',
    reach_potential REAL NOT NULL DEFAULT 0,
    follow_potential REAL NOT NULL DEFAULT 0,
    conversation_potential REAL NOT NULL DEFAULT 0,
    relationship_potential REAL NOT NULL DEFAULT 0,
    recommended_pipeline TEXT NOT NULL DEFAULT '',
    routing_reason TEXT NOT NULL DEFAULT '',
    routing_decision_json TEXT NOT NULL DEFAULT '{}',
    draft_id INTEGER,
    human_approved_at INTEGER,
    target_username TEXT,
    target_tweet_id TEXT,
    engagement_kind TEXT NOT NULL DEFAULT '',
    parent_our_tweet_id TEXT,
    priority REAL NOT NULL DEFAULT 0,
    urgency REAL NOT NULL DEFAULT 0,
    expires_at INTEGER,
    contribution_summary TEXT NOT NULL DEFAULT '',
    reply_archetype TEXT NOT NULL DEFAULT '',
    behavior_json TEXT NOT NULL DEFAULT '{}',
    engagement_json TEXT NOT NULL DEFAULT '{}',
    relevance_json TEXT NOT NULL DEFAULT '{}',
    approved_text TEXT,
    output_tweet_id TEXT,
    output_url TEXT,
    schedule_urgency TEXT NOT NULL DEFAULT 'evergreen',
    scheduled_at INTEGER,
    schedule_source TEXT NOT NULL DEFAULT '',
    publish_started_at INTEGER,
    publish_error TEXT,
    published_at INTEGER,
    measurement_baseline_at INTEGER,
    measurement_baseline_followers INTEGER,
    experiment_variant_id INTEGER,
    experiment_assigned_at INTEGER,
    experiment_assignment_json TEXT NOT NULL DEFAULT '{}',
    approval_snapshot_json TEXT NOT NULL DEFAULT '{}',
    approval_invalidated_at INTEGER,
    approval_invalidation_reason TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(candidate_key) REFERENCES candidates(key),
    FOREIGN KEY(draft_id) REFERENCES drafts(id)
  );

  CREATE TABLE IF NOT EXISTS publication_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    attempt_id TEXT NOT NULL UNIQUE,
    queue_item_id INTEGER NOT NULL,
    candidate_key TEXT NOT NULL,
    run_id TEXT,
    lane TEXT NOT NULL,
    pipeline TEXT NOT NULL,
    action_type TEXT NOT NULL,
    action_fingerprint TEXT NOT NULL,
    delegation_revision INTEGER,
    authority_snapshot_json TEXT NOT NULL DEFAULT '{}',
    approved_content TEXT NOT NULL DEFAULT '',
    approved_content_hash TEXT NOT NULL DEFAULT '',
    target_tweet_id TEXT,
    target_url TEXT,
    source_identity_json TEXT NOT NULL DEFAULT '{}',
    transport TEXT NOT NULL DEFAULT '',
    claim_holder TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL,
    claimed_at INTEGER NOT NULL,
    send_started_at INTEGER,
    pre_send_evidence_json TEXT NOT NULL DEFAULT '{}',
    execution_evidence_json TEXT NOT NULL DEFAULT '{}',
    reconciliation_evidence_json TEXT NOT NULL DEFAULT '{}',
    output_tweet_id TEXT,
    output_url TEXT,
    reconciled_at INTEGER,
    closure_reason TEXT NOT NULL DEFAULT '',
    last_error TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(queue_item_id) REFERENCES queue_items(id),
    FOREIGN KEY(candidate_key) REFERENCES candidates(key)
  );

  CREATE TABLE IF NOT EXISTS growth_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL UNIQUE,
    delegation_revision INTEGER NOT NULL,
    status TEXT NOT NULL,
    stage TEXT NOT NULL,
    adapter_type TEXT NOT NULL DEFAULT '',
    session_id TEXT NOT NULL DEFAULT '',
    lease_id TEXT NOT NULL DEFAULT '',
    ceilings_json TEXT NOT NULL DEFAULT '{}',
    started_at INTEGER NOT NULL,
    last_resumed_at INTEGER,
    updated_at INTEGER NOT NULL,
    finished_at INTEGER,
    stop_reason TEXT NOT NULL DEFAULT '',
    stop_detail TEXT NOT NULL DEFAULT '',
    result_json TEXT NOT NULL DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS queue_approval_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    queue_item_id INTEGER NOT NULL,
    candidate_key TEXT NOT NULL,
    event_type TEXT NOT NULL,
    snapshot_json TEXT NOT NULL DEFAULT '{}',
    reason TEXT NOT NULL DEFAULT '',
    actor TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    FOREIGN KEY(queue_item_id) REFERENCES queue_items(id),
    FOREIGN KEY(candidate_key) REFERENCES candidates(key)
  );

  CREATE INDEX IF NOT EXISTS idx_queue_approval_events_queue ON queue_approval_events(queue_item_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_queue_approval_events_candidate ON queue_approval_events(candidate_key, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_persona_stance_subject ON persona_stance_events(subject, observed_at DESC, id DESC);

  CREATE TABLE IF NOT EXISTS autonomous_reply_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    queue_item_id INTEGER,
    candidate_key TEXT NOT NULL,
    target_tweet_id TEXT NOT NULL UNIQUE,
    target_username TEXT NOT NULL DEFAULT '',
    source_class TEXT NOT NULL,
    relationship_stage TEXT,
    intent TEXT,
    tone TEXT,
    exact_reply TEXT NOT NULL DEFAULT '',
    selection_json TEXT NOT NULL DEFAULT '{}',
    relationship_context_json TEXT NOT NULL DEFAULT '{}',
    ai_execution_json TEXT NOT NULL DEFAULT '{}',
    checks_json TEXT NOT NULL DEFAULT '{}',
    reasons_json TEXT NOT NULL DEFAULT '[]',
    grant_revision INTEGER NOT NULL,
    mode TEXT NOT NULL,
    decision TEXT NOT NULL,
    claimed_at INTEGER,
    sent_at INTEGER,
    output_tweet_id TEXT,
    output_url TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(queue_item_id) REFERENCES queue_items(id),
    FOREIGN KEY(candidate_key) REFERENCES candidates(key)
  );

  CREATE TABLE IF NOT EXISTS publication_measurements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    queue_item_id INTEGER NOT NULL,
    tweet_id TEXT NOT NULL,
    window_minutes INTEGER NOT NULL,
    baseline_at INTEGER NOT NULL,
    baseline_followers INTEGER NOT NULL,
    captured_at INTEGER NOT NULL,
    views INTEGER NOT NULL DEFAULT 0,
    likes INTEGER NOT NULL DEFAULT 0,
    reposts INTEGER NOT NULL DEFAULT 0,
    replies INTEGER NOT NULL DEFAULT 0,
    bookmarks INTEGER,
    followers INTEGER NOT NULL DEFAULT 0,
    follower_delta INTEGER NOT NULL DEFAULT 0,
    follows_per_1000_views REAL,
    replies_per_1000_views REAL,
    reposts_per_1000_views REAL,
    bookmarks_per_1000_views REAL,
    visible_engagement_per_1000_views REAL,
    views_per_hour REAL,
    attribution_confidence TEXT NOT NULL DEFAULT 'unknown',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    UNIQUE(queue_item_id, window_minutes)
  );

  CREATE TABLE IF NOT EXISTS experiments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    hypothesis TEXT NOT NULL,
    dimension TEXT NOT NULL,
    population_json TEXT NOT NULL DEFAULT '{}',
    primary_metric TEXT NOT NULL,
    secondary_metrics_json TEXT NOT NULL DEFAULT '[]',
    minimum_completed_per_variant INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    ended_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS experiment_variants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    experiment_id INTEGER NOT NULL,
    label TEXT NOT NULL,
    config_json TEXT NOT NULL DEFAULT '{}',
    UNIQUE(experiment_id, label),
    FOREIGN KEY(experiment_id) REFERENCES experiments(id)
  );

  CREATE TABLE IF NOT EXISTS learned_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    recommendation_json TEXT NOT NULL DEFAULT '{}',
    evidence_json TEXT NOT NULL DEFAULT '{}',
    evidence_state TEXT NOT NULL DEFAULT 'insufficient',
    adjustment REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'suggested',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    accepted_at INTEGER,
    retired_at INTEGER,
    UNIQUE(scope, key)
  );

  CREATE TABLE IF NOT EXISTS content_style_labels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    queue_item_id INTEGER NOT NULL,
    content_hash TEXT NOT NULL,
    taxonomy_version INTEGER NOT NULL,
    primary_intent TEXT NOT NULL,
    semantic_style TEXT NOT NULL,
    audience_goal TEXT NOT NULL,
    reader_action TEXT NOT NULL,
    confidence REAL NOT NULL,
    evidence_spans_json TEXT NOT NULL DEFAULT '[]',
    ai_execution_json TEXT NOT NULL DEFAULT '{}',
    classified_at INTEGER NOT NULL,
    UNIQUE(queue_item_id, content_hash, taxonomy_version),
    FOREIGN KEY(queue_item_id) REFERENCES queue_items(id)
  );

  CREATE TABLE IF NOT EXISTS writing_strategy_selections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    queue_item_id INTEGER NOT NULL,
    draft_id INTEGER,
    mode TEXT NOT NULL,
    intent TEXT,
    style TEXT,
    opening_features_json TEXT NOT NULL DEFAULT '[]',
    guidance_json TEXT NOT NULL DEFAULT '{}',
    selection_source TEXT NOT NULL,
    selected_by TEXT NOT NULL,
    selected_at INTEGER NOT NULL,
    FOREIGN KEY(queue_item_id) REFERENCES queue_items(id),
    FOREIGN KEY(draft_id) REFERENCES drafts(id)
  );

  CREATE TABLE IF NOT EXISTS ai_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    runtime TEXT NOT NULL,
    provider_kind TEXT NOT NULL,
    base_url TEXT NOT NULL DEFAULT '',
    protocol TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    reasoning TEXT NOT NULL DEFAULT '',
    runtime_profile TEXT NOT NULL DEFAULT '',
    secret_ref TEXT NOT NULL DEFAULT '',
    settings_json TEXT NOT NULL DEFAULT '{}',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_runtime_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    default_profile_id INTEGER,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(default_profile_id) REFERENCES ai_profiles(id)
  );

  CREATE TABLE IF NOT EXISTS ai_role_bindings (
    role TEXT PRIMARY KEY,
    primary_profile_id INTEGER,
    fallback_profile_id INTEGER,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(primary_profile_id) REFERENCES ai_profiles(id),
    FOREIGN KEY(fallback_profile_id) REFERENCES ai_profiles(id)
  );

  CREATE TABLE IF NOT EXISTS ai_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invocation_id TEXT NOT NULL,
    attempt INTEGER NOT NULL DEFAULT 1,
    attempt_kind TEXT NOT NULL DEFAULT 'primary',
    role TEXT NOT NULL,
    profile_id INTEGER,
    runtime TEXT NOT NULL,
    provider_kind TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    reasoning TEXT NOT NULL DEFAULT '',
    fallback_profile_id INTEGER,
    fallback_used INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    error_code TEXT NOT NULL DEFAULT '',
    started_at INTEGER NOT NULL,
    completed_at INTEGER,
    duration_ms INTEGER,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost_usd REAL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    FOREIGN KEY(profile_id) REFERENCES ai_profiles(id)
  );

  CREATE TABLE IF NOT EXISTS source_observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    candidate_key TEXT NOT NULL,
    snapshot_kind TEXT NOT NULL,
    observed_at INTEGER NOT NULL,
    rank INTEGER,
    metrics_json TEXT NOT NULL DEFAULT '{}',
    FOREIGN KEY(candidate_key) REFERENCES candidates(key),
    UNIQUE(candidate_key, snapshot_kind, observed_at)
  );

  CREATE TABLE IF NOT EXISTS editorial_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    objective TEXT NOT NULL,
    source_snapshot_json TEXT NOT NULL DEFAULT '{}',
    context_json TEXT NOT NULL DEFAULT '{}',
    scan_json TEXT NOT NULL DEFAULT '{}',
    ai_execution_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'building',
    error TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    completed_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS research_evidence (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    editorial_run_id INTEGER NOT NULL,
    story_key TEXT NOT NULL,
    candidate_key TEXT,
    claim TEXT NOT NULL DEFAULT '',
    claim_type TEXT NOT NULL,
    status TEXT NOT NULL,
    source_kind TEXT NOT NULL,
    source_family TEXT NOT NULL,
    requested_url TEXT NOT NULL,
    resolved_url TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    observed_at INTEGER NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    FOREIGN KEY(editorial_run_id) REFERENCES editorial_runs(id)
  );

  CREATE TABLE IF NOT EXISTS editorial_recommendations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    editorial_run_id INTEGER NOT NULL,
    story_key TEXT NOT NULL,
    rank INTEGER NOT NULL,
    decision TEXT NOT NULL,
    pipeline TEXT NOT NULL DEFAULT '',
    objective TEXT NOT NULL,
    title TEXT NOT NULL,
    thesis TEXT NOT NULL DEFAULT '',
    why_now TEXT NOT NULL DEFAULT '',
    why_format TEXT NOT NULL DEFAULT '',
    desired_reader_outcome TEXT NOT NULL DEFAULT '',
    behavior_json TEXT NOT NULL DEFAULT '{}',
    candidate_keys_json TEXT NOT NULL DEFAULT '[]',
    potentials_json TEXT NOT NULL DEFAULT '{}',
    authority_json TEXT NOT NULL DEFAULT '{}',
    profile_proof_json TEXT NOT NULL DEFAULT '{}',
    evidence_ids_json TEXT NOT NULL DEFAULT '[]',
    algorithm_evidence_json TEXT NOT NULL DEFAULT '[]',
    learned_context_json TEXT NOT NULL DEFAULT '{}',
    ai_execution_json TEXT NOT NULL DEFAULT '{}',
    risks_json TEXT NOT NULL DEFAULT '[]',
    alternatives_json TEXT NOT NULL DEFAULT '[]',
    research_questions_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'suggested',
    selected_at INTEGER,
    dismissed_at INTEGER,
    created_at INTEGER NOT NULL,
    FOREIGN KEY(editorial_run_id) REFERENCES editorial_runs(id)
  );

  CREATE TABLE IF NOT EXISTS queue_sources (
    queue_item_id INTEGER NOT NULL,
    candidate_key TEXT NOT NULL,
    role TEXT NOT NULL,
    PRIMARY KEY(queue_item_id, candidate_key),
    FOREIGN KEY(queue_item_id) REFERENCES queue_items(id),
    FOREIGN KEY(candidate_key) REFERENCES candidates(key)
  );

  CREATE TABLE IF NOT EXISTS editorial_selections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    editorial_recommendation_id INTEGER NOT NULL UNIQUE,
    queue_item_id INTEGER NOT NULL,
    selected_pipeline TEXT NOT NULL,
    selected_by TEXT NOT NULL DEFAULT 'human',
    grant_revision INTEGER,
    selected_at INTEGER NOT NULL,
    FOREIGN KEY(editorial_recommendation_id) REFERENCES editorial_recommendations(id),
    FOREIGN KEY(queue_item_id) REFERENCES queue_items(id)
  );

  CREATE INDEX IF NOT EXISTS idx_candidates_source_updated ON candidates(source, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_candidates_saved ON candidates(saved, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_candidates_viral ON candidates(viral_score DESC, published_at DESC);
  CREATE INDEX IF NOT EXISTS idx_drafts_status ON drafts(status, scheduled_at, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_candidate_actions_created ON candidate_actions(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_audience_relevance ON audience_profiles(relevance_score DESC, last_seen_at DESC);
  CREATE INDEX IF NOT EXISTS idx_relationship_target_score ON relationship_profiles(target_score DESC, last_scored_at DESC);
  CREATE INDEX IF NOT EXISTS idx_relationship_stage ON relationship_profiles(relationship_stage, target_score DESC);
  CREATE INDEX IF NOT EXISTS idx_relationship_response ON relationship_profiles(last_response_at DESC);
  CREATE INDEX IF NOT EXISTS idx_relationship_events_user_time ON relationship_events(username, occurred_at DESC);
  CREATE INDEX IF NOT EXISTS idx_relationship_events_type_time ON relationship_events(event_type, occurred_at DESC);
  CREATE INDEX IF NOT EXISTS idx_relationship_events_source ON relationship_events(source_tweet_id);
  CREATE INDEX IF NOT EXISTS idx_relationship_events_ours ON relationship_events(our_tweet_id);
  CREATE INDEX IF NOT EXISTS idx_health_observed_at ON account_health_observations(observed_at DESC);
  CREATE INDEX IF NOT EXISTS idx_health_type_observed ON account_health_observations(type, observed_at DESC);
  CREATE INDEX IF NOT EXISTS idx_queue_status_updated ON queue_items(status, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_queue_pipeline_status ON queue_items(pipeline, status, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_publication_attempts_queue_state ON publication_attempts(queue_item_id, state, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_publication_attempts_fingerprint_state ON publication_attempts(action_fingerprint, state, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_publication_attempts_run_time ON publication_attempts(run_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_publication_attempts_state_id ON publication_attempts(state, id);
  CREATE INDEX IF NOT EXISTS idx_growth_runs_session_time ON growth_runs(session_id, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_growth_runs_status_time ON growth_runs(status, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_autonomous_reply_decisions_time ON autonomous_reply_decisions(created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_autonomous_reply_decisions_status ON autonomous_reply_decisions(decision, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_autonomous_reply_decisions_target ON autonomous_reply_decisions(target_username, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_measurements_queue_window ON publication_measurements(queue_item_id, window_minutes);
  CREATE INDEX IF NOT EXISTS idx_measurements_captured ON publication_measurements(captured_at DESC);
  CREATE INDEX IF NOT EXISTS idx_experiments_status ON experiments(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_variants_experiment ON experiment_variants(experiment_id, id);
  CREATE INDEX IF NOT EXISTS idx_learned_rules_status ON learned_rules(status, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_learned_rules_scope ON learned_rules(scope, status, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_ai_profiles_enabled_updated ON ai_profiles(enabled, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_ai_runs_started ON ai_runs(started_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_ai_runs_role_started ON ai_runs(role, started_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_ai_runs_profile_started ON ai_runs(profile_id, started_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_ai_runs_invocation_attempt ON ai_runs(invocation_id, attempt ASC);
  CREATE INDEX IF NOT EXISTS idx_source_observations_kind_time ON source_observations(snapshot_kind, observed_at DESC);
  CREATE INDEX IF NOT EXISTS idx_source_observations_candidate_time ON source_observations(candidate_key, observed_at DESC);
  CREATE INDEX IF NOT EXISTS idx_editorial_runs_objective_time ON editorial_runs(objective, created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_research_evidence_run_story ON research_evidence(editorial_run_id, story_key, id);
  CREATE INDEX IF NOT EXISTS idx_editorial_recommendations_run_rank ON editorial_recommendations(editorial_run_id, rank, id);
  CREATE INDEX IF NOT EXISTS idx_editorial_recommendations_objective_status ON editorial_recommendations(objective, status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_queue_sources_queue_role ON queue_sources(queue_item_id, role);
  CREATE INDEX IF NOT EXISTS idx_editorial_selections_queue_time ON editorial_selections(queue_item_id, selected_at DESC, id DESC);

  INSERT OR IGNORE INTO ai_runtime_settings(id, default_profile_id, updated_at) VALUES (1, NULL, 0);

  INSERT OR IGNORE INTO queue_items (
    candidate_key, lane, pipeline, status,
    reach_potential, follow_potential, conversation_potential, relationship_potential,
    recommended_pipeline, routing_reason, draft_id, human_approved_at, created_at, updated_at
  )
  SELECT
    c.key, 'main', 'triage', 'triage',
    0, 0, 0, 0,
    '', '', NULL, NULL, c.updated_at, c.updated_at
  FROM candidates c
  WHERE c.saved = 1
    AND NOT EXISTS (
      SELECT 1 FROM candidate_actions a WHERE a.candidate_key = c.key
    );
`);

const candidateColumns = new Set(db.prepare('PRAGMA table_info(candidates)').all().map((row) => row.name));
for (const [name, sql] of [
  ['niche_profile_revision', 'ALTER TABLE candidates ADD COLUMN niche_profile_revision INTEGER'],
  ['niche_classifier_version', 'ALTER TABLE candidates ADD COLUMN niche_classifier_version INTEGER'],
  ['niche_classified_at', 'ALTER TABLE candidates ADD COLUMN niche_classified_at INTEGER'],
]) {
  if (!candidateColumns.has(name)) db.exec(sql);
}

const candidateActionColumns = new Set(db.prepare('PRAGMA table_info(candidate_actions)').all().map((row) => row.name));
if (!candidateActionColumns.has('source_context_json')) {
  db.exec('ALTER TABLE candidate_actions ADD COLUMN source_context_json TEXT');
}

const postMetricColumns = new Set(db.prepare('PRAGMA table_info(post_metrics)').all().map((row) => row.name));
for (const [name, sql] of [
  ['metric_source', "ALTER TABLE post_metrics ADD COLUMN metric_source TEXT NOT NULL DEFAULT 'profile'"],
  ['bookmarks', 'ALTER TABLE post_metrics ADD COLUMN bookmarks INTEGER'],
  ['shares', 'ALTER TABLE post_metrics ADD COLUMN shares INTEGER'],
  ['profile_visits', 'ALTER TABLE post_metrics ADD COLUMN profile_visits INTEGER'],
  ['new_follows', 'ALTER TABLE post_metrics ADD COLUMN new_follows INTEGER'],
  ['engagement_rate_pct', 'ALTER TABLE post_metrics ADD COLUMN engagement_rate_pct REAL'],
  ['media_views', 'ALTER TABLE post_metrics ADD COLUMN media_views INTEGER'],
]) {
  if (!postMetricColumns.has(name)) db.exec(sql);
}

const draftColumns = new Set(db.prepare('PRAGMA table_info(drafts)').all().map((row) => row.name));
for (const [name, sql] of [
  ['thread_parts_json', "ALTER TABLE drafts ADD COLUMN thread_parts_json TEXT NOT NULL DEFAULT '[]'"],
  ['editor_json', "ALTER TABLE drafts ADD COLUMN editor_json TEXT NOT NULL DEFAULT '{}'"],
  ['gate_json', "ALTER TABLE drafts ADD COLUMN gate_json TEXT NOT NULL DEFAULT '{}'"],
]) {
  if (!draftColumns.has(name)) db.exec(sql);
}

const audienceColumns = new Set(db.prepare('PRAGMA table_info(audience_profiles)').all().map((row) => row.name));
if (!audienceColumns.has('first_seen_at')) {
  db.exec('ALTER TABLE audience_profiles ADD COLUMN first_seen_at INTEGER');
  db.exec('UPDATE audience_profiles SET first_seen_at = last_seen_at WHERE first_seen_at IS NULL');
}

const queueColumns = new Set(db.prepare('PRAGMA table_info(queue_items)').all().map((row) => row.name));
for (const [name, sql] of [
  ['target_username', 'ALTER TABLE queue_items ADD COLUMN target_username TEXT'],
  ['target_tweet_id', 'ALTER TABLE queue_items ADD COLUMN target_tweet_id TEXT'],
  ['engagement_kind', "ALTER TABLE queue_items ADD COLUMN engagement_kind TEXT NOT NULL DEFAULT ''"],
  ['parent_our_tweet_id', 'ALTER TABLE queue_items ADD COLUMN parent_our_tweet_id TEXT'],
  ['priority', 'ALTER TABLE queue_items ADD COLUMN priority REAL NOT NULL DEFAULT 0'],
  ['urgency', 'ALTER TABLE queue_items ADD COLUMN urgency REAL NOT NULL DEFAULT 0'],
  ['expires_at', 'ALTER TABLE queue_items ADD COLUMN expires_at INTEGER'],
  ['contribution_summary', "ALTER TABLE queue_items ADD COLUMN contribution_summary TEXT NOT NULL DEFAULT ''"],
  ['reply_archetype', "ALTER TABLE queue_items ADD COLUMN reply_archetype TEXT NOT NULL DEFAULT ''"],
  ['behavior_json', "ALTER TABLE queue_items ADD COLUMN behavior_json TEXT NOT NULL DEFAULT '{}'"],
  ['engagement_json', "ALTER TABLE queue_items ADD COLUMN engagement_json TEXT NOT NULL DEFAULT '{}'"],
  ['relevance_json', "ALTER TABLE queue_items ADD COLUMN relevance_json TEXT NOT NULL DEFAULT '{}'"],
  ['routing_decision_json', "ALTER TABLE queue_items ADD COLUMN routing_decision_json TEXT NOT NULL DEFAULT '{}'"],
  ['approved_text', 'ALTER TABLE queue_items ADD COLUMN approved_text TEXT'],
  ['output_tweet_id', 'ALTER TABLE queue_items ADD COLUMN output_tweet_id TEXT'],
  ['output_url', 'ALTER TABLE queue_items ADD COLUMN output_url TEXT'],
  ['schedule_urgency', "ALTER TABLE queue_items ADD COLUMN schedule_urgency TEXT NOT NULL DEFAULT 'evergreen'"],
  ['scheduled_at', 'ALTER TABLE queue_items ADD COLUMN scheduled_at INTEGER'],
  ['schedule_source', "ALTER TABLE queue_items ADD COLUMN schedule_source TEXT NOT NULL DEFAULT ''"],
  ['publish_started_at', 'ALTER TABLE queue_items ADD COLUMN publish_started_at INTEGER'],
  ['publish_error', 'ALTER TABLE queue_items ADD COLUMN publish_error TEXT'],
  ['published_at', 'ALTER TABLE queue_items ADD COLUMN published_at INTEGER'],
  ['measurement_baseline_at', 'ALTER TABLE queue_items ADD COLUMN measurement_baseline_at INTEGER'],
  ['measurement_baseline_followers', 'ALTER TABLE queue_items ADD COLUMN measurement_baseline_followers INTEGER'],
  ['experiment_variant_id', 'ALTER TABLE queue_items ADD COLUMN experiment_variant_id INTEGER'],
  ['experiment_assigned_at', 'ALTER TABLE queue_items ADD COLUMN experiment_assigned_at INTEGER'],
  ['experiment_assignment_json', "ALTER TABLE queue_items ADD COLUMN experiment_assignment_json TEXT NOT NULL DEFAULT '{}'"],
  ['approval_snapshot_json', "ALTER TABLE queue_items ADD COLUMN approval_snapshot_json TEXT NOT NULL DEFAULT '{}'"],
  ['approval_invalidated_at', 'ALTER TABLE queue_items ADD COLUMN approval_invalidated_at INTEGER'],
  ['approval_invalidation_reason', "ALTER TABLE queue_items ADD COLUMN approval_invalidation_reason TEXT NOT NULL DEFAULT ''"],
]) {
  if (!queueColumns.has(name)) db.exec(sql);
}
const editorialRecommendationColumns = new Set(db.prepare('PRAGMA table_info(editorial_recommendations)').all().map((row) => row.name));
if (!editorialRecommendationColumns.has('behavior_json')) {
  db.exec("ALTER TABLE editorial_recommendations ADD COLUMN behavior_json TEXT NOT NULL DEFAULT '{}'");
}

const editorialSelectionColumns = new Set(db.prepare('PRAGMA table_info(editorial_selections)').all().map((row) => row.name));
for (const [name, sql] of [
  ['selected_by', "ALTER TABLE editorial_selections ADD COLUMN selected_by TEXT NOT NULL DEFAULT 'human'"],
  ['grant_revision', 'ALTER TABLE editorial_selections ADD COLUMN grant_revision INTEGER'],
]) {
  if (!editorialSelectionColumns.has(name)) db.exec(sql);
}

const publicationMeasurementColumns = new Set(db.prepare('PRAGMA table_info(publication_measurements)').all().map((row) => row.name));
for (const [name, sql] of [
  ['bookmarks', 'ALTER TABLE publication_measurements ADD COLUMN bookmarks INTEGER'],
  ['bookmarks_per_1000_views', 'ALTER TABLE publication_measurements ADD COLUMN bookmarks_per_1000_views REAL'],
]) {
  if (!publicationMeasurementColumns.has(name)) db.exec(sql);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS semantic_jobs (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    versions_json TEXT NOT NULL DEFAULT '{}',
    input_json TEXT NOT NULL DEFAULT '{}',
    observation_json TEXT NOT NULL DEFAULT '{}',
    candidate_count INTEGER NOT NULL DEFAULT 0,
    context_bytes INTEGER NOT NULL DEFAULT 0,
    estimated_input_tokens INTEGER,
    estimation_method TEXT NOT NULL DEFAULT 'caller_supplied',
    budget_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'active',
    claimant TEXT NOT NULL DEFAULT '',
    claimed_at INTEGER,
    deadline_at INTEGER,
    terminal_outcome TEXT NOT NULL DEFAULT '',
    terminal_reason TEXT NOT NULL DEFAULT '',
    revisit_condition TEXT NOT NULL DEFAULT '',
    result_json TEXT NOT NULL DEFAULT '{}',
    decided_at INTEGER,
    used_model_calls INTEGER NOT NULL DEFAULT 0,
    reserved_model_calls INTEGER NOT NULL DEFAULT 0,
    used_input_tokens INTEGER NOT NULL DEFAULT 0,
    reserved_input_tokens INTEGER NOT NULL DEFAULT 0,
    used_output_tokens INTEGER NOT NULL DEFAULT 0,
    reserved_output_tokens INTEGER NOT NULL DEFAULT 0,
    used_tool_calls INTEGER NOT NULL DEFAULT 0,
    reserved_tool_calls INTEGER NOT NULL DEFAULT 0,
    used_wall_time_ms INTEGER NOT NULL DEFAULT 0,
    repairs_used INTEGER NOT NULL DEFAULT 0,
    attempts_count INTEGER NOT NULL DEFAULT 0,
    has_unknown_usage INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(kind, fingerprint)
  );
  CREATE TABLE IF NOT EXISTS semantic_job_attempts (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES semantic_jobs(id),
    seq INTEGER NOT NULL,
    mode TEXT NOT NULL DEFAULT 'primary',
    status TEXT NOT NULL DEFAULT 'reserved',
    hypothesis TEXT NOT NULL DEFAULT '',
    evidence_fingerprint TEXT NOT NULL DEFAULT '',
    reserved_model_calls INTEGER NOT NULL DEFAULT 1,
    reserved_input_tokens INTEGER NOT NULL DEFAULT 0,
    reserved_output_tokens INTEGER NOT NULL DEFAULT 0,
    reserved_tool_calls INTEGER NOT NULL DEFAULT 0,
    actual_input_tokens INTEGER,
    actual_cached_input_tokens INTEGER,
    actual_output_tokens INTEGER,
    actual_reasoning_tokens INTEGER,
    actual_model_calls INTEGER,
    actual_tool_calls INTEGER,
    actual_wall_time_ms INTEGER,
    usage_unknown INTEGER NOT NULL DEFAULT 0,
    receipt_id TEXT UNIQUE,
    reconcile_receipt_id TEXT,
    created_at INTEGER NOT NULL,
    settled_at INTEGER,
    UNIQUE(job_id, seq)
  );
  CREATE INDEX IF NOT EXISTS idx_semantic_jobs_status_time ON semantic_jobs(status, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_semantic_job_attempts_job_seq ON semantic_job_attempts(job_id, seq);
  CREATE INDEX IF NOT EXISTS idx_semantic_job_attempts_status ON semantic_job_attempts(job_id, status);
`);

const semanticJobColumns = new Set(db.prepare('PRAGMA table_info(semantic_jobs)').all().map((row) => row.name));
for (const [name, sql] of [
  ['observation_json', "ALTER TABLE semantic_jobs ADD COLUMN observation_json TEXT NOT NULL DEFAULT '{}'"],
  ['deadline_at', 'ALTER TABLE semantic_jobs ADD COLUMN deadline_at INTEGER'],
  ['result_json', "ALTER TABLE semantic_jobs ADD COLUMN result_json TEXT NOT NULL DEFAULT '{}'"],
  ['reserved_output_tokens', 'ALTER TABLE semantic_jobs ADD COLUMN reserved_output_tokens INTEGER NOT NULL DEFAULT 0'],
  ['used_input_tokens', 'ALTER TABLE semantic_jobs ADD COLUMN used_input_tokens INTEGER NOT NULL DEFAULT 0'],
  ['reserved_input_tokens', 'ALTER TABLE semantic_jobs ADD COLUMN reserved_input_tokens INTEGER NOT NULL DEFAULT 0'],
]) {
  if (!semanticJobColumns.has(name)) db.exec(sql);
}

const semanticJobAttemptColumns = new Set(db.prepare('PRAGMA table_info(semantic_job_attempts)').all().map((row) => row.name));
for (const [name, sql] of [
  ['reserved_input_tokens', 'ALTER TABLE semantic_job_attempts ADD COLUMN reserved_input_tokens INTEGER NOT NULL DEFAULT 0'],
  ['reserved_output_tokens', 'ALTER TABLE semantic_job_attempts ADD COLUMN reserved_output_tokens INTEGER NOT NULL DEFAULT 0'],
  ['reconcile_receipt_id', 'ALTER TABLE semantic_job_attempts ADD COLUMN reconcile_receipt_id TEXT'],
]) {
  if (!semanticJobAttemptColumns.has(name)) db.exec(sql);
}

// After the column migrations above: receipt uniqueness for reconciliation.
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_semantic_job_attempts_reconcile_receipt ON semantic_job_attempts(reconcile_receipt_id);
`);

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_queue_engagement_priority ON queue_items(lane, status, priority DESC, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_queue_engagement_source ON queue_items(target_tweet_id, engagement_kind, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_queue_main_schedule ON queue_items(lane, status, scheduled_at, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_queue_experiment_variant ON queue_items(experiment_variant_id, updated_at DESC);
`);

    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

const NICHE_PROFILE_STATE_KEY = 'niche_profile:v1';
const NICHE_PROFILE_REVISION_STATE_KEY = 'niche_profile_revision:v1';
if (!readOnlyScorecard) {
  const storedNicheProfile = db.prepare('SELECT value FROM app_state WHERE key = ?').get(NICHE_PROFILE_STATE_KEY)?.value;
  if (storedNicheProfile) {
    try {
      const parsed = JSON.parse(storedNicheProfile);
      setActiveNicheProfile(parsed.profile || parsed);
    } catch {
      setActiveNicheProfile(getDefaultNicheProfile());
    }
  }
  if (!db.prepare('SELECT value FROM app_state WHERE key = ?').get(NICHE_PROFILE_REVISION_STATE_KEY)) {
    db.prepare('INSERT INTO app_state(key, value) VALUES (?, ?)').run(NICHE_PROFILE_REVISION_STATE_KEY, '1');
  }
}

export function getNicheProfileRevision() {
  return Math.max(1, Number(db.prepare('SELECT value FROM app_state WHERE key = ?').get(NICHE_PROFILE_REVISION_STATE_KEY)?.value || 1));
}

function bumpNicheProfileRevision() {
  const revision = getNicheProfileRevision() + 1;
  db.prepare(`INSERT INTO app_state(key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(NICHE_PROFILE_REVISION_STATE_KEY, String(revision));
  return revision;
}

function json(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function candidateKey(candidate) {
  return candidate?.key || candidate?.url || `${candidate?.source}:${candidate?.title}`;
}

function decodeCandidate(row) {
  if (!row) return null;
  const metrics = json(row.metrics_json, {});
  const profileRevision = row.niche_profile_revision == null ? null : Number(row.niche_profile_revision);
  const classifierVersion = row.niche_classifier_version == null ? null : Number(row.niche_classifier_version);
  const classifiedAt = row.niche_classified_at == null ? null : Number(row.niche_classified_at);
  const classificationKnown = profileRevision != null && classifierVersion != null && classifiedAt != null;
  const classificationCurrent = classificationKnown
    && profileRevision === getNicheProfileRevision()
    && classifierVersion === CANDIDATE_CLASSIFIER_VERSION;
  const niche = {
    score: classificationCurrent ? Number(row.niche_score || 0) : null,
    tags: json(row.niche_tags, []),
    matches: json(row.matched_keywords, []),
    profileRevision,
    classifierVersion,
    classifiedAt,
    status: classificationCurrent ? 'current' : classificationKnown ? 'stale' : 'unclassified',
  };
  const viral = row.viral_score == null ? null : {
    score: Number(row.viral_score),
    tier: row.viral_tier,
    ageHours: row.published_at ? Math.max((Date.now() - row.published_at) / 3_600_000, 0) : 0,
    viewsPerHour: Number(row.views_per_hour || 0),
    engagementsPerHour: Number(row.engagements_per_hour || 0),
  };
  return {
    key: row.key,
    source: row.source,
    title: row.title,
    text: row.text,
    url: row.url,
    score: Number(row.score || 0),
    niche,
    metrics,
    timestamp: row.published_at,
    viral,
    saved: Boolean(row.saved),
    discoveredAt: row.discovered_at,
    updatedAt: row.updated_at,
  };
}

const upsertCandidateStatement = readOnlyScorecard ? null : db.prepare(`
  INSERT INTO candidates (
    key, source, title, text, url, score, niche_score, niche_tags, matched_keywords,
    niche_profile_revision, niche_classifier_version, niche_classified_at,
    metrics_json, published_at, viral_score, viral_tier, views_per_hour,
    engagements_per_hour, saved, discovered_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET
    source = excluded.source,
    title = excluded.title,
    text = excluded.text,
    url = excluded.url,
    score = excluded.score,
    niche_score = excluded.niche_score,
    niche_tags = excluded.niche_tags,
    matched_keywords = excluded.matched_keywords,
    niche_profile_revision = excluded.niche_profile_revision,
    niche_classifier_version = excluded.niche_classifier_version,
    niche_classified_at = excluded.niche_classified_at,
    metrics_json = excluded.metrics_json,
    published_at = COALESCE(excluded.published_at, candidates.published_at),
    viral_score = COALESCE(excluded.viral_score, candidates.viral_score),
    viral_tier = COALESCE(excluded.viral_tier, candidates.viral_tier),
    views_per_hour = COALESCE(excluded.views_per_hour, candidates.views_per_hour),
    engagements_per_hour = COALESCE(excluded.engagements_per_hour, candidates.engagements_per_hour),
    saved = MAX(candidates.saved, excluded.saved),
    updated_at = excluded.updated_at
`);

export function upsertCandidates(candidates = [], { saved = false } = {}) {
  const now = Date.now();
  const profileRevision = getNicheProfileRevision();
  return runStoreTransaction(() => {
    for (const candidate of candidates) {
      const key = candidateKey(candidate);
      if (!key) continue;
      const classified = classifyCandidateForGrowth(candidate, { profileRevision, classifiedAt: now });
      upsertCandidateStatement.run(
        key,
        classified.source || 'unknown',
        classified.title || '',
        classified.text || '',
        classified.url || key,
        Number(classified.score || 0),
        Number(classified.niche.score || 0),
        JSON.stringify(classified.niche.tags || []),
        JSON.stringify(classified.niche.matches || []),
        classified.niche.profileRevision,
        classified.niche.classifierVersion,
        classified.niche.classifiedAt,
        JSON.stringify(classified.metrics || {}),
        Number(classified.timestamp || 0) || null,
        classified.viral ? Number(classified.viral.score ?? classified.score ?? 0) : null,
        classified.viral?.tier || null,
        classified.viral ? Number(classified.viral.viewsPerHour || 0) : null,
        classified.viral ? Number(classified.viral.engagementsPerHour || 0) : null,
        saved || classified.saved ? 1 : 0,
        Number(classified.discoveredAt || now),
        now,
      );
    }
  });
}

const rescoreCandidateStatement = readOnlyScorecard ? null : db.prepare(`UPDATE candidates SET
  niche_score = ?, niche_tags = ?, matched_keywords = ?,
  niche_profile_revision = ?, niche_classifier_version = ?, niche_classified_at = ?
  WHERE key = ?`);

export function rescoreCandidateClassifications({ staleOnly = false } = {}) {
  const profileRevision = getNicheProfileRevision();
  const classifiedAt = Date.now();
  const rows = staleOnly
    ? db.prepare(`SELECT * FROM candidates
        WHERE niche_profile_revision IS NULL
          OR niche_classifier_version IS NULL
          OR niche_classified_at IS NULL
          OR niche_profile_revision <> ?
          OR niche_classifier_version <> ?`).all(profileRevision, CANDIDATE_CLASSIFIER_VERSION)
    : db.prepare('SELECT * FROM candidates').all();

  if (rows.length) {
    db.exec('BEGIN');
    try {
      for (const row of rows) {
        const classified = classifyCandidateForGrowth({
          key: row.key,
          source: row.source,
          title: row.title,
          text: row.text,
          url: row.url,
          metrics: json(row.metrics_json, {}),
        }, { profileRevision, classifiedAt });
        rescoreCandidateStatement.run(
          Number(classified.niche.score || 0),
          JSON.stringify(classified.niche.tags || []),
          JSON.stringify(classified.niche.matches || []),
          classified.niche.profileRevision,
          classified.niche.classifierVersion,
          classified.niche.classifiedAt,
          row.key,
        );
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const summary = db.prepare(`SELECT
    COUNT(*) AS total,
    SUM(CASE WHEN niche_profile_revision = ? AND niche_classifier_version = ? AND niche_classified_at IS NOT NULL THEN 1 ELSE 0 END) AS current_count,
    SUM(CASE WHEN niche_profile_revision = ? AND niche_classifier_version = ? AND niche_classified_at IS NOT NULL AND niche_score = 0 THEN 1 ELSE 0 END) AS current_zero_count
    FROM candidates`).get(profileRevision, CANDIDATE_CLASSIFIER_VERSION, profileRevision, CANDIDATE_CLASSIFIER_VERSION);
  return {
    totalCandidates: Number(summary.total || 0),
    rescored: rows.length,
    current: Number(summary.current_count || 0),
    currentZeroScore: Number(summary.current_zero_count || 0),
    profileRevision,
    classifierVersion: CANDIDATE_CLASSIFIER_VERSION,
    classifiedAt,
  };
}

rescoreCandidateClassifications({ staleOnly: true });

// One-time fail-closed migration: legacy approved items without snapshot must re-approval
try {
  const legacyApproved = db.prepare(`SELECT candidate_key FROM queue_items WHERE status = 'approved' AND (approval_snapshot_json IS NULL OR trim(approval_snapshot_json) = '' OR trim(approval_snapshot_json) = '{}')`).all();
  for (const row of legacyApproved) {
    try { invalidateQueueApproval(row.candidate_key, { actor: 'system', reason: 'legacy approved item predates snapshot binding — requires re-approval' }); } catch {}
  }
} catch {}

export function getCandidate(key) {
  if (!key || typeof key !== 'string' || !key.trim()) return undefined;
  return decodeCandidate(db.prepare('SELECT * FROM candidates WHERE key = ?').get(key));
}

export function listCandidates({ source, saved, viralOnly = false, withinHours, resolution, sort, limit = 100 } = {}) {
  const where = [];
  const params = [];
  if (source) {
    where.push('source = ?');
    params.push(source);
  }
  if (saved != null) {
    where.push('saved = ?');
    params.push(saved ? 1 : 0);
  }
  if (viralOnly) where.push('viral_score IS NOT NULL');
  if (withinHours) {
    where.push('published_at >= ?');
    params.push(Date.now() - withinHours * 3_600_000);
  }
  if (resolution === 'actionable') {
    where.push(`NOT EXISTS (
      SELECT 1 FROM candidate_actions a WHERE a.candidate_key = candidates.key
    )`);
    where.push(`NOT EXISTS (
      SELECT 1 FROM queue_items q
      WHERE q.candidate_key = candidates.key
        AND q.status <> 'triage'
    )`);
  } else if (resolution === 'handled') {
    where.push(`(
      EXISTS (SELECT 1 FROM candidate_actions a WHERE a.candidate_key = candidates.key)
      OR EXISTS (
        SELECT 1 FROM queue_items q
        WHERE q.candidate_key = candidates.key
          AND (q.status = 'published' OR q.published_at IS NOT NULL OR q.output_tweet_id IS NOT NULL)
      )
    )`);
  }
  const orderBy = resolution === 'handled'
    ? `COALESCE(
        (SELECT MAX(a.created_at) FROM candidate_actions a WHERE a.candidate_key = candidates.key),
        (SELECT MAX(q.published_at) FROM queue_items q WHERE q.candidate_key = candidates.key),
        candidates.updated_at
      ) DESC`
    : sort === 'recent' ? 'published_at DESC, updated_at DESC'
      : (viralOnly ? 'viral_score DESC, published_at DESC' : 'saved DESC, score DESC, updated_at DESC');
  const sql = `SELECT * FROM candidates ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY ${orderBy} LIMIT ?`;
  params.push(limit);
  return db.prepare(sql).all(...params).map(decodeCandidate);
}

export function markCandidateSaved(key, saved = true) {
  db.prepare('UPDATE candidates SET saved = ?, updated_at = ? WHERE key = ?').run(saved ? 1 : 0, Date.now(), key);
  return getCandidate(key);
}

export function countSavedCandidates() {
  return Number(db.prepare('SELECT COUNT(*) AS count FROM candidates WHERE saved = 1').get().count || 0);
}

function decodeBehavior(value, pipeline = '') {
  const raw = value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : json(value, {});
  return raw && Object.keys(raw).length
    ? normalizeBehaviorDecision(raw, { pipeline })
    : legacyBehaviorDecision({ pipeline });
}

function decodeQueueItem(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    candidateKey: row.candidate_key,
    lane: row.lane,
    pipeline: row.pipeline,
    status: row.status,
    reachPotential: Number(row.reach_potential || 0),
    followPotential: Number(row.follow_potential || 0),
    conversationPotential: Number(row.conversation_potential || 0),
    relationshipPotential: Number(row.relationship_potential || 0),
    recommendedPipeline: row.recommended_pipeline || '',
    routingReason: row.routing_reason || '',
    routingDecision: json(row.routing_decision_json, {}),
    draftId: row.draft_id == null ? null : Number(row.draft_id),
    humanApprovedAt: row.human_approved_at == null ? null : Number(row.human_approved_at),
    targetUsername: row.target_username || '',
    targetTweetId: row.target_tweet_id || '',
    engagementKind: row.engagement_kind || '',
    parentOurTweetId: row.parent_our_tweet_id || '',
    priority: Number(row.priority || 0),
    urgency: Number(row.urgency || 0),
    expiresAt: row.expires_at == null ? null : Number(row.expires_at),
    contributionSummary: row.contribution_summary || '',
    replyArchetype: row.reply_archetype || '',
    behavior: decodeBehavior(row.behavior_json, row.pipeline),
    engagement: json(row.engagement_json, {}),
    relevance: json(row.relevance_json, {}),
    approvedText: row.approved_text,
    outputTweetId: row.output_tweet_id,
    outputUrl: row.output_url,
    scheduleUrgency: row.schedule_urgency || 'evergreen',
    scheduledAt: row.scheduled_at == null ? null : Number(row.scheduled_at),
    scheduleSource: row.schedule_source || '',
    publishStartedAt: row.publish_started_at == null ? null : Number(row.publish_started_at),
    publishError: row.publish_error || '',
    publishedAt: row.published_at == null ? null : Number(row.published_at),
    measurementBaselineAt: row.measurement_baseline_at == null ? null : Number(row.measurement_baseline_at),
    measurementBaselineFollowers: row.measurement_baseline_followers == null ? null : Number(row.measurement_baseline_followers),
    experimentVariantId: row.experiment_variant_id == null ? null : Number(row.experiment_variant_id),
    experimentAssignedAt: row.experiment_assigned_at == null ? null : Number(row.experiment_assigned_at),
    experimentAssignment: json(row.experiment_assignment_json, {}),
    approvalSnapshot: json(row.approval_snapshot_json, {}),
    approvalInvalidatedAt: row.approval_invalidated_at == null ? null : Number(row.approval_invalidated_at),
    approvalInvalidationReason: row.approval_invalidation_reason || '',
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

export function ensureQueueItem(candidateKey, defaults = {}) {
  const now = Date.now();
  db.prepare(`INSERT OR IGNORE INTO queue_items(
    candidate_key, lane, pipeline, status,
    reach_potential, follow_potential, conversation_potential, relationship_potential,
    recommended_pipeline, routing_reason, behavior_json, draft_id, human_approved_at, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    candidateKey,
    defaults.lane || 'main',
    defaults.pipeline || 'triage',
    defaults.status || 'triage',
    Number(defaults.reachPotential || 0),
    Number(defaults.followPotential || 0),
    Number(defaults.conversationPotential || 0),
    Number(defaults.relationshipPotential || 0),
    defaults.recommendedPipeline || '',
    defaults.routingReason || '',
    JSON.stringify(defaults.behavior || {}),
    defaults.draftId ?? null,
    defaults.humanApprovedAt ?? null,
    now,
    now,
  );
  return getQueueItemByCandidate(candidateKey);
}

export function getQueueItem(id) {
  return decodeQueueItem(db.prepare('SELECT * FROM queue_items WHERE id = ?').get(Number(id)));
}

export function getQueueItemByCandidate(candidateKey) {
  if (!candidateKey || typeof candidateKey !== 'string' || !candidateKey.trim()) return null;
  return decodeQueueItem(db.prepare('SELECT * FROM queue_items WHERE candidate_key = ?').get(candidateKey));
}

export function listQueueItems({ status, pipeline, lane, limit = 100 } = {}) {
  const where = [];
  const params = [];
  if (status) { where.push('status = ?'); params.push(status); }
  if (pipeline) { where.push('pipeline = ?'); params.push(pipeline); }
  if (lane) { where.push('lane = ?'); params.push(lane); }
  params.push(Number(limit || 100));
  return db.prepare(`SELECT * FROM queue_items ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY updated_at DESC LIMIT ?`).all(...params).map(decodeQueueItem);
}

export function saveQueueItem(item) {
  const current = item?.id ? getQueueItem(item.id) : getQueueItemByCandidate(item?.candidateKey);
  if (!current) throw new DomainValidationError(`Queue item not found: ${item?.candidateKey || item?.id || 'unknown'}`);
  const next = { ...current, ...item };
  db.prepare(`UPDATE queue_items SET
    lane = ?, pipeline = ?, status = ?,
    reach_potential = ?, follow_potential = ?, conversation_potential = ?, relationship_potential = ?,
    recommended_pipeline = ?, routing_reason = ?, routing_decision_json = ?, draft_id = ?, human_approved_at = ?,
    target_username = ?, target_tweet_id = ?, engagement_kind = ?, parent_our_tweet_id = ?,
    priority = ?, urgency = ?, expires_at = ?, contribution_summary = ?, reply_archetype = ?, behavior_json = ?,
    engagement_json = ?, relevance_json = ?, approved_text = ?, output_tweet_id = ?, output_url = ?,
    schedule_urgency = ?, scheduled_at = ?, schedule_source = ?, publish_started_at = ?,
    publish_error = ?, published_at = ?, measurement_baseline_at = ?, measurement_baseline_followers = ?,
    experiment_variant_id = ?, experiment_assigned_at = ?,
    experiment_assignment_json = ?, approval_snapshot_json = ?, approval_invalidated_at = ?, approval_invalidation_reason = ?, updated_at = ?
    WHERE id = ?`).run(
    next.lane,
    next.pipeline,
    next.status,
    Number(next.reachPotential || 0),
    Number(next.followPotential || 0),
    Number(next.conversationPotential || 0),
    Number(next.relationshipPotential || 0),
    next.recommendedPipeline || '',
    next.routingReason || '',
    JSON.stringify(next.routingDecision || {}),
    next.draftId ?? null,
    next.humanApprovedAt ?? null,
    next.targetUsername || null,
    next.targetTweetId || null,
    next.engagementKind || '',
    next.parentOurTweetId || null,
    Number(next.priority || 0),
    Number(next.urgency || 0),
    next.expiresAt ?? null,
    next.contributionSummary || '',
    next.replyArchetype || '',
    JSON.stringify(next.behavior || {}),
    JSON.stringify(next.engagement || {}),
    JSON.stringify(next.relevance || {}),
    next.approvedText ?? null,
    next.outputTweetId ?? null,
    next.outputUrl ?? null,
    next.scheduleUrgency || 'evergreen',
    next.scheduledAt ?? null,
    next.scheduleSource || '',
    next.publishStartedAt ?? null,
    next.publishError || null,
    next.publishedAt ?? null,
    next.measurementBaselineAt ?? null,
    next.measurementBaselineFollowers ?? null,
    next.experimentVariantId ?? null,
    next.experimentAssignedAt ?? null,
    JSON.stringify(next.experimentAssignment || {}),
    JSON.stringify(next.approvalSnapshot || {}),
    next.approvalInvalidatedAt ?? null,
    next.approvalInvalidationReason || '',
    Date.now(),
    current.id,
  );
  return getQueueItem(current.id);
}

function stableStringify(value) {
  if (value == null) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function hashCanonical(value) {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

function canonicalPublicationMaterial(queueItem, draft, candidate = null) {
  const pipeline = String(queueItem?.pipeline || '');
  const media = draft?.editor?.media || {};
  const attachment = media?.attachment || null;
  const mediaMaterial = {
    required: Boolean(media.required),
    type: String(media.type || 'none'),
    attachment: attachment ? {
      fileName: String(attachment.fileName || ''),
      mimeType: String(attachment.mimeType || ''),
      size: Number(attachment.size || 0),
      sha256: String(attachment.sha256 || ''),
      altText: String(media.altText || ''),
    } : null,
  };
  let contentMaterial;
  if (pipeline === 'thread') {
    const parts = Array.isArray(draft?.threadParts) ? draft.threadParts.map((p) => String(p || '').trim()) : [];
    contentMaterial = { pipeline, threadParts: parts };
  } else if (pipeline === 'repost') {
    const cand = candidate || getCandidate(queueItem.candidateKey);
    contentMaterial = { pipeline, sourceUrl: String(cand?.url || cand?.key || '') };
  } else {
    contentMaterial = { pipeline, body: String(draft?.body || '').trim() };
    if (pipeline === 'quote') {
      const cand = candidate || getCandidate(queueItem.candidateKey);
      const url = String(cand?.url || '');
      const match = url.match(/\/status\/(\d+)/);
      contentMaterial.quoteTweetId = match ? match[1] : '';
    } else if (pipeline === 'reply') {
      contentMaterial.targetTweetId = String(queueItem?.targetTweetId || '');
      contentMaterial.targetUsername = String(queueItem?.targetUsername || '');
    }
  }
  return { content: contentMaterial, media: mediaMaterial };
}

// Reuse the selected Editorial evidence identity; no parallel fact database.
export function getEditorialEvidenceForQueue(queueItem) {
  if (!queueItem?.id) return [];
  const selected = getLatestEditorialSelectionForQueueItem(queueItem.id);
  if (!selected) return [];
  const recommendation = getEditorialRecommendation(selected.editorialRecommendationId);
  if (!recommendation) return [];
  const rows = listResearchEvidence({ editorialRunId: recommendation.editorialRunId, storyKey: recommendation.storyKey });
  if (recommendation.decision === 'RESEARCH_MORE') return rows;
  const linked = new Set((recommendation.evidenceIds || []).map(value => String(value)));
  return rows.filter(item => linked.has(String(item.id)));
}

// Only the server can create this state after an independent Writer review
// invocation. Caller-provided reviewer labels and execution JSON have no
// authority and cannot create it through agent/web commands.
const TRUSTED_WRITER_REVIEW_KEY = 'trusted_writer_review_v1:';
function independentReviewMaterial(queueItem, draft) {
  return {
    queueItemId: queueItem?.id ?? null,
    draftId: draft?.id ?? null,
    candidateKey: String(draft?.candidateKey || ''),
    units: queueItem?.pipeline === 'thread' ? draft?.threadParts || [] : [draft?.body || ''],
    source: { text: getCandidate(draft?.candidateKey)?.text || '', url: getCandidate(draft?.candidateKey)?.url || '' },
    editorialSnapshot: writerEditorialSnapshot(queueItem),
    behavior: draft?.editor?.behavior || null,
    direction: { text: draft?.editor?.operatorContext || '', source: draft?.editor?.operatorContextSource || '' },
    evidenceUsed: draft?.editor?.evidenceUsed || [],
    evidence: getEditorialEvidenceForQueue(queueItem)
      .filter(item => (draft?.editor?.evidenceUsed || []).map(String).includes(String(item.id))),
    contentReview: draft?.editor?.contentReview || null,
  };
}
export function hasTrustedIndependentWriterReview(queueItem, draft) {
  if (!queueItem?.id || !draft?.id || draft.editor?.contentReview?.reviewer !== 'writer_runtime'
    || draft.editor.contentReview.passed !== true) return false;
  const row = db.prepare('SELECT value FROM app_state WHERE key = ?')
    .get(TRUSTED_WRITER_REVIEW_KEY + draft.id)?.value;
  if (!row) return false;
  try {
    const recorded = JSON.parse(row);
    return recorded.version === 1 && recorded.hash === hashCanonical(independentReviewMaterial(queueItem, draft));
  } catch { return false; }
}
export function recordServerIndependentWriterReview(draft, packet) {
  requireWriterSourceSnapshot(packet);
  const queueItem = getQueueItemByCandidate(draft?.candidateKey);
  if (!queueItem?.id || !draft?.id || draft.editor?.contentReview?.reviewer !== 'writer_runtime'
    || draft.editor.contentReview.passed !== true) {
    throw new DomainValidationError('Only a completed server-run independent Writer review may be attested.');
  }
  const persisted = getDraft(draft.id);
  if (!persisted || JSON.stringify(persisted.editor?.contentReview) !== JSON.stringify(draft.editor.contentReview)) {
    throw new DomainValidationError('Independent review must be persisted on the exact current draft before attestation.');
  }
  const record = { version: 1, hash: hashCanonical(independentReviewMaterial(queueItem, persisted)),
    attestedAt: Date.now() };
  db.prepare('INSERT INTO app_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(TRUSTED_WRITER_REVIEW_KEY + persisted.id, JSON.stringify(record));
  return { attested: true, draftId: persisted.id, attestedAt: record.attestedAt };
}

// Check the observed packet inside each save transaction, not after an await.
export function writerEditorialSnapshot(queueItem) {
  if (!queueItem?.id) return { selection: null, evidence: [], sources: [] };
  return {
    selection: getLatestEditorialSelectionForQueueItem(queueItem?.id) || null,
    evidence: contentSources(null, getEditorialEvidenceForQueue(queueItem)),
    sources: listQueueSources(queueItem?.id).map(source => getCandidate(source.candidateKey)).filter(Boolean)
      .map(candidate => ({ key: candidate.key, text: candidate.text || '', url: candidate.url || '' }))
      .sort((a, b) => a.key.localeCompare(b.key)),
  };
}

export function requireWriterSourceSnapshot(packet) {
  const candidate = packet?.candidate;
  const current = candidate?.key ? getCandidate(candidate.key) : null;
  if (packet?.editorialSnapshot && JSON.stringify(packet.editorialSnapshot)
    !== JSON.stringify(writerEditorialSnapshot(getQueueItemByCandidate(candidate.key)))) {
    throw new DomainValidationError('Editorial selection or evidence changed during Writer generation or review. Reload and regenerate.');
  }
  if (!current || String(current.text || '') !== String(candidate.text || '')
    || String(current.url || '') !== String(candidate.url || '')) {
    throw new DomainValidationError('Source changed during Writer generation or review. Reload and regenerate.');
  }
}

// Exact Writer selection uses existing private app state. Caller draft edits cannot
// mint this server record. No new table or publication authority is introduced.
const WRITER_GENERATION_KEY = 'server_writer_generation_v1:';
function writerGenerationMaterial(draft) {
  const candidate = getCandidate(draft.candidateKey);
  return {
    candidateKey: draft.candidateKey, pipeline: draft.editor?.pipeline,
    body: draft.body, threadParts: draft.threadParts || [], behavior: draft.editor?.behavior,
    context: draft.editor?.writerContext || null,
    direction: { text: draft.editor?.operatorContext || '', source: draft.editor?.operatorContextSource || '' },
    replyReview: draft.editor?.replyReview || null, personaVersion: draft.editor?.personaModelVersion,
    sourceText: candidate?.text || '', sourceUrl: candidate?.url || '',
  };
}

export function recordServerWriterGeneration(draft, { execution, runId = null, sessionId = null, packet } = {}) {
  requireWriterSourceSnapshot(packet);
  const current = getDraft(draft.id);
  const role = current?.editor?.pipeline === 'reply' ? 'reply_writer' : 'writer';
  const run = execution?.invocationId && listAiRuns({ invocationId: execution.invocationId, status: 'complete', limit: 1 })[0];
  if (!current || !run || run.role !== role || !current.editor?.writerBehaviorSelected
    || (runId != null && (run.metadata.runId !== runId || run.metadata.sessionId !== sessionId))) {
    throw new DomainValidationError('A completed Writer execution and its saved selection are required.');
  }
  const record = { draftId: current.id, invocationId: run.invocationId, runId, sessionId,
    writer: { invocationId: run.invocationId, runtime: run.runtime, model: run.model,
      reasoning: run.reasoning, fallbackUsed: run.fallbackUsed },
    material: writerGenerationMaterial(current) };
  db.prepare('INSERT INTO app_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(WRITER_GENERATION_KEY + current.id, JSON.stringify(record));
  return record;
}

export function requireActWriterSelection({ draftId, writerInvocationId, action, text, targetUrl, targetTweetId,
  candidateKey = null, runId, sessionId, behavior = null, personaVersion = null } = {}) {
  const draft = getDraft(Number(draftId));
  const stored = draft && db.prepare('SELECT value FROM app_state WHERE key = ?').get(WRITER_GENERATION_KEY + draft.id)?.value;
  const record = stored ? json(stored, null) : null;
  if (!record || record.invocationId !== writerInvocationId || record.runId !== runId || record.sessionId !== sessionId
    || draft.editor?.pipeline !== action || draft.editor?.decision !== 'POST' || draft.body !== text
    || (candidateKey && draft.candidateKey !== candidateKey)
    || record.material.sourceUrl !== targetUrl
    || String(targetUrl || '').match(/status\/(\d+)/)?.[1] !== String(targetTweetId)
    || JSON.stringify(record.material) !== JSON.stringify(writerGenerationMaterial(draft))
    || (personaVersion != null && record.material.personaVersion !== personaVersion)) {
    throw new DomainValidationError('Profile act requires the exact saved Writer text, invocation, context, run, session and target. Regenerate changed content.');
  }
  draftSelectedBehavior(draft, behavior, action);
  if (action === 'quote' && !hasTrustedIndependentWriterReview(getQueueItemByCandidate(draft.candidateKey), draft)) {
    throw new DomainValidationError('Quote requires a current passing server-side review for its exact saved draft and context.');
  }
  return { draft, writer: record.writer };
}

export function computeApprovalFingerprint(queueItem, draft, candidate = null) {
  const material = canonicalPublicationMaterial(queueItem, draft, candidate);
  const gateMaterial = draft?.gates || {};
  const writingSelection = queueItem?.id ? getLatestWritingStrategySelectionForQueueItem(queueItem.id) : null;
  const evidenceIds = [...new Set((Array.isArray(draft?.editor?.evidenceUsed) ? draft.editor.evidenceUsed : [])
    .map(value => String(value || '').trim()).filter(Boolean))].sort();
  const evidenceById = new Map(getEditorialEvidenceForQueue(queueItem).map(row => [String(row.id), row]));
  const evidenceReviewHash = hashCanonical({ evidenceIds,
    sourceContext: { text: (candidate || getCandidate(draft?.candidateKey))?.text || '', url: (candidate || getCandidate(draft?.candidateKey))?.url || '' },
    editorialSnapshot: writerEditorialSnapshot(queueItem),
    evidence: evidenceIds.map(id => evidenceById.get(id) || { id, unavailable: true }),
    contentReview: draft?.editor?.contentReview || null,
  });
  return {
    contentHash: hashCanonical(material.content),
    mediaHash: hashCanonical(material.media),
    gateHash: hashCanonical(gateMaterial),
    evidenceReviewHash,
    writingStrategySelectionId: writingSelection?.id ?? null,
    material,
  };
}

export function getQueueReviewRevision(queueItem, draft, candidate) {
  if (queueItem?.status !== 'needs_review' || !candidate) return null;
  if (queueItem.pipeline !== 'repost' && (!draft || draft.candidateKey !== queueItem.candidateKey
    || (queueItem.draftId != null && queueItem.draftId !== draft.id))) return null;
  const reviewedDraft = queueItem.pipeline === 'repost' ? null : draft;
  const { material, gateHash, evidenceReviewHash, writingStrategySelectionId } =
    computeApprovalFingerprint(queueItem, reviewedDraft, candidate);
  return hashCanonical({
    queue: { id: queueItem.id, updatedAt: queueItem.updatedAt, lane: queueItem.lane, pipeline: queueItem.pipeline },
    candidate: { key: candidate.key, url: candidate.url || '', title: candidate.title || '', text: candidate.text || '' },
    draft: reviewedDraft ? {
      id: reviewedDraft.id, updatedAt: reviewedDraft.updatedAt,
      body: reviewedDraft.body || '', threadParts: reviewedDraft.threadParts || [],
    } : null,
    material, gateHash, evidenceReviewHash, writingStrategySelectionId,
    growthFocusRevision: getNicheProfileRevision(),
  });
}

export const PUBLICATION_ATTEMPT_STATES = Object.freeze([
  'claimed',
  'send_started',
  'confirmed_published',
  'confirmed_not_sent',
  'investigating',
  'closed_unresolved',
]);

const PUBLICATION_ATTEMPT_STATE_SET = new Set(PUBLICATION_ATTEMPT_STATES);
export const PUBLICATION_ATTEMPT_TERMINAL_STATES = new Set(['confirmed_published', 'confirmed_not_sent', 'closed_unresolved']);
const PUBLICATION_ATTEMPT_DUPLICATE_FENCE_STATES = new Set(['claimed', 'send_started', 'confirmed_published', 'investigating', 'closed_unresolved']);

function publicationActionType(pipeline) {
  if (pipeline === 'reply') return 'reply';
  if (pipeline === 'quote') return 'quote';
  if (pipeline === 'repost') return 'repost';
  return 'direct';
}

function publicationTargetTweetId(queueItem, candidate = null) {
  if (queueItem?.targetTweetId) return String(queueItem.targetTweetId);
  if (queueItem?.pipeline === 'quote' || queueItem?.pipeline === 'repost') {
    const source = String(candidate?.url || candidate?.key || '');
    return source.match(/\/status\/(\d+)/)?.[1] || '';
  }
  return '';
}

function publicationApprovedContent(queueItem, draft = null, candidate = null) {
  if (queueItem?.pipeline === 'thread') {
    const parts = Array.isArray(draft?.threadParts) ? draft.threadParts.map((part) => String(part || '').trim()).filter(Boolean) : [];
    return JSON.stringify(parts);
  }
  if (queueItem?.pipeline === 'repost') return String(candidate?.url || candidate?.key || '').trim();
  return String(draft?.body || queueItem?.approvedText || '').trim();
}

export function computePublicationActionFingerprint(queueItem, { draft = null, candidate = null, approvedContentHash = '' } = {}) {
  if (!queueItem) throw new DomainValidationError('Publication action fingerprint requires a queue item.');
  const resolvedCandidate = candidate || getCandidate(queueItem.candidateKey);
  const resolvedDraft = draft || (queueItem.pipeline === 'repost' ? null : getDraftByCandidate(queueItem.candidateKey));
  const contentHash = String(approvedContentHash || queueItem.approvalSnapshot?.contentHash || '').trim()
    || hashCanonical(publicationApprovedContent(queueItem, resolvedDraft, resolvedCandidate));
  return hashCanonical({
    pipeline: String(queueItem.pipeline || ''),
    candidateKey: String(queueItem.candidateKey || ''),
    targetTweetId: publicationTargetTweetId(queueItem, resolvedCandidate),
    contentHash,
  });
}

function decodePublicationAttempt(row) {
  return row ? {
    id: Number(row.id),
    attemptId: row.attempt_id,
    queueItemId: Number(row.queue_item_id),
    candidateKey: row.candidate_key,
    runId: row.run_id || null,
    lane: row.lane,
    pipeline: row.pipeline,
    actionType: row.action_type,
    actionFingerprint: row.action_fingerprint,
    delegationRevision: row.delegation_revision == null ? null : Number(row.delegation_revision),
    authoritySnapshot: json(row.authority_snapshot_json, {}),
    approvedContent: row.approved_content || '',
    approvedContentHash: row.approved_content_hash || '',
    targetTweetId: row.target_tweet_id || '',
    targetUrl: row.target_url || '',
    sourceIdentity: json(row.source_identity_json, {}),
    transport: row.transport || '',
    claimHolder: row.claim_holder || '',
    state: row.state,
    claimedAt: Number(row.claimed_at || 0),
    sendStartedAt: row.send_started_at == null ? null : Number(row.send_started_at),
    preSendEvidence: json(row.pre_send_evidence_json, {}),
    executionEvidence: json(row.execution_evidence_json, {}),
    reconciliationEvidence: json(row.reconciliation_evidence_json, {}),
    outputTweetId: row.output_tweet_id || null,
    outputUrl: row.output_url || null,
    reconciledAt: row.reconciled_at == null ? null : Number(row.reconciled_at),
    closureReason: row.closure_reason || '',
    lastError: row.last_error || '',
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  } : null;
}

export function getPublicationAttempt(attemptId) {
  const key = String(attemptId || '').trim();
  if (!key) return null;
  return decodePublicationAttempt(db.prepare('SELECT * FROM publication_attempts WHERE attempt_id = ?').get(key));
}

export function getLatestPublicationAttemptForQueueItem(queueItemId) {
  return decodePublicationAttempt(db.prepare(`SELECT * FROM publication_attempts
    WHERE queue_item_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`).get(Number(queueItemId)));
}

export function listPublicationAttempts({ state = null, states = null, queueItemId = null, runId = null, beforeId = null, oldestFirst = false, limit = 100 } = {}) {
  const where = [];
  const params = [];
  if (state) { where.push('state = ?'); params.push(String(state)); }
  if (states) {
    if (!Array.isArray(states) || !states.length || states.some((value) => !PUBLICATION_ATTEMPT_STATE_SET.has(value))) throw new DomainValidationError('Invalid publication attempt states.');
    where.push(`state IN (${states.map(() => '?').join(',')})`); params.push(...states);
  }
  if (beforeId != null) { where.push('id < ?'); params.push(Number(beforeId)); }
  if (queueItemId != null) { where.push('queue_item_id = ?'); params.push(Number(queueItemId)); }
  if (runId) { where.push('run_id = ?'); params.push(String(runId)); }
  params.push(Math.max(1, Math.min(500, Number(limit || 100))));
  return db.prepare(`SELECT * FROM publication_attempts ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY created_at ${oldestFirst ? 'ASC' : 'DESC'}, id ${oldestFirst ? 'ASC' : 'DESC'} LIMIT ?`).all(...params).map(decodePublicationAttempt);
}

export function readPublishedAttempts({ since, until, limit = 10_000 }) {
  return db.prepare(`SELECT a.* FROM publication_attempts a
    WHERE a.state = 'confirmed_published' AND NULLIF(a.output_tweet_id, '') IS NOT NULL
      AND COALESCE((
        SELECT NULLIF(p.published_at, 0) FROM post_metrics p
        WHERE p.tweet_id = a.output_tweet_id AND p.captured_at BETWEEN ? AND ?
        ORDER BY p.captured_at DESC LIMIT 1
      ), NULLIF(a.send_started_at, 0), a.created_at) BETWEEN ? AND ?
    ORDER BY a.created_at DESC, a.id DESC LIMIT ?`)
    .all(since, until, since, until, Math.max(1, Math.min(10_000, limit))).map(decodePublicationAttempt);
}

export function listLegacyUnprovenNotSentAttempts({ limit = 100 } = {}) {
  return db.prepare(`SELECT * FROM publication_attempts WHERE state = 'confirmed_not_sent'
    AND NOT (COALESCE(json_extract(reconciliation_evidence_json, '$.notSentProof.kind'), '') IN ('mutation_not_dispatched', 'transport_rejected')
      AND LENGTH(TRIM(COALESCE(json_extract(reconciliation_evidence_json, '$.notSentProof.detail'), ''))) > 0)
    ORDER BY id ASC LIMIT ?`).all(Math.max(1, Math.min(500, Number(limit || 100)))).map(decodePublicationAttempt);
}

export function getBlockingMainFeedPublicationAttempt() {
  return decodePublicationAttempt(db.prepare(`SELECT * FROM publication_attempts
    WHERE state IN ('claimed', 'send_started', 'investigating') AND pipeline IN ('original', 'quote', 'thread', 'repost')
      AND lane IN ('main', 'main_feed') ORDER BY id ASC LIMIT 1`).get());
}

export function getPublicationAttemptCounts({ runId = null } = {}) {
  const rows = runId
    ? db.prepare('SELECT state, COUNT(*) AS count FROM publication_attempts WHERE run_id = ? GROUP BY state').all(String(runId))
    : db.prepare('SELECT state, COUNT(*) AS count FROM publication_attempts GROUP BY state').all();
  const counts = Object.fromEntries(PUBLICATION_ATTEMPT_STATES.map((state) => [state, 0]));
  for (const row of rows) counts[row.state] = Number(row.count);
  return counts;
}

export function getDuplicateFencedPublicationAttempt(actionFingerprint) {
  const fingerprint = String(actionFingerprint || '').trim();
  if (!fingerprint) return null;
  return decodePublicationAttempt(db.prepare(`SELECT * FROM publication_attempts
    WHERE action_fingerprint = ? AND state IN ('claimed', 'send_started', 'confirmed_published', 'investigating', 'closed_unresolved')
    ORDER BY id DESC LIMIT 1`).get(fingerprint));
}

// Called inside the same write transaction as claim/send so parallel sessions cannot overspend.
function assertPublicationRunCapacity(runId, claimHolder, now, { sending = false } = {}) {
  if (!runId) {
    const lease = json(getAppState('chatgpt_operator_lease', null), {}) || {};
    if (lease.runId && Number(lease.expiresAt) > now) throw new DomainValidationError('Active Growth Run publication requires runId and session provenance.');
    return;
  }
  const run = getGrowthRun(runId);
  if (!run || run.status !== 'active') throw new DomainValidationError('Publication requires an active Growth Run.');
  if (!claimHolder || run.sessionId !== String(claimHolder)) throw new DomainValidationError('Publication session does not own the Growth Run.');
  const lease = json(getAppState('chatgpt_operator_lease', null), {}) || {};
  if (lease.leaseId !== run.leaseId || lease.runId !== run.runId || lease.sessionId !== run.sessionId || Number(lease.expiresAt) <= now) {
    throw new DomainValidationError('Publication requires the current Growth Run operator lease.');
  }
  const grant = getGrowthOperatorDelegation();
  if (grant.state !== 'running' || grant.mode !== 'live' || Number(grant.revision) !== run.delegationRevision) throw new DomainValidationError('Growth Run delegation is no longer current.');
  const duration = Number(run.ceilings.maxDurationMinutes);
  const limit = Number(run.ceilings.maxPublicMutations);
  if (!Number.isFinite(duration) || duration <= 0 || now < run.startedAt || now >= run.startedAt + duration * 60_000) {
    throw new DomainValidationError('Growth Run duration ceiling reached.');
  }
  if (!Number.isInteger(limit) || limit < 1) throw new DomainValidationError('Growth Run mutation ceiling is invalid.');
  const counts = getPublicationAttemptCounts({ runId });
  const reserved = counts.claimed + counts.send_started + counts.investigating + counts.confirmed_published + counts.closed_unresolved;
  if (sending ? reserved > limit : reserved >= limit) throw new DomainValidationError('Growth Run public mutation ceiling reached.');
}

function observedActivityMomentum(candidateKeyText) {
  const key = String(candidateKeyText || '').trim();
  const candidate = key ? getCandidate(key) : null;
  if (!candidate || candidate.source !== 'x') return { momentum: null, postCreatedAt: null };
  const streams = ['x_for_you', 'x_creator_latest'];
  const candidates = streams.map((stream) => getSourceMomentum(key, stream)).filter((item) => item.current);
  candidates.sort((a, b) => b.current.observedAt - a.current.observedAt);
  return { momentum: candidates[0] || null, postCreatedAt: candidate.timestamp };
}

function requireAutonomousActivity({ action, now, runId, editorial, candidateKey, approvedEditorial = false }) {
  if (action === 'reply') {
    const deboost = getSilentReplyDeboostStatus({ now });
    if (deboost.active) {
      throw new DomainValidationError(`Autonomous reply paused by silent deboost circuit breaker until ${new Date(deboost.cooldownUntil).toISOString()}.`);
    }
  }
  if (!runId) return;
  const policy = getGrowthProductPolicy();
  if (!policy.lanes[action]?.enabled) throw new DomainValidationError(`Autonomous ${action} disabled in product settings.`);
  const dailyLimit = policy.lanes[action]?.dailyLimit;
  if (dailyLimit != null) {
    // Advisory count becomes authoritative only within the same transaction as
    // the claim. Count confirmed, reserved and unresolved mutation boundaries;
    // an uncertain publication must not free a daily slot.
    const row = db.prepare(`SELECT COUNT(*) AS total FROM publication_attempts
      WHERE pipeline=? AND created_at>=?
        AND state IN ('claimed','send_started','investigating','confirmed_published','closed_unresolved')`)
      .get(action, now-86_400_000);
    if (Number(row.total) >= dailyLimit) throw new DomainValidationError(`Configured ${action} daily maximum reached (${dailyLimit}).`);
  }
  const observed = observedActivityMomentum(candidateKey);
  const followerObservation = getFreshGrowthFollowerObservation({now});
  const audience = audienceTier(followerObservation?.followers ?? NaN, policy);
  const decision = evaluateActivity({ action: approvedEditorial ? 'reply' : action,
    now, editorial, policy, audienceSelectivity: audience.selectivity,
    ...observed, runBound: true });
  if (!decision.allowed) throw new DomainValidationError(`Autonomous ${action} blocked by activity policy: ${decision.reason} (${decision.window.localTime} ${decision.window.timeZone}; rest ${decision.window.sleepStart}–${decision.window.sleepEnd}).`);
  return decision;
}

// Both delegated reply paths spend the same owner's live budget. Call only
// inside the transaction that creates or starts the attempt.
function requireLiveReplyBudget({ grantRevision = null, sending = false, now }) {
  const grant = getAutonomousReplyGrantState() || {};
  const revision = Number(grant.revision);
  if (grant.state !== 'running' || grant.mode !== 'live' || !Number.isSafeInteger(revision) || revision < 1
    || (grantRevision != null && revision !== Number(grantRevision))) {
    throw new DomainValidationError('Autonomous Reply grant is not current and running/live.');
  }
  const liveBudget = Number(grant.liveBudget);
  const budgetUsed = Number(grant.budgetUsed ?? 0);
  if (!Number.isSafeInteger(liveBudget) || liveBudget <= 0 || !Number.isSafeInteger(budgetUsed) || budgetUsed < 0
    || (sending ? budgetUsed < 1 || budgetUsed > liveBudget : budgetUsed >= liveBudget)) {
    throw new DomainValidationError('Autonomous reply live budget has no remaining capacity or the reservation is no longer valid.');
  }
  if (getAccountHealthSummary({ now }).health.state === 'constrained') {
    throw new DomainValidationError('Autonomous reply blocked by constrained Account Health.');
  }
  return grant;
}

function reserveReplyBudget(grant, timestamp) {
  saveAutonomousReplyGrantState({
    ...grant, budgetUsed: Number(grant.budgetUsed ?? 0) + 1, lastClaimAt: timestamp,
  });
}

function insertPublicationAttempt(queueItem, {
  runId = null,
  transport = '',
  claimHolder = '',
  now = Date.now(),
  state = 'claimed',
  actionFingerprint = null,
  authoritySnapshot = null,
  preSendEvidence = null,
  sendStartedAt = null,
  executionEvidence = null,
  approvedContent = null,
  approvedContentHash = null,
} = {}) {
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new DomainValidationError('Publication attempt timestamp must be numeric.');
  if (!PUBLICATION_ATTEMPT_STATE_SET.has(state)) throw new DomainValidationError(`Invalid publication attempt state: ${state}.`);
  assertPublicationRunCapacity(runId, claimHolder, timestamp);
  // Queue approval already owns editorial quality; the shared claim boundary
  // enforces rest for automated sends, with independent measured urgency.
  const approvalAuthority = authoritySnapshot || queueItem.approvalSnapshot?.authority || {};
  if (approvalAuthority.type !== 'human') {
    requireAutonomousActivity({ action: queueItem.pipeline, approvedEditorial: true,
      now: timestamp, runId, candidateKey: queueItem.candidateKey });
  }
  const candidate = getCandidate(queueItem.candidateKey);
  const draft = queueItem.pipeline === 'repost' ? null : getDraftByCandidate(queueItem.candidateKey);
  const resolvedApprovedContent = approvedContent == null
    ? publicationApprovedContent(queueItem, draft, candidate)
    : String(approvedContent);
  const resolvedApprovedContentHash = String(approvedContentHash || queueItem.approvalSnapshot?.contentHash || '').trim()
    || hashCanonical(resolvedApprovedContent);
  const fingerprint = String(actionFingerprint || computePublicationActionFingerprint(queueItem, {
    draft,
    candidate,
    approvedContentHash: resolvedApprovedContentHash,
  })).trim();
  const targetTweetId = publicationTargetTweetId(queueItem, candidate);
  const targetUrl = ['quote', 'repost'].includes(queueItem.pipeline) ? String(candidate?.url || candidate?.key || '').trim() : '';
  const authority = authoritySnapshot || queueItem.approvalSnapshot?.authority || getQueueApprovalAuthority(queueItem) || {};
  const delegationRevision = Number.isInteger(Number(authority?.grantRevision)) ? Number(authority.grantRevision) : null;
  const attemptId = randomUUID();
  db.prepare(`INSERT INTO publication_attempts(
    attempt_id, queue_item_id, candidate_key, run_id, lane, pipeline, action_type, action_fingerprint,
    delegation_revision, authority_snapshot_json, approved_content, approved_content_hash,
    target_tweet_id, target_url, source_identity_json, transport, claim_holder, state, claimed_at,
    send_started_at, pre_send_evidence_json, execution_evidence_json, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    attemptId,
    Number(queueItem.id),
    queueItem.candidateKey,
    runId == null ? null : String(runId),
    queueItem.lane || '',
    queueItem.pipeline || '',
    publicationActionType(queueItem.pipeline),
    fingerprint,
    delegationRevision,
    JSON.stringify(authority || {}),
    resolvedApprovedContent,
    resolvedApprovedContentHash,
    targetTweetId || null,
    targetUrl || null,
    JSON.stringify({ candidateKey: queueItem.candidateKey, sourceUrl: String(candidate?.url || candidate?.key || '') }),
    String(transport || ''),
    String(claimHolder || ''),
    state,
    timestamp,
    sendStartedAt == null ? null : Number(sendStartedAt),
    JSON.stringify(preSendEvidence || {}),
    JSON.stringify(executionEvidence || {}),
    timestamp,
    timestamp,
  );
  return getPublicationAttempt(attemptId);
}

export function getBlockingActAttemptForTarget(targetTweetId) {
  const id = String(targetTweetId || '').trim();
  if (!id) return null;
  return decodePublicationAttempt(db.prepare(`SELECT * FROM publication_attempts
    WHERE target_tweet_id = ? AND state IN ('claimed', 'send_started', 'confirmed_published', 'investigating', 'closed_unresolved')
    ORDER BY id DESC LIMIT 1`).get(id));
}

export function claimActPublication({
  action,
  text,
  targetTweetId = '',
  targetUrl = '',
  targetUsername = '',
  candidateKey = null,
  editorial = null,
  runId = null,
  claimHolder = '',
  modelProvenance = null,
  writerSelection = null,
  now = Date.now(),
} = {}) {
  const pipeline = String(action || '').trim().toLowerCase();
  if (!['reply', 'quote', 'original'].includes(pipeline)) {
    throw new DomainValidationError(`act supports reply|quote|original; received ${action || 'missing'}.`);
  }
  // This transport does not run the independent Writer factual review. The
  // operator cannot prove a standalone post is merely an opinion from free
  // text or caller-supplied editorial labels. Fail closed for *all* direct
  // Originals, not only those whose viral hook heuristic happens to match.
  // Existing approved queue Original/Thread transport remains available.
  if (pipeline === 'original') {
    throw new DomainValidationError('Direct act Originals require the existing reviewed main-feed queue. Route the candidate through Writer, independent review and approval; do not use the unreviewed act transport.');
  }
  const body = String(text || '').trim();
  if (!body) throw new DomainValidationError('act requires non-empty text.');
  if (body.length > 280) throw new DomainValidationError(`act text is ${body.length} chars; X limit is 280.`);
  const targetId = String(targetTweetId || '').trim();
  if ((pipeline === 'reply' || pipeline === 'quote') && !/^\d{5,25}$/.test(targetId)) {
    throw new DomainValidationError(`act ${pipeline} requires a numeric targetTweetId.`);
  }
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new DomainValidationError('act claim timestamp must be numeric.');
  const holder = String(claimHolder || '').trim() || 'act_bridge';

  const key = String(candidateKey || '').trim()
    || String(targetUrl || '').trim()
    || (targetId ? `act:${pipeline}:${targetId}` : `act:${pipeline}:${hashCanonical(body).slice(0, 16)}:${new Date(timestamp).toISOString().slice(0, 10)}`);
  const lane = pipeline === 'reply' ? 'engagement' : 'main';
  const actionType = pipeline === 'reply' ? 'reply' : pipeline === 'quote' ? 'quote' : 'direct';
  const approvedContentHash = hashCanonical(body);

  return runStoreTransaction(() => {
    const replyGrant = pipeline === 'reply' ? requireLiveReplyBudget({ now: timestamp }) : null;
    const grant = replyGrant || getGrowthOperatorDelegation();
    const grantRevision = Number(grant.revision);
    if (!replyGrant && (grant.state !== 'running' || grant.mode !== 'live')) {
      throw new DomainValidationError(`act ${pipeline} blocked: the Growth Operator delegation is not running/live.`);
    }
    if (!replyGrant && getAccountHealthSummary({ now: timestamp }).health.state === 'constrained') {
      throw new DomainValidationError('act blocked: Account Health is CONSTRAINED.');
    }
    const authority = {
      type: 'delegated_act', action: pipeline, grantRevision,
      ...(replyGrant ? { replyBudgetReserved: true } : {}),
    };
    if ((process.env.X_GROWTH_REPLY_WRITER_MODE || 'profile') === 'profile') {
      const selected = requireActWriterSelection({ ...writerSelection, action: pipeline, text: body,
        targetUrl, targetTweetId: targetId, candidateKey, runId, sessionId: holder, behavior: editorial?.behavior });
      if (key !== selected.draft.candidateKey) throw new DomainValidationError('act candidate must match the Writer draft.');
      editorial = { ...editorial, behavior: selected.draft.editor.behavior };
      modelProvenance = { ...modelProvenance, writer: selected.writer };
    }
    const activityDecision = requireAutonomousActivity({ action: pipeline, now: timestamp, runId,
      editorial, candidateKey: String(targetUrl || '').trim() || key });
    if (!getCandidate(key)) {
      upsertCandidates([{
        key,
        source: pipeline === 'original' ? 'owner' : 'x',
        title: targetUsername ? `@${String(targetUsername).replace(/^@/, '')}` : key,
        text: '',
        url: targetUrl || key,
        timestamp,
        metrics: {},
      }]);
    }
    let queueItem = getQueueItemByCandidate(key);
    if (!queueItem) {
      ensureQueueItem(key, { lane, pipeline, status: 'approved' });
      queueItem = getQueueItemByCandidate(key);
    }
    if (!queueItem) throw new DomainValidationError(`act queue item could not be created for ${key}.`);
    if (['publishing', 'published', 'unresolved', 'ignored', 'expired', 'failed'].includes(queueItem.status)
      || getQueueApprovalAuthority(queueItem) || queueItem.humanApprovedAt != null || queueItem.approvedText
      || queueItem.publishedAt != null || queueItem.outputTweetId) {
      throw new DomainValidationError(`act target already has protected work in ${queueItem.status}; never re-send.`);
    }
    queueItem = saveQueueItem({
      ...queueItem,
      lane,
      pipeline,
      status: 'approved',
      targetTweetId: targetId || queueItem.targetTweetId || '',
      targetUsername: targetUsername || queueItem.targetUsername || '',
      approvedText: body,
      humanApprovedAt: null,
      publishStartedAt: null,
      publishError: null,
      approvalSnapshot: {
        authority,
        verificationProvenance: {
          authorityType: 'delegated_act',
          sourceReferences: targetUrl ? [targetUrl] : [key],
          evidenceReferences: [],
        },
        approvedAt: timestamp,
        contentHash: approvedContentHash,
      },
      approvalInvalidatedAt: null,
      approvalInvalidationReason: '',
    });

    const fingerprint = computePublicationActionFingerprint(queueItem, { approvedContentHash });
    const fenced = getDuplicateFencedPublicationAttempt(fingerprint);
    if (fenced) throw new DomainValidationError(`act duplicate-fenced by attempt ${fenced.attemptId} (${fenced.state}).`);
    if (targetId) {
      const targetFence = getBlockingActAttemptForTarget(targetId);
      if (targetFence) {
        throw new DomainValidationError(`act target ${targetId} is fenced by attempt ${targetFence.attemptId} (${targetFence.state}); never re-send.`);
      }
    }
    assertPublicationRunCapacity(runId, holder, timestamp);
    const attemptId = randomUUID();
    db.prepare(`INSERT INTO publication_attempts(
      attempt_id, queue_item_id, candidate_key, run_id, lane, pipeline, action_type, action_fingerprint,
      delegation_revision, authority_snapshot_json, approved_content, approved_content_hash,
      target_tweet_id, target_url, source_identity_json, transport, claim_holder, state, claimed_at,
      send_started_at, pre_send_evidence_json, execution_evidence_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      attemptId,
      Number(queueItem.id),
      queueItem.candidateKey,
      runId == null ? null : String(runId),
      lane,
      pipeline,
      actionType,
      fingerprint,
      Number.isInteger(grantRevision) ? grantRevision : null,
      JSON.stringify(authority),
      body,
      approvedContentHash,
      targetId || null,
      targetUrl || null,
      JSON.stringify({ candidateKey: queueItem.candidateKey, sourceUrl: String(targetUrl || ''),
        ...(modelProvenance ? { models: modelProvenance } : {}),
        editorial: editorial && typeof editorial === 'object' ? editorial : null,
        activityDecision: activityDecision ? {
          reason: activityDecision.reason, urgent: activityDecision.urgent,
          window: activityDecision.window,
        } : null }),
      'browser_agent',
      holder,
      'claimed',
      timestamp,
      null,
      JSON.stringify({}),
      JSON.stringify({}),
      timestamp,
      timestamp,
    );
    const claimed = saveQueueItem({ ...getQueueItem(Number(queueItem.id)), status: 'publishing', publishStartedAt: timestamp, publishError: null });
    if (replyGrant) reserveReplyBudget(replyGrant, timestamp);
    return { candidate: getCandidate(key), queueItem: claimed, attempt: getPublicationAttempt(attemptId) };
  });
}

export function markPublicationAttemptSendStarted(attemptId, { preSendEvidence = null, now = Date.now() } = {}) {
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new DomainValidationError('Publication send-start timestamp must be numeric.');
  return runStoreTransaction(() => {
    const attempt = getPublicationAttempt(attemptId);
    if (!attempt) throw new DomainValidationError(`Publication attempt not found: ${attemptId}`);
    if (attempt.state === 'send_started') throw new DomainValidationError('Publication send already started; execution authorization cannot be replayed.');
    if (attempt.state !== 'claimed') throw new DomainValidationError(`Publication attempt ${attemptId} cannot start send from ${attempt.state}.`);
    assertPublicationRunCapacity(attempt.runId, attempt.claimHolder, timestamp, { sending: true });
    const queueItem = getQueueItem(attempt.queueItemId);
    if (!queueItem || queueItem.status !== 'publishing' || queueItem.pipeline !== attempt.pipeline
      || queueItem.publishedAt != null || queueItem.outputTweetId
      || getLatestPublicationAttemptForQueueItem(queueItem.id)?.attemptId !== attempt.attemptId) {
      throw new DomainValidationError('Publication attempt no longer owns the publishing queue item.');
    }
    const authority = attempt.authoritySnapshot;
    if (authority.type === 'autonomous_reply' || (authority.type === 'delegated_act' && attempt.pipeline === 'reply')) {
      if (authority.grantRevision == null || (authority.type === 'delegated_act' && authority.replyBudgetReserved !== true)) {
        throw new DomainValidationError('Autonomous reply attempt has no valid budget reservation; do not send.');
      }
      requireLiveReplyBudget({ grantRevision: authority.grantRevision, sending: true, now: timestamp });
      if (getSilentReplyDeboostStatus({ now: timestamp }).active) {
        throw new DomainValidationError('Autonomous reply paused by silent deboost circuit breaker.');
      }
      if (String(queueItem.targetTweetId || '') !== String(attempt.targetTweetId || '') || queueItem.humanApprovedAt != null) {
        throw new DomainValidationError('Autonomous reply target or authority changed after claim.');
      }
      if (authority.type === 'delegated_act' && String(queueItem.approvedText || '').trim() !== attempt.approvedContent) {
        throw new DomainValidationError('Delegated reply text changed after claim.');
      }
      if (authority.type === 'autonomous_reply') {
        const decision = getAutonomousReplyDecision(Number(authority.decisionId));
        if (!decision || decision.decision !== 'sending' || decision.candidateKey !== attempt.candidateKey
          || Number(decision.claimedAt) !== Number(attempt.claimedAt)
          || Number(decision.grantRevision) !== Number(authority.grantRevision)
          || String(decision.exactReply || '').trim() !== attempt.approvedContent) {
          throw new DomainValidationError('Autonomous reply decision changed after the budget was reserved.');
        }
      }
    } else if (authority.type === 'delegated_act' || authority.type === 'mission_agent') {
      const grant = getGrowthOperatorDelegation();
      if (grant.state !== 'running' || grant.mode !== 'live' || Number(grant.revision) !== Number(authority.grantRevision)
        || getAccountHealthSummary({ now: timestamp }).health.state === 'constrained') {
        throw new DomainValidationError('Live Growth Operator authority is no longer current for this publication attempt.');
      }
    }
    if (attempt.pipeline === 'reply' && authority.type === 'human'
      && (!hasCurrentHumanReplyApproval(queueItem)
        || Number(queueItem.humanApprovedAt) !== Number(authority.humanApprovedAt)
        || String(queueItem.targetTweetId) !== String(attempt.targetTweetId)
        || String(queueItem.approvedText).trim() !== attempt.approvedContent)) {
      throw new DomainValidationError('Human reply approval changed after claim; review the exact target and draft again.');
    }
    db.prepare(`UPDATE publication_attempts SET state = 'send_started', send_started_at = ?,
      pre_send_evidence_json = ?, updated_at = ? WHERE attempt_id = ? AND state = 'claimed'`).run(
      timestamp,
      JSON.stringify(preSendEvidence || attempt.preSendEvidence || {}),
      timestamp,
      attempt.attemptId,
    );
    return getPublicationAttempt(attempt.attemptId);
  });
}

export function appendPublicationAttemptReconciliationEvidence(attemptId, evidence, { now = Date.now() } = {}) {
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new DomainValidationError('Publication attempt evidence timestamp must be numeric.');
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence) || Object.keys(evidence).length === 0) {
    throw new DomainValidationError('Publication attempt evidence must be a non-empty object.');
  }
  return runStoreTransaction(() => {
    const current = getPublicationAttempt(attemptId);
    if (!current) throw new DomainValidationError(`Publication attempt not found: ${attemptId}`);
    const existing = current.reconciliationEvidence && typeof current.reconciliationEvidence === 'object'
      && !Array.isArray(current.reconciliationEvidence)
      ? current.reconciliationEvidence
      : {};
    const additionalChecks = Array.isArray(existing.additionalChecks) ? existing.additionalChecks : [];
    const nextEvidence = {
      ...existing,
      additionalChecks: [...additionalChecks, { ...evidence, observedAt: timestamp }],
    };
    db.prepare('UPDATE publication_attempts SET reconciliation_evidence_json = ?, updated_at = ? WHERE attempt_id = ?').run(
      JSON.stringify(nextEvidence),
      timestamp,
      current.attemptId,
    );
    return getPublicationAttempt(current.attemptId);
  });
}

export function correctPublicationAttemptTerminalState(attemptId, {
  state,
  reconciliationEvidence = null,
  executionEvidence = null,
  outputTweetId = undefined,
  outputUrl = undefined,
  closureReason = '',
  lastError = '',
  now = Date.now(),
} = {}) {
  const nextState = String(state || '');
  if (!['confirmed_published', 'closed_unresolved'].includes(nextState)) {
    throw new DomainValidationError(`Publication attempt terminal correction does not support ${nextState || 'missing'}.`);
  }
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new DomainValidationError('Publication attempt terminal correction timestamp must be numeric.');
  return runStoreTransaction(() => {
    const current = getPublicationAttempt(attemptId);
    if (!current) throw new DomainValidationError(`Publication attempt not found: ${attemptId}`);
    if (current.state === nextState) return current;
    const allowed = nextState === 'confirmed_published'
      ? ['confirmed_not_sent', 'closed_unresolved']
      : ['confirmed_not_sent'];
    if (!allowed.includes(current.state)) {
      throw new DomainValidationError(`Publication attempt ${attemptId} cannot be corrected from ${current.state} to ${nextState}.`);
    }
    const correction = {
      fromState: current.state,
      previousReconciliationEvidence: current.reconciliationEvidence || {},
      previousClosureReason: current.closureReason || '',
      correctedAt: timestamp,
    };
    db.prepare(`UPDATE publication_attempts SET state = ?, reconciliation_evidence_json = ?, execution_evidence_json = ?,
      output_tweet_id = ?, output_url = ?, reconciled_at = ?, closure_reason = ?, last_error = ?, updated_at = ?
      WHERE attempt_id = ?`).run(
      nextState,
      JSON.stringify({ ...(reconciliationEvidence || {}), correction }),
      JSON.stringify(executionEvidence || current.executionEvidence || {}),
      outputTweetId === undefined ? current.outputTweetId : (outputTweetId || null),
      outputUrl === undefined ? current.outputUrl : (outputUrl || null),
      timestamp,
      String(closureReason || ''),
      String(lastError || ''),
      timestamp,
      current.attemptId,
    );
    return getPublicationAttempt(current.attemptId);
  });
}

export function transitionPublicationAttempt(attemptId, {
  state,
  reconciliationEvidence = null,
  executionEvidence = null,
  outputTweetId = undefined,
  outputUrl = undefined,
  closureReason = '',
  lastError = '',
  now = Date.now(),
} = {}) {
  const nextState = String(state || '');
  if (!PUBLICATION_ATTEMPT_STATE_SET.has(nextState)) throw new DomainValidationError(`Invalid publication attempt state: ${nextState || 'missing'}.`);
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new DomainValidationError('Publication attempt transition timestamp must be numeric.');
  return runStoreTransaction(() => {
    const current = getPublicationAttempt(attemptId);
    if (!current) throw new DomainValidationError(`Publication attempt not found: ${attemptId}`);
    if (PUBLICATION_ATTEMPT_TERMINAL_STATES.has(current.state)) {
      if (current.state !== nextState) throw new DomainValidationError(`Publication attempt ${attemptId} is already terminal as ${current.state}.`);
      return current;
    }
    const allowed = current.state === 'claimed'
      ? new Set(['send_started', 'confirmed_not_sent', 'investigating', 'closed_unresolved'])
      : current.state === 'send_started'
        ? new Set(['confirmed_published', 'confirmed_not_sent', 'investigating', 'closed_unresolved'])
        : current.state === 'investigating'
          ? new Set(['confirmed_published', 'confirmed_not_sent', 'closed_unresolved'])
          : new Set();
    if (!allowed.has(nextState)) throw new DomainValidationError(`Publication attempt ${attemptId} cannot transition from ${current.state} to ${nextState}.`);
    const reconciledAt = PUBLICATION_ATTEMPT_TERMINAL_STATES.has(nextState) ? timestamp : current.reconciledAt;
    db.prepare(`UPDATE publication_attempts SET state = ?, reconciliation_evidence_json = ?, execution_evidence_json = ?,
      output_tweet_id = ?, output_url = ?, reconciled_at = ?, closure_reason = ?, last_error = ?, updated_at = ?
      WHERE attempt_id = ?`).run(
      nextState,
      JSON.stringify(reconciliationEvidence || current.reconciliationEvidence || {}),
      JSON.stringify(executionEvidence || current.executionEvidence || {}),
      outputTweetId === undefined ? current.outputTweetId : (outputTweetId || null),
      outputUrl === undefined ? current.outputUrl : (outputUrl || null),
      reconciledAt ?? null,
      String(closureReason || current.closureReason || ''),
      String(lastError || current.lastError || ''),
      timestamp,
      current.attemptId,
    );
    return getPublicationAttempt(current.attemptId);
  });
}

export const GROWTH_RUN_STAGES = Object.freeze([
  'startup',
  'recovery',
  'sensing',
  'selection',
  'preparation',
  'acting',
  'reconciliation',
  'finishing',
]);

export const GROWTH_RUN_STATUSES = Object.freeze(['active', 'completed', 'partial', 'blocked', 'unresolved']);
const GROWTH_RUN_STAGE_SET = new Set(GROWTH_RUN_STAGES);
const GROWTH_RUN_STATUS_SET = new Set(GROWTH_RUN_STATUSES);

function decodeGrowthRun(row) {
  return row ? {
    id: Number(row.id),
    runId: row.run_id,
    delegationRevision: Number(row.delegation_revision),
    status: row.status,
    stage: row.stage,
    adapterType: row.adapter_type || '',
    sessionId: row.session_id || '',
    leaseId: row.lease_id || '',
    ceilings: json(row.ceilings_json, {}),
    startedAt: Number(row.started_at),
    lastResumedAt: row.last_resumed_at == null ? null : Number(row.last_resumed_at),
    updatedAt: Number(row.updated_at),
    finishedAt: row.finished_at == null ? null : Number(row.finished_at),
    stopReason: row.stop_reason || '',
    stopDetail: row.stop_detail || '',
    result: json(row.result_json, {}),
  } : null;
}

export function createGrowthRun({
  delegationRevision,
  adapterType = '',
  sessionId = '',
  leaseId = '',
  ceilings = {},
  now = Date.now(),
  runId = randomUUID(),
} = {}) {
  const revision = Number(delegationRevision);
  const timestamp = Number(now);
  if (!Number.isInteger(revision) || revision < 0) throw new DomainValidationError('Growth Run requires a delegation revision.');
  if (!Number.isFinite(timestamp)) throw new DomainValidationError('Growth Run timestamp must be numeric.');
  const id = String(runId || '').trim();
  if (!id) throw new DomainValidationError('Growth Run requires runId.');
  db.prepare(`INSERT INTO growth_runs(
    run_id, delegation_revision, status, stage, adapter_type, session_id, lease_id, ceilings_json,
    started_at, last_resumed_at, updated_at, result_json
  ) VALUES (?, ?, 'active', 'startup', ?, ?, ?, ?, ?, ?, ?, '{}')`).run(
    id,
    revision,
    String(adapterType || ''),
    String(sessionId || ''),
    String(leaseId || ''),
    JSON.stringify(ceilings && typeof ceilings === 'object' && !Array.isArray(ceilings) ? ceilings : {}),
    timestamp,
    timestamp,
    timestamp,
  );
  setAppState(`growth_run_observations_v1:${id}`, JSON.stringify({
    acceptedCount: 0, observationsRead: 0, rejectedCount: 0, skippedCount: 0, batches: {},
  }));
  return getGrowthRun(id);
}

export function getGrowthRun(runId) {
  const id = String(runId || '').trim();
  if (!id) return null;
  return decodeGrowthRun(db.prepare('SELECT * FROM growth_runs WHERE run_id = ?').get(id));
}

function growthRunObservationLedger(runId) {
  const raw = getAppState(`growth_run_observations_v1:${runId}`);
  if (raw == null) return null; // Existing runs have incomplete historical accounting.
  const ledger = JSON.parse(raw);
  if (!ledger || typeof ledger !== 'object' || !ledger.batches || typeof ledger.batches !== 'object' || Array.isArray(ledger.batches)
      || ['acceptedCount', 'observationsRead', 'rejectedCount', 'skippedCount']
        .some(key => !Number.isSafeInteger(ledger[key]) || ledger[key] < 0)) {
    throw new DomainValidationError('Invalid persisted Growth Run observation budget.');
  }
  return ledger;
}

export function getGrowthRunObservationBudget(runId) {
  const ledger = growthRunObservationLedger(runId);
  return ledger ? {
    acceptedCount: ledger.acceptedCount, observationsRead: ledger.observationsRead,
    rejectedCount: ledger.rejectedCount, skippedCount: ledger.skippedCount,
    batchCount: Object.keys(ledger.batches).length,
  } : null;
}

// The receipt and snapshot writes share the caller's synchronous transaction.
// Replayed batches do not consume the budget twice, including after a restart.
export function recordGrowthRunObservationBatch({ runId, sessionId, batchId, observedAt, posts,
  acceptedCount, rejectedCount, skippedCount } = {}) {
  if (!runId) return null;
  return runStoreTransaction(() => {
    const run = getGrowthRun(runId);
    if (!run || run.status !== 'active' || !sessionId || run.sessionId !== String(sessionId)) {
      throw new DomainValidationError('Observation batch requires the current active Growth Run and session.');
    }
    if (!Array.isArray(posts) || [acceptedCount, rejectedCount, skippedCount]
      .some(value => !Number.isSafeInteger(value) || value < 0)) {
      throw new DomainValidationError('Invalid observation batch counts.');
    }
    const ledger = growthRunObservationLedger(runId);
    if (!ledger) throw new DomainValidationError('Historical observation budget is unknown; finish this run before collecting again.');
    const fingerprint = createHash('sha256').update(stableStringify({ observedAt, posts })).digest('hex');
    const receiptId = String(batchId || fingerprint).trim();
    if (!receiptId || receiptId.length > 128) throw new DomainValidationError('Invalid observation batch identity.');
    if (Object.hasOwn(ledger.batches, receiptId)) {
      if (ledger.batches[receiptId] !== fingerprint) throw new DomainValidationError('Observation batch identity was reused with different evidence.');
      return { ...getGrowthRunObservationBudget(runId), batchId: receiptId, replayed: true };
    }
    const ceiling = Number(run.ceilings.maxObservations || 50);
    if (ledger.observationsRead >= ceiling || Object.keys(ledger.batches).length >= ceiling) {
      throw new DomainValidationError('Growth Run observation budget is exhausted.');
    }
    Object.defineProperty(ledger.batches, receiptId, { value: fingerprint, enumerable: true });
    ledger.acceptedCount += acceptedCount;
    ledger.observationsRead += posts.length;
    ledger.rejectedCount += rejectedCount;
    ledger.skippedCount += skippedCount;
    setAppState(`growth_run_observations_v1:${runId}`, JSON.stringify(ledger));
    return { ...getGrowthRunObservationBudget(runId), batchId: receiptId, replayed: false };
  });
}

export function listGrowthRuns({ status = null, sessionId = null, limit = 20 } = {}) {
  const bounded = Math.max(1, Math.min(200, Number(limit || 20)));
  const where = [], params = [];
  if (status) { where.push('status = ?'); params.push(String(status)); }
  if (sessionId != null) { where.push('session_id = ?'); params.push(String(sessionId)); }
  return db.prepare(`SELECT * FROM growth_runs ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY updated_at DESC, id DESC LIMIT ?`).all(...params, bounded).map(decodeGrowthRun);
}

export function updateGrowthRun(runId, patch = {}) {
  const current = getGrowthRun(runId);
  if (!current) throw new DomainValidationError(`Growth Run not found: ${runId}`);
  const status = patch.status == null ? current.status : String(patch.status);
  const stage = patch.stage == null ? current.stage : String(patch.stage);
  if (!GROWTH_RUN_STATUS_SET.has(status)) throw new DomainValidationError(`Invalid Growth Run status: ${status}.`);
  if (!GROWTH_RUN_STAGE_SET.has(stage)) throw new DomainValidationError(`Invalid Growth Run stage: ${stage}.`);
  if (current.status !== 'active' && status !== current.status) {
    throw new DomainValidationError(`Growth Run ${runId} is already terminal as ${current.status}.`);
  }
  const now = Number(patch.now || Date.now());
  if (!Number.isFinite(now)) throw new DomainValidationError('Growth Run update timestamp must be numeric.');
  const terminal = status !== 'active';
  db.prepare(`UPDATE growth_runs SET status = ?, stage = ?, adapter_type = ?, session_id = ?, lease_id = ?,
    ceilings_json = ?, last_resumed_at = ?, updated_at = ?, finished_at = ?, stop_reason = ?, stop_detail = ?, result_json = ?
    WHERE run_id = ?`).run(
    status,
    stage,
    patch.adapterType == null ? current.adapterType : String(patch.adapterType || ''),
    patch.sessionId == null ? current.sessionId : String(patch.sessionId || ''),
    patch.leaseId == null ? current.leaseId : String(patch.leaseId || ''),
    JSON.stringify(patch.ceilings == null ? current.ceilings : patch.ceilings),
    patch.lastResumedAt === undefined ? current.lastResumedAt : patch.lastResumedAt,
    now,
    terminal ? Number(patch.finishedAt || now) : null,
    patch.stopReason == null ? current.stopReason : String(patch.stopReason || ''),
    patch.stopDetail == null ? current.stopDetail : String(patch.stopDetail || ''),
    JSON.stringify(patch.result == null ? current.result : patch.result),
    current.runId,
  );
  return getGrowthRun(current.runId);
}

export function migrateLegacyPublishingQueueItems() {
  return runStoreTransaction(() => {
    const rows = db.prepare(`SELECT q.* FROM queue_items q
      WHERE q.status = 'publishing'
        AND NOT EXISTS (SELECT 1 FROM publication_attempts p WHERE p.queue_item_id = q.id)
      ORDER BY q.updated_at ASC, q.id ASC`).all();
    const migrated = [];
    for (const row of rows) {
      const queueItem = decodeQueueItem(row);
      const startedAt = Number(queueItem.publishStartedAt || queueItem.updatedAt || Date.now());
      const attempt = insertPublicationAttempt(queueItem, {
        now: startedAt,
        state: 'investigating',
        transport: 'legacy_unknown',
        claimHolder: 'legacy_migration',
        sendStartedAt: startedAt,
        preSendEvidence: {
          legacyQueueStatus: 'publishing',
          migratedFromQueueItem: true,
        },
        executionEvidence: {
          outputTweetId: queueItem.outputTweetId || null,
          outputUrl: queueItem.outputUrl || null,
        },
      });
      if (queueItem.publishError || queueItem.outputTweetId || queueItem.outputUrl) {
        db.prepare(`UPDATE publication_attempts SET output_tweet_id = ?, output_url = ?, last_error = ?, updated_at = ?
          WHERE attempt_id = ?`).run(
          queueItem.outputTweetId || null,
          queueItem.outputUrl || null,
          queueItem.publishError || 'Legacy publishing state migrated for explicit reconciliation.',
          Date.now(),
          attempt.attemptId,
        );
      }
      migrated.push(getPublicationAttempt(attempt.attemptId));
    }
    return migrated;
  });
}

export function listRecentUnresolvedMainFeedAttempts({ limit = 20 } = {}) {
  const bounded = Math.max(1, Math.min(100, Number(limit || 20)));
  return db.prepare(`SELECT * FROM publication_attempts
    WHERE lane IN ('main', 'main_feed')
      AND pipeline IN ('original', 'quote', 'thread', 'repost')
      AND state IN ('investigating', 'closed_unresolved')
    ORDER BY COALESCE(send_started_at, claimed_at, updated_at) DESC, id DESC
    LIMIT ?`).all(bounded).map(decodePublicationAttempt);
}

export function buildApprovalSnapshot(queueItem, draft, candidate = null, { authority = null, verificationProvenance = null } = {}) {
  const fp = computeApprovalFingerprint(queueItem, draft, candidate);
  return {
    queueItemId: Number(queueItem.id),
    candidateKey: queueItem.candidateKey,
    pipeline: String(queueItem.pipeline || ''),
    draftId: draft?.id ?? queueItem.draftId ?? null,
    contentHash: fp.contentHash,
    mediaHash: fp.mediaHash,
    gateHash: fp.gateHash,
    evidenceReviewHash: fp.evidenceReviewHash,
    writingStrategySelectionId: fp.writingStrategySelectionId,
    growthFocusRevision: getNicheProfileRevision(),
    approvedAt: Date.now(),
    material: fp.material,
    ...(authority ? { authority } : {}),
    ...(verificationProvenance ? { verificationProvenance } : {}),
  };
}

export function getQueueApprovalAuthority(queueItem) {
  if (!queueItem || queueItem.status !== 'approved') return null;
  if (queueItem.humanApprovedAt != null) {
    return { type: 'human', humanApprovedAt: Number(queueItem.humanApprovedAt) };
  }
  const authority = queueItem.approvalSnapshot?.authority;
  if (authority?.type !== 'mission_agent' || authority?.mission !== 'growth_operator') return null;
  const grantRevision = Number(authority.grantRevision);
  if (!Number.isInteger(grantRevision) || grantRevision < 1) return null;
  return { ...authority, grantRevision };
}

export function getQueueApprovalEvents(queueItemId, { limit = 50 } = {}) {
  const bounded = Math.max(1, Math.min(200, Number(limit || 50)));
  return db.prepare(`SELECT * FROM queue_approval_events WHERE queue_item_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(Number(queueItemId), bounded).map((row) => ({
      id: Number(row.id),
      queueItemId: Number(row.queue_item_id),
      candidateKey: row.candidate_key,
      eventType: row.event_type,
      snapshot: json(row.snapshot_json, {}),
      reason: row.reason || '',
      actor: row.actor || '',
      createdAt: Number(row.created_at || 0),
    }));
}

export function getQueueApprovalEventsByCandidate(candidateKey, { limit = 50 } = {}) {
  const bounded = Math.max(1, Math.min(200, Number(limit || 50)));
  return db.prepare(`SELECT * FROM queue_approval_events WHERE candidate_key = ? ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(String(candidateKey), bounded).map((row) => ({
      id: Number(row.id),
      queueItemId: Number(row.queue_item_id),
      candidateKey: row.candidate_key,
      eventType: row.event_type,
      snapshot: json(row.snapshot_json, {}),
      reason: row.reason || '',
      actor: row.actor || '',
      createdAt: Number(row.created_at || 0),
    }));
}

function recordQueueApprovalEvent(queueItemId, candidateKey, eventType, snapshot, reason = '', actor = 'system') {
  const ts = Date.now();
  db.prepare(`INSERT INTO queue_approval_events(queue_item_id, candidate_key, event_type, snapshot_json, reason, actor, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    Number(queueItemId), String(candidateKey), String(eventType), JSON.stringify(snapshot || {}), String(reason || ''), String(actor || ''), ts,
  );
  return ts;
}

export function invalidateQueueApproval(candidateKey, { actor = 'system', reason = 'content changed after approval' } = {}) {
  return runStoreTransaction(() => {
    const queueItem = getQueueItemByCandidate(String(candidateKey));
    if (!queueItem) throw new DomainValidationError(`Queue item not found: ${candidateKey}`);
    const isApproved = getQueueApprovalAuthority(queueItem) != null;
    if (!isApproved) return queueItem;
    const snapshot = queueItem.approvalSnapshot && Object.keys(queueItem.approvalSnapshot).length ? queueItem.approvalSnapshot : {};
    recordQueueApprovalEvent(queueItem.id, queueItem.candidateKey, 'invalidated', snapshot, reason, actor);
    const invalidatedAt = Date.now();
    return saveQueueItem({
      ...queueItem,
      status: 'needs_review',
      humanApprovedAt: null,
      approvedText: null,
      approvalInvalidatedAt: invalidatedAt,
      approvalInvalidationReason: String(reason || ''),
      approvalSnapshot: snapshot,
    });
  });
}

export function captureQueueApproval(candidateKey, {
  actor = 'human',
  reason = 'approved',
  authority = null,
  verificationProvenance = null,
} = {}) {
  return runStoreTransaction(() => {
    const queueItem = getQueueItemByCandidate(String(candidateKey));
    if (!queueItem) throw new DomainValidationError(`Queue item not found: ${candidateKey}`);
    const draft = queueItem.pipeline === 'repost' ? null : getDraftByCandidate(candidateKey);
    const candidate = getCandidate(candidateKey);
    const snapshot = buildApprovalSnapshot(queueItem, draft, candidate, { authority, verificationProvenance });
    const saved = saveQueueItem({
      ...queueItem,
      approvalSnapshot: snapshot,
      approvalInvalidatedAt: null,
      approvalInvalidationReason: '',
    });
    recordQueueApprovalEvent(saved.id, saved.candidateKey, 'approved', snapshot, reason, actor);
    return { queueItem: saved, snapshot };
  });
}

const MAIN_FEED_PIPELINES = new Set(['original', 'quote', 'thread', 'repost']);
const AUTOMATED_MAIN_FEED_PIPELINES = new Set(['original', 'quote', 'thread', 'repost']);
const SCHEDULE_URGENCIES = new Set(['evergreen', 'timely', 'viral']);

function buildMainFeedScheduleItem(queueItem) {
  if (!queueItem) return null;
  const candidate = getCandidate(queueItem.candidateKey);
  const isRepost = queueItem.pipeline === 'repost';
  const draft = isRepost ? null : (queueItem.draftId ? getDraft(queueItem.draftId) : getDraftByCandidate(queueItem.candidateKey));
  const media = draft?.editor?.media || { required: false, type: 'none', reason: '', source: '', altText: '' };
  const mediaReady = media.required !== true || Boolean(media?.attachment?.localPath);
  const approvalAuthority = getQueueApprovalAuthority(queueItem);
  const gatesPassed = isRepost
    ? Boolean(approvalAuthority)
    : Boolean(draft
      && draft.status === 'ready'
      && draft.gates?.passed === true
      && draft.gates?.checks?.understandable === true
      && mediaReady);
  const threadParts = Array.isArray(draft?.threadParts) ? draft.threadParts : [];
  const body = String(draft?.body || '');
  const text = queueItem.pipeline === 'thread' ? String(threadParts[0] || '') : body;
  // Defensive snapshot validation
  let approvalSnapshotMismatch = false;
  let approvalMismatchReason = '';
  let currentFingerprint = null;
  const snapshot = queueItem.approvalSnapshot && Object.keys(queueItem.approvalSnapshot).length ? queueItem.approvalSnapshot : null;
  if (queueItem.status === 'approved' && approvalAuthority != null) {
    if (queueItem.approvalInvalidatedAt != null) {
      approvalSnapshotMismatch = true;
      approvalMismatchReason = `APPROVAL_INVALIDATED: ${queueItem.approvalInvalidationReason || 'content changed after approval'}`;
    } else if (snapshot && snapshot.contentHash) {
      currentFingerprint = computeApprovalFingerprint(queueItem, draft, candidate);
      if (currentFingerprint.contentHash !== snapshot.contentHash || currentFingerprint.mediaHash !== snapshot.mediaHash || currentFingerprint.gateHash !== snapshot.gateHash
        || (snapshot.evidenceReviewHash && snapshot.evidenceReviewHash !== currentFingerprint.evidenceReviewHash)) {
        approvalSnapshotMismatch = true;
        approvalMismatchReason = 'APPROVAL_SNAPSHOT_MISMATCH: current publication material, approval gates or evidence review differ from approved snapshot';
      } else if (approvalAuthority.type === 'mission_agent'
        && requiresTechDiscoveryVerification({
          pipeline: queueItem.pipeline, candidate,
          sourceCandidates: listQueueSources(queueItem.id).map(source => getCandidate(source.candidateKey)).filter(Boolean),
        }) && !snapshot.evidenceReviewHash) {
        approvalSnapshotMismatch = true;
        approvalMismatchReason = 'APPROVAL_EVIDENCE_SNAPSHOT_MISSING: reapprove this source-dependent standalone discovery';
      } else if (snapshot.writingStrategySelectionId != null) {
        const currentSelection = getLatestWritingStrategySelectionForQueueItem(queueItem.id);
        if (!currentSelection || Number(currentSelection.id) !== Number(snapshot.writingStrategySelectionId)) {
          approvalSnapshotMismatch = true;
          approvalMismatchReason = 'APPROVAL_SNAPSHOT_MISMATCH: writing strategy selection changed after approval';
        }
      }
    } else {
      // Approved but no complete snapshot — require re-approval.
      approvalSnapshotMismatch = true;
      approvalMismatchReason = 'APPROVAL_SNAPSHOT_MISSING: approved item lacks a complete snapshot and requires re-approval';
    }
  }
  return {
    ...queueItem,
    priority: null,
    urgency: queueItem.scheduleUrgency || 'evergreen',
    humanScheduleOverrideAt: queueItem.scheduleSource === 'human' ? queueItem.scheduledAt : null,
    qualityScore: Number(draft?.qualityScore || 0),
    gatesPassed,
    published: queueItem.publishedAt != null || Boolean(queueItem.outputTweetId),
    body,
    text,
    threadParts,
    semanticAnchors: Array.isArray(draft?.editor?.semanticAnchors) ? draft.editor.semanticAnchors : [],
    topics: Array.isArray(candidate?.niche?.tags) ? candidate.niche.tags : [],
    media,
    candidate,
    draft,
    approvalSnapshotMismatch,
    approvalMismatchReason,
    currentFingerprint,
    approvalAuthority,
    missionGrant: approvalAuthority?.type === 'mission_agent' ? getGrowthOperatorDelegation() : null,
    missionAccountHealth: approvalAuthority?.type === 'mission_agent' ? getAccountHealthSummary().health : null,
  };
}

export function getMainFeedScheduleItem(candidateKey) {
  const queueItem = getQueueItemByCandidate(candidateKey);
  if (!queueItem || !['main', 'main_feed'].includes(queueItem.lane) || !MAIN_FEED_PIPELINES.has(queueItem.pipeline)) return null;
  return buildMainFeedScheduleItem(queueItem);
}

export function listApprovedMainFeedItems({ automatedOnly = false, limit = 100 } = {}) {
  const pipelines = automatedOnly ? AUTOMATED_MAIN_FEED_PIPELINES : MAIN_FEED_PIPELINES;
  const bounded = Math.max(1, Math.min(500, Number(limit || 100)));
  return db.prepare(`SELECT * FROM queue_items
    WHERE lane IN ('main', 'main_feed') AND status = 'approved'
    ORDER BY updated_at ASC LIMIT ?`).all(bounded)
    .map(decodeQueueItem)
    .filter((item) => pipelines.has(item.pipeline))
    .map(buildMainFeedScheduleItem);
}

export function listRecentMainFeedPublications({ limit = 20 } = {}) {
  const bounded = Math.max(1, Math.min(100, Number(limit || 20)));
  const published = db.prepare(`SELECT * FROM queue_items
    WHERE lane IN ('main', 'main_feed') AND status = 'published' AND published_at IS NOT NULL
      AND pipeline IN ('original', 'quote', 'thread', 'repost')
    ORDER BY published_at DESC LIMIT ?`).all(bounded).map(decodeQueueItem).map(buildMainFeedScheduleItem);
  const seen = new Set(published.map((item) => item.candidateKey));
  const legacy = db.prepare(`SELECT candidate_key, updated_at FROM drafts
    WHERE status = 'published' ORDER BY updated_at DESC LIMIT ?`).all(bounded);
  for (const row of legacy) {
    if (seen.has(row.candidate_key)) continue;
    const queueItem = getQueueItemByCandidate(row.candidate_key);
    if (queueItem && (!['main', 'main_feed'].includes(queueItem.lane) || !MAIN_FEED_PIPELINES.has(queueItem.pipeline))) continue;
    const draft = getDraftByCandidate(row.candidate_key);
    const candidate = getCandidate(row.candidate_key);
    const pipeline = queueItem?.pipeline && MAIN_FEED_PIPELINES.has(queueItem.pipeline) ? queueItem.pipeline : 'original';
    const threadParts = Array.isArray(draft?.threadParts) ? draft.threadParts : [];
    published.push({
      ...(queueItem || {}),
      candidateKey: row.candidate_key,
      pipeline,
      priority: null,
      urgency: queueItem?.scheduleUrgency || 'evergreen',
      published: true,
      publishedAt: Number(row.updated_at || 0),
      qualityScore: Number(draft?.qualityScore || 0),
      body: String(draft?.body || ''),
      text: pipeline === 'thread' ? String(threadParts[0] || '') : String(draft?.body || ''),
      threadParts,
      semanticAnchors: Array.isArray(draft?.editor?.semanticAnchors) ? draft.editor.semanticAnchors : [],
      topics: Array.isArray(candidate?.niche?.tags) ? candidate.niche.tags : [],
    });
    seen.add(row.candidate_key);
  }
  return published.sort((a, b) => Number(b.publishedAt || 0) - Number(a.publishedAt || 0)).slice(0, bounded);
}

function decodePublishedMainFeedQueueRow(row) {
  if (!row) return null;
  const candidate = getCandidate(row.candidate_key);
  // A historical publication can have no row on the draft side of the join.
  const rawThreadParts = json(row.draft_thread_parts_json, []);
  const threadParts = Array.isArray(rawThreadParts) ? rawThreadParts : [];
  const editor = json(row.draft_editor_json, {});
  return {
    queueItemId: Number(row.id),
    candidateKey: row.candidate_key,
    pipeline: row.pipeline,
    status: 'published',
    published: true,
    publishedTweetId: String(row.output_tweet_id || row.draft_published_tweet_id || ''),
    outputTweetId: row.output_tweet_id || null,
    publishedAt: Number(row.published_at || row.updated_at || 0),
    text: row.pipeline === 'thread' ? String(threadParts[0] || '') : String(row.draft_body || ''),
    body: String(row.draft_body || ''),
    threadParts,
    semanticAnchors: Array.isArray(editor?.semanticAnchors) ? editor.semanticAnchors : [],
    topics: Array.isArray(candidate?.niche?.tags) ? candidate.niche.tags : [],
  };
}

export function listPublishedMainFeedContent({ limit = 30 } = {}) {
  const bounded = Math.max(1, Math.min(100, Number(limit || 30)));
  const rows = db.prepare(`SELECT q.*, d.published_tweet_id AS draft_published_tweet_id,
      d.status AS draft_status, d.body AS draft_body, d.thread_parts_json AS draft_thread_parts_json,
      d.editor_json AS draft_editor_json
    FROM queue_items q
    LEFT JOIN drafts d ON d.id = q.draft_id OR (q.draft_id IS NULL AND d.candidate_key = q.candidate_key)
    WHERE q.lane IN ('main', 'main_feed')
      AND q.pipeline IN ('original', 'quote', 'thread')
      AND q.status = 'published'
      AND COALESCE(NULLIF(q.output_tweet_id, ''), NULLIF(d.published_tweet_id, '')) IS NOT NULL
    ORDER BY COALESCE(q.published_at, q.updated_at) DESC
    LIMIT ?`).all(bounded);
  const published = rows.map(decodePublishedMainFeedQueueRow);
  const seen = new Set(published.map((item) => item.candidateKey));
  const legacy = db.prepare(`SELECT d.* FROM drafts d
    WHERE d.status = 'published' AND NULLIF(d.published_tweet_id, '') IS NOT NULL
    ORDER BY d.updated_at DESC LIMIT ?`).all(bounded);
  for (const row of legacy) {
    if (seen.has(row.candidate_key)) continue;
    const queueItem = getQueueItemByCandidate(row.candidate_key);
    if (queueItem && (!['main', 'main_feed'].includes(queueItem.lane) || !['original', 'quote', 'thread'].includes(queueItem.pipeline))) continue;
    const candidate = getCandidate(row.candidate_key);
    const rawThreadParts = json(row.thread_parts_json, []);
    const threadParts = Array.isArray(rawThreadParts) ? rawThreadParts : [];
    const editor = json(row.editor_json, {});
    const pipeline = queueItem?.pipeline && ['original', 'quote', 'thread'].includes(queueItem.pipeline) ? queueItem.pipeline : 'original';
    published.push({
      queueItemId: queueItem?.id ?? null,
      candidateKey: row.candidate_key,
      pipeline,
      status: 'published',
      published: true,
      publishedTweetId: String(row.published_tweet_id),
      outputTweetId: queueItem?.outputTweetId || null,
      publishedAt: Number(queueItem?.publishedAt || row.updated_at || 0),
      text: pipeline === 'thread' ? String(threadParts[0] || '') : String(row.body || ''),
      body: String(row.body || ''),
      threadParts,
      semanticAnchors: Array.isArray(editor?.semanticAnchors) ? editor.semanticAnchors : [],
      topics: Array.isArray(candidate?.niche?.tags) ? candidate.niche.tags : [],
    });
    seen.add(row.candidate_key);
  }
  return published.sort((a, b) => b.publishedAt - a.publishedAt).slice(0, bounded);
}

export function getPublishedMainFeedContent(queueItemId) {
  const row = db.prepare(`SELECT q.*, d.published_tweet_id AS draft_published_tweet_id,
      d.status AS draft_status, d.body AS draft_body, d.thread_parts_json AS draft_thread_parts_json,
      d.editor_json AS draft_editor_json
    FROM queue_items q
    LEFT JOIN drafts d ON d.id = q.draft_id OR (q.draft_id IS NULL AND d.candidate_key = q.candidate_key)
    WHERE q.id = ?
      AND q.lane IN ('main', 'main_feed')
      AND q.pipeline IN ('original', 'quote', 'thread')
      AND q.status = 'published'
      AND COALESCE(NULLIF(q.output_tweet_id, ''), NULLIF(d.published_tweet_id, '')) IS NOT NULL
    LIMIT 1`).get(Number(queueItemId));
  return decodePublishedMainFeedQueueRow(row);
}

function decodeContentStyleLabel(row) {
  return row ? {
    id: Number(row.id),
    queueItemId: Number(row.queue_item_id),
    contentHash: row.content_hash,
    taxonomyVersion: Number(row.taxonomy_version),
    primaryIntent: row.primary_intent,
    semanticStyle: row.semantic_style,
    audienceGoal: row.audience_goal,
    readerAction: row.reader_action,
    confidence: Number(row.confidence),
    evidenceSpans: json(row.evidence_spans_json, []),
    aiExecution: json(row.ai_execution_json, {}),
    classifiedAt: Number(row.classified_at),
  } : null;
}

export function getContentStyleLabel(queueItemId, contentHash, taxonomyVersion) {
  return decodeContentStyleLabel(db.prepare(`SELECT * FROM content_style_labels
    WHERE queue_item_id = ? AND content_hash = ? AND taxonomy_version = ?`).get(
    Number(queueItemId), String(contentHash || ''), Number(taxonomyVersion),
  ));
}

export function listContentStyleLabels({ queueItemId = null, taxonomyVersion = null, limit = 500 } = {}) {
  const where = [];
  const params = [];
  if (queueItemId != null) { where.push('queue_item_id = ?'); params.push(Number(queueItemId)); }
  if (taxonomyVersion != null) { where.push('taxonomy_version = ?'); params.push(Number(taxonomyVersion)); }
  params.push(Math.max(1, Math.min(2000, Number(limit || 500))));
  return db.prepare(`SELECT * FROM content_style_labels ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY classified_at DESC, id DESC LIMIT ?`).all(...params).map(decodeContentStyleLabel);
}

export function saveContentStyleLabel(input = {}) {
  const queueItem = getQueueItem(Number(input.queueItemId));
  if (!queueItem) throw new DomainValidationError(`Queue item not found: ${input.queueItemId}`);
  const contentHash = String(input.contentHash || '').trim();
  const taxonomyVersion = Number(input.taxonomyVersion);
  const primaryIntent = String(input.primaryIntent || '').trim();
  const semanticStyle = String(input.semanticStyle || '').trim();
  const audienceGoal = String(input.audienceGoal || '').trim();
  const readerAction = String(input.readerAction || '').trim();
  const confidence = Number(input.confidence);
  const classifiedAt = Number(input.classifiedAt || Date.now());
  if (!contentHash) throw new DomainValidationError('Content style label requires contentHash.');
  if (!Number.isInteger(taxonomyVersion) || taxonomyVersion < 1) throw new DomainValidationError('Content style label requires a positive taxonomyVersion.');
  if (!primaryIntent || !semanticStyle || !audienceGoal || !readerAction) throw new DomainValidationError('Content style label requires canonical intent/style/audience/action labels.');
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new DomainValidationError('Content style label confidence must be between 0 and 1.');
  if (!Number.isFinite(classifiedAt) || classifiedAt <= 0) throw new DomainValidationError('Content style label classifiedAt must be a positive timestamp.');
  db.prepare(`INSERT INTO content_style_labels(
    queue_item_id, content_hash, taxonomy_version, primary_intent, semantic_style,
    audience_goal, reader_action, confidence, evidence_spans_json, ai_execution_json, classified_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(queue_item_id, content_hash, taxonomy_version) DO NOTHING`).run(
    queueItem.id, contentHash, taxonomyVersion, primaryIntent, semanticStyle,
    audienceGoal, readerAction, confidence, JSON.stringify(input.evidenceSpans || []),
    JSON.stringify(input.aiExecution || {}), classifiedAt,
  );
  return getContentStyleLabel(queueItem.id, contentHash, taxonomyVersion);
}

const WRITING_STRATEGY_MODES = new Set(['off', 'suggest', 'apply']);
const WRITING_STRATEGY_SOURCES = new Set(['recommended', 'manual', 'mission_agent']);
const WRITING_STRATEGY_ACTORS = new Set(['human', 'mission_agent']);

function decodeWritingStrategySelection(row) {
  return row ? {
    id: Number(row.id),
    queueItemId: Number(row.queue_item_id),
    draftId: row.draft_id == null ? null : Number(row.draft_id),
    mode: row.mode,
    intent: row.intent || null,
    style: row.style || null,
    openingFeatures: json(row.opening_features_json, []),
    guidance: json(row.guidance_json, {}),
    selectionSource: row.selection_source,
    selectedBy: row.selected_by,
    selectedAt: Number(row.selected_at),
  } : null;
}

export function getWritingStrategySelection(id) {
  return decodeWritingStrategySelection(db.prepare('SELECT * FROM writing_strategy_selections WHERE id = ?').get(Number(id)));
}

export function getLatestWritingStrategySelectionForQueueItem(queueItemId) {
  return decodeWritingStrategySelection(db.prepare(`SELECT * FROM writing_strategy_selections
    WHERE queue_item_id = ? AND selected_by IN ('human', 'mission_agent') ORDER BY selected_at DESC, id DESC LIMIT 1`).get(Number(queueItemId)));
}

export function getWritingStrategySelectionForQueueItemAt(queueItemId, selectedAt) {
  const timestamp = Number(selectedAt);
  if (!Number.isFinite(timestamp) || timestamp <= 0) throw new DomainValidationError('Writing strategy selection lookup requires a positive timestamp.');
  return decodeWritingStrategySelection(db.prepare(`SELECT * FROM writing_strategy_selections
    WHERE queue_item_id = ? AND selected_by IN ('human', 'mission_agent') AND selected_at <= ? ORDER BY selected_at DESC, id DESC LIMIT 1`).get(Number(queueItemId), timestamp));
}

export function recordWritingStrategySelection(input = {}) {
  const queueItem = getQueueItem(Number(input.queueItemId));
  if (!queueItem) throw new DomainValidationError(`Queue item not found: ${input.queueItemId}`);
  const draftId = input.draftId == null ? null : Number(input.draftId);
  if (draftId != null) {
    const draft = getDraft(draftId);
    if (!draft || draft.candidateKey !== queueItem.candidateKey) throw new DomainValidationError('Writing strategy draftId must belong to the queue item candidate.');
  }
  const mode = String(input.mode || '');
  const selectionSource = String(input.selectionSource || '');
  const selectedBy = String(input.selectedBy || '');
  const selectedAt = Number(input.selectedAt || Date.now());
  if (!WRITING_STRATEGY_MODES.has(mode)) throw new DomainValidationError(`Unsupported writing strategy mode: ${mode || 'missing'}.`);
  if (!WRITING_STRATEGY_SOURCES.has(selectionSource)) throw new DomainValidationError(`Unsupported writing strategy selection source: ${selectionSource || 'missing'}.`);
  if (!WRITING_STRATEGY_ACTORS.has(selectedBy)) throw new DomainValidationError(`Unsupported writing strategy actor: ${selectedBy || 'missing'}.`);
  if (selectedBy === 'human' && selectionSource === 'mission_agent') throw new DomainValidationError('Human writing strategy selection cannot use mission_agent provenance.');
  if (selectedBy === 'mission_agent' && selectionSource === 'manual') throw new DomainValidationError('Mission-agent writing strategy selection cannot claim manual human provenance.');
  if (selectedBy === 'mission_agent') {
    const authority = input.guidance?.selectionAuthority || {};
    const revision = Number(authority.grantRevision);
    const grant = getGrowthOperatorDelegation();
    if (authority.type !== 'mission_agent' || authority.mission !== 'growth_operator' || !Number.isInteger(revision) || revision < 1) {
      throw new DomainValidationError('Mission-agent writing strategy selection requires inspectable Growth Operator delegation provenance.');
    }
    if (grant.state !== 'running' || grant.mode !== 'live' || Number(grant.revision) !== revision) {
      throw new DomainValidationError('Mission-agent writing strategy selection requires the exact current live Growth Operator delegation revision.');
    }
  }
  if (!Number.isFinite(selectedAt) || selectedAt <= 0) throw new DomainValidationError('Writing strategy selectedAt must be a positive timestamp.');
  return runStoreTransaction(() => {
    const inserted = db.prepare(`INSERT INTO writing_strategy_selections(
      queue_item_id, draft_id, mode, intent, style, opening_features_json,
      guidance_json, selection_source, selected_by, selected_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      queueItem.id, draftId, mode, input.intent == null ? null : String(input.intent),
      input.style == null ? null : String(input.style), JSON.stringify(input.openingFeatures || []),
      JSON.stringify(input.guidance || {}), selectionSource, selectedBy, selectedAt,
    );
    const selection = getWritingStrategySelection(Number(inserted.lastInsertRowid));
    const refreshedQueue = getQueueItem(queueItem.id);
    if (getQueueApprovalAuthority(refreshedQueue)) {
      const snapshot = refreshedQueue.approvalSnapshot || {};
      const snapshotSelectionId = snapshot.writingStrategySelectionId;
      if (snapshotSelectionId == null || Number(snapshotSelectionId) !== Number(selection.id)) {
        invalidateQueueApproval(refreshedQueue.candidateKey, {
          actor: selectedBy === 'mission_agent' ? 'agent' : 'human',
          reason: 'writing strategy selection changed after approval',
        });
      }
    }
    return selection;
  });
}

export function setMainFeedSchedule(candidateKey, changes = {}, { actor = 'human' } = {}) {
  if (actor !== 'human') throw new DomainValidationError('Main-feed schedule overrides require an explicit human action.');
  const current = getQueueItemByCandidate(candidateKey);
  if (!current || !['main', 'main_feed'].includes(current.lane) || !MAIN_FEED_PIPELINES.has(current.pipeline)) {
    throw new DomainValidationError(`Main-feed queue item not found: ${candidateKey}`);
  }
  if (current.status !== 'approved') throw new DomainValidationError('Main-feed scheduling controls are available only after the item has valid approval authority.');
  const urgency = changes.scheduleUrgency == null ? current.scheduleUrgency : String(changes.scheduleUrgency);
  if (!SCHEDULE_URGENCIES.has(urgency)) throw new DomainValidationError(`Invalid schedule urgency: ${urgency}`);
  const scheduledAt = changes.scheduledAt === undefined || changes.scheduledAt === current.scheduledAt
    ? current.scheduledAt
    : (changes.scheduledAt == null ? null : Number(changes.scheduledAt));
  const expiresAt = changes.expiresAt === undefined || changes.expiresAt === current.expiresAt
    ? current.expiresAt
    : (changes.expiresAt == null ? null : Number(changes.expiresAt));
  if (scheduledAt != null && !Number.isFinite(scheduledAt)) throw new DomainValidationError('Invalid main-feed schedule override time.');
  if (expiresAt != null && !Number.isFinite(expiresAt)) throw new DomainValidationError('Invalid main-feed expiry time.');
  if (scheduledAt != null && expiresAt != null && scheduledAt >= expiresAt) {
    throw new DomainValidationError('Main-feed schedule override must be before expiry.');
  }
  return saveQueueItem({
    ...current,
    scheduleUrgency: urgency,
    scheduledAt,
    scheduleSource: scheduledAt == null ? '' : 'human',
    expiresAt,
  });
}

export function claimApprovedEngagementReplyForPublication(id, {
  expectedUpdatedAt = null,
  now = Date.now(),
  runId = null,
  transport = 'browser_agent',
  claimHolder = '',
} = {}) {
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new DomainValidationError('claimApprovedEngagementReplyForPublication requires a numeric now timestamp.');
  return runStoreTransaction(() => {
    const preItem = getQueueItem(Number(id));
    if (!preItem || preItem.lane !== 'engagement' || preItem.pipeline !== 'reply' || preItem.status !== 'approved') return null;
    if (!hasCurrentHumanReplyApproval(preItem)) return null;
    if (preItem.publishedAt || preItem.outputTweetId) return null;
    const fingerprint = computePublicationActionFingerprint(preItem);
    const fenced = getDuplicateFencedPublicationAttempt(fingerprint);
    if (fenced) throw new DomainValidationError(`Reply action is duplicate-fenced by attempt ${fenced.attemptId} (${fenced.state}).`);

    const params = [timestamp, timestamp, Number(id)];
    let sql = `UPDATE queue_items SET status = 'publishing', publish_started_at = ?, publish_error = NULL, updated_at = ?
      WHERE id = ? AND lane = 'engagement' AND pipeline = 'reply' AND status = 'approved'
        AND human_approved_at IS NOT NULL AND NULLIF(approved_text, '') IS NOT NULL
        AND NULLIF(target_tweet_id, '') IS NOT NULL
        AND published_at IS NULL AND output_tweet_id IS NULL`;
    if (expectedUpdatedAt != null) {
      sql += ' AND updated_at = ?';
      params.push(Number(expectedUpdatedAt));
    }
    const result = db.prepare(sql).run(...params);
    if (Number(result.changes || 0) !== 1) return null;
    const queueItem = getQueueItem(Number(id));
    const attempt = insertPublicationAttempt(queueItem, {
      runId,
      transport,
      claimHolder,
      now: timestamp,
      actionFingerprint: fingerprint,
      authoritySnapshot: { type: 'human', humanApprovedAt: queueItem.humanApprovedAt },
    });
    return { queueItem, attempt };
  });
}

export function claimQueueItemForPublication(id, {
  expectedUpdatedAt = null,
  now = Date.now(),
  runId = null,
  transport = '',
  claimHolder = '',
} = {}) {
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new DomainValidationError('claimQueueItemForPublication requires a numeric now timestamp.');
  return runStoreTransaction(() => {
    const preItem = getQueueItem(Number(id));
    if (!preItem || preItem.status !== 'approved') return null;
    const authority = getQueueApprovalAuthority(preItem);
    if (!authority) return null;

    const scheduleCheck = buildMainFeedScheduleItem(preItem);
    if (scheduleCheck?.approvalSnapshotMismatch || scheduleCheck?.approvalInvalidatedAt != null || preItem.approvalInvalidatedAt != null) {
      return null;
    }

    if (authority.type === 'mission_agent') {
      if (!AUTOMATED_MAIN_FEED_PIPELINES.has(preItem.pipeline)) return null;
      const verification = preItem.approvalSnapshot?.verificationProvenance || {};
      const sourceReferences = Array.isArray(verification.sourceReferences)
        ? verification.sourceReferences.filter((value) => String(value || '').trim())
        : [];
      if (verification.authorityType !== 'mission_agent' || sourceReferences.length === 0 || !Array.isArray(verification.evidenceReferences)) {
        return null;
      }
      const grant = getGrowthOperatorDelegation();
      if (grant.state !== 'running' || grant.mode !== 'live' || Number(grant.revision) !== Number(authority.grantRevision)) {
        return null;
      }
      if (getAccountHealthSummary({ now: timestamp }).health.state === 'constrained') return null;
      const draft = scheduleCheck?.draft;
      if (['original', 'thread', 'quote'].includes(preItem.pipeline)
        && (!preItem.approvalSnapshot?.evidenceReviewHash || !draft || !hasTrustedIndependentWriterReview(preItem, draft))) return null;
      const sourceCandidates = listQueueSources(preItem.id).map(source => getCandidate(source.candidateKey)).filter(Boolean);
      if (requiresTechDiscoveryVerification({ pipeline: preItem.pipeline, candidate: scheduleCheck?.candidate, sourceCandidates })) {
        if (!preItem.approvalSnapshot?.evidenceReviewHash || !draft) return null;
        const verification = evaluateTechDiscoveryEvidence({
          pipeline: preItem.pipeline, candidate: scheduleCheck.candidate, sourceCandidates,
          evidence: getEditorialEvidenceForQueue(preItem),
          usedEvidenceIds: draft.editor?.evidenceUsed || [],
          review: draft.editor?.contentReview,
          publicUnits: preItem.pipeline === 'thread' ? draft.threadParts : [draft.body],
        });
        if (!verification.satisfied || !hasTrustedIndependentWriterReview(preItem, draft)) return null;
      }
    }

    const fingerprint = computePublicationActionFingerprint(preItem);
    const fenced = getDuplicateFencedPublicationAttempt(fingerprint);
    if (fenced) {
      throw new DomainValidationError(`Publication action is duplicate-fenced by attempt ${fenced.attemptId} (${fenced.state}).`);
    }

    const params = [timestamp, timestamp, Number(id), timestamp];
    let sql = `UPDATE queue_items SET status = 'publishing', publish_started_at = ?, publish_error = NULL, updated_at = ?
      WHERE id = ? AND lane IN ('main', 'main_feed') AND status = 'approved'
        AND pipeline IN ('original', 'quote', 'thread', 'repost')
        AND (expires_at IS NULL OR expires_at > ?)
        AND published_at IS NULL AND output_tweet_id IS NULL`;
    sql += authority.type === 'human' ? ' AND human_approved_at IS NOT NULL' : ' AND human_approved_at IS NULL';
    if (expectedUpdatedAt != null) {
      sql += ' AND updated_at = ?';
      params.push(Number(expectedUpdatedAt));
    }
    const result = db.prepare(sql).run(...params);
    if (Number(result.changes || 0) !== 1) return null;
    const queueItem = getQueueItem(Number(id));
    const attempt = insertPublicationAttempt(queueItem, {
      runId,
      transport,
      claimHolder,
      now: timestamp,
      actionFingerprint: fingerprint,
      authoritySnapshot: authority,
    });
    return { queueItem, attempt };
  });
}

export function markQueuePublished(id, tweetId, outputUrl = null, { publishedAt = Date.now() } = {}) {
  const normalizedTweetId = String(tweetId || '').trim();
  if (!normalizedTweetId) throw new DomainValidationError('markQueuePublished requires tweetId.');
  const timestamp = Number(publishedAt);
  if (!Number.isFinite(timestamp)) throw new DomainValidationError('markQueuePublished requires a numeric publishedAt timestamp.');
  const result = db.prepare(`UPDATE queue_items SET status = 'published', output_tweet_id = ?, output_url = ?,
      published_at = ?, publish_error = NULL, updated_at = ? WHERE id = ? AND status = 'publishing'`)
    .run(normalizedTweetId, outputUrl || null, timestamp, timestamp, Number(id));
  if (Number(result.changes || 0) !== 1) throw new DomainValidationError(`Queue item ${id} is not in publishing state.`);
  return getQueueItem(Number(id));
}

// Call after confirmPublicationAttemptNotSent: that reconciler restores delegated_act items to approved,
// which would let the scheduler pick up a row whose send was already refused. Move it back to drafting.
const ENGAGEMENT_TERMINAL_STATUSES = new Set(['ignored', 'expired', 'published', 'failed', 'unresolved']);

export function ensureEngagementItem(item = {}) {
  const candidateKey = String(item.candidateKey || '');
  const targetTweetId = String(item.targetTweetId || '');
  const engagementKind = String(item.engagementKind || 'initial_reply');
  if (!candidateKey || !targetTweetId) throw new DomainValidationError('candidateKey and targetTweetId are required for engagement items.');

  const existingBySource = decodeQueueItem(db.prepare(`SELECT * FROM queue_items
    WHERE lane = 'engagement' AND target_tweet_id = ? AND engagement_kind = ?
    ORDER BY id DESC LIMIT 1`).get(targetTweetId, engagementKind));
  if (existingBySource) {
    if (ENGAGEMENT_TERMINAL_STATUSES.has(existingBySource.status)) return existingBySource;
    return saveQueueItem({
      ...item,
      id: existingBySource.id,
      candidateKey: existingBySource.candidateKey,
      lane: 'engagement',
      pipeline: 'reply',
      status: existingBySource.status,
    });
  }

  const existingCandidate = getQueueItemByCandidate(candidateKey);
  if (existingCandidate) {
    if (ENGAGEMENT_TERMINAL_STATUSES.has(existingCandidate.status)) return existingCandidate;
    if (existingCandidate.lane !== 'engagement'
      && (existingCandidate.pipeline !== 'triage' || existingCandidate.status !== 'triage')) {
      return existingCandidate;
    }
    return saveQueueItem({
      ...item,
      id: existingCandidate.id,
      lane: 'engagement',
      pipeline: 'reply',
      status: existingCandidate.lane === 'engagement' ? existingCandidate.status : (item.status || 'triage'),
    });
  }

  ensureQueueItem(candidateKey, { lane: 'engagement', pipeline: 'reply', status: item.status || 'triage' });
  return saveQueueItem({ ...item, candidateKey, lane: 'engagement', pipeline: 'reply' });
}

export function getActiveEngagementItem(targetTweetId, engagementKind = 'initial_reply') {
  return decodeQueueItem(db.prepare(`SELECT * FROM queue_items
    WHERE lane = 'engagement' AND target_tweet_id = ? AND engagement_kind = ?
      AND status NOT IN ('ignored', 'expired', 'published', 'failed')
    ORDER BY priority DESC, updated_at DESC LIMIT 1`).get(String(targetTweetId || ''), engagementKind));
}

export function listEngagementItems({ status, minPriority = 0, includeExpired = false, limit = 100 } = {}) {
  const where = ["lane = 'engagement'", 'priority >= ?'];
  const params = [Number(minPriority || 0)];
  if (status) { where.push('status = ?'); params.push(status); }
  params.push(Math.max(1, Math.min(500, Number(limit || 100))));
  const items = db.prepare(`SELECT * FROM queue_items WHERE ${where.join(' AND ')}
    ORDER BY priority DESC, updated_at DESC LIMIT ?`).all(...params).map(decodeQueueItem);
  if (includeExpired) return items;
  return items.filter((item) => !['ignored', 'expired', 'published'].includes(item.status)
    && item.engagement?.expiry?.effectiveExpired !== true);
}

function decodeAutonomousReplyDecision(row) {
  if (!row) return null;
  const selection = json(row.selection_json, {});
  return {
    id: Number(row.id),
    queueItemId: row.queue_item_id == null ? null : Number(row.queue_item_id),
    candidateKey: row.candidate_key,
    targetTweetId: row.target_tweet_id,
    targetUsername: row.target_username || '',
    sourceClass: row.source_class,
    relationshipStage: row.relationship_stage || null,
    intent: row.intent || null,
    tone: row.tone || null,
    exactReply: row.exact_reply || '',
    selection,
    behavior: decodeBehavior(selection.behavior, 'reply'),
    relationshipContext: json(row.relationship_context_json, {}),
    aiExecution: json(row.ai_execution_json, {}),
    checks: json(row.checks_json, {}),
    reasons: json(row.reasons_json, []),
    grantRevision: Number(row.grant_revision || 0),
    mode: row.mode,
    decision: row.decision,
    claimedAt: row.claimed_at == null ? null : Number(row.claimed_at),
    sentAt: row.sent_at == null ? null : Number(row.sent_at),
    outputTweetId: row.output_tweet_id || null,
    outputUrl: row.output_url || null,
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

export function getAutonomousReplyDecision(id) {
  return decodeAutonomousReplyDecision(db.prepare('SELECT * FROM autonomous_reply_decisions WHERE id = ?').get(Number(id)));
}

export function getAutonomousReplyDecisionForTarget(targetTweetId) {
  return decodeAutonomousReplyDecision(db.prepare('SELECT * FROM autonomous_reply_decisions WHERE target_tweet_id = ?').get(String(targetTweetId || '')));
}

export function listAutonomousReplyDecisions({ decision = null, limit = 100 } = {}) {
  const bounded = Math.max(1, Math.min(1000, Number(limit || 100)));
  const rows = decision
    ? db.prepare('SELECT * FROM autonomous_reply_decisions WHERE decision = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(String(decision), bounded)
    : db.prepare('SELECT * FROM autonomous_reply_decisions ORDER BY created_at DESC, id DESC LIMIT ?').all(bounded);
  return rows.map(decodeAutonomousReplyDecision);
}

export function recordAutonomousReplyDecision(input = {}) {
  const candidateKey = String(input.candidateKey || '');
  const targetTweetId = String(input.targetTweetId || '');
  const sourceClass = String(input.sourceClass || '');
  const mode = String(input.mode || '');
  const decision = String(input.decision || '');
  const grantRevision = Number(input.grantRevision);
  if (!candidateKey || !targetTweetId || !sourceClass || !mode || !decision || !Number.isInteger(grantRevision)) {
    throw new DomainValidationError('Autonomous reply decisions require candidate, target, source class, mode, decision, and grant revision.');
  }
  const now = Number(input.createdAt || Date.now());
  const result = db.prepare(`INSERT OR IGNORE INTO autonomous_reply_decisions(
      queue_item_id, candidate_key, target_tweet_id, target_username, source_class, relationship_stage,
      intent, tone, exact_reply, selection_json, relationship_context_json, ai_execution_json,
      checks_json, reasons_json, grant_revision, mode, decision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    input.queueItemId ?? null,
    candidateKey,
    targetTweetId,
    String(input.targetUsername || ''),
    sourceClass,
    input.relationshipStage || null,
    input.intent || null,
    input.tone || null,
    String(input.exactReply || ''),
    JSON.stringify(input.selection || {}),
    JSON.stringify(input.relationshipContext || {}),
    JSON.stringify(input.aiExecution || {}),
    JSON.stringify(input.checks || {}),
    JSON.stringify(Array.isArray(input.reasons) ? input.reasons : []),
    grantRevision,
    mode,
    decision,
    now,
    now,
  );
  const saved = getAutonomousReplyDecisionForTarget(targetTweetId);
  return { ...saved, created: Number(result.changes || 0) === 1 };
}

export function updateAutonomousReplyDecision(id, patch = {}) {
  const current = getAutonomousReplyDecision(id);
  if (!current) throw new DomainValidationError(`Autonomous reply decision not found: ${id}`);
  const next = { ...current, ...patch };
  const updatedAt = Number(patch.updatedAt || Date.now());
  db.prepare(`UPDATE autonomous_reply_decisions SET
      target_username = ?, source_class = ?, relationship_stage = ?, intent = ?, tone = ?, exact_reply = ?,
      selection_json = ?, relationship_context_json = ?, ai_execution_json = ?, checks_json = ?, reasons_json = ?,
      grant_revision = ?, mode = ?, decision = ?, claimed_at = ?, sent_at = ?, output_tweet_id = ?, output_url = ?, updated_at = ?
    WHERE id = ?`).run(
    String(next.targetUsername || ''),
    next.sourceClass,
    next.relationshipStage || null,
    next.intent || null,
    next.tone || null,
    String(next.exactReply || ''),
    JSON.stringify(next.selection || {}),
    JSON.stringify(next.relationshipContext || {}),
    JSON.stringify(next.aiExecution || {}),
    JSON.stringify(next.checks || {}),
    JSON.stringify(Array.isArray(next.reasons) ? next.reasons : []),
    Number(next.grantRevision),
    next.mode,
    next.decision,
    next.claimedAt ?? null,
    next.sentAt ?? null,
    next.outputTweetId ?? null,
    next.outputUrl ?? null,
    updatedAt,
    Number(id),
  );
  return getAutonomousReplyDecision(id);
}

export function claimAutonomousReplyDecision(id, {
  grantRevision,
  now = Date.now(),
  runId = null,
  transport = 'browser_agent',
  claimHolder = '',
} = {}) {
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp) || !Number.isInteger(Number(grantRevision))) {
    throw new DomainValidationError('Autonomous reply claim requires numeric time and grant revision.');
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const decision = getAutonomousReplyDecision(id);
    if (!decision || decision.decision !== 'eligible_live' || decision.claimedAt != null) {
      db.exec('ROLLBACK');
      return null;
    }
    const exactReply = String(decision.exactReply || '').trim();
    if (!exactReply) throw new DomainValidationError('Autonomous reply decision has no exact text for live send.');
    const queueItem = decision.queueItemId == null ? getQueueItemByCandidate(decision.candidateKey) : getQueueItem(decision.queueItemId);
    if (!queueItem || queueItem.lane !== 'engagement' || queueItem.pipeline !== 'reply'
      || String(queueItem.targetTweetId || '') !== String(decision.targetTweetId || '')) {
      throw new DomainValidationError('Autonomous reply decision no longer matches its engagement queue item.');
    }
    if (queueItem.humanApprovedAt || queueItem.approvedText || ['publishing', 'published', 'unresolved'].includes(queueItem.status)
      || queueItem.outputTweetId || queueItem.publishedAt) {
      throw new DomainValidationError('Autonomous reply queue state is no longer eligible for a delegated send claim.');
    }
    const approvedContentHash = hashCanonical(exactReply);
    const actionFingerprint = computePublicationActionFingerprint(queueItem, { approvedContentHash });
    const fenced = getDuplicateFencedPublicationAttempt(actionFingerprint);
    if (fenced) throw new DomainValidationError(`Autonomous Reply is duplicate-fenced by attempt ${fenced.attemptId} (${fenced.state}).`);
    const grant = requireLiveReplyBudget({ grantRevision, now: timestamp });
    if (getSilentReplyDeboostStatus({ now: timestamp }).active) {
      throw new DomainValidationError('Autonomous reply paused by silent deboost circuit breaker.');
    }
    const changed = db.prepare(`UPDATE autonomous_reply_decisions
      SET decision = 'sending', claimed_at = ?, updated_at = ?
      WHERE id = ? AND decision = 'eligible_live' AND claimed_at IS NULL AND grant_revision = ?`)
      .run(timestamp, timestamp, Number(id), Number(grantRevision));
    if (Number(changed.changes || 0) !== 1) {
      db.exec('ROLLBACK');
      return null;
    }
    const queueChange = db.prepare(`UPDATE queue_items SET status = 'publishing', publish_started_at = ?, publish_error = NULL, updated_at = ?
      WHERE id = ? AND lane = 'engagement' AND pipeline = 'reply'
        AND status NOT IN ('publishing', 'published', 'unresolved')
        AND human_approved_at IS NULL AND approved_text IS NULL
        AND published_at IS NULL AND output_tweet_id IS NULL`).run(timestamp, timestamp, queueItem.id);
    if (Number(queueChange.changes || 0) !== 1) throw new DomainValidationError('Autonomous reply queue claim lost before publication attempt creation.');
    const claimedQueueItem = getQueueItem(queueItem.id);
    const attempt = insertPublicationAttempt(claimedQueueItem, {
      runId,
      transport,
      claimHolder,
      now: timestamp,
      actionFingerprint,
      authoritySnapshot: {
        type: 'autonomous_reply',
        decisionId: Number(decision.id),
        grantRevision: Number(grantRevision),
      },
      approvedContent: exactReply,
      approvedContentHash,
    });
    reserveReplyBudget(grant, timestamp);
    const nextGrant = getAutonomousReplyGrantState();
    db.exec('COMMIT');
    return { decision: getAutonomousReplyDecision(id), grant: nextGrant, queueItem: claimedQueueItem, attempt };
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

export function getAutonomousReplyGrantState() {
  return json(getAppState(AUTONOMOUS_REPLY_GRANT_STATE_KEY, null), null);
}

export function saveAutonomousReplyGrantState(grant) {
  setAppState(AUTONOMOUS_REPLY_GRANT_STATE_KEY, JSON.stringify(grant || {}));
  return getAutonomousReplyGrantState();
}

const DEFAULT_GROWTH_OPERATOR_MILESTONES = Object.freeze([1000, 10_000, 100_000]);

function defaultGrowthOperatorDelegation() {
  return {
    state: 'stopped',
    mode: 'dry_run',
    milestones: [...DEFAULT_GROWTH_OPERATOR_MILESTONES],
    revision: 0,
    updatedAt: null,
    startedAt: null,
    startedBy: null,
    pausedAt: null,
    stoppedAt: null,
    completedAt: null,
    completedBy: null,
  };
}

function normalizeGrowthOperatorMilestones(values) {
  const supplied = Array.isArray(values) ? values : [];
  const normalized = [...new Set(supplied.map(Number).filter((value) => Number.isInteger(value) && value > 0))].sort((left, right) => left - right);
  return normalized.length ? normalized : [...DEFAULT_GROWTH_OPERATOR_MILESTONES];
}

function migrateLegacyGrowthOperatorDelegation() {
  if (getAppState(GROWTH_OPERATOR_DELEGATION_MIGRATION_KEY, null) === '1') return;
  runStoreTransaction(() => {
    if (getAppState(GROWTH_OPERATOR_DELEGATION_STATE_KEY, null) == null) {
      const raw = getAppState(LEGACY_FIRST_1000_MAIN_FEED_MISSION_GRANT_STATE_KEY, null);
      if (raw != null) {
        const legacy = json(raw, {});
        const migrated = {
          ...defaultGrowthOperatorDelegation(),
          ...(legacy || {}),
          milestones: normalizeGrowthOperatorMilestones([
            ...(Array.isArray(legacy?.milestones) ? legacy.milestones : []),
            legacy?.targetFollowers,
            ...DEFAULT_GROWTH_OPERATOR_MILESTONES,
          ]),
        };
        delete migrated.targetFollowers;
        setAppState(GROWTH_OPERATOR_DELEGATION_STATE_KEY, JSON.stringify(migrated));
      }
    }
    const legacyMission = '"mission":"first_1000_main_feed"';
    const currentMission = '"mission":"growth_operator"';
    db.prepare('UPDATE queue_items SET approval_snapshot_json = replace(approval_snapshot_json, ?, ?) WHERE approval_snapshot_json LIKE ?')
      .run(legacyMission, currentMission, `%${legacyMission}%`);
    db.prepare("UPDATE queue_items SET approval_snapshot_json = json_remove(approval_snapshot_json, '$.authority.targetFollowers') WHERE json_type(approval_snapshot_json, '$.authority.targetFollowers') IS NOT NULL").run();
    db.prepare('UPDATE queue_approval_events SET snapshot_json = replace(snapshot_json, ?, ?) WHERE snapshot_json LIKE ?')
      .run(legacyMission, currentMission, `%${legacyMission}%`);
    db.prepare("UPDATE queue_approval_events SET snapshot_json = json_remove(snapshot_json, '$.authority.targetFollowers') WHERE json_type(snapshot_json, '$.authority.targetFollowers') IS NOT NULL").run();
    db.prepare('UPDATE writing_strategy_selections SET guidance_json = replace(guidance_json, ?, ?) WHERE guidance_json LIKE ?')
      .run(legacyMission, currentMission, `%${legacyMission}%`);
    db.prepare('DELETE FROM app_state WHERE key = ?').run(LEGACY_FIRST_1000_MAIN_FEED_MISSION_GRANT_STATE_KEY);
    setAppState(GROWTH_OPERATOR_DELEGATION_MIGRATION_KEY, '1');
  });
}

function saveGrowthOperatorDelegation(grant) {
  setAppState(GROWTH_OPERATOR_DELEGATION_STATE_KEY, JSON.stringify(grant));
  return getGrowthOperatorDelegation();
}

export function getGrowthOperatorDelegation() {
  migrateLegacyGrowthOperatorDelegation();
  const stored = json(getAppState(GROWTH_OPERATOR_DELEGATION_STATE_KEY, null), {});
  const grant = { ...defaultGrowthOperatorDelegation(), ...(stored || {}) };
  grant.revision = Number.isInteger(Number(grant.revision)) ? Number(grant.revision) : 0;
  grant.milestones = normalizeGrowthOperatorMilestones(grant.milestones);
  return grant;
}

export function requireGrowthOperatorDelegation({ actor = 'agent', requireLive = true } = {}) {
  if (actor === 'human') return { actor, delegated: false, grant: getGrowthOperatorDelegation() };
  if (actor !== 'agent') throw new DomainValidationError(`Unsupported Growth Operator actor: ${actor || 'missing'}.`);
  const grant = getGrowthOperatorDelegation();
  if (grant.state !== 'running') throw new DomainValidationError(`Growth Operator delegation is ${grant.state}; agent mutation authority is unavailable.`);
  if (requireLive && grant.mode !== 'live') throw new DomainValidationError(`Growth Operator delegation is ${grant.mode}; live agent mutation authority is unavailable.`);
  return { actor, delegated: true, grant };
}

export function configureGrowthOperatorDelegation(input = {}, { actor = 'human' } = {}) {
  if (actor !== 'human') throw new DomainValidationError('Growth Operator delegation configuration belongs to the owner.');
  const current = getGrowthOperatorDelegation();
  const mode = input.mode === undefined ? current.mode : String(input.mode);
  const milestones = input.milestones === undefined ? current.milestones : normalizeGrowthOperatorMilestones(input.milestones);
  if (!GROWTH_OPERATOR_DELEGATION_MODES.has(mode)) throw new DomainValidationError(`Unsupported Growth Operator delegation mode: ${mode}.`);
  if (mode === current.mode && JSON.stringify(milestones) === JSON.stringify(current.milestones)) return current;
  return saveGrowthOperatorDelegation({
    ...current,
    mode,
    milestones,
    revision: current.revision + 1,
    updatedAt: Date.now(),
  });
}

function transitionGrowthOperatorDelegation(action, { actor = 'human' } = {}) {
  if (['start', 'pause', 'stop', 'complete'].includes(action) && actor !== 'human') {
    throw new DomainValidationError(`Growth Operator delegation ${action} belongs to the owner; the agent cannot grant, revoke, restore, or terminate its own authority.`);
  }
  const current = getGrowthOperatorDelegation();
  const nextState = action === 'start' ? 'running' : action === 'pause' ? 'paused' : action === 'stop' ? 'stopped' : action === 'complete' ? 'completed' : '';
  if (!GROWTH_OPERATOR_DELEGATION_STATES.has(nextState)) throw new DomainValidationError(`Unsupported Growth Operator delegation transition: ${action}.`);
  if (current.state === nextState) return current;
  if (action === 'pause' && current.state !== 'running') throw new DomainValidationError('Only a running Growth Operator delegation can be paused.');
  const now = Date.now();
  return saveGrowthOperatorDelegation({
    ...current,
    state: nextState,
    revision: current.revision + 1,
    updatedAt: now,
    ...(action === 'start' ? {
      startedAt: ['stopped', 'completed'].includes(current.state) || current.startedAt == null ? now : current.startedAt,
      startedBy: ['stopped', 'completed'].includes(current.state) || current.startedBy == null ? actor : current.startedBy,
      pausedAt: null,
      stoppedAt: null,
      completedAt: null,
      completedBy: null,
    } : {}),
    ...(action === 'pause' ? { pausedAt: now } : {}),
    ...(action === 'stop' ? { stoppedAt: now, pausedAt: null } : {}),
    ...(action === 'complete' ? { completedAt: now, completedBy: actor, pausedAt: null } : {}),
  });
}

export function startGrowthOperatorDelegation(options = {}) {
  return transitionGrowthOperatorDelegation('start', options);
}

export function pauseGrowthOperatorDelegation(options = {}) {
  return transitionGrowthOperatorDelegation('pause', options);
}

export function stopGrowthOperatorDelegation(options = {}) {
  return transitionGrowthOperatorDelegation('stop', options);
}

export function completeGrowthOperatorDelegation(options = {}) {
  return transitionGrowthOperatorDelegation('complete', options);
}

export function getAutonomousReplyRuntimeState() {
  return json(getAppState(AUTONOMOUS_REPLY_RUNTIME_STATE_KEY, null), null);
}

export function saveAutonomousReplyRuntimeState(runtime) {
  setAppState(AUTONOMOUS_REPLY_RUNTIME_STATE_KEY, JSON.stringify(runtime || {}));
  return getAutonomousReplyRuntimeState();
}

export function listRecentOurConversationPosts({ limit = 100 } = {}) {
  const bounded = Math.max(1, Math.min(500, Number(limit || 100)));
  const actions = db.prepare(`SELECT a.output_tweet_id AS tweet_id, a.candidate_key, a.action AS kind,
      a.created_at AS occurred_at, q.target_tweet_id AS source_tweet_id
    FROM candidate_actions a LEFT JOIN queue_items q ON q.candidate_key = a.candidate_key
    WHERE a.output_tweet_id IS NOT NULL AND a.action IN ('direct', 'quote', 'reply')
    ORDER BY a.created_at DESC LIMIT ?`).all(bounded);
  const drafts = db.prepare(`SELECT d.published_tweet_id AS tweet_id, d.candidate_key,
      CASE WHEN q.pipeline = 'reply' THEN 'reply' WHEN q.pipeline = 'quote' THEN 'quote' ELSE 'direct' END AS kind,
      d.updated_at AS occurred_at, q.target_tweet_id AS source_tweet_id
    FROM drafts d LEFT JOIN queue_items q ON q.candidate_key = d.candidate_key
    WHERE d.published_tweet_id IS NOT NULL
    ORDER BY d.updated_at DESC LIMIT ?`).all(bounded);
  const events = db.prepare(`SELECT our_tweet_id AS tweet_id, candidate_key,
      CASE WHEN event_type = 'our_reply' THEN 'reply' ELSE 'quote' END AS kind,
      occurred_at, source_tweet_id
    FROM relationship_events
    WHERE our_tweet_id IS NOT NULL AND event_type IN ('our_reply', 'our_quote')
    ORDER BY occurred_at DESC LIMIT ?`).all(bounded);

  const seen = new Set();
  return [...actions, ...drafts, ...events]
    .filter((row) => row.tweet_id)
    .sort((left, right) => Number(right.occurred_at || 0) - Number(left.occurred_at || 0))
    .filter((row) => {
      const tweetId = String(row.tweet_id);
      if (seen.has(tweetId)) return false;
      seen.add(tweetId);
      return true;
    })
    .slice(0, bounded)
    .map((row) => ({
      tweetId: String(row.tweet_id),
      candidateKey: row.candidate_key || '',
      kind: row.kind || 'direct',
      sourceTweetId: row.source_tweet_id ? String(row.source_tweet_id) : '',
      occurredAt: Number(row.occurred_at || 0),
    }));
}

export function countQueueItems({ status, lane } = {}) {
  const where = [];
  const params = [];
  if (status) { where.push('status = ?'); params.push(status); }
  if (lane) { where.push('lane = ?'); params.push(lane); }
  return Number(db.prepare(`SELECT COUNT(*) AS count FROM queue_items${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`).get(...params).count || 0);
}

function optionalMetric(metrics, ...names) {
  if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics)) return null;
  for (const name of names) {
    if (!Object.hasOwn(metrics, name)) continue;
    const value = metrics[name];
    if (value == null || value === '') continue;
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

function perThousand(numerator, denominator) {
  return numerator == null || denominator == null || denominator <= 0
    ? null
    : Math.round((numerator / denominator) * 1_000 * 10) / 10;
}

function latestSourceObservationForCandidate(key) {
  const row = db.prepare(`SELECT * FROM source_observations
    WHERE candidate_key = ? ORDER BY observed_at DESC, id DESC LIMIT 1`).get(key);
  return decodeSourceObservation(row);
}

function candidateActionSourceContext(key, action, sourceContext, actionAt) {
  const candidate = getCandidate(key);
  if (!candidate) throw new DomainValidationError(`Candidate not found: ${key}`);
  const supplied = sourceContext && typeof sourceContext === 'object' && !Array.isArray(sourceContext) ? sourceContext : null;
  const latestObservation = latestSourceObservationForCandidate(key);
  const sourceKinds = Array.isArray(supplied?.sourceKinds)
    ? [...new Set(supplied.sourceKinds.map((value) => String(value || '').trim()).filter(Boolean))]
    : latestObservation?.snapshotKind ? [latestObservation.snapshotKind] : [];
  const momentumKind = sourceKinds.includes('x_momentum') ? 'x_momentum' : sourceKinds[0] || null;
  const momentum = momentumKind && SOURCE_SNAPSHOT_KIND_SET.has(momentumKind)
    ? getSourceMomentum(key, momentumKind)
    : null;
  const explicitObservedAt = Number(supplied?.observedAt);
  const observedAt = Number.isFinite(explicitObservedAt) && explicitObservedAt > 0
    ? explicitObservedAt
    : latestObservation?.observedAt || actionAt;
  const explicitSourceTimestamp = Number(supplied?.sourceTimestamp);
  const sourceTimestamp = Number.isFinite(explicitSourceTimestamp) && explicitSourceTimestamp > 0
    ? explicitSourceTimestamp
    : Number(candidate.timestamp || 0) || null;
  const metrics = supplied && Object.hasOwn(supplied, 'metrics') ? supplied.metrics : candidate.metrics;
  const views = optionalMetric(metrics, 'views');
  const likes = optionalMetric(metrics, 'likes');
  const reposts = optionalMetric(metrics, 'reposts', 'retweets');
  const replies = optionalMetric(metrics, 'replies');
  const bookmarks = optionalMetric(metrics, 'bookmarks');
  const style = extractViralStyleFeatures({ text: candidate.text || '' });
  return {
    actionAt,
    observedAt,
    sourceTimestamp,
    sourceAgeHours: sourceTimestamp == null ? null : Math.round(Math.max(0, (actionAt - sourceTimestamp) / 3_600_000) * 10) / 10,
    route: action,
    sourceKinds,
    source: {
      key: candidate.key,
      type: candidate.source,
      author: candidate.title || '',
      url: candidate.url || '',
    },
    metrics: { views, likes, reposts, replies, bookmarks },
    density: {
      repliesPerThousandViews: perThousand(replies, views),
      bookmarksPerThousandViews: perThousand(bookmarks, views),
    },
    momentum: {
      viralScore: candidate.viral?.score ?? null,
      viralTier: candidate.viral?.tier ?? null,
      viewsPerHour: candidate.viral?.viewsPerHour ?? null,
      engagementsPerHour: candidate.viral?.engagementsPerHour ?? null,
      observedViewsPerHour: momentum?.deltas?.views?.perHour == null ? null : Number(momentum.deltas.views.perHour),
      observationIntervalHours: momentum?.intervalHours ?? null,
    },
    sourceStyle: {
      hookLabels: style.hookLabels,
      styleLabels: style.styleLabels,
      wordCount: style.wordCount,
      sentenceCount: style.sentenceCount,
      paragraphCount: style.paragraphCount,
      firstLineChars: style.firstLineChars,
      numberCount: style.numberCount,
      hashtagCount: style.hashtagCount,
    },
    publicationVerification: supplied?.publicationVerification || null,
  };
}

function decodeCandidateAction(row) {
  if (!row) return null;
  const outputTweetId = row.output_tweet_id ? String(row.output_tweet_id) : null;
  const latestPostMetrics = outputTweetId
    ? db.prepare('SELECT * FROM post_metrics WHERE tweet_id = ? ORDER BY captured_at DESC LIMIT 1').get(outputTweetId) || null
    : null;
  const latestAnalyticsMetrics = outputTweetId
    ? db.prepare("SELECT * FROM post_metrics WHERE tweet_id = ? AND metric_source = 'account_analytics' ORDER BY captured_at DESC LIMIT 1").get(outputTweetId) || null
    : null;
  const queueItem = getQueueItemByCandidate(row.candidate_key);
  const queueMatchesOutput = queueItem && (!outputTweetId || String(queueItem.outputTweetId || '') === outputTweetId);
  return {
    ...row,
    sourceContext: json(row.source_context_json, null),
    outcome: {
      outputTweetId,
      outputUrl: row.output_url || null,
      latestPostMetrics,
      latestAnalyticsMetrics,
      queue: queueMatchesOutput ? {
        id: queueItem.id,
        pipeline: queueItem.pipeline,
        status: queueItem.status,
        publishedAt: queueItem.publishedAt,
        outputTweetId: queueItem.outputTweetId,
        outputUrl: queueItem.outputUrl,
      } : null,
      publicationMeasurements: queueMatchesOutput ? getPublicationMeasurements(queueItem.id) : [],
    },
  };
}

export function recordCandidateAction({
  candidateKey: key,
  action,
  outputTweetId = null,
  outputUrl = null,
  commentary = '',
  sourceContext = null,
  createdAt = Date.now(),
}) {
  if (!key || !action) throw new DomainValidationError('candidateKey and action are required.');
  if (!getCandidate(key)) throw new DomainValidationError(`Candidate not found: ${key}`);
  const existing = db.prepare('SELECT * FROM candidate_actions WHERE candidate_key = ? AND action = ?').get(key, action);
  const nextTweetId = outputTweetId == null || outputTweetId === '' ? null : String(outputTweetId);
  const nextUrl = outputUrl == null || outputUrl === '' ? null : String(outputUrl);
  if (action !== 'repost' && !nextTweetId && !nextUrl && !existing?.output_tweet_id && !existing?.output_url) {
    throw new DomainValidationError(`Successful ${action} recording requires the confirmed live output tweet ID or URL.`);
  }
  if (existing?.output_tweet_id && nextTweetId && String(existing.output_tweet_id) !== nextTweetId) {
    throw new DomainValidationError(`Candidate action ${key} / ${action} is already recorded with a different output tweet ID.`);
  }
  if (!existing?.output_tweet_id && existing?.output_url && nextUrl && String(existing.output_url) !== nextUrl) {
    throw new DomainValidationError(`Candidate action ${key} / ${action} is already recorded with a different output URL.`);
  }
  const timestamp = Number(existing?.created_at || createdAt);
  if (!Number.isFinite(timestamp) || timestamp <= 0) throw new DomainValidationError('Candidate action createdAt must be a positive timestamp.');
  const shouldCaptureContext = !existing || sourceContext != null;
  const sourceContextJson = shouldCaptureContext
    ? JSON.stringify(candidateActionSourceContext(key, action, sourceContext, timestamp))
    : null;
  db.prepare(`INSERT INTO candidate_actions(
      candidate_key, action, output_tweet_id, output_url, commentary, source_context_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(candidate_key, action) DO UPDATE SET
      output_tweet_id = COALESCE(candidate_actions.output_tweet_id, excluded.output_tweet_id),
      output_url = COALESCE(candidate_actions.output_url, excluded.output_url),
      commentary = CASE WHEN TRIM(COALESCE(excluded.commentary, '')) <> '' THEN excluded.commentary ELSE candidate_actions.commentary END,
      source_context_json = COALESCE(candidate_actions.source_context_json, excluded.source_context_json)`).run(
    key, action, nextTweetId, nextUrl, commentary, sourceContextJson, timestamp,
  );
  return decodeCandidateAction(db.prepare('SELECT * FROM candidate_actions WHERE candidate_key = ? AND action = ?').get(key, action));
}

export function listCandidateActions(key) {
  if (!key || typeof key !== 'string' || !key.trim()) return [];
  return db.prepare('SELECT * FROM candidate_actions WHERE candidate_key = ? ORDER BY created_at DESC').all(key).map(decodeCandidateAction);
}

export function hasCandidateAction(key, action = null) {
  if (!key || typeof key !== 'string' || !key.trim()) return false;
  const row = action
    ? db.prepare('SELECT 1 AS found FROM candidate_actions WHERE candidate_key = ? AND action = ?').get(key, action)
    : db.prepare('SELECT 1 AS found FROM candidate_actions WHERE candidate_key = ? LIMIT 1').get(key);
  return Boolean(row);
}

function decodeCandidateDisposition(row, now = Date.now()) {
  if (!row) return null;
  const expiresAt = row.expires_at == null ? null : Number(row.expires_at);
  const state = String(row.state || '');
  return {
    candidateKey: row.candidate_key,
    state,
    reason: row.reason || '',
    expiresAt,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    active: ['skip', 'defer'].includes(state) && (expiresAt == null || expiresAt > now),
  };
}

export function getCandidateDisposition(key, { now = Date.now() } = {}) {
  if (!key || typeof key !== 'string' || !key.trim()) return null;
  return decodeCandidateDisposition(
    db.prepare('SELECT * FROM candidate_dispositions WHERE candidate_key = ?').get(key),
    Number(now),
  );
}

export function recordCandidateDisposition({ candidateKey: key, state, reason = '', expiresAt = null }) {
  if (!key) throw new DomainValidationError('candidateKey is required.');
  if (!getCandidate(key)) throw new DomainValidationError(`Candidate not found: ${key}`);
  const normalizedState = String(state || '').trim().toLowerCase() === 'clear'
    ? 'cleared'
    : String(state || '').trim().toLowerCase();
  if (!['skip', 'defer', 'cleared'].includes(normalizedState)) throw new DomainValidationError(`Invalid candidate disposition: ${state || 'missing'}`);
  const normalizedReason = String(reason || '').trim();
  if (normalizedState !== 'cleared' && !normalizedReason) throw new DomainValidationError('Candidate skip/defer requires a reason.');
  const normalizedExpiresAt = expiresAt == null || expiresAt === '' ? null : Number(expiresAt);
  if (normalizedExpiresAt != null && (!Number.isFinite(normalizedExpiresAt) || normalizedExpiresAt <= 0)) {
    throw new DomainValidationError('Candidate disposition expiresAt must be a positive timestamp when supplied.');
  }
  const now = Date.now();
  db.prepare(`INSERT INTO candidate_dispositions(candidate_key, state, reason, expires_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(candidate_key) DO UPDATE SET
      state = excluded.state,
      reason = CASE WHEN TRIM(excluded.reason) <> '' THEN excluded.reason ELSE candidate_dispositions.reason END,
      expires_at = excluded.expires_at,
      updated_at = excluded.updated_at`).run(
    key, normalizedState, normalizedReason, normalizedState === 'cleared' ? null : normalizedExpiresAt, now, now,
  );
  return getCandidateDisposition(key, { now });
}

export function getPreferenceProfile() {
  const rows = db.prepare('SELECT niche_tags, matched_keywords FROM candidates WHERE saved = 1').all();
  const tags = {};
  const keywords = {};
  for (const row of rows) {
    for (const tag of json(row.niche_tags, [])) tags[tag] = (tags[tag] || 0) + 1;
    for (const keyword of json(row.matched_keywords, [])) keywords[keyword] = (keywords[keyword] || 0) + 1;
  }
  return { savedCount: rows.length, tags, keywords };
}

export function replaceAudienceSnapshot({
  followers = [],
  following = [],
  observedAt = Date.now(),
  followersComplete = false,
  followingComplete = false,
} = {}) {
  ensureAudienceClassification();
  const now = Number(observedAt);
  if (!Number.isFinite(now) || now <= 0) throw new DomainValidationError('Audience snapshot observedAt must be a positive timestamp.');
  const merged = new Map();
  for (const profile of followers) merged.set(profile.username, { ...profile, followsYou: true, youFollow: false });
  for (const profile of following) {
    const existing = merged.get(profile.username) || {};
    merged.set(profile.username, { ...existing, ...profile, followsYou: Boolean(existing.followsYou), youFollow: true });
  }

  db.exec('BEGIN');
  try {
    if (followersComplete) db.prepare('UPDATE audience_profiles SET follows_you = 0').run();
    if (followingComplete) db.prepare('UPDATE audience_profiles SET you_follow = 0').run();
    const upsert = db.prepare(`INSERT INTO audience_profiles(
      username, display_name, bio, follows_you, you_follow, relevance_score, niche_tags, matched_keywords, first_seen_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(username) DO UPDATE SET
      display_name = excluded.display_name,
      bio = excluded.bio,
      follows_you = ${followersComplete ? 'excluded.follows_you' : 'MAX(audience_profiles.follows_you, excluded.follows_you)'},
      you_follow = ${followingComplete ? 'excluded.you_follow' : 'MAX(audience_profiles.you_follow, excluded.you_follow)'},
      relevance_score = excluded.relevance_score,
      niche_tags = excluded.niche_tags,
      matched_keywords = excluded.matched_keywords,
      last_seen_at = excluded.last_seen_at`);
    for (const profile of merged.values()) {
      if (!profile.username) continue;
      upsert.run(
        profile.username,
        profile.displayName || '',
        profile.bio || '',
        profile.followsYou ? 1 : 0,
        profile.youFollow ? 1 : 0,
        Number(classifyAudienceProfile(profile).relevanceScore || 0),
        JSON.stringify(classifyAudienceProfile(profile).nicheTags || []),
        JSON.stringify(classifyAudienceProfile(profile).matchedKeywords || []),
        now,
        now,
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return getAudienceSummary();
}

function ensureAudienceClassification() {
  return runStoreTransaction(() => {
    const stored = getAppState(NICHE_PROFILE_STATE_KEY, null);
    const profile = stored ? json(stored, {}).profile || json(stored, {}) : getDefaultNicheProfile();
    const fingerprint = hashCanonical({ profile, classifierVersion: CANDIDATE_CLASSIFIER_VERSION });
    if (hashCanonical(getActiveNicheProfile()) !== hashCanonical(profile)) setActiveNicheProfile(profile);
    // Persisted scores share the current Growth Focus; only a focus/classifier change scans the audience.
    if (getAppState('audience_classification_fingerprint', '') === fingerprint) return;
    setActiveNicheProfile(profile);
    const update = db.prepare('UPDATE audience_profiles SET relevance_score = ?, niche_tags = ?, matched_keywords = ? WHERE username = ?');
    for (const row of db.prepare('SELECT username, display_name, bio FROM audience_profiles').iterate()) {
      const classified = classifyAudienceProfile({ username: row.username, displayName: row.display_name, bio: row.bio });
      update.run(classified.relevanceScore, JSON.stringify(classified.nicheTags || []), JSON.stringify(classified.matchedKeywords || []), row.username);
    }
    setAppState('audience_classification_fingerprint', fingerprint);
  });
}

function decodeAudience(row) {
  if (!row) return null;
  // Detailed fit reasons are classified only for rows selected by SQL.
  const classification = classifyAudienceProfile({
    username: row.username,
    displayName: row.display_name,
    bio: row.bio,
  });
  return {
    ...classification,
    followsYou: Boolean(row.follows_you),
    youFollow: Boolean(row.you_follow),
    firstSeenAt: Number(row.first_seen_at || row.last_seen_at || 0),
    lastSeenAt: Number(row.last_seen_at || 0),
  };
}

export function getAudienceProfile(username) {
  ensureAudienceClassification();
  return decodeAudience(db.prepare('SELECT * FROM audience_profiles WHERE username = ? COLLATE NOCASE').get(String(username || '').replace(/^@/, '').toLowerCase()));
}

export function setAudienceFollowState(username, { youFollow } = {}) {
  const normalized = String(username || '').replace(/^@/, '').trim().toLowerCase();
  if (!normalized) throw new DomainValidationError('Audience username is required.');
  if (typeof youFollow !== 'boolean') throw new DomainValidationError('Audience youFollow state must be boolean.');
  const result = db.prepare('UPDATE audience_profiles SET you_follow = ?, last_seen_at = ? WHERE username = ? COLLATE NOCASE')
    .run(youFollow ? 1 : 0, Date.now(), normalized);
  if (!result.changes) throw new DomainValidationError(`Audience profile not found: @${normalized}`);
  return getAudienceProfile(normalized);
}

export function listAudienceProfiles({ followsYou, youFollow, minScore = 0, limit = 100 } = {}) {
  ensureAudienceClassification();
  const score = Number(minScore), count = Number(limit);
  if (!Number.isFinite(score) || !Number.isSafeInteger(count) || count < 1) throw new DomainValidationError('Invalid audience query bounds.');
  const where = ['relevance_score >= ?'];
  const params = [score];
  if (followsYou != null) { where.push('follows_you = ?'); params.push(followsYou ? 1 : 0); }
  if (youFollow != null) { where.push('you_follow = ?'); params.push(youFollow ? 1 : 0); }
  return db.prepare(`SELECT * FROM audience_profiles WHERE ${where.join(' AND ')}
    ORDER BY relevance_score DESC, last_seen_at DESC, username ASC LIMIT ?`).all(...params, count).map(decodeAudience);
}

export function getAudienceSummary() {
  ensureAudienceClassification();
  const row = db.prepare(`SELECT
    COALESCE(SUM(follows_you = 1), 0) AS followers,
    COALESCE(SUM(you_follow = 1), 0) AS following,
    COALESCE(SUM(follows_you = 1 AND you_follow = 1), 0) AS mutuals,
    COALESCE(SUM(follows_you = 1 AND relevance_score >= 12), 0) AS relevant_followers,
    COALESCE(SUM(you_follow = 1 AND relevance_score >= 12), 0) AS relevant_following,
    COALESCE(SUM(you_follow = 1 AND follows_you = 0 AND relevance_score >= 12), 0) AS target_accounts
    FROM audience_profiles`).get();
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)]));
}

export function getNewFollowerQuality({ since = 0, until = Date.now(), minScore = 12 } = {}) {
  ensureAudienceClassification();
  const from = Number(since || 0);
  const to = Number(until);
  const threshold = Number(minScore);
  if (!Number.isFinite(from) || from < 0 || !Number.isFinite(to) || to < from) throw new DomainValidationError('Invalid new-follower observation window.');
  if (!Number.isFinite(threshold)) throw new DomainValidationError('New-follower minScore must be numeric.');
  const profiles = db.prepare(`SELECT * FROM audience_profiles
    WHERE follows_you = 1 AND first_seen_at > ? AND first_seen_at <= ?
    ORDER BY first_seen_at ASC, username ASC`).all(from, to).map(decodeAudience);
  const nicheAligned = profiles.filter((profile) => profile.relevanceScore >= threshold);
  return {
    since: from,
    until: to,
    newlyObservedFollowers: profiles.length,
    nicheAlignedNewFollowers: nicheAligned.length,
    alignmentRate: profiles.length ? nicheAligned.length / profiles.length : null,
    minRelevanceScore: threshold,
    profiles: profiles.map((profile) => ({ ...profile, nicheAligned: profile.relevanceScore >= threshold })),
    attribution: 'period_association_only',
  };
}

function decodeRelationshipProfile(row) {
  if (!row) return null;
  return {
    username: row.username,
    displayName: row.display_name,
    bio: row.bio,
    classes: json(row.classes_json, []),
    primaryTopics: json(row.primary_topics_json, []),
    matchedKeywords: json(row.matched_keywords_json, []),
    topicFit: Number(row.topic_fit || 0),
    audienceOverlap: Number(row.audience_overlap || 0),
    conversationQuality: Number(row.conversation_quality || 0),
    replyVisibility: Number(row.reply_visibility || 0),
    relationshipPotential: Number(row.relationship_potential || 0),
    reachModifier: Number(row.reach_modifier || 0),
    targetScore: Number(row.target_score || 0),
    relevanceScore: Number(row.relevance_score || 0),
    customerDensity: Number(row.customer_density || 0),
    authorityScore: Number(row.authority_score || 0),
    followsYou: Boolean(row.follows_you),
    youFollow: Boolean(row.you_follow),
    mutual: Boolean(row.mutual),
    relationshipStage: row.relationship_stage,
    meaningfulInteractions: Number(row.meaningful_interactions || 0),
    theirRepliesToUs: Number(row.their_replies_to_us || 0),
    ourRepliesToThem: Number(row.our_replies_to_them || 0),
    ourQuotesOfThem: Number(row.our_quotes_of_them || 0),
    theirQuotesOfUs: Number(row.their_quotes_of_us || 0),
    theirRepostsOfUs: Number(row.their_reposts_of_us || 0),
    firstSeenAt: Number(row.first_seen_at || 0),
    lastSeenAt: Number(row.last_seen_at || 0),
    lastInteractionAt: row.last_interaction_at == null ? null : Number(row.last_interaction_at),
    lastResponseAt: row.last_response_at == null ? null : Number(row.last_response_at),
    lastScoredAt: Number(row.last_scored_at || 0),
    scoreExplanation: json(row.score_explanation_json, {}),
  };
}

function normalizeRelationshipUsername(username) {
  return String(username || '').trim().replace(/^@/, '').toLowerCase();
}

function getStoredRelationshipProfile(username) {
  return decodeRelationshipProfile(
    db.prepare('SELECT * FROM relationship_profiles WHERE username = ?').get(normalizeRelationshipUsername(username)),
  );
}

function relationshipNeedsAudienceRefresh(profile, audience) {
  if (!profile || !audience) return false;
  return Number(profile.relevanceScore || 0) !== Number(audience.relevanceScore || 0)
    || JSON.stringify(profile.primaryTopics || []) !== JSON.stringify(audience.nicheTags || [])
    || JSON.stringify(profile.matchedKeywords || []) !== JSON.stringify(audience.matchedKeywords || [])
    || Boolean(profile.followsYou) !== Boolean(audience.followsYou)
    || Boolean(profile.youFollow) !== Boolean(audience.youFollow);
}

const upsertRelationshipProfileStatement = readOnlyScorecard ? null : db.prepare(`INSERT INTO relationship_profiles(
  username, display_name, bio, classes_json, primary_topics_json, matched_keywords_json,
  topic_fit, audience_overlap, conversation_quality, reply_visibility, relationship_potential,
  reach_modifier, target_score, relevance_score, customer_density, authority_score,
  follows_you, you_follow, mutual, relationship_stage,
  meaningful_interactions, their_replies_to_us, our_replies_to_them, our_quotes_of_them,
  their_quotes_of_us, their_reposts_of_us, first_seen_at, last_seen_at, last_interaction_at,
  last_response_at, last_scored_at, score_explanation_json
) VALUES (
  @username, @displayName, @bio, @classes, @primaryTopics, @matchedKeywords,
  @topicFit, @audienceOverlap, @conversationQuality, @replyVisibility, @relationshipPotential,
  @reachModifier, @targetScore, @relevanceScore, @customerDensity, @authorityScore,
  @followsYou, @youFollow, @mutual, @relationshipStage,
  @meaningfulInteractions, @theirRepliesToUs, @ourRepliesToThem, @ourQuotesOfThem,
  @theirQuotesOfUs, @theirRepostsOfUs, @firstSeenAt, @lastSeenAt, @lastInteractionAt,
  @lastResponseAt, @lastScoredAt, @scoreExplanation
)
ON CONFLICT(username) DO UPDATE SET
  display_name = excluded.display_name,
  bio = excluded.bio,
  classes_json = excluded.classes_json,
  primary_topics_json = excluded.primary_topics_json,
  matched_keywords_json = excluded.matched_keywords_json,
  topic_fit = excluded.topic_fit,
  audience_overlap = excluded.audience_overlap,
  conversation_quality = excluded.conversation_quality,
  reply_visibility = excluded.reply_visibility,
  relationship_potential = excluded.relationship_potential,
  reach_modifier = excluded.reach_modifier,
  target_score = excluded.target_score,
  relevance_score = excluded.relevance_score,
  customer_density = excluded.customer_density,
  authority_score = excluded.authority_score,
  follows_you = excluded.follows_you,
  you_follow = excluded.you_follow,
  mutual = excluded.mutual,
  relationship_stage = excluded.relationship_stage,
  meaningful_interactions = excluded.meaningful_interactions,
  their_replies_to_us = excluded.their_replies_to_us,
  our_replies_to_them = excluded.our_replies_to_them,
  our_quotes_of_them = excluded.our_quotes_of_them,
  their_quotes_of_us = excluded.their_quotes_of_us,
  their_reposts_of_us = excluded.their_reposts_of_us,
  last_seen_at = MAX(relationship_profiles.last_seen_at, excluded.last_seen_at),
  last_interaction_at = COALESCE(excluded.last_interaction_at, relationship_profiles.last_interaction_at),
  last_response_at = COALESCE(excluded.last_response_at, relationship_profiles.last_response_at),
  last_scored_at = excluded.last_scored_at,
  score_explanation_json = excluded.score_explanation_json`);

export function getRelationshipProfile(username) {
  const stored = getStoredRelationshipProfile(username);
  if (!stored) return null;
  const audience = getAudienceProfile(stored.username);
  return relationshipNeedsAudienceRefresh(stored, audience)
    ? refreshRelationshipFromAudience(audience)
    : stored;
}

export function listRelationshipProfiles({ className, stage, minTargetScore = 0, limit = 100 } = {}) {
  if (className && !TARGET_CLASSES.includes(className)) throw new DomainValidationError(`Invalid relationship class: ${className}`);
  if (stage && !RELATIONSHIP_STAGES.includes(stage)) throw new DomainValidationError(`Invalid relationship stage: ${stage}`);
  const minScore = Number(minTargetScore || 0);
  const maxRows = Math.max(1, Math.min(1000, Number(limit || 100)));
  return db.prepare('SELECT username FROM relationship_profiles').all()
    .map((row) => getRelationshipProfile(row.username))
    .filter(Boolean)
    .filter((profile) => profile.targetScore >= minScore)
    .filter((profile) => !className || profile.classes.includes(className))
    .filter((profile) => !stage || profile.relationshipStage === stage)
    .sort((left, right) => right.targetScore - left.targetScore || right.lastScoredAt - left.lastScoredAt)
    .slice(0, maxRows);
}

export function readRelationshipProfiles({ limit = 100 } = {}) {
  return db.prepare(`SELECT * FROM relationship_profiles
    ORDER BY target_score DESC, last_scored_at DESC, username LIMIT ?`)
    .all(Math.max(1, Math.min(10_000, Number(limit || 100)))).map(decodeRelationshipProfile);
}

export function getRelationshipSummary() {
  const profiles = db.prepare('SELECT username FROM relationship_profiles').all()
    .map((row) => getRelationshipProfile(row.username))
    .filter(Boolean);
  const stages = Object.fromEntries(RELATIONSHIP_STAGES.map((stage) => [stage, 0]));
  for (const profile of profiles) stages[profile.relationshipStage] += 1;
  const classes = Object.fromEntries(TARGET_CLASSES.map((className) => [className, 0]));
  for (const profile of profiles) {
    for (const className of profile.classes) classes[className] += 1;
  }
  return {
    total: profiles.length,
    stages,
    classes,
  };
}

export function upsertRelationshipProfile(profile) {
  const username = normalizeRelationshipUsername(profile?.username);
  if (!username) throw new DomainValidationError('relationship profile username is required.');
  const now = Date.now();
  const classes = [...new Set((profile.classes || []).filter((value) => TARGET_CLASSES.includes(value)))];
  const stage = RELATIONSHIP_STAGES.includes(profile.relationshipStage) ? profile.relationshipStage : 'observed';
  const firstSeenAt = Number(profile.firstSeenAt || profile.lastSeenAt || now);
  upsertRelationshipProfileStatement.run({
    username,
    displayName: profile.displayName || username,
    bio: profile.bio || '',
    classes: JSON.stringify(classes),
    primaryTopics: JSON.stringify(profile.primaryTopics || []),
    matchedKeywords: JSON.stringify(profile.matchedKeywords || []),
    topicFit: Number(profile.topicFit ?? 0),
    audienceOverlap: Number(profile.audienceOverlap ?? 0),
    conversationQuality: Number(profile.conversationQuality ?? 0),
    replyVisibility: Number(profile.replyVisibility ?? 0),
    relationshipPotential: Number(profile.relationshipPotential ?? 0),
    reachModifier: Number(profile.reachModifier ?? 0),
    targetScore: Number(profile.targetScore ?? 0),
    relevanceScore: Number(profile.relevanceScore ?? 0),
    customerDensity: Number(profile.customerDensity ?? 0),
    authorityScore: Number(profile.authorityScore ?? 0),
    followsYou: profile.followsYou ? 1 : 0,
    youFollow: profile.youFollow ? 1 : 0,
    mutual: profile.mutual ? 1 : 0,
    relationshipStage: stage,
    meaningfulInteractions: Number(profile.meaningfulInteractions || 0),
    theirRepliesToUs: Number(profile.theirRepliesToUs || 0),
    ourRepliesToThem: Number(profile.ourRepliesToThem || 0),
    ourQuotesOfThem: Number(profile.ourQuotesOfThem || 0),
    theirQuotesOfUs: Number(profile.theirQuotesOfUs || 0),
    theirRepostsOfUs: Number(profile.theirRepostsOfUs || 0),
    firstSeenAt,
    lastSeenAt: Number(profile.lastSeenAt || firstSeenAt),
    lastInteractionAt: profile.lastInteractionAt ?? null,
    lastResponseAt: profile.lastResponseAt ?? null,
    lastScoredAt: Number(profile.lastScoredAt || now),
    scoreExplanation: JSON.stringify(profile.scoreExplanation || {}),
  });
  return getRelationshipProfile(username);
}

function decodeRelationshipEvent(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    username: row.username,
    eventType: row.event_type,
    candidateKey: row.candidate_key,
    sourceTweetId: row.source_tweet_id,
    ourTweetId: row.our_tweet_id,
    topic: row.topic,
    occurredAt: Number(row.occurred_at || 0),
    metadata: json(row.metadata_json, {}),
  };
}

function allRelationshipEvents(username) {
  return db.prepare('SELECT * FROM relationship_events WHERE username = ? ORDER BY occurred_at ASC, id ASC')
    .all(normalizeRelationshipUsername(username)).map(decodeRelationshipEvent);
}

export function listRelationshipEvents(username, { until = null, limit = 100 } = {}) {
  const normalized = normalizeRelationshipUsername(username);
  if (!normalized) throw new DomainValidationError('relationship event username is required.');
  const maxRows = Math.max(1, Math.min(until == null ? 1000 : 10_000, Number(limit || 100)));
  const untilClause = until == null ? '' : ' AND occurred_at <= ?';
  const end = until == null ? [] : [until];
  return db.prepare(`SELECT * FROM relationship_events WHERE username = ?${untilClause}
    ORDER BY occurred_at DESC, id DESC LIMIT ?`).all(normalized, ...end, maxRows).map(decodeRelationshipEvent);
}

// Unlike getRelationshipProfile(), this reader never hydrates a profile from
// audience state or writes a refreshed score. Unknown accounts are an ordinary
// discovery state: a confirmed interaction can create their profile later.
export function readRelationshipContext(username, { limit = 20 } = {}) {
  if (typeof username !== 'string') throw new DomainValidationError('relationship-context requires a username string.');
  const normalized = normalizeRelationshipUsername(username);
  if (!/^[a-z0-9_]{1,15}$/.test(normalized)) {
    throw new DomainValidationError('relationship-context username must be a valid X handle (1-15 letters, numbers or underscores).');
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
    throw new DomainValidationError('relationship-context limit must be an integer from 1 to 200.');
  }
  const profile = getStoredRelationshipProfile(normalized);
  return {
    username: normalized,
    tracked: profile !== null,
    status: profile ? 'tracked' : 'not_tracked',
    profile,
    events: profile ? listRelationshipEvents(normalized, { limit }) : [],
  };
}

export function applyRelationshipEvent(username) {
  const normalized = normalizeRelationshipUsername(username);
  if (!normalized) throw new DomainValidationError('relationship event username is required.');
  const events = allRelationshipEvents(normalized);
  if (!events.length) return getRelationshipProfile(normalized);
  const current = getRelationshipProfile(normalized) || {
    username: normalized,
    displayName: normalized,
    firstSeenAt: events[0].occurredAt,
    lastSeenAt: events[0].occurredAt,
  };
  const audience = getAudienceProfile(normalized);
  const input = audience ? {
    ...current,
    followsYou: audience.followsYou,
    youFollow: audience.youFollow,
    lastSeenAt: Math.max(Number(current.lastSeenAt || 0), Number(audience.lastSeenAt || 0)),
  } : current;
  return upsertRelationshipProfile(refreshRelationshipProfile(input, {
    events,
    authoritativeFollowState: Boolean(audience),
    learnedRules: listAcceptedLearnedRules({ limit: 500 }),
  }));
}

export function refreshRelationshipFromAudience(audienceProfile) {
  const username = normalizeRelationshipUsername(audienceProfile?.username);
  if (!username) throw new DomainValidationError('audience relationship username is required.');
  const current = getStoredRelationshipProfile(username) || {};
  const events = allRelationshipEvents(username);
  const input = {
    ...current,
    username,
    displayName: audienceProfile.displayName || current.displayName || username,
    bio: audienceProfile.bio ?? current.bio ?? '',
    primaryTopics: audienceProfile.nicheTags || [],
    matchedKeywords: audienceProfile.matchedKeywords || [],
    relevanceScore: Number(audienceProfile.relevanceScore || 0),
    followsYou: Boolean(audienceProfile.followsYou),
    youFollow: Boolean(audienceProfile.youFollow),
    firstSeenAt: Number(audienceProfile.firstSeenAt || current.firstSeenAt || audienceProfile.lastSeenAt || Date.now()),
    lastSeenAt: Number(audienceProfile.lastSeenAt || current.lastSeenAt || Date.now()),
  };
  return upsertRelationshipProfile(refreshRelationshipProfile(input, {
    events,
    authoritativeFollowState: true,
    learnedRules: listAcceptedLearnedRules({ limit: 500 }),
  }));
}

export function invalidateRelationshipReply({ candidateKey, ourTweetId, reason, actualParentTweetId = null, actualParentUsername = null, observedAt = Date.now() } = {}) {
  const key = String(candidateKey || '').trim();
  const tweetId = String(ourTweetId || '').trim();
  const explanation = String(reason || '').trim();
  const timestamp = Number(observedAt);
  if (!key || !tweetId || !explanation || !Number.isFinite(timestamp)) {
    throw new DomainValidationError('Relationship reply invalidation requires candidateKey, ourTweetId, reason, and numeric observedAt.');
  }
  const rows = db.prepare(`SELECT * FROM relationship_events
    WHERE event_type = 'our_reply' AND candidate_key = ? AND our_tweet_id = ?
    ORDER BY id ASC`).all(key, tweetId);
  if (!rows.length) return [];

  db.exec('BEGIN');
  try {
    const usernames = new Set();
    for (const row of rows) {
      const currentMetadata = json(row.metadata_json, {});
      const nextMetadata = {
        ...currentMetadata,
        meaningful: false,
        invalidated: true,
        invalidatedAt: timestamp,
        invalidationReason: explanation,
        actualParentTweetId: actualParentTweetId == null ? null : String(actualParentTweetId),
        actualParentUsername: actualParentUsername == null ? null : normalizeRelationshipUsername(actualParentUsername),
      };
      db.prepare('UPDATE relationship_events SET metadata_json = ? WHERE id = ?').run(JSON.stringify(nextMetadata), Number(row.id));
      usernames.add(row.username);
    }
    for (const username of usernames) applyRelationshipEvent(username);
    db.exec('COMMIT');
    return rows.map((row) => decodeRelationshipEvent(db.prepare('SELECT * FROM relationship_events WHERE id = ?').get(Number(row.id))));
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function recordRelationshipEvent(event) {
  const username = normalizeRelationshipUsername(event?.username);
  const type = String(event?.eventType || event?.event_type || '');
  if (!username) throw new DomainValidationError('relationship event username is required.');
  if (!RELATIONSHIP_EVENT_TYPES.includes(type)) throw new DomainValidationError(`Invalid relationship event type: ${type}`);
  const occurredAt = Number(event?.occurredAt || event?.occurred_at || Date.now());
  db.exec('BEGIN');
  try {
    const inserted = db.prepare(`INSERT INTO relationship_events(
      username, event_type, candidate_key, source_tweet_id, our_tweet_id, topic, occurred_at, metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      username,
      type,
      event?.candidateKey ?? event?.candidate_key ?? null,
      event?.sourceTweetId ?? event?.source_tweet_id ?? null,
      event?.ourTweetId ?? event?.our_tweet_id ?? null,
      event?.topic || null,
      occurredAt,
      JSON.stringify(event?.metadata || {}),
    );
    applyRelationshipEvent(username);
    db.exec('COMMIT');
    return decodeRelationshipEvent(db.prepare('SELECT * FROM relationship_events WHERE id = ?').get(Number(inserted.lastInsertRowid)));
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function decodePersonaStanceEvent(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    subject: row.subject,
    position: row.position,
    confidence: row.confidence,
    status: row.status,
    basis: row.basis || '',
    sourceRef: row.source_ref || '',
    provenance: json(row.provenance_json, {}),
    supersedesId: row.supersedes_id == null ? null : Number(row.supersedes_id),
    observedAt: Number(row.observed_at || 0),
    createdAt: Number(row.created_at || 0),
  };
}

export function getPersonaStanceEvent(id) {
  return decodePersonaStanceEvent(db.prepare('SELECT * FROM persona_stance_events WHERE id = ?').get(Number(id)));
}

export function listPersonaStanceEvents({ subject = null, status = null, limit = 200 } = {}) {
  const where = [];
  const params = [];
  if (subject != null && String(subject).trim()) { where.push('subject = ?'); params.push(String(subject).trim()); }
  if (status != null && String(status).trim()) { where.push('status = ?'); params.push(String(status).trim()); }
  params.push(Math.max(1, Math.min(1000, Number(limit || 200))));
  return db.prepare(`SELECT * FROM persona_stance_events ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY observed_at DESC, id DESC LIMIT ?`).all(...params).map(decodePersonaStanceEvent);
}

export function getCurrentPersonaStances({ limit = 500 } = {}) {
  const rows = db.prepare(`SELECT p.* FROM persona_stance_events p
    JOIN (
      SELECT subject, MAX(observed_at * 1000000 + id) AS latest_key
      FROM persona_stance_events
      GROUP BY subject
    ) latest
      ON latest.subject = p.subject
     AND latest.latest_key = p.observed_at * 1000000 + p.id
    ORDER BY p.subject ASC
    LIMIT ?`).all(Math.max(1, Math.min(1000, Number(limit || 500))));
  return rows.map(decodePersonaStanceEvent);
}

export function recordPersonaStanceEvent(input = {}) {
  const subject = String(input.subject || '').trim();
  const position = String(input.position || '').trim();
  const confidence = String(input.confidence || 'medium');
  const status = String(input.status || 'provisional');
  const basis = String(input.basis || '').trim();
  const sourceRef = String(input.sourceRef ?? input.source_ref ?? '').trim();
  const observedAt = Number(input.observedAt ?? input.observed_at ?? Date.now());
  const supersedesId = input.supersedesId ?? input.supersedes_id ?? null;
  const provenance = input.provenance && typeof input.provenance === 'object' && !Array.isArray(input.provenance)
    ? input.provenance
    : {};

  if (!subject) throw new DomainValidationError('Persona stance subject is required.');
  if (!position) throw new DomainValidationError('Persona stance position is required.');
  if (!PERSONA_STANCE_CONFIDENCE_SET.has(confidence)) throw new DomainValidationError(`Unsupported persona stance confidence: ${confidence}.`);
  if (!PERSONA_STANCE_STATUS_SET.has(status)) throw new DomainValidationError(`Unsupported persona stance status: ${status}.`);
  if (!basis) throw new DomainValidationError('Persona stance basis is required.');
  if (!Number.isFinite(observedAt) || observedAt <= 0) throw new DomainValidationError('Persona stance observedAt must be a positive timestamp.');
  if (supersedesId != null && !getPersonaStanceEvent(supersedesId)) throw new DomainValidationError(`Superseded persona stance not found: ${supersedesId}.`);

  const inserted = db.prepare(`INSERT INTO persona_stance_events(
    subject, position, confidence, status, basis, source_ref, provenance_json, supersedes_id, observed_at, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    subject,
    position,
    confidence,
    status,
    basis,
    sourceRef,
    JSON.stringify(provenance),
    supersedesId == null ? null : Number(supersedesId),
    observedAt,
    Date.now(),
  );
  return getPersonaStanceEvent(Number(inserted.lastInsertRowid));
}

function decodeAccountHealthObservation(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    type: row.type,
    severity: row.severity,
    source: row.source,
    sourceRef: row.source_ref || '',
    metadata: json(row.metadata_json, {}),
    observedAt: Number(row.observed_at || 0),
    createdAt: Number(row.created_at || 0),
  };
}

export function recordAccountHealthObservation(observation = {}) {
  const type = String(observation.type || '');
  if (!ACCOUNT_HEALTH_OBSERVATION_TYPES.includes(type)) throw new DomainValidationError(`Unsupported account health observation type: ${type || 'missing'}.`);
  const source = String(observation.source || '').trim();
  if (!source) throw new DomainValidationError('Account health observation source is required.');
  const sourceRef = String(observation.sourceRef ?? observation.source_ref ?? '').trim();
  if (['visibility_label_observed', 'visibility_label_cleared', 'platform_challenge_observed', 'platform_restriction_observed'].includes(type) && !sourceRef) {
    throw new DomainValidationError(`${type} requires sourceRef provenance.`);
  }
  const observedAt = Number(observation.observedAt ?? observation.observed_at ?? Date.now());
  if (!Number.isFinite(observedAt) || observedAt <= 0) throw new DomainValidationError('Account health observation observedAt must be a positive timestamp.');
  const metadata = observation.metadata && typeof observation.metadata === 'object' && !Array.isArray(observation.metadata)
    ? observation.metadata
    : {};
  const inserted = db.prepare(`INSERT INTO account_health_observations(
    type, severity, source, source_ref, metadata_json, observed_at, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    type,
    String(observation.severity || 'info'),
    source,
    sourceRef,
    JSON.stringify(metadata),
    observedAt,
    Date.now(),
  );
  return decodeAccountHealthObservation(db.prepare('SELECT * FROM account_health_observations WHERE id = ?').get(Number(inserted.lastInsertRowid)));
}

export function listAccountHealthObservations({ type, limit = 100 } = {}) {
  if (type && !ACCOUNT_HEALTH_OBSERVATION_TYPES.includes(type)) throw new DomainValidationError(`Unsupported account health observation type: ${type}.`);
  const bounded = Math.max(1, Math.min(1000, Number(limit || 100)));
  const rows = type
    ? db.prepare('SELECT * FROM account_health_observations WHERE type = ? ORDER BY observed_at DESC, id DESC LIMIT ?').all(type, bounded)
    : db.prepare('SELECT * FROM account_health_observations ORDER BY observed_at DESC, id DESC LIMIT ?').all(bounded);
  return rows.map(decodeAccountHealthObservation);
}

export function getLatestHealthObservation(type = null) {
  if (type && !ACCOUNT_HEALTH_OBSERVATION_TYPES.includes(type)) throw new DomainValidationError(`Unsupported account health observation type: ${type}.`);
  const row = type
    ? db.prepare('SELECT * FROM account_health_observations WHERE type = ? ORDER BY observed_at DESC, id DESC LIMIT 1').get(type)
    : db.prepare('SELECT * FROM account_health_observations ORDER BY observed_at DESC, id DESC LIMIT 1').get();
  return decodeAccountHealthObservation(row);
}

function listHardAccountHealthObservations() {
  return db.prepare(`SELECT * FROM account_health_observations
    WHERE type IN ('visibility_label_observed', 'visibility_label_cleared', 'platform_challenge_observed', 'platform_restriction_observed')
    ORDER BY observed_at ASC, id ASC`).all().map(decodeAccountHealthObservation);
}

export function recordUnderTheHoodSnapshot(report) {
  if (report?.available !== true) return null;
  return recordAccountHealthObservation({
    type: 'under_the_hood_snapshot',
    severity: 'info',
    source: 'x_under_the_hood',
    sourceRef: 'https://x.com/i/under_the_hood',
    observedAt: Number(report.capturedAt || Date.now()),
    metadata: {
      accountLabels: Array.isArray(report.accountLabels) ? report.accountLabels : [],
      postLabels: Array.isArray(report.postLabels) ? report.postLabels : [],
      period: report.period ?? null,
      rawSummary: report.rawSummary && typeof report.rawSummary === 'object' ? report.rawSummary : {},
    },
  });
}

export function listRecentPublishedReplies({ targetUsername = null, topic = null, since = null, limit = 30 } = {}) {
  const bounded = Math.max(1, Math.min(200, Number(limit || 30)));
  const sinceTimestamp = since == null ? 0 : Number(since);
  if (!Number.isFinite(sinceTimestamp) || sinceTimestamp < 0) throw new DomainValidationError('Recent reply since must be a non-negative timestamp.');
  const rows = db.prepare(`SELECT a.commentary AS text, a.created_at,
      q.target_username, q.reply_archetype,
      (SELECT r.topic FROM relationship_events r
        WHERE r.candidate_key = a.candidate_key AND r.event_type = 'our_reply'
        ORDER BY r.occurred_at DESC, r.id DESC LIMIT 1) AS topic,
      (SELECT r.metadata_json FROM relationship_events r
        WHERE r.candidate_key = a.candidate_key AND r.event_type = 'our_reply' AND r.our_tweet_id = a.output_tweet_id
        ORDER BY r.occurred_at DESC, r.id DESC LIMIT 1) AS relationship_metadata_json
    FROM candidate_actions a LEFT JOIN queue_items q ON q.candidate_key = a.candidate_key
    WHERE a.action = 'reply' AND a.created_at >= ? AND TRIM(COALESCE(a.commentary, '')) <> ''
    ORDER BY a.created_at DESC LIMIT ?`).all(sinceTimestamp, Math.max(bounded, 100));
  const usernameFilter = targetUsername ? normalizeRelationshipUsername(targetUsername) : null;
  const topicFilter = topic ? String(topic).trim().toLowerCase() : null;
  return rows
    .map((row) => ({
      text: row.text || '',
      targetUsername: normalizeRelationshipUsername(row.target_username),
      archetype: row.reply_archetype || '',
      topic: String(row.topic || '').trim().toLowerCase(),
      createdAt: Number(row.created_at || 0),
      invalidated: (json(row.relationship_metadata_json, {}) || {}).invalidated === true,
    }))
    .filter((reply) => !reply.invalidated)
    .filter((reply) => (!usernameFilter || reply.targetUsername === usernameFilter) && (!topicFilter || reply.topic === topicFilter))
    .slice(0, bounded);
}

function recentRelationshipEvents(since, limit = 5000) {
  return db.prepare('SELECT * FROM relationship_events WHERE occurred_at >= ? ORDER BY occurred_at ASC, id ASC LIMIT ?')
    .all(Number(since || 0), Math.max(1, Math.min(5000, Number(limit || 5000))))
    .map(decodeRelationshipEvent);
}

function meaningfulHealthEvent(event) {
  return event?.metadata?.invalidated !== true && event?.metadata?.meaningful !== false;
}

function currentUnderTheHoodEvidence(observations) {
  const latest = observations.find((observation) => observation.type === 'under_the_hood_snapshot') || null;
  if (!latest) return [];
  const labels = [
    ...(Array.isArray(latest.metadata?.accountLabels) ? latest.metadata.accountLabels : []),
    ...(Array.isArray(latest.metadata?.postLabels) ? latest.metadata.postLabels : []),
  ];
  return labels.filter((label) => String(label?.label || '').trim()).map((label) => ({
    type: 'visibility_label_observed',
    source: latest.source,
    sourceRef: latest.sourceRef,
    observedAt: latest.observedAt,
    metadata: {
      label: String(label.label),
      about: label.about || '',
      effect: label.effect || '',
      underTheHoodSnapshotId: latest.id,
    },
  }));
}

function countRecentRecurringTransitions(since) {
  const events = db.prepare(`SELECT username, source_tweet_id, candidate_key, occurred_at, metadata_json
    FROM relationship_events WHERE event_type = 'conversation_continued'
    ORDER BY occurred_at ASC, id ASC LIMIT 5000`).all();
  const byUser = new Map();
  let count = 0;
  for (const row of events) {
    if (json(row.metadata_json, {}).meaningful === false) continue;
    const username = normalizeRelationshipUsername(row.username);
    const key = String(row.source_tweet_id || row.candidate_key || row.occurred_at || '');
    const state = byUser.get(username) || { keys: new Set(), reached: false };
    state.keys.add(key);
    if (!state.reached && state.keys.size >= 2) {
      state.reached = true;
      if (Number(row.occurred_at || 0) >= since) count++;
    }
    byUser.set(username, state);
  }
  return count;
}

const REPLY_DEBOOST_STATE_KEY = 'health_reply_deboost_v1';

function readSilentReplyDeboost(now, priorState) {
  const replies = db.prepare(`WITH recent_replies AS (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY output_tweet_id ORDER BY created_at DESC, id DESC) AS position
    FROM publication_attempts
    WHERE state = 'confirmed_published' AND pipeline = 'reply'
      AND created_at BETWEEN ? AND ? AND NULLIF(output_tweet_id, '') IS NOT NULL
  )
  SELECT a.created_at AS createdAt, p.views, p.likes, p.replies,
    (SELECT COUNT(*) FROM relationship_events e
      WHERE e.event_type = 'target_reply' AND e.occurred_at BETWEEN a.created_at AND ?
        AND (e.our_tweet_id = a.output_tweet_id OR (
          NULLIF(e.our_tweet_id, '') IS NULL
          AND (e.source_tweet_id = a.target_tweet_id OR e.candidate_key = a.candidate_key)
        ))) AS targetReplies
    FROM recent_replies a
    JOIN post_metrics p ON p.tweet_id = a.output_tweet_id AND p.captured_at = (
      SELECT MAX(captured_at) FROM post_metrics
      WHERE tweet_id = a.output_tweet_id AND captured_at BETWEEN a.created_at AND ?
    )
    WHERE a.position = 1`).all(now - 7 * 86_400_000, now, now, now);
  return evaluateSilentReplyDeboost({ replies, priorState, now });
}

export function getSilentReplyDeboostStatus({ now = Date.now() } = {}) {
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new DomainValidationError('Reply deboost status now must be numeric.');
  return readSilentReplyDeboost(timestamp, json(getAppState(REPLY_DEBOOST_STATE_KEY), null));
}

export function getAccountHealthSummary({ now = Date.now() } = {}) {
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new DomainValidationError('Account health summary now must be numeric.');
  const savedDeboost = getAppState(REPLY_DEBOOST_STATE_KEY);
  const priorDeboost = json(savedDeboost, null);
  const deboost = readSilentReplyDeboost(timestamp, priorDeboost);
  const stateChanged = deboost.state !== (priorDeboost?.state ?? 'clear');
  const cooldownChanged = deboost.cooldownUntil !== (priorDeboost?.cooldownUntil ?? null);
  if (stateChanged || cooldownChanged) {
    db.prepare(`INSERT INTO app_state(key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE app_state.value = ?`)
      .run(REPLY_DEBOOST_STATE_KEY, JSON.stringify(deboost), savedDeboost);
  }
  const sevenDaysAgo = timestamp - 7 * 24 * 3_600_000;
  const thirtyDaysAgo = timestamp - 30 * 24 * 3_600_000;
  const observations = listAccountHealthObservations({ limit: 200 });
  const latestUnderTheHood = getLatestHealthObservation('under_the_hood_snapshot');
  const effectiveObservations = [
    ...listHardAccountHealthObservations(),
    ...currentUnderTheHoodEvidence(latestUnderTheHood ? [latestUnderTheHood] : []),
  ];
  const profiles = listRelationshipProfiles({ minTargetScore: 0, limit: 1000 });
  const events30d = recentRelationshipEvents(thirtyDaysAgo);
  const events7d = events30d.filter((event) => event.occurredAt >= sevenDaysAgo);
  const eventsByUsername = new Map();
  for (const event of events30d) {
    const current = eventsByUsername.get(event.username) || [];
    current.push(event);
    eventsByUsername.set(event.username, current);
  }
  const acceptedHealthRules = listAcceptedLearnedRules({ scope: 'health', limit: 500 });
  const saturationTargets = profiles
    .map((profile) => {
      const events = eventsByUsername.get(profile.username) || [];
      if (!events.length && Number(profile.meaningfulInteractions || 0) === 0) return null;
      const base = calculateSaturationPressure(profile, events, { now: timestamp });
      const learned = applyAcceptedLearnedRules(base.pressure, acceptedHealthRules, {
        targetUsername: profile.username,
        targetClass: profile.classes || [],
        relationshipStage: profile.relationshipStage || 'observed',
        topicTags: profile.primaryTopics || [],
        healthState: 'advisory',
      }, { adjustmentTarget: 'saturation_pressure', finalMin: 0, finalMax: 100 });
      return {
        username: profile.username,
        ...base,
        basePressure: base.pressure,
        pressure: learned.finalValue,
        band: learned.finalValue < 25 ? 'low' : learned.finalValue < 50 ? 'mild' : learned.finalValue < 75 ? 'meaningful' : 'high',
        learnedAdjustment: learned,
        explanation: learned.learnedAdjustment
          ? `${base.explanation} Accepted learned saturation adjustment ${learned.learnedAdjustment >= 0 ? '+' : ''}${learned.learnedAdjustment} yields ${learned.finalValue}/100.`
          : base.explanation,
      };
    })
    .filter(Boolean)
    .sort((left, right) => right.pressure - left.pressure || left.username.localeCompare(right.username));
  const saturationDistribution = { low: 0, mild: 0, meaningful: 0, high: 0 };
  for (const target of saturationTargets) saturationDistribution[target.band]++;

  const networkQuality = summarizeNetworkQuality(profiles, events30d);
  const recentReplies = listRecentPublishedReplies({ since: Math.max(0, sevenDaysAgo), limit: 50 });
  const repetition = analyzeReplyRepetition(recentReplies);
  const meaningfulOutbound30d = events30d.filter((event) => ['our_reply', 'our_quote'].includes(event.eventType) && meaningfulHealthEvent(event));
  const responseEvents30d = events30d.filter((event) => ['target_reply', 'target_quote', 'target_repost'].includes(event.eventType) && meaningfulHealthEvent(event));
  const interactionYield = calculateInteractionYield({
    authorResponses: responseEvents30d.length,
    continuedConversations: events30d.filter((event) => event.eventType === 'conversation_continued' && meaningfulHealthEvent(event)).length,
    newRecurringRelationships: countRecentRecurringTransitions(thirtyDaysAgo),
    relevantTargetFollows: new Set(events30d.filter((event) => event.eventType === 'target_follow').map((event) => event.username)).size,
    newMutualConnections: new Set(events30d.filter((event) => event.eventType === 'mutual_reached').map((event) => event.username)).size,
    meaningfulInteractions: meaningfulOutbound30d.length,
  });
  const topTargetUsername = networkQuality.components?.topTargetConcentration?.username || null;
  const topTargetActiveConversation = topTargetUsername
    ? saturationTargets.find((target) => target.username === topTargetUsername)?.overrideReasons?.includes('active_conversation') === true
    : false;
  const health = deriveAccountHealth({
    observations: effectiveObservations,
    relationshipSummary: networkQuality,
    engagementSummary: { saturationPressure: saturationTargets, topTargetActiveConversation },
    repetitionSummary: repetition,
  });

  return {
    generatedAt: timestamp,
    health,
    deboost,
    observations,
    latestObservation: observations[0] || null,
    latestUnderTheHood,
    networkQuality,
    interactionYield,
    repetition,
    recentReplies,
    saturation: {
      distribution: saturationDistribution,
      targets: saturationTargets,
      highest: saturationTargets[0] || null,
    },
    interactionCounts: {
      meaningfulInteractions7d: events7d.filter((event) => ['our_reply', 'our_quote'].includes(event.eventType) && meaningfulHealthEvent(event)).length,
      meaningfulInteractions30d: meaningfulOutbound30d.length,
      authorResponses30d: responseEvents30d.length,
    },
    evidence: {
      hard: health.reasons
        .filter((reason) => reason.level === 'constrained')
        .map((reason) => ({ code: reason.code, evidence: reason.evidence, provenance: reason.provenance })),
      soft: ['saturation', 'repetition', 'network_quality', 'interaction_yield'],
    },
  };
}

function decodePublicationMeasurement(row) {
  if (!row) return null;
  const metadata = json(row.metadata_json, {});
  const hasFollowerEvidence = metadata.followerEvidenceAvailable !== false;
  return {
    id: Number(row.id),
    queueItemId: Number(row.queue_item_id),
    tweetId: row.tweet_id,
    windowMinutes: Number(row.window_minutes),
    baselineAt: Number(row.baseline_at),
    baselineFollowers: hasFollowerEvidence ? Number(row.baseline_followers) : null,
    capturedAt: Number(row.captured_at),
    views: Number(row.views || 0),
    likes: Number(row.likes || 0),
    reposts: Number(row.reposts || 0),
    replies: Number(row.replies || 0),
    bookmarks: row.bookmarks == null ? null : Number(row.bookmarks),
    followers: hasFollowerEvidence ? Number(row.followers || 0) : null,
    followerDelta: hasFollowerEvidence ? Number(row.follower_delta || 0) : null,
    associatedFollowsPer1000Views: row.follows_per_1000_views == null ? null : Number(row.follows_per_1000_views),
    repliesPer1000Views: row.replies_per_1000_views == null ? null : Number(row.replies_per_1000_views),
    repostsPer1000Views: row.reposts_per_1000_views == null ? null : Number(row.reposts_per_1000_views),
    bookmarksPer1000Views: row.bookmarks_per_1000_views == null ? null : Number(row.bookmarks_per_1000_views),
    visibleEngagementPer1000Views: row.visible_engagement_per_1000_views == null ? null : Number(row.visible_engagement_per_1000_views),
    viewsPerHour: row.views_per_hour == null ? null : Number(row.views_per_hour),
    attributionConfidence: row.attribution_confidence || 'unknown',
    attribution: metadata.attributionInput || {},
    metadata,
  };
}

function publicationMeasurementTiming(measurement, queueItem) {
  const publishedAt = Number(queueItem?.publishedAt || measurement?.metadata?.publishedAt);
  const capturedAt = Number(measurement?.capturedAt);
  const windowMinutes = Number(measurement?.windowMinutes);
  const index = PUBLICATION_MEASUREMENT_WINDOWS.indexOf(windowMinutes);
  if (![publishedAt, capturedAt].every(Number.isFinite) || index < 0) return null;
  const storedDueAt = Number(measurement?.metadata?.dueAt);
  const dueAt = Number.isFinite(storedDueAt) ? storedDueAt : publishedAt + windowMinutes * 60_000;
  const nextWindowMinutes = PUBLICATION_MEASUREMENT_WINDOWS[index + 1] ?? null;
  const nextDueAt = nextWindowMinutes == null ? null : publishedAt + nextWindowMinutes * 60_000;
  const crossedLaterWindows = PUBLICATION_MEASUREMENT_WINDOWS
    .slice(index + 1)
    .filter((laterWindow) => capturedAt >= publishedAt + laterWindow * 60_000);
  return {
    targetWindowMinutes: windowMinutes,
    capturedAt,
    actualAgeMinutes: Math.max(0, (capturedAt - publishedAt) / 60_000),
    delayMinutes: Math.max(0, (capturedAt - dueAt) / 60_000),
    dueAt,
    nextWindowMinutes,
    nextDueAt,
    crossedLaterWindows,
    ageAppropriate: crossedLaterWindows.length === 0,
    classification: crossedLaterWindows.length ? 'collapsed_past_later_window' : (nextWindowMinutes == null ? 'terminal_window' : 'within_nominal_interval'),
  };
}

function matchedPublicationAnalytics(tweetId, timing) {
  const capturedAt = Number(timing?.capturedAt);
  const dueAt = Number(timing?.dueAt);
  if (!tweetId || !Number.isFinite(capturedAt) || !Number.isFinite(dueAt)) return null;
  const earliestAt = Math.max(dueAt, capturedAt - POST_ANALYTICS_MATCH_MAX_SKEW_MINUTES * 60_000);
  const row = db.prepare(`SELECT captured_at, views, profile_visits, new_follows FROM post_metrics
    WHERE tweet_id = ? AND metric_source = 'account_analytics'
      AND captured_at >= ? AND captured_at <= ?
      AND (profile_visits IS NOT NULL OR new_follows IS NOT NULL)
    ORDER BY captured_at DESC LIMIT 1`).get(String(tweetId), earliestAt, capturedAt);
  if (!row) return null;
  const analyticsCapturedAt = Number(row.captured_at);
  return {
    capturedAt: analyticsCapturedAt,
    skewMinutes: Math.max(0, (capturedAt - analyticsCapturedAt) / 60_000),
    views: Number(row.views || 0),
    profileVisits: row.profile_visits == null ? null : Number(row.profile_visits),
    postAttributedFollows: row.new_follows == null ? null : Number(row.new_follows),
    source: 'account_analytics',
  };
}

function decoratePublicationMeasurement(measurement) {
  if (!measurement) return null;
  const queueItem = getQueueItem(measurement.queueItemId);
  const captureTiming = publicationMeasurementTiming(measurement, queueItem);
  const postAnalytics = matchedPublicationAnalytics(measurement.tweetId, captureTiming);
  const normalized = normalizeContentMeasurement({
    ...measurement,
    profileVisits: postAnalytics?.profileVisits ?? null,
    postAttributedFollows: postAnalytics?.postAttributedFollows ?? null,
    postAnalyticsViews: postAnalytics?.views ?? null,
  });
  return {
    ...measurement,
    captureTiming,
    profileVisits: postAnalytics?.profileVisits ?? null,
    postAttributedFollows: postAnalytics?.postAttributedFollows ?? null,
    postAnalyticsViews: postAnalytics?.views ?? null,
    profileVisitsPer1000Views: normalized.metrics.profile_visits_per_1000_views,
    postAttributedFollowsPer1000Views: normalized.metrics.post_attributed_follows_per_1000_views,
    postAnalytics,
  };
}

export function getPublicationMeasurements(queueItemId) {
  return db.prepare('SELECT * FROM publication_measurements WHERE queue_item_id = ? ORDER BY window_minutes ASC')
    .all(Number(queueItemId)).map(decodePublicationMeasurement).map(decoratePublicationMeasurement);
}

function numericOrNull(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function editorialEvidenceSummary(recommendation) {
  const requestedIds = [...new Set((recommendation?.evidenceIds || []).map((value) => Number(value)).filter(Number.isFinite))];
  const rows = requestedIds
    .map((id) => getResearchEvidence(id))
    .filter((row) => row
      && row.editorialRunId === recommendation.editorialRunId
      && row.storyKey === recommendation.storyKey);
  const statusCounts = {};
  for (const row of rows) statusCounts[row.status] = (statusCounts[row.status] || 0) + 1;
  return {
    evidenceIds: requestedIds,
    resolvedEvidenceIds: rows.map((row) => row.id),
    statuses: Object.keys(statusCounts).sort(),
    statusCounts,
    sourceFamilies: [...new Set(rows.map((row) => row.sourceFamily).filter(Boolean))].sort(),
    claimTypes: [...new Set(rows.map((row) => row.claimType).filter(Boolean))].sort(),
  };
}

function editorialMechanismTags(recommendation) {
  return [...new Set((recommendation?.algorithmEvidence || []).map((entry) => (
    typeof entry === 'string' ? entry : entry?.tag
  )).map((value) => String(value || '').trim()).filter(Boolean))].sort();
}

function editorialLearningContext(provenance) {
  if (!provenance) return {};
  return {
    editorialObjective: provenance.objective || '',
    editorialStoryKey: provenance.storyKey || '',
    recommendedFormat: provenance.recommendedPipeline || '',
    selectedFormat: provenance.selectedPipeline || '',
    finalPublishedFormat: provenance.finalPublishedPipeline || '',
    editorialTopic: provenance.profileProof?.topic || '',
    editorialAngleClass: provenance.angleClass || '',
    primaryPurpose: provenance.behavior?.primaryPurpose || '',
    socialMode: provenance.behavior?.socialMode || '',
    affectStrategy: provenance.behavior?.affectStrategy || '',
    affectProvenance: provenance.behavior?.affectProvenance || '',
    informationDepth: provenance.behavior?.informationDepth || '',
    conversationStage: provenance.behavior?.conversationStage || '',
    personaModelVersion: provenance.behavior?.personaModelVersion || '',
  };
}

export function getEditorialSelectionInForceAtPublication(queueItemId) {
  const queueItem = getQueueItem(Number(queueItemId));
  if (!queueItem?.publishedAt) return null;
  return decodeEditorialSelection(db.prepare(`SELECT * FROM editorial_selections
    WHERE queue_item_id = ? AND selected_at <= ?
    ORDER BY selected_at DESC, id DESC LIMIT 1`).get(queueItem.id, queueItem.publishedAt));
}

export function getPublicationEditorialProvenance(queueItemId) {
  const queueItem = getQueueItem(Number(queueItemId));
  if (!queueItem?.publishedAt) return null;
  const selection = getEditorialSelectionInForceAtPublication(queueItem.id);
  if (!selection) return null;
  const recommendation = getEditorialRecommendation(selection.editorialRecommendationId);
  if (!recommendation) {
    return {
      selectionId: selection.id,
      recommendationId: selection.editorialRecommendationId,
      selectedAt: selection.selectedAt,
      recommendedPipeline: null,
      selectedPipeline: selection.selectedPipeline,
      finalPublishedPipeline: queueItem.pipeline,
      unavailable: 'recommendation_missing',
      learningContext: {},
    };
  }
  const potentials = recommendation.potentials || {};
  const authority = recommendation.authority || {};
  const profileProof = recommendation.profileProof || {};
  const provenance = {
    selectionId: selection.id,
    recommendationId: recommendation.id,
    selectedAt: selection.selectedAt,
    objective: recommendation.objective,
    storyKey: recommendation.storyKey,
    recommendedPipeline: recommendation.pipeline,
    selectedPipeline: selection.selectedPipeline,
    finalPublishedPipeline: queueItem.pipeline,
    angleClass: recommendation.learnedContext?.angleClass || '',
    behavior: normalizeBehaviorDecision(queueItem.behavior?.decision === 'ACT' ? queueItem.behavior : recommendation.behavior, {
      pipeline: queueItem.pipeline,
    }),
    objectiveFit: numericOrNull(potentials.objectiveFit),
    storyPreResearchFit: numericOrNull(potentials.storyPreResearchFit),
    objectiveFitComponents: {
      reachPotential: numericOrNull(potentials.reachPotential),
      followPotential: numericOrNull(potentials.followPotential),
      conversationPotential: numericOrNull(potentials.conversationPotential),
      relationshipPotential: numericOrNull(potentials.relationshipPotential),
      authorityValue: numericOrNull(authority.value),
    },
    authority,
    profileProof,
    evidence: editorialEvidenceSummary(recommendation),
    algorithmEvidence: recommendation.algorithmEvidence || [],
    algorithmMechanismTags: editorialMechanismTags(recommendation),
  };
  return { ...provenance, learningContext: editorialLearningContext(provenance) };
}

function publicationWriterGeneration(draft, publishedAt) {
  const editor = draft?.editor && typeof draft.editor === 'object' ? draft.editor : {};
  const history = Array.isArray(editor.generationHistory) ? editor.generationHistory : [];
  const candidates = [...history, editor.generation]
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => ({
      entry,
      timestamp: numericOrNull(entry.generatedAt ?? entry.generationPreparedAt),
    }))
    .filter(({ timestamp }) => timestamp != null && timestamp <= Number(publishedAt))
    .sort((left, right) => left.timestamp - right.timestamp);
  return candidates.at(-1)?.entry || null;
}

function compactGrowthFocusSnapshot(context) {
  const growthFit = context?.growthFit;
  if (!growthFit || typeof growthFit !== 'object') return null;
  return {
    state: growthFit.state ?? null,
    allowed: growthFit.allowed === true,
    objective: growthFit.objective ?? context?.objective ?? null,
    profileRevision: growthFit.profileRevision ?? null,
  };
}

function compactClassificationSnapshot(context) {
  const classification = context?.classification;
  if (!classification || typeof classification !== 'object') return null;
  return {
    status: classification.status ?? null,
    profileRevision: classification.profileRevision ?? null,
    classifierVersion: classification.classifierVersion ?? null,
    classifiedAt: classification.classifiedAt ?? null,
  };
}

export function getPublicationWritingStrategyProvenance(queueItemId) {
  const queueItem = getQueueItem(Number(queueItemId));
  if (!queueItem?.publishedAt) return null;

  const selection = getWritingStrategySelectionForQueueItemAt(queueItem.id, queueItem.publishedAt);
  const draft = queueItem.draftId == null ? null : getDraft(queueItem.draftId);
  const generation = publicationWriterGeneration(draft, queueItem.publishedAt);
  const publicationSnapshot = selection?.guidance && typeof selection.guidance === 'object' ? selection.guidance : null;
  const generationSnapshot = generation?.strategySnapshot && typeof generation.strategySnapshot === 'object'
    ? generation.strategySnapshot
    : null;
  const historicalContext = publicationSnapshot?.context || generationSnapshot?.context || null;
  const editorial = getPublicationEditorialProvenance(queueItem.id);

  return {
    version: 1,
    publicationSelection: {
      state: selection ? 'selected' : 'none',
      selectionId: selection?.id ?? null,
      selectedAt: selection?.selectedAt ?? null,
      mode: selection?.mode ?? null,
      selectionSource: selection?.selectionSource ?? 'none',
      intent: selection?.intent ?? null,
      style: selection?.style ?? null,
      openingFeatures: [...(selection?.openingFeatures || [])],
      guidanceSnapshot: publicationSnapshot,
    },
    generation: generation ? {
      state: 'recorded',
      generatedAt: generation.generatedAt ?? null,
      generationPreparedAt: generation.generationPreparedAt ?? null,
      strategySelectionId: generation.strategySelectionId ?? null,
      strategyMode: generation.strategyMode ?? null,
      strategyApplied: generation.strategyApplied === true,
      strategySnapshot: generationSnapshot,
      writerExecutionSource: generation.writerExecutionSource ?? null,
      writerAiExecution: generation.writerAiExecution ?? null,
    } : {
      state: 'not_recorded',
      generatedAt: null,
      generationPreparedAt: null,
      strategySelectionId: null,
      strategyMode: null,
      strategyApplied: null,
      strategySnapshot: null,
      writerExecutionSource: null,
      writerAiExecution: null,
    },
    editorialObjective: historicalContext?.objective ?? editorial?.objective ?? null,
    finalPublishedPipeline: queueItem.pipeline || null,
    growthFocus: compactGrowthFocusSnapshot(historicalContext),
    candidateClassification: compactClassificationSnapshot(historicalContext),
    limitations: [
      'strategyApplied=true means the selected strategy was supplied to Writer generation; it does not prove the strategy caused publication performance.',
      'Manual editing after generation is not quantified, so strategy provenance does not claim that every published word remained generated text.',
      'Follower deltas and new-follower quality are period associations, not direct post attribution.',
    ],
    causalClaimAllowed: false,
  };
}

export function listPublicationMeasurements({ windowMinutes = null, limit = 200 } = {}) {
  const bounded = Math.max(1, Math.min(2000, Number(limit || 200)));
  if (windowMinutes != null && !PUBLICATION_MEASUREMENT_WINDOWS.includes(Number(windowMinutes))) {
    throw new DomainValidationError(`Unsupported publication measurement window: ${windowMinutes}.`);
  }
  const rows = windowMinutes == null
    ? db.prepare('SELECT * FROM publication_measurements ORDER BY captured_at DESC, id DESC LIMIT ?').all(bounded)
    : db.prepare('SELECT * FROM publication_measurements WHERE window_minutes = ? ORDER BY captured_at DESC, id DESC LIMIT ?').all(Number(windowMinutes), bounded);
  return rows.map(decodePublicationMeasurement).map(decoratePublicationMeasurement);
}

export function countPublicationMeasurements({ windowMinutes = null } = {}) {
  if (windowMinutes != null && !PUBLICATION_MEASUREMENT_WINDOWS.includes(Number(windowMinutes))) {
    throw new DomainValidationError(`Unsupported publication measurement window: ${windowMinutes}.`);
  }
  const row = windowMinutes == null
    ? db.prepare('SELECT COUNT(*) AS count FROM publication_measurements').get()
    : db.prepare('SELECT COUNT(*) AS count FROM publication_measurements WHERE window_minutes = ?').get(Number(windowMinutes));
  return Number(row?.count || 0);
}

function countOverlappingMainFeedPublications(queueItemId, baselineAt, capturedAt) {
  return Number(db.prepare(`SELECT COUNT(*) AS count FROM queue_items
    WHERE id <> ? AND lane IN ('main', 'main_feed') AND status = 'published'
      AND published_at > ? AND published_at <= ?`).get(Number(queueItemId), Number(baselineAt), Number(capturedAt)).count || 0);
}

export function recordPublicationFollowerBaseline(queueItemId, { followers, capturedAt = Date.now() } = {}) {
  const queueItem = getQueueItem(Number(queueItemId));
  if (!queueItem || !['main', 'main_feed'].includes(queueItem.lane) || queueItem.status !== 'published' || !queueItem.publishedAt) {
    throw new DomainValidationError('Publication follower baseline requires a published main-feed queue item.');
  }
  if (queueItem.measurementBaselineAt != null && queueItem.measurementBaselineFollowers != null) return queueItem;
  const timestamp = Number(capturedAt);
  const count = Number(followers);
  if (!Number.isFinite(timestamp) || timestamp <= 0 || !Number.isFinite(count) || count < 0) {
    throw new DomainValidationError('Publication follower baseline requires a positive capture timestamp and non-negative follower count.');
  }
  return saveQueueItem({ ...queueItem, measurementBaselineAt: timestamp, measurementBaselineFollowers: count });
}

export function getPublicationFollowerBaseline(queueItemId, { fallbackFollowers = null, fallbackAt = null } = {}) {
  const queueItem = getQueueItem(Number(queueItemId));
  if (!queueItem?.publishedAt) throw new DomainValidationError(`Published queue item not found: ${queueItemId}`);
  if (queueItem.measurementBaselineAt != null && queueItem.measurementBaselineFollowers != null) {
    return {
      capturedAt: queueItem.measurementBaselineAt,
      followers: queueItem.measurementBaselineFollowers,
      source: 'queue_publication_baseline',
      delayMinutes: Math.max(0, (queueItem.measurementBaselineAt - queueItem.publishedAt) / 60_000),
    };
  }
  const existing = db.prepare(`SELECT baseline_at, baseline_followers FROM publication_measurements
    WHERE queue_item_id = ? AND json_extract(metadata_json, '$.followerEvidenceAvailable') IS NOT 0
    ORDER BY window_minutes ASC LIMIT 1`).get(Number(queueItemId));
  if (existing) {
    return {
      capturedAt: Number(existing.baseline_at),
      followers: Number(existing.baseline_followers),
      source: 'publication_measurement',
      delayMinutes: Math.max(0, (Number(existing.baseline_at) - queueItem.publishedAt) / 60_000),
    };
  }
  const prior = db.prepare(`SELECT captured_at, followers FROM account_metrics
    WHERE captured_at <= ? ORDER BY captured_at DESC LIMIT 1`).get(queueItem.publishedAt);
  if (prior) return { capturedAt: Number(prior.captured_at), followers: Number(prior.followers), source: 'account_metrics_before_publish', delayMinutes: 0 };
  const after = db.prepare(`SELECT captured_at, followers FROM account_metrics
    WHERE captured_at > ? ORDER BY captured_at ASC LIMIT 1`).get(queueItem.publishedAt);
  if (after) {
    return {
      capturedAt: Number(after.captured_at),
      followers: Number(after.followers),
      source: 'account_metrics_after_publish',
      delayMinutes: Math.max(0, (Number(after.captured_at) - queueItem.publishedAt) / 60_000),
    };
  }
  const followers = observedCount(fallbackFollowers);
  const capturedAt = fallbackAt == null ? NaN : Number(fallbackAt);
  if (followers === null || !Number.isFinite(capturedAt)) throw new DomainValidationError(`Follower baseline unavailable for queue item ${queueItemId}.`);
  return {
    capturedAt,
    followers,
    source: 'capture_fallback',
    delayMinutes: Math.max(0, (capturedAt - queueItem.publishedAt) / 60_000),
  };
}

export function recordPublicationMeasurement(measurement = {}, { observedPublishedAt = null } = {}) {
  const queueItem = getQueueItem(Number(measurement.queueItemId));
  const publishedAt = queueItem?.publishedAt || observedPublishedAt;
  if (queueItem?.status !== 'published' || !publishedAt
    || (observedPublishedAt == null && !['main', 'main_feed'].includes(queueItem.lane))) {
    throw new DomainValidationError('Publication measurements require a published main-feed queue item.');
  }
  const windowMinutes = Number(measurement.windowMinutes);
  if (!PUBLICATION_MEASUREMENT_WINDOWS.includes(windowMinutes)) throw new DomainValidationError(`Unsupported publication measurement window: ${windowMinutes}.`);
  const capturedAt = Number(measurement.capturedAt);
  const baselineAt = Number(measurement.baselineAt);
  const baselineFollowers = Number(measurement.baselineFollowers);
  const followers = Number(measurement.followers);
  if (![capturedAt, baselineAt, baselineFollowers, followers].every(Number.isFinite)) throw new DomainValidationError('Publication measurement timestamps/follower counts must be numeric.');
  if (baselineAt > capturedAt) throw new DomainValidationError('Publication follower baseline cannot be after capture.');
  if (baselineFollowers < 0 || followers < 0) throw new DomainValidationError('Publication follower counts cannot be negative.');
  if (capturedAt < publishedAt + windowMinutes * 60_000) throw new DomainValidationError('Publication measurement capture is earlier than its target window.');
  const tweetId = String(measurement.tweetId || queueItem.outputTweetId || '').trim();
  if (!tweetId) throw new DomainValidationError('Publication measurement requires a tweet ID.');
  if (queueItem.outputTweetId && tweetId !== String(queueItem.outputTweetId)) throw new DomainValidationError('Publication measurement tweet ID does not match the published queue item.');
  const attributionInput = {
    overlappingMainFeedPublications: countOverlappingMainFeedPublications(queueItem.id, baselineAt, capturedAt),
    ...(measurement.attribution || {}),
  };
  const hasFollowerEvidence = measurement.metadata?.followerEvidenceAvailable !== false;
  const followerDelta = followers - baselineFollowers;
  const normalized = normalizeContentMeasurement({
    views: Number(measurement.views || 0), likes: Number(measurement.likes || 0),
    reposts: Number(measurement.reposts || 0), replies: Number(measurement.replies || 0),
    bookmarks: measurement.bookmarks == null ? null : Number(measurement.bookmarks),
    followerDelta, capturedAt, publishedAt, attribution: attributionInput,
  });
  const suppliedMetadata = { ...(measurement.metadata || {}) };
  delete suppliedMetadata.editorial;
  delete suppliedMetadata.writingStrategy;
  const editorial = getPublicationEditorialProvenance(queueItem.id);
  const writingStrategy = getPublicationWritingStrategyProvenance(queueItem.id);
  const metadata = {
    ...suppliedMetadata,
    attributionInput,
    associatedFollowerDelta: hasFollowerEvidence,
    causalClaimAllowed: false,
    ...(editorial ? { editorial } : {}),
    ...(writingStrategy ? { writingStrategy } : {}),
  };
  db.prepare(`INSERT OR IGNORE INTO publication_measurements(
    queue_item_id, tweet_id, window_minutes, baseline_at, baseline_followers, captured_at,
    views, likes, reposts, replies, bookmarks, followers, follower_delta, follows_per_1000_views,
    replies_per_1000_views, reposts_per_1000_views, bookmarks_per_1000_views, visible_engagement_per_1000_views,
    views_per_hour, attribution_confidence, metadata_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    queueItem.id, tweetId, windowMinutes, baselineAt, baselineFollowers, capturedAt,
    normalized.raw.views, normalized.raw.likes, normalized.raw.reposts, normalized.raw.replies, normalized.raw.bookmarks,
    followers, followerDelta, hasFollowerEvidence ? normalized.metrics.associated_follows_per_1000_views : null,
    normalized.metrics.replies_per_1000_views, normalized.metrics.reposts_per_1000_views,
    normalized.metrics.bookmarks_per_1000_views, normalized.metrics.visible_engagement_per_1000_views, normalized.metrics.views_per_hour,
    hasFollowerEvidence ? normalized.attribution.confidence || 'unknown' : 'unknown', JSON.stringify(metadata),
  );
  return decoratePublicationMeasurement(decodePublicationMeasurement(db.prepare(`SELECT * FROM publication_measurements
    WHERE queue_item_id = ? AND window_minutes = ?`).get(queueItem.id, windowMinutes)));
}

export function listDueMeasurementWindows(now = Date.now()) {
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new DomainValidationError('Measurement due-window timestamp must be numeric.');
  const windowRows = PUBLICATION_MEASUREMENT_WINDOWS.map(() => '(?)').join(', ');
  const rows = db.prepare(`WITH windows(minutes) AS (VALUES ${windowRows})
    SELECT q.*, w.minutes AS measurement_window_minutes
    FROM queue_items q CROSS JOIN windows w
    WHERE q.lane IN ('main', 'main_feed') AND q.status = 'published'
      AND q.published_at IS NOT NULL AND q.output_tweet_id IS NOT NULL
      AND q.published_at + w.minutes * 60000 <= ?
      AND NOT EXISTS (SELECT 1 FROM publication_measurements m
        WHERE m.queue_item_id = q.id AND m.window_minutes = w.minutes)
    ORDER BY q.published_at ASC, q.id ASC, w.minutes ASC`).all(...PUBLICATION_MEASUREMENT_WINDOWS, timestamp);
  return rows.map((row) => {
    const queueItem = decodeQueueItem(row);
    const windowMinutes = row.measurement_window_minutes;
    return { queueItem, queueItemId: queueItem.id, tweetId: queueItem.outputTweetId, windowMinutes, dueAt: queueItem.publishedAt + windowMinutes * 60_000 };
  });
}

export function listPublicationMeasurementSeries({ limit = 30 } = {}) {
  const queueItems = db.prepare(`SELECT * FROM queue_items
    WHERE lane IN ('main', 'main_feed') AND status = 'published' AND published_at IS NOT NULL
    ORDER BY published_at DESC LIMIT ?`).all(Math.max(1, Math.min(200, Number(limit || 30)))).map(decodeQueueItem);
  return queueItems.map((queueItem) => ({
    queueItem,
    candidate: getCandidate(queueItem.candidateKey),
    measurements: getPublicationMeasurements(queueItem.id).map((measurement) => ({
      ...measurement,
      newFollowerQuality: getNewFollowerQuality({ since: measurement.baselineAt, until: measurement.capturedAt }),
    })),
  }));
}

function editorialOutcomeObservation(measurement) {
  const provenance = measurement?.metadata?.editorial;
  if (!provenance) return null;
  const queueItem = getQueueItem(measurement.queueItemId);
  if (!queueItem?.publishedAt) return null;
  const context = provenance.learningContext || editorialLearningContext(provenance);
  return {
    measurement: { ...measurement, publishedAt: queueItem.publishedAt },
    item: {
      ...context,
      format: provenance.finalPublishedPipeline || queueItem.pipeline || '',
      topic: context.editorialTopic || '',
      topicTags: context.editorialTopic ? [context.editorialTopic] : [],
    },
    context,
    confounders: context,
    newFollowerQuality: getNewFollowerQuality({ since: measurement.baselineAt, until: measurement.capturedAt }),
  };
}

function summarizeEditorialCohort(observations) {
  const content = summarizeContentCohort(observations);
  const quality = observations.map((observation) => observation.newFollowerQuality).filter(Boolean);
  const newlyObservedFollowerAssociations = quality.reduce((sum, row) => sum + Number(row.newlyObservedFollowers || 0), 0);
  const relevantFollowerAssociations = quality.reduce((sum, row) => sum + Number(row.nicheAlignedNewFollowers || 0), 0);
  return {
    ...content,
    newFollowerQuality: {
      observationWindows: quality.length,
      newlyObservedFollowerAssociations,
      relevantFollowerAssociations,
      alignmentRate: newlyObservedFollowerAssociations ? relevantFollowerAssociations / newlyObservedFollowerAssociations : null,
      attribution: 'period_association_only',
      overlappingWindowsMayDoubleCount: true,
    },
  };
}

function summarizeEditorialGroups(observations, key) {
  const groups = new Map();
  for (const observation of observations) {
    const label = String(observation?.context?.[key] || '').trim();
    if (!label) continue;
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(observation);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([value, rows]) => ({ value, summary: summarizeEditorialCohort(rows) }));
}

export function getEditorialOutcomeSummary({ windowMinutes = 1440, limit = 200 } = {}) {
  const window = Number(windowMinutes);
  if (!PUBLICATION_MEASUREMENT_WINDOWS.includes(window)) throw new DomainValidationError(`Unsupported editorial outcome window: ${windowMinutes}.`);
  const measurements = listPublicationMeasurements({ windowMinutes: window, limit });
  const ageAppropriate = measurements.filter((measurement) => measurement.captureTiming?.ageAppropriate !== false);
  const observations = ageAppropriate.map(editorialOutcomeObservation).filter(Boolean);
  if (!observations.length) return null;
  return {
    windowMinutes: window,
    measurementCount: measurements.length,
    excludedLateMeasurementCount: measurements.length - ageAppropriate.length,
    observationCount: observations.length,
    byObjective: summarizeEditorialGroups(observations, 'editorialObjective'),
    byRecommendedPipeline: summarizeEditorialGroups(observations, 'recommendedFormat'),
    bySelectedPipeline: summarizeEditorialGroups(observations, 'selectedFormat'),
    byFinalPublishedPipeline: summarizeEditorialGroups(observations, 'finalPublishedFormat'),
    byAngleClass: summarizeEditorialGroups(observations, 'editorialAngleClass'),
    byTopic: summarizeEditorialGroups(observations, 'editorialTopic'),
    byPrimaryPurpose: summarizeEditorialGroups(observations, 'primaryPurpose'),
    bySocialMode: summarizeEditorialGroups(observations, 'socialMode'),
    byAffectStrategy: summarizeEditorialGroups(observations, 'affectStrategy'),
    byInformationDepth: summarizeEditorialGroups(observations, 'informationDepth'),
    byConversationStage: summarizeEditorialGroups(observations, 'conversationStage'),
    byPersonaModelVersion: summarizeEditorialGroups(observations, 'personaModelVersion'),
    causalClaimAllowed: false,
  };
}

const EXPERIMENT_STATUSES = new Set(['draft', 'active', 'completed']);
const NETWORK_EXPERIMENT_DIMENSIONS = new Set([
  'target_class', 'target_score_bucket', 'target_size_bucket', 'reply_age_bucket',
  'conversation_saturation_bucket', 'reply_archetype', 'relationship_stage',
  'interaction_volume_bucket', 'target_concentration_bucket', 'archetype_repetition_bucket',
  'reply_primary_purpose', 'reply_social_mode', 'reply_affect_strategy',
  'reply_information_depth', 'reply_conversation_stage', 'reply_persona_model_version',
]);

function decodeExperiment(row) {
  if (!row) return null;
  const variants = db.prepare('SELECT * FROM experiment_variants WHERE experiment_id = ? ORDER BY id ASC').all(Number(row.id)).map((variant) => ({
    id: Number(variant.id), experimentId: Number(variant.experiment_id), label: variant.label, config: json(variant.config_json, {}),
  }));
  return {
    id: Number(row.id), name: row.name, hypothesis: row.hypothesis, dimension: row.dimension,
    population: json(row.population_json, {}), primaryMetric: row.primary_metric,
    secondaryMetrics: json(row.secondary_metrics_json, []), minimumCompletedPerVariant: Number(row.minimum_completed_per_variant),
    status: row.status, createdAt: Number(row.created_at), startedAt: row.started_at == null ? null : Number(row.started_at),
    endedAt: row.ended_at == null ? null : Number(row.ended_at), variants,
  };
}

export function getExperiment(id) {
  return decodeExperiment(db.prepare('SELECT * FROM experiments WHERE id = ?').get(Number(id)));
}

export function listExperiments({ status = null, limit = 100 } = {}) {
  if (status && !EXPERIMENT_STATUSES.has(status)) throw new DomainValidationError(`Invalid experiment status: ${status}`);
  const bounded = Math.max(1, Math.min(500, Number(limit || 100)));
  const rows = status
    ? db.prepare('SELECT * FROM experiments WHERE status = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(status, bounded)
    : db.prepare('SELECT * FROM experiments ORDER BY created_at DESC, id DESC LIMIT ?').all(bounded);
  return rows.map(decodeExperiment);
}

export function createExperiment(definition = {}) {
  const validation = validateExperimentDefinition(definition);
  if (!validation.valid) throw new DomainValidationError(`Invalid experiment: ${validation.errors.map((error) => error.message).join(' ')}`);
  const status = String(definition.status || 'draft');
  if (!EXPERIMENT_STATUSES.has(status)) throw new DomainValidationError(`Invalid experiment status: ${status}`);
  const now = Date.now();
  db.exec('BEGIN');
  try {
    const inserted = db.prepare(`INSERT INTO experiments(
      name, hypothesis, dimension, population_json, primary_metric, secondary_metrics_json,
      minimum_completed_per_variant, status, created_at, started_at, ended_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      validation.experiment.name, validation.experiment.hypothesis, validation.experiment.dimension,
      JSON.stringify(validation.experiment.population), validation.experiment.primaryMetric,
      JSON.stringify(validation.experiment.secondaryMetrics), validation.experiment.minimumCompletedPerVariant,
      status, now, status === 'active' ? now : null, status === 'completed' ? now : null,
    );
    const experimentId = Number(inserted.lastInsertRowid);
    const insertVariant = db.prepare('INSERT INTO experiment_variants(experiment_id, label, config_json) VALUES (?, ?, ?)');
    for (const variant of validation.experiment.variants) insertVariant.run(experimentId, variant.label, JSON.stringify(variant.config || {}));
    db.exec('COMMIT');
    return getExperiment(experimentId);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function setExperimentStatus(id, status) {
  const normalized = String(status || '');
  if (!EXPERIMENT_STATUSES.has(normalized)) throw new DomainValidationError(`Invalid experiment status: ${normalized || 'missing'}`);
  const current = getExperiment(id);
  if (!current) throw new DomainValidationError(`Experiment not found: ${id}`);
  if (current.status === normalized) return current;
  const allowed = (current.status === 'draft' && normalized === 'active')
    || (current.status === 'active' && normalized === 'completed');
  if (!allowed) throw new DomainValidationError(`Invalid experiment status transition: ${current.status} -> ${normalized}`);
  const now = Date.now();
  db.prepare(`UPDATE experiments SET status = ?, started_at = CASE WHEN ? = 'active' THEN COALESCE(started_at, ?) ELSE started_at END,
    ended_at = CASE WHEN ? = 'completed' THEN ? ELSE NULL END WHERE id = ?`)
    .run(normalized, normalized, now, normalized, now, Number(id));
  return getExperiment(id);
}

export function setExperimentMinimumCompletedPerVariant(id, minimumCompletedPerVariant) {
  const experiment = getExperiment(id);
  if (!experiment) throw new DomainValidationError(`Experiment not found: ${id}`);
  if (experiment.status === 'completed') throw new DomainValidationError('Completed experiment thresholds are historical and cannot be changed.');
  const minimum = Number(minimumCompletedPerVariant);
  if (!Number.isInteger(minimum) || minimum < 1) throw new DomainValidationError('minimumCompletedPerVariant must be a positive integer.');
  if (experiment.minimumCompletedPerVariant === minimum) return experiment;
  db.prepare('UPDATE experiments SET minimum_completed_per_variant = ? WHERE id = ?').run(minimum, Number(id));
  return getExperiment(id);
}

export function setExperimentSecondaryMetrics(id, secondaryMetrics) {
  const experiment = getExperiment(id);
  if (!experiment) throw new DomainValidationError(`Experiment not found: ${id}`);
  if (experiment.status === 'completed') throw new DomainValidationError('Completed experiment metrics are historical and cannot be changed.');
  const validation = validateExperimentDefinition({ ...experiment, secondaryMetrics });
  if (!validation.valid) throw new DomainValidationError(`Invalid experiment metrics: ${validation.errors.map((error) => error.message).join(' ')}`);
  const metrics = validation.experiment.secondaryMetrics;
  if (JSON.stringify(metrics) === JSON.stringify(experiment.secondaryMetrics)) return experiment;
  db.prepare('UPDATE experiments SET secondary_metrics_json = ? WHERE id = ?').run(JSON.stringify(metrics), Number(id));
  return getExperiment(id);
}

function experimentDefinition(experiment) {
  return {
    name: experiment.name, hypothesis: experiment.hypothesis, dimension: experiment.dimension,
    population: experiment.population, primaryMetric: experiment.primaryMetric,
    secondaryMetrics: experiment.secondaryMetrics, minimumCompletedPerVariant: experiment.minimumCompletedPerVariant,
    variants: experiment.variants.map((variant) => ({ label: variant.label, config: variant.config })), status: experiment.status,
  };
}

function compactHealthContext(now) {
  const summary = getAccountHealthSummary({ now });
  const components = summary.networkQuality?.components || {};
  return {
    health: {
      state: summary.health.state,
      reasons: (summary.health.reasons || []).map((reason) => ({ code: reason.code, level: reason.level, evidence: reason.evidence })),
      generatedAt: summary.generatedAt,
    },
    networkContext: {
      targetDiversity: components.targetDiversity?.uniqueTargets ?? 0,
      classDiversity: components.classDiversity?.uniqueClasses ?? 0,
      topicDiversity: components.topicDiversity?.uniqueTopics ?? 0,
      topTargetConcentration: components.topTargetConcentration?.rate ?? null,
      interactionYield: summary.interactionYield?.value ?? null,
      interactionYieldComponents: summary.interactionYield?.components || {},
    },
  };
}

function assignmentItem(queueItem, context = {}) {
  const candidate = getCandidate(queueItem.candidateKey);
  const draft = queueItem.draftId ? getDraft(queueItem.draftId) : getDraftByCandidate(queueItem.candidateKey);
  const relationship = queueItem.targetUsername ? getRelationshipProfile(queueItem.targetUsername) : null;
  const editorial = queueItem.publishedAt ? getPublicationEditorialProvenance(queueItem.id) : null;
  const editorialContext = editorial?.learningContext || {};
  return {
    ...queueItem,
    format: queueItem.pipeline,
    mediaType: draft?.editor?.media?.type || 'none',
    topicTags: [...new Set([
      ...(candidate?.niche?.tags || []),
      ...(draft?.editor?.semanticAnchors || []),
      ...(relationship?.primaryTopics || []),
      ...(editorialContext.editorialTopic ? [editorialContext.editorialTopic] : []),
    ])],
    targetClass: relationship?.classes || [],
    relationshipStage: relationship?.relationshipStage || '',
    relationshipStageBefore: relationship?.relationshipStage || '',
    replyArchetype: queueItem.replyArchetype || '',
    behavior: queueItem.behavior || legacyBehaviorDecision({ pipeline: queueItem.pipeline }),
    primaryPurpose: queueItem.behavior?.primaryPurpose || editorialContext.primaryPurpose || '',
    socialMode: queueItem.behavior?.socialMode || editorialContext.socialMode || '',
    affectStrategy: queueItem.behavior?.affectStrategy || editorialContext.affectStrategy || '',
    affectProvenance: queueItem.behavior?.affectProvenance || editorialContext.affectProvenance || '',
    informationDepth: queueItem.behavior?.informationDepth || editorialContext.informationDepth || '',
    conversationStage: queueItem.behavior?.conversationStage || editorialContext.conversationStage || '',
    personaModelVersion: queueItem.behavior?.personaModelVersion || editorialContext.personaModelVersion || '',
    replyPrimaryPurpose: queueItem.behavior?.primaryPurpose || '',
    replySocialMode: queueItem.behavior?.socialMode || '',
    replyAffectStrategy: queueItem.behavior?.affectStrategy || '',
    replyInformationDepth: queueItem.behavior?.informationDepth || '',
    replyConversationStage: queueItem.behavior?.conversationStage || '',
    replyPersonaModelVersion: queueItem.behavior?.personaModelVersion || '',
    targetUsername: queueItem.targetUsername || '',
    candidate, draft, relationship, editorial, ...context, ...editorialContext,
  };
}

export function assignExperimentVariant(candidateKey, experimentId, variantLabel, { context = {}, timingHistorySufficient = false, assignedAt = Date.now() } = {}) {
  const queueItem = getQueueItemByCandidate(candidateKey);
  if (!queueItem) throw new DomainValidationError(`Queue item not found: ${candidateKey}`);
  const experiment = getExperiment(experimentId);
  if (!experiment) throw new DomainValidationError(`Experiment not found: ${experimentId}`);
  if (experiment.status !== 'active') throw new DomainValidationError('Experiment assignment requires an active experiment.');
  if (queueItem.experimentVariantId != null) {
    const assigned = db.prepare('SELECT experiment_id, label FROM experiment_variants WHERE id = ?').get(Number(queueItem.experimentVariantId));
    if (assigned && Number(assigned.experiment_id) === experiment.id && String(assigned.label) === String(variantLabel)) return queueItem;
    throw new DomainValidationError('Queue item already has an experiment assignment; each item supports one declared experiment assignment.');
  }
  if (!['triage', 'researching', 'watching', 'drafting'].includes(queueItem.status)) {
    throw new DomainValidationError('Experiment assignment must happen before review, approval, or publication finalizes the treatment.');
  }
  const timestamp = Number(assignedAt);
  if (!Number.isFinite(timestamp) || timestamp <= 0) throw new DomainValidationError('Experiment assignedAt must be a positive timestamp.');
  const profile = queueItem.targetUsername ? getRelationshipProfile(queueItem.targetUsername) : null;
  const assignmentContext = {
    relationshipStageBefore: profile?.relationshipStage || '',
    followsYouBefore: Boolean(profile?.followsYou),
    mutualBefore: Boolean(profile?.mutual),
    targetClass: profile?.classes || [],
    primaryPurpose: queueItem.behavior?.primaryPurpose || '',
    socialMode: queueItem.behavior?.socialMode || '',
    affectStrategy: queueItem.behavior?.affectStrategy || '',
    affectProvenance: queueItem.behavior?.affectProvenance || '',
    informationDepth: queueItem.behavior?.informationDepth || '',
    conversationStage: queueItem.behavior?.conversationStage || '',
    personaModelVersion: queueItem.behavior?.personaModelVersion || '',
    replyPrimaryPurpose: queueItem.behavior?.primaryPurpose || '',
    replySocialMode: queueItem.behavior?.socialMode || '',
    replyAffectStrategy: queueItem.behavior?.affectStrategy || '',
    replyInformationDepth: queueItem.behavior?.informationDepth || '',
    replyConversationStage: queueItem.behavior?.conversationStage || '',
    replyPersonaModelVersion: queueItem.behavior?.personaModelVersion || '',
    ...context,
  };
  const validation = validateVariantAssignment(experimentDefinition(experiment), variantLabel, assignmentItem(queueItem, assignmentContext), {
    ...assignmentContext, timingHistorySufficient: timingHistorySufficient === true,
  });
  if (!validation.valid) throw new DomainValidationError(`Experiment assignment rejected: ${validation.errors.map((error) => error.message).join(' ')}`);
  const variant = experiment.variants.find((entry) => entry.label === variantLabel);
  return saveQueueItem({
    ...queueItem,
    experimentVariantId: variant.id,
    experimentAssignedAt: timestamp,
    experimentAssignment: {
      experimentId: experiment.id, variantLabel: variant.label, assignedAt: timestamp,
      assignmentPolicy: 'caller_selected', randomized: false, duplicatePairingRequired: false,
      context: assignmentContext, population: validation.population, ...compactHealthContext(timestamp),
    },
  });
}

export function listExperimentAssignments(experimentId) {
  return db.prepare(`SELECT q.*, v.label AS variant_label FROM queue_items q
    JOIN experiment_variants v ON v.id = q.experiment_variant_id
    WHERE v.experiment_id = ? ORDER BY q.experiment_assigned_at ASC, q.id ASC`).all(Number(experimentId)).map((row) => ({
    queueItem: decodeQueueItem(row), variantLabel: row.variant_label,
  }));
}

function contentObservationForAssignment(queueItem, variantLabel, windowMinutes) {
  const assignment = queueItem.experimentAssignment || {};
  const measurement = getPublicationMeasurements(queueItem.id).find((entry) => entry.windowMinutes === windowMinutes) || null;
  const ageAppropriate = measurement?.captureTiming?.ageAppropriate !== false;
  const editorialContext = measurement?.metadata?.editorial?.learningContext || {};
  const context = { ...(assignment.context || {}), ...editorialContext };
  return {
    variantLabel,
    completed: Boolean(measurement) && ageAppropriate,
    completionReason: measurement && !ageAppropriate ? 'measurement_not_age_appropriate' : null,
    completionDetails: measurement && !ageAppropriate ? { captureTiming: measurement.captureTiming } : null,
    item: assignmentItem(queueItem, context),
    context,
    measurement: measurement ? { ...measurement, publishedAt: queueItem.publishedAt } : null,
    health: measurement?.metadata?.health || assignment.health || null,
    networkContext: measurement?.metadata?.networkContext || assignment.networkContext || {},
    confounders: context,
  };
}

function networkObservationForAssignment(queueItem, variantLabel) {
  const assignment = queueItem.experimentAssignment || {};
  const editorialContext = getPublicationEditorialProvenance(queueItem.id)?.learningContext || {};
  const context = { ...(assignment.context || {}), ...editorialContext };
  const targetUsername = queueItem.targetUsername;
  const profile = targetUsername ? getRelationshipProfile(targetUsername) : null;
  const events = targetUsername ? allRelationshipEvents(targetUsername).filter((event) => event.occurredAt >= Number(queueItem.experimentAssignedAt || 0)) : [];
  const responses = queueItem.outputTweetId
    ? events.filter((event) => ['target_reply', 'target_quote', 'target_repost'].includes(event.eventType) && String(event.ourTweetId || '') === String(queueItem.outputTweetId))
    : [];
  const continued = events.some((event) => event.eventType === 'conversation_continued'
    || (event.eventType === 'our_reply' && event.metadata?.engagementKind === 'follow_up'));
  const beforeStage = String(context.relationshipStageBefore || '');
  const afterStage = String(profile?.relationshipStage || beforeStage);
  const beforeIndex = RELATIONSHIP_STAGES.indexOf(beforeStage);
  const afterIndex = RELATIONSHIP_STAGES.indexOf(afterStage);
  const targetVerified = queueItem.engagement?.send?.targetVerified !== false;
  const completed = queueItem.status === 'published' && targetVerified;
  return {
    variantLabel, completed, item: assignmentItem(queueItem, context), context,
    health: assignment.health || null, networkContext: assignment.networkContext || {}, confounders: context,
    network: {
      targetUsername, targetClass: context.targetClass || profile?.classes || [],
      topic: context.topic || getCandidate(queueItem.candidateKey)?.niche?.tags?.[0] || null,
      topicTags: context.topicTags || getCandidate(queueItem.candidateKey)?.niche?.tags || [],
      relationshipStageBefore: beforeStage,
      meaningfulInitialReplies: completed && queueItem.pipeline === 'reply' && queueItem.engagementKind === 'initial_reply' ? 1 : 0,
      authorResponses: responses.length ? 1 : 0,
      continuedConversations: continued ? 1 : 0,
      relationshipStageProgressions: beforeIndex >= 0 && afterIndex > beforeIndex ? 1 : 0,
      connectedTargetConversions: !['connected', 'mutual'].includes(beforeStage) && ['connected', 'mutual'].includes(afterStage) ? 1 : 0,
      newRecurringRelationships: beforeStage !== 'recurring' && afterStage === 'recurring' ? 1 : 0,
      relevantTargetFollows: context.followsYouBefore !== true && profile?.followsYou === true ? 1 : 0,
      newMutualConnections: context.mutualBefore !== true && profile?.mutual === true ? 1 : 0,
      meaningfulInteractions: completed ? 1 : 0,
      ...context,
    },
  };
}

export function getExperimentSummary(id, { windowMinutes = null } = {}) {
  const experiment = getExperiment(id);
  if (!experiment) throw new DomainValidationError(`Experiment not found: ${id}`);
  const definition = experimentDefinition(experiment);
  const assignments = listExperimentAssignments(experiment.id);
  if (NETWORK_EXPERIMENT_DIMENSIONS.has(experiment.dimension)) {
    return {
      experiment, kind: 'network',
      summary: summarizeExperiment(definition, assignments.map(({ queueItem, variantLabel }) => networkObservationForAssignment(queueItem, variantLabel))),
    };
  }
  const summarizeWindow = (value) => summarizeExperiment(definition,
    assignments.map(({ queueItem, variantLabel }) => contentObservationForAssignment(queueItem, variantLabel, value)));
  if (windowMinutes != null) {
    const value = Number(windowMinutes);
    if (!PUBLICATION_MEASUREMENT_WINDOWS.includes(value)) throw new DomainValidationError(`Unsupported experiment summary window: ${windowMinutes}.`);
    return { experiment, kind: 'content', windowMinutes: value, summary: summarizeWindow(value) };
  }
  return {
    experiment, kind: 'content',
    byWindow: Object.fromEntries(PUBLICATION_MEASUREMENT_WINDOWS.map((value) => [value, summarizeWindow(value)])),
  };
}

const LEARNED_SCOPE_SET = new Set(LEARNED_RULE_SCOPES);
const LEARNED_STATUS_SET = new Set(LEARNED_RULE_STATUSES);
const LEARNING_DIMENSION_DEFAULTS = Object.freeze({
  target_class: { scope: 'targeting', adjustmentTarget: 'target_score_component', adjustmentComponent: 'relationshipPotential', matchKey: 'targetClass' },
  target_score_bucket: { scope: 'targeting', adjustmentTarget: 'target_score_component', adjustmentComponent: 'relationshipPotential', matchKey: 'targetScoreBucket' },
  target_size_bucket: { scope: 'targeting', adjustmentTarget: 'target_score_component', adjustmentComponent: 'relationshipPotential', matchKey: 'targetSizeBucket' },
  relationship_stage: { scope: 'targeting', adjustmentTarget: 'target_score_component', adjustmentComponent: 'relationshipPotential', matchKey: 'relationshipStage' },
  reply_age_bucket: { scope: 'engagement', adjustmentTarget: 'engage_priority', adjustmentComponent: null, matchKey: 'replyAgeBucket' },
  reply_archetype: { scope: 'engagement', adjustmentTarget: 'engage_priority', adjustmentComponent: null, matchKey: 'replyArchetype' },
  conversation_saturation_bucket: { scope: 'health', adjustmentTarget: 'engage_priority', adjustmentComponent: null, matchKey: 'conversationSaturationBucket' },
  interaction_volume_bucket: { scope: 'health', adjustmentTarget: 'engage_priority', adjustmentComponent: null, matchKey: 'interactionVolumeBucket' },
  target_concentration_bucket: { scope: 'health', adjustmentTarget: 'engage_priority', adjustmentComponent: null, matchKey: 'targetConcentrationBucket' },
  archetype_repetition_bucket: { scope: 'health', adjustmentTarget: 'engage_priority', adjustmentComponent: null, matchKey: 'archetypeRepetitionBucket' },
  timing_bucket: { scope: 'timing', adjustmentTarget: 'scheduler_timing_preference', adjustmentComponent: null, matchKey: 'timingBucket' },
  format: { scope: 'format', adjustmentTarget: 'format_preference', adjustmentComponent: null, matchKey: 'format' },
  style: { scope: 'content', adjustmentTarget: 'content_preference', adjustmentComponent: null, matchKey: 'style' },
  hook_type: { scope: 'content', adjustmentTarget: 'content_preference', adjustmentComponent: null, matchKey: 'hookType' },
  media_type: { scope: 'content', adjustmentTarget: 'content_preference', adjustmentComponent: null, matchKey: 'mediaType' },
});

function decodeLearnedRule(row) {
  if (!row) return null;
  const recommendation = json(row.recommendation_json, {});
  const evidence = json(row.evidence_json, {});
  const proposed = Number(row.adjustment || 0);
  const status = row.status || 'suggested';
  const adjustment = {
    ...(recommendation.adjustment || {}),
    proposed,
    effective: status === 'accepted' ? proposed : 0,
    effectiveReason: status === 'accepted'
      ? 'explicitly_accepted'
      : status === 'retired'
        ? 'retired_rules_have_zero_production_effect'
        : 'suggested_rules_have_zero_production_effect',
  };
  return {
    id: Number(row.id),
    ruleId: recommendation.ruleId || `${row.scope}:${row.key}`,
    scope: row.scope,
    key: row.key,
    status,
    match: recommendation.match || {},
    finding: recommendation.finding || '',
    recommendation: recommendation.recommendation || '',
    primaryMetric: recommendation.primaryMetric || '',
    comparison: recommendation.comparison || null,
    evidence,
    adjustment,
    acceptance: recommendation.acceptance || { eligible: false, reasons: [] },
    mechanismTags: recommendation.mechanismTags || [],
    guardrails: recommendation.guardrails || {},
    source: recommendation.source || null,
    retirementReason: recommendation.retirementReason || '',
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
    acceptedAt: row.accepted_at == null ? null : Number(row.accepted_at),
    retiredAt: row.retired_at == null ? null : Number(row.retired_at),
  };
}

function encodeLearnedRecommendation(rule, source = rule.source || null) {
  return {
    ruleId: rule.ruleId || `${rule.scope}:${rule.key}`,
    match: rule.match || {},
    finding: rule.finding || '',
    recommendation: rule.recommendation || '',
    primaryMetric: rule.primaryMetric || '',
    comparison: rule.comparison || null,
    adjustment: rule.adjustment || {},
    acceptance: rule.acceptance || { eligible: false, reasons: [] },
    mechanismTags: rule.mechanismTags || [],
    guardrails: rule.guardrails || {},
    source,
    retirementReason: rule.retirementReason || '',
  };
}

export function getLearnedRule(id) {
  return decodeLearnedRule(db.prepare('SELECT * FROM learned_rules WHERE id = ?').get(Number(id)));
}

export function getLearnedRuleByKey(scope, key) {
  return decodeLearnedRule(db.prepare('SELECT * FROM learned_rules WHERE scope = ? AND key = ?').get(String(scope || ''), String(key || '')));
}

export function listLearnedRules({ status = null, scope = null, limit = 200 } = {}) {
  if (status && !LEARNED_STATUS_SET.has(status)) throw new DomainValidationError(`Invalid learned-rule status: ${status}`);
  if (scope && !LEARNED_SCOPE_SET.has(scope)) throw new DomainValidationError(`Invalid learned-rule scope: ${scope}`);
  const where = [];
  const params = [];
  if (status) { where.push('status = ?'); params.push(status); }
  if (scope) { where.push('scope = ?'); params.push(scope); }
  params.push(Math.max(1, Math.min(1000, Number(limit || 200))));
  return db.prepare(`SELECT * FROM learned_rules ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY updated_at DESC, id DESC LIMIT ?`).all(...params).map(decodeLearnedRule);
}

export function listAcceptedLearnedRules({ scope = null, limit = 500, includeSuspended = false } = {}) {
  const rules = listLearnedRules({ status: 'accepted', scope, limit });
  if (includeSuspended) return rules;
  const algorithmEvidence = listAlgorithmEvidenceEntries();
  return rules.filter((rule) => {
    const review = reviewLearnedRules([rule], {
      byRule: { [rule.ruleId]: currentReviewContext(rule) },
      algorithmEvidence,
    })[0];
    return review?.suspendEffect !== true;
  });
}

function persistLearnedRule(rule, { source = rule.source || null, allowAcceptedUpdate = false } = {}) {
  if (!rule || !LEARNED_SCOPE_SET.has(rule.scope) || !String(rule.key || '').trim()) throw new DomainValidationError('A valid learned rule is required.');
  const existing = getLearnedRuleByKey(rule.scope, rule.key);
  if (existing && existing.status !== 'suggested' && !allowAcceptedUpdate) {
    return { rule: existing, updated: false, reason: `existing_${existing.status}_rule_preserved` };
  }
  const now = Date.now();
  const recommendation = JSON.stringify(encodeLearnedRecommendation(rule, source));
  const evidence = JSON.stringify(rule.evidence || {});
  const evidenceState = String(rule.evidence?.state || 'insufficient');
  const adjustment = Number(rule.adjustment?.proposed || 0);
  if (existing) {
    db.prepare(`UPDATE learned_rules SET recommendation_json = ?, evidence_json = ?, evidence_state = ?, adjustment = ?,
      status = ?, updated_at = ?, accepted_at = ?, retired_at = ? WHERE id = ?`).run(
      recommendation, evidence, evidenceState, adjustment, rule.status || existing.status, now,
      rule.acceptedAt ?? existing.acceptedAt ?? null, rule.retiredAt ?? existing.retiredAt ?? null, existing.id,
    );
    return { rule: getLearnedRule(existing.id), updated: true, reason: 'updated' };
  }
  const inserted = db.prepare(`INSERT INTO learned_rules(
    scope, key, recommendation_json, evidence_json, evidence_state, adjustment, status,
    created_at, updated_at, accepted_at, retired_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    rule.scope, rule.key, recommendation, evidence, evidenceState, adjustment, rule.status || 'suggested',
    now, now, rule.acceptedAt ?? null, rule.retiredAt ?? null,
  );
  return { rule: getLearnedRule(Number(inserted.lastInsertRowid)), updated: true, reason: 'created' };
}

function learningDefaultsForExperiment(experiment) {
  const defaults = LEARNING_DIMENSION_DEFAULTS[experiment?.dimension];
  if (!defaults) throw new DomainValidationError(`No learned-strategy default exists for experiment dimension: ${experiment?.dimension || 'missing'}.`);
  return defaults;
}

function experimentSummaryForLearning(experiment, windowMinutes) {
  if (NETWORK_EXPERIMENT_DIMENSIONS.has(experiment.dimension)) return getExperimentSummary(experiment.id).summary;
  const value = Number(windowMinutes);
  if (!PUBLICATION_MEASUREMENT_WINDOWS.includes(value)) {
    throw new DomainValidationError(`Content/timing learning requires an explicit measurement window: ${PUBLICATION_MEASUREMENT_WINDOWS.join(', ')} minutes.`);
  }
  return getExperimentSummary(experiment.id, { windowMinutes: value }).summary;
}

function buildExperimentLearningCandidate(input = {}) {
  const experiment = getExperiment(Number(input.experimentId));
  if (!experiment) throw new DomainValidationError(`Experiment not found: ${input.experimentId}`);
  const baselineLabel = String(input.baselineLabel || '').trim();
  const comparisonLabel = String(input.comparisonLabel || '').trim();
  if (!baselineLabel || !comparisonLabel || baselineLabel === comparisonLabel) {
    throw new DomainValidationError('Learning refresh requires distinct explicit baselineLabel and comparisonLabel values.');
  }
  const defaults = learningDefaultsForExperiment(experiment);
  const summary = experimentSummaryForLearning(experiment, input.windowMinutes);
  const scope = String(input.scope || defaults.scope);
  const adjustmentTarget = String(input.adjustmentTarget || defaults.adjustmentTarget);
  const adjustmentComponent = input.adjustmentComponent ?? defaults.adjustmentComponent;
  const key = String(input.key || `experiment:${experiment.id}:${experiment.dimension}:${comparisonLabel}`);
  const match = input.match && typeof input.match === 'object' && !Array.isArray(input.match)
    ? input.match
    : { [defaults.matchKey]: comparisonLabel };
  const candidate = createExperimentLearnedRuleCandidate(summary, {
    scope,
    key,
    baselineLabel,
    comparisonLabel,
    adjustmentTarget,
    ...(adjustmentComponent ? { adjustmentComponent } : {}),
    match,
    mechanismTags: Array.isArray(input.mechanismTags) ? input.mechanismTags : [],
    outlierDominated: input.outlierDominated === true,
    requiresBroadSupport: input.requiresBroadSupport === true,
    support: input.support,
    minimumSampleSize: input.minimumSampleSize,
    higherIsBetter: input.higherIsBetter,
    proposedAdjustment: input.proposedAdjustment,
  });
  const source = {
    kind: 'experiment',
    experimentId: experiment.id,
    dimension: experiment.dimension,
    windowMinutes: NETWORK_EXPERIMENT_DIMENSIONS.has(experiment.dimension) ? null : Number(input.windowMinutes),
    request: {
      scope,
      key,
      baselineLabel,
      comparisonLabel,
      adjustmentTarget,
      adjustmentComponent: adjustmentComponent || null,
      match,
      mechanismTags: Array.isArray(input.mechanismTags) ? input.mechanismTags : [],
      outlierDominated: input.outlierDominated === true,
      requiresBroadSupport: input.requiresBroadSupport === true,
      support: input.support || null,
      minimumSampleSize: input.minimumSampleSize ?? null,
      higherIsBetter: input.higherIsBetter,
      proposedAdjustment: input.proposedAdjustment,
    },
  };
  return { experiment, summary, candidate, source };
}

export function refreshLearnedRuleSuggestion(input = {}) {
  const built = buildExperimentLearningCandidate(input);
  if (!built.candidate.created) return { ...built, persisted: null };
  const rule = { ...built.candidate.rule, source: built.source };
  const persisted = persistLearnedRule(rule, { source: built.source });
  return { ...built, candidate: { ...built.candidate, rule }, persisted };
}

export function acceptLearnedRule(id, { at = Date.now() } = {}) {
  const current = getLearnedRule(id);
  if (!current) throw new DomainValidationError(`Learned rule not found: ${id}`);
  const next = transitionLearnedRule(current, 'accepted', { at });
  return persistLearnedRule(next, { source: current.source, allowAcceptedUpdate: true }).rule;
}

export function retireLearnedRule(id, { at = Date.now(), reason = '' } = {}) {
  const current = getLearnedRule(id);
  if (!current) throw new DomainValidationError(`Learned rule not found: ${id}`);
  const next = transitionLearnedRule(current, 'retired', { at, reason });
  return persistLearnedRule(next, { source: current.source, allowAcceptedUpdate: true }).rule;
}

function ledgerTag(title) {
  return String(title || '')
    .replace(/^\d+(?:\.\d+)*\s*/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function listAlgorithmEvidenceEntries() {
  try {
    const text = fs.readFileSync(path.join(MODULE_DIR, 'docs/ALGORITHM_EVIDENCE_LEDGER.md'), 'utf8');
    const headings = [...text.matchAll(/^###\s+(.+)$/gm)];
    return headings.map((match, index) => {
      const start = match.index + match[0].length;
      const end = index + 1 < headings.length ? headings[index + 1].index : text.length;
      const section = text.slice(start, end);
      const statusMatch = section.match(/\*\*Status:\*\*\s+`?([A-Z_]+)`?/);
      if (!statusMatch) return null;
      const title = match[1].trim();
      const tag = ledgerTag(title);
      return { id: tag, key: tag, tag, title, status: statusMatch[1], materiallyChanged: false };
    }).filter(Boolean);
  } catch {
    return [];
  }
}

function currentReviewContext(rule) {
  const source = rule.source;
  if (!source || source.kind !== 'experiment') return {};
  try {
    const request = source.request || {};
    const built = buildExperimentLearningCandidate({
      experimentId: source.experimentId,
      windowMinutes: source.windowMinutes,
      ...request,
    });
    if (!built.candidate.created) return { stale: true };
    return {
      newerRelevantObservations: Math.max(0, Number(built.candidate.rule.evidence?.sampleSize || 0) - Number(rule.evidence?.sampleSize || 0)),
      newerAdjustment: Number(built.candidate.rule.adjustment?.proposed || 0),
    };
  } catch {
    return { stale: true };
  }
}

export function getLearningOverview({ algorithmEvidence = null, limit = 500 } = {}) {
  const rules = listLearnedRules({ limit });
  const byRule = Object.fromEntries(rules.map((rule) => [rule.ruleId, currentReviewContext(rule)]));
  const evidenceEntries = Array.isArray(algorithmEvidence) ? algorithmEvidence : listAlgorithmEvidenceEntries();
  const reviews = reviewLearnedRules(rules, { byRule, algorithmEvidence: evidenceEntries });
  const reviewByRule = Object.fromEntries(reviews.map((review) => [review.ruleId, review]));
  return {
    rules: rules.map((rule) => ({ ...rule, review: reviewByRule[rule.ruleId] || null })),
    suggested: rules.filter((rule) => rule.status === 'suggested').length,
    accepted: rules.filter((rule) => rule.status === 'accepted').length,
    retired: rules.filter((rule) => rule.status === 'retired').length,
    algorithmEvidence: evidenceEntries,
  };
}

function decodeDraft(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    candidateKey: row.candidate_key,
    hook: row.hook,
    insight: row.insight,
    evidence: row.evidence,
    action: row.action,
    body: row.body,
    threadParts: json(row.thread_parts_json, []),
    editor: json(row.editor_json, {}),
    gates: json(row.gate_json, {}),
    qualityScore: Number(row.quality_score || 0),
    status: row.status,
    scheduledAt: row.scheduled_at,
    publishedTweetId: row.published_tweet_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function draftApprovalInvalidationReason(queueItem, draft) {
  if (!getQueueApprovalAuthority(queueItem)) return '';
  const snapshot = queueItem.approvalSnapshot || {};
  if (!snapshot.contentHash || !snapshot.mediaHash || !snapshot.gateHash) {
    return 'approved draft changed without a complete approval snapshot';
  }
  const fingerprint = computeApprovalFingerprint(queueItem, draft, getCandidate(queueItem.candidateKey));
  if (fingerprint.contentHash !== snapshot.contentHash) return 'draft text or thread changed after approval';
  if (fingerprint.mediaHash !== snapshot.mediaHash) return 'draft media changed after approval';
  if (fingerprint.gateHash !== snapshot.gateHash) return 'draft approval gates changed after approval';
  if (snapshot.evidenceReviewHash && fingerprint.evidenceReviewHash !== snapshot.evidenceReviewHash) {
    return 'draft cited evidence or content review changed after approval';
  }
  return '';
}

export function hasCurrentHumanReplyApproval(queueItem, draft = null) {
  if (!queueItem?.humanApprovedAt || !String(queueItem.approvedText || '').trim() || !String(queueItem.targetTweetId || '').trim()
    || queueItem.approvalInvalidatedAt != null) return false;
  const current = draft || getDraftByCandidate(queueItem.candidateKey);
  return Boolean(current?.status === 'ready' && current.id === queueItem.draftId && current.body === queueItem.approvedText
    && !draftApprovalInvalidationReason({ ...queueItem, status: 'approved' }, current));
}

export function saveDraft(draft, { expectedUpdatedAt = draft.updatedAt } = {}) {
  return runStoreTransaction(() => {
    const existing = draft.id
      ? db.prepare('SELECT * FROM drafts WHERE id = ?').get(draft.id)
      : db.prepare('SELECT * FROM drafts WHERE candidate_key = ?').get(draft.candidateKey);
    if (draft.id && (!existing || existing.candidate_key !== draft.candidateKey)) throw new DomainValidationError('Draft identity changed or no longer exists.');
    if (existing && expectedUpdatedAt != null && Number(existing.updated_at) !== Number(expectedUpdatedAt)) {
      throw new DomainValidationError('Draft changed while the operation was in progress; reload before saving.', { code: 'DRAFT_CONFLICT', status: 409 });
    }
    const now = Math.max(Date.now(), Number(existing?.updated_at || 0) + 1);
    const queueItem = getQueueItemByCandidate(draft.candidateKey);
    if (existing && (existing.status === 'published' || existing.published_tweet_id || ['publishing', 'published', 'unresolved'].includes(queueItem?.status))) {
      const sameContent = String(draft.body || '') === String(existing.body || '')
        && JSON.stringify(draft.threadParts || []) === existing.thread_parts_json
        && JSON.stringify(draft.editor || {}) === existing.editor_json;
      if (!sameContent || draft.status !== 'published' || !draft.publishedTweetId
        || (existing.published_tweet_id && String(existing.published_tweet_id) !== String(draft.publishedTweetId))) {
        throw new DomainValidationError('Claimed or published draft content is immutable; reconcile the publication before editing.', { status: 409 });
      }
      if (existing.status === 'published') return getDraft(existing.id);
    }
    const invalidationReason = draftApprovalInvalidationReason(queueItem, draft);
    if (invalidationReason) {
      invalidateQueueApproval(draft.candidateKey, { actor: 'system', reason: invalidationReason });
    }
    if (existing) {
      db.prepare(`UPDATE drafts SET hook = ?, insight = ?, evidence = ?, action = ?, body = ?,
        thread_parts_json = ?, editor_json = ?, gate_json = ?, quality_score = ?, status = ?,
        scheduled_at = ?, published_tweet_id = ?, updated_at = ? WHERE id = ?`).run(
        draft.hook || '', draft.insight || '', draft.evidence || '', draft.action || '', draft.body || '',
        JSON.stringify(draft.threadParts || []), JSON.stringify(draft.editor || {}), JSON.stringify(draft.gates || {}),
        Number(draft.qualityScore || 0), draft.status || 'draft', draft.scheduledAt || null,
        draft.publishedTweetId || null, now, existing.id,
      );
      return getDraft(existing.id);
    }

    const result = db.prepare(`INSERT INTO drafts (
      candidate_key, hook, insight, evidence, action, body, thread_parts_json, editor_json, gate_json,
      quality_score, status, scheduled_at, published_tweet_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      draft.candidateKey, draft.hook || '', draft.insight || '', draft.evidence || '', draft.action || '',
      draft.body || '', JSON.stringify(draft.threadParts || []), JSON.stringify(draft.editor || {}), JSON.stringify(draft.gates || {}),
      Number(draft.qualityScore || 0), draft.status || 'draft', draft.scheduledAt || null,
      draft.publishedTweetId || null, now, now,
    );
    return getDraft(Number(result.lastInsertRowid));
  });
}

export function getDraft(id) {
  return decodeDraft(db.prepare('SELECT * FROM drafts WHERE id = ?').get(id));
}

export function getDraftByCandidate(key) {
  if (!key || typeof key !== 'string' || !key.trim()) return null;
  return decodeDraft(db.prepare('SELECT * FROM drafts WHERE candidate_key = ?').get(key));
}

export function deleteDraft(id) {
  return runStoreTransaction(() => {
    const draft = getDraft(Number(id));
    const queueItem = draft ? getQueueItemByCandidate(draft.candidateKey) : null;
    if (draft?.status === 'published' || draft?.publishedTweetId || ['publishing', 'published', 'unresolved'].includes(queueItem?.status)) {
      throw new DomainValidationError('Claimed or published drafts cannot be deleted.');
    }
    db.prepare('DELETE FROM drafts WHERE id = ?').run(Number(id));
  });
}

export function listDrafts({ status, limit = 100 } = {}) {
  const rows = status
    ? db.prepare('SELECT * FROM drafts WHERE status = ? ORDER BY updated_at DESC LIMIT ?').all(status, limit)
    : db.prepare('SELECT * FROM drafts ORDER BY updated_at DESC LIMIT ?').all(limit);
  return rows.map(decodeDraft);
}

export function listRecentPublishedContent({ kind = 'main', limit = 20, excludeCandidateKey = null } = {}) {
  const routeClause = kind === 'reply'
    ? `(q.pipeline = 'reply' OR ((q.pipeline IS NULL OR q.pipeline = 'triage')
        AND EXISTS (SELECT 1 FROM candidate_actions a WHERE a.candidate_key = d.candidate_key AND a.action = 'reply')
        AND NOT EXISTS (SELECT 1 FROM candidate_actions a WHERE a.candidate_key = d.candidate_key AND a.action IN ('direct', 'quote'))))`
    : `(q.pipeline IN ('original', 'quote', 'thread') OR ((q.pipeline IS NULL OR q.pipeline = 'triage')
        AND EXISTS (SELECT 1 FROM candidate_actions a WHERE a.candidate_key = d.candidate_key AND a.action IN ('direct', 'quote')))
        OR (q.pipeline IS NULL AND d.status = 'published'
          AND NOT EXISTS (SELECT 1 FROM candidate_actions a WHERE a.candidate_key = d.candidate_key)))`;
  const where = [routeClause, "(q.status IN ('approved', 'published') OR d.status = 'published' OR COALESCE(q.output_tweet_id, '') <> '')"];
  const params = [];
  if (excludeCandidateKey) {
    where.push('d.candidate_key <> ?');
    params.push(excludeCandidateKey);
  }
  params.push(Math.max(1, Math.min(100, Number(limit || 20))));
  const rows = db.prepare(`SELECT d.*, q.pipeline AS queue_pipeline, q.published_at AS queue_published_at, q.updated_at AS queue_updated_at
    FROM drafts d LEFT JOIN queue_items q ON q.candidate_key = d.candidate_key
    WHERE ${where.join(' AND ')}
    ORDER BY MAX(d.updated_at, COALESCE(q.published_at, 0), COALESCE(q.updated_at, 0)) DESC LIMIT ?`).all(...params);
  return rows.map((row) => {
    const draft = decodeDraft(row);
    const pipeline = row.queue_pipeline && row.queue_pipeline !== 'triage'
      ? row.queue_pipeline
      : (kind === 'reply' ? 'reply' : 'original');
    const text = pipeline === 'thread' ? String(draft.threadParts?.[0] || '') : String(draft.body || '');
    const updatedAt = Math.max(
      Number(draft.updatedAt || 0),
      Number(row.queue_published_at || 0),
      Number(row.queue_updated_at || 0),
    ) || null;
    return { candidateKey: draft.candidateKey, pipeline, text, updatedAt };
  }).filter((item) => item.text.trim());
}

export function setAppState(key, value) {
  db.prepare(`INSERT INTO app_state(key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, String(value));
}

export function getAppState(key, fallback = null) {
  return db.prepare('SELECT value FROM app_state WHERE key = ?').get(key)?.value ?? fallback;
}

const GROWTH_PRODUCT_POLICY_KEY = 'growth_product_policy_v1';
const GROWTH_ANALYSIS_STATE_KEY = 'growth_performance_analysis_v1';
const GROWTH_FOLLOWERS_STATE_KEY = 'growth_follower_observation_v1';
const GROWTH_FOLLOWER_HISTORY_KEY = 'growth_follower_history_v1';

export function getGrowthProductPolicy() {
  const raw = getAppState(GROWTH_PRODUCT_POLICY_KEY, null);
  return raw ? validateGrowthPolicy(json(raw, {})) : validateGrowthPolicy(DEFAULT_GROWTH_POLICY);
}

export function saveGrowthProductPolicy(patch) {
  const next = mergeGrowthPolicy(getGrowthProductPolicy(), patch);
  setAppState(GROWTH_PRODUCT_POLICY_KEY, JSON.stringify(next));
  return next;
}

function latestObservedAccountMetrics(now) {
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) return null;
  return db.prepare('SELECT * FROM account_metrics WHERE captured_at <= ? ORDER BY captured_at DESC LIMIT 1')
    .get(timestamp) || null;
}

export function getFreshGrowthFollowerObservation({ now = Date.now() } = {}) {
  const timestamp = Number(now);
  const freshWindow = 14 * 86_400_000;
  const isFresh = (capturedAt) => Number.isFinite(capturedAt)
    && timestamp >= capturedAt && timestamp - capturedAt < freshWindow;
  // App-state evidence is listed first, so an exact capture-time tie keeps that source.
  const candidates = [];
  const recent = json(getAppState(GROWTH_FOLLOWERS_STATE_KEY, null), null);
  const recentAt = Number(recent?.observedAt);
  if (recent && Number.isInteger(recent.followers) && isFresh(recentAt)) {
    candidates.push({ followers: recent.followers, observedAt: recentAt, source: recent.source });
  }
  const account = latestObservedAccountMetrics(timestamp);
  const accountAt = Number(account?.captured_at);
  const accountFollowers = account?.followers == null ? NaN : Number(account.followers);
  if (Number.isFinite(accountFollowers) && isFresh(accountAt)) {
    candidates.push({ followers: accountFollowers, observedAt: accountAt, source: 'observed_account_metrics' });
  }
  if (!candidates.length) return null;
  return candidates.reduce((newest, candidate) => (candidate.observedAt > newest.observedAt ? candidate : newest));
}

export function recordGrowthFollowerObservation({ followers, observedAt = Date.now(), source = 'authenticated_x_profile' } = {}) {
  if ((typeof followers !== 'number' && typeof followers !== 'string')
    || (typeof followers === 'string' && !followers.trim())) {
    throw new DomainValidationError('Observed follower count must be a nonnegative integer.');
  }
  const count=Number(followers), at=Number(observedAt), now=Date.now();
  if (!Number.isInteger(count) || count < 0 || count > 1_000_000_000) throw new DomainValidationError('Observed follower count must be a nonnegative integer.');
  if (!Number.isSafeInteger(at) || at > now + 60_000 || at < now - 10 * 60_000) {
    throw new DomainValidationError('Follower observation must use the actual capture time within the last ten minutes.');
  }
  return runStoreTransaction(() => {
    const previous = json(getAppState(GROWTH_FOLLOWERS_STATE_KEY), null);
    if (previous && Number(previous.observedAt) > at) throw new DomainValidationError('Cannot overwrite newer observed follower evidence.');
    const next = { followers: count, observedAt: at, source };
    const history = readGrowthFollowerHistory(previous);
    if (!history.some((entry) => entry.observedAt === at)) history.push(next);
    history.sort((a, b) => a.observedAt - b.observedAt);
    setAppState(GROWTH_FOLLOWER_HISTORY_KEY, JSON.stringify(history.slice(-365)));
    setAppState(GROWTH_FOLLOWERS_STATE_KEY, JSON.stringify(next));
    return next;
  });
}

function readGrowthFollowerHistory(previous = json(getAppState(GROWTH_FOLLOWERS_STATE_KEY), null)) {
  const saved = json(getAppState(GROWTH_FOLLOWER_HISTORY_KEY), []);
  const valid = (entry) => Number.isSafeInteger(entry?.observedAt)
    && Number.isInteger(entry.followers) && entry.followers >= 0;
  const history = Array.isArray(saved) ? saved.filter(valid) : [];
  if (valid(previous) && !history.some((entry) => entry.observedAt === previous.observedAt)) history.push(previous);
  return history;
}

export function listGrowthFollowerHistory({ since = 0, limit = 90 } = {}) {
  const cutoff = Number(since);
  const count = Number(limit);
  if (!Number.isFinite(cutoff) || !Number.isSafeInteger(count) || count < 0) {
    throw new DomainValidationError('Follower history requires a numeric cutoff and nonnegative integer limit.');
  }
  if (!count) return [];
  const observations = db.prepare(`SELECT followers, captured_at AS observedAt, 'observed_account_metrics' AS source
    FROM account_metrics WHERE captured_at >= ? ORDER BY captured_at DESC LIMIT ?`).all(cutoff, count);
  const byTime = new Map(observations.map((entry) => [entry.observedAt, { ...entry }]));
  for (const entry of readGrowthFollowerHistory()) {
    if (entry.observedAt >= cutoff) byTime.set(entry.observedAt, entry);
  }
  return [...byTime.values()].sort((a, b) => a.observedAt - b.observedAt).slice(-count);
}

export function getGrowthProductPolicyView() {
  const policy = getGrowthProductPolicy();
  const observation = getFreshGrowthFollowerObservation();
  return {
    policy,
    audience: audienceTier(observation?.followers ?? NaN, policy),
    accountMetricsCapturedAt: observation?.observedAt || null,
    followerObservationSource: observation?.source || null,
    personaModel: getActivePersonaForGrowthPolicy(),
  };
}

function getActivePersonaForGrowthPolicy() {
  // Dedicated persona settings are authoritative. This is an explicit pointer,
  // not a competing copy of voice or private personality details.
  return { settingsRoute: '/settings/persona', source: 'active_persona_model' };
}

export function getGrowthPerformanceAnalysis() {
  return json(getAppState(GROWTH_ANALYSIS_STATE_KEY, null), null);
}

export function refreshGrowthPerformanceAnalysis({ now = Date.now() } = {}) {
  const policy = getGrowthProductPolicy();
  if (!policy.learning.enabled) return { disabled: true, previous: getGrowthPerformanceAnalysis() };
  const lookbackMs = policy.learning.lookbackDays * 86_400_000;
  const since = now - lookbackMs;
  const snapshot = getPerformanceSnapshot(-1, { since, until: now });
  const attempts = db.prepare(`SELECT a.*, q.target_username FROM publication_attempts a
    LEFT JOIN queue_items q ON q.id = a.queue_item_id
    WHERE a.state = 'confirmed_published' AND a.created_at BETWEEN ? AND ?
    ORDER BY a.created_at DESC, a.id DESC`).all(since, now)
    .map((row) => ({ ...decodePublicationAttempt(row), targetUsername: row.target_username }));
  // A later public-count capture can omit fields observed in the private drawer.
  const conversions = db.prepare(`SELECT
    (SELECT profile_visits FROM post_metrics WHERE tweet_id = ? AND captured_at BETWEEN ? AND ?
      AND profile_visits IS NOT NULL ORDER BY captured_at DESC LIMIT 1) AS profile_visits,
    (SELECT new_follows FROM post_metrics WHERE tweet_id = ? AND captured_at BETWEEN ? AND ?
      AND new_follows IS NOT NULL ORDER BY captured_at DESC LIMIT 1) AS new_follows`);
  for (const post of snapshot.posts) {
    if (post.profile_visits != null && post.new_follows != null) continue;
    const observed = conversions.get(post.tweet_id, since, now, post.tweet_id, since, now);
    post.profile_visits ??= observed.profile_visits;
    post.new_follows ??= observed.new_follows;
  }
  const relationshipEvents = db.prepare(`SELECT * FROM relationship_events
    WHERE event_type = 'target_reply' AND occurred_at BETWEEN ? AND ?
    ORDER BY occurred_at ASC, id ASC`).all(since, now).map(decodeRelationshipEvent);
  const report = analyzeGrowthPerformance({ metrics: snapshot.posts, attempts, relationshipEvents,
    followerHistory: listGrowthFollowerHistory({ since }), policy, now });
  return saveGrowthPerformanceAnalysis(report);
}

export function saveGrowthPerformanceAnalysis(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report) || !Number.isFinite(report.generatedAt)) {
    throw new DomainValidationError('Performance analysis requires a generatedAt and a structured report.');
  }
  const existing = getGrowthPerformanceAnalysis();
  const revision = Number(existing?.revision || 0) + 1;
  const saved = { ...report, revision };
  setAppState(GROWTH_ANALYSIS_STATE_KEY, JSON.stringify(saved));
  return saved;
}

export function getGrowthOperatorMemoryCheckpoint() {
  const review = json(getAppState(GROWTH_OPERATOR_MEMORY_REVIEW_STATE_KEY, null), {}) || {};
  const lastReviewedAt = Number(review.reviewedAt || 0);
  const actionFilter = "action IN ('reply', 'quote', 'repost', 'direct')";
  const interactionCount = Number(db.prepare(`SELECT COUNT(*) AS count FROM candidate_actions
    WHERE ${actionFilter} AND created_at > ?`).get(lastReviewedAt).count || 0);
  const recentInteractions = db.prepare(`SELECT candidate_key, action, output_tweet_id, output_url, created_at
    FROM candidate_actions WHERE ${actionFilter} AND created_at > ?
    ORDER BY created_at DESC LIMIT 5`).all(lastReviewedAt).map((row) => ({
    candidateKey: row.candidate_key,
    action: row.action,
    outputTweetId: row.output_tweet_id || null,
    outputUrl: row.output_url || null,
    createdAt: Number(row.created_at || 0),
  }));
  return {
    interactionCount,
    reviewState: interactionCount >= 5 ? 'required' : interactionCount >= 4 ? 'check_now' : 'not_due',
    lastReview: lastReviewedAt ? {
      reviewedAt: lastReviewedAt,
      result: review.result || null,
      note: review.note || '',
    } : null,
    recentInteractions,
  };
}

export function recordGrowthOperatorMemoryReview({ result, note = '', reviewedAt = Date.now() } = {}) {
  const normalizedResult = String(result || '');
  if (!GROWTH_OPERATOR_MEMORY_REVIEW_RESULTS.has(normalizedResult)) {
    throw new DomainValidationError(`Invalid memory review result: ${normalizedResult || 'missing'}.`);
  }
  const timestamp = Number(reviewedAt);
  if (!Number.isFinite(timestamp) || timestamp <= 0) throw new DomainValidationError('Memory review reviewedAt must be a positive timestamp.');
  if (timestamp > Date.now()) throw new DomainValidationError('Memory review reviewedAt cannot be in the future.');
  setAppState(GROWTH_OPERATOR_MEMORY_REVIEW_STATE_KEY, JSON.stringify({
    reviewedAt: timestamp,
    result: normalizedResult,
    note: String(note || '').trim(),
  }));
  return getGrowthOperatorMemoryCheckpoint();
}

export function getNicheProfile() {
  const stored = db.prepare('SELECT value FROM app_state WHERE key = ?').get(NICHE_PROFILE_STATE_KEY)?.value;
  let updatedAt = null;
  if (stored) {
    try { updatedAt = Number(JSON.parse(stored)?.updatedAt || 0) || null; } catch {}
  }
  return {
    profile: getActiveNicheProfile(),
    customized: Boolean(stored),
    updatedAt,
    revision: getNicheProfileRevision(),
    classifierVersion: CANDIDATE_CLASSIFIER_VERSION,
  };
}

export function saveNicheProfile(profile) {
  const normalized = setActiveNicheProfile(profile || {});
  const updatedAt = Date.now();
  const revision = bumpNicheProfileRevision();
  db.prepare(`INSERT INTO app_state(key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(NICHE_PROFILE_STATE_KEY, JSON.stringify({ profile: normalized, revision, updatedAt }));
  const classification = rescoreCandidateClassifications({ staleOnly: true });
  return {
    profile: normalized,
    customized: true,
    updatedAt,
    revision,
    classifierVersion: CANDIDATE_CLASSIFIER_VERSION,
    classification,
  };
}

export function resetNicheProfile() {
  db.prepare('DELETE FROM app_state WHERE key = ?').run(NICHE_PROFILE_STATE_KEY);
  const profile = setActiveNicheProfile(getDefaultNicheProfile());
  const revision = bumpNicheProfileRevision();
  const classification = rescoreCandidateClassifications({ staleOnly: true });
  return {
    profile,
    customized: false,
    updatedAt: null,
    revision,
    classifierVersion: CANDIDATE_CLASSIFIER_VERSION,
    classification,
  };
}

export function saveGrowthFocusObjective(objective) {
  const selectedObjective = String(objective || '');
  if (!GROWTH_FOCUS_OBJECTIVES.includes(selectedObjective)) {
    throw new DomainValidationError(`Unsupported Growth Focus objective: ${selectedObjective || 'missing'}.`);
  }
  const profile = setActiveNicheProfile({ ...getActiveNicheProfile(), defaultObjective: selectedObjective });
  const updatedAt = Date.now();
  const revision = getNicheProfileRevision();
  db.prepare(`INSERT INTO app_state(key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(NICHE_PROFILE_STATE_KEY, JSON.stringify({ profile, revision, updatedAt }));
  return {
    profile,
    customized: true,
    updatedAt,
    revision,
    classifierVersion: CANDIDATE_CLASSIFIER_VERSION,
  };
}

function requireSourceSnapshotKind(kind) {
  const value = String(kind || '');
  if (!SOURCE_SNAPSHOT_KIND_SET.has(value)) throw new DomainValidationError(`Unsupported source snapshot kind: ${value || 'missing'}.`);
  return value;
}

function parseAppStateJson(key, fallback) {
  return json(getAppState(key, JSON.stringify(fallback)), fallback);
}

export function saveDiscoverSnapshot(kind, candidates = [], fetchedAt = Date.now()) {
  const snapshotKind = requireSourceSnapshotKind(kind);
  const timestamp = Number(fetchedAt);
  if (!Number.isFinite(timestamp) || timestamp <= 0) throw new DomainValidationError('Discover snapshot fetchedAt must be a positive timestamp.');
  const keys = [...new Set((Array.isArray(candidates) ? candidates : []).map((candidate) => candidateKey(candidate)).filter(Boolean))];
  setAppState(`${DISCOVER_SNAPSHOT_PREFIX}${snapshotKind}`, JSON.stringify({ fetchedAt: timestamp, keys }));
  setAppState(`${DISCOVER_REFRESH_STATUS_PREFIX}${snapshotKind}`, JSON.stringify({ attemptedAt: timestamp, error: null }));
  return getDiscoverSnapshot(snapshotKind);
}

export function recordDiscoverSnapshotError(kind, error, attemptedAt = Date.now()) {
  const snapshotKind = requireSourceSnapshotKind(kind);
  const timestamp = Number(attemptedAt);
  if (!Number.isFinite(timestamp) || timestamp <= 0) throw new DomainValidationError('Discover refresh attemptedAt must be a positive timestamp.');
  const message = String(error?.message || error || 'Source refresh failed.');
  setAppState(`${DISCOVER_REFRESH_STATUS_PREFIX}${snapshotKind}`, JSON.stringify({ attemptedAt: timestamp, error: message }));
  return { kind: snapshotKind, attemptedAt: timestamp, error: message };
}

export function getDiscoverSnapshot(kind) {
  const snapshotKind = requireSourceSnapshotKind(kind);
  const canonicalKey = `${DISCOVER_SNAPSHOT_PREFIX}${snapshotKind}`;
  let stored = parseAppStateJson(canonicalKey, null);
  let legacy = false;
  if (!stored || !Array.isArray(stored.keys)) {
    const legacyKind = LEGACY_DISCOVER_KIND[snapshotKind];
    stored = legacyKind ? parseAppStateJson(`${DISCOVER_SNAPSHOT_PREFIX}${legacyKind}`, null) : null;
    legacy = Boolean(stored && Array.isArray(stored.keys));
  }
  const status = parseAppStateJson(`${DISCOVER_REFRESH_STATUS_PREFIX}${snapshotKind}`, {});
  const keys = Array.isArray(stored?.keys) ? stored.keys : [];
  return {
    kind: snapshotKind,
    fetchedAt: Number(stored?.fetchedAt || 0) || null,
    candidates: keys.map((key) => getCandidate(key)).filter(Boolean),
    lastRefreshAttemptAt: Number(status?.attemptedAt || 0) || null,
    error: status?.error ? String(status.error) : null,
    legacyFallback: legacy,
  };
}

export function getCandidateSourceKinds(candidateKeyValue) {
  const candidateKeyText = String(candidateKeyValue || '').trim();
  if (!candidateKeyText) return [];
  const hasObservation = db.prepare(`SELECT 1 FROM source_observations
    WHERE candidate_key = ? AND snapshot_kind = ? AND observed_at = ? LIMIT 1`);
  const sourceKinds = [];
  for (const snapshotKind of SOURCE_SNAPSHOT_KINDS) {
    const stored = parseAppStateJson(`${DISCOVER_SNAPSHOT_PREFIX}${snapshotKind}`, null);
    const fetchedAt = Number(stored?.fetchedAt || 0);
    const keys = Array.isArray(stored?.keys) ? stored.keys : [];
    if (!fetchedAt || !keys.includes(candidateKeyText)) continue;
    if (hasObservation.get(candidateKeyText, snapshotKind, fetchedAt)) sourceKinds.push(snapshotKind);
  }
  return sourceKinds;
}

export function recordSourceObservations(observations = []) {
  const values = Array.isArray(observations) ? observations : [];
  if (!values.length) return [];
  const statement = db.prepare(`INSERT OR IGNORE INTO source_observations(
    candidate_key, snapshot_kind, observed_at, rank, metrics_json
  ) VALUES (?, ?, ?, ?, ?)`);
  const inserted = [];
  return runStoreTransaction(() => {
    for (const observation of values) {
      const key = String(observation?.candidateKey || '').trim();
      if (!key) throw new DomainValidationError('Source observation candidateKey is required.');
      const snapshotKind = requireSourceSnapshotKind(observation.snapshotKind);
      const observedAt = Number(observation.observedAt);
      if (!Number.isSafeInteger(observedAt) || observedAt <= 0) throw new DomainValidationError('Source observation observedAt must be a positive safe-integer timestamp.');
      const rank = observation.rank == null ? null : Number(observation.rank);
      if (rank != null && (!Number.isInteger(rank) || rank < 1)) throw new DomainValidationError('Source observation rank must be a positive integer when supplied.');
      statement.run(key, snapshotKind, observedAt, rank, JSON.stringify(observation.metrics || {}));
      inserted.push({ candidateKey: key, snapshotKind, observedAt, rank, metrics: observation.metrics || {} });
    }
    return inserted;
  });
}

function decodeSourceObservation(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    candidateKey: row.candidate_key,
    snapshotKind: row.snapshot_kind,
    observedAt: Number(row.observed_at),
    rank: row.rank == null ? null : Number(row.rank),
    metrics: json(row.metrics_json, {}),
  };
}

function metricDelta(current, previous, key) {
  if (current?.[key] == null || previous?.[key] == null) return null;
  const left = Number(current[key]);
  const right = Number(previous[key]);
  return Number.isFinite(left) && Number.isFinite(right) ? left - right : null;
}

export function getSourceMomentum(candidateKeyValue, snapshotKindValue) {
  const candidateKeyText = String(candidateKeyValue || '').trim();
  const snapshotKind = requireSourceSnapshotKind(snapshotKindValue);
  const rows = db.prepare(`SELECT * FROM source_observations
    WHERE candidate_key = ? AND snapshot_kind = ?
    ORDER BY observed_at DESC, id DESC LIMIT 2`).all(candidateKeyText, snapshotKind).map(decodeSourceObservation);
  const current = rows[0] || null;
  const previous = rows[1] || null;
  if (!current) return { candidateKey: candidateKeyText, snapshotKind, current: null, previous: null, intervalMs: null, intervalHours: null, deltas: null, reason: 'no_observation' };
  if (!previous) return { candidateKey: candidateKeyText, snapshotKind, current, previous: null, intervalMs: null, intervalHours: null, deltas: null, reason: 'no_prior_observation' };
  const intervalMs = Math.max(0, current.observedAt - previous.observedAt);
  const intervalHours = intervalMs > 0 ? intervalMs / 3_600_000 : null;
  let deltas;
  if (snapshotKind === 'github_trending') {
    deltas = {
      rankMovement: current.rank != null && previous.rank != null ? previous.rank - current.rank : null,
      stars: metricDelta(current.metrics, previous.metrics, 'stars'),
      starsToday: metricDelta(current.metrics, previous.metrics, 'starsToday'),
    };
  } else if (snapshotKind === 'hn_top') {
    deltas = {
      rankMovement: current.rank != null && previous.rank != null ? previous.rank - current.rank : null,
      points: metricDelta(current.metrics, previous.metrics, 'points'),
      comments: metricDelta(current.metrics, previous.metrics, 'comments'),
    };
  } else {
    deltas = Object.fromEntries(['views', 'likes', 'reposts', 'replies', 'bookmarks'].map((key) => {
      const delta = metricDelta(current.metrics, previous.metrics, key);
      return [key, { delta, perHour: delta != null && intervalHours ? delta / intervalHours : null }];
    }));
  }
  return { candidateKey: candidateKeyText, snapshotKind, current, previous, intervalMs, intervalHours, deltas, reason: null };
}

function decodeEditorialRun(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    objective: row.objective,
    sourceSnapshot: json(row.source_snapshot_json, {}),
    context: json(row.context_json, {}),
    scan: json(row.scan_json, {}),
    aiExecution: json(row.ai_execution_json, {}),
    status: row.status,
    error: row.error || '',
    createdAt: Number(row.created_at),
    completedAt: row.completed_at == null ? null : Number(row.completed_at),
  };
}

export function createEditorialRun({ objective, sourceSnapshot = {}, context = {}, createdAt = Date.now() } = {}) {
  const selectedObjective = String(objective || '').trim();
  if (!selectedObjective) throw new DomainValidationError('Editorial run objective is required.');
  const timestamp = Number(createdAt);
  if (!Number.isFinite(timestamp) || timestamp <= 0) throw new DomainValidationError('Editorial run createdAt must be a positive timestamp.');
  const result = db.prepare(`INSERT INTO editorial_runs(
    objective, source_snapshot_json, context_json, scan_json, ai_execution_json, status, error, created_at
  ) VALUES (?, ?, ?, '{}', '{}', 'building', '', ?)`).run(
    selectedObjective, JSON.stringify(sourceSnapshot || {}), JSON.stringify(context || {}), timestamp,
  );
  return getEditorialRun(Number(result.lastInsertRowid));
}

export function getEditorialRun(id) {
  return decodeEditorialRun(db.prepare('SELECT * FROM editorial_runs WHERE id = ?').get(Number(id)));
}

export function updateEditorialRun(id, changes = {}) {
  const current = getEditorialRun(id);
  if (!current) throw new DomainValidationError(`Editorial run not found: ${id}`);
  const next = { ...current, ...changes };
  const status = String(next.status || 'building');
  if (!EDITORIAL_RUN_STATUS_SET.has(status)) throw new DomainValidationError(`Unsupported editorial run status: ${status}.`);
  const completedAt = next.completedAt == null ? null : Number(next.completedAt);
  db.prepare(`UPDATE editorial_runs SET source_snapshot_json = ?, context_json = ?, scan_json = ?,
    ai_execution_json = ?, status = ?, error = ?, completed_at = ? WHERE id = ?`).run(
    JSON.stringify(next.sourceSnapshot || {}), JSON.stringify(next.context || {}), JSON.stringify(next.scan || {}),
    JSON.stringify(next.aiExecution || {}), status, String(next.error || ''), completedAt, current.id,
  );
  return getEditorialRun(current.id);
}

export function getLatestCompleteEditorialRun(objective) {
  const selectedObjective = String(objective || '').trim();
  return decodeEditorialRun(db.prepare(`SELECT * FROM editorial_runs
    WHERE objective = ? AND status = 'complete'
    ORDER BY completed_at DESC, id DESC LIMIT 1`).get(selectedObjective));
}

function decodeResearchEvidence(row) {
  if (!row) return null;
  return {
    id: Number(row.id), editorialRunId: Number(row.editorial_run_id), storyKey: row.story_key,
    candidateKey: row.candidate_key || null, claim: row.claim || '', claimType: row.claim_type,
    status: row.status, sourceKind: row.source_kind, sourceFamily: row.source_family,
    requestedUrl: row.requested_url, resolvedUrl: row.resolved_url, title: row.title || '', summary: row.summary || '',
    observedAt: Number(row.observed_at), metadata: json(row.metadata_json, {}),
  };
}

export function saveResearchEvidence(input = {}) {
  const runId = Number(input.editorialRunId);
  if (!getEditorialRun(runId)) throw new DomainValidationError(`Editorial run not found: ${input.editorialRunId}`);
  const storyKey = String(input.storyKey || '').trim();
  if (!storyKey) throw new DomainValidationError('Research evidence storyKey is required.');
  const claimType = String(input.claimType || 'other');
  if (!RESEARCH_CLAIM_TYPE_SET.has(claimType)) throw new DomainValidationError(`Unsupported research claim type: ${claimType}.`);
  const status = String(input.status || 'unresolved');
  if (!RESEARCH_EVIDENCE_STATUS_SET.has(status)) throw new DomainValidationError(`Unsupported research evidence status: ${status}.`);
  const sourceKind = String(input.sourceKind || '').trim();
  const sourceFamily = String(input.sourceFamily || '').trim();
  if (!sourceKind || !sourceFamily) throw new DomainValidationError('Research evidence sourceKind and sourceFamily are required.');
  const observedAt = Number(input.observedAt || Date.now());
  const result = db.prepare(`INSERT INTO research_evidence(
    editorial_run_id, story_key, candidate_key, claim, claim_type, status, source_kind, source_family,
    requested_url, resolved_url, title, summary, observed_at, metadata_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    runId, storyKey, input.candidateKey || null, String(input.claim || ''), claimType, status, sourceKind, sourceFamily,
    String(input.requestedUrl || ''), String(input.resolvedUrl || input.requestedUrl || ''), String(input.title || ''),
    String(input.summary || ''), observedAt, JSON.stringify(input.metadata || {}),
  );
  return getResearchEvidence(Number(result.lastInsertRowid));
}

export function getResearchEvidence(id) {
  return decodeResearchEvidence(db.prepare('SELECT * FROM research_evidence WHERE id = ?').get(Number(id)));
}

export function listResearchEvidence({ editorialRunId, storyKey = null } = {}) {
  const where = [];
  const params = [];
  if (editorialRunId != null) { where.push('editorial_run_id = ?'); params.push(Number(editorialRunId)); }
  if (storyKey != null) { where.push('story_key = ?'); params.push(String(storyKey)); }
  return db.prepare(`SELECT * FROM research_evidence ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY id ASC`).all(...params).map(decodeResearchEvidence);
}

function decodeEditorialRecommendation(row) {
  if (!row) return null;
  const potentials = json(row.potentials_json, {});
  return {
    id: Number(row.id), editorialRunId: Number(row.editorial_run_id), storyKey: row.story_key, rank: Number(row.rank),
    decision: row.decision, pipeline: row.pipeline || null, objective: row.objective, title: row.title,
    thesis: row.thesis || '', whyNow: row.why_now || '', whyThisFormat: row.why_format || '',
    desiredReaderOutcome: row.desired_reader_outcome || '', behavior: decodeBehavior(row.behavior_json, row.pipeline),
    candidateKeys: json(row.candidate_keys_json, []),
    potentials, targetCandidateKey: potentials.targetCandidateKey || null, authority: json(row.authority_json, {}),
    profileProof: json(row.profile_proof_json, {}), evidenceIds: json(row.evidence_ids_json, []),
    algorithmEvidence: json(row.algorithm_evidence_json, []), learnedContext: json(row.learned_context_json, {}),
    aiExecution: json(row.ai_execution_json, {}), risks: json(row.risks_json, []), alternatives: json(row.alternatives_json, []),
    researchQuestions: json(row.research_questions_json, []), status: row.status,
    selectedAt: row.selected_at == null ? null : Number(row.selected_at), dismissedAt: row.dismissed_at == null ? null : Number(row.dismissed_at),
    createdAt: Number(row.created_at),
  };
}

export function saveEditorialRecommendation(input = {}) {
  const runId = Number(input.editorialRunId);
  if (!getEditorialRun(runId)) throw new DomainValidationError(`Editorial run not found: ${input.editorialRunId}`);
  const rank = Number(input.rank);
  if (!Number.isInteger(rank) || rank < 1) throw new DomainValidationError('Editorial recommendation rank must be a positive integer.');
  const status = String(input.status || 'suggested');
  if (!EDITORIAL_RECOMMENDATION_STATUS_SET.has(status)) throw new DomainValidationError(`Unsupported editorial recommendation status: ${status}.`);
  const potentials = { ...(input.potentials || {}), targetCandidateKey: input.targetCandidateKey || input.potentials?.targetCandidateKey || null };
  const result = db.prepare(`INSERT INTO editorial_recommendations(
    editorial_run_id, story_key, rank, decision, pipeline, objective, title, thesis, why_now, why_format,
    desired_reader_outcome, behavior_json, candidate_keys_json, potentials_json, authority_json, profile_proof_json,
    evidence_ids_json, algorithm_evidence_json, learned_context_json, ai_execution_json, risks_json,
    alternatives_json, research_questions_json, status, selected_at, dismissed_at, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    runId, String(input.storyKey || ''), rank, String(input.decision || ''), String(input.pipeline || ''), String(input.objective || ''),
    String(input.title || ''), String(input.thesis || ''), String(input.whyNow || ''), String(input.whyThisFormat || ''),
    String(input.desiredReaderOutcome || ''), JSON.stringify(input.behavior || {}), JSON.stringify(input.candidateKeys || []), JSON.stringify(potentials),
    JSON.stringify(input.authority || {}), JSON.stringify(input.profileProof || {}), JSON.stringify(input.evidenceIds || []),
    JSON.stringify(input.algorithmEvidence || []), JSON.stringify(input.learnedContext || {}), JSON.stringify(input.aiExecution || {}),
    JSON.stringify(input.risks || []), JSON.stringify(input.alternatives || []), JSON.stringify(input.researchQuestions || []),
    status, input.selectedAt ?? null, input.dismissedAt ?? null, Number(input.createdAt || Date.now()),
  );
  return getEditorialRecommendation(Number(result.lastInsertRowid));
}

export function getEditorialRecommendation(id) {
  return decodeEditorialRecommendation(db.prepare('SELECT * FROM editorial_recommendations WHERE id = ?').get(Number(id)));
}

export function listEditorialRecommendations({ editorialRunId = null, objective = null, status = null, limit = 100 } = {}) {
  const where = [];
  const params = [];
  if (editorialRunId != null) { where.push('editorial_run_id = ?'); params.push(Number(editorialRunId)); }
  if (objective != null) { where.push('objective = ?'); params.push(String(objective)); }
  if (status != null) { where.push('status = ?'); params.push(String(status)); }
  params.push(Math.max(1, Math.min(500, Number(limit || 100))));
  return db.prepare(`SELECT * FROM editorial_recommendations ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY editorial_run_id DESC, rank ASC, id ASC LIMIT ?`).all(...params).map(decodeEditorialRecommendation);
}

export function setEditorialRecommendationStatus(id, status, { at = Date.now() } = {}) {
  const current = getEditorialRecommendation(id);
  if (!current) throw new DomainValidationError(`Editorial recommendation not found: ${id}`);
  const nextStatus = String(status || '');
  if (!EDITORIAL_RECOMMENDATION_STATUS_SET.has(nextStatus)) throw new DomainValidationError(`Unsupported editorial recommendation status: ${nextStatus}.`);
  if (current.status === nextStatus) return current;
  if (['selected', 'dismissed'].includes(current.status)) throw new DomainValidationError(`Editorial recommendation ${id} is already ${current.status}.`);
  if (current.status === 'superseded') throw new DomainValidationError(`Editorial recommendation ${id} is superseded and cannot transition to ${nextStatus}.`);
  const timestamp = Number(at);
  db.prepare(`UPDATE editorial_recommendations SET status = ?, selected_at = ?, dismissed_at = ? WHERE id = ?`).run(
    nextStatus,
    nextStatus === 'selected' ? timestamp : current.selectedAt,
    nextStatus === 'dismissed' ? timestamp : current.dismissedAt,
    current.id,
  );
  return getEditorialRecommendation(current.id);
}

export function supersedeSuggestedEditorialRecommendations(objective, { exceptRunId = null } = {}) {
  const params = [String(objective || '')];
  let exclusion = '';
  if (exceptRunId != null) { exclusion = ' AND editorial_run_id <> ?'; params.push(Number(exceptRunId)); }
  db.prepare(`UPDATE editorial_recommendations SET status = 'superseded'
    WHERE objective = ? AND status = 'suggested'${exclusion}`).run(...params);
}

export function getLatestEditorialPlan(objective) {
  const run = getLatestCompleteEditorialRun(objective);
  return run ? { run, recommendations: listEditorialRecommendations({ editorialRunId: run.id, limit: 10 }) } : null;
}

export function linkQueueSource(queueItemId, candidateKeyValue, role = 'supporting') {
  const queueItem = getQueueItem(queueItemId);
  if (!queueItem) throw new DomainValidationError(`Queue item not found: ${queueItemId}`);
  const key = String(candidateKeyValue || '').trim();
  if (!getCandidate(key)) throw new DomainValidationError(`Candidate not found: ${key}`);
  const sourceRole = String(role || 'supporting');
  if (!QUEUE_SOURCE_ROLE_SET.has(sourceRole)) throw new DomainValidationError(`Unsupported queue source role: ${sourceRole}.`);
  if (sourceRole === 'primary') {
    const existingPrimary = db.prepare(`SELECT candidate_key FROM queue_sources WHERE queue_item_id = ? AND role = 'primary'`).get(queueItem.id);
    if (existingPrimary && existingPrimary.candidate_key !== key) throw new DomainValidationError(`Queue item ${queueItem.id} already has primary source ${existingPrimary.candidate_key}.`);
  }
  db.prepare(`INSERT INTO queue_sources(queue_item_id, candidate_key, role) VALUES (?, ?, ?)
    ON CONFLICT(queue_item_id, candidate_key) DO UPDATE SET role = excluded.role`).run(queueItem.id, key, sourceRole);
  return listQueueSources(queueItem.id);
}

export function listQueueSources(queueItemId) {
  return db.prepare(`SELECT queue_item_id, candidate_key, role FROM queue_sources
    WHERE queue_item_id = ? ORDER BY CASE role WHEN 'primary' THEN 0 ELSE 1 END, candidate_key`).all(Number(queueItemId)).map((row) => ({
    queueItemId: Number(row.queue_item_id), candidateKey: row.candidate_key, role: row.role,
  }));
}

function decodeEditorialSelection(row) {
  return row ? {
    id: Number(row.id), editorialRecommendationId: Number(row.editorial_recommendation_id), queueItemId: Number(row.queue_item_id),
    selectedPipeline: row.selected_pipeline,
    selectedBy: row.selected_by || 'human',
    grantRevision: row.grant_revision == null ? null : Number(row.grant_revision),
    selectedAt: Number(row.selected_at),
  } : null;
}

export function recordEditorialSelection({
  editorialRecommendationId,
  queueItemId,
  selectedPipeline,
  selectedBy = 'human',
  grantRevision = null,
  selectedAt = Date.now(),
} = {}) {
  const recommendation = getEditorialRecommendation(editorialRecommendationId);
  if (!recommendation) throw new DomainValidationError(`Editorial recommendation not found: ${editorialRecommendationId}`);
  if (!getQueueItem(queueItemId)) throw new DomainValidationError(`Queue item not found: ${queueItemId}`);
  const actor = String(selectedBy || '');
  if (!['human', 'mission_agent'].includes(actor)) throw new DomainValidationError(`Unsupported editorial selection actor: ${actor || 'missing'}.`);
  const revision = grantRevision == null ? null : Number(grantRevision);
  if (actor === 'mission_agent' && (!Number.isInteger(revision) || revision < 1)) {
    throw new DomainValidationError('Mission-agent editorial selection requires a positive grant revision.');
  }
  if (actor === 'mission_agent') {
    const grant = getGrowthOperatorDelegation();
    if (grant.state !== 'running' || grant.mode !== 'live' || Number(grant.revision) !== revision) {
      throw new DomainValidationError('Mission-agent editorial selection requires the exact current live Growth Operator delegation revision.');
    }
  }
  if (actor === 'human' && revision != null) throw new DomainValidationError('Human editorial selection cannot carry a mission grant revision.');
  const existing = getEditorialSelectionByRecommendation(editorialRecommendationId);
  if (existing) return existing;
  db.prepare(`INSERT INTO editorial_selections(
    editorial_recommendation_id, queue_item_id, selected_pipeline, selected_by, grant_revision, selected_at
  ) VALUES (?, ?, ?, ?, ?, ?)`).run(
    Number(editorialRecommendationId), Number(queueItemId), String(selectedPipeline || ''), actor, revision, Number(selectedAt),
  );
  return getEditorialSelectionByRecommendation(editorialRecommendationId);
}

export function getEditorialSelectionByRecommendation(editorialRecommendationId) {
  return decodeEditorialSelection(db.prepare('SELECT * FROM editorial_selections WHERE editorial_recommendation_id = ?').get(Number(editorialRecommendationId)));
}

export function getLatestEditorialSelectionForQueueItem(queueItemId) {
  return decodeEditorialSelection(db.prepare(`SELECT * FROM editorial_selections WHERE queue_item_id = ?
    ORDER BY selected_at DESC, id DESC LIMIT 1`).get(Number(queueItemId)));
}

export function ensureEditorialCandidate(recommendationId) {
  const recommendation = getEditorialRecommendation(recommendationId);
  if (!recommendation) throw new DomainValidationError(`Editorial recommendation not found: ${recommendationId}`);
  const key = `editorial:${recommendation.id}`;
  const existing = getCandidate(key);
  if (existing) return existing;
  upsertCandidates([{
    key,
    source: 'editorial',
    title: recommendation.title,
    text: recommendation.thesis,
    url: key,
    score: Number(recommendation.potentials?.objectiveFit || 0),
    niche: { score: 0, tags: [], matches: [] },
    metrics: {},
    timestamp: recommendation.createdAt,
  }]);
  return getCandidate(key);
}

function snowflakeTweetTimeMs(id, timestamp) {
  const text = String(id);
  if (!/^\d{15,25}$/.test(text)) return null;
  const milliseconds = Number((BigInt(text) >> 22n) + 1288834974657n);
  return milliseconds >= 1288834974657 && milliseconds <= timestamp + 60_000 ? milliseconds : null;
}

function closeObservedPublicationWindows(queueItem, post, capturedAt, metricSource) {
  const publishedAt = queueItem.published_at || post.publishedAt;
  if (!publishedAt) return;
  const recorded = new Set(db.prepare('SELECT window_minutes FROM publication_measurements WHERE queue_item_id = ?')
    .all(queueItem.id).map((row) => row.window_minutes));
  const due = PUBLICATION_MEASUREMENT_WINDOWS.filter((minutes) =>
    capturedAt >= publishedAt + minutes * 60_000 && !recorded.has(minutes));
  if (!due.length) return;

  const observation = getFreshGrowthFollowerObservation({ now: capturedAt });
  const prior = latestObservedAccountMetrics(publishedAt);
  const baseline = queueItem.published_at && observation
    ? getPublicationFollowerBaseline(queueItem.id, {
      fallbackFollowers: observation.followers, fallbackAt: observation.observedAt,
    })
    : prior && { followers: prior.followers, capturedAt: prior.captured_at, source: 'account_metrics_before_publish' };
  const hasFollowerEvidence = Boolean(baseline && observation && observation.observedAt > publishedAt
    && observation.observedAt > baseline.capturedAt);
  // The legacy table requires integer counts. Suppress follower attribution
  // when there are no observations for both ends of the window.
  const followerCounts = hasFollowerEvidence
    ? { baselineAt: baseline.capturedAt, baselineFollowers: baseline.followers, followers: observation.followers }
    : { baselineAt: publishedAt, baselineFollowers: 0, followers: 0 };
  for (const windowMinutes of due) {
    recordPublicationMeasurement({
      ...followerCounts, queueItemId: queueItem.id, tweetId: post.id, windowMinutes, capturedAt,
      views: post.views, likes: post.likes, reposts: post.reposts, replies: post.replies, bookmarks: post.bookmarks,
      metadata: {
        publishedAt, dueAt: publishedAt + windowMinutes * 60_000, metricSource,
        followerEvidenceAvailable: hasFollowerEvidence,
        baselineSource: hasFollowerEvidence ? baseline.source : 'unavailable',
      },
    }, { observedPublishedAt: publishedAt });
  }
}

export function recordPerformanceSnapshot({ profile, posts = [], capturedAt = Date.now(), metricSource = 'profile', closePublicationWindows = true }) {
  const timestamp = Number(capturedAt);
  if (!Number.isFinite(timestamp) || timestamp <= 0) throw new DomainValidationError('Performance snapshot capturedAt must be a positive timestamp.');
  const source = String(metricSource || '').trim();
  if (!source) throw new DomainValidationError('Performance snapshot metricSource is required.');
  const followers = observedCount(profile?.followersCount);
  const optionalNumber = (value) => {
    if (value == null || value === '' || value === '-') return null;
    const number = Number(value);
    if (!Number.isFinite(number)) throw new DomainValidationError(`Invalid optional performance metric: ${value}`);
    return number;
  };
  db.exec('BEGIN');
  try {
    // Partial profile reads must not fabricate newer follower evidence. Post
    // measurements remain usable even when the account count is unavailable.
    if (Number.isSafeInteger(followers) && followers >= 0) {
      db.prepare(`INSERT OR REPLACE INTO account_metrics(captured_at, followers, following, posts, likes)
        VALUES (?, ?, ?, ?, ?)`).run(
        timestamp,
        followers,
        Number(profile.followingCount || 0),
        Number(profile.tweetCount || 0),
        Number(profile.likesCount || 0),
      );
    }
    const insert = db.prepare(`INSERT OR REPLACE INTO post_metrics(
      tweet_id, captured_at, text, published_at, views, likes, reposts, replies,
      metric_source, bookmarks, shares, profile_visits, new_follows, engagement_rate_pct, media_views
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const findAttempt = db.prepare(`SELECT created_at FROM publication_attempts
      WHERE output_tweet_id = ? AND created_at > 0
      ORDER BY (state = 'confirmed_published') DESC, created_at DESC, id DESC LIMIT 1`);
    const findPublishedQueueItems = db.prepare(`SELECT id, published_at FROM queue_items
      WHERE output_tweet_id = ? AND status = 'published'`);
    for (const post of posts) {
      if (!post.id) continue;
      const id = String(post.id);
      const publishedAt = Number(post.timestamp || 0) || findAttempt.get(id)?.created_at || snowflakeTweetTimeMs(id, timestamp);
      const counts = measurementPostCounts(post);
      const { views, likes, reposts, replies, bookmarks } = counts;
      insert.run(
        id, timestamp, post.text || '', publishedAt, views ?? 0, likes ?? 0, reposts ?? 0, replies ?? 0,
        source,
        bookmarks,
        optionalNumber(post.shares),
        optionalNumber(post.profileVisits),
        optionalNumber(post.newFollows),
        optionalNumber(post.engagementRatePct),
        optionalNumber(post.mediaViews),
      );
      if (!closePublicationWindows || !hasRequiredPostCounts(counts)) continue;
      for (const queueItem of findPublishedQueueItems.all(id)) {
        try {
          closeObservedPublicationWindows(queueItem, { id, publishedAt, views, likes, reposts, replies, bookmarks }, timestamp, source);
        } catch (error) {
          console.warn(`Could not close publication measurements for queue item ${queueItem.id}: ${error.message}`);
        }
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return timestamp;
}

export function recordAudienceAnalyticsSnapshot({ metric, windowDays, data = {}, capturedAt = Date.now() }) {
  const timestamp = Number(capturedAt);
  const days = Number(windowDays);
  const normalizedMetric = String(metric || '').trim().toLowerCase();
  if (!Number.isFinite(timestamp) || timestamp <= 0) throw new DomainValidationError('Audience analytics capturedAt must be a positive timestamp.');
  if (!Number.isInteger(days) || days <= 0) throw new DomainValidationError('Audience analytics windowDays must be a positive integer.');
  if (!normalizedMetric) throw new DomainValidationError('Audience analytics metric is required.');
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new DomainValidationError('Audience analytics data must be an object.');
  db.prepare(`INSERT OR REPLACE INTO audience_analytics_snapshots(captured_at, metric, window_days, data_json)
    VALUES (?, ?, ?, ?)`).run(timestamp, normalizedMetric, days, JSON.stringify(data));
  return { capturedAt: timestamp, metric: normalizedMetric, windowDays: days, data };
}

export function getAccountAnalyticsSnapshot({ limit = 30, audienceLimit = 24 } = {}) {
  const postLimit = Math.max(1, Math.min(500, Number(limit || 30)));
  const audienceBound = Math.max(1, Math.min(200, Number(audienceLimit || 24)));
  const posts = db.prepare(`SELECT p.* FROM post_metrics p
    JOIN (SELECT tweet_id, MAX(captured_at) AS latest FROM post_metrics
      WHERE metric_source = 'account_analytics' GROUP BY tweet_id) x
      ON x.tweet_id = p.tweet_id AND x.latest = p.captured_at
    WHERE p.metric_source = 'account_analytics'
    ORDER BY p.captured_at DESC, p.published_at DESC LIMIT ?`).all(postLimit);
  const audience = db.prepare(`SELECT captured_at, metric, window_days, data_json
    FROM audience_analytics_snapshots ORDER BY captured_at DESC LIMIT ?`).all(audienceBound).map((row) => ({
      capturedAt: Number(row.captured_at),
      metric: row.metric,
      windowDays: Number(row.window_days),
      data: json(row.data_json, {}),
    }));
  return { posts, audience };
}

export function getPerformanceSnapshot(limit = 30, { since = null, until = null } = {}) {
  const accounts = db.prepare('SELECT * FROM account_metrics ORDER BY captured_at DESC LIMIT 2').all();
  const account = accounts[0] || null;
  const previousAccount = accounts[1] || null;
  const posts = db.prepare(`SELECT p.* FROM post_metrics p
    JOIN (SELECT tweet_id, MAX(captured_at) AS latest FROM post_metrics
      WHERE captured_at BETWEEN COALESCE(?, captured_at) AND COALESCE(?, captured_at)
      GROUP BY tweet_id) x
      ON x.tweet_id = p.tweet_id AND x.latest = p.captured_at
    ORDER BY COALESCE(p.published_at, p.captured_at) DESC LIMIT ?`).all(since, until, limit);
  return { account, previousAccount, posts };
}

export function listPostMetricRefreshCandidates({ since, until, limit }) {
  return db.prepare(`WITH outputs AS (
    SELECT output_tweet_id, MAX(created_at) AS created_at FROM publication_attempts
    WHERE state = 'confirmed_published' AND created_at BETWEEN ? AND ?
      AND output_tweet_id <> '' AND output_tweet_id NOT GLOB '*[^0-9]*'
    GROUP BY output_tweet_id
  )
  SELECT output_tweet_id AS outputTweetId, created_at AS createdAt
  FROM outputs
  ORDER BY (SELECT MAX(captured_at) FROM post_metrics WHERE tweet_id = output_tweet_id) ASC,
    created_at DESC, output_tweet_id ASC LIMIT ?`).all(since, until, limit);
}

// Current-status projection only. Historical metrics keep their own capture time,
// profile counters and ordering; only the follower count comes from the freshest
// valid observation. This reads state and never writes.
export function getCurrentAccountSnapshot({ now = Date.now() } = {}) {
  const account = latestObservedAccountMetrics(now);
  const observation = getFreshGrowthFollowerObservation({ now });
  if (!account && !observation) return null;
  const base = account
    ? { ...account }
    : { captured_at: null, followers: null, following: null, posts: null, likes: null };
  if (observation) {
    return {
      ...base,
      followers: observation.followers,
      followersCapturedAt: observation.observedAt,
      followersSource: observation.source,
    };
  }
  const capturedAt = Number(account.captured_at);
  return {
    ...base,
    followers: account.followers == null ? null : Number(account.followers),
    followersCapturedAt: Number.isFinite(capturedAt) ? capturedAt : null,
    followersSource: 'observed_account_metrics',
  };
}

function requireAiEnum(value, allowed, label) {
  const normalized = String(value || '').trim();
  if (!allowed.has(normalized)) throw new DomainValidationError(`Invalid ${label}: ${normalized || 'missing'}`);
  return normalized;
}

function normalizeAiProfileSettings(settings = {}) {
  if (settings == null) return {};
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new DomainValidationError('AI profile settings must be an object.');
  const normalized = {};
  for (const [key, value] of Object.entries(settings)) {
    if (!AI_PROFILE_SETTING_KEYS.has(key)) throw new DomainValidationError(`Unsupported AI profile setting: ${key}`);
    if (key === 'catalogPath') {
      const pathValue = String(value || '').trim();
      if (!pathValue.startsWith('/')) throw new DomainValidationError('AI catalogPath must start with /.');
      normalized.catalogPath = pathValue;
    } else if (key === 'structuredOutput') {
      const state = String(value || '').trim();
      if (!AI_STRUCTURED_OUTPUT_STATE_SET.has(state)) throw new DomainValidationError(`Invalid AI structuredOutput state: ${state || 'missing'}`);
      normalized.structuredOutput = state;
    } else {
      normalized[key] = String(value || '').trim();
    }
  }
  return normalized;
}

function validateAiSecretRef(secretRef) {
  const value = String(secretRef || '').trim();
  if (!value) return '';
  if (/^file:[A-Za-z0-9._-]+$/.test(value)) return value;
  if (/^env:[A-Za-z_][A-Za-z0-9_]*$/.test(value)) return value;
  throw new DomainValidationError('AI secret_ref must be a file:<id> or env:<NAME> reference.');
}

function validateAiBaseUrl(baseUrl, { required = false } = {}) {
  const value = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!value) {
    if (required) throw new DomainValidationError('AI baseUrl is required for openai_compatible profiles.');
    return '';
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new DomainValidationError('AI baseUrl must be a valid http(s) URL.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new DomainValidationError('AI baseUrl must use http or https.');
  return value;
}

function isDisallowedAiModel(model) {
  const value = String(model || '').trim().toLowerCase();
  return value.includes('nemotron') || /(^|[\/_.:-])ling(?:$|[\/_.:-])/.test(value);
}

function normalizeAiProfileInput(input = {}, current = null) {
  const merged = { ...(current || {}), ...(input || {}) };
  const name = String(merged.name || '').trim();
  if (!name) throw new DomainValidationError('AI profile name is required.');
  const runtime = requireAiEnum(merged.runtime, AI_RUNTIME_SET, 'AI runtime');
  const providerKind = requireAiEnum(merged.providerKind, AI_PROVIDER_SET, 'AI provider kind');
  const protocol = requireAiEnum(merged.protocol, AI_PROTOCOL_SET, 'AI protocol');
  const isDirect = runtime === 'direct_api';
  if (isDirect && providerKind === 'runtime_managed') throw new DomainValidationError('Direct API profiles require a direct provider kind.');
  if (!isDirect && providerKind !== 'runtime_managed') throw new DomainValidationError(`${runtime} profiles must use provider_kind=runtime_managed.`);
  if (isDirect && protocol === 'runtime_native') throw new DomainValidationError('Direct API profiles must use responses or chat_completions.');
  if (!isDirect && protocol !== 'runtime_native') throw new DomainValidationError(`${runtime} profiles must use protocol=runtime_native.`);
  const model = String(merged.model || '').trim();
  if (!model) throw new DomainValidationError('AI profile model is required; use "inherit" explicitly for runtime-managed inheritance.');
  if (isDisallowedAiModel(model)) throw new DomainValidationError('Nemotron and Ling models are not allowed in this deployment.');
  if (isDirect && model === 'inherit') throw new DomainValidationError('Direct API profiles require an explicit model ID.');
  const baseUrl = validateAiBaseUrl(merged.baseUrl, { required: isDirect && providerKind === 'openai_compatible' });
  const secretRef = validateAiSecretRef(merged.secretRef);
  if (isDirect && ['openai', 'openrouter'].includes(providerKind) && !secretRef) {
    throw new DomainValidationError(`${providerKind} profiles require a secret_ref.`);
  }
  return {
    name,
    runtime,
    providerKind,
    baseUrl,
    protocol,
    model,
    reasoning: String(merged.reasoning || '').trim(),
    runtimeProfile: String(merged.runtimeProfile || '').trim(),
    secretRef,
    settings: normalizeAiProfileSettings(merged.settings || {}),
    enabled: merged.enabled !== false,
  };
}

function decodeAiProfile(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    name: row.name,
    runtime: row.runtime,
    providerKind: row.provider_kind,
    baseUrl: row.base_url,
    protocol: row.protocol,
    model: row.model,
    reasoning: row.reasoning,
    runtimeProfile: row.runtime_profile,
    secretRef: row.secret_ref,
    settings: json(row.settings_json, {}),
    enabled: Boolean(row.enabled),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function getAiProfile(id) {
  return decodeAiProfile(db.prepare('SELECT * FROM ai_profiles WHERE id = ?').get(Number(id)));
}

export function listAiProfiles({ enabled = null, limit = 200 } = {}) {
  const bounded = Math.max(1, Math.min(1000, Number(limit || 200)));
  if (enabled == null) {
    return db.prepare('SELECT * FROM ai_profiles ORDER BY enabled DESC, updated_at DESC, id DESC LIMIT ?').all(bounded).map(decodeAiProfile);
  }
  return db.prepare('SELECT * FROM ai_profiles WHERE enabled = ? ORDER BY updated_at DESC, id DESC LIMIT ?')
    .all(enabled ? 1 : 0, bounded).map(decodeAiProfile);
}

export function createAiProfile(profile = {}) {
  const normalized = normalizeAiProfileInput(profile);
  const now = Date.now();
  const inserted = db.prepare(`INSERT INTO ai_profiles(
    name, runtime, provider_kind, base_url, protocol, model, reasoning, runtime_profile,
    secret_ref, settings_json, enabled, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    normalized.name, normalized.runtime, normalized.providerKind, normalized.baseUrl, normalized.protocol,
    normalized.model, normalized.reasoning, normalized.runtimeProfile, normalized.secretRef,
    JSON.stringify(normalized.settings), normalized.enabled ? 1 : 0, now, now,
  );
  return getAiProfile(Number(inserted.lastInsertRowid));
}

export function updateAiProfile(id, changes = {}) {
  const current = getAiProfile(id);
  if (!current) throw new DomainValidationError(`AI profile not found: ${id}`);
  const normalized = normalizeAiProfileInput(changes, current);
  const now = Date.now();
  db.prepare(`UPDATE ai_profiles SET
    name = ?, runtime = ?, provider_kind = ?, base_url = ?, protocol = ?, model = ?, reasoning = ?,
    runtime_profile = ?, secret_ref = ?, settings_json = ?, enabled = ?, updated_at = ? WHERE id = ?`).run(
    normalized.name, normalized.runtime, normalized.providerKind, normalized.baseUrl, normalized.protocol,
    normalized.model, normalized.reasoning, normalized.runtimeProfile, normalized.secretRef,
    JSON.stringify(normalized.settings), normalized.enabled ? 1 : 0, now, current.id,
  );
  return getAiProfile(current.id);
}

export function setAiProfileEnabled(id, enabled) {
  return updateAiProfile(id, { enabled: enabled === true });
}

export function countAiProfilesUsingSecretRef(secretRef, { excludeProfileId = null } = {}) {
  const ref = String(secretRef || '').trim();
  if (!ref) return 0;
  if (excludeProfileId == null) {
    return Number(db.prepare('SELECT COUNT(*) AS count FROM ai_profiles WHERE secret_ref = ?').get(ref)?.count || 0);
  }
  return Number(db.prepare('SELECT COUNT(*) AS count FROM ai_profiles WHERE secret_ref = ? AND id != ?')
    .get(ref, Number(excludeProfileId))?.count || 0);
}

export function deleteAiProfile(id) {
  const current = getAiProfile(id);
  if (!current) return null;
  const now = Date.now();
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE ai_runtime_settings SET default_profile_id = NULL, updated_at = ? WHERE id = 1 AND default_profile_id = ?')
      .run(now, current.id);
    db.prepare('UPDATE ai_role_bindings SET primary_profile_id = NULL, updated_at = ? WHERE primary_profile_id = ?').run(now, current.id);
    db.prepare('UPDATE ai_role_bindings SET fallback_profile_id = NULL, updated_at = ? WHERE fallback_profile_id = ?').run(now, current.id);
    db.prepare('DELETE FROM ai_role_bindings WHERE primary_profile_id IS NULL AND fallback_profile_id IS NULL').run();
    db.prepare('DELETE FROM ai_profiles WHERE id = ?').run(current.id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return {
    profile: current,
    secretRefStillUsed: current.secretRef ? countAiProfilesUsingSecretRef(current.secretRef) > 0 : false,
  };
}

export function getAiRuntimeSettings() {
  const row = db.prepare('SELECT * FROM ai_runtime_settings WHERE id = 1').get();
  const defaultProfileId = row?.default_profile_id == null ? null : Number(row.default_profile_id);
  return {
    defaultProfileId,
    defaultProfile: defaultProfileId == null ? null : getAiProfile(defaultProfileId),
    updatedAt: Number(row?.updated_at || 0),
  };
}

export function getAiDefaultProfile() {
  return getAiRuntimeSettings().defaultProfile;
}

export function setAiDefaultProfile(profileId) {
  if (profileId == null) return clearAiDefaultProfile();
  const profile = getAiProfile(profileId);
  if (!profile) throw new DomainValidationError(`AI profile not found: ${profileId}`);
  if (!profile.enabled) throw new DomainValidationError(`AI profile is disabled: ${profileId}`);
  db.prepare('UPDATE ai_runtime_settings SET default_profile_id = ?, updated_at = ? WHERE id = 1').run(profile.id, Date.now());
  return getAiRuntimeSettings();
}

export function clearAiDefaultProfile() {
  db.prepare('UPDATE ai_runtime_settings SET default_profile_id = NULL, updated_at = ? WHERE id = 1').run(Date.now());
  return getAiRuntimeSettings();
}

function decodeAiRoleBinding(row) {
  if (!row) return null;
  const primaryProfileId = row.primary_profile_id == null ? null : Number(row.primary_profile_id);
  const fallbackProfileId = row.fallback_profile_id == null ? null : Number(row.fallback_profile_id);
  return {
    role: row.role,
    primaryProfileId,
    fallbackProfileId,
    primaryProfile: primaryProfileId == null ? null : getAiProfile(primaryProfileId),
    fallbackProfile: fallbackProfileId == null ? null : getAiProfile(fallbackProfileId),
    updatedAt: Number(row.updated_at),
  };
}

export function getAiRoleBinding(role) {
  const normalizedRole = requireAiEnum(role, AI_ROLE_SET, 'AI role');
  return decodeAiRoleBinding(db.prepare('SELECT * FROM ai_role_bindings WHERE role = ?').get(normalizedRole));
}

export function listAiRoleBindings() {
  return db.prepare('SELECT * FROM ai_role_bindings ORDER BY role ASC').all().map(decodeAiRoleBinding);
}

function requireEnabledAiProfile(profileId, label) {
  if (profileId == null) return null;
  const profile = getAiProfile(profileId);
  if (!profile) throw new DomainValidationError(`${label} AI profile not found: ${profileId}`);
  if (!profile.enabled) throw new DomainValidationError(`${label} AI profile is disabled: ${profileId}`);
  return profile;
}

export function setAiRoleBinding(role, { primaryProfileId = null, fallbackProfileId = null } = {}) {
  const normalizedRole = requireAiEnum(role, AI_ROLE_SET, 'AI role');
  if (primaryProfileId == null && fallbackProfileId == null) return clearAiRoleBinding(normalizedRole);
  const primary = requireEnabledAiProfile(primaryProfileId, 'Primary');
  const fallback = requireEnabledAiProfile(fallbackProfileId, 'Fallback');
  if (primary && fallback && primary.id === fallback.id) throw new DomainValidationError('AI primary and fallback profiles must be different.');
  const now = Date.now();
  db.prepare(`INSERT INTO ai_role_bindings(role, primary_profile_id, fallback_profile_id, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(role) DO UPDATE SET primary_profile_id = excluded.primary_profile_id,
      fallback_profile_id = excluded.fallback_profile_id, updated_at = excluded.updated_at`)
    .run(normalizedRole, primary?.id ?? null, fallback?.id ?? null, now);
  return getAiRoleBinding(normalizedRole);
}

export function clearAiRoleBinding(role) {
  const normalizedRole = requireAiEnum(role, AI_ROLE_SET, 'AI role');
  db.prepare('DELETE FROM ai_role_bindings WHERE role = ?').run(normalizedRole);
  return null;
}

export function getAiCompatibilityProfile(role) {
  const normalizedRole = requireAiEnum(role, AI_ROLE_SET, 'AI role');
  if (normalizedRole !== 'writer') return null;
  return {
    id: null,
    name: 'Current Codex configuration',
    runtime: 'codex',
    providerKind: 'runtime_managed',
    baseUrl: '',
    protocol: 'runtime_native',
    model: 'inherit',
    reasoning: '',
    runtimeProfile: '',
    secretRef: '',
    settings: {},
    enabled: true,
    compatibility: true,
    createdAt: null,
    updatedAt: null,
  };
}

function resolveExplicitAiProfile(profile) {
  if (profile == null) return null;
  if (typeof profile === 'object' && !Array.isArray(profile)) {
    if (profile.id != null) {
      const persisted = getAiProfile(profile.id);
      if (!persisted) throw new DomainValidationError(`AI profile not found: ${profile.id}`);
      return persisted;
    }
    return { id: null, ...normalizeAiProfileInput(profile), compatibility: false, createdAt: null, updatedAt: null };
  }
  const persisted = getAiProfile(profile);
  if (!persisted) throw new DomainValidationError(`AI profile not found: ${profile}`);
  return persisted;
}

export function resolveAiProfileForRole(role, explicitProfile = null) {
  const normalizedRole = requireAiEnum(role, AI_ROLE_SET, 'AI role');
  const configuredRole = explicitProfile == null ? growthRoleConfig(normalizedRole) : null;
  if (configuredRole) {
    const yamlProfile = (profileConfig, profileRole) => {
      if (!profileConfig || typeof profileConfig !== 'object' || Array.isArray(profileConfig)) {
        throw new DomainValidationError(`Growth YAML role ${profileRole} must be a profile map.`);
      }
      const runtime = String(profileConfig.runtime || '').trim();
      const model = String(profileConfig.model || '').trim();
      if (!runtime || !model) throw new DomainValidationError(`Growth YAML role ${profileRole} requires runtime and model.`);
      const isDirect = runtime === 'direct_api';
      const normalized = normalizeAiProfileInput({
        name: profileConfig.name || `Growth YAML ${profileRole}`,
        runtime,
        providerKind: profileConfig.providerKind || (isDirect ? 'openai_compatible' : 'runtime_managed'),
        protocol: profileConfig.protocol || (isDirect ? 'responses' : 'runtime_native'),
        model,
        reasoning: profileConfig.reasoning || '',
        runtimeProfile: profileConfig.runtimeProfile || '',
        baseUrl: profileConfig.baseUrl || '',
        secretRef: profileConfig.secretRef || '',
        settings: profileConfig.settings || {},
        enabled: profileConfig.enabled !== false,
      });
      return { id: null, ...normalized, compatibility: false, createdAt: null, updatedAt: null };
    };
    const profile = yamlProfile(configuredRole, normalizedRole);
    const fallbackProfile = configuredRole.fallback ? yamlProfile(configuredRole.fallback, `${normalizedRole}.fallback`) : null;
    return {
      role: normalizedRole,
      source: `yaml:${configuredRole.sourceRole}`,
      profile,
      fallbackProfile,
      binding: null,
    };
  }
  const binding = getAiRoleBinding(normalizedRole);
  if (['reply_writer', 'content_review'].includes(normalizedRole) && !binding && explicitProfile == null) {
    return { ...resolveAiProfileForRole('writer'), role: normalizedRole, source: 'writer', binding: null };
  }
  let profile = resolveExplicitAiProfile(explicitProfile);
  let source = profile ? 'explicit' : null;
  if (!profile && binding?.primaryProfileId != null) {
    profile = getAiProfile(binding.primaryProfileId);
    if (!profile) throw new DomainValidationError(`Bound AI profile not found: ${binding.primaryProfileId}`);
    source = 'role';
  }
  if (!profile) {
    const settings = getAiRuntimeSettings();
    if (settings.defaultProfileId != null) {
      profile = settings.defaultProfile;
      if (!profile) throw new DomainValidationError(`Default AI profile not found: ${settings.defaultProfileId}`);
      source = 'global';
    }
  }
  if (!profile) {
    profile = getAiCompatibilityProfile(normalizedRole);
    source = profile ? 'compatibility' : 'unconfigured';
  }
  const fallbackProfile = binding?.fallbackProfileId == null ? null : getAiProfile(binding.fallbackProfileId);
  if (binding?.fallbackProfileId != null && !fallbackProfile) {
    throw new DomainValidationError(`Fallback AI profile not found: ${binding.fallbackProfileId}`);
  }
  return {
    role: normalizedRole,
    source,
    profile,
    fallbackProfile: fallbackProfile && fallbackProfile.id !== profile?.id ? fallbackProfile : null,
    binding,
  };
}

function normalizeAiRunMetadata(metadata = {}) {
  if (metadata == null) return {};
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new DomainValidationError('AI run metadata must be an object.');
  const isSensitiveKey = (key) => {
    const normalized = String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
    return normalized.includes('prompt')
      || normalized.includes('apikey')
      || normalized.includes('secret')
      || normalized.includes('authorization')
      || normalized.includes('chainofthought')
      || normalized.includes('rawresponse')
      || normalized.includes('responsebody')
      || normalized === 'output'
      || normalized === 'outputtext'
      || normalized === 'result';
  };
  const visit = (value) => {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== 'object') return value;
    const result = {};
    for (const [key, child] of Object.entries(value)) {
      if (isSensitiveKey(key)) throw new DomainValidationError(`AI run metadata cannot contain ${key}.`);
      result[key] = visit(child);
    }
    return result;
  };
  return visit(metadata);
}

function decodeAiRun(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    invocationId: row.invocation_id,
    attempt: Number(row.attempt),
    attemptKind: row.attempt_kind,
    role: row.role,
    profileId: row.profile_id == null ? null : Number(row.profile_id),
    runtime: row.runtime,
    providerKind: row.provider_kind,
    model: row.model,
    reasoning: row.reasoning,
    fallbackProfileId: row.fallback_profile_id == null ? null : Number(row.fallback_profile_id),
    fallbackUsed: Boolean(row.fallback_used),
    status: row.status,
    errorCode: row.error_code,
    startedAt: Number(row.started_at),
    completedAt: row.completed_at == null ? null : Number(row.completed_at),
    durationMs: row.duration_ms == null ? null : Number(row.duration_ms),
    inputTokens: row.input_tokens == null ? null : Number(row.input_tokens),
    outputTokens: row.output_tokens == null ? null : Number(row.output_tokens),
    costUsd: row.cost_usd == null ? null : Number(row.cost_usd),
    metadata: json(row.metadata_json, {}),
  };
}

export function getAiRun(id) {
  return decodeAiRun(db.prepare('SELECT * FROM ai_runs WHERE id = ?').get(Number(id)));
}

export function createAiRunAttempt(input = {}) {
  const invocationId = String(input.invocationId || '').trim();
  if (!invocationId) throw new DomainValidationError('AI run invocationId is required.');
  const attempt = Number(input.attempt || 1);
  if (!Number.isInteger(attempt) || attempt < 1) throw new DomainValidationError('AI run attempt must be a positive integer.');
  const attemptKind = requireAiEnum(input.attemptKind || 'primary', AI_ATTEMPT_KIND_SET, 'AI attempt kind');
  const role = requireAiEnum(input.role, AI_ROLE_SET, 'AI role');
  const runtime = requireAiEnum(input.runtime, AI_RUNTIME_SET, 'AI runtime');
  const providerKind = requireAiEnum(input.providerKind, AI_PROVIDER_SET, 'AI provider kind');
  const startedAt = Number(input.startedAt || Date.now());
  if (!Number.isFinite(startedAt) || startedAt <= 0) throw new DomainValidationError('AI run startedAt must be a positive timestamp.');
  const inserted = db.prepare(`INSERT INTO ai_runs(
    invocation_id, attempt, attempt_kind, role, profile_id, runtime, provider_kind, model, reasoning,
    fallback_profile_id, fallback_used, status, error_code, started_at, completed_at, duration_ms,
    input_tokens, output_tokens, cost_usd, metadata_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', '', ?, NULL, NULL, NULL, NULL, NULL, ?)`).run(
    invocationId, attempt, attemptKind, role, input.profileId == null ? null : Number(input.profileId), runtime,
    providerKind, String(input.model || ''), String(input.reasoning || ''),
    input.fallbackProfileId == null ? null : Number(input.fallbackProfileId), input.fallbackUsed ? 1 : 0,
    startedAt, JSON.stringify(normalizeAiRunMetadata(input.metadata || {})),
  );
  return getAiRun(Number(inserted.lastInsertRowid));
}

export function finishAiRunAttempt(id, changes = {}) {
  const current = getAiRun(id);
  if (!current) throw new DomainValidationError(`AI run not found: ${id}`);
  const status = requireAiEnum(changes.status || current.status, AI_RUN_STATUS_SET, 'AI run status');
  const completedAt = changes.completedAt == null ? (status === 'running' ? null : Date.now()) : Number(changes.completedAt);
  if (completedAt != null && (!Number.isFinite(completedAt) || completedAt < current.startedAt)) {
    throw new DomainValidationError('AI run completedAt must be at or after startedAt.');
  }
  const nullableNumber = (value, label) => {
    if (value == null) return null;
    const number = Number(value);
    if (!Number.isFinite(number)) throw new DomainValidationError(`${label} must be a finite number.`);
    return number;
  };
  const metadata = normalizeAiRunMetadata({ ...current.metadata, ...(changes.metadata || {}) });
  const model = changes.model == null ? current.model : String(changes.model || '');
  const reasoning = changes.reasoning == null ? current.reasoning : String(changes.reasoning || '');
  db.prepare(`UPDATE ai_runs SET status = ?, error_code = ?, completed_at = ?, duration_ms = ?,
    model = ?, reasoning = ?, input_tokens = ?, output_tokens = ?, cost_usd = ?, metadata_json = ? WHERE id = ?`).run(
    status, String(changes.errorCode || ''), completedAt,
    completedAt == null ? null : Math.max(0, completedAt - current.startedAt), model, reasoning,
    nullableNumber(changes.inputTokens, 'AI inputTokens'), nullableNumber(changes.outputTokens, 'AI outputTokens'),
    nullableNumber(changes.costUsd, 'AI costUsd'), JSON.stringify(metadata), current.id,
  );
  return getAiRun(current.id);
}

export function listAiRuns({ role = null, profileId = null, invocationId = null, status = null, limit = 100 } = {}) {
  const where = [];
  const params = [];
  if (role != null) {
    where.push('role = ?');
    params.push(requireAiEnum(role, AI_ROLE_SET, 'AI role'));
  }
  if (profileId != null) {
    where.push('profile_id = ?');
    params.push(Number(profileId));
  }
  if (invocationId != null) {
    where.push('invocation_id = ?');
    params.push(String(invocationId));
  }
  if (status != null) {
    where.push('status = ?');
    params.push(requireAiEnum(status, AI_RUN_STATUS_SET, 'AI run status'));
  }
  params.push(Math.max(1, Math.min(1000, Number(limit || 100))));
  return db.prepare(`SELECT * FROM ai_runs ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY started_at DESC, id DESC LIMIT ?`).all(...params).map(decodeAiRun);
}

// Semantic jobs: thin record persistence only (schema lives in the serialized
// startup migration above). The state machine, fingerprinting, budget
// validation, and claim/reservation rules are owned by semantic_jobs.js.
const SEMANTIC_JOB_RECORD_COLUMNS = new Set([
  'id', 'kind', 'fingerprint', 'versions_json', 'input_json', 'observation_json',
  'candidate_count', 'context_bytes', 'estimated_input_tokens', 'estimation_method',
  'budget_json', 'status', 'claimant', 'claimed_at', 'deadline_at',
  'terminal_outcome', 'terminal_reason', 'revisit_condition', 'result_json',
  'decided_at', 'used_model_calls', 'reserved_model_calls',
  'used_input_tokens', 'reserved_input_tokens',
  'used_output_tokens', 'reserved_output_tokens',
  'used_tool_calls', 'reserved_tool_calls', 'used_wall_time_ms',
  'repairs_used', 'attempts_count', 'has_unknown_usage', 'created_at', 'updated_at',
]);

const SEMANTIC_JOB_ATTEMPT_RECORD_COLUMNS = new Set([
  'id', 'job_id', 'seq', 'mode', 'status', 'hypothesis', 'evidence_fingerprint',
  'reserved_model_calls', 'reserved_input_tokens', 'reserved_output_tokens',
  'reserved_tool_calls', 'actual_input_tokens',
  'actual_cached_input_tokens', 'actual_output_tokens', 'actual_reasoning_tokens',
  'actual_model_calls', 'actual_tool_calls', 'actual_wall_time_ms',
  'usage_unknown', 'receipt_id', 'reconcile_receipt_id', 'created_at', 'settled_at',
]);

export function insertSemanticJobRecord(record) {
  const entries = Object.entries(record || {}).filter(([key]) => SEMANTIC_JOB_RECORD_COLUMNS.has(key));
  const columns = entries.map(([key]) => key);
  if (!columns.includes('id')) throw new DomainValidationError('Semantic job record id is required.');
  db.prepare(`INSERT INTO semantic_jobs(${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...entries.map(([, value]) => value ?? null));
  return getSemanticJobRecord(record.id);
}

export function getSemanticJobRecord(id) {
  if (!id) return null;
  return db.prepare('SELECT * FROM semantic_jobs WHERE id = ?').get(String(id)) || null;
}

export function findSemanticJobRecord(kind, fingerprint) {
  return db.prepare('SELECT * FROM semantic_jobs WHERE kind = ? AND fingerprint = ?')
    .get(String(kind), String(fingerprint)) || null;
}

export function updateSemanticJobRecord(id, patch = {}) {
  const entries = Object.entries(patch).filter(([key]) => SEMANTIC_JOB_RECORD_COLUMNS.has(key) && key !== 'id');
  if (entries.length === 0) throw new DomainValidationError('Semantic job update is empty.');
  const result = db.prepare(`UPDATE semantic_jobs SET ${entries.map(([key]) => `${key} = ?`).join(', ')} WHERE id = ?`)
    .run(...entries.map(([, value]) => value ?? null), String(id));
  if (Number(result.changes || 0) !== 1) throw new DomainValidationError(`Semantic job not found: ${id}`);
  return getSemanticJobRecord(id);
}

export function insertSemanticJobAttemptRecord(record) {
  const entries = Object.entries(record || {}).filter(([key]) => SEMANTIC_JOB_ATTEMPT_RECORD_COLUMNS.has(key));
  const columns = entries.map(([key]) => key);
  if (!columns.includes('id') || !columns.includes('job_id')) {
    throw new DomainValidationError('Semantic job attempt record id and job_id are required.');
  }
  db.prepare(`INSERT INTO semantic_job_attempts(${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...entries.map(([, value]) => value ?? null));
  return getSemanticJobAttemptRecord(record.id);
}

export function getSemanticJobAttemptRecord(id) {
  if (!id) return null;
  return db.prepare('SELECT * FROM semantic_job_attempts WHERE id = ?').get(String(id)) || null;
}

export function updateSemanticJobAttemptRecord(id, patch = {}) {
  const entries = Object.entries(patch).filter(([key]) => SEMANTIC_JOB_ATTEMPT_RECORD_COLUMNS.has(key) && key !== 'id' && key !== 'job_id');
  if (entries.length === 0) throw new DomainValidationError('Semantic job attempt update is empty.');
  const result = db.prepare(`UPDATE semantic_job_attempts SET ${entries.map(([key]) => `${key} = ?`).join(', ')} WHERE id = ?`)
    .run(...entries.map(([, value]) => value ?? null), String(id));
  if (Number(result.changes || 0) !== 1) throw new DomainValidationError(`Semantic job attempt not found: ${id}`);
  return getSemanticJobAttemptRecord(id);
}

export function findSemanticJobAttemptByAnyReceipt(receiptId) {
  if (!receiptId) return null;
  const key = String(receiptId);
  return db.prepare('SELECT * FROM semantic_job_attempts WHERE receipt_id = ? OR reconcile_receipt_id = ?').get(key, key) || null;
}

export function listSemanticJobAttemptRecords(jobId) {
  return db.prepare('SELECT * FROM semantic_job_attempts WHERE job_id = ? ORDER BY seq ASC').all(String(jobId));
}

function migrateLegacyFiles() {
  if (getAppState('legacy_migrated') === '1') return;
  const interestingFile = path.resolve('.interesting-posts.json');
  if (fs.existsSync(interestingFile)) {
    try {
      const candidates = JSON.parse(fs.readFileSync(interestingFile, 'utf8'));
      if (Array.isArray(candidates)) upsertCandidates(candidates, { saved: true });
    } catch {
      // Leave a malformed legacy file untouched; the new database remains usable.
    }
  }
  const automationFile = path.resolve('.automation-state.json');
  if (fs.existsSync(automationFile)) {
    try {
      const state = JSON.parse(fs.readFileSync(automationFile, 'utf8'));
      if (state?.lastPostedAt) setAppState('last_posted_at', state.lastPostedAt);
    } catch {
      // Legacy state is optional.
    }
  }
  setAppState('legacy_migrated', '1');
}

if (!readOnlyScorecard) migrateLegacyFiles();
