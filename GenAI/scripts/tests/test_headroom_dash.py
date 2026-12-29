"""Contract tests for issue #331: two loopback Headroom proxies, dashboard on 8787.

Written in the stub commit; workers do not edit them. Test names carry the AC tags
ext_mount (AC-1), installer (AC-2), live_proxy (AC-3), unit_flags (AC-5),
role_tasks (AC-6) and doctor_port (AC-7). Stdlib only.
"""
import importlib
import os
import plistlib
import re
import shlex
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import tomllib
import types
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXT = ROOT / "headroom" / "extension"
DASH = ROOT / "headroom" / "dashboard"
INSTALL = ROOT / "scripts" / "headroom-install"
DOCTOR = ROOT / "scripts" / "headroom-doctor"
UNITS = ROOT / "systemd" / ".config" / "systemd" / "user"
AGENTS = ROOT / "launchd" / "Library" / "LaunchAgents"
ROLE = ROOT.parent / "ansible" / "roles" / "agents" / "tasks" / "main.yml"
PIN = "0.45.0"


def write_exec(path, text):
    path.write_text(text)
    path.chmod(0o755)


# ---------------------------------------------------------------- AC-1
class FakeStaticFiles:
    def __init__(self, *args, **kwargs):
        self.args, self.kwargs = args, kwargs


class FakeApp:
    """Records every call that adds a route or middleware."""

    def __init__(self):
        self.calls = []

    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)

        def record(*args, **kwargs):
            self.calls.append((name, args, kwargs))
            if name in ("middleware", "route", "get", "post", "api_route", "websocket"):
                return lambda fn: fn
            return None
        return record


class ExtMount(unittest.TestCase):
    def setUp(self):
        fake_pkg = types.ModuleType("starlette")
        fake_mod = types.ModuleType("starlette.staticfiles")
        fake_mod.StaticFiles = FakeStaticFiles
        fake_pkg.staticfiles = fake_mod
        self.saved = {k: sys.modules.get(k) for k in ("starlette", "starlette.staticfiles", "hrdash")}
        sys.modules["starlette"] = fake_pkg
        sys.modules["starlette.staticfiles"] = fake_mod
        sys.modules.pop("hrdash", None)
        sys.path.insert(0, str(EXT))
        self.addCleanup(self.restore)

    def restore(self):
        sys.path.remove(str(EXT))
        for k, v in self.saved.items():
            if v is None:
                sys.modules.pop(k, None)
            else:
                sys.modules[k] = v

    def test_ext_mount_one_static_route_at_hr(self):
        hrdash = importlib.import_module("hrdash")
        self.assertTrue(Path(hrdash.__file__).resolve().is_relative_to(EXT.resolve()))
        app = FakeApp()
        hrdash.install(app, object())
        self.assertEqual([c[0] for c in app.calls], ["mount"], app.calls)
        _, args, kwargs = app.calls[0]
        path = args[0] if args else kwargs.get("path")
        sub = args[1] if len(args) > 1 else kwargs.get("app")
        self.assertEqual(path, "/hr")
        self.assertIsInstance(sub, FakeStaticFiles)
        directory = sub.kwargs.get("directory", sub.args[0] if sub.args else None)
        self.assertEqual(Path(directory).resolve(), DASH.resolve())
        self.assertIs(sub.kwargs.get("html"), True)
        self.assertTrue((Path(directory) / "index.html").is_file())

    def test_ext_mount_entry_point_declared(self):
        data = tomllib.loads((EXT / "pyproject.toml").read_text())
        eps = data["project"]["entry-points"]["headroom.proxy_extension"]
        self.assertEqual(eps, {"hrdash": "hrdash:install"})
        self.assertFalse(getattr(importlib.import_module("hrdash").install, "fail_closed", False))


# ---------------------------------------------------------------- AC-2
def git(*args, cwd):
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True)


class Installer(unittest.TestCase):
    """Runs GenAI/scripts/headroom-install with a stub uv. The stub answers `uv tool dir` with a
    temp dir and logs every other call. The script probes the tool env with one call of
    `<uv tool dir>/headroom-ai/bin/python -c CODE`, whose two stdout lines are the
    headroom-ai version and hrdash.__file__."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.bin = self.tmp / "bin"
        self.bin.mkdir()
        self.log = self.tmp / "uv.log"
        self.tools = self.tmp / "tools"
        self.tools.mkdir()
        write_exec(self.bin / "uv", f"""#!/bin/sh
