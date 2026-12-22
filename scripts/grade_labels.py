"""Public evidence labels (GRADING-RUBRIC-v2.md, mapping table).

The DB keeps its eight internal values; every public surface shows one of five labels.
Shared by build-exports-corpus.py and build-gap-section.py. Mirrors CorData.gradePublic
in js/data.js: change both together.
"""

PUBLIC_GRADE = {
    "replicated": "tested many times",
    "meta_analysis": "tested many times",
    "longitudinal": "tested many times",
    "clinical": "tested many times",
    "thin": "tested once",
    "cross_species": "seen in animals",
    "theoretical": "argued, not yet tested",
    "contested": "contested",
}

PUBLIC_GRADE_ORDER = ["tested many times", "tested once", "seen in animals", "argued, not yet tested", "contested"]

PUBLIC_GRADE_MEANING = {
    "tested many times": "consistent results across independent groups or methods, or a meta-analysis of good studies",
    "tested once": "one good study, or one group's results, not yet repeated",
    "seen in animals": "animal evidence only; not yet tested in humans",
    "argued, not yet tested": "a reasoned case with no direct test",
    "contested": "published evidence on both sides; the note says which way the weight leans",
}


def public_grade(v):
    if not v:
        return "ungraded"
    return PUBLIC_GRADE.get(v, str(v).replace("_", " "))
