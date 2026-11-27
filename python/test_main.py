from uuid import uuid4

from fastapi.testclient import TestClient

from main import app

client = TestClient(app)


def headers(monkeypatch):
    monkeypatch.setenv("SERVICE_KEY", "test-only")
    return {"X-Service-Key": "test-only"}


def test_grading_and_validation(monkeypatch):
    auth = headers(monkeypatch)
    assert client.post("/grade/mcq", json={"correct": 0, "answer": 0, "options": 2}).status_code == 401
    assert client.post("/grade/mcq", headers=auth, json={"correct": 0, "answer": 0, "options": 2}).json() == {"passed": True}
    assert client.post("/grade/mcq", headers=auth, json={"correct": 0, "answer": 2, "options": 2}).status_code == 422
    assert client.post("/grade/rubric", headers=auth, json=[{"awarded": 1, "maximum": 8}]).json() == {"score": 13}


def test_report_and_duplicate_input(monkeypatch):
    auth = headers(monkeypatch)
    course = str(uuid4())
    learners = [
        {"course_id": course, "learner_id": str(uuid4()), "total": 2, "completed": 2, "certified": True, "inactive_days": 8},
        {"course_id": course, "learner_id": str(uuid4()), "total": 2, "completed": 1, "certified": False, "inactive_days": 7},
    ]
    response = client.post("/analytics", headers=auth, json={"learners": learners})
    assert response.json()["cohorts"] == [{"course_id": course, "learners": 2, "completion_rate": 0.5, "certified": 1, "at_risk": 1}]
    assert client.post("/analytics", headers=auth, json={"learners": [learners[0], learners[0]]}).status_code == 422


def test_content_utilities(monkeypatch):
    auth = headers(monkeypatch)
    response = client.post("/content/import", headers=auth, json={"csv_text": "title,body\nIntro,Welcome\n"})
    assert response.json() == {"lessons": [{"title": "Intro", "body": "Welcome"}]}
    assert client.post("/content/import", headers=auth, json={"csv_text": "title,body\nIntro\n"}).status_code == 422
    assert client.post("/content/attachment", headers=auth, json={"name": "tmp/file.txt", "size": 10}).json()["name"] == "file.txt"
    record = {key: str(uuid4()) for key in ("learner_id", "course_id", "certificate_id")}
    record["course_title"] = "Writing"
    assert client.post("/content/certificate", headers=auth, json=record).json()["record"] == record
