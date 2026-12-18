# Event Organizer architecture proposal

**Status:** proposed design, not implemented. This document narrows the original plan toward a working hackathon MVP.

## Goals and constraints

The system should accept real inputs, preserve measurement provenance, create editable geometry, and compute simulation output from that geometry. The browser is responsible for interactive rendering. AI may identify candidate content in uploaded images and explain already-computed results; it does not create authoritative dimensions or simulation metrics.

The product is a planning aid. Its geometric, movement, lighting, and sound views are estimates and must not imply certified safety or engineering performance.

## System shape

```mermaid
flowchart LR
  User[Organizer] --> Web[React + TypeScript browser app]
  Web --> Store[Versioned scene state in browser]
  Web --> API[FastAPI API]
  Web --> Renderer[Three.js scene renderer]
  API --> Validate[Input and scene validation]
  Validate --> Vision[Image preprocessing + Bedrock candidate analysis]
  Validate --> Simulation[Deterministic visitor/queue engine]
  API --> S3[Private S3 objects, when enabled]
  API --> DB[Project/job metadata, only when persistence is enabled]
  Vision --> Confirm[Human review and confirmation]
  Confirm --> Store
  Simulation --> Results[Computed metrics + assumptions]
  Results --> Explain[Optional Bedrock explanation]
  Results --> Web
```

For development, use React/Vite and FastAPI locally. Keep the API boundary independent of AWS SDK details so storage/model adapters can be added without changing the scene editor. For the first deployed AWS feature, prefer one narrow vertical slice (for example, a private S3 upload plus a genuine Bedrock analysis request through the backend). Do not deploy all candidate AWS services up front.

## Frontend

- **React + TypeScript + Vite:** component-based interface and quick local feedback.
- **Three.js via React Three Fiber/Drei:** render real meshes, cameras, lighting, and transform controls. Use procedural low-poly primitives, not screenshots presented as scenes.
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

For an initial MVP, accept bounded JPG/PNG files and dimensions. Pillow can handle orientation and basic image normalization; add OpenCV only for a specific tested preprocessing need. Bedrock receives actual user-provided images and returns candidate labels/observations under a validated schema. It must not be asked to claim exact hidden geometry. A user reviews candidates and confirms dimensions before procedural scene generation.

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
| `POST /projects` | Create a validated local project/scene |
| `GET/PATCH /projects/{id}` | Read/update versioned scene state |
| `POST /uploads/presign` | Optional S3 upload authorization |
| `POST /jobs/generate`, `GET /jobs/{id}` | Start and observe real analysis work |
| `POST /simulations` | Compute a simulation from submitted scene/settings |
| `POST /insights` | Optional explanation grounded in returned metrics |

Add a venue catalogue route only after venue names, metadata, geometry availability, and image rights are source-verified. Do not imply that a catalogue entry has an accurate digital twin unless its geometry is verified.

## Security and privacy basics

- Never commit `.env`, AWS profiles/credentials, keys, uploaded plans, or private model outputs.
- Validate file extension, detected content type, byte size, image dimensions, schema, and request rate.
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

## Dependency and setup gaps

Nothing is installed or pinned yet. Before implementation, choose and document supported versions for Node.js LTS/npm and Python, then add manifests and lockfiles. The likely direct frontend dependencies are React, TypeScript, Vite, Three.js, `@react-three/fiber`, Drei, Zustand, and a small icon library; add routing or charting only when the UI needs it. The backend likely needs FastAPI, Pydantic, Uvicorn, and Boto3. Pillow is sufficient for basic image handling; OpenCV, NumPy, and NetworkX should be added only for concrete image or simulation tasks. Add a test framework and browser automation after the first vertical slice is defined.

Local development needs Git, a supported browser with WebGL, and optionally AWS CLI plus authorized temporary credentials for real AWS work. Deployment needs an AWS account, selected region, Bedrock model access, IAM roles/policies, private S3 configuration, and a hosting/API plan. These are environment prerequisites, not currently installed or verified. Do not install or provision them until the implementation plan is approved and exact choices are confirmed.
