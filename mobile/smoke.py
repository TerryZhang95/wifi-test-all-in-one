"""Exercise the mobile C ABI and real HTTP session with a disposable host directory."""
import ctypes
import json
from pathlib import Path
import tempfile
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from urllib.parse import urlsplit


def load(path):
    lib = ctypes.CDLL(str(path))
    lib.WiFiStart.argtypes = [ctypes.c_char_p, ctypes.c_char_p]
    lib.WiFiStart.restype = ctypes.c_void_p
    lib.WiFiFree.argtypes = [ctypes.c_void_p]
    for function in (lib.WiFiCancel, lib.WiFiStop, lib.WiFiFree):
        function.restype = None
    return lib


def start(lib, root, networks):
    result = lib.WiFiStart(str(root).encode(), networks.encode())
    try:
        return ctypes.string_at(result).decode()
    finally:
        lib.WiFiFree(result)


def exercise(lib, root):
    address = start(lib, root, "")
    assert address == start(lib, root, "")
    url = urlsplit(address)
    assert url.hostname == "127.0.0.1" and url.path == "/native"
    assert url.fragment.startswith("session=")
    with urlopen(address, timeout=3) as reply:
        assert b"<main" in reply.read()
        assert "frame-src 'none'" in reply.headers["Content-Security-Policy"]
    endpoint = "http://" + url.netloc + "/api/native/info"

    def info(endpoint, fragment, status=200):
        req = Request(endpoint, headers={"X-WiFi-Session": fragment.removeprefix("session=")})
        try:
            with urlopen(req, timeout=3) as reply:
                assert reply.status == status
                return json.load(reply)
        except HTTPError as exc:
            assert exc.code == status
            exc.close()

    info(endpoint, "", 403)
    first = info(endpoint, url.fragment)
    assert first["roles"] == ["client"] and not first["addresses"]
    lib.WiFiCancel()
    new = urlsplit(start(lib, root, "192.0.2.4/24|Wi-Fi"))
    endpoint = "http://" + new.netloc + "/api/native/info"
    info(endpoint, url.fragment, 403)
    second = info(endpoint, new.fragment)
    assert second["addresses"][0]["address"] == "192.0.2.4"
    assert second["addresses"][0]["name"] == "Wi-Fi"
    assert first["token"] != second["token"]
    assert first["engineVersion"] == second["engineVersion"] and second["available"]


if __name__ == "__main__":
    library = load(Path(__file__).resolve().parents[1] / "bin/mobile/host/libwifitest.dylib")
    with tempfile.TemporaryDirectory() as directory:
        try:
            exercise(library, directory)
        finally:
            library.WiFiStop()
            library.WiFiStop()
    print("Mobile bridge smoke test passed")
