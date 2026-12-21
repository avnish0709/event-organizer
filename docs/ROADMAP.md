# Proposed implementation roadmap

**Planning date:** December 18, 2026. The event deadline is December 20, 2026, so this plan prioritizes one demonstrable end-to-end MVP and cuts optional work aggressively. Phase sections define acceptance criteria; implementation status is recorded in `docs/PROGRESS.md` and is evidence-based.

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

## Phase 6.1 extension - Real blueprint analysis

**Scope:** explicitly requested after the Phase 5.4 private S3 upload path. This extension does not implement 3D reconstruction, Bedrock, production equipment, or simulation.

**Deliver:** bounded PDF/raster blueprint processing from the actual private S3 object, source-aligned candidate overlay, user correction and scale calibration, and versioned confirmed 2D geometry stored in the project prefix.

**Acceptance criteria:**

- Analysis verifies that the requested asset belongs to the project and is a blueprint, retrieves it from private S3, and enforces file/page/image bounds.
- PDF line/rectangle/quad/cubic vectors, explicit separate PDF text observations, and scanned/raster image evidence are processed. Generic lines are not auto-labeled walls; contours produce alternate low-confidence candidate boundaries; text word boxes do not represent physical regions. OCR remains explicitly deferred.
- Jobs are deduplicated by project/asset/page/configuration, concurrency-limited, retried for bounded transient storage failures, and stale states are surfaced for user retry. FastAPI background work remains process-local and not restart-durable.
- The UI overlays the selected original page and paginates/filter candidates so all selected items can be inspected. It supports correction, deletion, polygon/line vertex editing, keyboard coordinate/calibration entry, zoom/pan and explicit confirmation.
- Scale can use two measured points or a known distance explicitly assigned to a corrected structural line. Geometry saves as immutable revisions with source/calibration provenance and X/Z ground coordinates with Y reserved for height. Revisions are listable, retrievable and explicitly restorable.
- Raster JPEG, scanned PDF, vector PDF and later-page fixtures produce input-specific previews/candidates. Mock-backed S3 and socket-level HTTP tests pass. A live private S3 workflow with two synthetic inputs confirmed input-specific results, calibration, correction, immutable persistence, retrieval, and restore. Actual browser workflow and visual checks remain pending because browser automation was unavailable.
- Existing upload, health, local-only security, navy/cream/coral styling, and all prior requirements remain intact.

**Status:** live S3 and HTTP integration checks passed. Full backend suite: 46 passed; frontend suite: 41 passed; lint, TypeScript, and production build passed. Phase 6.1 is not yet recommended for Phase 6.2 because the browser review workflow and responsive visual behavior have not been checked. The candidate detector remains heuristic. Later roadmap features remain unimplemented.

## Phase 6.2 - Photograph analysis (implemented)

**Deliver:** bounded quality assessment, supported-object detection, feature overlap evidence, reviewed annotations and private persistence for actual project photographs.

**Status:** implementation and local mocked-storage verification completed. CPU inference and read-only S3 source retrieval were exercised. The phase's previous 61 backend / 59 frontend result is historical; Phase 6.3/6.4 latest full suites are 83 backend and 71 frontend tests. No new Phase 6.2 live S3 write was performed.

## Combined Phase 6.3/6.4 - Procedural 3D venue reconstruction

**Deliver:** generate a versioned editable scene from either user-confirmed blueprint geometry or user-supplied dimensions and explicit structural settings. Both use actual generated meshes in a shared 2D/3D Studio.

**Acceptance criteria:**

- Blueprint mode retrieves the exact confirmed revision and uses only confirmed elements as evidence. It preserves page/asset/element/revision references, measurement reliability and uncertainty. Walls require an explicitly provided or labeled assumed height; generic lines and field boundaries do not imply venue walls/seating.
- Dimension mode uses distinct input-sensitive parametric starters for indoor, outdoor, hybrid and custom categories. Stage/seat/structure settings change geometry. Project overall height is not reused as stadium structure. Expected visitors remain separate from computed generated seats.
- Both modes return the shared versioned metric scene schema and preserve assumptions/provenance. Photo annotations are references, not metric geometry. VCA's old 71 m calibration remains unverified; 291 m is not used as tier/wall height.
- Browser Studio provides 2D plan, orbitable 3D, desktop split mode, shared selection/state, instanced seating, basic object editing, visibility, structure/stage/seating locks and immutable S3 revisions with stale-edit rejection. Historical revisions are read-only.
- Stadium/arena blueprint review adds unverified HSV green-field, nested-contour/ellipse outer-boundary and seating-band candidates plus low-confidence radial line evidence. Studio can use a user-confirmed field outline to generate configurable stepped seating tiers, radial aisle/sector guides, an approximate outer wall, optional canopy and optional floodlight towers. Vertical values and generated topology stay explicitly assumed; schematic calibration and overall venue height are not treated as surveyed.
- Backend unit and route tests use mocked S3. One approved live dimensions-scene API write/read under the VCA prefix succeeded with SSE-S3 encryption; live blueprint-mode persistence and manual WebGL browser checks remain unverified. Do not report the scene as survey-grade or photogrammetric.

