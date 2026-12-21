from fastapi import APIRouter

from app.api.routes.health import router as health_router
from app.api.routes.blueprints import router as blueprints_router
from app.api.routes.projects import router as projects_router
from app.api.routes.photographs import router as photographs_router
from app.api.routes.scenes import router as scenes_router
from app.api.routes.locations import router as locations_router
from app.api.routes.architecture import router as architecture_router

api_router = APIRouter()
api_router.include_router(health_router)
api_router.include_router(projects_router)
api_router.include_router(blueprints_router)
api_router.include_router(photographs_router)
api_router.include_router(scenes_router)
api_router.include_router(locations_router)
api_router.include_router(architecture_router)
