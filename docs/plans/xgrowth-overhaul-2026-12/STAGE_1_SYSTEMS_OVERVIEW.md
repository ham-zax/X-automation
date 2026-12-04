# Stage 1: Top-Down Systems Overview

**Analytical framework:** `thinking-systems` (Systems Mapping & Leverage)
**Lenses:** Senior Engineer + Content Creator
**Audit date:** 2026-12-04 (live ARM SQLite & systemd inspection)

---

## 1. System Boundary & Ground Truth

- **Intended Goal:** Run `@ham_zax` 24/7 like a real, technically sharp, human-feeling developer who grows from **~64–72 to 500–1,000+ relevant followers**, builds genuine peer relationships, and converts profile trust into **networking and inbound engineering work**.
- **Effective System Goal (what the code actually optimizes today):** Safe, low-friction, policy-compliant reply throughput without hallucinating personal facts.
- **Observed Empirical Reality (live ARM SQLite as of 2026-12-04):**
  - **Published queue breakdown (all-time, 820 items):** `775` replies (**94.5%**), `21` quotes (2.6%), `15` originals (1.8%), `7` reposts (0.9%), `2` threads (0.2%).
  - **Last 34 days (463 confirmed published attempts):** `461` replies (**99.6%**), `2` quotes (0.4%), `0` originals, `0` threads, `0` reposts.
  - **Reach & engagement (500 measured posts):** median **1 view**, p90 32 views, max 864 views; 50 posts with likes (10%), 22 with replies (4.4%), only 9–12 with `profile_visits`/`new_follows`.
  - **Audience & network:** `64` followers in `account_metrics` (stale Sept capture; `72` in Nov 12 `growth_follower_observation_v1`), `517` following (`0.12` ratio), `14` niche-relevant followers, `5` mutuals, `4` recurring relationships, `564` one-off `interacted` accounts.
  - **Health & learning:** Account Health `watch` (author response rate **21.7%** across 92 meaningful initial replies; conversation continuation rate **8.7%**, below 10% threshold), **74** due measurements, **0** learned rules.
  - **Runtime:** `x-test-growth-agent.timer` and `x-test-growth-analytics.timer` disabled; `webharness-chrome.service` and `webharness-xvfb.service` stopped since Nov 26; `opencode2api-healthy-proxies.service` failing (`0/170` healthy exits for `deepseek-v4.1-flash-free`).

---

## 2. Directed Graph: XGrowth Nodes & Edges (`N1`–`N8`)

