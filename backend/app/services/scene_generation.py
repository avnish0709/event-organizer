"""Bounded procedural scene generation from confirmed plan data or user dimensions."""

from __future__ import annotations

import hashlib
import json
import math
from datetime import UTC, datetime
from uuid import UUID, uuid5

from app.schemas.geometry import GeometryDocument, GeometryElement
from app.schemas.architectural_review import ArchitecturalReviewRevision
from app.schemas.project import ProjectResponse
from app.schemas.scene import (
    SceneDimensions,
    SceneGenerationRequest,
    SceneMaterial,
    SceneObject,
    SceneSeatingLayout,
    SceneSourceReferences,
    SceneVector,
    SceneVenueDimensions,
    SceneStageInput,
    StadiumReconstructionInput,
    VenueScene,
)


class SceneGenerationError(ValueError):
    """Input geometry cannot make a bounded, reviewable scene."""


class StaleSceneError(SceneGenerationError):
    """The client's base scene revision is no longer the latest revision."""


_COLORS = {
    "ground": "#9baf8c", "wall": "#ded5c8", "pillar": "#b7ad9d", "boundary": "#ff6b5b",
    "opening": "#14213d", "roof": "#d8d0c4", "stage": "#634746", "seating_region": "#687e91",
    "venue_field": "#829a72", "audience_zone": "#e2b86b",
}
_SCENE_NS = UUID("4c061db9-4738-4691-8903-c419faf47f56")


def _vec(x: float, y: float, z: float) -> SceneVector:
    return SceneVector(x=x, y=y, z=z)


def _object(
    scene_id: UUID, key: str, kind: str, label: str, position: tuple[float, float, float],
    dimensions: tuple[float, float, float], *, provenance: str, reliability: str,
    source: SceneSourceReferences | None = None, rotation_y: float = 0, shape: str = "box",
    footprint: list[tuple[float, float]] | None = None, seating: SceneSeatingLayout | None = None, visible: bool = True,
) -> SceneObject:
    return SceneObject(
        objectId=uuid5(scene_id, key), kind=kind, label=label,
        position=_vec(*position), rotation=_vec(0, rotation_y, 0), dimensions=SceneDimensions(x=dimensions[0], y=dimensions[1], z=dimensions[2]),
        shape=shape,
        footprint=[_vec(x, 0, z) for x, z in footprint or []],
        material=SceneMaterial(color=_COLORS[kind]), provenance=provenance, measurementReliability=reliability,
        sourceReferences=source or SceneSourceReferences(), seatingLayout=seating, visible=visible,
    )


def _unit_factor(unit: str) -> float:
    return 0.3048 if unit == "ft" else 1.0


def _reliability(geometry: GeometryDocument | None) -> str:
    if geometry is None:
        return "user_provided_unverified"
    reference = geometry.calibration_reference
    if reference is None or reference.measurement_reliability is None:
        return "legacy_unverified"
    return reference.measurement_reliability


def _poly_bounds(points: list[tuple[float, float]]) -> tuple[float, float, float, float]:
    xs, zs = [point[0] for point in points], [point[1] for point in points]
    return min(xs), min(zs), max(xs), max(zs)


def _inside_polygon(x: float, z: float, points: list[tuple[float, float]]) -> bool:
    polygon = points[:-1] if len(points) > 1 and points[0] == points[-1] else points
    inside = False
    for index, point in enumerate(polygon):
        previous = polygon[index - 1]
        if ((point[1] > z) != (previous[1] > z)) and x < (previous[0] - point[0]) * (z - point[1]) / (previous[1] - point[1]) + point[0]:
            inside = not inside
    return inside


def _seat_count(item: SceneObject) -> int:
    layout = item.seating_layout
    if layout is None or not layout.rows or not layout.seats_per_row:
        return 0
    skipped = {math.floor(aisle * layout.seats_per_row / (layout.aisle_count + 1)) - 1 for aisle in range(1, layout.aisle_count + 1)} if layout.aisle_count else set()
    footprint = [(point.x, point.z) for point in item.footprint]
    count = 0
    for row in range(layout.rows):
        for column in range(layout.seats_per_row):
            if column in skipped:
                continue
            if layout.pattern in {"bowl", "amphitheatre"} or item.shape == "stadium_bowl":
                count += 1
                continue
            x = -layout.seats_per_row * layout.seat_spacing_m / 2 + (column + 0.5) * layout.seat_spacing_m
            z = -layout.rows * layout.row_spacing_m / 2 + (row + 0.5) * layout.row_spacing_m
            if item.shape == "polygon" and not _inside_polygon(x, z, footprint):
                continue
            count += 1
    return count


