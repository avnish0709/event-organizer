import type { SceneEditRequest, SceneGenerationRequest, SceneRevision, VenueScene } from './types'

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8000'

async function checkedJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    const message = typeof body === 'object' && body !== null && 'detail' in body && typeof body.detail === 'string'
      ? body.detail : `Scene API request failed with HTTP ${response.status}.`
    throw new Error(message)
  }
  return response.json() as Promise<T>
}

export function generateScene(projectId: string, request: SceneGenerationRequest): Promise<VenueScene> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/scenes/generate`, {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(request), signal: AbortSignal.timeout(30_000),
  }).then(checkedJson<VenueScene>)
}

export function listScenes(projectId: string): Promise<VenueScene[]> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/scenes`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }).then(checkedJson<VenueScene[]>)
}

export function getScene(projectId: string, sceneId: string): Promise<VenueScene> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }).then(checkedJson<VenueScene>)
}

export function listSceneRevisions(projectId: string, sceneId: string): Promise<SceneRevision[]> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}/revisions`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }).then(checkedJson<SceneRevision[]>)
}

export function getSceneRevision(projectId: string, sceneId: string, revisionId: string): Promise<VenueScene> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}/revisions/${encodeURIComponent(revisionId)}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }).then(checkedJson<VenueScene>)
}

export function saveSceneEdit(projectId: string, sceneId: string, edit: SceneEditRequest): Promise<VenueScene> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}`, {
    method: 'PUT', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(edit), signal: AbortSignal.timeout(30_000),
  }).then(checkedJson<VenueScene>)
}
