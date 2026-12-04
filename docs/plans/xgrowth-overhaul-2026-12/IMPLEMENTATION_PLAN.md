# XGrowth Overhaul Implementation Plan (Phases 0–4)

**Baseline commit:** `07b5387` (`488/488` tests passing)
**Target repository:** `/home/ubuntu/repo/x_test` (ARM production host)
**Execution model:** Subagents implement isolated work packages (`WP0`–`WP4`) in git worktrees; the main orchestrator reviews diffs, verifies serial tests (`node --test --test-concurrency=1 tests/*.test.mjs`), merges cleanly, and coordinates host-side operations.

---

## Phase Overview & Subagent Work Packages

| Work Package | Phase | Parallelizable? | Key Files Owned | Primary Acceptance Gate |
| --- | --- | --- | --- | --- |
| **`WP0`** | Phase 0: Runtime Unblock, Velocity/Sleep Guard & `act.js` Race Fix | Sequential first | `act.js`, `growth_product_policy.js`, `ops/systemd/arm/growth-agent.yaml`, `ops/systemd/arm/x-test-growth-agent.service`, `AGENTS.md`, `docs/FUTURE_IMPROVEMENTS.md`, `ops/systemd/README.md`, `docs/AGENT_WORKFLOW.md`, `tests/act.test.mjs`, `tests/growth_config.test.mjs` | Full tests pass + IST sleep window & `<1k` daily caps configured + late reply-context tests pass + healthy role provider verified + Chrome CDP `9222` up |
| **`WP1`** | Phase 1: Unified Metric Ledger, Deboost Circuit Breaker & Learning Loop | After `WP0` | `store.js`, `health.js`, `agent_bridge.js` (analytics/followers handlers), `growth_performance_learning.js`, `growth_analytics_runner.js`, `ops/analytics_collector_prompt.md`, `ops/refresh_post_metrics.mjs` (new), `tests/growth_performance_learning.test.mjs` (new), `tests/analytics_collector_outcome.test.mjs`, `tests/follower_observation_status.test.mjs` | `growth-analysis-refresh` outputs regime-clean Reply-Back/Breakout rates & digest; `health.js` `deboost_suspected` 72h breaker tested; `account_metrics` records durable followers; `COALESCE` ordering & Snowflake backfill tested |
| **`WP2`** | Phase 2: Small-Account Growth Engine (`64 → 1,000`) | After `WP1` *(parallel with `WP3`)* | `x_reads.js`, `source_refresh.js`, `relationship.js`, `scout.js`, `writing_strategy.js`, `engagement.js`, `agent_bridge.js` (`quote-prepare`), `ops/systemd/arm/arm-growth-live.md`, `tests/scout.test.mjs`, `tests/relationship*.test.mjs`, `tests/writing_strategy*.test.mjs` | Watchlist seeded (30–50 Tier A/B peers); `scout` ranks Tier A/B + emits `mainFeedCue` + `authorTier`; `quote-prepare` preserves `contentReview` |
| **`WP3`** | Phase 3: Human Persona, Proof Vault & Living Mood | After `WP1` + **owner Proof Vault sign-off** *(parallel with `WP2`)* | `persona/hamza-v1.json`, `persona_tone.js`, `persona.js`, `drafting.js`, `behavior.js`, `act_reply_writer.js`, `reply_contract.js`, `dynamic_expression.js`, `ops/systemd/arm/arm-growth-live.md`, `tests/persona_tone.test.mjs`, `tests/reply_contract.test.mjs`, `tests/proof_vault_grounding.test.mjs` (new) | 10-post 3-mood replay shows distinct voice + variable daily volume with 0 parroting / 0 unattested claims; unattested first-person claims fail closed |
| **`WP4`** | Phase 4: ARM Soak, 24h Deboost Check & Weekly Scorecard | After `WP2` + `WP3` | `agent_bridge.js` (`growth-scorecard`), host systemd timers, owner X profile funnel | 3-block live ARM canary + 24h deboost check (`>5` views / non-zero eng) clean, timers enabled, `growth-scorecard` operational, 14-day watch signals tracked |

---

## Detailed Specification by Work Package

### `WP0` — Phase 0: Baseline Hygiene, Velocity/Sleep Guard & Live Runtime Unblock

