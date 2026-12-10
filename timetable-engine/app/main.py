from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routes import diagnostics, generation, validation

app = FastAPI(
    title="SmartAttend CP-SAT Timetable Engine",
    version="1.0.0",
    description="Google OR-Tools CP-SAT academic scheduling engine for department-wide & year-wise optimization.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(generation.router)
app.include_router(validation.router)
app.include_router(diagnostics.router)


@app.get("/health")
def health():
    return {"status": "ok", "solver": "OR-Tools CP-SAT"}
