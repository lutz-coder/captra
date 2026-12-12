"""Connections to the outside: the D1 database, Gemini and Hardcover, with the Python standard library only.

The keys come from environment variables (on GitHub: secrets, see engine/README.md). If one is missing,
the functions return None and the engine computes without that part.
"""

import json
import os
import time
import urllib.error
import urllib.request


USER_AGENT = "Lesestatistik-Rechenwerk/3.20 (privat)"


def _post(url, payload, head, time_value=60):
    # with our own User-Agent: Groq (behind Cloudflare) blocks Python's ("Python-urllib") with 403 / error code 1010
    request = urllib.request.Request(url, data=json.dumps(payload).encode(),
                                     headers={"Content-Type": "application/json", "User-Agent": USER_AGENT, **head}, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=time_value) as answer:
            return json.load(answer)
    except urllib.error.HTTPError as error:   # pass on the service's reason (it ends up in the check report)
        try:
            error.msg = f"{error.msg}: {error.read().decode(errors='replace')[:300]}"
        except Exception:
            pass
        raise


# ============================================================
# D1 (like engine/d1.mjs)
# ============================================================

# The engine's share of the free D1 day limit (like engine/read_budget.mjs): ENGINE_READ_LIMIT rows in this run,
# counted across all steps in the file ENGINE_READS_FILE. Without ENGINE_READ_LIMIT nothing is counted.
READ_LIMIT_MARK = "D1 read limit for the engine reached"


class ReadLimitReached(RuntimeError):
    pass


def _reads_used():
    path = os.environ.get("ENGINE_READS_FILE") or ""
    try:
        return float(open(path).read() or 0) if path and os.path.exists(path) else 0.0
    except (OSError, ValueError):
        return 0.0


def _read_limit():
    try:
        return float(os.environ["ENGINE_READ_LIMIT"])
    except (KeyError, ValueError):
        return None


def _count_reads(rows):
    path = os.environ.get("ENGINE_READS_FILE") or ""
    if path and _read_limit() is not None:
        total = int(_reads_used() + (rows or 0))   # before opening: "w" empties the file
        with open(path, "w") as f:
            f.write(str(total))


