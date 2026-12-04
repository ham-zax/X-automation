# XGrowth Strategic Review & Overhaul Program (2026-12)

**Baseline commit:** `07b5387` (`feat(persona,scout,act,runtime): v6 natural-peer reply overhaul, scout relationship context, prefill hardening, and Pi DeepSeek ARM config`)
**Target host:** ARM production checkout `/home/ubuntu/repo/x_test` (`@ham_zax`)
**Status:** Documented & ready for subagent-driven phased execution.

## Mission

Operate `@ham_zax` autonomously 24/7 as a real, approachable, technically sharp frontend + systems developer who grows from **~64–72 followers to 500–1,000+ relevant peers**, builds durable two-way builder relationships, and converts profile credibility into **networking and real engineering work** — without ever fabricating personal usage, weakening send-safety gates, or imitating mega-account viral slop.

## Document Map

| File | Contents | Primary Analytical Lens |
| --- | --- | --- |
| [`STAGE_1_SYSTEMS_OVERVIEW.md`](./STAGE_1_SYSTEMS_OVERVIEW.md) | Top-down directed node graph (`N1`–`N8`), stocks/flows, feedback loops (`L1`–`L5`), Oct 9–11 silent reply-deboost time-series finding, system archetype, ranked leverage points | `thinking-systems` |
| [`STAGE_2_SMALL_ACCOUNT_GROWTH_STRATEGY.md`](./STAGE_2_SMALL_ACCOUNT_GROWTH_STRATEGY.md) | Mega-account viral mimicry audit (`37,372` median followers), 4 structural growth leaks, 3-tier Peer Ring, format jobs, profile funnel, stage-gate milestones | `marketing-psychology` + 2026 X `Phoenix`/`Thunder` mechanics |
| [`STAGE_3_HUMAN_PERSONA_MOOD_PROOF.md`](./STAGE_3_HUMAN_PERSONA_MOOD_PROOF.md) | Live voice monotony audit, Assumption Inversion table (survivors + dead flips), 3-Layer Human Builder Engine (Proof Vault, Technical Stances, Living Mood) | `inversion` (lateral thinking) |
| [`STAGE_4_CLOSED_LOOP_LEARNING.md`](./STAGE_4_CLOSED_LOOP_LEARNING.md) | Scientific differential (`H1`–`H6`) on why 0 rules were learned + Simpson's Paradox deboost contamination, `health.js` deboost circuit breaker, regime-aware sparse-safe scorer | `thinking-scientific-method` + `first-principles-review` |
| [`IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md) | Phased engineering plan (**Phases 0–4**), exact files/functions, acceptance checks, and self-contained subagent work packages (`WP0`–`WP4`) | Senior Engineer execution spec |

## Dependency Map

```text
Baseline Commit (07b5387 — 488/488 tests passing)
  │
  ▼
Phase 0 (WP0): Runtime Unblock, Velocity/Sleep Guard & act.js Race Fix
  │  • act.js reply-context hydration polling & prefill tightening
  │  • growth-policy IST sleep window (01:00–08:30 Asia/Kolkata) + <1k daily caps (reply 15, quote 2, original 2)
  │  • growth-agent.yaml healthy role provider + AGENTS.md/unit/doc sync (clarify cohort deboost vs single-post reach)
  │  • ARM Chrome/Xvfb CDP 9222 restoration (host ops)
  │
  ▼
Phase 1 (WP1): Unified Metric Ledger, Deboost Circuit Breaker & Learning Loop
  │  • store.js COALESCE ordering, Snowflake published_at backfill, durable account_metrics
  │  • health.js silent reply-deboost circuit breaker (>=15 mature replies in 72h at p90<=3 & 0 eng -> 72h reply cooldown)
  │  • analytics_collector_prompt.md rounded-row fix + x-read lightweight post refresh
  │  • growth_performance_learning.js sparse-safe Author Reply-Back & Breakout Hit Rates (excluding deboost windows) + digest
  │
  ├─────────────────────────────────────────────────────┐
  ▼                                                     ▼
Phase 2 (WP2): Small-Account Growth Engine        Phase 3 (WP3): Human Persona, Proof Vault & Mood
  • x_reads/relationship follower-size capture      • persona/hamza-v1.json (v7) Proof Vault (owner-approved)
  • Owner-tier-aware reach curve (<1k boosts 150–25k) • 6–10 Technical Stances in persona_stances
  • x-signal-watchlist Tier A/B Peer Ring + scout   • drafting.js Proof Vault grounding (fail-closed)
  • quote-prepare composite command + viral gate    • persona_tone.js 5-state Living Mood + variable daily volume + cadenceHint
  │                                                     │
  └──────────────────────────┬──────────────────────────┘
                             ▼
Phase 4 (WP4): Controlled ARM Soak, 24h Deboost Check & Weekly Scorecard
  • Owner X bio + pinned Proof of Work refresh
  • 3-block supervised ARM canary -> 24h post-metric deboost check (>5 views / non-zero eng) -> enable timers
  • growth-scorecard CLI/view + 14-day watch signals
```

*Note:* Phases 2 and 3 can be implemented in **parallel git worktrees** once Phase 1 is merged, because Phase 2 owns discovery/ranking/watchlist/main-feed routing (`x_reads.js`, `relationship.js`, `scout.js`, `writing_strategy.js`, `agent_bridge.js`) while Phase 3 owns persona/mood/provenance (`persona/hamza-v1.json`, `persona_tone.js`, `drafting.js`, `act_reply_writer.js`, `reply_contract.js`, `dynamic_expression.js`). Only `ops/systemd/arm/arm-growth-live.md` and `agent_bridge.js` touch both and merge cleanly in sequence.

## Phase Execution Tracker

| Phase / WP | Owner | Depends On | Status | Verification Gate |
| --- | --- | --- | --- | --- |
| **Baseline (`07b5387`)** | Main | — | Done | 488/488 tests passing |
| **Phase 0 (`WP0`)** | Subagent (`8f4805e61d32`) | Baseline | Done | `776b81c`, 510/510 verified; ARM CDP `9222` (`@ham_zax`), saved `growth-policy` (`01:00–08:30` IST, `15/2/2` caps), systemd unit sync, and live `reply-generate` smoke (`9.2s`) verified. |
| **Phase 1 (`WP1`)** | Subagent (`6ef2b4ed596d`) | `WP0` | Done | `776b81c`, 510/510 verified; regime-clean `growth-analysis-refresh` (`verifiedStyleGroups: 3`) and `deboost_suspected` breaker verified. |
| **Phase 2 (`WP2`)** | Subagent (`212ee2487ee5`) | `WP1` | Done | `1953b64`, 521/521 verified; `x-signal-watchlist` seeded with 48 Tier A/B peers (`revision: 2`). |
| **Phase 3 (`WP3`)** | Subagent (`1953fad2d774`) | `WP1` | Done | `b9e7e6a`, 533/533 verified + `proofVaultIds` schema hardening (539/539); Proof Vault scaffolding ready, awaiting owner entries & technical stances. |
| **Phase 4 (`WP4`)** | Orchestrator + Subagent (`24ffc0189fe3`) + Owner | `WP2` + `WP3` | Ready for Owner Sign-off & Canary | `a5ced89` read-only `growth-scorecard` verified live on ARM (539/539); awaiting owner Proof Vault/stances sign-off, X bio/pin refresh, 3-block live canary + 24h deboost check, and timer enablement. |

## Subagent Orchestration Rules

1. **Isolation:** Every implementation subagent runs in its own git worktree branched from `main` (symlink `/home/ubuntu/repo/x_test/node_modules` into the worktree before running tests).
2. **Non-negotiable invariants:** Never weaken send claims, `no-blind-retry` reconciliation, `OWNER_EXPERIENCE_UNGROUNDED` fail-closed checks, or existing tests. Never mutate `.x-research.sqlite` directly with raw SQL writes. Never enable systemd timers or send live tweets from a coding subagent.
3. **Orchestrator review gate:** Before merging any subagent branch into `main`, the orchestrator inspects the full diff, verifies zero unintended contract regressions, runs serial tests (`node --test --test-concurrency=1 tests/*.test.mjs`), and updates the tracker above.