def _blueprint_objects(
    scene_id: UUID, geometry: GeometryDocument, request: SceneGenerationRequest,
    width_m: float, length_m: float,
) -> tuple[list[SceneObject], tuple[float, float], bool, bool, list[str]]:
    all_points = [(point.x, point.z) for element in geometry.elements for point in element.coordinates]
    if not all_points:
        raise SceneGenerationError("The selected confirmed blueprint revision has no geometry elements.")
    min_x, min_z, max_x, max_z = _poly_bounds(all_points)
    center_x, center_z = (min_x + max_x) / 2, (min_z + max_z) / 2
    reliability = _reliability(geometry)
    objects: list[SceneObject] = []
    has_stage = False
    has_seating = False
    warnings: list[str] = []

    for element in geometry.elements:
        source = SceneSourceReferences(
            blueprintRevisionId=geometry.revision_id,
            blueprintElementId=element.id,
            blueprintAssetId=element.source_asset_id,
            blueprintPage=element.source_page,
        )
        points = [(point.x - center_x, point.z - center_z) for point in element.coordinates]
        element_reliability = reliability
        if element.kind == "playing_field":
            x0, z0, x1, z1 = _poly_bounds(points)
            sx, sz = max(0.5, x1 - x0), max(0.5, z1 - z0)
            local_points = [(x - (x0 + x1) / 2, z - (z0 + z1) / 2) for x, z in points]
            objects.append(_object(scene_id, f"blueprint:{element.id}:playing-field", "venue_field", element.label,
                ((x0 + x1) / 2, 0.04, (z0 + z1) / 2), (sx, 0.12, sz),
                provenance="confirmed_blueprint", reliability=element_reliability, source=source,
                shape="polygon" if element.geometry == "Polygon" and len(points) >= 4 else "ellipse",
                footprint=local_points if element.geometry == "Polygon" and len(points) >= 4 else None))
        elif element.kind == "stadium_boundary":
            objects.append(_object(scene_id, f"blueprint:{element.id}:stadium-boundary", "boundary", element.label,
                (0, 0.08, 0), (max(element.measurements.length_meters or 0.5, 0.5), 0.16, 0.16),
                provenance="confirmed_blueprint", reliability=element_reliability, source=source, shape="line", footprint=points))
        elif element.kind in {"seating_bowl", "seating_level"}:
            x0, z0, x1, z1 = _poly_bounds(points)
            objects.append(_object(scene_id, f"blueprint:{element.id}:stadium-seating", "seating_region", element.label,
                ((x0 + x1) / 2, 0.15, (z0 + z1) / 2), (max(1, x1 - x0), 0.3, max(1, z1 - z0)),
                provenance="confirmed_blueprint", reliability=element_reliability, source=source,
                shape="stadium_bowl", seating=request.seating.model_copy(update={"pattern": "bowl"})))
        elif element.kind in {"sector", "aisle", "entrance"}:
            objects.append(_object(scene_id, f"blueprint:{element.id}:stadium-detail", "boundary", element.label,
                (0, 0.08, 0), (max(element.measurements.length_meters or 0.5, 0.5), 0.16, 0.16),
                provenance="confirmed_blueprint", reliability=element_reliability, source=source, shape="line", footprint=points))
        elif element.kind == "wall":
            for index, (first, second) in enumerate(zip(points, points[1:])):
                dx, dz = second[0] - first[0], second[1] - first[1]
                segment = math.hypot(dx, dz)
                if segment < 0.05:
                    continue
                angle = math.atan2(-dz, dx)
                objects.append(_object(
                    scene_id, f"blueprint:{element.id}:wall:{index}", "wall", element.label,
                    ((first[0] + second[0]) / 2, request.structure_height_m / 2, (first[1] + second[1]) / 2),
                    (segment, request.structure_height_m, 0.2), provenance="confirmed_blueprint", reliability=element_reliability,
                    source=source, rotation_y=angle,
                ))
            if request.structure_height_provenance == "assumed":
                warnings.append(f"Height of confirmed wall '{element.label}' is an explicit {request.structure_height_m:g} m assumption.")
        elif element.kind == "boundary":
            objects.append(_object(scene_id, f"blueprint:{element.id}", "boundary", element.label,
                (0, 0.08, 0), (max(element.measurements.length_meters or 0.5, 0.5), 0.16, 0.16),
                provenance="confirmed_blueprint", reliability=element_reliability, source=source, shape="line", footprint=points))
        elif element.kind == "pillar":
            x0, z0, x1, z1 = _poly_bounds(points)
            sx, sz = max(0.25, x1 - x0), max(0.25, z1 - z0)
            if element.geometry == "LineString":
                sx = sz = 0.4
            objects.append(_object(scene_id, f"blueprint:{element.id}", "pillar", element.label,
                ((x0 + x1) / 2, request.structure_height_m / 2, (z0 + z1) / 2), (sx, request.structure_height_m, sz),
                provenance="confirmed_blueprint", reliability=element_reliability, source=source))
            if request.structure_height_provenance == "assumed":
                warnings.append(f"Height of confirmed pillar '{element.label}' is an explicit {request.structure_height_m:g} m assumption.")
        elif element.kind in {"stage", "seating_area"}:
            x0, z0, x1, z1 = _poly_bounds(points)
            sx, sz = max(0.5, x1 - x0), max(0.5, z1 - z0)
            local_points = [(x - (x0 + x1) / 2, z - (z0 + z1) / 2) for x, z in points]
            if element.kind == "stage":
                has_stage = True
                objects.append(_object(scene_id, f"blueprint:{element.id}", "stage", element.label,
                    ((x0 + x1) / 2, request.stage.height_m / 2, (z0 + z1) / 2), (sx, request.stage.height_m, sz),
                    provenance="confirmed_blueprint", reliability=element_reliability, source=source,
                    shape="polygon" if element.geometry == "Polygon" else "box", footprint=local_points if element.geometry == "Polygon" else None))
                if request.stage.provenance == "assumed":
                    warnings.append(f"Elevation of confirmed stage '{element.label}' is an explicit {request.stage.height_m:g} m assumption.")
            else:
                has_seating = has_seating or bool(request.seating.rows)
                objects.append(_object(scene_id, f"blueprint:{element.id}", "seating_region", element.label,
                    ((x0 + x1) / 2, 0.04, (z0 + z1) / 2), (sx, 0.08, sz),
                    provenance="confirmed_blueprint", reliability=element_reliability, source=source,
                    shape="polygon" if element.geometry == "Polygon" else "seating_grid", footprint=local_points if element.geometry == "Polygon" else None,
                    seating=request.seating))
        elif element.kind == "opening":
            x0, z0, x1, z1 = _poly_bounds(points)
            width = max(0.6, x1 - x0, z1 - z0)
            objects.append(_object(scene_id, f"blueprint:{element.id}", "opening", element.label,
                ((x0 + x1) / 2, request.structure_height_m / 2, (z0 + z1) / 2), (width, request.structure_height_m, 0.1),
                provenance="confirmed_blueprint", reliability=element_reliability, source=source))
            warnings.append(f"Opening '{element.label}' is represented as a review marker; wall cutting is not inferred.")

    return objects, (center_x, center_z), has_stage, has_seating, warnings


