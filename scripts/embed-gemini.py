#!/usr/bin/env python3
"""embed-gemini: stdin json {texts:[...]} -> stdout {vectors:[...], model}.

Auth: registered connection custom.gemini via dynamic_credentials
surrogate query param (same pattern as custom.gemini/bin/client.py);
the real key never appears here or in output. Model
gemini-embedding-001, outputDimensionality 256. Tries
batchEmbedContents first, falls back to sequential embedContent with
a small gap. Errors: stdout {error: ...} secret-free, exit 1.
"""
import json
import re
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import (  # noqa: E402
    DynamicCredentialError,
    read_json_response,
    url_with_surrogate_query_param,
)

PROVIDER = "custom.gemini"
HOST = "generativelanguage.googleapis.com"
BASE = f"https://{HOST}/v1beta"
MODEL = "gemini-embedding-001"
USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


class EmbedError(RuntimeError):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise EmbedError("redirect refused, verify the endpoint")


def call(path, body, timeout=120):
    url = url_with_surrogate_query_param(f"{BASE}{path}", PROVIDER, allowed_hosts=[HOST])
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
        method="POST",
    )
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(req, timeout=timeout) as resp:
            return read_json_response(resp)
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            body = e.read().decode()[:10000]
            detail = body[:300]
            # retryDelay lives deep in the 429 error body; surface it
            # past the truncation so backoff can honor it.
            m = re.search(r'"retryDelay"\s*:\s*"([0-9.]+)s"', body)
            if m:
                detail += f' retryDelay={m.group(1)}s'
        except Exception:
            pass
        raise EmbedError(f"gemini http {e.code}: {detail}") from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise EmbedError(f"gemini request did not complete: {e}") from None


def embed_one(text):
    data = call(
        f"/models/{MODEL}:embedContent",
        {
            "model": f"models/{MODEL}",
            "content": {"parts": [{"text": text}]},
            "outputDimensionality": 256,
        },
    )
    values = (data.get("embedding") or {}).get("values")
    if not values:
        raise EmbedError("embedContent: no embedding.values in response")
    return values


def embed_batch(texts):
    data = call(
        f"/models/{MODEL}:batchEmbedContents",
        {
            "requests": [
                {
                    "model": f"models/{MODEL}",
                    "content": {"parts": [{"text": t}]},
                    "outputDimensionality": 256,
                }
                for t in texts
            ]
        },
    )
    embeddings = data.get("embeddings") or []
    vectors = [e.get("values") for e in embeddings]
    if len(vectors) != len(texts) or not all(vectors):
        raise EmbedError("batchEmbedContents: missing/short embeddings")
    return vectors


def main():
    try:
        payload = json.load(sys.stdin)
        texts = payload.get("texts") or []
        if not texts:
            print(json.dumps({"vectors": [], "model": MODEL}))
            return 0
        # chunked batches: one 368-text batch 429s on quota (verified
        # 2026-12-20); 25/batch + gap + 429 backoff stays under it.
        vectors = []
        for start in range(0, len(texts), 25):
            part = texts[start:start + 25]
            for attempt in range(4):
                try:
                    vectors.extend(embed_batch(part))
                    break
                except EmbedError as e:
                    if "http 429" in str(e) and attempt < 3:
                        m = re.search(r"retryDelay=([0-9.]+)s", str(e))
                        wait = min(float(m.group(1)), 120) if m else 20 * (attempt + 1)
                        time.sleep(wait)
                        continue
                    if attempt == 0 and "http 429" not in str(e):
                        for i, text in enumerate(part):
                            if i:
                                time.sleep(0.15)
                            vectors.append(embed_one(text))
                        break
                    raise
            time.sleep(1)
        print(json.dumps({"vectors": vectors, "model": MODEL}))
        return 0
    except (EmbedError, DynamicCredentialError, ValueError) as e:
        print(json.dumps({"error": str(e)[:300], "model": MODEL}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