**Problem solved:** Live ARM runs currently fail on `opencode2api` proxy exhaustion (`0/170` healthy exits), stopped Chrome/Xvfb services (`9222` down), and the `reply_context_unverified` race proven in live attempts `#838`, `#842`, and `#846`. In addition, the live `growth-policy` has `sleepStart: "00:00", sleepEnd: "00:00"` and `dailyLimit: null` across all lanes—leaving the exact Oct 9–11 burst hazard (`106 → 214 → 75` replies/day triggering a ~24-day silent reply-deboost) armed whenever timers turn back on.

**Tasks:**
1. **`act.js` (`runComposerSend`, lines 498–524):**
   - Extract `replyContextReady(snapshot, { action, targetAuthor, targetSnippet })`.
   - Keep the read-only observation loop polling until **both** `composerPrefillMatches(snapshot, expectedText)` **and** `replyContextReady(...)` succeed (within the bounded read-only poll budget; never click unless both hold).
   - Tighten `composerPrefillMatches` (`act.js:309–331`): when the textbox subtree is distinguishable in the accessibility snapshot, verify the textbox does not contain extra unapproved trailing/leading text while keeping multi-line `StaticText` matching intact.
2. **Velocity & IST Sleep Guard (prevent repeat of Oct 9–11 silent reply-deboost):**
   - **`growth_product_policy.js` & live saved `growth-policy`:** Configure a real human sleep window (`activity.sleepStart: "01:00"`, `activity.sleepEnd: "08:30"`, `timeZone: "Asia/Kolkata"`) and explicit `<1,000`-follower daily ceilings (`lanes.reply.dailyLimit: 15`, `lanes.quote.dailyLimit: 2`, `lanes.original.dailyLimit: 2`) so the 5-minute timer (`288` wakes/day) can never fire `100–200+` replies/day into X's anti-spam classifier. Verify enforcement at the pre-send/claim boundary (not merely advisory text).
3. **Provider & config alignment:**
   - **`ops/systemd/arm/growth-agent.yaml`:** Switch all 7 `roles.*` off the broken `opencode2api/deepseek-v4.1-flash-free` proxy to the owner-approved healthy provider (`mistral/deepseek-v4-1-flash-1017` or native `codex` `gpt-6.1-terra`).
   - **`ops/systemd/arm/x-test-growth-agent.service` & `AGENTS.md`:** Sync unit `Description`/comments and the Owner re-arm section with the chosen `growth-agent.yaml` engine/model. Clarify `AGENTS.md` Hard Rule #5 so single-post low reach remains non-blocking while **cohort-wide silent deboosting** (`>=15` mature replies in 72h at `p90<=3` & `0` engagement) is a valid platform-protection circuit breaker, and note that owner-saved `growth-policy` daily ceilings are hard limits (not ad-hoc quotas).
   - **`docs/FUTURE_IMPROVEMENTS.md`, `ops/systemd/README.md`, `docs/AGENT_WORKFLOW.md`:** Correct stale references to the retired 16-rule check matrix and obsolete 30-char multi-line prefill note.
4. **Tests (`tests/act.test.mjs`, `tests/growth_config.test.mjs`, policy limit tests):**
   - Add tests for late-hydrating reply context (prefill ready on poll 1, reply context ready on poll 3 → publishes; reply context absent across all polls → `not_sent / reply_context_unverified`, `sendBoundaryCrossed: false`, zero clicks).
   - Add test rejecting unapproved extra text inside a parseable textbox node.
   - Verify daily ceiling and IST rest-window enforcement block routine excess sends without blocking reconciliation or emergency recovery.
5. **Host-only step (orchestrator, not coding subagent):**
   - Start `webharness-xvfb.service` and `webharness-chrome.service`, verify port `9222` listening and `npm run browser:check` authenticated as `@ham_zax`, apply the saved `growth-policy` sleep window and daily caps on ARM, and run 1 dry-run `reply-generate` smoke check against the updated role provider.

**Acceptance criteria:**
- `node --test --test-concurrency=1 tests/*.test.mjs` exits `0` (all tests pass).
- `git diff --check` clean.
- `npm run --silent agent -- growth-policy` confirms `sleepStart: "01:00"`, `sleepEnd: "08:30"`, `reply.dailyLimit: 15`, `quote.dailyLimit: 2`, `original.dailyLimit: 2`.
- Live `reply-generate` smoke returns schema-valid output; CDP `9222` authenticated as `@ham_zax`.

---

### `WP1` — Phase 1: Close the Metric Ledger, Deboost Circuit Breaker & Small-Account Learning Loop