def _stadium_objects(
    scene_id: UUID, geometry: GeometryDocument, request: SceneGenerationRequest,
    center: tuple[float, float], config: StadiumReconstructionInput,
) -> tuple[list[SceneObject], list[str]]:
    """Build a configurable tiered bowl around user-confirmed horizontal field evidence."""
    elements = {item.id: item for item in geometry.elements}
    field = elements.get(config.playing_field_element_id)
    if field is None or field.kind not in {"playing_field", "boundary"} or len(field.coordinates) < 3:
        raise SceneGenerationError("Choose a confirmed playing-field polygon with at least three points for stadium reconstruction.")
    outer = elements.get(config.outer_boundary_element_id) if config.outer_boundary_element_id else None
    if config.outer_boundary_element_id and (outer is None or outer.kind not in {"stadium_boundary", "boundary"}):
        raise SceneGenerationError("The selected outer stadium boundary is not part of this confirmed geometry revision.")

    source = SceneSourceReferences(blueprintRevisionId=geometry.revision_id, blueprintElementId=field.id,
        blueprintAssetId=field.source_asset_id, blueprintPage=field.source_page)
    field_points = [(point.x - center[0], point.z - center[1]) for point in field.coordinates]
    min_x, min_z, max_x, max_z = _poly_bounds(field_points)
    field_width, field_length = max_x - min_x, max_z - min_z
    if config.outer_width_m <= field_width or config.outer_length_m <= field_length:
        raise SceneGenerationError("Estimated outer stadium dimensions must exceed the confirmed playing-field dimensions.")
    if config.bowl_depth_m * 2 > min(config.outer_width_m - field_width, config.outer_length_m - field_length) + 1e-6:
        raise SceneGenerationError("Bowl depth must fit between the confirmed playing field and estimated outer stadium dimensions.")
    field_center = ((min_x + max_x) / 2, (min_z + max_z) / 2)
    local_field = [(x - field_center[0], z - field_center[1]) for x, z in field_points]
    field_object = _object(scene_id, f"stadium:confirmed-playing-field:{field.id}", "venue_field", field.label,
        (field_center[0], 0.04, field_center[1]), (field_width, 0.12, field_length),
        provenance="confirmed_blueprint", reliability=_reliability(geometry), source=source,
        shape="polygon", footprint=local_field)
    objects = [field_object]

    outer_source = SceneSourceReferences(blueprintRevisionId=geometry.revision_id,
        blueprintElementId=outer.id if outer else field.id,
        blueprintAssetId=outer.source_asset_id if outer else field.source_asset_id,
        blueprintPage=outer.source_page if outer else field.source_page)
    rx_inner, rz_inner = field_width / 2, field_length / 2
    rx_outer, rz_outer = config.outer_width_m / 2, config.outer_length_m / 2
    # Outer envelope is user-adjustable project planning input. Vertical wall height is explicit assumption.
    ellipse_points = [(rx_outer * math.cos(i * 2 * math.pi / 64), rz_outer * math.sin(i * 2 * math.pi / 64)) for i in range(65)]
    objects.append(_object(scene_id, "stadium:outer-envelope", "boundary", "Approximate stadium outer envelope (horizontal; review)",
        (field_center[0], 0.08, field_center[1]), (config.outer_width_m, 0.16, config.outer_length_m),
        provenance="project_dimensions", reliability="user_provided_unverified", source=outer_source, shape="line", footprint=ellipse_points))
    for index in range(64):
        a0, a1 = index * 2 * math.pi / 64, (index + 1) * 2 * math.pi / 64
        x0, z0 = rx_outer * math.cos(a0), rz_outer * math.sin(a0)
        x1, z1 = rx_outer * math.cos(a1), rz_outer * math.sin(a1)
        segment = math.hypot(x1 - x0, z1 - z0)
        objects.append(_object(scene_id, f"stadium:outer-wall:{index + 1}", "wall", "Assumed outer stadium wall (height not measured)",
            (field_center[0] + (x0 + x1) / 2, request.structure_height_m / 2, field_center[1] + (z0 + z1) / 2),
            (segment, request.structure_height_m, 0.35), provenance="assumed", reliability="assumed_or_estimated", source=outer_source,
            rotation_y=math.atan2(-(z1 - z0), x1 - x0)))

    base, remainder = divmod(request.seating.rows, config.tier_count)
    tier_rows = [base + (1 if index < remainder else 0) for index in range(config.tier_count)]
    for tier_index, rows in enumerate(tier_rows):
        progress = (tier_index + 1) / config.tier_count
        tier_rx = rx_inner + config.bowl_depth_m * progress
        tier_rz = rz_inner + config.bowl_depth_m * progress
        inner_progress = tier_index / config.tier_count
        tier_rx_inner = rx_inner + config.bowl_depth_m * inner_progress
        tier_rz_inner = rz_inner + config.bowl_depth_m * inner_progress
        tier_layout = request.seating.model_copy(update={
            "rows": max(rows, 0), "pattern": "bowl",
            "inner_width_m": max(0.1, tier_rx_inner * 2), "inner_length_m": max(0.1, tier_rz_inner * 2),
        })
        tier_source = SceneSourceReferences(blueprintRevisionId=geometry.revision_id,
            blueprintElementId=field.id, blueprintAssetId=field.source_asset_id, blueprintPage=field.source_page)
        if rows:
            objects.append(_object(scene_id, f"stadium:tier:{tier_index + 1}", "seating_region", f"Assumed seating tier {tier_index + 1}",
                (field_center[0], (tier_index + 1) * config.tier_height_m, field_center[1]),
                (tier_rx * 2, 0.32, tier_rz * 2), provenance="assumed", reliability="assumed_or_estimated",
                source=tier_source, shape="stadium_bowl", seating=tier_layout))
        # Render stepped annular terrace surfaces as actual extruded polygon meshes.
        for wedge in range(32):
            a0, a1 = wedge * 2 * math.pi / 32, (wedge + 1) * 2 * math.pi / 32
            footprint = [
                (tier_rx_inner * math.cos(a0), tier_rz_inner * math.sin(a0)),
                (tier_rx_inner * math.cos(a1), tier_rz_inner * math.sin(a1)),
                (tier_rx * math.cos(a1), tier_rz * math.sin(a1)),
                (tier_rx * math.cos(a0), tier_rz * math.sin(a0)),
            ]
            objects.append(_object(scene_id, f"stadium:terrace:{tier_index + 1}:{wedge + 1}", "audience_zone",
                f"Assumed stepped seating terrace tier {tier_index + 1}",
                (field_center[0], (tier_index + 1) * config.tier_height_m, field_center[1]),
                (tier_rx * 2, 0.24, tier_rz * 2), provenance="assumed", reliability="assumed_or_estimated",
                source=tier_source, shape="polygon", footprint=footprint))

    # Sector lines are evenly spaced procedural aisle guides, not detected exits.
    for index in range(config.sector_count):
        angle = 2 * math.pi * index / config.sector_count
        first = (field_center[0] + rx_inner * math.cos(angle), field_center[1] + rz_inner * math.sin(angle))
        last = (field_center[0] + rx_outer * math.cos(angle), field_center[1] + rz_outer * math.sin(angle))
        local_line = [(first[0] - field_center[0], first[1] - field_center[1]), (last[0] - field_center[0], last[1] - field_center[1])]
        objects.append(_object(scene_id, f"stadium:sector:{index + 1}", "boundary", f"Assumed radial aisle / sector divider {index + 1}",
            (field_center[0], 0.10, field_center[1]), (config.bowl_depth_m, 0.16, 0.16),
            provenance="assumed", reliability="assumed_or_estimated", source=outer_source, shape="line", footprint=local_line))

    if config.roof_canopy:
        roof_height = max(12.0, config.tier_count * config.tier_height_m + 8)
        objects.append(_object(scene_id, "stadium:roof-canopy", "roof", "Assumed elliptical roof canopy", (field_center[0], roof_height, field_center[1]),
            (config.outer_width_m * 1.06, 0.25, config.outer_length_m * 1.06), provenance="assumed", reliability="assumed_or_estimated", source=outer_source, shape="ellipse"))
    if config.floodlight_towers:
        tower_height = max(18.0, config.tier_count * config.tier_height_m + 14)
        for index, (sx, sz) in enumerate(((-1, -1), (-1, 1), (1, -1), (1, 1))):
            objects.append(_object(scene_id, f"stadium:floodlight-tower:{index + 1}", "pillar", f"Assumed floodlight tower {index + 1} (height not measured)",
                (field_center[0] + sx * rx_outer * 0.96, tower_height / 2, field_center[1] + sz * rz_outer * 0.96),
                (1.2, tower_height, 1.2), provenance="assumed", reliability="assumed_or_estimated", source=outer_source))
    assumptions = [
        "Only the playing-field outline is taken from confirmed blueprint geometry; seating tiers, sector guides, and outer envelope are procedural planning assumptions.",
        f"Tier elevations use an assumed {config.tier_height_m:g} m step; no vertical measurement was extracted from the schematic.",
        "The blueprint calibration and project dimensions remain user-provided and unverified; no surveyed stadium measurements are claimed.",
    ]
    if outer is None:
        assumptions.append("No confirmed outer stadium contour was selected; the elliptical envelope uses the editable estimated width and length.")
    else:
        assumptions.append("A confirmed outer contour is retained as provenance; its editable scene envelope is still scaled from user-provided dimensions.")
    return objects, assumptions


