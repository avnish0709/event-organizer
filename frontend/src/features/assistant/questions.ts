export type AssistantQuestion = {
  id: string
  question: string
  answer: string
  state: 'available' | 'upcoming'
  link?: { label: string; to: string }
}

export type AssistantCategory = {
  id: string
  title: string
  description: string
  questions: AssistantQuestion[]
}

export const assistantCategories: AssistantCategory[] = [
  {
    id: 'start', title: 'Getting started', description: 'The basics and what is ready today.',
    questions: [
      { id: 'features', question: 'What can I do here today?', answer: 'Browse six venue references, upload blueprints and photographs to private S3 in local development, analyze actual blueprints and photos, confirm 2D geometry, and generate or edit an approximate procedural venue scene in Studio. These scenes are planning drafts, not surveyed models. Seat-perspective views, production equipment and crowd simulation are still upcoming.', state: 'available', link: { label: 'Explore the venue catalogue', to: '/#venues' } },
      { id: 'upcoming', question: 'What features are upcoming?', answer: 'Seat-level perspective, production equipment and lighting controls, acoustic estimates, crowd simulation, and deployed authenticated access are planned. They are not available yet.', state: 'upcoming', link: { label: 'Open the Studio', to: '/studio' } },
    ],
  },
  {
    id: 'venues', title: 'Venue exploration', description: 'Search, filters, sources and templates.',
    questions: [
      { id: 'find', question: 'How do I find a venue?', answer: 'Search by a venue name or city and filter by stadium, open-air venue, or garden. Open a card to see its source and photograph credit.', state: 'available', link: { label: 'Explore venues', to: '/#venues' } },
      { id: 'templates', question: 'Are these accurate 3D models?', answer: 'No. Catalogue entries are approximate references only. They do not include verified geometry, dimensions, or capacity information.', state: 'available' },
    ],
  },
  {
    id: 'upload', title: 'Upload and reconstruction', description: 'Input choices, files and local drafts.',
    questions: [
      { id: 'workflows', question: 'Which setup workflows can I use?', answer: 'Choose blueprint plus photographs, or use photographs without a blueprint. Both paths require dimensions you provide. Blueprint mode accepts a PDF, PNG, or JPEG plan and at least one reference photograph; photo-only mode requires at least two photographs. Indoor-area details are optional and only saved when you enter them.', state: 'available', link: { label: 'Prepare a venue', to: '/upload' } },
      { id: 'venue-types', question: 'Which venue types can I select?', answer: 'You can choose outdoor venues such as cricket stadiums, gardens, amphitheatres and festival grounds; indoor venues such as theatres, halls and arenas; a hybrid indoor/outdoor venue; or Other / custom with a required description. The type selection does not create geometry or infer measurements.', state: 'available', link: { label: 'Choose a venue type', to: '/upload' } },
      { id: 'indoor-measurements', question: 'Which indoor measurements can I add?', answer: 'For indoor, hybrid, or custom venue types, you can optionally enter ceiling height, floor levels, stage and seating elevation, balcony availability, and known structural pillar count. Leave fields blank when unknown or irrelevant. Values are not inferred from the venue type.', state: 'available', link: { label: 'Enter venue details', to: '/upload' } },
      { id: 'files', question: 'Are my selected files uploaded?', answer: 'In local development, the upload workflow sends validated files through FastAPI to private S3 and shows success only after storage confirmation. AWS credentials stay in the backend environment. Deployed project access is not available.', state: 'available', link: { label: 'Open the project form', to: '/upload' } },
      { id: 'reconstruct', question: 'Does the app reconstruct my venue?', answer: 'Studio builds editable procedural geometry from confirmed 2D blueprint geometry or from dimensions and parameters you provide. It does not perform photogrammetry or infer hidden structure from photographs. Assumptions are labeled and need review.', state: 'available', link: { label: 'Open the Studio', to: '/studio' } },
    ],
  },
  {
    id: 'visualization', title: '3D visualization and seat selection', description: 'Generated geometry and the planned audience camera.',
    questions: [
      { id: 'scene', question: 'Can I edit a 3D scene now?', answer: 'Yes. From Studio, load a completed project and generate a scene from its confirmed blueprint revision or supplied dimensions. The 2D plan and interactive 3D view use the same saved scene objects. Review warnings, assumptions and provenance before saving changes.', state: 'available', link: { label: 'Open the Studio', to: '/studio' } },
      { id: 'seat', question: 'Can I inspect a seat view?', answer: 'Seat-level perspective is planned for a future scene editor. There are no static seat previews or fabricated sightline results in this version.', state: 'upcoming' },
    ],
  },
  {
    id: 'production', title: 'Lighting, sound, screens and cameras', description: 'Production tools planned for Studio.',
    questions: [
      { id: 'production-tools', question: 'Are production layout tools available?', answer: 'No. Editable stages, lighting, speakers, screens, and camera placement are future Studio features. This version does not report measured lighting or sound coverage.', state: 'upcoming', link: { label: 'View Studio status', to: '/studio' } },
    ],
  },
  {
    id: 'simulation', title: 'Crowd simulation', description: 'Movement, queues and computed results.',
    questions: [
      { id: 'simulation-results', question: 'Can I see crowd or queue results?', answer: 'No crowd simulation is available yet. This app does not show fabricated attendance, movement, wait time, safety, or utilization results.', state: 'upcoming' },
    ],
  },
  {
    id: 'troubleshoot', title: 'Troubleshooting', description: 'Connection and file selection help.',
    questions: [
      { id: 'api', question: 'Why does the API show unavailable?', answer: 'The status indicator makes a real request to the configured FastAPI health endpoint. Check that the backend is running and that VITE_API_BASE_URL points to it. Local CORS origins must be explicitly allowed by the backend.', state: 'available', link: { label: 'Open connection settings', to: '/settings' } },
      { id: 'file-errors', question: 'Why was a file rejected?', answer: 'Blueprints accept PDF, PNG, or JPEG. Reference photographs accept PNG or JPEG. The browser checks the file type, extension, per-file size limit, and photo count before adding a file.', state: 'available', link: { label: 'Review upload options', to: '/upload' } },
    ],
  },
]
