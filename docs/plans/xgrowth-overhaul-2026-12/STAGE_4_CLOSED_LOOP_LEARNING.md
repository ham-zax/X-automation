# Stage 4: Closed-Loop Learning & Attribution

**Analytical frameworks:** `thinking-scientific-method` (Hypothesis Differential) + `aegis__first-principles-review`
**Lenses:** Senior Engineer + Data Scientist

---

## 1. Scientific Differential: Why Zero Rules Were Learned Across 768 Sends

**Symptom:** Across `847` publication attempts (`768` confirmed published), `learned_rules = 0`, `growth_performance_analysis_v1.verifiedStyleGroups = 0`, `dynamic_expression_state_v1.measuredCount = 0`, and `74` publication measurements sit permanently overdue.

| Hypothesis | Falsifiable Prediction | Live SQLite & Code Observation | Verdict |
| --- | --- | --- | --- |
| **H1. `publication_measurements` data starvation** | `recordPublicationMeasurement` has no active caller after `automation.js` was retired; `analytics-record` writes only to `post_metrics`. | **Confirmed.** `automation.js:199` is the sole caller of `recordPublicationMeasurement`, and `AGENTS.md` Hard Rule #3 forbids running `automation.js`. `publication_measurements` froze in Sept (`78` rows total; **0** for quotes, **0** for replies, only **3/9** originals). | **SURVIVOR (Root Cause #1)** |
| **H2. Uninvoked rule generator & empty experiments** | No automated loop calls `experiment-assign` or `learning-refresh`. | **Confirmed.** `learning-refresh` (`agent_bridge.js:2719`) is only exposed as a manual CLI/dashboard call. Neither `arm-growth-live.md` nor `growth_analytics_runner.js` calls it. Experiments #1 and #2 return `variants: []`. | **SURVIVOR (Root Cause #2)** |
| **H3. Zero-median statistical collapse** | `growth_performance_learning.js` gates on `medianEngagementRate > 0`, which is always `0` on a small account. | **Confirmed.** `growth_performance_analysis_v1` evaluated `388` posts across 5 verified groups (`sample >= 5`), yet every group reported `medianImpressions: 1, medianLikes: 0, medianReplies: 0, medianEngagementRate: 0` (X counts the author's own render as 1 view) → `verifiedStyleGroups: 0`. | **SURVIVOR (Root Cause #3)** |
| **H4. Missing post-level conversion attribution** | `analytics-record` scrapes the summary Content list, which omits per-post `profile_visits` and `new_follows`. | **Confirmed.** Only `12/1,018` (`1.2%`) `account_analytics` rows have `profile_visits` and `11/1,018` (`1.1%`) have `new_follows`. Per-post conversion lives in individual Post Analytics drawers, not the overview table. | **SURVIVOR (Root Cause #4)** |
| **H5. No real engagement signal exists in SQLite** | Zero positive responses or follower movement occurred. | **Falsified.** SQLite already holds **61 `target_reply` events**, **50 liked posts**, **22 posts with replies**, **5 mutuals**, and a Nov 12 follower count of **72** (`growth_follower_observation_v1`) up from 64 in Sept (`account_metrics`). | **RULED OUT** |
| **H6. Burst-induced silent deboost contaminated the dataset (Simpson's Paradox)** | Slicing `post_metrics` by day reveals that `1`-view rows cluster inside a single burst-penalty window rather than evenly across all days. | **Confirmed.** `395/768` posts (`51.4%`) were fired in one 72-hour burst on **Oct 9–11** (`106 → 214 → 75`/day), collapsing `p90` to `2` views and `0` likes for ~24 days (`Oct 9–Nov 2`). On unthrottled days (`Oct 7–8`, `Nov 4`, `Nov 13`), `@ham_zax` achieved **18–60 median views**, **78–142 p90 views**, and **20.0%–38.2% author reply-back rates**. Mixing deboosted days into learning dragged every style group's median to `1` view / `0%` engagement. | **SURVIVOR (Root Cause #5 — Regime Contamination)** |

---

## 2. Split-Brain & Duplicate-Owner Audit

Four separate learning subsystems exist with zero closed edges back to discovery or writing:

| Subsystem | Data Read | Failure Mode | Current Effect |
| --- | --- | --- | --- |
| **Phase 4–5 Academic Loop** (`experiments.js` → `learning.js`) | `publication_measurements` + `experiments` | Starved since `automation.js` retired; requires multi-period `repeated` statistical thresholds impossible at 72 followers | **0 rules** (100% inert) |
| **Style Performance Analyzer** (`growth_performance_learning.js`) | `post_metrics` (`account_analytics`) | Median collapse (`0%`); plus `store.js:6852` sorts `ORDER BY p.published_at DESC` even though `1,017/1,018` `account_analytics` rows have `published_at IS NULL` (silently truncating fresh captures) | **0 verified groups**; passive text ignored |
| **Expression Bandit** (`dynamic_expression.js`) | `dynamic_expression_state_v1` | Disconnected in `07b5387`; `measuredCount: 0` across all 7 arms even when wired | **Orphaned** |
| **Follower & Relationship Reality** (`relationship_events` + `growth_follower_observation_v1`) | Live mentions + profile observation | `growth-followers-record` writes `72` into TTL-bound `app_state` instead of `account_metrics` (reverts to `64` once stale); `61` `target_reply` events never re-rank targeting or voice | **Unwired goldmine** |

---

## 3. First-Principles Redesign: One Working Small-Account Closed Loop

```text
First Principle: A 72-follower autonomous account improves only when real human responses
                 (author reply-backs, likes, mutuals, profile visits, net follower delta)
                 automatically re-rank WHO it talks to, WHAT formats it ships, and HOW it writes.
Non-negotiables: Zero invented metrics; send/content safety gates unchanged; Laplace-smoothed
                 bounded adjustments so one viral fluke never hijacks behavior.
Assumptions to Drop:
  1) Wait for multi-period A/B significance before adapting anything.
  2) Evaluate small accounts with median engagement rate (zero-inflated below ~500 followers).
  3) Maintain 3 competing learning pipelines simultaneously.
Smallest Sufficient Path: One unified metric ledger + one sparse-safe 14-day scorer + one compact
                          adaptation digest feeding Scout, Watchlist, and Writer.
```

### Step 1: Unify & Repair the Metric Ledger (`store.js`, `agent_bridge.js`, `ops/`)
1. **Fix `getPerformanceSnapshot` (`store.js:6848`):** Sort by `COALESCE(p.published_at, p.captured_at) DESC`.
2. **Backfill `published_at` & close `publication_measurements`:** When `recordPerformanceSnapshot` / `analytics-record` ingests a known `outputTweetId`, automatically derive `published_at` from `publication_attempts.created_at` (or Snowflake `tweetIdTimeMs()`) and record matching `publication_measurements` windows.
3. **Durable follower history:** Have `recordGrowthFollowerObservation` also append a row to `account_metrics` (`source: 'authenticated_x_profile'`) so follower progression never disappears after TTL expiry.
4. **Split cheap HTTP post metrics from deep browser analytics:**
   - Add a lightweight pure-Node `x-read` post-metric refresh (`ops/refresh_post_metrics.mjs`, zero LLM, zero Chrome) running every 6–12h to update `views`, `likes`, `replies`, `reposts` for the last 25 `confirmed_published` tweets older than 2h.
   - Fix `ops/analytics_collector_prompt.md` so skipping abbreviated `2.5K` rows while recording exact rows emits `"outcome": "collected"` directly, and focus the browser analytics run on **weekly** account overview + per-post drawer capture (`profile_visits`, `new_follows`) on the **top 5 recent Originals/Quotes**.

### Step 2: Silent Reply-Deboost Circuit Breaker & Regime-Aware Learning (`health.js`, `growth_performance_learning.js`)
1. **Cohort-wide silent deboost circuit breaker (`health.js`):**
   - Preserve the existing principle that low reach on a single post or small sample never blocks sends.
   - Add a high-confidence **cohort-wide silent deboost detector**: if `>= 15` mature (`>12h` old) published replies within a rolling 72h window exhibit **`p90 <= 3` views AND `0` likes/replies/author-responses**, emit `deboost_suspected` and automatically enforce a **72-hour reply cooldown** (main-feed Quotes/Originals remain optional, since Oct 12 evidence showed Quotes still reached `186–222` views during reply deboost).
   - Clear `deboost_suspected` automatically after the cooldown once a small probe batch (`3–5` replies) clears `> 5` views or non-zero engagement within 24h.
2. **Regime-aware scoring (`growth_performance_learning.js`):**
   - Exclude or separately bucket `deboost_suspected` windows (including the historical `Oct 9–Nov 2` collapse) from 14-day voice/topic/tier rankings so platform spam-bin days never poison style or target decisions.

### Step 3: Sparse-Safe Small-Account Metrics (`growth_performance_learning.js`)
Replace `medianEngagementRate > 0` with four rolling 14-day, regime-clean, Laplace-smoothed conversion rates (`minSample >= 8`):

| Metric | Data Source | Decision It Drives |
| --- | --- | --- |
| **1. Author Reply-Back Rate** (`target_reply / our_reply`) | `relationship_events` (`61/774` already in DB) | Ranks author follower tiers, topic groups, `surfaceStrategy`, and mood/social modes by real two-way conversations |
| **2. Breakout Hit Rate** (`% posts with views >= 10 OR likes + replies >= 1`) | `post_metrics` (immune to X's 1 self-view floor) | Separates invisible `1-view` waste from posts entering real feeds |
| **3. Reciprocity / Mutual Velocity** (new `responsive`/`recurring`/`mutual` per 14d) | `relationship_profiles` + `audience` | Tracks direct progress toward `30–50` active builder mutuals |
| **4. Main-Feed Conversion Yield** (`profile_visits` + `new_follows` on Originals/Quotes + 14d net follower delta) | Weekly browser drawer check + `account_metrics` | Validates whether profile wall converts clicks into follows and work |

### Step 4: Close the Feedback Edges (`N8 → N2 / N3 / N4`)
Emit one compact deterministic `digest` (`<= 4` lines) inside `growth_performance_analysis_v1`:
- **`N8 → N2` (Scout & Watchlist):** Auto-promote authors who send `target_reply` into the 14-day Tier A/B watchlist; cool down authors with `3+` unanswered replies in 14d; apply bounded (`±15%`) Scout topic/tier weighting from 14-day Reply-Back & Breakout rates.
- **`N8 → N3/N4` (Mood & Writer):** Pass the 4-line 14-day digest into Scout `pace.learning` and Writer context (e.g., *"Concrete frontend/systems notes earned 31% reply-backs; generic praise earned 9%; 0 Originals in 7d → prioritize 1 Craft Quote or Proof Original"*).
- **Owner 5-Minute Weekly Review (`growth-scorecard`):** One clean summary command showing net followers, new mutuals, Reply-Back Rate, Breakout Hit Rate, main-feed count, top 3 winning exchanges, and worst 3 zero-view patterns.

---

## 4. Owner & Retirement Matrix

| Module | Disposition | Reason |
| --- | --- | --- |
| `store.js` (`post_metrics` + `publication_measurements` + `account_metrics`) | **Unify** | Single metric truth; eliminates split-brain follower counts and starved measurement windows |
| `health.js` | **Add `deboost_suspected` Circuit Breaker** | Detects cohort-wide silent reply-deboosting (`>=15` mature replies in 72h at `p90<=3` & `0` eng) and triggers a 72h reply cooldown instead of burning hundreds of replies into a spam sink |
| `growth_performance_learning.js` | **Upgrade to Canonical Scorer** | Regime-aware sparse-safe Reply-Back + Breakout Hit Rates (excluding deboost windows) + compact 14d adaptation digest |
| `learning.js` + `experiments.js` | **Park until `>= 500` followers** | Keep tests green, stop expecting multi-period A/B rules to fire at 72 followers |
| `dynamic_expression.js` (UCB1 bandit) | **Retire bandit; keep `computeCadenceEntropy`** | Zero measured pulls; keep anti-monotony entropy helper only |
| `growth_analytics_runner.js` + `ops/analytics_collector_prompt.md` | **Fix prompt & narrow scope** | Emit `collected` cleanly on rounded skips; shift routine post counts to `x-read` |
