# Stage 3: Human Personality, Mood Engine & Builder Proof

**Analytical framework:** `inversion` (`lateral-thinking` collection — Assumption Inversion)
**Lenses:** Content Creator + Product Designer

---

## 1. Live Audit: Why `@ham_zax` Sounds Polite, Accurate — and Forgettable

Persona v6 (`hamza-v6-natural-peer-2026-11-13`) eliminated the worst bot tells (parroting feature lists, cryptic metaphors, cold launch quizzes). Published replies #839–#847 read cleanly. However, **three structural deadlocks** flatten the voice:

1. **Both dynamism engines are effectively off:**
   - An owner override on Nov 13 locked `persona_daily_tone:v1` to `mode: "neutral", influence: 0` so `dynamic_expression.js` could drive per-post variation.
   - Commit `07b5387` then disconnected `dynamic_expression.js` from `act_reply_writer.js` and `reply_contract.js`.
   - Even when enabled, `persona_tone.js` hard-caps `influence <= 0.1` ("small wording tie-breaker"), permits only one agent selection per 24h day, and `arm-growth-live.md` never instructs the attached operator to call `persona-tone-set`.
2. **Agreeable autopilot, zero technical edge:**
   - Across the last `134` confirmed replies:
     - **Affect:** `match` (`72`) + `reward` (`38`) + `neutral` (`22`) = **98.5%**. `contrast`: `1` (`0.7%`); `understate`: `1`; `energize`/`amplify`/`de_escalate`: `0`.
     - **Social mode:** `supporter` (`39`) + `curious_peer` (`28`) + `enthusiast` (`21`) = **65.7%**. `skeptic`: `0`; `taste_maker`: `0`; `experimenter`: `0`.
   - **`persona_stances` table:** Only `1` active stance exists — and it is a meta-rule (`public_voice/agreeableness`), not a single actual engineering opinion.
3. **Total identity erasure via empty provenance:**
   - `persona/hamza-v1.json` has `verifiedOwnerExperiences: []`, `verifiedTools: []`, `verifiedResults: []`, `verifiedFailures: []` — all empty — alongside a blanket `"never mention personal projects"` ban.
   - `behavior.js:124–125` hardcodes `ownerFactsAllowed: false, ownerExperienceAllowed: false`.
   - Even when a peer asks *"what are you running?"* or a founder checks Hamza's background, the agent can only offer textbook-level general opinions — never credible first-person craft proof.

---

## 2. Assumption Inversion Matrix