def generate_scene(
    project: ProjectResponse,
    request: SceneGenerationRequest,
    *,
    geometry: GeometryDocument | None = None,
    architecture_review: ArchitecturalReviewRevision | None = None,
) -> VenueScene:
    """Build deterministic low-poly primitives while retaining input provenance."""
    if request.mode == "confirmed_blueprint":
        if geometry is None or geometry.project_id != UUID(project.project_id):
            raise SceneGenerationError("The selected confirmed blueprint geometry does not belong to this project.")
        if geometry.revision_id != request.geometry_revision_id:
            raise SceneGenerationError("The selected confirmed blueprint revision is not the requested revision.")
    if architecture_review is not None:
        if architecture_review.project_id != UUID(project.project_id) or request.photograph_analysis_job_id != architecture_review.job_id:
            raise SceneGenerationError("The selected architectural review does not match this project's photograph analysis.")
        profile = architecture_review.profile
        request = request.model_copy(update={
            "stage": SceneStageInput(widthM=profile.stage_width_m, depthM=profile.stage_depth_m, heightM=profile.stage_height_m,
                positionXM=profile.stage_x_m, positionZM=profile.stage_z_m, provenance="user_provided_unverified"),
            "seating": SceneSeatingLayout(rows=profile.seating_rows, seatsPerRow=profile.seats_per_row, aisleCount=profile.aisle_count,
                rowSpacingM=profile.row_spacing_m, seatSpacingM=profile.seat_spacing_m, rowRiseM=profile.row_rise_m, pattern="rectangular"),
        })
    if request.stadium is not None:
        if request.mode != "confirmed_blueprint" or geometry is None:
            raise SceneGenerationError("Stadium reconstruction requires a confirmed blueprint geometry revision.")
        if project.type.value not in {"cricket-stadium", "stadium", "arena", "indoor-sports-arena"}:
            raise SceneGenerationError("Stadium reconstruction is available only for stadium and arena venue categories.")

    factor = _unit_factor(project.dimensions.unit.value)
    width_m, length_m = project.dimensions.width * factor, project.dimensions.length * factor
    scene_width_m, scene_length_m = width_m, length_m
    scene_source_unit = project.dimensions.unit.value
    scene_measurement_reliability = "user_provided_unverified"
    if request.stadium is not None:
        # A stadium envelope may be expanded from the confirmed inner field by the
        # user's configured bowl depth. These are scene-local planning estimates;
        # project metadata and the original source geometry remain untouched.
        scene_width_m = request.stadium.outer_width_m
        scene_length_m = request.stadium.outer_length_m
        scene_source_unit = "m"
    if width_m > 10_000 or length_m > 10_000 or width_m < 1 or length_m < 1:
        raise SceneGenerationError("Venue dimensions must be between 1 m and 10,000 m after unit conversion.")
    if request.stage.width_m > width_m or request.stage.depth_m > length_m:
        raise SceneGenerationError("The proposed stage must fit inside the user-provided venue dimensions.")
    if request.seating.rows and request.seating.rows * request.seating.row_spacing_m > length_m * 1.2:
        raise SceneGenerationError("The proposed seating rows exceed the venue length; reduce the row count or spacing.")
    if request.seating.seats_per_row * request.seating.seat_spacing_m > width_m * 1.2:
        raise SceneGenerationError("The proposed seats per row exceed the venue width; reduce the count or spacing.")

    request_fingerprint = json.dumps(request.model_dump(mode="json", by_alias=True), sort_keys=True, separators=(",", ":"))
    fingerprint = hashlib.sha256((project.project_id + request_fingerprint).encode()).hexdigest()
    scene_id = uuid5(_SCENE_NS, fingerprint)
    now = datetime.now(UTC)
    reliability = "user_provided_unverified"
    venue_dimensions = SceneVenueDimensions(
        lengthM=scene_length_m, widthM=scene_width_m,
        ceilingHeightM=(project.indoor_measurements.ceiling_height * factor if project.indoor_measurements and project.indoor_measurements.ceiling_height else None),
        sourceUnit=scene_source_unit, measurementReliability=scene_measurement_reliability,
    )
    assumptions: list[str] = []
    warnings = ["Procedural planning geometry is approximate and is not a survey, engineering, or safety assessment."]
    if project.expected_visitors:
        warnings.append(f"Expected visitors ({project.expected_visitors:,}) are project metadata; generated seat count is computed separately.")
    if request.structure_height_provenance == "assumed":
        assumptions.append(f"Unverified structures use an assumed height of {request.structure_height_m:g} m; edit it or enter measured values before relying on geometry.")
    if request.stage.provenance == "assumed":
        assumptions.append("Stage size and/or position are procedural starting assumptions, not measured plan geometry.")
    if request.photograph_annotation_ids:
        warnings.append("Reviewed photograph annotations are retained as provenance only. Photo pixels do not establish metric positions or dimensions.")
    if architecture_review:
        assumptions.append("Stage, seating, balcony, ceiling and material settings were explicitly reviewed by the user against source photographs. Photographs were not used to infer metric dimensions.")
        assumptions.append("Any scene elevations and floor rise remain explicit approximate settings unless independently measured by the user.")

    objects: list[SceneObject] = []
    geometry_center = (0.0, 0.0)
    has_stage = False
    has_seating = False
    source_blueprint_id = geometry.revision_id if geometry else None
    if geometry is not None:
        structural, geometry_center, has_stage, has_seating, geometry_warnings = _blueprint_objects(scene_id, geometry, request, width_m, length_m)
        if request.stadium is not None:
            source_ids = {request.stadium.playing_field_element_id, request.stadium.outer_boundary_element_id}
            structural = [item for item in structural if item.source_references.blueprint_element_id not in source_ids]
            stadium_objects, stadium_assumptions = _stadium_objects(scene_id, geometry, request, geometry_center, request.stadium)
            structural.extend(stadium_objects)
            assumptions.extend(stadium_assumptions)
            has_stage = any(item.kind == "stage" for item in structural)
            has_seating = True
        objects.extend(structural)
        warnings.extend(geometry_warnings)
        if not structural:
            raise SceneGenerationError("The confirmed revision has no supported wall, pillar, boundary, opening, stage, or seating elements.")
        if max(point.x for element in geometry.elements for point in element.coordinates) - min(point.x for element in geometry.elements for point in element.coordinates) > width_m * 2:
            warnings.append("Confirmed plan geometry extends beyond twice the supplied venue width; verify calibration and dimensions.")

    ground_footprint = None
    location_polygons: list[list[tuple[float,float]]] = []
    ground_shape = "box"
    if geometry is None and project.location_source is not None:
        source_points = project.location_source.boundary_coordinates_m
        source_polygons=project.location_source.boundary_polygons_m or [source_points]
        all_source_points=[point for ring in source_polygons for point in ring]
        center_x = (min(point[0] for point in all_source_points) + max(point[0] for point in all_source_points)) / 2
        center_z = (min(point[1] for point in all_source_points) + max(point[1] for point in all_source_points)) / 2
        source_width = max(point[0] for point in all_source_points) - min(point[0] for point in all_source_points)
        source_length = max(point[1] for point in all_source_points) - min(point[1] for point in all_source_points)
        location_polygons=[[((point[0] - center_x) * scene_width_m / max(source_width, 0.01), (point[1] - center_z) * scene_length_m / max(source_length, 0.01)) for point in ring] for ring in source_polygons]
        ground_footprint = location_polygons[0]
        ground_shape = "polygon"
    ground = _object(scene_id, "ground", "ground", "Venue ground footprint", (0, -0.05, 0), (scene_width_m, 0.1, scene_length_m),
        provenance="project_dimensions", reliability=reliability, shape=ground_shape, footprint=ground_footprint)
    objects.append(ground)
    if ground_footprint:
        for index, ring in enumerate(location_polygons[1:],start=2):
            objects.append(_object(scene_id,f"location:ground-part:{index}","ground",f"Additional mapped venue polygon {index} · approximate",(0,-0.045,0),(scene_width_m,0.1,scene_length_m),shape="polygon",footprint=ring,provenance="project_dimensions",reliability="user_provided_unverified"))
        label="User-drawn venue outline · unverified" if project.location_source.provider=="user_drawn" else "OpenStreetMap venue outline · approximate, user reviewed"
        boundary = _object(scene_id, "location:open-map-boundary", "boundary", label, (0, 0.08, 0), (scene_width_m, 0.16, scene_length_m), shape="line", footprint=ground_footprint, provenance="project_dimensions", reliability="user_provided_unverified")
        objects.append(boundary)
        assumptions.append("Horizontal outline originates from a user-reviewed geographic footprint. Its accuracy and completeness are not surveyed; corrected length/width inputs rescale the outline.")
    venue_type = project.type.value
    is_stadium = venue_type in {"cricket-stadium", "stadium", "arena", "indoor-sports-arena"}
    is_indoor = venue_type in {"theatre", "auditorium", "concert-hall", "club-nightclub", "banquet-hall", "convention-centre", "exhibition-hall", "indoor-sports-arena", "community-hall", "conference-hall", "arena", "national-indoor-arenas"}

    if geometry is None and is_indoor:
        height = request.structure_height_m
        walls = [(0, -length_m / 2, width_m, 0), (width_m / 2, 0, length_m, math.pi / 2),
                 (0, length_m / 2, width_m, math.pi), (-width_m / 2, 0, length_m, -math.pi / 2)]
        for index, (x, z, segment_length, angle) in enumerate(walls):
            objects.append(_object(scene_id, f"dimension-wall:{index}", "wall", f"Approximate perimeter wall {index + 1}",
                (x, height / 2, z), (segment_length, height, 0.2), provenance="assumed",
                reliability="assumed_or_estimated", rotation_y=angle, visible=False))
        ceiling_shape = architecture_review.profile.ceiling_shape if architecture_review else "flat"
        if ceiling_shape != "none":
            if ceiling_shape == "vaulted":
                for index, sign in enumerate((-1, 1)):
                    objects.append(_object(scene_id, f"dimension-roof-vault:{index}", "roof", "User-reviewed approximate vaulted ceiling segment", (0, height + request.structure_height_m * 0.08, sign * length_m * 0.24),
                        (width_m, 0.15, length_m * 0.55), provenance="manual" if architecture_review else "assumed", reliability="photo_annotation" if architecture_review else "assumed_or_estimated", rotation_y=0.32 * sign, visible=False))
            else:
                objects.append(_object(scene_id, "dimension-roof", "roof", "User-reviewed approximate ceiling plane" if architecture_review else "Approximate ceiling plane", (0, height, 0),
                    (width_m, 0.15, length_m), provenance="manual" if architecture_review else "assumed", reliability="photo_annotation" if architecture_review else "assumed_or_estimated", visible=False))
        assumptions.append("Perimeter walls and a ceiling plane are procedural enclosure assumptions because no confirmed plan walls were selected. Indoor scenes open in a cutaway view with enclosure objects hidden; use the Studio visibility controls to show them.")
        if request.support_pillar_count:
            columns = math.ceil(math.sqrt(request.support_pillar_count))
            rows = math.ceil(request.support_pillar_count / columns)
            for index in range(request.support_pillar_count):
                column, row = index % columns, index // columns
                x = -width_m * 0.32 + (column / max(columns - 1, 1)) * width_m * 0.64
                z = -length_m * 0.32 + (row / max(rows - 1, 1)) * length_m * 0.64
                objects.append(_object(scene_id, f"assumed-support-pillar:{index}", "pillar", f"Assumed support pillar {index + 1}",
                    (x, height / 2, z), (0.35, height, 0.35), provenance="assumed", reliability="assumed_or_estimated", visible=False))
            assumptions.append(f"{request.support_pillar_count} support pillars were added at user-selected approximate positions; their presence and locations are not photo-detected or measured.")

    if geometry is None and venue_type == "hybrid":
        height = request.structure_height_m
        for index, x in enumerate((-width_m / 2, width_m / 2)):
            objects.append(_object(scene_id, f"hybrid-side:{index}", "wall", f"Assumed hybrid side enclosure {index + 1}",
                (x, height / 2, 0), (0.2, height, length_m * 0.72), provenance="assumed", reliability="assumed_or_estimated"))
        objects.append(_object(scene_id, "hybrid-canopy", "roof", "Assumed partial hybrid canopy", (0, height, -length_m * 0.18),
            (width_m * 0.55, 0.15, length_m * 0.44), provenance="assumed", reliability="assumed_or_estimated"))
        assumptions.append("Hybrid side enclosures and partial canopy are illustrative assumptions; user-provided photos did not supply metric structural positions.")

    if geometry is None and (is_stadium or venue_type == "racecourse"):
        field_x, field_z = width_m * 0.55, length_m * 0.55
        field_label = "Approximate racecourse loop (assumed)" if venue_type == "racecourse" else "Approximate oval playing field (assumed)"
        objects.append(_object(scene_id, "assumed-field", "venue_field", field_label, (0, 0.03, 0),
            (field_x, 0.06, field_z), provenance="assumed", reliability="assumed_or_estimated", shape="ellipse"))
        assumptions.append("Oval field/track proportions and boundary are illustrative procedural assumptions; venue type and project dimensions do not verify a real field.")

    if not has_stage:
        stage_z = request.stage.position_z_m
        if stage_z is None:
            stage_z = -length_m / 2 + request.stage.depth_m / 2 + 0.5
        if abs(request.stage.position_x_m) + request.stage.width_m / 2 > width_m / 2 or abs(stage_z) + request.stage.depth_m / 2 > length_m / 2:
            raise SceneGenerationError("The proposed stage position lies outside the venue bounds.")
        # Stage input provenance describes whether values were assumed or supplied
        # by the user. SceneObject.provenance describes the geometry source, so
        # keep those concepts separate and record measurement confidence below.
        stage_provenance = "assumed" if request.stage.provenance == "assumed" else "manual"
        stage_object = _object(scene_id, "procedural-stage", "stage", "User-reviewed stage configuration" if architecture_review else "Procedural event stage", (request.stage.position_x_m, request.stage.height_m / 2, stage_z),
            (request.stage.width_m, request.stage.height_m, request.stage.depth_m), provenance=stage_provenance,
            reliability="photo_annotation" if architecture_review else "assumed_or_estimated" if request.stage.provenance == "assumed" else "user_provided_unverified", rotation_y=request.stage.rotation_y_radians,
            shape="ellipse" if architecture_review and architecture_review.profile.stage_shape == "elliptical" else "box")
        if architecture_review:
            stage_object = stage_object.model_copy(update={"provenance": "photo_reference", "material": SceneMaterial(color=architecture_review.profile.stage_color)})
        objects.append(stage_object)

    if request.seating.rows and not has_seating:
        seating_depth = request.seating.rows * request.seating.row_spacing_m
        seating_width = request.seating.seats_per_row * request.seating.seat_spacing_m
        stage = next(item for item in objects if item.kind == "stage")
        pattern = "amphitheatre" if venue_type == "amphitheatre" else "bowl" if is_stadium and request.include_stadium_tiers else "rectangular"
        seating = request.seating.model_copy(update={"pattern": pattern})
        if pattern == "bowl":
            seat_x, seat_z, seat_width, seat_depth = 0.0, 0.0, width_m * 0.88, length_m * 0.88
        elif pattern == "amphitheatre":
            seat_x, seat_width, seat_depth = 0.0, width_m * 0.84, min(length_m * 0.72, width_m * 0.84)
            seat_z = stage.position.z + stage.dimensions.z / 2 + seat_depth * 0.5 + 0.5
        else:
            seat_width, seat_depth = min(width_m, seating_width), min(length_m, seating_depth)
            seat_z = stage.position.z + stage.dimensions.z / 2 + seat_depth / 2 + 0.5
            if seat_z + seat_depth / 2 > length_m / 2:
                seat_z = length_m / 2 - seat_depth / 2
            seat_x = 0.0
        tier_count = architecture_review.profile.tier_count if architecture_review else 1
        if tier_count > 1:
            remaining_rows = seating.rows
            z_cursor = seat_z - seat_depth / 2
            for tier_index in range(tier_count):
                rows = remaining_rows // (tier_count - tier_index)
                remaining_rows -= rows
                if rows <= 0:
                    continue
                tier_layout = seating.model_copy(update={"rows": rows})
                tier_depth = rows * tier_layout.row_spacing_m
                tier = _object(scene_id, f"reviewed-seating-tier:{tier_index + 1}", "seating_region", f"User-reviewed approximate seating tier {tier_index + 1}",
                    (seat_x, 0.15 + tier_index * 0.65, z_cursor + tier_depth / 2), (seat_width, 0.3, tier_depth),
                    provenance="photo_reference", reliability="photo_annotation", shape="seating_grid", seating=tier_layout)
                objects.append(tier.model_copy(update={"material": SceneMaterial(color=architecture_review.profile.seating_color)}))
                z_cursor += tier_depth
        else:
            seating_object = _object(scene_id, "procedural-seating", "seating_region", "User-reviewed seating arrangement" if architecture_review else "Procedural seating region", (seat_x, 0.15, seat_z),
                (seat_width, 0.3, seat_depth), provenance="photo_reference" if architecture_review else "assumed",
                reliability="photo_annotation" if architecture_review else "assumed_or_estimated", shape="stadium_bowl" if pattern == "bowl" else "seating_grid", seating=seating)
            objects.append(seating_object.model_copy(update={"material": SceneMaterial(color=architecture_review.profile.seating_color)}) if architecture_review else seating_object)
        assumptions.append("Seating row/seat layout is a procedural estimate and does not represent a measured seating plan.")
        if request.seating.row_rise_m > 0:
            assumptions.append(f"Audience rows use an assumed rise of {request.seating.row_rise_m:g} m per row; this elevation was not measured from photographs.")
    if geometry is None and venue_type in {"garden-lawns", "garden"}:
        planter_width = min(width_m * 0.12, 3.0)
        for index, x in enumerate((-width_m / 2 + planter_width / 2, width_m / 2 - planter_width / 2)):
            planter = _object(scene_id, f"assumed-garden-edge:{index}", "audience_zone", f"Illustrative garden edge zone {index + 1}",
                (x, 0.15, 0), (planter_width, 0.3, length_m * 0.8), provenance="assumed", reliability="assumed_or_estimated")
            objects.append(planter.model_copy(update={"material": SceneMaterial(color="#66805a", roughness=0.95)}))
        assumptions.append("Garden edge zones are illustrative color-coded layout regions, not identified trees, planting or surveyed landscaping.")
    elif is_stadium and request.include_stadium_tiers and request.seating.rows and has_seating:
        warnings.append("A separately assumed stadium bowl was not added because confirmed seating geometry is present; edit that region to add a different tier layout.")

    if architecture_review:
        profile = architecture_review.profile
        objects = [item.model_copy(update={"material": SceneMaterial(color=profile.wall_color if item.kind in {"wall", "pillar"} else profile.floor_color)})
            if item.kind in {"wall", "pillar", "ground"} else item for item in objects]
        for index in range(profile.balcony_count):
            balcony_height = min(request.structure_height_m * 0.72, 2.8 + index * 1.8)
            balcony = _object(scene_id, f"reviewed-balcony:{index + 1}", "audience_zone", f"User-reviewed approximate balcony level {index + 1}",
                (0, balcony_height, -length_m * 0.03), (width_m * 0.72, 0.35, length_m * 0.22),
                provenance="photo_reference", reliability="photo_annotation")
            objects.append(balcony.model_copy(update={"material": SceneMaterial(color=profile.seating_color)}))
        if profile.balcony_count:
            assumptions.append("Balcony count and placement are user-reviewed visual approximations; no photograph-derived scale or hidden structure is claimed.")
        refs = SceneSourceReferences(photographAnalysisJobId=architecture_review.job_id,
            photographAnnotationIds=request.photograph_annotation_ids,
            photographArchitectureReviewRevisionId=architecture_review.revision_id)
        objects = [item.model_copy(update={"source_references": refs})
            if item.kind in {"ground", "stage", "seating_region", "wall", "roof", "audience_zone"} else item for item in objects]

    seat_count = sum(_seat_count(obj) for obj in objects)
    if seat_count > 12_000:
        raise SceneGenerationError("Generated scene exceeds the 12,000-seat visualization limit.")
    return VenueScene(
        projectId=project.project_id, sceneId=scene_id, revisionId=uuid5(scene_id, "revision:1"), revision=1,
        sourceMode=request.mode, sourceBlueprintRevisionId=source_blueprint_id,
        sourcePhotographAnalysisJobId=request.photograph_analysis_job_id,
        sourcePhotographAnnotationIds=request.photograph_annotation_ids,
        sourcePhotographArchitectureReviewRevisionId=architecture_review.revision_id if architecture_review else None,
        venueType=project.type.value, venueDimensions=venue_dimensions, expectedVisitors=project.expected_visitors,
        groundGeometry=ground.object_id, objects=objects, generatedSeatCount=seat_count,
        assumptions=assumptions, warnings=list(dict.fromkeys(warnings)), createdAt=now, modifiedAt=now,
    )


