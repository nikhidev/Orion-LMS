from statistics import median
from time import perf_counter
from uuid import UUID

from main import CohortInput, analytics

cohort = UUID(int=1)
dataset = CohortInput(learners=[
    {"course_id": cohort, "learner_id": UUID(int=idx + 2), "total": 10,
     "completed": idx % 11, "certified": idx % 11 == 10, "inactive_days": idx % 14}
    for idx in range(1000)
])

runs = []
for _ in range(20):
    start = perf_counter()
    result = analytics(dataset)
    runs.append((perf_counter() - start) * 1000)
assert result["cohorts"][0]["learners"] == 1000
assert result["cohorts"][0]["certified"] == sum(item.certified for item in dataset.learners)
print(f"20 runs over 1,000 synthetic learners: median {median(runs):.2f} ms for aggregation")