| # | Locked-In Assumption | Plausible Opposite (Flip) | Where Is the Flip Actually True? | Disposition |
| --- | --- | --- | --- | --- |
| **1** | Banning personal projects & keeping `verifiedTools: []` is the safest way to stop hallucination. | Giving the agent a small, **strictly owner-attested Proof Vault** (real stack, public OSS repos, real lessons) stops hallucination *and* builds hireability. | Developer advocates, OSS maintainers, and technical founders grow and win inbound work precisely by linking sharp comments to real shipped code (`GitHub`, live tools, concrete lessons). | **SURVIVOR (High)** |
| **2** | Mood/tone should be a tiny `<=0.1` tie-breaker set once per day for consistency. | Human personality comes from **bounded daily & situational energy shifts** (`0.35–0.50` weight on register, brevity, selectivity) anchored by *consistent core tastes*. | Recognizable dev accounts keep constant convictions while delivery shifts naturally (5-word blunt reaction late night, crisp systems breakdown midday, dry humor on hype). | **SURVIVOR (High)** |
| **3** | Being warm and agreeable to every builder maximizes reply-backs and follows. | **Clear engineering taste and occasional calm disagreement** (owning 6–10 concrete stances) converts higher-quality follows and peer respect than universal warmth. | Senior engineers and hiring CTOs follow peers with a predictable, sharp point of view rather than accounts that reply `"Nice detail!"` on every thread. | **SURVIVOR (High)** |
| **4** | The agent should autonomously invent and evolve its own personality from scratch. | Core values, humor boundaries, and real stack stay **owner-authored**, while only **mood state, topic focus, and stance refinements** drift dynamically from observed threads. | Unanchored LLM personas drift into repetitive "AI reply-guy" tropes within days (as happened with v5's `"Congrats on sharing!"`). Anchor the spine; vary the weather. | **SURVIVOR (Medium)** |
| **5** | Relax factual grounding to sound casually human (*"I ran into this last week..."*). | Let the agent improvise relatable first-person anecdotes when plausible. | **Nowhere sustainable** for a developer seeking real work. One caught fake benchmark or fabricated war story permanently destroys trust. | **DEAD FLIP** *(Original law holds: zero invented biography is non-negotiable.)* |
| **6** | Avoid all recurring structure or series so the account never looks automated. | Randomize everything with zero recognizable patterns. | **Nowhere in audience building.** Humans have recurring obsessions and recognizable formats. What looks robotic is *phrase repetition*, not *thematic identity*. | **DEAD FLIP** *(Kill phrase tics; keep thematic craft identity.)* |

### Meta-Pattern
> Solving "don't hallucinate and don't be cringe" by flattening the persona to neutral and starving it of real facts achieved safety at the cost of magnetism. Replace flatness with **high-precision asymmetry**: strictly allowlisted factual proof (**Proof Vault**) + high-conviction engineering taste (**Stance Ledger**) + bounded surface-level energy range (**Living Mood Engine**).

---

## 3. The 3-Layer Human Builder Engine

### Layer 1: Owner-Attested Builder Proof Vault (`persona/hamza-v1.json` v7 + `drafting.js`)
Replace empty provenance arrays with three explicit **owner-authored opt-in buckets** (never agent-invented):
1. **`verifiedStack`:** Real stack fluency (e.g., TypeScript, React/Next.js, Node/Bun, SQLite/Postgres, Linux/systemd, MCP/LLM tooling).
2. **`verifiedPublicWork`:** Only public OSS repos/tools the owner explicitly wants surfaced for networking & hiring — each with an exact 1-line owner-verified fact + URL. Private/unlisted projects remain strictly excluded.
3. **`verifiedLessons`:** 6–10 real engineering lessons the owner genuinely endorses (e.g., browser automation fragility, context-budget bloat, UI hydration latency, API failover).

**Grounding contract:**
- Keep `OWNER_EXPERIENCE_UNGROUNDED` strictly fail-closed for any unattested claim.
- Allow first-person engineering references only when explicitly bound to an attested `proofVaultId` entry in `persona/hamza-v1.json`.
- Enforce a mention cap on `verifiedPublicWork`: at most **1 in 15–20 posts**, only when directly relevant, never as a pitch.

### Layer 2: Real Technical Stance Ledger (`persona_stances` SQLite table)
Seed **6–10 crisp engineering stances** via `persona-stance-record` across core pillars:
- *Frontend / UI Craft:* Latency and state-sync bugs hurt more than missing features; native browser ergonomics (keyboard, find, focus) shouldn't break for flashy abstractions.
- *Coding Agents / LLMs:* Verification loops and tight tool scoping beat giant prompt walls; cost-per-completed-task beats raw token-price marketing.
- *Backend / Systems:* Boring single-node primitives (SQLite, Redis, explicit leases/idempotency) beat premature distributed ceremony.
- *Evolution:* Over time, compelling counter-evidence from observed threads can append nuanced stance revisions via `persona-stance-record` (visible intellectual growth without rewriting core values).

### Layer 3: Living Mood & Energy Engine (`persona_tone.js` + `computeCadenceEntropy`)
Replace the dead `0.1` tone tie-breaker and orphaned 7-arm UCB1 bandit with one lightweight system:

| Mechanism | Behavior | Guardrails |
| --- | --- | --- |
| **5 Daily Human Energy States** (`persona_tone.js`) | `sharp_builder` (crisp, systems-focused), `relaxed_peer` (warm, concise, social), `curious_tinkerer` (exploratory, asks 1 sharp question), `dry_skeptic` (deadpan wit on impersonal hype, calm pushback), `low_energy_minimal` (ultra-short 4–12 word replies, higher skip rate). Legacy tone keys remain aliased for compatibility. | Lift `influence` ceiling from `0.1` → **`0.45`** (governs register, length, selectivity). Never repeats the exact same mood two days in a row; never overrides factual grounding or no-launch-audit rules. |
| **IST Time-of-Day Rhythm** | Morning/midday leans sharper technical takes & Quotes/Originals; late evening leans shorter, looser peer banter and lower output | Matches a real developer's energy curve instead of 24/7 uniform cadence |
| **Cadence & Affect Entropy Guard** (`dynamic_expression.js` → `act_reply_writer.js`) | Retain `readRecentReplyHistory` + `computeCadenceEntropy` (wired as compact `cadenceHint` in `reply_contract.js`) + add affect-diversity check so `match`/`reward` cannot run 90%+ consecutively | Pure deterministic guard, zero extra LLM calls; retire the dead 7-arm UCB1 bandit |

---

## 4. Honest Ranking

1. **Highest Impact / Low Risk:** Seed owner-approved Proof Vault + 6–10 Technical Stances.
2. **High Impact / Low–Med Risk:** Upgrade `persona_tone.js` to 5-state Living Mood Engine (`influence <= 0.45`) + restore `computeCadenceEntropy` + wire startup `persona-tone-set` in `arm-growth-live.md`.
3. **Medium–High Impact / Med Risk:** Wire `proofVaultId` grounding into `drafting.js` with strict regression tests ensuring unattested claims still fail closed.
4. **Retire (Weak):** Drop the 7-arm UCB1 bandit (`selectDynamicExpressionPlan` / `recordDynamicExpressionOutcome`) — sparse small-account rewards make 7-arm exploration pure noise.
