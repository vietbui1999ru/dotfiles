"""Tests for the per-user session inbox used by agent-session."""

import hashlib
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[1] / "agent-session"
ENV_KEYS = ("AGENT_SESSIONS_HOME", "XDG_STATE_HOME", "HOME")


def expected_inbox(repo, base):
    # Same rule as agent-session sessions_dir(): <base>/<basename>-<sha256(path)[:8]>.
    resolved = Path(repo).resolve()
    digest = hashlib.sha256(str(resolved).encode()).hexdigest()[:8]
    return Path(base) / f"{resolved.name}-{digest}"


def run(*args, env=None):
    return subprocess.run([str(SCRIPT), *map(str, args)], text=True, env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE)


def set_writable(root, writable):
    # Toggle write bits on every working-tree file and directory; .git is left alone.
    def apply(path):
        mode = os.stat(path).st_mode
        os.chmod(path, mode | 0o200 if writable else mode & ~0o222)
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d != ".git"]
        apply(dirpath)
        for name in filenames:
            apply(os.path.join(dirpath, name))


def write_note(path, goal):
    path.write_text(f'---\nkind: session\nharness: cc\nstatus: active\ngoal: "{goal}"\n---\nbody\n')


class InboxBase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="agent session inbox ")
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name).resolve()
        patcher = mock.patch.dict(os.environ, {"AGENT_SESSIONS_HOME": str(self.base / "inbox")})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.repo = self.base / "repo"
        self.repo.mkdir()
        self.git(self.repo, "init", "-q", "-b", "main")
        self.git(self.repo, "config", "user.email", "test@example.com")
        self.git(self.repo, "config", "user.name", "Test")
        (self.repo / "README").write_text("fixture\n")
        self.git(self.repo, "add", "README")
        self.git(self.repo, "commit", "-qm", "initial")
        self.feature = self.base / "feature"
        self.git(self.repo, "worktree", "add", "-q", "-b", "feat/example", str(self.feature))

    def git(self, cwd, *args):
        return subprocess.run(["git", "-C", str(cwd), *args], check=True, capture_output=True, text=True)

    @property
    def inbox(self):
        return expected_inbox(self.repo, self.base / "inbox")


class SaveFromWorktree(InboxBase):
    def test_save_from_linked_worktree_writes_only_to_inbox(self):
        result = run("save", "--harness", "cc", "--goal", "worktree save", self.feature)
        self.assertEqual(result.returncode, 0, result.stderr)
        notes = list(self.inbox.glob("*.md"))
        self.assertEqual(len(notes), 1)
        self.assertIn(str(notes[0]), result.stdout)
        self.assertFalse((self.repo / ".agents").exists())

    def test_save_succeeds_when_main_checkout_is_read_only(self):
        if hasattr(os, "geteuid") and os.geteuid() == 0:
            self.skipTest("root ignores write permission bits")
        set_writable(self.repo, False)
        self.addCleanup(set_writable, self.repo, True)
        result = run("save", "--harness", "cc", "--goal", "read only main", self.feature)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(list(self.inbox.glob("*.md"))), 1)
        self.assertFalse((self.repo / ".agents").exists())


class InboxLocation(InboxBase):
    def path_with(self, **env_values):
        env = {k: v for k, v in os.environ.items() if k not in ENV_KEYS}
        env.update(env_values)
        result = run("path", self.repo, env=env)
        self.assertEqual(result.returncode, 0, result.stderr)
        return Path(result.stdout.strip())

    def test_env_precedence(self):
        home = self.base / "home"
        override = self.path_with(AGENT_SESSIONS_HOME=str(self.base / "a"),
                                  XDG_STATE_HOME=str(self.base / "x"), HOME=str(home))
        self.assertEqual(override, expected_inbox(self.repo, self.base / "a"))
        xdg = self.path_with(XDG_STATE_HOME=str(self.base / "x"), HOME=str(home))
        self.assertEqual(xdg, expected_inbox(self.repo, self.base / "x" / "agent-sessions"))
        empty_override = self.path_with(AGENT_SESSIONS_HOME="", HOME=str(home))
        self.assertEqual(empty_override, expected_inbox(self.repo, home / ".local/state/agent-sessions"))

    def test_same_basename_repos_get_different_dirs(self):
        other = self.base / "other" / "repo"
        other.mkdir(parents=True)
        self.git(other, "init", "-q", "-b", "main")
        first_result = run("path", self.repo)
        second_result = run("path", other)
        self.assertEqual(first_result.returncode, 0, first_result.stderr)
        self.assertEqual(second_result.returncode, 0, second_result.stderr)
        first = Path(first_result.stdout.strip())
        second = Path(second_result.stdout.strip())
        self.assertNotEqual(first, second)
        self.assertEqual(first.parent, second.parent)
        self.assertTrue(first.name.startswith("repo-"))
        self.assertTrue(second.name.startswith("repo-"))


class Migrate(InboxBase):
    def test_migrate_moves_notes_skips_collisions_and_rebuilds_index(self):
        old = self.repo / ".agents" / "sessions"
        old.mkdir(parents=True)
        write_note(old / "a.md", "A")
        write_note(old / "b.md", "OLD B")
        (old / "claims").mkdir()
        (old / "claims" / "c.json").write_text("{}")
        self.inbox.mkdir(parents=True)
        write_note(self.inbox / "b.md", "NEW B")
        result = run("migrate", "--repo", self.repo)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("b.md", result.stderr)
        self.assertIn("2 moved, 1 skipped", result.stdout)
        self.assertIn("NEW B", (self.inbox / "b.md").read_text())
        self.assertTrue((self.inbox / "a.md").exists())
        self.assertTrue((self.inbox / "claims" / "c.json").exists())
        self.assertTrue((old / "b.md").exists())
        self.assertTrue(old.exists())
        index = json.loads((self.inbox / "index.json").read_text())
        self.assertEqual(sorted(row["file"] for row in index["sessions"]), ["a.md", "b.md"])

    def test_migrate_removes_empty_old_dir(self):
        old = self.repo / ".agents" / "sessions"
        old.mkdir(parents=True)
        write_note(old / "a.md", "A")
        result = run("migrate", "--repo", self.repo)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(old.exists())
        self.assertTrue((self.inbox / "a.md").exists())

    def test_migrate_without_old_dir_exits_zero(self):
        result = run("migrate", "--repo", self.repo)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Nothing to migrate", result.stdout)


if __name__ == "__main__":
    unittest.main()
