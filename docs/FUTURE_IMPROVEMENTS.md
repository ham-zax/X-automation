# Future improvement proposals

## Staged voice and system overhaul, 13 November

T3 worktrees for `x_test` start without `node_modules`, so worker test runs fail
with `ERR_MODULE_NOT_FOUND: dotenv` until the worker links the main checkout's
`node_modules`. Proposal: configure a worktree setup command that symlinks
`/home/ubuntu/repo/x_test/node_modules` into new worktrees automatically.

`getPerformanceSnapshot(limit)` in `store.js` sorts by `ORDER BY p.published_at DESC`,
so `account_analytics` rows with `published_at IS NULL` sort in arbitrary row
order and cut off newer captures once `post_metrics` exceeds `limit`. Proposal:
order by `COALESCE(p.published_at, p.captured_at) DESC` after verifying dashboard
consumers that expect publication order.

`listEngagementItems` returns decoded queue items without candidate `source` text,
requiring `readScoutInput` to look up `getCandidate(item.candidateKey)` per active
conversation. Proposal: project candidate source text directly in the shared
engagement query if active-conversation volume grows.

`composerPrefillMatches` in `act.js` only falls back to multi-line matching when
the first non-empty line is under 30 characters. Proposal: if a long first line
wraps across multiple accessibility `StaticText` nodes in production, match on
sequential normalized chunks while keeping `sendBoundaryCrossed: false` on failure.

## Reply contract integration, 31 October

The compact Reply contract is now integrated. An old offline fixture still used
the retired full reply schema and failed. Proposal: use the captured live schema
when recording future experiments, and keep historical inputs explicitly dated.

Embedding the canonical text initially exceeded the existing operator prompt
line budget. The renderer now uses compact line breaks. Proposal: inspect prompt
size before wiring shared documents into several renderers. Do not raise the
budget merely to silence the test or create another prose copy.

Independent review identifies a dropped discovery-verification field. The
projection now preserves it. Proposal: evaluate context removal by responsibility,
so explicit owner/evidence/repair context survives while analytical baggage shrinks.

Cheap checker agreement misses or disputes embedded scope claims. A baseline/current
witness also shows a pre-existing semantic interpretation gap. Proposal: evaluate
that gap separately using unambiguous source contrasts and valid social controls.
Do not claim that adding another model proves facts or install a new gate here.

## Offline reply experiment closeout, 29 October

The native cycle finds no improved fragment. A short-prompt result fails to
transfer into the full Writer packet. Proposal: isolate selected behavior before
adding another voice rule. Keep factual overreach separate from stylistic fit.

The initial completed inspection changes its timestamp on replay, which changes
editor request identity. The offline adapter now freezes completed artifacts.
Proposal: expose cache reuse and actual dispatch counts together in future reports.
Do not count cached composition as another independent sample.

The first quality diagnosis exceeds T3's task limit before a worker starts.
Proposal: factor repeated persona/schema sections before constructing large
evidence packets. Oversized tool output also costs context. Print summaries and
save full responses directly to owned files. No global rule or CI change is made.

The review flags a congratulation as a fact. Optional offline calibration narrows
that classification. Proposal: decide the source-context attribution contract
before any production integration. Do not optimize for a blanket pass rate.

## Fresh DeepSeek prompt experiment, 29 October

Short prompts and synthetic conversation examples improve the register in a new
DeepSeek-only trial. The repeat still changes source quantifiers, and transfer
adds an unwanted output field. Proposal: test this provisional contract through
the existing structured runtime and factual review before production integration.
Do not add another style rule for each schema defect. Evidence lives in
`docs/research/voice-audit-2026-10-29/fresh-prompt/REPORT.md`.

These proposals come from the October 28 implementation retrospective.
They do not authorize source changes, new tasks or deployment.

## Prompt size visibility

The recovery document enters the executor prompt verbatim. Three added lines
caused the existing 120-line test to fail during the integrated suite.
Parent shortened the instructions and the affected tests passed.
Proposal: expose the prompt line count in the existing runner check output.
Use the affected runner tests after changes to embedded documents.
The existing CI already runs tests, UI tests, lint and builds. No new CI job is proposed.

