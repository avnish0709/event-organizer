import logging

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.core.config import get_settings

settings = get_settings()
logger = logging.getLogger(__name__)

api_app = FastAPI(title=settings.app_name, version="0.1.0")
api_app.include_router(api_router, prefix="/api/v1")


@api_app.exception_handler(Exception)
async def handle_unexpected_error(request: Request, error: Exception) -> JSONResponse:
    logger.exception("Unhandled API error for %s %s", request.method, request.url.path, exc_info=error)
    return JSONResponse(
        status_code=500,
        content={"detail": "The API hit an unexpected error. Check the backend traceback and retry after resolving it."},
    )


# Wrap the complete FastAPI app so even unexpected 500 responses receive the
# same explicit CORS headers. Keeping this outside ServerErrorMiddleware avoids
# Chrome reporting a backend traceback as a network/CORS failure.
app = CORSMiddleware(
    api_app,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT"],
    allow_headers=["Accept", "Content-Type", "Idempotency-Key"],
)
