"""Bounded public-data adapters. Provider results are evidence, never verified measurements."""
from __future__ import annotations
import math
import time
import re
from difflib import SequenceMatcher
import httpx
from shapely.geometry import Polygon, MultiPolygon
from app.schemas.location import FootprintEstimate, LicensedPhoto, VenueSearchResult

class ProviderError(RuntimeError): pass

class LocationProvider:
    def __init__(self, client: httpx.Client | None = None):
        self.client = client or httpx.Client(timeout=httpx.Timeout(5.5, connect=2.0), follow_redirects=False,
          headers={"User-Agent": "EventOrganizer/0.1 (venue planning research)"})
        self.owns_client = client is None
    def close(self):
        if self.owns_client: self.client.close()
    def request(self, method: str, url: str, **kwargs):
        for attempt in range(2):
            try:
                response=self.client.request(method,url,**kwargs)
                if response.status_code>=500 and attempt==0:
                    time.sleep(0.15); continue
                response.raise_for_status(); return response
            except (httpx.TimeoutException,httpx.NetworkError):
                if attempt: raise
                time.sleep(0.15)
        raise ProviderError("Provider request did not succeed after one bounded retry.")
    def search(self, query: str) -> list[VenueSearchResult]:
        coordinate_match=re.fullmatch(r"\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*",query)
        if coordinate_match:
            lat,lon=map(float,coordinate_match.groups())
            if not -90<=lat<=90 or not -180<=lon<=180: raise ValueError("Latitude must be −90 to 90 and longitude −180 to 180.")
            response=self.request("GET","https://nominatim.openstreetmap.org/reverse",params={"lat":lat,"lon":lon,"format":"jsonv2","addressdetails":1})
            rows=[response.json()] if response.json().get("osm_type") else []
        else:
            response = self.request("GET","https://nominatim.openstreetmap.org/search", params={"q": query, "format": "jsonv2", "limit": 10, "addressdetails": 1, "namedetails": 1})
            rows = response.json()
        if not isinstance(rows, list): raise ProviderError("The map provider returned an invalid search response.")
        results=[]
        for row in rows:
            try:
                address=row.get("address",{}); category="stadium" if row.get("leisure")=="stadium" or "stadium" in row.get("type","") else row.get("category") or "venue"
                city=address.get("city") or address.get("town") or address.get("municipality") or address.get("county") or ""
                names=row.get("namedetails",{});aliases=list(dict.fromkeys(str(v) for k,v in names.items() if k in {"name","name:en","short_name","alt_name","official_name","loc_name"} and v))
                results.append(VenueSearchResult(provider="openstreetmap", providerId=f"{row['osm_type'].lower()}/{row['osm_id']}", name=row.get("name") or names.get("name:en") or row["display_name"].split(",")[0], address=row["display_name"], latitude=float(row["lat"]), longitude=float(row["lon"]), attribution="© OpenStreetMap contributors",category=category,city=city,aliases=aliases))
            except (KeyError, ValueError, TypeError): continue
        def normalized(value: str) -> str: return re.sub(r"[^a-z0-9]+"," ",value.casefold()).strip()
        query_norm=normalized(query); query_tokens=set(query_norm.split())
        def score(item: VenueSearchResult):
            name=normalized(item.name); address=normalized(item.address); names=[name,*[normalized(alias) for alias in item.aliases]];name_score=max(SequenceMatcher(None,query_norm,value).ratio() for value in names)
            overlap=max(len(query_tokens & set(value.split()))/max(1,len(query_tokens)) for value in names); address_overlap=len(query_tokens & set(address.split()))/max(1,len(query_tokens))
            category_bonus=0.12 if (query_tokens & {"stadium","stadia","ground","arena","sports","cricket"} and item.category=="stadium") else 0
            city_bonus=0.04 if item.city and normalized(item.city) in query_norm else 0
            return name_score*0.55+overlap*0.25+address_overlap*0.10+category_bonus+city_bonus
        unique={item.provider_id:item for item in results}
        return sorted(unique.values(),key=score,reverse=True)
    def footprint(self, provider_id: str) -> FootprintEstimate:
        kind, _, raw_id = provider_id.partition("/")
        if kind not in {"way", "relation"} or not raw_id.isdigit(): raise ValueError("Choose an OpenStreetMap venue way or relation with a mapped boundary.")
        query=f"[out:json][timeout:8];{kind}(id:{int(raw_id)});out geom;"
        response=self.request("POST","https://overpass-api.de/api/interpreter", content=query, headers={"Content-Type":"text/plain"}); data=response.json()
        elements=data.get("elements", [])
        polygons=[]
        for item in elements:
            geometry=item.get("geometry")
            if geometry and len(geometry)>=4: polygons.append([(float(p["lon"]),float(p["lat"])) for p in geometry])
            segments=[]
            for member in item.get("members",[]):
                ring=member.get("geometry") or []
                if member.get("role","outer") in {"outer",""} and len(ring)>=2:
                    candidate=[(float(p["lon"]),float(p["lat"])) for p in ring]
                    segments.append(candidate)
            polygons.extend(self._join_outer_segments(segments))
        if not polygons: raise ProviderError("No usable open footprint is available. Try nearby boundary search or enter measured dimensions.")
        # Local tangent-plane projection centered on this compact venue footprint.
        return self._footprint_from_polygons(provider_id,polygons)

    def nearby_footprint(self, latitude: float, longitude: float, name: str) -> FootprintEstimate:
        query=f'[out:json][timeout:5];(way(around:450,{latitude},{longitude})["leisure"~"stadium|sports_centre|pitch|park"];relation(around:450,{latitude},{longitude})["leisure"~"stadium|sports_centre|pitch|park"];way(around:450,{latitude},{longitude})["name"];relation(around:450,{latitude},{longitude})["name"];);out tags geom 30;'
        response=self.request("POST","https://overpass-api.de/api/interpreter",content=query,headers={"Content-Type":"text/plain"})
        candidates=[]
        needle=re.sub(r"[^a-z0-9]+"," ",name.casefold()).strip()
        for item in response.json().get("elements",[]):
            title=item.get("tags",{}).get("name",""); geometry=item.get("geometry")
            rings=[]
            if geometry and len(geometry)>=4:rings.append([(float(p["lon"]),float(p["lat"])) for p in geometry])
            segments=[]
            for member in item.get("members",[]):
                ring=member.get("geometry") or []
                if member.get("role","outer") in {"outer",""} and len(ring)>=2:segments.append([(float(p["lon"]),float(p["lat"])) for p in ring])
            rings.extend(self._join_outer_segments(segments))
            if rings:
                similarity=SequenceMatcher(None,needle,re.sub(r"[^a-z0-9]+"," ",title.casefold()).strip()).ratio() if title else 0
                center_lon=sum(point[0] for ring in rings for point in ring)/sum(len(ring) for ring in rings)
                center_lat=sum(point[1] for ring in rings for point in ring)/sum(len(ring) for ring in rings)
                distance=math.hypot((center_lon-longitude)*math.cos(math.radians(latitude)),center_lat-latitude)
                candidates.append((similarity,-distance,item,rings))
        if not candidates:raise ProviderError("Overpass found no usable nearby venue polygon. Draw a boundary or enter measured dimensions.")
        similarity,_,item,rings=max(candidates,key=lambda x:(x[0],x[1]))
        if similarity<0.22:raise ProviderError("Nearby map polygons did not match this venue name reliably. Draw a boundary or enter measured dimensions.")
        return self._footprint_from_polygons(f"{item['type']}/{item['id']}",rings)

    @staticmethod
    def _join_outer_segments(segments: list[list[tuple[float,float]]]) -> list[list[tuple[float,float]]]:
        pending=[list(segment) for segment in segments];rings=[]
        while pending:
            ring=pending.pop(0);changed=True
            while ring[0]!=ring[-1] and changed:
                changed=False
                for index,part in enumerate(pending):
                    if ring[-1]==part[0]:ring.extend(part[1:])
                    elif ring[-1]==part[-1]:ring.extend(reversed(part[:-1]))
                    elif ring[0]==part[-1]:ring=part[:-1]+ring
                    elif ring[0]==part[0]:ring=list(reversed(part[1:]))+ring
                    else:continue
                    pending.pop(index);changed=True;break
            if len(ring)>=4 and ring[0]==ring[-1]:rings.append(ring)
        return rings

    def _footprint_from_polygons(self, provider_id: str, lon_lat_polygons: list[list[tuple[float,float]]], *, user_drawn: bool=False) -> FootprintEstimate:
        all_points=[p for ring in lon_lat_polygons for p in ring]
        lat0=math.radians(sum(p[1] for p in all_points)/len(all_points));lon0=sum(p[0] for p in all_points)/len(all_points);radius=6_371_008.8
        projected_rings=[[(radius*math.radians(lon-lon0)*math.cos(lat0),radius*math.radians(lat-lat0)) for lon,lat in ring] for ring in lon_lat_polygons]
        valid=[]
        for ring in projected_rings:
            polygon=Polygon(ring)
            if not polygon.is_valid:
                if user_drawn:raise ValueError("The drawn boundary crosses itself or is invalid. Redraw its corners in order.")
                polygon=polygon.buffer(0)
            if polygon.is_empty:continue
            valid.extend(list(polygon.geoms) if isinstance(polygon,MultiPolygon) else [polygon])
        valid=[p for p in valid if p.area>=1 and p.area<=1_000_000_000]
        if not valid:raise ProviderError("The provider outline is invalid or outside supported venue scale.")
        combined=MultiPolygon(valid);minx,miny,maxx,maxy=combined.bounds; largest=max(valid,key=lambda p:p.area)
        meters=[[(float(x),float(y)) for x,y in list(p.exterior.coords)] for p in valid]
        original=lon_lat_polygons
        return FootprintEstimate(provider="user_drawn" if user_drawn else "openstreetmap",providerId=provider_id,coordinatesM=meters[valid.index(largest)],polygonsM=meters,coordinatesLonLat=original,lengthM=maxx-minx,widthM=maxy-miny,areaM2=combined.area,perimeterM=combined.length,reliability="user_drawn_unverified" if user_drawn else "approximate_open_map_geometry",sourceUrl="user-drawn-on-openstreetmap" if user_drawn else f"https://www.openstreetmap.org/{provider_id}",attribution="© OpenStreetMap contributors · user-drawn outline")

    def measure_drawn_footprint(self, polygons: list[list[tuple[float,float]]]) -> FootprintEstimate:
        closed=[]
        for coordinates in polygons:
            if len(coordinates)<3:raise ValueError("Draw at least three boundary corners for every polygon.")
            if coordinates[0]!=coordinates[-1]:coordinates=[*coordinates,coordinates[0]]
            closed.append(coordinates)
        return self._footprint_from_polygons("user-drawn",closed,user_drawn=True)
    def commons_photos(self, query: str) -> list[LicensedPhoto]:
        response=self.request("GET","https://commons.wikimedia.org/w/api.php",params={"action":"query","generator":"search","gsrsearch":query,"gsrnamespace":6,"gsrlimit":12,"prop":"imageinfo","iiprop":"url|extmetadata","iiurlwidth":1200,"format":"json"}); pages=response.json().get("query",{}).get("pages",{})
        photos=[]
        for page in pages.values():
            info=(page.get("imageinfo") or [{}])[0]; meta=info.get("extmetadata",{}); license=(meta.get("LicenseShortName",{}).get("value") or "").strip()
            if not info.get("thumburl") or not license: continue
            author=meta.get("Artist",{}).get("value","Unknown author")
            photos.append(LicensedPhoto(title=page.get("title","Venue photograph"),imageUrl=info["thumburl"],sourceUrl=info.get("descriptionurl",f"https://commons.wikimedia.org/wiki/{page.get('title','')}"),author=author,license=license,attribution=f"{author} · {license} · Wikimedia Commons"))
        return photos

class GooglePlacesProvider:
    """Optional Text Search adapter. It returns Places display fields only, no imagery."""
    def __init__(self, api_key: str, client: httpx.Client | None = None):
        self.api_key=api_key; self.client=client or httpx.Client(timeout=httpx.Timeout(8.0,connect=3.0)); self.owns_client=client is None
    def search(self, query: str) -> list[VenueSearchResult]:
        response=LocationProvider(self.client).request("POST","https://places.googleapis.com/v1/places:searchText",headers={"X-Goog-Api-Key":self.api_key,"X-Goog-FieldMask":"places.id,places.displayName,places.formattedAddress,places.location"},json={"textQuery":query,"maxResultCount":5}); output=[]
        for place in response.json().get("places",[]):
            loc=place.get("location",{}); name=place.get("displayName",{}).get("text")
            if name and "latitude" in loc and "longitude" in loc: output.append(VenueSearchResult(provider="google_places",providerId=place["id"],name=name,address=place.get("formattedAddress", ""),latitude=loc["latitude"],longitude=loc["longitude"],attribution="Google Maps Platform"))
        return output
