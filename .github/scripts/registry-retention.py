#!/usr/bin/env python3
"""Prunes the Scaleway staging registry namespace by digest.

Per image, keeps the digests of the newest KEEP_COMMITS commit tags (40 lowercase hex, newest by
created_at) and of the newest KEEP_VERSIONS version tags (vX.Y.Z, newest by version). Every other
tag on a kept digest stays too; src-<key> input-hash tags are kept only through the digest they
share with a kept tag. A digest none of whose tags is kept is deleted by deleting its tags with
force, which removes the manifest and every tag on it.

  registry-retention.py [--dry-run]    plan, and delete unless --dry-run
  registry-retention.py --self-test    check the selection on synthetic tag lists, no network

Reads SCW_SECRET_KEY from the environment. Refuses any namespace other than dembrane-staging.
"""
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

NAMESPACE = "dembrane-staging"
REGION = "nl-ams"
API = f"https://api.scaleway.com/registry/v1/regions/{REGION}"
KEEP_COMMITS = 20
KEEP_VERSIONS = 5
COMMIT = re.compile(r"^[0-9a-f]{40}$")
VERSION = re.compile(r"^v(\d+)\.(\d+)\.(\d+)$")


def select(tags):
    """tags: [{id, name, digest, created_at}]. Returns (kept digests, deleted digests)."""
    commits = sorted((t for t in tags if COMMIT.match(t["name"])), key=lambda t: t["created_at"], reverse=True)
    versions = sorted(
        (t for t in tags if VERSION.match(t["name"])),
        key=lambda t: tuple(int(x) for x in VERSION.match(t["name"]).groups()),
        reverse=True,
    )
    keep = {t["digest"] for t in commits[:KEEP_COMMITS]} | {t["digest"] for t in versions[:KEEP_VERSIONS]}
    return keep, {t["digest"] for t in tags} - keep


def check_namespace(name):
    # Before any API call: the only namespace this script may touch.
    if name != NAMESPACE:
        sys.exit(f"refusing namespace {name!r}: only {NAMESPACE!r}")


def call(method, path, key, query=None):
    url = API + path + ("?" + urllib.parse.urlencode(query) if query else "")
    req = urllib.request.Request(url, method=method, headers={"X-Auth-Token": key})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            body = r.read()
    except urllib.error.HTTPError as e:
        sys.exit(f"{method} {path}: HTTP {e.code} {e.read()[:300]!r}")
    return json.loads(body) if body else {}


def pages(path, key, field, query=None):
    page, out = 1, []
    while True:
        got = call("GET", path, key, {**(query or {}), "page": page, "page_size": 100})
        out += got.get(field, [])
        if len(out) >= got.get("total_count", 0) or not got.get(field):
            return out
        page += 1


def main(argv):
    dry = "--dry-run" in argv
    check_namespace(NAMESPACE)
    key = os.environ.get("SCW_SECRET_KEY", "")
    if not key:
        sys.exit("SCW_SECRET_KEY is not set")
    found = [n for n in pages("/namespaces", key, "namespaces", {"name": NAMESPACE}) if n["name"] == NAMESPACE]
    if len(found) != 1:
        sys.exit(f"expected one namespace {NAMESPACE}, found {len(found)}")
    ns = found[0]
    if ns.get("region") != REGION or not ns.get("project_id") or "dembrane-staging" not in ns.get("endpoint", NAMESPACE):
        sys.exit(f"namespace looks wrong: region={ns.get('region')} project={ns.get('project_id')} endpoint={ns.get('endpoint')}")
    print(f"namespace {NAMESPACE} ({ns['id']}), project {ns['project_id']}, region {ns['region']}, {'dry run' if dry else 'deleting'}")
    total = 0
    for image in pages("/images", key, "images", {"namespace_id": ns["id"]}):
        tags = pages(f"/images/{image['id']}/tags", key, "tags")
        keep, drop = select(tags)
        if tags and not keep:
            sys.exit(f"{image['name']}: no commit or version tag to keep; refusing to empty the image")
        doomed = [t for t in tags if t["digest"] in drop]
        print(f"{image['name']}: {len(tags)} tags, keep {len(keep)} digests, delete {len(drop)} digests ({len(doomed)} tags)")
        for d in sorted(drop):
            print("  delete", d, ",".join(sorted(t["name"] for t in tags if t["digest"] == d)))
        if dry:
            continue
        deleted = set()
        for t in doomed:
            if t["digest"] in deleted:
                continue  # force-deleting one tag removed the manifest and its other tags
            call("DELETE", f"/tags/{t['id']}", key, {"force": "true"})
            deleted.add(t["digest"])
            total += 1
    print(f"done, {total} manifests deleted" if not dry else "dry run: nothing deleted")


def self_test():
    def tag(name, digest, n):
        return {"id": f"id-{name}-{n}", "name": name, "digest": digest, "created_at": f"2026-01-01T00:{n // 60:02d}:{n % 60:02d}Z"}

    tags, expect_keep = [], set()
    # 25 commits, oldest first; commits 0..4 are old, 5..24 are the newest 20. Commit 10 reuses
    # commit 9's digest (an unchanged image), and each commit also has an input-hash tag.
    for i in range(25):
        digest = "sha256:c%02d" % (9 if i == 10 else i)
        tags.append(tag("%040x" % (i + 1), digest, i))
        tags.append(tag("src-%024x" % i, digest, i))
        if i >= 5:
            expect_keep.add(digest)
    # Commit 3 shares its digest with version v1.0.0, which is old (7 versions, newest 5 kept).
    tags.append(tag("v1.0.0", "sha256:c03", 30))
    tags.append(tag("v1.0.1", "sha256:v01", 31))
    for i, v in enumerate(["v1.2.0", "v1.10.0", "v1.3.0", "v2.0.0", "v1.9.0"]):
        tags.append(tag(v, "sha256:v%02d" % (10 + i), 40 + i))
    # Kept versions: v2.0.0, v1.10.0, v1.9.0, v1.3.0, v1.2.0. Dropped: v1.0.1, v1.0.0.
    expect_keep |= {"sha256:v10", "sha256:v11", "sha256:v12", "sha256:v13", "sha256:v14"}
    # A tag that is neither a commit nor a version never keeps a digest alone.
    tags.append(tag("latest", "sha256:old-latest", 50))
    keep, drop = select(tags)
    assert keep == expect_keep, (sorted(keep ^ expect_keep))
    assert "sha256:c03" in drop and "sha256:v01" in drop and "sha256:old-latest" in drop, sorted(drop)
    # Shared digest: v1.0.0 and commit 3 share a digest that nothing keeps, so both go.
    assert {t["name"] for t in tags if t["digest"] == "sha256:c03"} >= {"v1.0.0"}
    # A digest shared by a kept and a dropped tag stays: the version tag keeps an old commit's image.
    tags2 = tags + [tag("v1.5.0", "sha256:c00", 60)]
    keep2, drop2 = select(tags2)
    assert "sha256:c00" in keep2 and "sha256:c00" not in drop2
    check_namespace(NAMESPACE)
    for bad in ["dembrane-prod", "dembrane-staging2", "Dembrane-staging", "", "dembrane-eu-prod"]:
        try:
            check_namespace(bad)
        except SystemExit:
            continue
        raise AssertionError(f"accepted {bad!r}")
    print(f"ok: kept {len(keep)} digests, deleted {len(drop)} digests; guard refuses other namespaces")


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        self_test()
    else:
        main(sys.argv[1:])