if [ "$1 $2" = "tool dir" ]; then echo "{self.tools}"; exit 0; fi
echo "$*" >> "{self.log}"
""")
        self.main = self.tmp / "dotfiles"
        (self.main / "GenAI" / "headroom" / "extension" / "hrdash").mkdir(parents=True)
        (self.main / "sub" / "dir").mkdir(parents=True)
        (self.main / "README").write_text("x\n")
        git("init", "-q", "-b", "main", cwd=self.main)
        git("-c", "user.email=t@t", "-c", "user.name=t", "add", "-A", cwd=self.main)
        git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init", cwd=self.main)

    def fake_tool(self, version, hrdash_file):
        py = self.tools / "headroom-ai" / "bin" / "python"
        py.parent.mkdir(parents=True, exist_ok=True)
        write_exec(py, f"#!/bin/sh\nprintf '%s\\n%s\\n' '{version}' '{hrdash_file}'\n")

    def run_install(self, *args, dotfiles=None, cwd=None, extras=None):
        env = {"PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.tmp),
               "DOTFILES": str(dotfiles or self.main)}
        if extras:
            env["HEADROOM_EXTRAS"] = extras
        return subprocess.run([str(INSTALL), *args], cwd=cwd or self.tmp, env=env,
                              capture_output=True, text=True, timeout=60)

    def dry_run_tokens(self, stdout):
        """Return the argv of the printed install line; the script may quote it with printf %q."""
        lines = [l for l in stdout.splitlines() if "uv tool install" in l or "uv' 'tool' 'install" in l]
        self.assertEqual(len(lines), 1, stdout)
        return shlex.split(lines[0])

    def installs(self):
        return [l for l in (self.log.read_text().splitlines() if self.log.exists() else [])
                if l.startswith("tool install")]

    def test_installer_dry_run_prints_pinned_command(self):
        r = self.run_install("--dry-run")
        self.assertEqual(r.returncode, 0, r.stderr)
        argv = self.dry_run_tokens(r.stdout)
        self.assertEqual(argv[argv.index("uv"):argv.index("uv") + 3], ["uv", "tool", "install"])
        self.assertIn("--reinstall", argv)
        self.assertIn(f"headroom-ai[all]=={PIN}", argv)
        self.assertEqual(argv[argv.index("--python") + 1], "3.13")
        self.assertEqual(argv[argv.index("--with-editable") + 1], f"{self.main}/GenAI/headroom/extension")
        self.assertNotIn("headroom-install: installed", r.stdout)
        self.assertEqual(self.installs(), [])

    def test_installer_extras_from_env(self):
        r = self.run_install("--dry-run", extras="proxy,pytorch-mps")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn(f"headroom-ai[proxy,pytorch-mps]=={PIN}", self.dry_run_tokens(r.stdout))

    def test_installer_refuses_linked_worktree(self):
        wt = self.tmp / "wt"
        git("worktree", "add", "-q", str(wt), cwd=self.main)
        r = self.run_install(dotfiles=wt)
        self.assertEqual(r.returncode, 1)
        self.assertEqual(self.installs(), [])
        r = self.run_install("--dry-run", dotfiles=wt)
        self.assertEqual(r.returncode, 1)

    def test_installer_main_checkout_from_subdirectory(self):
        r = self.run_install("--dry-run", cwd=self.main / "sub" / "dir")
        self.assertEqual(r.returncode, 0, r.stderr)
        argv = self.dry_run_tokens(r.stdout)
        self.assertEqual(argv[argv.index("--with-editable") + 1], f"{self.main}/GenAI/headroom/extension")

    def test_installer_skips_when_current(self):
        self.fake_tool(PIN, f"{self.main}/GenAI/headroom/extension/hrdash/__init__.py")
        r = self.run_install()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn("headroom-install: installed", r.stdout)
        self.assertEqual(self.installs(), [])

    def test_installer_installs_when_stale(self):
        self.fake_tool("0.44.0", f"{self.main}/GenAI/headroom/extension/hrdash/__init__.py")
        r = self.run_install()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("headroom-install: installed", r.stdout)
        [cmd] = self.installs()
        self.assertIn("--reinstall", cmd)
        self.assertIn(f"headroom-ai[all]=={PIN}", cmd)
        self.assertIn(f"--with-editable {self.main}/GenAI/headroom/extension", cmd)


# ---------------------------------------------------------------- AC-3
def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def get(url):
    try:
        with urllib.request.urlopen(url, timeout=5) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, ""


class LiveProxy(unittest.TestCase):
    def test_live_proxy_serves_hr_and_stats(self):
        uv = shutil.which("uv")
        if not uv:
            self.skipTest("live_proxy skipped: uv is not on PATH")
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, True)
        # uv keeps the real HOME (a mise shim needs its config); only the tool dirs are temporary.
        uv_env = dict(os.environ, UV_TOOL_DIR=str(tmp / "tools"), UV_TOOL_BIN_DIR=str(tmp / "bin"))
        subprocess.run([uv, "tool", "install", "--python", "3.13", f"headroom-ai[proxy]=={PIN}",
                        "--with-editable", str(EXT)], env=uv_env, check=True, capture_output=True,
                       timeout=900)
        env = dict(os.environ, HOME=str(tmp), HEADROOM_OFFLINE="1", HEADROOM_BEACON="off")
        env.pop("HEADROOM_PROXY_EXTENSIONS", None)
        log = open(tmp / "proxy.log", "wb")
        self.addCleanup(log.close)
        port = free_port()
        proc = subprocess.Popen([str(tmp / "bin" / "headroom"), "proxy", "--host", "127.0.0.1",
                                 "--port", str(port), "--proxy-extension", "hrdash"],
                                env=env, stdout=log, stderr=subprocess.STDOUT)
        self.addCleanup(proc.wait, 10)
        self.addCleanup(proc.terminate)
        base = f"http://127.0.0.1:{port}"
        deadline = time.time() + 120
        while time.time() < deadline:
            try:
                if get(base + "/livez")[0] == 200:
                    break
            except OSError:
                pass
            if proc.poll() is not None:
                self.fail("proxy exited: " + (tmp / "proxy.log").read_text(errors="replace")[-2000:])
            time.sleep(0.5)
        else:
            self.fail("proxy did not answer /livez in 120 s")
        status, body = get(base + "/hr/")
        self.assertEqual(status, 200)
        title = re.search(r"<title>(.*?)</title>", (DASH / "index.html").read_text(), re.S).group(1)
        self.assertIn(title, body)
        self.assertEqual(get(base + "/stats")[0], 200)


# ---------------------------------------------------------------- AC-5
def exec_start(unit):
    lines = [l for l in (UNITS / unit).read_text().splitlines() if l.startswith("ExecStart=")]
    return lines[0].split("=", 1)[1].split()


def plist_args(name):
    with open(AGENTS / name, "rb") as fh:
        return plistlib.load(fh)["ProgramArguments"]


def has_pair(argv, flag, value):
    return any(a == flag and b == value for a, b in zip(argv, argv[1:]))


class UnitFlags(unittest.TestCase):
    def test_unit_flags_8787_loads_hrdash(self):
        self.assertTrue(has_pair(exec_start("headroom-proxy.service"), "--proxy-extension", "hrdash"))
        self.assertTrue(has_pair(plist_args("com.vietbui.headroom-proxy.plist"), "--proxy-extension", "hrdash"))

    def test_unit_flags_plists_bind_loopback(self):
        for name in ("com.vietbui.headroom-proxy.plist", "com.vietbui.headroom-zen.plist"):
            self.assertTrue(has_pair(plist_args(name), "--host", "127.0.0.1"), name)
        for unit in ("headroom-proxy.service", "headroom-zen.service"):
            self.assertTrue(has_pair(exec_start(unit), "--host", "127.0.0.1"), unit)

    def test_unit_flags_8788_loads_no_extension(self):
        self.assertNotIn("--proxy-extension", exec_start("headroom-zen.service"))
        self.assertNotIn("--proxy-extension", plist_args("com.vietbui.headroom-zen.plist"))

    def test_unit_flags_dash_units_removed(self):
        self.assertFalse((UNITS / "headroom-dash.service").exists())
        self.assertFalse((AGENTS / "com.vietbui.headroom-dash.plist").exists())


# ---------------------------------------------------------------- AC-6
def role_tasks():
    """Split the role into top-level task blocks at each `- name:` line."""
    text = ROLE.read_text()
    starts = [m.start() for m in re.finditer(r"(?m)^- name: ", text)]
    return [text[a:b] for a, b in zip(starts, starts[1:] + [len(text)])]


def strip_comments(block):
    return "\n".join(l for l in block.splitlines() if not l.lstrip().startswith("#"))


class RoleTasks(unittest.TestCase):
    def setUp(self):
        self.tasks = [strip_comments(t) for t in role_tasks()]

    def find(self, pred, what):
        hits = [i for i, t in enumerate(self.tasks) if pred(t)]
        self.assertEqual(len(hits), 1, f"expected one {what} task, got {len(hits)}")
        return hits[0]

    def test_role_tasks_install_script(self):
        i = self.find(lambda t: "GenAI/scripts/headroom-install" in t, "install")
        t = self.tasks[i]
        self.assertRegex(t, r"(?m)^\s+register: \S+")
        self.assertRegex(t, r"changed_when:.*headroom-install: installed")
        self.assertNotIn("uv tool install", ROLE.read_text(), "the script owns the install")

    def test_role_tasks_order_and_dash_cleanup(self):
        stop = self.find(lambda t: "headroom-dash" in t and (
            ("state: stopped" in t and "enabled: false" in t) or re.search(r"disable --now headroom-dash", t)),
            "stop headroom-dash")
        st = self.tasks[stop]
        self.assertRegex(st, r"failed_when: false")
        self.assertNotRegex(st, r"(?m)^\s+when:.*(stat|exists)", "the stop has no link guard")
        link = self.find(lambda t: ".config/systemd/user/headroom-dash.service" in t and "state: absent" in t,
                         "remove dash link")
        loop = self.find(lambda t: "pueued.service" in t and "loop:" in t, "service loop")
        self.assertNotIn("headroom-dash", self.tasks[loop])
        self.assertIn("daemon_reload: true", self.tasks[loop])
        self.assertLess(stop, link)
        self.assertLess(link, loop)

    def test_role_tasks_restart_on_change_or_stale_process(self):
        probe = self.find(lambda t: "MainPID" in t and "/proc/" in t and "cmdline" in t, "cmdline probe")
        restart = self.find(lambda t: "headroom-proxy" in t and (
            "state: restarted" in t or re.search(r"restart headroom-proxy", t)), "restart proxy")
        loop = self.find(lambda t: "pueued.service" in t and "loop:" in t, "service loop")
        rt = self.tasks[restart]
        self.assertRegex(rt, r"(?m)^\s+when:")
        self.assertIn("changed", rt)
        self.assertIn("hrdash", rt)
        self.assertLess(loop, probe)
        self.assertLess(probe, restart)


# ---------------------------------------------------------------- AC-7
@unittest.skipUnless(sys.platform.startswith("linux"), "doctor stubs are for the Linux branch")
class DoctorPort(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.bin = self.tmp / "bin"
        self.bin.mkdir()
        write_exec(self.bin / "systemctl", "#!/bin/sh\ncase \" $* \" in *' is-active '*) "
                   "case \" $* \" in *' --quiet '*) ;; *) echo active;; esac; exit 0;; esac\nexit 0\n")
        write_exec(self.bin / "ss", "#!/bin/sh\nexit 0\n")
        write_exec(self.bin / "zsh", "#!/bin/sh\necho 'codex: function'\n")
        (self.tmp / "pi").mkdir()

    def curl_stub(self, open_8790):
        rc = 0 if open_8790 else 7
        write_exec(self.bin / "curl", f"""#!/bin/sh
for a in "$@"; do
  case "$a" in
    *127.0.0.1:8790*) exit {rc};;
    *127.0.0.1:8787/hr/*) case " $* " in *' -w '*|*--write-out*) printf 200;; esac; exit 0;;
    *127.0.0.1:878[78]/livez*) exit 0;;
  esac
done
exit 7
""")

    def run_doctor(self):
        env = {"PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.tmp),
               "PI_CODING_AGENT_DIR": str(self.tmp / "pi")}
        return subprocess.run([str(DOCTOR)], env=env, capture_output=True, text=True, timeout=30)

    def test_doctor_port_baseline_ok(self):
        self.curl_stub(open_8790=False)
        r = self.run_doctor()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertRegex(r.stdout, r"(?m)^dashboard\s+up\b")
        self.assertRegex(r.stdout, r"(?m)^(?:port )?8790\s+closed\b")

    def test_doctor_port_8790_open_fails(self):
        self.curl_stub(open_8790=True)
        r = self.run_doctor()
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertRegex(r.stdout, r"(?m)^(?:port )?8790\s+OPEN\b")


if __name__ == "__main__":
    unittest.main()
