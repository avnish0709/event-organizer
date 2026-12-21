# Event Organizer architecture proposal

**Status:** Phase 6.1 blueprint analysis/geometry persistence and Phase 6.2 photograph analysis are implemented. Phase 6.3/6.4 add procedurally generated editable scenes from confirmed geometry or dimensions, including a stadium-specific approximate bowl. A dimensions scene has one approved live VCA write/read with SSE-S3 encryption confirmation; this stadium enhancement has mocked tests only and no live S3 write. Browser/WebGL rendering remains unverified. Bedrock, seat-level audience camera, production equipment, simulation and deployment remain future work.

## Goals and constraints

The system should accept real inputs, preserve measurement provenance, create editable geometry, and compute simulation output from that geometry. The browser is responsible for interactive rendering. AI may identify candidate content in uploaded images and explain already-computed results; it does not create authoritative dimensions or simulation metrics.

The product is a planning aid. Its geometric, movement, lighting, and sound views are estimates and must not imply certified safety or engineering performance.

### Photograph-guided indoor scene review (local MVP)

The local Phase 6.2 analysis now adds actual per-image dominant-pixel palette samples, Canny edge density, Hough segment count, existing image-quality statistics, COCO objects, and bounded ORB/RANSAC pair matches. These are image statistics and general-purpose detections; they are not architectural classification or camera pose recovery. Users manually label photo viewpoints and accept/correct image-region observations in a separate review profile. The profile is immutable JSON under `projects/{project_id}/photograph-architecture/revisions/{revision_id}.json`, encrypted with the existing private S3 settings.

`POST /api/v1/projects/{id}/photographs/architecture/reviews` stores a profile linked to a completed photograph-analysis job and the exact source asset IDs. `GET /api/v1/projects/{id}/photographs/architecture/latest?job_id=...` restores it. Scene generation accepts its revision ID and uses reviewed stage shape/size/position, row/seat/aisle layout, tiers, approximate balcony count, ceiling shape, and selected colors to create editable scene objects/materials. Its generated heights and placements remain unverified/assumed; the photographs are not used as a metric scale. No Bedrock model is configured or invoked: AWS model access, regional availability, IAM permission and paid inference were not verified or approved. This fallback is real local OpenCV and human review, not photogrammetry.

## System shape

```mermaid
flowchart LR
  User[Organizer] --> Web[React + TypeScript browser app]
  Web --> Store[Versioned scene state in browser]
  Web --> API[FastAPI API]
  Web --> Renderer[Three.js scene renderer]
  API --> Validate[Project and file validation]
  Validate --> S3[Private S3 project metadata and assets]
  API --> Vision[OpenCV/PyMuPDF blueprint analysis]
  API --> Simulation[Future deterministic visitor/queue engine]
  Vision --> Confirm[Human review and confirmation]
  Confirm --> Store
  Simulation --> Results[Computed metrics + assumptions]
  Results --> Explain[Optional Bedrock explanation]
  Results --> Web
```

For development, use React/Vite and FastAPI locally. Keep the API boundary independent of AWS SDK details so storage/model adapters can be added without changing the scene editor. For the first deployed AWS feature, prefer one narrow vertical slice (for example, a private S3 upload plus a genuine Bedrock analysis request through the backend). Do not deploy all candidate AWS services up front.

The current upload/blueprint vertical slice stores project metadata, original files, analysis jobs, private page previews, and confirmed geometry through FastAPI and Boto3. It is restricted to development mode and loopback API clients; it has no user authentication, so it must not be made remotely accessible. Project data is stored below `projects/{project_id}/`. The browser never receives AWS credentials or S3 object keys.

## Frontend

- **React + TypeScript + Vite:** component-based interface and quick local feedback.
- **Three.js via React Three Fiber/Drei:** frontend pins compatible React 19 / Fiber 9 / Drei 10 / Three 0.187 ranges in `frontend/package.json`. It renders procedural ground, stage, walls, pillars, boundaries, venue fields, and instanced seating from stored scene data. Orbit/pan/zoom and object selection are implemented; professional lighting and audience cameras remain future work. Use actual generated meshes, never screenshots presented as scenes.
- **Zustand:** one authoritative versioned scene store drives the top-down 2D editor and 3D view. All edits update the same object transforms.
- Keep the first scene compact: ground/venue bounds, stage, generated seats, and a few equipment types. Instance repetitive seat geometry and provide a quality setting for modest hardware.
- Seat view is an actual perspective camera located from the selected seat position and assumed eye height, aimed at the stage. Report modeled distance/angle as geometric estimates; obstruction rays are optional and limited to modeled objects.