**Status:** implemented, including the stadium-specific approximate bowl path; 89 backend tests and 72 frontend tests pass, along with ESLint, TypeScript and production build. Mocked tests cover both standard generation modes and synthetic stadium contours/topology. One earlier live dimensions-scene S3 revision was persisted and retrieved. This stadium enhancement has no live S3 write or browser verification; approval is required before generating a saved VCA scene or rerunning analysis that persists artifacts.

## Explicitly deferred

Full photogrammetry, Gaussian splatting, multi-user auth/persistence unless required by the selected deployment, SQS/EC2 absent measured need, VR, cloud GPU streaming, advanced pathfinding, calibrated sightline/lighting/acoustic analysis, polished show timeline, and large venue catalogue.

## Approval checkpoint

Approve or revise this sequence before feature implementation. The first coding milestone should be Phase 0 followed by the smallest Phase 1 vertical slice: dimensions → generated venue/stage/seats → synchronized views → selected-seat camera.

## Phase 6.5 - Location-based venue discovery (partial MVP)

**Implemented in this increment:** user-confirmed OSM venue search and outline retrieval; geographic projection and approximate bounds/area/perimeter; correction fields; Commons licence/author candidate lookup; typed OSM provenance retained in project metadata; source outline used as the scene ground polygon after existing upload completion and Studio generation; optional server-side Google Places Text Search adapter disabled by default.

**Acceptance still outstanding:** automatically deduplicating and classifying viewpoints within the location wizard; reviewing actual photo-analysis results in that flow; architectural feature suggestions based on location-selected photos; one guided action from confirmed location through photo selection/upload, analysis, generated scene and Studio; provider-specific retention/attribution review before external deployment; browser E2E with live public providers. Do not claim a location search has generated a scene until the existing upload and Studio APIs actually complete. No Google imagery is requested, persisted or model input.

### Phase 6.5 recovery update

Search ranking, alias display, coordinate reverse lookup, an OSM tile map, draggable pin, Overpass nearby-boundary fallback, split outer-ring assembly, user-drawn editable polygons, and dimensions-only fallback were added. The outcome is still a partial MVP: the public-provider live check was blocked by DNS, holes in multipolygons are omitted, and photo viewpoint classification / location-driven architectural feature review / fully guided scene creation remain outstanding. Studio scene persistence requires the existing private S3 project flow; it was not exercised in this update.

### Indoor photo-only reconstruction follow-up

- Preserve the current Phase 6.3/6.4 shared scene and generation APIs. A dimensions-based scene remains valid when a photo-only project has no confirmed blueprint geometry; HTTP 404 is an expected absent-geometry state in the client. Blueprint-mode generation still requires confirmed geometry.
- Indoor generated walls, roof and optional support pillars are retained as editable scene objects but hidden initially for a cutaway. Provide shared-state show/hide controls and camera presets so the stage/floor/seats can be inspected. Explicit row rise, optional support-pillar count, and material color/roughness/metalness are user-editable assumptions. Generated capacity must remain separate from expected visitors.
- Photograph upload uses multipart `FormData` with browser-owned boundary and server-side content decoding. A local fixture covers empty MIME plus valid JPEG. The reported live request body and actual AWS failure category remain unverified because the local backend process was not present and STS connectivity failed.
- Manual photo annotations can be labeled as architectural evidence but remain user-authored pixel boxes. The existing COCO detector is not a venue architecture detector, and no photo-only path infers hidden structural geometry or measured dimensions.
- No live S3 writes were made. Do not overwrite revisions; request approval before live upload/generation verification. Full browser/WebGL and device verification remains required after local server restart.
