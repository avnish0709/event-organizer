"""Typed, explicitly sourced data for the location discovery workflow."""
from typing import Literal
from pydantic import Field
from app.schemas.venue import VenueSchema
from pydantic import model_validator

class VenueSearchResult(VenueSchema):
    provider: Literal["openstreetmap", "google_places"]
    provider_id: str = Field(min_length=1, max_length=200)
    name: str = Field(min_length=1, max_length=200)
    address: str = Field(default="", max_length=500)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    attribution: str
    category: str = "venue"
    city: str = ""
    aliases: list[str] = Field(default_factory=list,max_length=20)

class FootprintEstimate(VenueSchema):
    provider: Literal["openstreetmap", "user_drawn"] = "openstreetmap"
    provider_id: str
    coordinates_m: list[tuple[float, float]] = Field(min_length=4, max_length=10000)
    polygons_m: list[list[tuple[float, float]]] = Field(default_factory=list, max_length=50)
    coordinates_lon_lat: list[list[tuple[float, float]]] = Field(default_factory=list, max_length=50)
    length_m: float = Field(gt=0)
    width_m: float = Field(gt=0)
    area_m2: float = Field(gt=0)
    perimeter_m: float = Field(gt=0)
    reliability: Literal["approximate_open_map_geometry", "user_drawn_unverified"] = "approximate_open_map_geometry"
    source_url: str
    attribution: str = "© OpenStreetMap contributors"

    @model_validator(mode="after")
    def polygon_values(self):
        if self.polygons_m and any(len(ring) < 4 for ring in self.polygons_m):
            raise ValueError("Each footprint polygon must have at least four closed ring points.")
        return self

class DrawnFootprintRequest(VenueSchema):
    coordinates_lon_lat: list[list[tuple[float,float]]] = Field(min_length=1,max_length=50)

    @model_validator(mode="after")
    def validate_drawn_rings(self):
        normalized = []
        for ring in self.coordinates_lon_lat:
            # The client sends [longitude, latitude]. Collapse repeated taps and
            # an optional repeated closing vertex before checking distinct corners.
            points = []
            for longitude, latitude in ring:
                if not (-180 <= longitude <= 180 and -90 <= latitude <= 90):
                    raise ValueError("Boundary points must be [longitude, latitude] within valid geographic ranges.")
                point = (longitude, latitude)
                if not points or points[-1] != point:
                    points.append(point)
            if len(points) > 1 and points[0] == points[-1]:
                points.pop()
            if len(set(points)) < 3:
                raise ValueError("Draw at least three distinct boundary corners.")
            # Reject zero-area rings here so users get a direct 422 message.
            area2 = sum(points[i][0] * points[(i + 1) % len(points)][1] - points[(i + 1) % len(points)][0] * points[i][1] for i in range(len(points)))
            if abs(area2) < 1e-12:
                raise ValueError("Boundary points enclose no measurable area. Move one or more corners.")
            normalized.append(points)
        self.coordinates_lon_lat = normalized
        return self

class LicensedPhoto(VenueSchema):
    title: str
    image_url: str
    source_url: str
    author: str
    license: str
    attribution: str
