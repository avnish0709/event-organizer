# Event Organizer

**Plan a venue, shape the production, and explore event scenarios.**

Event Organizer is a responsive web application concept for festive event planning. Its goal is to turn user-supplied measurements, blueprints, and venue photographs into an editable venue scene, then let organizers arrange production equipment and explore hypothetical visitor and service scenarios.

> **Project status:** Phase 6.1 and 6.2 provide real blueprint/photo analysis, with Phase 6.1's synthetic S3 round trip verified live. Phase 6.3/6.4 generate editable procedural scenes from confirmed blueprint geometry or supplied dimensions. Mocked route tests pass, and one approved live dimensions-scene revision was written and retrieved for VCA. Live blueprint-scene persistence and browser/WebGL rendering remain unverified. Bedrock and visitor simulation are not implemented.

## What the project aims to do

- Create venue scenes from confirmed dimensions, optional blueprints, and photographs.
- Edit one shared venue model in synchronized 2D top-down and interactive 3D views.
- Inspect a generated seat from a camera positioned from its modeled location.
- Arrange stages, seating, stalls, lighting, speakers, screens, and virtual cameras.
- Compute repeatable, assumption-based visitor movement and service-queue scenarios.
- Compare layouts using computed outputs and clearly labeled estimates.
- Use AWS for real, bounded services such as private file storage and model-assisted image interpretation.

The application is not a safety, engineering, acoustic, or photometric assessment. Photographs and model suggestions cannot establish hidden geometry. Users must confirm uncertain measurements and assumptions. Visualization references are inspiration only and must not be copied into the product without permission.

## Technology

| Area | Planned choice | Role |
| --- | --- | --- |
| Web application | React, TypeScript, Vite | Interface and client application |
| 2D/3D scene | Three.js, React Three Fiber, Drei | Render the editable scene and its cameras |
| Editor state | Zustand | Keep both views tied to one scene model |
| API | Python, FastAPI, Pydantic | Validate requests and provide local development APIs |
| Image processing | Pillow, OpenCV headless, NumPy, PyMuPDF, Shapely, TorchVision/PyTorch | Decode real plans/photos, extract 2D blueprint candidates, assess images and detect a limited set of COCO objects |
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
│   ├── VISUAL_REFERENCES.md          # Image-to-feature mapping and acceptance cues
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
# CPU development: install the matched official wheels for this Python version
python -m pip install torch==2.10.0 torchvision==0.25.0 --index-url https://download.pytorch.org/whl/cpu
python -m pip install -e '.[dev]'
cp .env.example .env
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

The API is available at `http://127.0.0.1:8000`; interactive API docs are at `/docs`. The health endpoint is `GET /api/v1/health`. Copying `backend/.env.example` to `.env` configures the app, exact browser origins, AWS profile/region, bucket name, and upload limits. The example values match the development bucket and profile for this project. Boto3 reads temporary credentials through the named AWS profile and the normal AWS credential provider; no credentials belong in `.env`, frontend variables, or source code. Use the already configured `event-organizer` profile (authenticated with AWS CLI login) for local S3 operations. Development CORS explicitly allows Vite on ports 5173 and 5174 at `localhost` and `127.0.0.1`; production origins can be set explicitly, but project/upload routes are deliberately disabled unless `APP_ENV=development` and the API request comes from a loopback client. CORS alone is not the access control. Keep `.env` local.

### Start the web app

In a second terminal:

```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Open the URL printed by Vite (normally `http://127.0.0.1:5173`). The header makes a real request to the API health endpoint. It displays connected only when the API returns HTTP success and the expected JSON status. Set `VITE_API_BASE_URL` in `frontend/.env.local` if the API uses another local URL. Browser environment variables are public configuration; never put credentials in them. The upload flow sends each selected file to FastAPI, which validates and stores it under `projects/{project_id}/` in the configured private bucket. Pillow verifies and fully decodes JPEG (including progressive JPEG), PNG, and WebP reference images. Blueprints accept validated PDF, JPEG, and PNG. Detection comes from bytes; supported content with a mislabeled suffix or browser MIME is normalized to the detected format. Per-file progress reflects browser-to-API transfer; a file is marked stored only after both S3 object and project metadata writes succeed. The project is marked uploaded only after the API validates required counts and returns persisted metadata. Failed files can be retried; a definite rejected photograph can be replaced in the same draft/project while already stored photos are skipped.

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