## Shared scene contract

Venue projects use a classified `venueType`: outdoor (`cricket-stadium`, `open-air-event-ground`, `garden-lawns`, `amphitheatre`, `racecourse`, `sports-ground`, `festival-grounds`), indoor (`theatre`, `auditorium`, `concert-hall`, `club-nightclub`, `banquet-hall`, `convention-centre`, `exhibition-hall`, `indoor-sports-arena`, `community-hall`, `conference-hall`, `arena`, `national-indoor-arenas`), `hybrid`, or `custom`. Existing catalogue/draft values (`stadium`, `open-air`, `garden`) remain accepted for compatibility. A custom type requires a description. Venue type is descriptive metadata and never selects or generates geometry.

Optional indoor measurements include ceiling height, floor count, stage elevation, seating elevation, balcony availability, and known structural-pillar count. These values are user supplied, unit-aware, and omitted when unknown or irrelevant; category does not imply a measurement. The upload interface preserves both blueprint-plus-reference-photo and multi-angle-photo-only workflows.

Use a versioned JSON document as the source of truth, with validation on both API and client boundaries. At minimum it needs:

- `projectId`, `name`, venue type (including legacy values), optional custom type description and indoor measurements, units, schema version, and project revision.
- Venue dimensions and a record of which values are measured, inferred, assumed, or unconfirmed.
- Source file references that identify input provenance without exposing raw private object keys to the browser.
- Objects with stable IDs, type, transform, dimensions, editable properties, and source/confirmation state.
- Seats with stable IDs and positions, plus the generation parameters used to create them.
- Simulation settings, seed, scenario inputs, and the matching computed result metadata.

Validation must reject non-finite values, invalid dimensions, duplicate IDs, broken references, and objects outside declared bounds where the schema requires bounds. All geometry is in meters; display units can be added later. Any inferred geometry must retain provenance and uncertainty instead of silently becoming a measured fact.

## Backend and processing

FastAPI owns validation and server-side integrations. Pydantic schemas define request, scene, job, and response contracts. Keep modules small and separated by responsibility: API routes, schemas, geometry utilities, image preprocessing, simulation, and AWS adapters.

The input pipeline should be an observable state machine: `queued`, `processing`, `awaiting_confirmation`, `generating`, `ready`, or `failed`. A status transition must correspond to actual completed work; no timer-driven fake progress. Store safe failure details for users and diagnostic details in protected logs.

### Phase 5.4 project upload API

- `POST /api/v1/projects` validates project metadata and creates `projects/{uuid}/project.json` in S3. An `Idempotency-Key` makes a repeated request return the same project; using that key with different details conflicts.
- `POST /api/v1/projects/{id}/blueprints` and `POST /api/v1/projects/{id}/photographs` accept one multipart file per request. The browser repeats requests for multiple files so it can show individual transfer progress and retry a single file.
- `POST /api/v1/projects/{id}/complete` verifies persisted workflow file counts and marks the project `uploaded`. This status means storage completed, not image analysis or reconstruction.
- `GET /api/v1/projects/{id}` returns project inputs and safe asset metadata while omitting private S3 keys and internal checksums.
- Every file request uses an `Idempotency-Key`; same-content retries do not add duplicate assets. Generated UUID keys, rather than user filenames, and conditional S3 creates prevent path traversal and overwrites.
- Limits are 20 MiB per file, four blueprint documents, and ten photographs. Pillow verifies and decodes image bytes; JPEG (including progressive), PNG, and WebP are accepted for photographs, while blueprints accept valid PDF, JPEG, and PNG. Filename and browser MIME are advisory and are normalized from verified content. PDF parsing rejects encrypted, malformed, or active/embedded executable content. Completion requires a blueprint and a photo, or two photos in the photo-only workflow.
- Boto3 uses the configured `AWS_PROFILE`, `AWS_REGION`, and standard temporary credential providers. Connect/read timeouts and standard retries are bounded. Credentials are not sent to or serialized by the frontend.
- Objects are written without public ACLs and with SSE-S3 encryption. Existing bucket privacy and IAM policies are assumed and are not modified by application code.
- Project routes check both `APP_ENV=development` and a loopback peer address. Exact CORS origins are also configured, but CORS is not the access control. These unauthenticated APIs return 403 outside local development.
- Project JSON in S3 is the current metadata store. A process-local lock prevents lost updates for the single-process development server; multi-worker use needs conditional metadata updates or transactional persistence.

