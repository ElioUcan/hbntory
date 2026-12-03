import os
from pathlib import Path

import requests
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, status
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, ValidationError

load_dotenv()

AI_SERVICE_URL = os.getenv("AI_SERVICE_URL") or "http://127.0.0.1:8001"
STATIC_DIR = Path(__file__).resolve().parent / "static"


class QueryRequest(BaseModel):
    query: str = Field(min_length=1)
    session_id: str | None = Field(default=None, min_length=1)
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class QueryResponse(BaseModel):
    output: str = Field(min_length=1)
    session_id: str | None = Field(default=None, min_length=1)


app = FastAPI(title="HBentory Client Web")
app.mount("/static", StaticFiles(directory=STATIC_DIR, check_dir=False), name="static")


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    """Serve the public client web interface."""
    return FileResponse(STATIC_DIR / "index.html")


@app.post("/api/chat", response_model=QueryResponse)
def chat(payload: QueryRequest) -> QueryResponse:
    """Forward a natural-language query to the AI Query Service."""
    target_url = f"{AI_SERVICE_URL.rstrip('/')}/chat"
    try:
        response = requests.post(
            target_url,
            json=payload.model_dump(exclude_none=True),
            timeout=60,
        )
    except requests.RequestException as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI Query Service unavailable",
        ) from exc

    if response.status_code >= 400:
        detail: object = "AI Query Service error"
        try:
            error_body = response.json()
        except ValueError:
            error_body = None
        if isinstance(error_body, dict) and error_body.get("detail"):
            detail = error_body["detail"]
        raise HTTPException(status_code=response.status_code, detail=detail)

    try:
        data = response.json()
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Invalid response from AI Query Service",
        ) from exc

    try:
        return QueryResponse.model_validate(data)
    except ValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Invalid response from AI Query Service",
        ) from exc
