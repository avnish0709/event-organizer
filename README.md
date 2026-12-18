# Event Organizer

**Plan a venue, shape the production, and explore event scenarios.**

Event Organizer is a responsive web application concept for festive event planning. Its goal is to turn user-supplied measurements, blueprints, and venue photographs into an editable venue scene, then let organizers arrange production equipment and explore hypothetical visitor and service scenarios.

> **Project status:** Phase 4.1 interface redesign. The cream, navy, and coral interface includes a generated concept-art hero, venue-reference catalogue, five-step local upload-draft workflow, categorized predefined guide, and live backend health check. Files stay in the browser and are not uploaded; there is no venue reconstruction, AWS integration, or simulation yet.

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
│   ├── ASSET_CREDITS.md              # Venue image licenses and attribution
│   ├── PROGRESS.md                   # Verified status, tests, blockers, next steps
│   ├── ROADMAP.md                    # Phases and acceptance criteria
│   └── Event_Organizer_Implementation_Plan.pdf
├── frontend/                         # React application and local upload interface
├── backend/                          # FastAPI service and health endpoint
└── reference-images/                 # Internal visual references, not app assets
```

## Development setup

Requirements: Node.js 20.19+ or 22.12+, npm, and Python 3.12+. The backend dependencies are declared in `backend/pyproject.toml`; the frontend is pinned by `frontend/package-lock.json`.

### Start the API

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -e '.[dev]'
cp .env.example .env
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

The API is available at `http://127.0.0.1:8000`; interactive API docs are at `/docs`. The actual health endpoint is `GET /api/v1/health`. `.env` configures the app name, environment label, and comma-separated exact browser origins. Development defaults explicitly allow the Vite origins on ports 5173 and 5174 for both `localhost` and `127.0.0.1`. Set `CORS_ORIGINS` to the exact deployed frontend origin(s) in production; wildcard origins are rejected. Keep `.env` local.

### Start the web app

In a second terminal:

```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Open the URL printed by Vite (normally `http://127.0.0.1:5173`). The header makes a real request to the API health endpoint. It displays connected only when the API returns HTTP success and the expected JSON status. Set `VITE_API_BASE_URL` in `frontend/.env.local` if the API uses another local URL. Browser environment variables are public configuration; never put credentials in them.

### Tests and production build

```bash
# API checks
cd backend
.venv/bin/python -m pytest

# Frontend checks
cd ../frontend
npm test
npm run lint
npm run build
```

The frontend separates routes, venue and upload features, shared design-system components, API services, and Zustand stores. The current Zustand venue selection is only a UI reference; no scene model or server-side venue project exists yet. Brand colors, type families, spacing, radii, elevation, and transitions are defined in CSS variables and Tailwind tokens. Google Fonts are optional; local system fallbacks remain configured.

Do not place AWS keys in frontend code, commit credentials, or upload private venue material to a public bucket. No AWS integration is configured in this phase.

## Trust and data boundaries

- The scene must derive from confirmed input dimensions; assumptions must be visible and editable.
- Model output is a candidate interpretation, not ground truth. Validate it against a schema and request human confirmation.
- A simulation engine computes the numbers. Any AI explanation must use those results and state uncertainty.
- Crowd, queue, light, and sound outputs are estimates under declared assumptions, not certified real-world predictions.
- Keep user uploads private, validate file type and size, and add project ownership controls before persisting multi-user data.

## Credits and references

The supplied PDF and 13 images in `reference-images/` are planning material, not production assets. Third-party code, libraries, data, imagery, and AI coding tools must be credited in the final submission. Venue image credits and licenses, plus the origin of the generated hero artwork, are listed in [docs/ASSET_CREDITS.md](docs/ASSET_CREDITS.md). Some catalogue photos are explicitly identified as representative images of a different venue. All entries are approximate references, not verified geometry or dimensions.

## Hackathon delivery

The target event deadline is December 20, 2026 at midnight IST. A credible demo should show one genuine input path, a confirmed editable scene, synchronized views, a seat camera, a computed repeatable scenario comparison, and an actual AWS request. See [the roadmap](docs/ROADMAP.md) for staged acceptance criteria and [progress](docs/PROGRESS.md) for verified status.