def validate_scene_edit(previous: VenueScene, request: object) -> VenueScene:
    """Apply edits while enforcing category locks, object and seat bounds, and source identity."""
    from app.schemas.scene import SceneEditRequest

    if not isinstance(request, SceneEditRequest):
        raise SceneGenerationError("The scene edit request is invalid.")
    if request.expected_revision_id != previous.revision_id:
        raise StaleSceneError("This scene has changed since it was opened. Reload the latest revision before saving.")
    before = {item.object_id: item for item in previous.objects}
    after = {item.object_id: item for item in request.objects}
    if len(after) != len(request.objects):
        raise SceneGenerationError("Scene object IDs must be unique.")
    lock_by_kind = {"stage": request.locks.stage, "seating_region": request.locks.seating,
                    "ground": request.locks.structure, "wall": request.locks.structure, "pillar": request.locks.structure,
                    "boundary": request.locks.structure, "opening": request.locks.structure, "roof": request.locks.structure,
                    "venue_field": request.locks.structure, "audience_zone": request.locks.structure}
    for object_id, old in before.items():
        if lock_by_kind[old.kind] and after.get(object_id) != old:
            raise SceneGenerationError(f"{old.label} is locked. Unlock its category before editing or removing it.")
    for object_id, updated in after.items():
        old = before.get(object_id)
        if old is None:
            if lock_by_kind[updated.kind]:
                raise SceneGenerationError(f"{updated.label} cannot be added while its object category is locked.")
            if updated.provenance != "manual" or updated.measurement_reliability != "manual_generated":
                raise SceneGenerationError("New scene objects must be identified as manually generated with manual provenance.")
        elif old.source_references != updated.source_references:
            raise SceneGenerationError(f"Source provenance for {old.label} cannot be removed or changed during scene editing.")
        elif old.kind != updated.kind and (lock_by_kind[old.kind] or lock_by_kind[updated.kind]):
            raise SceneGenerationError(f"{old.label} cannot change category while a related object category is locked.")
    if len(after) > 2000:
        raise SceneGenerationError("A scene may contain at most 2,000 scene objects.")
    seat_count = sum(_seat_count(obj) for obj in request.objects)
    if seat_count > 12_000:
        raise SceneGenerationError("A scene may contain at most 12,000 instanced seats.")
    now = datetime.now(UTC)
    revised_objects = []
    for item in request.objects:
        old = before.get(item.object_id)
        if old is None:
            revised_objects.append(item)
        elif item.position != old.position or item.rotation != old.rotation or item.dimensions != old.dimensions or item.kind != old.kind:
            revised_objects.append(item.model_copy(update={"provenance": "manual", "measurement_reliability": "manual_generated"}))
        else:
            revised_objects.append(item.model_copy(update={"source_references": old.source_references, "provenance": old.provenance, "measurement_reliability": old.measurement_reliability}))
    updated = previous.model_copy(update={
        "revision_id": uuid5(previous.scene_id, f"revision:{previous.revision + 1}:{request.expected_revision_id}"),
        "revision": previous.revision + 1,
        "objects": revised_objects,
        "locks": request.locks,
        "assumptions": request.assumptions,
        "warnings": request.warnings,
        "generated_seat_count": seat_count,
        "modified_at": now,
    })
    return VenueScene.model_validate(updated.model_dump(mode="python", by_alias=True))