**Problem solved:** Eliminates `publication_measurements` starvation, `published_at IS NULL` truncation, split-brain follower counts (`64` vs `72`), rounded-row analytics blocks, `medianEngagementRate === 0` blindness, undetected cohort-wide silent reply-deboosting, and shadowban-window contamination of learning scores.

**Tasks:**
1. **`store.js`:**
   - `getPerformanceSnapshot` (`line 6848`): change `ORDER BY p.published_at DESC` → `ORDER BY COALESCE(p.published_at, p.captured_at) DESC`.
   - `recordPerformanceSnapshot`: when a recorded `tweet_id` matches a `publication_attempts.output_tweet_id` (or valid Snowflake ID via `tweetIdTimeMs`), auto-backfill `published_at` if null, and automatically record/close matching due `publication_measurements` windows.
   - `recordGrowthFollowerObservation`: also insert a durable snapshot into `account_metrics` (preserving `followers`, carrying forward latest known `following`/`posts`/`likes` or `null`, tagged `source: 'authenticated_x_profile'`) so follower progression survives TTL expiry.
2. **Silent Reply-Deboost Circuit Breaker (`health.js` + `scout.js`/`act.js` gate):**
   - Add cohort-wide deboost detection in `health.js`: inspect mature (`>12h` old) published replies within a rolling 72h window. If `count >= 15` AND `p90(views) <= 3` AND `totalLikes + totalReplies + totalTargetReplies === 0`, emit `deboost_suspected` with an automatic **72-hour reply cooldown** (blocking routine cold replies while leaving main-feed Quotes/Originals optional, matching Oct 12 evidence where Quotes still hit `186–222` views during reply deboost).
   - Never trigger on `< 15` replies or single low-reach posts. Auto-clear once cooldown elapses and a probe batch (`3–5` replies) clears `> 5` views or non-zero engagement within 24h.
3. **Analytics collector & lightweight HTTP refresh:**
   - **`ops/analytics_collector_prompt.md`:** Make step 6 unmistakable: omitting abbreviated rows (`2.5K`) while recording exact-integer rows **must** return `"outcome": "collected"`, never `"blocked"`. Add a targeted step to open Post Analytics drawers for up to **5 recent Originals/Quotes** to capture `profile_visits` and `new_follows`.
   - **`growth_analytics_runner.js`:** Broaden `ROUNDED_ROWS_REASON` slightly (case-insensitive `[KMkm]`, comma/and lists) as a backup safety net.
   - **`ops/refresh_post_metrics.mjs` (new, pure Node, zero LLM, zero Chrome):** Reads up to 25 recent `confirmed_published` tweets older than 2h via `x_reads.js` (`xRead({ kind: 'post', id })`), persists exact public counts via `recordPerformanceSnapshot`, and exits cleanly without touching browser tabs. Wire optional periodic trigger from `ops/live_session_preflight.mjs` (at most once per 6h, non-blocking).
4. **Regime-aware `growth_performance_learning.js`:**
   - Exclude or separately bucket `deboost_suspected` windows (including the historical `Oct 9–Nov 2` collapse) so spam-bin days never drag healthy style/topic scores to `0%`.
   - Keep existing output fields backward-compatible while adding rolling 14-day sparse-safe small-account analytics (Laplace-smoothed `(successes + 1) / (trials + 4)` for ranking, raw `successes/trials` preserved for honesty):
     - `authorReplyBackRate` by `topic`, `socialMode`, `affectStrategy`, `surfaceStrategy`, and `authorFollowerBucket` (joined with `relationship_events` and `publication_attempts`).
     - `breakoutHitRate` (`views >= 10 || likes + replies >= 1`).
     - `mainFeedYield` (counts + `profile_visits` / `new_follows` on Originals & Quotes + 14d net follower delta).
     - Compact `digest` array (`<= 4` short, concrete adaptation cues for Scout & Writer).
5. **Tests:**
   - `tests/growth_performance_learning.test.mjs` (new): sparse zero-median dataset + synthetic `Oct 9–11` deboost window confirms regime exclusion and valid `authorReplyBackRate`, `breakoutHitRate`, and `<= 4`-line `digest`.
   - Add `deboost_suspected` circuit-breaker unit tests (trips at `>=15` mature replies with `p90<=3` & `0` eng; does NOT trip on `<15` replies or healthy days; leaves Quotes allowed; clears after probe recovery).
   - Update `tests/follower_observation_status.test.mjs` and `tests/analytics_collector_outcome.test.mjs`.