The API provides project create/upload/complete/retrieval endpoints above. Phase 6.2 adds `POST /api/v1/projects/{id}/photographs/analysis`, `GET .../photographs/analysis/latest`, job/per-photo/detection/match reads, source/analysis/match preview reads, `POST .../{jobId}/retry`, and `PUT .../{jobId}/annotations`. Use an `Idempotency-Key` on project creation and each file request. Upload and analysis routes are unauthenticated and loopback-only for local development; do not expose them through a public deployment. Metadata, original assets and analysis artifacts remain under each private project S3 prefix. All writes use generated IDs and server-side encryption; no public ACL is set. Uploads are capped at 20 MiB each, four blueprints and ten photos. Invalid, truncated, unsupported, oversized, and active-content files receive specific errors. Blueprint workflow completion needs at least one blueprint and one photo; photo-only completion needs two photos.

Phase 6.1 analysis endpoints are `POST /api/v1/projects/{id}/blueprints/{assetId}/analysis?pageNumber=N`, `GET /api/v1/projects/{id}/analysis/{jobId}`, `GET /api/v1/projects/{id}/analysis/{jobId}/preview`, and `PUT /api/v1/projects/{id}/analysis/{jobId}/confirm`. Saved geometry uses `GET /api/v1/projects/{id}/geometry/confirmed`, revision listing/get via `/geometry/revisions`, and explicit restore via `POST /api/v1/projects/{id}/geometry/revisions/{revisionId}/restore`. Analysis route calls remain local-development-only.

### Blueprint analysis (Phase 6.1)

After a blueprint project is uploaded and completed, the **Analyze a stored blueprint** panel appears in the Upload page. Choose a stored blueprint and page, then start analysis. The API records actual `queued`, `processing`, and terminal `awaiting_confirmation` or `failed` job states. It retrieves the original from private S3 storage. Images are bounded to 12,000 pixels per side and 40 megapixels; PDFs are bounded to 20 pages and each analyzed page is rendered to at most 2,400 pixels per edge. The existing 20 MiB file limit also applies. JPEG, PNG and PDF blueprints are supported; WebP remains reference-photo-only. Scanned PDF pages are rendered and processed as images. Each job analyzes the selected page.

The pipeline uses grayscale conversion, median noise filtering, adaptive thresholding, morphology, Canny edges, probabilistic Hough lines, overlapping-line cleanup, contours, bounded PDF line/rectangle/quad/cubic extraction, and separate explicit PDF text observations. Lines remain unclassified; alternate contour outlines and small-square structural candidates remain unverified. PDF words are observations, never stage/seating footprints. Raster text is not OCR-classified. The review panel paginates and filters candidates, supports selection, removal, type correction, vertex edits, zoom/pan, keyboard coordinate entry and manual lines/regions. Scale can use two reference points or a known dimension explicitly assigned to a corrected wall/boundary segment. Each calibration records a user-selected reliability label (verified by the user, user-provided unverified, assumed/estimated, or synthetic test) and optional source note. “Verified by the user” is not a certification. Pre-existing geometry with no reliability field is exposed as `legacy_unverified`; it is never silently treated as verified. Distorted plans may need multiple references; the current conversion applies uniform scale only. Confirmed geometry preserves page provenance, calibration reference, uncertainty, and the X-right/Z-down ground plane with Y reserved for height.

Each saved geometry document is an immutable revision with a generated revision ID and number. The panel reloads the active revision with its linked analysis, lists revisions, and supports explicit selection/restoration. Revision routes are `GET /api/v1/projects/{id}/geometry/revisions`, `GET /api/v1/projects/{id}/geometry/revisions/{revisionId}`, and `POST /api/v1/projects/{id}/geometry/revisions/{revisionId}/restore`, alongside confirmed geometry retrieval. Only explicitly selected elements assigned a structural type can be saved. This phase is 2D and does not generate a 3D model.

Analysis jobs use FastAPI in-process background tasks with a single-process concurrency bound, deterministic project/asset/page/configuration job IDs, bounded retries for transient storage errors, and stale-state recovery on status reads. Repeated requests reuse a job; the same start action retries failed work. BackgroundTasks still do not survive process restart or coordinate multiple workers. Production should move to a durable queue/worker after deployment constraints are established. The API remains loopback-only in development. Live verification used the `event-organizer` profile in `ap-south-1`; two synthetic blueprint files produced different candidates and previews, and the confirmed geometry revision was read and restored from the private bucket. The exact test object keys are recorded in `docs/PROGRESS.md`.

The HTTP integration suite runs the real app through a local Uvicorn socket with mocked S3. In-process `TestClient`/ASGITransport stalled under this session's Python 3.14.10 / AnyIO 4.16.0 worker bridge; Uvicorn over loopback returned the health response correctly. Full HTTP tests passed using a bounded socket-level setup. Desktop/mobile visual inspection was not completed because the browser automation host was unavailable.

