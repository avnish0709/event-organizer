const base=import.meta.env.VITE_API_BASE_URL??'http://127.0.0.1:8000'
export type VenueSearchResult={provider:'openstreetmap'|'google_places';providerId:string;name:string;address:string;latitude:number;longitude:number;attribution:string;category?:string;city?:string;aliases?:string[]}
export type Footprint={provider:'openstreetmap'|'user_drawn';providerId:string;coordinatesM:[number,number][];polygonsM:[number,number][][];coordinatesLonLat:[number,number][][];lengthM:number;widthM:number;areaM2:number;perimeterM:number;reliability:'approximate_open_map_geometry'|'user_drawn_unverified';sourceUrl:string;attribution:string}
export type LicensedPhoto={title:string;imageUrl:string;sourceUrl:string;author:string;license:string;attribution:string}
async function get<T>(path:string,signal?:AbortSignal):Promise<T>{const response=await fetch(`${base}/api/v1/locations/${path}`,{signal:signal?AbortSignal.any([signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000)});const body=await response.json().catch(()=>null);if(!response.ok)throw new Error(typeof body?.detail==='string'?body.detail:`Location provider failed (${response.status}).`);return body as T}
export const searchVenues=(query:string,signal?:AbortSignal,provider='openstreetmap')=>get<VenueSearchResult[]>(`search?q=${encodeURIComponent(query)}&provider=${provider}`,signal)
export const getFootprint=(venue:VenueSearchResult,signal?:AbortSignal)=>get<Footprint>(`openstreetmap/${encodeURIComponent(venue.providerId)}/footprint?latitude=${venue.latitude}&longitude=${venue.longitude}&name=${encodeURIComponent(venue.name)}`,signal)
function responseError(body:unknown,fallback:string):string{
 if(typeof body==='object'&&body!==null&&'detail' in body){
  const detail=(body as {detail:unknown}).detail
  if(typeof detail==='string')return detail
  if(Array.isArray(detail)){const messages=detail.map(item=>typeof item==='object'&&item!==null&&'msg' in item?String((item as {msg:unknown}).msg):'').filter(Boolean);if(messages.length)return messages.join(' ')}
 }
 return fallback
}
export async function measureDrawnFootprint(coordinatesLonLat:[number,number][][],signal?:AbortSignal):Promise<Footprint>{
 // API order is GeoJSON-style [longitude, latitude]. Remove duplicate taps and
 // an optional closing point; the backend closes the validated polygon itself.
 const rings=coordinatesLonLat.map(ring=>{const points=ring.filter((point,index)=>index===0||point[0]!==ring[index-1][0]||point[1]!==ring[index-1][1]);if(points.length>1&&points[0][0]===points.at(-1)?.[0]&&points[0][1]===points.at(-1)?.[1])points.pop();return points})
 const response=await fetch(`${base}/api/v1/locations/footprint/measure`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({coordinatesLonLat:rings}),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000)});const body=await response.json().catch(()=>null);if(!response.ok)throw new Error(responseError(body,`Footprint measurement failed (${response.status}).`));return body as Footprint
}
export const searchCommonsPhotos=(query:string,signal?:AbortSignal)=>get<LicensedPhoto[]>(`photos/commons?q=${encodeURIComponent(query)}`,signal)
