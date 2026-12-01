"""Zero-dependency Python client for fold-server.

Example:
    from fold_server import FoldServerClient

    client = FoldServerClient.from_link("http://127.0.0.1:8765/#token=...")
    job = client.submit(
        name="kinase_aspirin",
        chains=[
            {"id": "A", "type": "protein", "sequence": "MGRE..."},
            {"id": "B", "type": "ligand", "sequence": "CC(=O)Oc1ccccc1C(=O)O", "ligandFormat": "smiles", "predictAffinity": True},
        ],
        options={"diffusionSamples": 5, "recyclingSteps": 3, "usePotentials": True},
    )
    done = client.wait(job["id"])
    client.download_archive(done["id"], "kinase_aspirin.zip")
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any


class FoldServerError(RuntimeError):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(f"HTTP {status}: {message}")
        self.status = status


class FoldServerClient:
    """Minimal stdlib-only HTTP client for scripting fold-server pipelines."""

    def __init__(self, base_url: str, token: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.token = token

    @classmethod
    def from_link(cls, link: str) -> "FoldServerClient":
        parsed = urllib.parse.urlparse(link.strip())
        frag_params = urllib.parse.parse_qs(parsed.fragment)
        query_params = urllib.parse.parse_qs(parsed.query)
        token = (frag_params.get("token") or query_params.get("token") or [""])[0]
        if not token:
            raise ValueError("Server link does not contain a token")
        base = f"{parsed.scheme}://{parsed.netloc}{parsed.path.rstrip('/')}"
        return cls(base, token)

    def _request(self, method: str, path: str, body: Any = None) -> Any:
        url = f"{self.base_url}{path}"
        headers = {"Authorization": f"Bearer {self.token}"}
        data: bytes | None = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req) as resp:
                raw = resp.read()
                if not raw:
                    return None
                if resp.headers.get("Content-Type", "").startswith("application/zip"):
                    return raw
                return json.loads(raw.decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            try:
                detail = json.loads(detail).get("error", detail)
            except Exception:
                pass
            raise FoldServerError(exc.code, detail) from exc

    def info(self) -> dict[str, Any]:
        return self._request("GET", "/api/info")

    def list_jobs(self) -> list[dict[str, Any]]:
        return self._request("GET", "/api/jobs")["jobs"]

    def get_job(self, job_id: str) -> dict[str, Any]:
        return self._request("GET", f"/api/jobs/{urllib.parse.quote(job_id)}")

    def submit(
        self,
        name: str,
        chains: list[dict[str, Any]],
        *,
        options: dict[str, Any] | None = None,
        constraints: list[dict[str, Any]] | None = None,
        templates: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"name": name, "chains": chains}
        if options:
            payload["options"] = options
        if constraints:
            payload["constraints"] = constraints
        if templates:
            payload["templates"] = templates
        return self._request("POST", "/api/jobs", payload)

    def cancel(self, job_id: str) -> dict[str, Any]:
        return self._request("POST", f"/api/jobs/{urllib.parse.quote(job_id)}/cancel")

    def retry(self, job_id: str) -> dict[str, Any]:
        return self._request("POST", f"/api/jobs/{urllib.parse.quote(job_id)}/retry")

    def delete(self, job_id: str) -> None:
        self._request("DELETE", f"/api/jobs/{urllib.parse.quote(job_id)}")

    def get_structure(self, job_id: str) -> dict[str, Any]:
        return self._request("GET", f"/api/jobs/{urllib.parse.quote(job_id)}/structure")

    def download_archive(self, job_id: str, output_path: str | Path) -> Path:
        raw = self._request("GET", f"/api/jobs/{urllib.parse.quote(job_id)}/archive")
        dest = Path(output_path)
        dest.write_bytes(raw)
        return dest

    def wait(self, job_id: str, poll_seconds: float = 5.0) -> dict[str, Any]:
        while True:
            job = self.get_job(job_id)
            if job["status"] in ("done", "failed", "cancelled"):
                return job
            time.sleep(poll_seconds)