def d1_ready():
    return all(os.environ.get(n) for n in ("CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "D1_DATABASE_ID"))


def d1(sql, params=()):
    """One SQL statement. → list of rows (dicts) or None without credentials."""
    if not d1_ready():
        return None
    limit = _read_limit()
    if limit is not None and _reads_used() >= limit:
        raise ReadLimitReached(f"{READ_LIMIT_MARK} ({int(_reads_used())} of {int(limit)} rows in this run)")
    url = (f"https://api.cloudflare.com/client/v4/accounts/{os.environ['CLOUDFLARE_ACCOUNT_ID']}"
           f"/d1/database/{os.environ['D1_DATABASE_ID']}/query")
    for attempt in range(4):
        try:
            answer = _post(url, {"sql": sql, "params": list(params)}, {"Authorization": f"Bearer {os.environ['CLOUDFLARE_API_TOKEN']}"})
            break
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503) or attempt == 3:
                raise
            time.sleep(2 ** attempt)
    if not answer.get("success"):
        raise RuntimeError(f"D1 hat die Anfrage abgelehnt: {answer.get('errors')}")
    result = answer.get("result") or [{}]
    _count_reads((result[0].get("meta") or {}).get("rows_read"))
    return result[0].get("results") or []


# ============================================================
# Gemini (short descriptions and embeddings)
# ============================================================

GEMINI = "https://generativelanguage.googleapis.com/v1beta"
# Google often renames models, so the engine first asks for the list of models, like the app (server/llm.js).
# These names are only used if the list is not available.
TEXT_FALLBACK = ["gemini-2.5-flash-lite", "gemini-2.5-flash"]
EMBEDDING_FALLBACK = ["gemini-embedding-001"]
NOT_TEXT = ["image", "tts", "audio", "live", "embedding", "vision", "thinking-exp", "learnlm", "veo", "imagen"]
PER_CALL = 3   # try at most this many text models in a row
_list = {}


def _version(name):
    import re
    hits = re.search(r"gemini-(\d+(?:\.\d+)?)", name)
    return float(hits.group(1)) if hits else 0.0


def text_models(names):
    """Flash models, newest version first, "lite" after the full model, "preview"/"exp" last (like the app)."""
    clean = {n.replace("models/", "") for n in names}
    clean = [n for n in clean if n.startswith("gemini-") and "flash" in n and not any(w in n for w in NOT_TEXT)]
    rank = lambda n: ("lite" in n) + 2 * any(w in n for w in ("preview", "exp")) + (0.5 if n[-3:].isdigit() else 0)
    return sorted(clean, key=lambda n: (-_version(n), rank(n), n))


def embedding_models(models):
    """Models that can make embeddings, "gemini-embedding" and newest first."""
    import re
    names = [m["name"].replace("models/", "") for m in models if "batchEmbedContents" in (m.get("supportedGenerationMethods") or [])]
    number = lambda n: int((re.search(r"(\d+)$", n) or [0, 0])[1])
    return sorted(names, key=lambda n: (not n.startswith("gemini-embedding"), "preview" in n or "exp" in n, -number(n), n))


def _models():
    """The models for this key (once per run) → (text models, embedding models)"""
    if "text" not in _list:
        try:
            request = urllib.request.Request(f"{GEMINI}/models?pageSize=1000", headers={"x-goog-api-key": os.environ["GEMINI_API_KEY"], "User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=30) as answer:
                models = json.load(answer).get("models") or []
            text = text_models([m["name"] for m in models if "generateContent" in (m.get("supportedGenerationMethods") or [])])
            _list["text"], _list["embedding"] = text or TEXT_FALLBACK, embedding_models(models) or EMBEDDING_FALLBACK
        except Exception:
            _list["text"], _list["embedding"] = TEXT_FALLBACK, EMBEDDING_FALLBACK
    return _list["text"], _list["embedding"]


def gemini_ready():
    return bool(os.environ.get("GEMINI_API_KEY"))


def gemini_text(prompt):
    """Answer as text (first model that works). None without a key."""
    if not gemini_ready():
        return None
    last_one = None
    # for the many short descriptions the fast "lite" models first (timeouts otherwise)
    models = sorted(_models()[0], key=lambda n: "lite" not in n)
    for model in models[:PER_CALL]:
        try:
            answer = _post(f"{GEMINI}/models/{model}:generateContent", {
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"},
            }, {"x-goog-api-key": os.environ["GEMINI_API_KEY"]}, time_value=120)
            parts = answer["candidates"][0]["content"]["parts"]
            return "".join(t.get("text", "") for t in parts)
        except Exception as error:  # limit or model does not exist: next one
            last_one = f"{model}: {error}"
    raise RuntimeError(f"Gemini nicht erreichbar ({last_one})")


def gemini_embeddings(texts, size=256):
    """Embeddings (lists of numbers) for several texts. → (model, [[…], …])"""
    if not gemini_ready():
        return None, None
    last_one = None
    for model in _models()[1][:2]:
        try:
            answer = _post(f"{GEMINI}/models/{model}:batchEmbedContents", {"requests": [
                {"model": f"models/{model}", "content": {"parts": [{"text": t}]}, "taskType": "SEMANTIC_SIMILARITY",
                 "outputDimensionality": size} for t in texts]}, {"x-goog-api-key": os.environ["GEMINI_API_KEY"]}, time_value=120)
            return model, [e["values"] for e in answer["embeddings"]]
        except Exception as error:
            last_one = f"{model}: {error}"
    raise RuntimeError(f"Gemini-Embeddings nicht erreichbar ({last_one})")


# ============================================================
# Hardcover
# ============================================================

def hardcover(query, variables=None):
    token = os.environ.get("HARDCOVER_TOKEN", "").strip()
    if not token:
        return None
    if not token.lower().startswith("bearer "):
        token = f"Bearer {token}"
    answer = _post("https://api.hardcover.app/v1/graphql", {"query": query, "variables": variables or {}},
                    {"authorization": token, "User-Agent": "Lesestatistik/3.17 (privat)"}, time_value=30)
    if answer.get("errors"):
        raise RuntimeError(str(answer["errors"][0].get("message", "Fehler"))[:160])
    return answer.get("data") or {}
