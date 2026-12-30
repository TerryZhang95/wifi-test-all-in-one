"""Run GUI checks on Linux with xvfb-run -a python3 packaging/linux/test_launcher.py."""

from contextlib import ExitStack
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import launcher


class HostContract(unittest.TestCase):
    def test_lan_requires_quick_and_explicit_share(self):
        binary = str(Path(launcher.__file__).resolve().with_name("wifi-test"))
        for shared in (False, True):
            self.assertEqual(launcher.command("native", shared), [binary, "--native-control", "--parent-stdin"])
        self.assertEqual(launcher.command("quick", False), [binary, "--quick", "--parent-stdin"])
        self.assertEqual(launcher.command("quick", True), [binary, "--quick", "--share", "--parent-stdin"])

    def test_only_open_ready_local_urls_for_the_selected_mode(self):
        self.assertTrue(launcher.ready_url("http://127.0.0.1:42739/native", "native"))
        self.assertTrue(launcher.ready_url("http://127.0.0.1:8080/", "quick"))
        for line in ("http://127.0.0.1:8080/", "http://127.0.0.1:0/native",
                     "http://127.0.0.1:90000/native", "http://192.168.1.1:17865/native",
                     "http://127.0.0.1:1234@other/native", "http://127.0.0.1:1234/native#ignored"):
            self.assertFalse(launcher.ready_url(line, "native"))


@unittest.skipUnless(sys.platform == "linux" and launcher.tk and os.getenv("DISPLAY"), "Linux Tk display required")
class Window(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        directory = Path(self.tmp.name)
        self.host = directory / "wifi-test"
        patches = ExitStack()
        self.addCleanup(patches.close)
        patches.enter_context(patch.object(launcher, "HERE", directory))
        self.browser = patches.enter_context(patch.object(launcher.webbrowser, "open", return_value=True))
        self.root = launcher.tk.Tk()
        self.app = launcher.Launcher(self.root)
        self.app.chinese = False
        self.app.render()

    def tearDown(self):
        if not self.app.closing:
            self.app.close()
        self.wait(lambda: self.app.process is None)

    def wait(self, ready):
        deadline = time.monotonic() + 4
        while not ready():
            self.assertLess(time.monotonic(), deadline, self.app.error)
            self.root.update()
            time.sleep(.01)

    def script(self, body):
        self.host.write_text("#!/bin/sh\nset -eu\n" + body + "\n")
        self.host.chmod(0o700)

    def test_share_then_stop_and_restart_locally(self):
        self.script('''
            echo http://127.0.0.1:8080/
            if [ "$2" = --share ]; then echo http://192.168.1.2:8080/; fi
            cat >/dev/null
        ''')
        app = self.app
        self.assertIsNone(app.process)
        self.assertEqual(str(app.sharing["state"]), "disabled")
        app.quick.invoke()
        app.sharing.invoke()
        app.action.invoke()
        child = app.process
        self.wait(lambda: self.browser.called and app.addresses.size() == 2)
        app.language.invoke()
        app.theme.invoke()
        self.browser.assert_called_once_with("http://127.0.0.1:8080/#lang=en")
        app.reopen.invoke()
        self.wait(lambda: self.browser.call_count == 2)
        self.browser.assert_called_with("http://127.0.0.1:8080/#lang=zh-Hans")
        app.stop()
        self.wait(lambda: app.process is None)
        self.assertEqual(child.returncode, 0)
        self.assertFalse(app.share.get())
        self.assertFalse(app.url)
        app.start()
        self.wait(lambda: app.url)
        self.assertEqual(app.addresses.size(), 1)

    def test_browser_failure_keeps_local_address_and_child_exit_resets_state(self):
        self.script('echo http://127.0.0.1:40123/native; read line')
        self.browser.return_value = False
        app = self.app
        app.start()
        self.wait(lambda: app.error)
        self.assertEqual(app.url, "http://127.0.0.1:40123/native")
        app.process.terminate()
        self.wait(lambda: app.process is None)
        self.assertFalse(app.url)
        self.assertIn("stopped unexpectedly", app.status["text"])

    def test_invalid_url_and_failed_launch_never_open_browser(self):
        self.script('echo http://192.168.1.3:8080/; cat >/dev/null')
        self.app.start()
        self.wait(lambda: self.app.process is None)
        self.assertIn("Invalid local address", self.app.error)
        self.script("echo missing-engine >&2; exit 1")
        self.app.start()
        self.wait(lambda: self.app.process is None)
        self.assertIn("missing-engine", self.app.error)
        self.browser.assert_not_called()


if __name__ == "__main__":
    unittest.main()
