import {create} from 'zustand'
import type {Footprint,VenueSearchResult} from './locationApi'
type LocationDraft={venue:VenueSearchResult|null;footprint:Footprint|null;dimensions:{length:number;width:number}|null;setLocation:(venue:VenueSearchResult,footprint:Footprint|null,dimensions:{length:number;width:number})=>void;clear:()=>void}
export const useLocationDraft=create<LocationDraft>((set)=>({venue:null,footprint:null,dimensions:null,setLocation:(venue,footprint,dimensions)=>set({venue,footprint,dimensions}),clear:()=>set({venue:null,footprint:null,dimensions:null})}))
