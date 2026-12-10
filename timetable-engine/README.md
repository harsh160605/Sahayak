# SmartAttend Intelligent Academic Timetable Engine

Python optimization microservice powered by **FastAPI** and **Google OR-Tools CP-SAT**.

## Structure

- `app/main.py` — FastAPI application entry point
- `app/schemas/` — Pydantic request, domain, validation, and solver response schemas
- `app/services/` — MongoDB/JSON data loader, pre-solve input validator, session expander, timetable builder, result serializer
- `app/solver/` — Modular CP-SAT model, decision variables, 20 hard constraints, weighted soft constraints, optimizer
- `app/routes/` — REST endpoints (`/solve`, `/regenerate`, `/validate`, `/diagnostics`)
- `tests/` — Automated CP-SAT solver & hard-constraint test suite (15+ scenarios)

## Running Locally

```bash
cd timetable-engine
python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload
```

## Running Tests

```bash
cd timetable-engine
python -m pytest -v
```
