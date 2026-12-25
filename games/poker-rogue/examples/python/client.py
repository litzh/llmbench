"""Small synchronous client for the version 1 JSON Lines server. Python 3.10+."""

import json
import math
import subprocess
from pathlib import Path
from queue import Empty, Queue
from threading import Thread

ENGINE_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ENGINE = ENGINE_ROOT / "dist" / "server" / "index.js"
if not DEFAULT_ENGINE.is_file():
    DEFAULT_ENGINE = ENGINE_ROOT / "src" / "server" / "index.ts"


class GameError(Exception):
    """A rejected request. The server can still process other requests."""

    def __init__(self, error: dict):
        self.error = error
        self.code = error["code"]
        self.details = error.get("details")
        super().__init__(f'{self.code}: {error["message"]}')


class ProtocolError(Exception):
    """The session is no longer usable. Start a new client."""


def _exchange(process, requests, replies):
    # A single worker handles both pipes. The main thread can time out on
    # either a blocked write or a missing response, including on Windows.
    while (line := requests.get()) is not None:
        try:
            process.stdin.write(line + "\n")
            process.stdin.flush()
            reply = process.stdout.readline()
            if not reply:
                raise EOFError("Server closed stdout")
            replies.put(json.loads(reply))
        except (OSError, EOFError, ValueError) as error:
            replies.put(error)
            return


class GameClient:
    """One Node process per client. Use from one thread, with one request in flight."""

    def __init__(self, engine=DEFAULT_ENGINE, *, timeout=10.0, node="node"):
        if not math.isfinite(timeout) or timeout <= 0:
            raise ValueError("timeout must be positive and finite")
        self.timeout = timeout
        self._process = subprocess.Popen(
            [node, str(Path(engine).resolve())],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            encoding="utf-8",
            # Inherit stderr: diagnostics must never enter the JSON stream.
        )
        self._next_id = 0
        self._requests = Queue()
        self._replies = Queue()
        self._closed = False
        self._worker = Thread(
            target=_exchange, args=(self._process, self._requests, self._replies), daemon=True
        )
        self._worker.start()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    def _shutdown(self, *, abort=False):
        if self._closed:
            return
        self._closed = True
        self._requests.put(None)
        if abort:
            self._process.kill()
        try:
            self._process.wait(timeout=1)
        except subprocess.TimeoutExpired:
            self._process.kill()
            self._process.wait()
        self._worker.join()
        self._process.stdin.close()
        self._process.stdout.close()

    def close(self):
        if not self._closed:
            try:
                self.request("close")
            except (TimeoutError, GameError, ProtocolError):
                self._shutdown(abort=True)

    def request(self, method, **params):
        """Return the unwrapped result. A timeout aborts the process; never retry a step blindly."""
        if self._closed:
            raise ProtocolError("Client is closed")
        self._next_id += 1
        message = {"id": self._next_id, "method": method, "params": params}
        self._requests.put(json.dumps(message, allow_nan=False, separators=(",", ":")))
        try:
            reply = self._replies.get(timeout=self.timeout)
        except Empty:
            self._shutdown(abort=True)
            raise TimeoutError(f"{method} exceeded {self.timeout}s") from None
        if isinstance(reply, Exception):
            self._shutdown(abort=True)
            raise ProtocolError(f"{method}: {reply}") from reply
        if not isinstance(reply, dict) or type(reply.get("id")) is not int or reply["id"] != self._next_id:
            self._shutdown(abort=True)
            raise ProtocolError("Response ID mismatch")
        error = reply.get("error")
        if reply.get("ok") is False and isinstance(error, dict) and {"code", "message"} <= error.keys():
            raise GameError(error)
        if reply.get("ok") is not True or "result" not in reply:
            self._shutdown(abort=True)
            raise ProtocolError("Missing response fields")
        if method == "close":
            self._shutdown()
        return reply["result"]

    def hello(self):
        return self.request("hello")

    def reset(self, **config):
        return self.request("reset", **config)

    def observe(self):
        return self.request("observe")

    def iter_actions(self, **options):
        """Iterate through pages lazily. Do not step until iteration finishes."""
        offset = options.pop("offset", 0)
        while True:
            page = self.request("legal_actions", offset=offset, **options)
            yield from page["actions"]
            if not page["hasMore"]:
                return
            offset = page["nextOffset"]

    def legal_actions(self, **options):
        """By default PLAY_HAND and DISCARD are constraints. expand=True enumerates concrete actions."""
        return list(self.iter_actions(**options))

    def validate(self, action):
        return self.request("validate", action=action)

    def step(self, action):
        return self.request("step", action=action)

    def preview(self, indices):
        return self.request("preview", indices=indices)

    def preview_many(self, hands):
        return self.request("preview", hands=hands)["previews"]

    def snapshot(self):
        return self.request("snapshot")["snapshotId"]

    def restore(self, snapshot_id):
        return self.request("restore", snapshotId=snapshot_id)

    def simulate(self, action_or_sequence, **options):
        field = "actions" if isinstance(action_or_sequence, list) else "action"
        return self.request("simulate", **{field: action_or_sequence}, **options)

    def save(self, name):
        return self.request("save", name=name)

    def load(self, name):
        return self.request("load", name=name)

    def history(self, **options):
        return self.request("history", **options)

    def export_replay(self):
        return self.request("export_replay")

    def catalog(self, **options):
        return self.request("catalog", **options)

    def stats(self):
        return self.request("stats")