### Phase 6.1 blueprint analysis

- Analysis starts only for a completed project and a blueprint asset recorded in that project. The API fetches the private S3 object by its internal key after checking the project asset record, purpose, prefix, stored size, and returned byte count. S3 keys never appear in browser responses.
- `POST /api/v1/projects/{id}/blueprints/{asset_id}/analysis?pageNumber=N` creates a deterministic project/asset/page/configuration job. Repeated starts reuse it; failed jobs can be retried. Processing persists `queued`, `processing`, `awaiting_confirmation`, and `failed` states, plus candidate output and a private source-derived preview. Status reads mark jobs stale after five minutes and offer a safe retry path.
- Supported blueprint inputs remain validated PDF, JPEG, and PNG (20 MiB each). PDFs are limited to 20 pages and each selected page renders to at most a 2,400-pixel edge. Raster source inputs are limited to 12,000 pixels per side and 40 megapixels, then downscaled before CV processing. Scanned PDFs run through the raster path; valid later page selection is tested.
- OpenCV applies grayscale conversion, median denoising, adaptive thresholding, morphological close/open, Canny, probabilistic Hough, duplicate/overlap cleanup, contour extraction and Shapely polygon validation. PDF vector extraction includes bounded lines, rectangles, quads and flattened cubic strokes. The line merger uses image-relative tolerances, only merges overlapping segments, and preserves visible gaps. Large page drawing lists still require PyMuPDF to materialize before the application cap; candidate processing is capped at 1,000.
- Hough strokes are generic `line_candidate` evidence, not walls. Alternative closed outlines are separate boundary candidates. Small squares are unverified structural candidates, not pillars. PDF text is stored separately as `labelObservations`; its word box is never a stage/seating footprint. Raster OCR is not implemented. Confidence remains heuristic and false positives/missed features remain possible. Blank/low-content pages return no candidates rather than invented geometry.
- The review workspace overlays the original private page and provides paged/filtered candidate inspection, page-local bulk selection, deletion, explicit type correction, polygon/line vertex editing, zoom/pan, numeric keyboard coordinate entry, manual geometry and scale calibration. Generic evidence cannot be saved as structure until a user assigns an allowed structural type. Incomplete polygons are rejected.
- Calibration uses either two user reference points and a known distance, or a known distance explicitly associated with a corrected wall/boundary segment. Project-level length/width are not assumed to span the drawing. It stores the reference association and uniform meters-per-pixel factor; distortion/skew correction is not implemented. The 2D contract maps X right and Z down on the ground plane; Y is reserved for height in later 3D phases.
- Confirmed geometry documents use schema `1.0`, source asset/page, analysis job, measurements, uncertainty, calibration metadata and immutable revision IDs/numbers. Calibration metadata records one of `verified_measurement`, `user_provided_unverified`, `assumed_or_estimated`, or `synthetic_test`, plus an optional source note. “Verified” means user-designated and is not independent survey or professional certification. Documents from older schema-1.0 revisions with no reliability field deserialize as `legacy_unverified`, never as verified. New objects use unique conditional S3 keys under `projects/{id}/geometry/`; project metadata lists revisions and identifies the active one. `GET /api/v1/projects/{id}/geometry/revisions`, `GET /api/v1/projects/{id}/geometry/revisions/{revision_id}`, and `POST /api/v1/projects/{id}/geometry/revisions/{revision_id}/restore` list, retrieve and explicitly restore revisions. Coordinates are 2D plan data only, not 3D reconstruction.
- FastAPI `BackgroundTasks` is bounded to one in-process CV job at a time, retries transient S3 errors up to three times, and uses a stable job ID to prevent duplicate starts. A five-minute stale-state check enables the user to retry interrupted work. It is still not durable across restart and not multi-worker safe; deployed work should migrate to a durable queue/worker with idempotent storage writes, without introducing SQS for this local phase.
- Live checks passed using AWS CLI and the application's named-profile Boto3 session for read-only STS identity and S3 listing. A private synthetic test project was then created; its two source files and one reference image were uploaded and retrieved, both blueprints were analyzed, and distinct candidate/preview output was verified. Corrected geometry was calibrated, confirmed, persisted as revision 1, retrieved, and restored. This verifies a synthetic input path, not structural accuracy on professional construction documents.
- HTTP integration coverage runs through an ephemeral loopback Uvicorn server with mocked S3. In-process `TestClient` and `ASGITransport` hung because AnyIO 4.16.0's worker-thread bridge did not resume the awaiting coroutine in this Python 3.14.10 environment; a minimal `anyio.to_thread.run_sync()` call reproduced the stall. Uvicorn HTTP was separately verified to return the health response and the socket-level integration suite passes. Browser automation is unavailable, so visual and UI-to-API E2E remain pending.