| Node | Role & Key Modules | Edges In (Upstream) | Edges Out (Downstream) | Senior Engineer Verdict | Content Creator Verdict |
| --- | --- | --- | --- | --- | --- |
| **N1. Runtime & Scheduler** | 5-min timer, tab lease, model execution (`attached_live_session.mjs`, `growth-agent.yaml`, systemd) | Cron clock, Chrome CDP `9222`, Pi/Codex providers | Active `GrowthRun` session → `N2`, `N6` | **Red:** Timers off, Chrome/Xvfb down, all 7 roles bound to dead `opencode2api` proxy with no fallback | Nothing compounds if 24/7 uptime stalls |
| **N2. Discovery & Scout** | Collects X Momentum, X Latest, For You, HN, GitHub (`source_refresh.js`, `scout.js`, `tech_news.js`) | `N1` wake, `x_reads.js`, browser For You, `N7` relationship context | Ranked `T0` mentions, `T1` reply/quote cards, `T2` original inspiration → `N3`, `N4` | **Amber:** `x_latest`/`x_momentum` frequently time out or 429 and recycle stale snapshots | Finds viral threads to reply under rather than rising `150–25k` peers who follow back and hire |
| **N3. Persona, Mood & Stance** | Identity, beliefs, stances, daily tone (`persona/hamza-v1.json`, `persona_tone.js`, `behavior.js`, `dynamic_expression.js`) | Owner edits, daily tone state, `N2` context | Persona slice + tone cue → `N4` | **Amber:** Clean schema, but `dynamic_expression` is orphaned and `persona_tone` is locked to `neutral` (`influence: 0`, capped at `0.1`) | **Severe bottleneck:** Polite, accurate, indistinguishable; no mood drift and total ban on personal build proof |
| **N4. Writer & Gatekeeper** | Reply/Post generation + self-checks + independent review (`act_reply_writer.js`, `reply_contract.js`, `drafting.js`, `content_review.js`) | `N2` candidate, `N3` persona, recent 6 replies | Approved text + behavior → `N5`, `N6` | **Green (Replies) / Heavy (Main Feed):** v6 reply contract is lean; Originals/Quotes require a 6–8 call ceremony | Asymmetric friction causes the agent to default to 99.6% replies |
| **N5. Profile & Main Feed** | Owned wall: Originals, Threads, Quotes, Reposts (`editorial.js`, `scheduler.js`, `autonomous_main_feed.js`, `viral_style.js`) | `N2` inspiration, `N4` reviewed drafts | Public profile proof on `@ham_zax` → converts `N6` profile visitors | **Amber:** End-to-end plumbing exists across 6+ modules but sits idle (`0` originals, `2` quotes in 34d) | **Fatal conversion leak:** Replies generate profile clicks that land on a stale wall with zero builder proof |
| **N6. Execution & Social Actions** | Browser send, reconciliation, Likes/Follows (`act.js`, `social_engagement.js`, `publication_reconciliation.js`) | `N4` approved text, `N1` browser tab | Live X posts, Likes, Follows → `N7`, `N8` | **Amber:** Strong atomic-claim and no-blind-retry safety, but `reply_context_unverified` polling race aborts valid replies (#838, #842, #846) | Social actions under-leveraged; `64–72 / 517` follow ratio signals poor reciprocity |
| **N7. Relationship Graph** | Profiles, events, TargetScore, stages (`relationship.js`, `audience.js`, `engagement.js`) | `N6` interactions, `N2` mentions/replies | `T0` active convos + soft ordering boost → `N2` | **Green (Storage) / Weak (Leverage):** 879 profiles tracked cleanly, but 564 are one-off touches and only 4 reached `recurring` | Spraying strangers once builds no network; need repeated touches on 30–50 active peers |
| **N8. Measurement & Learning** | Analytics collector, fixed windows, experiments, learned rules (`growth_analytics_runner.js`, `learning.js`, `growth_performance_learning.js`) | `N6` published tweets, X Analytics scrape | Learned strategy + performance digest → `N2`, `N3`, `N4` | **Red (Broken Loop):** 74 overdue measurements, collector blocked on rounded `2.5K` rows, only ~1% rows have profile-visit/follow data, 0 learned rules | **System flies blind:** Cannot distinguish what earns replies/follows from 1-view waste |

---

## 3. Stocks, Flows, Feedback Loops & System Archetype

### Key Stocks & Flows
- **Relationship Equity** (`5` mutuals, `4` recurring): fills slowly via repeated multi-turn peer exchanges; drains via neglect and cold spray across `564` one-off targets.
- **Profile Credibility Stock** (recent Originals/Quotes showing real engineering taste): near-zero inflow (`0` Originals, `2` Quotes in 34 days).
- **Outbound Reply Volume** (`775` total): high inflow, but **median 1 view** means most volume evaporates unseen.
- **Verified Learning Stock** (`0` rules, `0` measured bandit arms): zero inflow because `N8` measurement and attribution lag or break.

### Dominant Feedback Loops & Delays
1. **L1 — Missing Conversion Loop (Broken Reinforcing):** Good reply → profile click → visitor sees credible builder wall → Follow + DM/networking → higher `Thunder` in-network boost on next post. *Broken at step 3 (idle N5 wall + zero personal build proof).*
2. **L2 — Asymmetric Friction Loop (Reinforcing):** High ceremony on Originals/Quotes + low friction on Replies → agent chooses Replies 99.6% of the time → profile stays empty → main-feed reach stays dead → agent avoids Originals even more.
3. **L3 — Blind Adaptation Loop (Broken Balancing):** Publish → measure 15m/1h/6h/24h + profile visits/follows → adapt targeting/voice. *Infinite delay because `publication_measurements` stopped updating, analytics stalled, and `learning.js` thresholds never fire.*
4. **L4 — Safety-vs-Magnetism Loop (Over-damped Balancing):** Fear of hallucination/bot cringe → ban personal projects, cap tone at `0.1`, remove variation → accurate polite replies that blend into background → one-word "thanks", low continuation (`8.7%`), zero follows.

### System Archetype
**Shifting the Burden + Growth and Underinvestment.** Effort shifted onto high-volume, safe, detached cold replies (easy local action) while starving the three fundamental engines of `64 → 1,000` growth: **profile conversion proof (`N5`)**, **concentrated peer-cohort density (`N7`)**, and **closed-loop feedback (`N8`)**.

---

## 4. Structural Driver & Ranked Leverage Points

> **Structural driver:** XGrowth is architected like an enterprise governance platform for a 100k-follower broadcast brand rather than a nimble small-account relationship-and-proof engine for a 72-follower developer.

| Rank | Leverage Level | Intervention | Side-Effect / Risk Check |
| --- | --- | --- | --- |
| **1** | **Goals / Paradigm** | Redefine success from safe reply volume to **Peer Conversion & Profile Proof**: concentrate on a rotating `150–25k` builder ring, restore weekly Quotes/Originals, and add an owner-approved **Builder Proof Vault** | Keep strict factual grounding: cite only explicitly attested Proof Vault items |
| **2** | **Information / Loops** | Close `N8 → N2/N3/N4`: unify metrics ledger, track sparse-safe **Author Reply-Back Rate** and **Breakout Hit Rate**, and feed a 14-day digest back into Scout & Writer | Use Laplace smoothing & rolling 14d windows so single outliers never hijack behavior |
| **3** | **Rules / Friction** | Equalize Quote/Original friction (`quote-prepare`), raise daily mood influence (`0.1 → 0.45`) across 5 natural human states, and seed 6–10 real technical stances | Maintain crisp negative guardrails (no punching down, no launch interrogation, no hype slop) |
| **4** | **Structure / Runtime** | Stabilize 24/7 ARM execution (`act.js` reply-context race, healthy role provider, Chrome/Xvfb CDP `9222`) and retire orphaned bandit/dead paths | Keep all atomic claim and no-blind-retry invariants untouched |

### Watch Signals (Confirm / Falsify)
- Median views rises from **1** → **15–80+**; Breakout Hit Rate (`>=10 views` or `>=1 eng`) crosses **40%+**.
- Recurring relationships climb **4 → 20+**, mutuals **5 → 25–30+**, continuation rate **8.7% → 15–20%+** (clearing `watch`).
- Main feed sustains **3–5 Quotes + 3–5 Originals/week** with measurable `profile_visits` and net follower gains.