## Command documentation contracts

The live command sheet named an engage-refresh items field that the bridge never
returned. Independent review found the mismatch. Parent corrected the field list.
Proposal: derive compact command examples from disposable bridge observations
when updating the command sheet. Keep the bridge as the contract owner.

## Observation ingestion boundaries

Newest-evidence selection amplified an existing missing-count conversion.
Focused tests originally covered ordering but used complete metric fixtures.
Parent added partial-profile regressions and corrected the ingestion owner.
For later observation features, include the real writer in the read-path check.
Existing synthetic zeros need evidence before any historical correction.

## Review output cost

Several combined reads exceeded the chosen output budget and required narrower reads.
Use file outlines, bounded sections and structured tool results once per call.
No tool, skill or global instruction changes form part of this retrospective.

## October 29 continuation observations

Claim and repost fixtures silently depended on the owner's awake hours.
The full suite passed earlier and failed during rest. Three disposable fixture
policies now state their empty rest interval. Future policy-related fixtures
must state whether they exercise rest, urgency or ordinary claim behavior.
Proposal: use explicit fixture policies for other tests only when a demonstrated
clock dependency appears. Do not weaken production rest gates.

The attached launcher now inherits dotenv keys through its existing runner import.
The lifecycle reviewer finds no authority change. Proposal: decide whether the
launch environment needs an explicit inheritance contract before future launcher
refactors. No environment filtering or credential handling changes are authorized
by this proposal.

## October 29 reply-quality investigation

The earlier mitigated voice label relied on prompt permissions. Actual October
reply/source pairs show recurring unsolicited reviewer roles and missed source
details. Proposal: use a frozen paired sample, with direct-answer and invited-advice
controls, before claiming a writing repair. The replay design lives in
`docs/research/GROWTH_REPLY_QUALITY_REPORT_2026-10-29.md`. No evaluation runs here.

Individual source reads reach a rate limit before the normal account timeline
supplies the bulk parent context. Proposal: reuse the durable corpus first. For
future historical audits, check whether normal timeline conversation rows supply
the needed parents before repeating many individual detail reads.

Current queue fields do not establish the exact input used to write every past
reply. Proposal: assess the existing generation provenance at each active writing
path before adding any new trace fields. The report separates checked current
defaults from unproved historical causes. No schema or runtime changes occur here.

## October 29 bounded voice pilot

Two unpublished probes retain the unwanted evaluator habit. One changes reply
guidance. The other removes three systems-focused persona cues. Proposal: retain
their exact negative and mixed results before another prompt edit. The checkpoint
is `docs/research/voice-audit-2026-10-29/pilot/REPORT.md`.

The local Harness2 adapter does not request the max variant explicitly. Proposal:
if a later repeated experiment needs that adapter, test requested settings at its
existing launch boundary. Preserve the unrelated Learning OS work. Do not create
a second generic evaluator merely to obtain the first comparison.

The pilot omits production context and does not execute the real Writer review.
Proposal: after choosing a concrete repair hypothesis, exercise that existing
review with accepted and rejected controls. Do not infer a need for another gate
from a static writing simulation. No production change follows from these proposals.

The first request reconstruction check finds a baseline newline added by print().
The manifest records the exact suffix. Proposal: capture request bytes before
dispatch in future experiments. Preserve the current request hash check.

## November 1 repair retrospective proposals

The initial handoff probe misses the UI scorer's queue-first behavior. Proposal:
when changing the behavior contract again, include the real web generation and
approval caller in the existing focused acceptance route. The corrected disposable
probe already shows that seam, without adding a permanent test suite here.

The first real standalone review reveals an optional schema property that Codex
rejects. Proposal: consider a lightweight strict-schema check inside the existing
profile test before a future model migration. Do not add another model call to
every reply. No CI, hook, test or new validator is implemented by this proposal.

Two interpretation rules drift and reject a plain social preference. The current
repair shares their check, but lexical rules cannot prove arbitrary prose true.
Proposal: future review calibration must separate social expression from factual
assertions using diverse held-out cases before changing this boundary again.
Do not treat more banned phrases as voice calibration or imply a perfect verifier.