For the upload MVP, accept bounded PDF/JPEG/PNG blueprints and JPEG/PNG/WebP reference photographs. Pillow verifies and decodes images, including progressive JPEG scans; pypdf parses PDFs and rejects active/embedded executable actions. Bytes, not browser MIME labels or filename suffixes, determine the detected type and normalized metadata. The API restores the upload stream position after validation before passing buffered bytes to storage. Pillow can handle image inspection; add OpenCV only for a specific tested preprocessing need. Future Bedrock processing must use actual user-provided images and return candidate labels under a validated schema, never claim exact hidden geometry. A user reviews candidates and confirms dimensions before procedural scene generation.

The simulation engine is deterministic for a given scene, settings, and seed. A simple graph/grid of modeled walkable cells, visitor assumptions, destinations, arrival patterns, and service rates can produce paths, queue lengths, waits, utilization, occupancy, and activity counts. Results carry their inputs, seed, units, and caveats. Compare alternatives with matched settings and seed, changing only the declared layout/scenario variable.

## AWS boundary

Use AWS only where a real integration improves the demo:

1. **S3:** private bucket, short-lived presigned upload/download URLs, strict content/size checks, least-privilege roles, lifecycle/retention policy.
2. **Bedrock:** backend-only invocation of a currently available image-capable model; verify region, model access, request limits, and cost before use. The browser never receives AWS credentials.
3. **Compute/API:** start with local FastAPI. For deployment, choose a bounded API Gateway/Lambda integration only after verifying handler compatibility, timeout, memory, and payload limits. S3 direct uploads avoid sending large image bytes through API Gateway.
4. **Persistence/queue:** add DynamoDB only when durable project/job state is needed. Add SQS only if work outlives a synchronous bounded request or requires retries/backpressure. Do not add EC2 without measured processing need.
5. **Frontend hosting:** select Amplify or another static host after a working application build. Configure HTTPS, restricted CORS, safe errors, budgets/alerts, and logs with sensitive input redaction.

Do not persist private multi-user projects until authentication, ownership enforcement, authorization on every read/write, and deletion/retention behavior are designed. Local temporary credentials are for development only; deployed workloads use IAM roles.

## Candidate API boundary

Implement only routes needed by a working vertical slice. The plan's candidate contract is useful but not a requirement to build every route at once:

| Route | Responsibility |
| --- | --- |
| `GET /api/v1/health` | Liveness/readiness for the API |
| `POST /api/v1/projects` | Create project metadata in private S3 (implemented, local development only) |
| `POST /api/v1/projects/{id}/blueprints` | Upload one validated blueprint (implemented, local development only) |
| `POST /api/v1/projects/{id}/photographs` | Upload one validated reference photo (implemented, local development only) |
| `POST /api/v1/projects/{id}/complete` | Validate file requirements and mark storage complete (not reconstruction) |
| `GET /api/v1/projects/{id}` | Read project metadata and safe asset records (implemented, local development only) |
| `POST /api/v1/projects/{id}/blueprints/{asset_id}/analysis` | Start analysis of a stored private blueprint page (implemented, local development only) |
| `GET /api/v1/projects/{id}/analysis/{job_id}` | Read persisted analysis state and source-pixel candidates (implemented, local development only) |
| `GET /api/v1/projects/{id}/analysis/{job_id}/preview` | Read a private source-derived page preview (implemented, local development only) |
| `PUT /api/v1/projects/{id}/analysis/{job_id}/confirm` | Save user-confirmed meter geometry as versioned project JSON (implemented, local development only) |
| `POST /api/v1/projects/{id}/photographs/analysis` | Start bounded analysis of selected private S3 photographs (Phase 6.2, local development only) |
| `GET /api/v1/projects/{id}/photographs/analysis/latest` | Restore the most recent persisted photo analysis (Phase 6.2, local development only) |
| `GET /api/v1/projects/{id}/photographs/analysis/{job_id}` | Read real job state and per-photo quality/detection/match metadata (Phase 6.2, local development only) |
| `GET /api/v1/projects/{id}/photographs/{asset_id}/source` | Read an EXIF-corrected bounded preview of an actual private project photo (local development only) |
| `PUT /api/v1/projects/{id}/photographs/analysis/{job_id}/annotations` | Persist reviewed or manually drawn photo annotations and optional confirmed-geometry links (Phase 6.2) |
| `POST /api/v1/projects/{id}/photographs/analysis/{job_id}/retry` | Retry actual failed photo processing (Phase 6.2) |
| `GET /api/v1/projects/{id}/geometry/confirmed` | Read the project's latest confirmed geometry (implemented, local development only) |
| `PATCH /projects/{id}` | Update versioned scene state (future) |
| `POST /uploads/presign` | Optional direct-to-S3 upload authorization (not used; browser uploads through API) |
| `POST /jobs/generate`, `GET /jobs/{id}` | Start and observe real analysis work |
| `POST /simulations` | Compute a simulation from submitted scene/settings |
| `POST /insights` | Optional explanation grounded in returned metrics |

Add a venue catalogue route only after venue names, metadata, geometry availability, and image rights are source-verified. Do not imply that a catalogue entry has an accurate digital twin unless its geometry is verified.

## Security and privacy basics

- Never commit `.env`, AWS profiles/credentials, keys, uploaded plans, or private model outputs.
- Validate file content, size, schema, and request rate. Current S3 upload decodes supported images, parses PDFs and blocks active/embedded PDF content, normalizes mismatched extensions/MIME, and enforces file size/count limits.
- Current upload objects use generated keys, conditional creation, no public ACL, and server-side encryption. Bucket-level public-access blocking remains an AWS configuration responsibility and was not modified.
- Project endpoints are unauthenticated but enforce development mode and loopback peer addresses. Do not expose them through a proxy or cloud deployment. CORS alone does not secure an API.
- Use private storage and short expiration for presigned URLs; do not log secrets, signed URLs, or sensitive file contents.
- Restrict CORS to known origins, enforce HTTPS in deployment, set request/job limits, and return safe user errors.
- Add project ownership checks before enabling persistent personal data.
- Make upload retention and deletion understandable to the user.

## Known limitations and deliberate cuts

- A small set of photos cannot reconstruct hidden geometry or reliable scale. Confirmed dimensions and human edits are authoritative.
- Procedural primitives are editable planning geometry, not survey-grade venue models.
- Seat sightlines only account for scene geometry represented in the model.
- Graph-based visitor routing and simple service queues are hypothetical model outputs, not crowd-safety analysis.
- Three.js spotlight appearance is not calibrated photometry. Speaker coverage visuals are not sound-pressure or acoustic predictions.
- Full photogrammetry, Gaussian splatting, calibrated acoustic/light simulation, VR, cloud GPU rendering, and large multi-user enterprise infrastructure are explicitly deferred.
- A live synthetic S3 project remains in the private bucket for verification under project ID `7c40f488-dc34-5e83-b713-3ed5b618c608`. Its project and asset metadata remain under that prefix. No IAM policy, bucket setting, or AWS resource configuration was changed. An earlier possible interrupted artifact with ID `68285752-7e79-5cb0-893b-73a7b2ab0bd7` was not inspected or modified.
- S3 metadata updates use a process-local lock appropriate only for the single-process local API. Multi-worker deployment needs cross-process conditional writes or transactional metadata storage.

## Dependency and setup gaps

The repository has frontend and backend dependency manifests. Backend dependencies include `boto3[crt]>=1.41.0`, `python-multipart`, Pillow/pypdf for safe file validation, OpenCV headless and NumPy for image analysis, PyMuPDF for PDF vector extraction/rendering, and Shapely for geometry validation and measurements. Local tests use mocked S3 with pytest. NetworkX remains deferred until visitor simulation is in scope.