**Acceptance criteria:**
- `npm run --silent agent -- growth-analysis-refresh` produces non-empty regime-clean `authorReplyBackRate`, `breakoutHitRate`, and `digest` against the real SQLite store (separating Oct 9–Nov 2 deboost noise).
- `health.js` circuit-breaker tests verify 72h reply cooldown behavior.
- `operator-status` reflects durable follower count from `account_metrics`.
- Full serial test suite passes.

---

### `WP2` — Phase 2: Small-Account Growth Engine (`64 → 1,000`)

**Problem solved:** Eliminates follower-size blindness (`605/605` unknown), cold-spraying 325 strangers once, empty `x-signal-watchlist`, mega-account viral mimicry, and Quote/Original workflow friction.

**Tasks:**
1. **Follower-size capture & owner-tier-aware reach curve:**
   - **`x_reads.js` (`slimPost`, line 90) & `source_refresh.js`:** Extract and preserve `authorFollowers` (and `bookmarks` when available) from XActions tweet/author payloads into stored candidates and `relationship_profiles`.
   - **`relationship.js` (`reachModifier`, lines 304–315):** Pass `ownerFollowers` context; when `ownerFollowers < 1000`, score `150–3,000` (`+3`), `3,000–25,000` (`+2`), `25k–100k` (`0`), `100k+` (`-1` unless responsive/mutual), `<150` (`0`). Keep existing curve for `>= 1000`.
2. **Peer Ring (`x-signal-watchlist`) & `scout.js` upgrades:**
   - **`scout.js` (`readScoutInput`, `buildScoutCards`):**
     - Read `x-signal-watchlist` targets; add `+1.2` soft boost for Tier A/B watchlist members and soft cooldown (`-1.5`) when `ourRepliesToThem >= 3 && theirRepliesToUs === 0` in 14 days.
     - Attach `authorFollowers` and `authorTier` (`tier_a_peer`, `tier_b_connector`, `tier_c_large`, `unknown`) to each `T1` card.
     - Add descriptive `mainFeedCue` in `pace` when `originalsLast24h + quotesLast24h === 0` and `lastMainFeedAt` is older than `36h`.
     - Surface `WP1`'s compact `digest` in `pace.learning.digest` and apply bounded (`±15%` max) topic/tier adjustment when `minSample >= 8`.
   - **Auto-maintain Peer Ring (`engagement.js` / `relationship.js`):** When a `target_reply` event is observed from a Tier A/B author, auto-upsert them into `x-signal-watchlist` with a 14-day refresh timestamp; prune stale cold non-responders after 14 days (capped at 60 active targets).
3. **Retire mega-account mimicry & add `quote-prepare`:**
   - **`writing_strategy.js`:** Below `1,000` owner followers, disable `mid`/`large`/`very_large` external viral cohorts as style targets and surface small-account proof formats (demo teardown, before/after UX or systems trade-off, debugging post-mortem) + link-in-self-reply rule.
   - **`agent_bridge.js` & `ops/systemd/arm/arm-growth-live.md`:** Add composite `quote-prepare` bridge command (`route(quote) → create-draft → writing-strategy-select → writer-generate` atomically, returning `{ draft, queueItem, decision, writerInvocationId, review }`, preserving all `contentReview` and delegation gates).
   - **Seed `x-signal-watchlist` & tighten cold follow cap** (`growth-policy` `social.follow.maxPer24Hours: 3`) once merged.
4. **Tests:** Expand `tests/scout.test.mjs`, relationship tests, and `writing_strategy` / `quote-prepare` tests.

**Acceptance criteria:**
- `scout` ranks a responsive `800`-follower Tier A builder above a cold `200k` thread with `80` replies and emits `authorTier` + `mainFeedCue`.
- `quote-prepare` produces a `contentReview`-verified Quote draft in 1 command.
- Full serial test suite passes.

---

### `WP3` — Phase 3: Human Builder Persona, Proof Vault & Living Mood

**Prerequisite:** Owner approves exact contents of `verifiedStack`, `verifiedPublicWork` (only public repos/projects allowed on X), `verifiedLessons`, and 6–10 core technical stances.

**Tasks:**
1. **Persona v7 & Technical Stances:**
   - **`persona/hamza-v1.json` (`hamza-v7-builder-proof`):** Populate owner-approved `verifiedStack`, `verifiedPublicWork` (with `id`, `fact`, `url`, `maxFrequency: "1_in_15_posts"`), and `verifiedLessons`.
   - Seed 6–10 technical stances via `persona-stance-record` and sync stored SQLite `growth-policy` `editorial.voiceGuidance` to match v7.
