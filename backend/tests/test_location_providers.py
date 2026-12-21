import httpx
import pytest
from app.services.location_providers import LocationProvider, ProviderError
from app.schemas.location import DrawnFootprintRequest

class StubClient:
    def __init__(self, responses): self.responses=iter(responses); self.calls=[]
    def get(self,*args,**kwargs): self.calls.append((args,kwargs)); return next(self.responses)
    def post(self,*args,**kwargs): self.calls.append((args,kwargs)); return next(self.responses)
    def request(self,method,*args,**kwargs): return (self.get if method=="GET" else self.post)(*args,**kwargs)

def response(payload): return httpx.Response(200,json=payload,request=httpx.Request("GET","https://provider.test"))

def test_search_parses_osm_identity_and_coordinates():
    client=StubClient([response([{"osm_type":"way","osm_id":42,"display_name":"Example Ground, Pune","name":"Example Ground","lat":"18.5","lon":"73.8"}])])
    result=LocationProvider(client).search("Example Ground")
    assert result[0].provider_id=="way/42" and result[0].latitude==18.5

def test_search_ranks_alias_and_city_matches_without_fixed_venue_lookup():
    client=StubClient([response([
      {"osm_type":"way","osm_id":1,"display_name":"Unrelated Stadium, Nagpur","name":"Unrelated Stadium","lat":"21.1","lon":"79.1","address":{"city":"Nagpur"},"type":"stadium"},
      {"osm_type":"relation","osm_id":2,"display_name":"Central Athletic Field, Nagpur","name":"Central Athletic Field","namedetails":{"alt_name":"CAF Ground"},"lat":"21.2","lon":"79.2","address":{"city":"Nagpur"},"type":"stadium"},
    ])])
    result=LocationProvider(client).search("CAF Ground Nagpur")
    assert result[0].provider_id=="relation/2"

def test_coordinate_query_uses_reverse_geocoding():
    client=StubClient([response({"osm_type":"node","osm_id":2,"display_name":"Some Place","name":"Some Place","lat":"21.1","lon":"79.1"})])
    result=LocationProvider(client).search("21.1, 79.1")
    assert result[0].provider_id=="node/2"

def test_provider_retries_a_transient_server_error_once():
    failed=httpx.Response(503,json={"error":"busy"},request=httpx.Request("GET","https://provider.test"))
    client=StubClient([failed,response([])])
    assert LocationProvider(client).search("Example ground")==[]
    assert len(client.calls)==2

def test_footprint_returns_projected_measurements_and_source():
    geometry=[{"lon":73.8,"lat":18.5},{"lon":73.801,"lat":18.5},{"lon":73.801,"lat":18.501},{"lon":73.8,"lat":18.501},{"lon":73.8,"lat":18.5}]
    client=StubClient([response({"elements":[{"geometry":geometry}]})])
    result=LocationProvider(client).footprint("way/7")
    assert 100 < result.length_m < 120 and 100 < result.width_m < 120
    assert result.area_m2>10_000 and result.perimeter_m>400
    assert result.reliability=="approximate_open_map_geometry"

def test_footprint_rejects_node_or_invalid_identifier():
    client=StubClient([])
    with pytest.raises(ValueError): LocationProvider(client).footprint("node/2")
    with pytest.raises(ValueError): LocationProvider(client).footprint("../../bad")

def test_footprint_missing_geometry_is_actionable():
    client=StubClient([response({"elements":[]})])
    with pytest.raises(ProviderError,match="No usable open footprint"): LocationProvider(client).footprint("way/7")

def test_relation_multipolygon_and_open_member_segments_are_joined():
    def p(lon,lat): return {"lon":lon,"lat":lat}
    members=[{"role":"outer","geometry":[p(73.8,18.5),p(73.801,18.5),p(73.801,18.501)]},{"role":"outer","geometry":[p(73.801,18.501),p(73.8,18.501),p(73.8,18.5)]},{"role":"outer","geometry":[p(73.802,18.5),p(73.8025,18.5),p(73.8025,18.5005),p(73.802,18.5005),p(73.802,18.5)]}]
    client=StubClient([response({"elements":[{"type":"relation","id":88,"members":members}]})])
    result=LocationProvider(client).footprint("relation/88")
    assert len(result.polygons_m)==2 and result.area_m2>1000

def test_nearby_fallback_chooses_name_match_and_manual_polygon_uses_actual_vertices():
    def p(lon,lat): return {"lon":lon,"lat":lat}
    client=StubClient([response({"elements":[{"type":"way","id":99,"tags":{"name":"Central Athletic Field"},"geometry":[p(73.8,18.5),p(73.801,18.5),p(73.801,18.501),p(73.8,18.501),p(73.8,18.5)]}]})])
    result=LocationProvider(client).nearby_footprint(18.5,73.8,"Central Athletic Field")
    assert result.provider_id=="way/99"
    drawn=LocationProvider(StubClient([])).measure_drawn_footprint([[(73.8,18.5),(73.801,18.5),(73.801,18.501)],[(73.802,18.5),(73.8025,18.5),(73.8025,18.5005)]])
    assert drawn.provider=="user_drawn" and drawn.reliability=="user_drawn_unverified" and drawn.area_m2>1 and len(drawn.polygons_m)==2

def test_commons_requires_license_and_preserves_attribution():
    client=StubClient([response({"query":{"pages":{"1":{"title":"File:licensed.jpg","imageinfo":[{"thumburl":"https://img.test/a.jpg","descriptionurl":"https://commons.test/a","extmetadata":{"LicenseShortName":{"value":"CC BY-SA 4.0"},"Artist":{"value":"A. Maker"}}}]},"2":{"title":"File:no-license.jpg","imageinfo":[{"thumburl":"https://img.test/b.jpg","extmetadata":{}}]}}}})])
    photos=LocationProvider(client).commons_photos("Venue")
    assert len(photos)==1 and photos[0].license=="CC BY-SA 4.0"
    assert "A. Maker" in photos[0].attribution

def test_drawn_footprint_schema_accepts_frontend_camel_case_and_collapses_duplicate_vertices():
    payload={"coordinatesLonLat":[[[73.8,18.5],[73.8,18.5],[73.801,18.5],[73.801,18.501],[73.8,18.5]]]}
    parsed=DrawnFootprintRequest.model_validate(payload)
    assert parsed.coordinates_lon_lat==[[(73.8,18.5),(73.801,18.5),(73.801,18.501)]]
    result=LocationProvider(StubClient([])).measure_drawn_footprint(parsed.coordinates_lon_lat)
    assert result.area_m2>1 and result.coordinates_lon_lat[0][0]==result.coordinates_lon_lat[0][-1]

def test_drawn_footprint_schema_rejects_too_few_distinct_or_zero_area_vertices():
    with pytest.raises(ValueError,match="three distinct"):
        DrawnFootprintRequest.model_validate({"coordinatesLonLat":[[[73.8,18.5],[73.8,18.5],[73.801,18.5]]]})
    with pytest.raises(ValueError,match="no measurable area"):
        DrawnFootprintRequest.model_validate({"coordinatesLonLat":[[[73.8,18.5],[73.801,18.5],[73.802,18.5]]]})

def test_drawn_footprint_rejects_self_intersecting_polygon():
    with pytest.raises(ValueError,match="crosses itself"):
        LocationProvider(StubClient([])).measure_drawn_footprint([[(73.8,18.5),(73.802,18.502),(73.802,18.5),(73.8,18.502)]])
