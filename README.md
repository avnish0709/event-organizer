# Event Organizer

**Plan a venue, shape the production, and explore event scenarios.**

Event Organizer is a desktop-first web application concept for festive event planning. Its goal is to turn user-supplied measurements, blueprints, and venue photographs into an editable venue scene, then let organizers arrange production equipment and explore hypothetical visitor and service scenarios.

> **Project status:** documentation and architecture planning. The repository currently has no application implementation, dependencies, tests, or AWS integration. Product capabilities described below are planned, not available features.

## What the project aims to do

- Create venue scenes from confirmed dimensions, optional blueprints, and photographs.
- Edit one shared venue model in synchronized 2D top-down and interactive 3D views.
- Inspect a generated seat from a camera positioned from its modeled location.
- Arrange stages, seating, stalls, lighting, speakers, screens, and virtual cameras.
- Compute repeatable, assumption-based visitor movement and service-queue scenarios.
- Compare layouts using computed outputs and clearly labeled estimates.
- Use AWS for real, bounded services such as private file storage and model-assisted image interpretation.

The application is not a safety, engineering, acoustic, or photometric assessment. Photographs and model suggestions cannot establish hidden geometry. Users must confirm uncertain measurements and assumptions. Visualization references are inspiration only and must not be copied into the product without permission.

## Planned technology

| Area | Planned choice | Role |
| --- | --- | --- |
| Web application | React, TypeScript, Vite | Interface and client application |
| 2D/3D scene | Three.js, React Three Fiber, Drei | Render the editable scene and its cameras |
| Editor state | Zustand | Keep both views tied to one scene model |
| API | Python, FastAPI, Pydantic | Validate requests and provide local development APIs |
| Image processing | Pillow; OpenCV only where useful | Inspect and prepare actual user images |
| Simulation | Python and NetworkX/NumPy as justified | Run reproducible graph-based visitor scenarios |
| AWS | S3, Bedrock; deployment services selected after a working local path | Private files and genuine model analysis |

The initial build should prefer procedural geometry and a small, verifiable feature set. It does not require custom model training, photogrammetry, a cloud GPU, or a large infrastructure stack.

## Repository map

```text
.
├── AGENTS.md                         # Project requirements and contributor guidance
├── docs/
│   ├── ARCHITECTURE.md               # Proposed system design and trade-offs
│   ├── PROGRESS.md                   # Verified status, tests, blockers, next steps
│   ├── ROADMAP.md                    # Phases and acceptance criteria
│   └── Event_Organizer_Implementation_Plan.pdf
├── frontend/                         # Planned React application (currently empty)
├── backend/                          # Planned FastAPI service (currently empty)
└── reference-images/                 # Internal visual references, not app assets
```

## Development setup

There is no runnable setup yet because application manifests and dependencies have not been created. Once the foundation is approved, setup instructions will be added here with exact supported versions and commands. Do not place AWS keys in frontend code, commit credentials, or upload private venue material to a public bucket.

## Trust and data boundaries

- The scene must derive from confirmed input dimensions; assumptions must be visible and editable.
- Model output is a candidate interpretation, not ground truth. Validate it against a schema and request human confirmation.
- A simulation engine computes the numbers. Any AI explanation must use those results and state uncertainty.
- Crowd, queue, light, and sound outputs are estimates under declared assumptions, not certified real-world predictions.
- Keep user uploads private, validate file type and size, and add project ownership controls before persisting multi-user data.

## Credits and references

The supplied PDF and 13 images in `reference-images/` are planning material. They illustrate desired workflows and possible visualization styles; they are not application features, verified venue models, or licensed production assets. Third-party code, libraries, data, imagery, and AI coding tools must be credited in the final submission. Verify venue metadata and asset rights before publishing a catalogue.

## Hackathon delivery

The target event deadline is December 20, 2026 at midnight IST. A credible demo should show one genuine input path, a confirmed editable scene, synchronized views, a seat camera, a computed repeatable scenario comparison, and an actual AWS request. See [the roadmap](docs/ROADMAP.md) for staged acceptance criteria and [progress](docs/PROGRESS.md) for verified status.
