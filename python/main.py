import csv
import hmac
import io
import os
from collections import defaultdict
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field, model_validator

app = FastAPI(title="Orion Learning Analytics", version="1.0.0")


def service_auth(x_service_key: Annotated[str, Header()] = ""):
    key = os.environ.get("SERVICE_KEY", "")
    if not key or not hmac.compare_digest(key.encode(), x_service_key.encode()):
        raise HTTPException(status_code=401, detail="Service authentication required")


class Learner(BaseModel):
    course_id: UUID
    learner_id: UUID
    total: int = Field(ge=0)
    completed: int = Field(ge=0)
    certified: bool
    inactive_days: int = Field(ge=0)

    @model_validator(mode="after")
    def validate_progress(self):
        if self.completed > self.total:
            raise ValueError("completed cannot exceed total")
        return self


class CohortInput(BaseModel):
    learners: list[Learner] = Field(max_length=1000)


class Question(BaseModel):
    correct: int = Field(ge=0)
    answer: int = Field(ge=0)
    options: int = Field(ge=2, le=20)

    @model_validator(mode="after")
    def validate_options(self):
        if max(self.correct, self.answer) >= self.options:
            raise ValueError("answer must refer to a listed option")
        return self


class RubricScore(BaseModel):
    awarded: int = Field(ge=0)
    maximum: int = Field(gt=0, le=100)

    @model_validator(mode="after")
    def validate_score(self):
        if self.awarded > self.maximum:
            raise ValueError("awarded cannot exceed maximum")
        return self


class ImportRequest(BaseModel):
    csv_text: str = Field(max_length=100_000)


class Attachment(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    size: int = Field(gt=0, le=1_048_576)


class Certificate(BaseModel):
    learner_id: UUID
    course_id: UUID
    certificate_id: UUID
    course_title: str = Field(min_length=1, max_length=160)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/analytics", dependencies=[Depends(service_auth)])
def analytics(batch: CohortInput):
    groups = defaultdict(list)
    seen = set()
    for learner in batch.learners:
        key = (learner.course_id, learner.learner_id)
        if key in seen:
            raise HTTPException(status_code=422, detail="Duplicate learner in course")
        seen.add(key)
        groups[learner.course_id].append(learner)
    cohorts = []
    progress = []
    for course, learners in groups.items():
        finished = 0
        certified = 0
        at_risk = 0
        for learner in learners:
            complete = learner.total > 0 and learner.total == learner.completed
            risk = learner.total > 0 and not complete and learner.inactive_days >= 7
            finished += complete
            certified += learner.certified
            at_risk += risk
            progress.append({"learner_id": learner.learner_id, "course_id": course,
                             "completed": learner.completed, "total": learner.total, "at_risk": risk})
        cohorts.append({"course_id": course, "learners": len(learners), "completion_rate": finished / len(learners),
                        "certified": certified, "at_risk": at_risk})
    return {"cohorts": cohorts, "progress": progress, "rule": "Incomplete and inactive for at least seven days"}


@app.post("/grade/mcq", dependencies=[Depends(service_auth)])
def grade_mcq(item: Question):
    return {"passed": item.correct == item.answer}


@app.post("/grade/rubric", dependencies=[Depends(service_auth)])
def grade_rubric(items: Annotated[list[RubricScore], Field(min_length=1, max_length=20)]):
    awarded = sum(item.awarded for item in items)
    maximum = sum(item.maximum for item in items)
    return {"score": (200 * awarded + maximum) // (2 * maximum)}


@app.post("/content/import", dependencies=[Depends(service_auth)])
def import_csv(item: ImportRequest):
    parser = csv.DictReader(io.StringIO(item.csv_text))
    if parser.fieldnames != ["title", "body"]:
        raise HTTPException(status_code=422, detail="CSV headers must be title,body")
    result = []
    for index, row in enumerate(parser, 2):
        if index > 501 or None in row or not row["title"] or not row["body"]:
            raise HTTPException(status_code=422, detail=f"Invalid or excess CSV row {index}")
        title, body = row["title"].strip(), row["body"].strip()
        if not 0 < len(title) <= 160 or not 0 < len(body) <= 20000:
            raise HTTPException(status_code=422, detail=f"Invalid CSV row {index}")
        result.append({"title": title, "body": body})
    return {"lessons": result}


@app.post("/content/attachment", dependencies=[Depends(service_auth)])
def attachment(item: Attachment):
    clean_name = item.name.replace(chr(92), "/").split("/")[-1].strip()
    if clean_name in {"", ".", ".."} or any(ord(char) < 32 for char in clean_name):
        raise HTTPException(status_code=422, detail="Invalid attachment name")
    return {"name": clean_name, "size": item.size, "download_type": "application/octet-stream"}


@app.post("/content/certificate", dependencies=[Depends(service_auth)])
def certificate(item: Certificate):
    return {"record": item.model_dump(mode="json"), "label": f"Certificate of completion - {item.course_title}"}