Local development needs Git, a supported browser with WebGL, AWS CLI authentication for the configured profile, and access to the existing private S3 bucket. `AWS_PROFILE=event-organizer`, `AWS_REGION=ap-south-1`, and `S3_BUCKET_NAME=event-organizer-dev` were used successfully in the live test. No AWS credentials are stored in the repository. Deployment also needs authenticated ownership controls, explicit production origins, and a reviewed API hosting/security plan.

## Phase 6.2 photograph analysis

The backend reads each selected photo from its project record and `projects/{id}/reference-photos/` object; browser-provided file bytes are not re-used for analysis. EXIF is normalized for processing, the original S3 image is preserved, and analysis runs on bounded copies. Image quality uses measurable heuristics (resolution, brightness/exposure, contrast, Laplacian variance, ORB keypoint count); the score is not a detector confidence.

The process-cached object detector is TorchVision SSDLite320 MobileNetV3 COCO V1. TorchVision documents 3.4M parameters, 0.58 GFLOPS, and 21.3 box mAP on COCO validation. It is intentionally limited to returned classes used by the review UI: person, chair, bench, couch, potted plant, dining table, and TV. It has no venue-specific stage, seating-section, speaker, lighting, pillar, truss, or entrance class. Model outputs may still be false or missing detections and always require user review. Weights live in `.model-cache` (git-ignored) and are not downloaded on every request. A compatible CUDA build automatically selects CUDA; the current environment uses CPU.

OpenCV ORB and Hamming KNN matching run on a bounded deterministic subset of at most 12 pairs. Lowe-ratio filtered matches are checked with a RANSAC homography. Preview correspondences and inlier statistics are visual evidence only; this does not estimate camera poses, dimensions or 3D geometry. Duplicate warnings combine SHA-256 equality and a difference hash. Reviewed annotations have their own immutable request-ID S3 records and are also reflected in the latest job result. An optional blueprint element ID creates a provenance link only; it does not assign a photo box a metric position. Existing blueprint geometry revisions and original photographs are untouched.

The local worker uses a single in-process concurrency slot, deterministic job IDs, bounded files/images/detections/pairs, and per-photo failure results with retry support. Like the Phase 6.1 worker, it is not a durable distributed queue and API routes remain loopback-only. There is no custom training, Bedrock, camera-pose solve, or 3D reconstruction in this phase.

## Phase 6.3/6.4 procedural venue scenes

