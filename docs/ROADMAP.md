# Proposed implementation roadmap

**Planning date:** December 18, 2026. The event deadline is December 20, 2026, so this plan prioritizes one demonstrable end-to-end MVP and cuts optional work aggressively. All phases are proposed; implementation waits for approval.

## Phase 0 - Foundation and scope lock

**Deliver:** runnable frontend/backend skeleton, local instructions, shared scene contract, explicit assumptions and provenance.

**Acceptance criteria:**

- Frontend and API each start using documented commands; health route responds.
- Versioned scene schema validates dimensions, finite transforms, unique IDs, object bounds, and provenance/confirmation fields.
- A clearly labeled synthetic fixture is available for development only; UI never presents it as a real venue.
- `.gitignore` treatment of reference material is decided; secrets remain ignored and are not exposed in Git output.
- Basic checks/builds run and their actual results are recorded.

## Phase 1 - Dimension-driven scene and synchronized editor

**Deliver:** measured venue bounds, stage, generated seats, synchronized 2D/3D views, seat camera.

**Acceptance criteria:**

- Changing confirmed venue dimensions changes actual 3D bounds and generated layout.
- Stage and seats are generated from editable scene data with stable IDs and meter coordinates.
- 2D orthographic and 3D interactive views render the same store; transform edits in either view are visible in the other.
- Selecting a seat creates a camera view at its modeled position aimed at the stage; moving the stage changes the view and derived distance/angle.
- Any measurements not supplied by a user are visibly marked as assumptions.

## Phase 2 - Real input, review, and one genuine AWS integration

**Deliver:** validated blueprint-optional JPG/PNG and dimensions workflow; candidate analysis; human confirmation; private AWS storage and Bedrock request if account access is available.

**Acceptance criteria:**

- Manual/dimensions-only path works without a blueprint; photo-assisted path requires dimensions and accepts multiple same-venue images.
- Invalid, oversized, mismatched, or malformed inputs fail safely with understandable errors.
- Processing states reflect actual work; ambiguous findings stop for user confirmation.
- Confirmed scene geometry comes from input values and user edits, not hallucinated dimensions.
- At least one AWS interaction succeeds end-to-end in the intended deployed environment. If Bedrock is inaccessible, demonstrate another genuine authorized AWS feature and clearly disclose the limitation.
- Credentials remain server-side; uploads are private and use bounded, expiring permissions.

## Phase 3 - Production layout and visual estimates

**Deliver:** editable stage, seating, stalls/service counters, pathways, and a small usable lighting/equipment library.

**Acceptance criteria:**

- Users can add, select, move, rotate, resize, duplicate, and delete supported objects; both views stay synchronized.
- Lighting controls alter actual scene lights/material appearance, with outputs labeled as visual approximations.
- Basic speakers, screens, and virtual camera objects can be positioned if the core path remains stable.
- Sound visualization is included only if meaningful entered parameters can be shown; no invented dB or calibrated coverage claims.

## Phase 4 - Deterministic movement and scenario comparison

**Deliver:** simplified walkable graph, artificial visitor agents, service points, queue metrics, and activity visualization.

**Acceptance criteria:**

- A fixed scene/settings/seed yields repeatable results.
- The engine computes attendance, occupancy, path/activity counts, waits, and utilization from simulation events; no hardcoded metric outputs.
- A/B comparison holds seed and common inputs constant and lists the changed variables.
- Heatmap and queue displays are tied to computed output and labeled synthetic/hypothetical.
- Optional AI narrative refers only to returned metrics and states uncertainty; cut AI narration if it cannot be kept grounded.

## Phase 5 - Deploy, verify, and submit

**Deliver:** hosted app/API, public project documentation, credits/licences, final demo and submission materials.

**Acceptance criteria:**

- A separate browser can load the deployed app and complete the chosen demo path, including a real AWS request.
- Core input validation, scene editing, seat camera, deterministic simulation, and secret-leak checks pass; test results and limitations are recorded.
- README includes actual setup, architecture, AWS usage, limitations, and third-party/AI credits.
- Reference images are not shipped as product assets without permission; venue media and metadata are rights-checked.
- Demo video is under three minutes and shows actual functioning features, not mock results.
- Student verification and official submission steps are completed before the deadline.

## Explicitly deferred

Full photogrammetry, Gaussian splatting, multi-user auth/persistence unless required by the selected deployment, SQS/EC2 absent measured need, VR, cloud GPU streaming, advanced pathfinding, calibrated sightline/lighting/acoustic analysis, polished show timeline, and large venue catalogue.

## Approval checkpoint

Approve or revise this sequence before feature implementation. The first coding milestone should be Phase 0 followed by the smallest Phase 1 vertical slice: dimensions → generated venue/stage/seats → synchronized views → selected-seat camera.