The frontend separates routes, venue and upload features, shared design-system components, API services, and Zustand stores. Venue catalogue selection remains a UI reference. Phase 6.1 stores confirmed 2D blueprint geometry; Phase 6.3/6.4 separately generate and persist procedural scenes while retaining source links and assumptions. Brand colors, type families, spacing, radii, elevation, and transitions are defined in CSS variables and Tailwind tokens. Google Fonts are optional; local system fallbacks remain configured.

### Photograph analysis (Phase 6.2)

The Photograph Analysis panel runs against the actual private S3 photographs for both blueprint and photo-only projects. It never consumes catalogue images as analysis input. Reference files are retrieved through the local-only API, EXIF orientation is applied, Pillow decodes the content, source limits are enforced (20 MiB, 12,000 px per edge and 40 megapixels), and a JPEG preview is resized to at most 1,200 px per edge. Original S3 objects are preserved. Analysis uses bounded 1,600 px images, a maximum of 10 selected photographs, at most 12 pair comparisons, and 100 detections per photo.

Object detection uses TorchVision `ssdlite320_mobilenet_v3_large` with `SSDLite320_MobileNet_V3_Large_Weights.COCO_V1` (3.4M parameters, COCO evaluation box mAP 21.3). This is a generic, small COCO detector, not a venue model. The interface exposes only real detections for **person, chair, bench, couch, potted plant, dining table and TV**. Stages, seating sections, pillars, trusses, speakers, lighting fixtures and entrances are not supported detector classes. They remain absent unless the user manually annotates them; model predictions are never relabeled as these structures. Confidence belongs to the object detector and is distinct from heuristic image-quality and feature-matching scores. Source coordinates refer to the EXIF-corrected original image.

Quality outputs include source resolution, Laplacian-variance blur estimate, mean brightness, contrast, over/under-exposed pixel percentages, ORB keypoint count, and explicitly heuristic suitability scores. Duplicate/near-duplicate warnings use SHA-256 and a 64-bit difference hash. Matching uses ORB keypoints, Hamming KNN filtering, and a bounded RANSAC homography check. The match preview shows actual accepted feature correspondences. `overlap_candidate` is only evidence that images may overlap; it does not supply camera pose, depth, scale or 3D geometry. Single-photo and insufficient-feature cases return honest empty/insufficient results.

Analysis jobs use deterministic project/asset/model fingerprints and S3-backed `queued`, `processing`, `awaiting_review` and `failed` states. The pretrained model loads once per backend process and Torch Hub caches weights under `MODEL_CACHE_DIR` (default `backend/.model-cache`, git-ignored). The backend picks CUDA only when a compatible CUDA Torch build and GPU are present; otherwise it runs CPU inference. The current development machine has an Intel i5-1135G7 CPU and no NVIDIA CUDA device. The one-time CPU wheel install used PyTorch 2.10.0 and TorchVision 0.25.0 on Python 3.14; the first real inference downloaded the 13.4 MB SSDLite weights.

Per-photo results, quality, model/source provenance, pair match evidence, bounded previews, and reviewed annotation revisions are private objects under `projects/{project_id}/photo-analysis/`. Original photographs and Phase 6.1 geometry revisions are not changed. Users can accept, reject or correct detector classes, draw manual boxes, optionally link an annotation to an existing confirmed blueprint element, and save/reload annotations. Associations are references only; no metric positions are inferred from photographs. Pair comparisons are limited to the first 12 deterministic pairs, and the omitted count is shown.

