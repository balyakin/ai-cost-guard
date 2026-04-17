# AI Cost Guard Execution Playbook

This is the action plan for running the MVP as-is, validating value quickly, and turning early usage into revenue.

## Scope for This Cycle

- Keep the current MVP scope stable.
- Do not add new product surface unless it is critical for a pilot customer.
- Focus on reliability, onboarding speed, and proof of ROI.

## Phase 1 — Operational Readiness (Days 1-3)

### Goals

- Make local/dev/staging setup repeatable.
- Ensure the team can demo end-to-end flow in under 15 minutes.

### Actions

- Validate `SETUP.md` from a clean machine.
- Seed one demo workspace with safe sample limits.
- Prepare a demo script: normal request, blocked request, dashboard ROI update.
- Freeze a baseline branch/tag for pilot onboarding.

### Exit Criteria

- Setup is reproducible with no manual fixes.
- Demo flow succeeds consistently.

## Phase 2 — Pilot Onboarding (Days 4-10)

### Goals

- Integrate 2-3 pilot workloads.
- Prove hard-cap protection in real traffic patterns.

### Actions

- Onboard one OpenAI and one Anthropic path.
- Configure workspace, virtual key, and user-tag limits per pilot.
- Collect first blocked events and validate block reasons with customer teams.
- Track onboarding friction and update Quickstart examples immediately.

### Exit Criteria

- Each pilot has at least one meaningful blocked/guarded scenario.
- Customers confirm that blocked behavior is expected and useful.

## Phase 3 — ROI Evidence (Weeks 2-3)

### Goals

- Produce measurable “money saved” stories.
- Build confidence for paid conversion conversations.

### Actions

- Review dashboard metrics weekly: Prevented Spend, Blocked Requests, Burn Rate.
- Capture short case notes for each pilot: incident risk, action taken, value protected.
- Standardize one-page ROI summary template for customer calls.

### Exit Criteria

- At least 2 documented ROI examples with concrete numbers.
- A repeatable narrative for sales/demo calls.

## Phase 4 — Commercialization Prep (Weeks 3-4)

### Goals

- Prepare clean handoff from pilot to paid engagement.

### Actions

- Define support expectations (response time, incident handling, escalation).
- Lock pricing narrative for Guard Plan and Enterprise path.
- Prepare contract-ready checklist (security answers, architecture summary, data handling).

### Exit Criteria

- Team can run a full pilot-to-paid transition without ad-hoc docs.

## KPI Scoreboard

- `Prevented Spend (USD)`
- `Blocked Requests (#)`
- `Users at Risk (# >=90% limit)`
- `Pilot Time-to-First-Block (hours)`
- `Pilot-to-Paid Conversion Rate (%)`

## Decision Gates

- **Gate A (after Phase 2):** Continue only if pilots get clear hard-cap value.
- **Gate B (after Phase 3):** Continue only if ROI is measurable and explainable.
- **Gate C (after Phase 4):** Invest in new features only after first paid commitments.

## Operating Rule

If a task does not improve reliability, onboarding speed, or measurable ROI, it is out of scope for this cycle.