- Shared contract lives in `backend/app/schemas/scene.py` and `frontend/src/features/studio/types.ts`. It is schema version `1.0`, uses right-handed X-right/Y-up/Z-plan-down coordinates, and stores metric transforms, dimensions, object kind/shape/material/visibility, group locks, seat layout, source references, provenance, measurement reliability, assumptions, and warnings.
- Confirmed-blueprint generation retrieves the exact user-confirmed geometry revision from private S3. Confirmed stage/seating polygons become regions; confirmed pillars become primitives; confirmed walls alone are extruded using an explicit structure-height input. Boundaries remain boundary markers and openings are review markers, not inferred boolean cuts. Generic lines are never automatically walls. The source revision, element, asset and page IDs are retained.
- Dimension generation uses venue type, supplied length/width and explicit stage/seating/structure settings to create different layouts: enclosed hall perimeter/ceiling assumptions, hybrid partial enclosure, oval field/track proportions for stadium/racecourse, green edge zones for garden venue types, and amphitheatre seating arcs. Optional stadium tiers are visibly assumed. Structural height is a separate input and overall project height is never reused as stadium wall/tier height. User photo annotations can be retained as provenance references but do not create metric objects.
- Stage/seat layout inputs affect actual geometry. Expected visitors are distinct from generated seat count. Seats are instanced in Three.js; the 2D view caps drawn dots at 1,800 and shows the total capacity separately. The scene supports up to 12,000 seat positions, but browser rendering may be limited on modest devices.
- Transform basis: source blueprint pixels are calibrated to metric plan X/Z in Phase 6.1. The scene builder subtracts the confirmed-plan bounding-box center from metric plan coordinates, mapping to world X/Z; world Y is explicitly supplied or assumed height. `blueprintMetersToWorld`, `worldToPlanSvg`, and `planSvgToWorld` encode/test the transforms. Source pixels are never used directly as Three.js coordinates.
- APIs (local loopback only): `POST /api/v1/projects/{id}/scenes/generate`, `GET /api/v1/projects/{id}/scenes`, `GET /api/v1/projects/{id}/scenes/{scene_id}`, `GET /api/v1/projects/{id}/scenes/{scene_id}/revisions`, `GET /api/v1/projects/{id}/scenes/{scene_id}/revisions/{revision_id}`, and `PUT /api/v1/projects/{id}/scenes/{scene_id}`. Generation requires a completed project. Blueprint mode validates that its source revision belongs to the project. Photo references must belong to a saved, reviewable analysis job.
- Scene writes use immutable JSON objects under `projects/{project_id}/scenes/{scene_id}/revisions/{six_digit_revision}-{revision_uuid}.json`, SSE-S3 encryption and conditional create. GET returns the latest revision; edit requests carry the expected revision ID and reject stale writes with HTTP 409. Duplicate generation requests resolve to a deterministic scene ID and return the latest revision. No source project, blueprint or photograph object is overwritten. Browser success appears after the API completes S3 persistence.
- Editing supports selection in plan/orbit/list, transform/dimension/rotation editing, visibility, add/remove supported structures, category locks, and immutable saves. Historical revisions open read-only to avoid stale revision conflicts. Zustand is the shared 2D/3D state. The Studio route is lazy-loaded so Three.js does not block the initial page.
- This is approximate procedural planning geometry, not photogrammetry or a survey. Project dimensions remain unverified by default; manual edits remain manual provenance. VCA's historical 71 m test calibration remains unverified and the 291 m project height does not drive structure. No inferred visitor capacity claim, engineering certification, seat camera, lighting simulation, audio or crowd simulation is provided.
- Backend unit/route tests cover different dimensions/types, confirmed geometry, invalid bounds, seating, provenance, locks, duplicate generation, immutable S3 writes, retrieval and stale edits with FakeS3. These tests do not prove live AWS permissions or browser WebGL behavior.

### Stadium blueprint enhancement

- Stadium and arena blueprint analysis runs an additional bounded pass after the generic raster/PDF rendering path. HSV green segmentation proposes a playing-field region; if that evidence is absent, grayscale thresholding/contours provide a lower-confidence candidate. Nested closed contours and ellipse fits may propose an outer perimeter and seating bands. Long Hough lines through the outer-region center are only low-confidence sector evidence. Every result retains original source asset/page and remains unverified. No OCR-derived structure, entrances, exits or vertical dimensions are inferred.
- The review UI can classify/correct candidates as playing field, outer boundary, seating level, sector, aisle or entrance. A user must confirm the field polygon before the specialized Studio action uses it. The 2D confirmed revision stays immutable.
- The Stadium Studio action generates a field polygon from that confirmed outline, configurable annular seat tiers and radial aisle guides, an approximate segmented outer wall, and optional assumed roof/floodlight primitives. Width/length are editable planning inputs initialized from the project's dimensions; tier count, rise and sectors are controls. Seat rows and aisle gaps use existing controls. Tier/roof/wall/tower elevations and seating topology are clearly marked assumptions, not blueprint measurements. Existing scene objects and edits use the normal versioned scene API.
- The stadium extension has no approved live write or manual browser verification. `71 m` calibration stays `legacy_unverified`; project dimensions remain unverified; overall `291 m` is not used for the wall or tier elevation.

## Phase 6.5 location discovery

`app/services/location_providers.py` contains Nominatim, Overpass, Wikimedia Commons, and optional Google Places Text Search adapters. The local-only `/api/v1/locations/*` routes in `app/api/routes/locations.py` enforce local development scope, short bounded requests, and a process-local request interval. Provider failure produces a retry/manual-entry error; it does not create a synthetic venue. Add shared rate limiting and ownership before remote deployment.

The OpenStreetMap outline is converted from WGS84 longitude/latitude to a local tangent-plane coordinate system centered on the selected outline (`R·Δlongitude·cos(latitude₀)`, `R·Δlatitude`). Shapely validates the projected polygon and computes area/perimeter; axis-aligned projected bounds supply estimated length/width. This small-area projection is a planning estimate, not a survey. Provider identity, outline, URL, coordinates and `approximate_open_map_geometry` reliability are typed in project metadata. User-confirmed/corrected dimensions rescale the outline into the existing scene ground polygon. No architectural element is created by this geographic source.

