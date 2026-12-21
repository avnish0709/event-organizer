"""Local-only, rate-limited venue discovery and open footprint endpoints."""
import ipaddress
import time
from threading import Lock
from fastapi import APIRouter, HTTPException, Query, Request
from app.core.config import get_settings
from app.services.location_providers import GooglePlacesProvider, LocationProvider
from app.schemas.location import DrawnFootprintRequest

router=APIRouter(prefix="/locations",tags=["location discovery"])
_lock=Lock(); _last_request: dict[str,float]={}

def _local_and_rate_limit(request: Request, bucket: str):
    settings=get_settings(); peer=request.client.host if request.client else ""
    try: local=ipaddress.ip_address(peer).is_loopback
    except ValueError: local=False
    if settings.app_env!="development" or not local: raise HTTPException(403,"Location discovery is local-development-only until ownership and provider quotas are configured.")
    with _lock:
        now=time.monotonic()
        if now-_last_request.get(bucket, 0.0)<1.0: raise HTTPException(429,"Please wait briefly before repeating this public map-provider request.")
        _last_request[bucket]=now

@router.get("/search")
def search_venues(request: Request, q: str=Query(min_length=3,max_length=160), provider: str=Query(default="openstreetmap",pattern="^(openstreetmap|google_places)$")):
    _local_and_rate_limit(request,provider); settings=get_settings()
    try:
        if provider=="google_places":
            if not settings.google_places_api_key: raise HTTPException(503,"Google Places is optional and is not configured. Use open map search or enter a location manually.")
            adapter=GooglePlacesProvider(settings.google_places_api_key)
            try: return adapter.search(q)
            finally:
                if adapter.owns_client: adapter.client.close()
        adapter=LocationProvider()
        try: return adapter.search(q)
        finally: adapter.close()
    except HTTPException: raise
    except Exception as error: raise HTTPException(502,"Venue search provider is unavailable. Retry or enter the location manually.") from error

@router.get("/openstreetmap/{provider_id:path}/footprint")
def get_footprint(provider_id: str, request: Request, latitude: float|None=Query(default=None,ge=-90,le=90),longitude: float|None=Query(default=None,ge=-180,le=180),name: str|None=Query(default=None,min_length=2,max_length=200)):
    _local_and_rate_limit(request,"overpass"); adapter=LocationProvider()
    try:
        try:return adapter.footprint(provider_id)
        except Exception:
            if latitude is None or longitude is None or name is None:raise
            return adapter.nearby_footprint(latitude,longitude,name)
    except ValueError as error: raise HTTPException(422,str(error)) from error
    except Exception as error: raise HTTPException(502,"No usable open footprint is available. Enter measured dimensions instead.") from error
    finally: adapter.close()

@router.get("/photos/commons")
def search_licensed_photos(request: Request,q: str=Query(min_length=3,max_length=160)):
    _local_and_rate_limit(request,"commons"); adapter=LocationProvider()
    try: return adapter.commons_photos(q)
    except Exception as error: raise HTTPException(502,"Wikimedia Commons is unavailable. You can add your own reference photographs in Upload Venue.") from error
    finally: adapter.close()

@router.post("/footprint/measure")
def measure_drawn_footprint(payload: DrawnFootprintRequest, request: Request):
    _local_and_rate_limit(request,"manual-measure");adapter=LocationProvider()
    try:return adapter.measure_drawn_footprint(payload.coordinates_lon_lat)
    except ValueError as error:raise HTTPException(422,str(error)) from error
    finally:adapter.close()
