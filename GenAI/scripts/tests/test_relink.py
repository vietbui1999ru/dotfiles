"""Tests for relink, against a temp home. Run: python3 GenAI/scripts/tests/test_relink.py"""
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

RELINK = Path(__file__).resolve().parents[1] / "relink"


class RelinkTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.home = Path(self._tmp.name).resolve()
        self.dot = self.home / "dotfiles"
        for name in ("GenAI/claude/.claude/CLAUDE.md", "GenAI/shared/skills/pele/SKILL.md", "GenAI/scripts/jw",
                     "scripts/redact", "GenAI/herdr-app/mods/pi-fleet/main.js", "herdr-app/mods/leader/main.js",
                     "zsh/.zsh/aliases.zsh", "GenAI/zsh/.zsh/headroom.zsh", ".claude/worktrees/x/scripts/jw"):
            (self.dot / name).parent.mkdir(parents=True, exist_ok=True)
            (self.dot / name).write_text(name)
        self.cfg = self.home / "cfg"
        self.cfg.mkdir()

    def link(self, name, target):
        path = self.cfg / name
        path.symlink_to(target)
        return path

    def run_relink(self, *args):
        result = subprocess.run([str(RELINK), *args], capture_output=True, text=True,
                                env={**os.environ, "HOME": str(self.home)})
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return result.stdout

    def snapshot(self):
        return {p.name: os.readlink(p) if p.is_symlink() else p.read_text() for p in self.cfg.iterdir()}

    def test_dry_run_apply_and_undo(self):
        absolute = self.link("claude-md", self.dot / "claude/.claude/CLAUDE.md")
        relative = self.link("headroom.zsh", "../dotfiles/zsh/.zsh/headroom.zsh")
        folder = self.link("pi-fleet", "../dotfiles/herdr-app/mods/pi-fleet")
        script = self.link("jw", self.dot / "scripts/jw")
        before = self.snapshot()

        out = self.run_relink(str(self.cfg))
        self.assertIn(f"{absolute}: {self.dot}/claude/.claude/CLAUDE.md -> {self.dot}/GenAI/claude/.claude/CLAUDE.md", out)
        self.assertEqual(self.snapshot(), before)

        self.run_relink("--apply", str(self.cfg))
        self.assertEqual(os.readlink(absolute), str(self.dot / "GenAI/claude/.claude/CLAUDE.md"))
        self.assertEqual(os.readlink(relative), "../dotfiles/GenAI/zsh/.zsh/headroom.zsh")
        self.assertEqual(os.readlink(folder), "../dotfiles/GenAI/herdr-app/mods/pi-fleet")
        self.assertEqual(os.readlink(script), str(self.dot / "GenAI/scripts/jw"))
        self.assertEqual(relative.read_text(), "GenAI/zsh/.zsh/headroom.zsh")
        self.assertIn("0 links to change", self.run_relink(str(self.cfg)))

        undo_file = next((self.home / ".local/state/genai-relink").iterdir())
        self.run_relink("--undo", str(undo_file))
        self.assertEqual(self.snapshot(), before)

    def test_a_repo_file_that_is_a_link_itself_is_not_skipped(self):
        agent = self.dot / "GenAI/claude/.claude/agents/scout.md"
        agent.parent.mkdir()
        agent.symlink_to("../../../shared/skills/pele/SKILL.md")
        link = self.link("scout.md", "../dotfiles/claude/.claude/agents/scout.md")
        self.run_relink("--apply", str(self.cfg))
        self.assertEqual(os.readlink(link), "../dotfiles/GenAI/claude/.claude/agents/scout.md")

    def test_a_repo_link_with_a_missing_target_is_still_repointed(self):
        (self.dot / "GenAI/claude/.claude/keybindings.json").symlink_to("../../../../repos/llm-wiki/keybindings.json")
        link = self.link("keybindings.json", "../dotfiles/claude/.claude/keybindings.json")
        self.run_relink("--apply", str(self.cfg))
        self.assertEqual(os.readlink(link), "../dotfiles/GenAI/claude/.claude/keybindings.json")

    def test_a_link_to_a_link_stays_as_it_is(self):
        first = self.link("pele", self.dot / "shared/skills/pele")
        (self.cfg / "skills").mkdir()
        second = self.cfg / "skills/pele"
        second.symlink_to("../pele")
        self.run_relink("--apply", str(self.cfg))
        self.assertEqual(os.readlink(first), str(self.dot / "GenAI/shared/skills/pele"))
        self.assertEqual(os.readlink(second), "../pele")

    def test_everything_else_is_left_alone(self):
        self.link("aliases.zsh", "../dotfiles/zsh/.zsh/aliases.zsh")
        self.link("leader", self.dot / "herdr-app/mods/leader")
        self.link("worktree", self.dot / ".claude/worktrees/x/scripts/jw")
        self.link("worktree-gone", self.dot / ".claude/worktrees/y/scripts/jw")
        self.link("elsewhere", "/nowhere/dotfiles/scripts/jw")
        self.link("already", self.dot / "GenAI/scripts/jw")
        gone = self.link("gone", self.dot / "launchd/old.plist")
        (self.cfg / "real").write_text(str(self.dot / "scripts/jw"))
        before = self.snapshot()
        out = self.run_relink("--apply", str(self.cfg))
        self.assertEqual(self.snapshot(), before)
        self.assertIn(f"left {gone}:", out)
        self.assertIn("0 links changed, 1 left", out)

    def test_a_leftover_old_folder_is_reported(self):
        (self.dot / "herdr-app/mods/pi-fleet").mkdir()
        link = self.link("pi-fleet", self.dot / "herdr-app/mods/pi-fleet")
        self.assertIn(f"left {link}:", self.run_relink("--apply", str(self.cfg)))
        self.assertEqual(os.readlink(link), str(self.dot / "herdr-app/mods/pi-fleet"))


if __name__ == "__main__":
    unittest.main()
