"""Measure the local Studio against disposable sample projects, without using any configured library."""

import argparse
import cProfile
import json
import statistics
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from pereplet.paths import Library
from pereplet.projects import Studio


def main(root, count, repeats, profile=False):
    library = root / "works"
    library.mkdir()
    studio = Studio([Library("works", library, str(library))], root / "data")
    for idx in range(count):
        doc = studio.demo("works", pid="sample-" + str(idx))
    ref = ("works", doc["project_id"])
    names = [a["name"] for a in doc["validation"]["assets"] if a["uses"]]
    original = doc["head"]
    doc = studio.update(*ref, doc["revision"], title="Первое изменение", message="Изменить название")
    print(
        json.dumps({"count": count, "media": len(names), "bytes": doc["bytes"], "n": repeats}), flush=True
    )

    def save():
        nonlocal doc
        blocks = doc["blocks"].copy()
        blocks[0], blocks[1] = blocks[1], blocks[0]
        doc = studio.update(*ref, doc["revision"], blocks=blocks, message="Переместить блок")
        assert doc["blocks"] == blocks

    def files():
        with ThreadPoolExecutor(max_workers=3) as pool:
            result = list(pool.map(lambda name: studio.file(*ref, name, revision=doc["revision"]), names))
        assert len(result) == len(names) and all(raw for raw, _ in result)

    def open_screen():
        with ThreadPoolExecutor(max_workers=3) as pool:
            tasks = [pool.submit(fn, *ref) for fn in (studio.get, studio.versions, studio.journal.links)]
            data, versions, links = [f.result() for f in tasks]
        assert data["head"] == versions[0]["sha"] and links == []

    def measure(name, fn):
        values = []
        for _ in range(repeats + 1):
            start = time.perf_counter_ns()
            fn()
            values.append(round((time.perf_counter_ns() - start) / 1e6, 3))
        print(
            json.dumps({"op": name, "ms": values, "median": round(statistics.median(values[1:]), 3)}),
            flush=True,
        )

    measure("library", lambda: studio.projects("works"))
    assert len(studio.projects("works")) == count and not any(
        i.get("error") for i in studio.projects("works")
    )
    measure("project", lambda: studio.get(*ref))
    measure("open_screen", open_screen)
    measure("versions", lambda: studio.versions(*ref))
    measure("version", lambda: studio.get(*ref, original))
    measure("compare", lambda: studio.compare(*ref, original, doc["head"]))
    measure("one_file", lambda: studio.file(*ref, names[0], revision=doc["revision"]))
    measure("media", files)
    measure("activity", studio.journal.jobs)
    measure("reorder", save)
    assert studio.get(*ref)["blocks"] == doc["blocks"]
    if profile:
        profiler = cProfile.Profile()
        profiler.enable()
        studio.projects("works")
        studio.get(*ref)
        studio.file(*ref, names[0], revision=doc["revision"])
        save()
        profiler.disable()
        import pstats

        pstats.Stats(profiler).strip_dirs().sort_stats("tottime").print_stats(16)


if __name__ == "__main__":
    opts = argparse.ArgumentParser()
    opts.add_argument("--projects", type=int, default=6)
    opts.add_argument("--runs", type=int, default=7)
    opts.add_argument("--dir", type=Path)
    opts.add_argument("--profile", action="store_true")
    args = opts.parse_args()
    with tempfile.TemporaryDirectory(dir=args.dir) as tmp:
        main(Path(tmp), args.projects, args.runs, args.profile)
