from contextlib import asynccontextmanager

from fastapi import BackgroundTasks, FastAPI
from pipecat.runner.types import SmallWebRTCRunnerArguments
from pipecat.transports.smallwebrtc.request_handler import (
    SmallWebRTCPatchRequest,
    SmallWebRTCRequest,
    SmallWebRTCRequestHandler,
)

from bot import bot
from dashboard import mount_dashboard

handler = SmallWebRTCRequestHandler()


@asynccontextmanager
async def lifespan(app):
    try:
        yield
    finally:
        await handler.close()


app = FastAPI(lifespan=lifespan)


@app.post("/api/offer")
async def offer(request: SmallWebRTCRequest, background_tasks: BackgroundTasks):
    async def start_call(connection):
        args = SmallWebRTCRunnerArguments(
            webrtc_connection=connection, body=request.request_data
        )
        background_tasks.add_task(bot, args)

    return await handler.handle_web_request(request, start_call)


@app.patch("/api/offer")
async def ice_candidate(request: SmallWebRTCPatchRequest):
    await handler.handle_patch_request(request)
    return {"status": "success"}


mount_dashboard(app)