Google Places is optional and disabled when `GOOGLE_PLACES_API_KEY` is unset. The adapter requests only place ID, display name, formatted address and coordinates. The UI defaults to OSM; it does not request Google photo/media content, save Google content to S3, or feed Google imagery to vision models. Google results are not persisted by the current wizard. Wikimedia Commons results require licence metadata and show author/licence/source attribution; the wizard only links candidate files. User-selected copies must continue through existing upload validation. Existing photo CV provides actual near-duplicate evidence but has no camera-viewpoint classifier. The current workflow does not run architectural feature inference from location-search results. Supported COCO detections remain separate from unsupported structural suggestions; empty detection is not filled with guesses.

The location handoff into Upload Venue preserves the confirmed name and dimensions and stores source provenance. After the existing private photo upload/completion, Studio's existing dimensions generator creates the shared editable scene using the source outline as the ground polygon. The user still chooses venue type and supplies photos; location outline alone does not imply stage, field, seating bands, roof coverage, walls, pillars, entrances, barriers, or floodlights. Existing blueprint and photo-only workflows are unchanged. Hackathon rules (last updated 2026-12-16) permit public APIs/open-source libraries and require real AWS use in the submission, original credited work, and a demo; they state no blanket external API-key prohibition. Google remains optional, and provider terms/attribution/quotas must be verified before public deployment. Source: [official Winter Hacks rules](https://www.wemakedevs.org/aws/winter/rules).

Provider policy references reviewed for this MVP: the [Nominatim Usage Policy](https://operations.osmfoundation.org/policies/nominatim/) requires a descriptive User-Agent, attribution, and an absolute maximum of one request per second per application; the adapter satisfies the per-process cap and exposes a provider-selectable route, but production needs shared quota enforcement/cache and an operator-approved switch. [Google Places policies](https://developers.google.com/maps/documentation/places/web-service/policies) restrict storage and derived content, including use of Places coordinates as point-in-polygon input; therefore Google results do not enter the OSM footprint or project-persistence path and the optional UI path is not enabled. [Wikimedia Commons reuse guidance](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia/en) requires file-specific licence/credit review; the UI provides author, licence and direct source page, but a user must verify file terms and non-copyright rights before reuse. Public provider access is not a substitute for a production SLA or licence review.

### Location discovery corrections

Search is a user-triggered Nominatim query (not autocomplete), limited to ten candidate rows and sorted by generic normalized name/name-detail alias, address token overlap, venue category, and city. Numeric coordinate input uses Nominatim reverse lookup. No VCA-specific place or alias is embedded in code. A pin correction invalidates the explicit venue confirmation until checked again.

Footprint retrieval first requests the selected OSM way/relation. If unavailable, the same bounded local API request tries a 450 m Overpass nearby lookup using the confirmed name and candidate feature tags. It handles closed way rings and assembles split outer relation members, and retains multiple valid outer polygon rings. Geometry is rejected if unusable; self-intersecting map geometry is repaired with Shapely only where repair returns a valid nonempty polygon. Holes are not currently represented. Users can replace or draw/edit a boundary on the map; the measurement API closes the drawn ring, rejects invalid/self-crossing polygons, projects geodetic coordinates, and calculates bounds/area/perimeter. `user_drawn_unverified` and `approximate_open_map_geometry` remain distinct.

The map renders only standard HTTPS OSM raster tiles intersecting the visible map viewport, with visible `© OpenStreetMap contributors` attribution, report link, browser default tile cache and default-origin referrer behavior. It does not prefetch offline areas. Tile URL can be switched with `VITE_OSM_TILE_URL`; check the replacement provider’s terms before use. The [OSM tile policy](https://operations.osmfoundation.org/policies/tiles/) requires visible attribution, valid referrer and caching, and disallows bulk tile prefetch. The OSM policy is best-effort and has no SLA.

The prior “Signal timed out” issue is addressed by a 30-second frontend total request budget, 5.5-second upstream request timeout (2 seconds connect), one retry on transient network/5xx, a 5-second Overpass query budget, and component cancellation/replacement. The server’s one-request-per-second limiter is process-local, so it is not adequate for multiple workers/instances; use a quota-aware proxy or permitted hosted provider before scale.