2. **Proof Vault grounding (`drafting.js`, `behavior.js`, `reply_contract.js`):**
   - Allow optional `proofVaultIds` in Writer output; `evaluateDraftGates` permits first-person engineering statements only when every referenced `proofVaultId` exists in `persona/hamza-v1.json` and matches the claim. Unattested first-person biography/usage still fails closed (`OWNER_EXPERIENCE_UNGROUNDED`).
3. **Living Mood Engine, Anti-Detection Cadence & Cadence Entropy (`persona_tone.js`, `act_reply_writer.js`, `reply_contract.js`, `dynamic_expression.js`):**
   - **`persona_tone.js`:** Define the 5 distinct human moods (`sharp_builder`, `relaxed_peer`, `curious_tinkerer`, `dry_skeptic`, `low_energy_minimal`; keep legacy mode keys aliased), raise `influence` ceiling `0.1 → 0.45`, prevent back-to-back identical daily moods, expose IST time-of-day energy cue, and pair each mood with a **natural daily volume target band** (e.g., `low_energy_minimal`: 3–6 replies vs active builder days: 10–15 replies, strictly inside the Phase 0 daily ceiling) so cadence variation protects platform trust as well as human voice.
   - **`act_reply_writer.js` & `reply_contract.js`:** Re-wire `computeCadenceEntropy(recentReplies)` as compact `cadenceHint` + add rolling affect-diversity cue (prevent `match`/`reward` from running >70% across the last 6 replies).
   - **`dynamic_expression.js`:** Prune dead UCB1 bandit code (`selectDynamicExpressionPlan`, `recordDynamicExpressionOutcome`), retaining only `readRecentReplyHistory` and `computeCadenceEntropy` (update `tests/dynamic_expression.test.mjs` accordingly).
   - **`ops/systemd/arm/arm-growth-live.md`:** Add 1 startup instruction to set today's mood via `persona-tone-set` if inactive.
4. **Tests:** `tests/proof_vault_grounding.test.mjs` (new), updated `tests/persona_tone.test.mjs`, `tests/reply_contract.test.mjs`, `tests/writer_behavior_provenance.test.mjs`.

**Acceptance criteria:**
- Unattested first-person claims still fail `OWNER_EXPERIENCE_UNGROUNDED`; attested `proofVaultId` claims pass.
- 10-post offline replay across 3 daily moods (`sharp_builder`, `dry_skeptic`, `low_energy_minimal`) yields visibly distinct register/length with 0 parroting and 0 uninvited launch audits.
- Full serial test suite passes.

---

### `WP4` — Phase 4: Controlled ARM Soak, 24h Deboost Check, Weekly Scorecard & Rollout

**Tasks:**
1. **`agent_bridge.js`:** Add `growth-scorecard` read-only command printing a compact 14-day review (net followers, new mutuals, Author Reply-Back Rate, Breakout Hit Rate, `deboost_suspected` status, main-feed count, top 3 exchanges, watchlist size/churn).
2. **Owner 5-minute X profile refresh:** Update `@ham_zax` bio and pin one concrete Proof of Work post.
3. **Supervised 3-block live canary on ARM:** Run `systemctl --user start x-test-growth-agent.service` across 3 alternating blocks (`momentum` → `forYou` → `momentum`) and inspect `publication-attempts`, browser tab cleanup, daily mood, daily-cap accounting, and `x-read` post-metric refresh.
4. **Mandatory 24h Deboost Check before full timer enable:** Wait 24 hours after the 3-block canary and run `ops/refresh_post_metrics.mjs` to confirm canary replies clear `> 5` views or non-zero likes/replies (proving `@ham_zax` is not in a silent reply-deboost) before turning unattended timers back on.
5. **Re-enable timers:** Enable `x-test-growth-agent.timer` and `x-test-growth-analytics.timer`.

### 14-Day Post-Rollout Watch Signals
- Median views per post rises from `1` → **`15+`**; Breakout Hit Rate crosses **`40%+`**.
- Author Reply-Back Rate rises from `21.7%` → **`30%+`**; Continuation Rate crosses **`15–20%+`** (clearing `watch` health).
- Main feed sustains **3–5 Quotes + 3–5 Originals/week**.
- Active mutuals rise from **`5` → `20–30+`** and followers move steadily past **100 → 250**.