The current detector architecture source is BSD-3-Clause; TorchVision warns pretrained weights can have dataset-derived terms. COCO annotations use CC BY 4.0, while COCO source images remain subject to their Flickr terms and are not owned by the COCO Consortium. Review the applicable model/weight terms before redistribution or commercial use. See [TorchVision model/weight guidance](https://docs.pytorch.org/vision/stable/models.html), the [SSDLite model card](https://docs.pytorch.org/vision/stable/models/generated/torchvision.models.detection.ssdlite320_mobilenet_v3_large.html), and [COCO terms](https://cocodataset.org/dataset/termsofuse.htm).

Photo analysis endpoints (all loopback-development-only): `POST /api/v1/projects/{id}/photographs/analysis`, `GET /api/v1/projects/{id}/photographs/analysis/latest`, `GET /api/v1/projects/{id}/photographs/analysis/{jobId}`, per-photo and detection/match reads under that job, JPEG preview reads, `POST .../{jobId}/retry`, and `PUT .../{jobId}/annotations`. S3 writes use generated job/annotation IDs and server-side encryption; analysis replay is deterministic per selected asset set/model version. This in-process worker remains single-process and non-durable across restarts, as with the existing Phase 6.1 local worker.

### Procedural venue scenes (Phases 6.3/6.4)

The Studio generates the same versioned scene contract from either (1) the exact confirmed blueprint revision selected from the project or (2) user-supplied dimensions plus reviewed stage, structure-height and seating inputs. Blueprint mode only converts confirmed structural elements: polygons become regions, confirmed walls may be extruded using an explicit supplied or labeled assumed height, pillars become primitives, and boundaries/openings remain distinct. Unclassified lines are never automatically turned into walls. Dimensions mode creates different parametric starters for indoor halls, hybrid venues, cricket stadiums/racecourses, gardens and amphitheatres. Venue type alone never supplies geometry.

Scenes use meters and a right-handed coordinate system (X right, Y vertical, Z along the plan). Phase 6.1 pixel calibration is first converted to metric plan coordinates; the scene builder recenters them for Three.js world coordinates. Objects preserve source references, provenance, measurement reliability, transforms and dimensions. Assumptions are displayed in Studio. The VCA 71 m test calibration remains unverified; overall project height, including 291 m, is not used for stadium structure. Photo annotations can be attached as evidence references but do not produce metric positions.

The Studio uses one Zustand scene for SVG plan and React Three Fiber views. It supports 2D, orbitable 3D and desktop split modes, instanced seating, object selection, transform/dimension/rotation editing, visibility, structure/stage/seating locks, and immutable save/reload. Expected visitors are separate from generated seat capacity. Success appears only after the API confirms S3 persistence. Scenes are stored at `projects/{project_id}/scenes/{scene_id}/revisions/{six_digit_revision}-{revision_uuid}.json`; historical revisions open read-only. The model is approximate planning geometry, not photogrammetry, survey work, or a certified assessment. Plan-view seat dots are capped at 1,800; 3D instances are bounded to 12,000 configured seats and may be limited by client hardware.

Implemented scene APIs (local-development only): `POST /api/v1/projects/{id}/scenes/generate`, `GET /api/v1/projects/{id}/scenes`, `GET /api/v1/projects/{id}/scenes/{sceneId}`, `GET /api/v1/projects/{id}/scenes/{sceneId}/revisions`, `GET /api/v1/projects/{id}/scenes/{sceneId}/revisions/{revisionId}`, and `PUT /api/v1/projects/{id}/scenes/{sceneId}`. Edits require the expected revision and stale saves return HTTP 409. Automated storage/API tests use FakeS3; actual scene persistence against AWS has not been verified.

### Manual Phase 6.1 browser verification

To verify the persisted live test project manually, run FastAPI on the standard local port 8000:

```bash
cd backend
AWS_PROFILE=event-organizer AWS_REGION=ap-south-1 S3_BUCKET_NAME=event-organizer-dev \
  .venv/bin/uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

In another terminal:

```bash
cd frontend
npm run dev -- --host 127.0.0.1 --port 5174
```

If the browser still requests port `8788`, stop the existing Vite process with Ctrl+C and restart it as above. Vite captures `VITE_API_BASE_URL` when its process starts; the earlier manual-check command set it to the temporary test port `8788`. There is no `.env.local` override or Vite proxy in the repository. The client default and `frontend/.env.example` both use `http://127.0.0.1:8000`.

Open `http://127.0.0.1:5174/upload?projectId=7c40f488-dc34-5e83-b713-3ed5b618c608`. Verify the real API status is connected, the stored PDF and PNG appear, both files can be analyzed, previews and overlays align, filters and corrections update the candidates, calibration permits confirmation, and revision 1 reloads/restores. Repeat at a narrow mobile viewport and verify no horizontal overflow. For the full upload UI path, create a new blueprint project and upload a small non-sensitive test PDF plus a reference photograph; completion must appear only after S3 storage confirmation. These are synthetic layouts and their candidate geometry is not a verified venue plan.

### Manually verify file validation

With the local API and frontend running and the configured private bucket available, create a photo-only project and try a baseline JPEG, progressive JPEG, PNG, and WebP. Then try a valid WebP renamed to `.jpeg` (and optionally a valid JPEG renamed to `.png`). Supported bytes should upload, and the backend should normalize the asset suffix and `contentType` based on decoding. Check the returned `projectId` in the success panel, then inspect `GET /api/v1/projects/{projectId}` in `/docs`; `assets` reports normalized file metadata.

Try a truncated JPEG and a GIF as reference photos. They should be rejected with a specific message; after a definite 4xx validation failure, use **Replace failed photo** on the review step, choose a valid image, and click **Retry failed uploads**. The project ID and form details should remain the same, and already stored files should remain marked stored and be skipped. A connection timeout has an unknown server outcome, so retry that same file before replacing it.

To verify the private S3 objects manually, use the configured temporary profile to list only the test project's prefix:

```bash
aws s3api list-objects-v2 \
  --profile event-organizer \
  --region ap-south-1 \
  --bucket event-organizer-dev \
  --prefix projects/<project-id>/
```

Use only non-sensitive sample files for this check. This reads the existing bucket; it does not change bucket settings or IAM.

Do not place AWS keys in frontend code, commit credentials, change bucket permissions, or upload private venue material to a public bucket. Local upload tests use mocked S3; a real sample-file S3 integration test has not been run and requires explicit user approval.

## Trust and data boundaries

- The scene must derive from confirmed input dimensions; assumptions must be visible and editable.
- Model output is a candidate interpretation, not ground truth. Validate it against a schema and request human confirmation.
- A simulation engine computes the numbers. Any AI explanation must use those results and state uncertainty.
- Crowd, queue, light, and sound outputs are estimates under declared assumptions, not certified real-world predictions.
- Keep user uploads private and validate detected file type, filename, byte size, and counts. Current unauthenticated project access is loopback-only; add project ownership controls before enabling any remote or multi-user API.

## Credits and references

The supplied PDF and 13 images in `reference-images/` are planning material, not production assets. Third-party code, libraries, data, imagery, and AI coding tools must be credited in the final submission. Venue image credits and licenses, plus the origin of the generated hero artwork, are listed in [docs/ASSET_CREDITS.md](docs/ASSET_CREDITS.md). Some catalogue photos are explicitly identified as representative images of a different venue. All entries are approximate references, not verified geometry or dimensions.

## Hackathon delivery

The target event deadline is December 20, 2026 at midnight IST. A credible demo should show one genuine input path, a confirmed editable scene, synchronized views, a seat camera, a computed repeatable scenario comparison, and an actual AWS request. See [the roadmap](docs/ROADMAP.md) for staged acceptance criteria and [progress](docs/PROGRESS.md) for verified status.

## Phase 6.5 location discovery (MVP)

Open **Find by location** from the landing page. Nominatim searches public OpenStreetMap records; after selecting a venue, the user confirms the identity and retrieves an Overpass boundary when a mapped way/relation exists. A local tangent-plane projection computes approximate footprint bounds, polygon area, and perimeter. The form lets the user correct length/width before handing off to the existing Upload Venue workflow. The OSM outline, source, and reliability label are stored with project metadata; the Studio uses it as a rescaled ground polygon. No roof, stage, seating, walls, gates, or other unobserved features are inferred from the footprint.

Wikimedia Commons search returns only entries with licence and author metadata, links to source pages, and does not copy images to S3. The user must check the displayed licence and manually add permitted files through existing Upload Venue. Existing photograph analysis handles actual uploaded-image duplicate evidence; automatic camera-viewpoint classification and location-triggered structural recognition are not implemented. Google Places Text Search is a server-only optional adapter and stays disabled unless `GOOGLE_PLACES_API_KEY` is explicitly configured; Google photos/imagery are not requested or persisted. Re-check current provider terms and quotas before deployment. Routes: `GET /api/v1/locations/search`, `GET /api/v1/locations/openstreetmap/{way|relation}/{id}/footprint`, and `GET /api/v1/locations/photos/commons` (local-development-only, bounded provider requests).

Manual verification: start FastAPI and Vite using the commands above; open `/locations`, search a venue, select the correct result, retrieve its outline, edit both estimates, inspect Commons licences, then continue to Upload Venue. Complete the existing upload with user-selected photographs, run photo review, generate the dimensions scene in Studio, and verify the source-linked ground outline and estimate warning. No AWS write was performed for this implementation; subsequent project/scene completion uses existing private S3-backed routes.

### Location discovery recovery and map behaviour

The location wizard displays multiple ranked search results and supports place/address/city text plus `latitude, longitude` reverse lookup. Confirm a result, drag its pin if needed, and either inspect the selected/nearby OSM outline, draw/edit polygon vertices, or use measured dimensions if no boundary is found. Nearby Overpass matching is bounded by radius, element count and timeout. Area/perimeter and projected polygon dimensions remain approximate; drawn boundaries are `user_drawn_unverified`. OSM tile imagery uses the standard HTTPS tile service, visible attribution, browser caching and only viewport tiles; `VITE_OSM_TILE_URL` can select another permitted tile provider. The current map does not represent holes inside venue multipolygons, and the view is local map context rather than Google/OSM imagery stored in project data.
