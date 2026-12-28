"""Tests for GenAI/scripts/claude-settings-render. Each test runs with HOME set to a temp
Linux-style home, so the rewrite is observable and the real ~/.claude and the
real dotfiles repo are never touched."""
import copy
import hashlib
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "claude-settings-render"

SOURCE = {
    "hooks": {"x": [{"command": "/Users/vietquocbui/dotfiles/scripts/hook --a"}]},
    "sandbox": {
        "enabled": True,
        "excludedCommands": [
            "/Users/vietquocbui/dotfiles/GenAI/scripts/focus switch *",
            "/Users/vietquocbui/dotfiles/GenAI/scripts/focus drop *",
        ],
        "filesystem": {
            "allowWrite": ["~/.pi"],
            "denyWrite": ["~/.claude/state/focus"],
        },
    },
}


class RenderTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.home = self.tmp / "home" / "tester"
        self.home.mkdir(parents=True)
        self.source = self.tmp / "source.json"
        self.source.write_text(json.dumps(SOURCE))
        self.target = self.home / ".claude" / "settings.json"
        self.state = self.home / ".local" / "state" / "claude-settings" / "rendered.sha256"

    def run_script(self, *extra, os_name="Linux", target=None):
        env = dict(os.environ, HOME=str(self.home), CLAUDE_SETTINGS_RENDER_OS=os_name)
        argv = [str(SCRIPT), "--source", str(self.source),
                "--target", str(target or self.target), "--state", str(self.state), *extra]
        return subprocess.run(argv, env=env, capture_output=True, text=True)

    def rendered(self):
        return json.loads(self.target.read_text())

    def test_prefix_rewritten_in_nested_strings(self):
        self.assertEqual(self.run_script().returncode, 0)
        out = self.rendered()
        home = str(self.home)
        self.assertEqual(out["hooks"]["x"][0]["command"], f"{home}/dotfiles/scripts/hook --a")
        self.assertEqual(out["sandbox"]["excludedCommands"][0],
                         f"{home}/dotfiles/GenAI/scripts/focus switch *")
        self.assertNotIn("/Users/", self.target.read_text())

    def test_added_paths_present_and_not_duplicated(self):
        self.run_script()
        self.run_script("--force")
        fs = self.rendered()["sandbox"]["filesystem"]
        for p in ("~/.cache/uv", "~/.claude/plans"):
            self.assertEqual(fs["allowWrite"].count(p), 1)
        self.assertEqual(fs["denyWrite"].count("~/.config/pi-sandbox"), 1)
        self.assertIn("~/.pi", fs["allowWrite"])

    def test_refuses_on_darwin(self):
        result = self.run_script(os_name="Darwin")
        self.assertEqual(result.returncode, 1)
        self.assertFalse(self.target.exists())

    def test_refuses_target_inside_repo(self):
        repo = self.home / "dotfiles"
        result = self.run_script(target=repo / "claude" / "settings.json")
        self.assertEqual(result.returncode, 1)
        self.assertIn("dotfiles repo", result.stderr)
        self.assertFalse((repo / "claude" / "settings.json").exists())

    def test_symlink_target_replaced_destination_untouched(self):
        dest = self.tmp / "dest.json"
        dest.write_text("{}\n")
        self.target.parent.mkdir(parents=True)
        self.target.symlink_to(dest)
        self.assertEqual(self.run_script().returncode, 0)
        self.assertFalse(self.target.is_symlink())
        self.assertEqual(dest.read_text(), "{}\n")
        self.assertIn("sandbox", self.rendered())

    def test_hand_edited_target_refused_with_diff(self):
        self.assertEqual(self.run_script().returncode, 0)
        self.target.write_text(self.target.read_text().replace('"enabled": true', '"enabled": true, "x": 1'))
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        self.assertIn("---", result.stdout)
        self.assertIn('"x": 1', result.stdout)

    def test_force_overwrites_and_keeps_prev(self):
        self.run_script()
        edited = self.target.read_text() + " "
        self.target.write_text(edited)
        result = self.run_script("--force")
        self.assertEqual(result.returncode, 0)
        self.assertEqual(self.target.with_name("settings.json.prev").read_text(), edited)
        self.assertEqual(self.rendered()["sandbox"]["enabled"], True)

    def test_second_run_is_silent_noop(self):
        self.run_script()
        result = self.run_script()
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout, "")
        self.assertEqual(result.stderr, "")

    def test_check_prints_line_and_exits_zero(self):
        result = self.run_script("--check")
        self.assertEqual(result.returncode, 0)
        self.assertIn("stale or hand-edited", result.stdout)
        self.assertFalse(self.target.exists())

    def test_refuses_when_sandbox_disabled(self):
        data = json.loads(self.source.read_text())
        data["sandbox"]["enabled"] = False
        self.source.write_text(json.dumps(data))
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        self.assertIn("sandbox.enabled", result.stderr)
        self.assertFalse(self.target.exists())

    def test_state_hash_recorded(self):
        self.run_script()
        self.assertEqual(self.state.read_text().strip(),
                         hashlib.sha256(self.target.read_bytes()).hexdigest())

    def test_refuses_duplicate_keys(self):
        self.source.write_text(
            '{"sandbox": {"enabled": true}, "sandbox": {"enabled": false}}')
        result = self.run_script()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("duplicate key", result.stderr)
        self.assertFalse(self.target.exists())


KIT_KEYS = ["ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS", "NODE_EXTRA_CA_CERTS",
            "ENABLE_TOOL_SEARCH", "CLAUDE_CODE_GATEWAY_HINT_HEADERS", "AI_GATEWAY_KEY_NOTE"]
KIT_MARKER = "AI_GATEWAY_KEY_NOTE"
SENTINEL = "SENTINEL-kit-secret-7f3a"


def canonical(data, kit_keys):
    """Test copy of the canonical formula from the contract."""
    doc = copy.deepcopy(data)
    env = doc.get("env")
    if isinstance(env, dict):
        for key in kit_keys:
            env.pop(key, None)
        if not env:
            doc.pop("env", None)
    text = json.dumps(doc, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


class LayersTest(unittest.TestCase):
    """Tests for --layers. Each test uses a temp HOME, so ~ and Path.home() resolve there."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.home = self.tmp / "home" / "tester"
        self.home.mkdir(parents=True)
        self.target = self.home / ".claude" / "settings.json"
        self.state = self.home / ".local" / "state" / "claude-settings" / "rendered.sha256"
        self.provenance = self.state.parent / "provenance.json"
        self.layers_file = self.home / ".config" / "claude-settings" / "layers.json"
        self.dotfiles_frag = self.home / "dotfiles" / "GenAI" / "claude" / ".claude" / "settings.json"
        self.harness_frag = self.home / "repos" / "agent-harness" / "claude" / "settings.fragment.json"
        self.write_json(self.dotfiles_frag, dotfiles_fragment())
        self.write_layers(standard_layers())

    def write_json(self, path, data):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, indent=2) + "\n")

    def write_layers(self, layers, version=1):
        self.write_json(self.layers_file, {"version": version, "layers": layers})

    def run_layers(self, *extra, layers_file=None, target=None, flag=True):
        env = dict(os.environ, HOME=str(self.home), CLAUDE_SETTINGS_RENDER_OS="Linux")
        argv = [str(SCRIPT), "--target", str(target or self.target),
                "--state", str(self.state)]
        if flag:
            argv += ["--layers", str(layers_file or self.layers_file)]
        argv += list(extra)
        return subprocess.run(argv, env=env, capture_output=True, text=True)

    def load_target(self):
        return json.loads(self.target.read_text())

    def kit(self, values):
        """Write kit values into the live env, as the company kit does in place."""
        data = self.load_target()
        data.setdefault("env", {}).update({KIT_MARKER: "note", **values})
        self.write_json(self.target, data)

    def render_with_kit(self, values):
        self.assertEqual(self.run_layers().returncode, 0)
        self.kit(values)
        result = self.run_layers()
        self.assertEqual(result.returncode, 0, result.stderr)
        return result

    def test_rank_company_over_dotfiles_over_harness(self):
        """Rank: company live_env > dotfiles > agent-harness; lost records each losing value."""
        self.write_json(self.dotfiles_frag, dotfiles_fragment(
            env={"ANTHROPIC_BASE_URL": "https://dot.example", "SHARED": "dotfiles"}))
        self.write_json(self.harness_frag, {"env": {"SHARED": "harness", "ONLY_HARNESS": "h"}})
        self.render_with_kit({"ANTHROPIC_BASE_URL": "https://gw.example"})
        env = self.load_target()["env"]
        self.assertEqual(env["ANTHROPIC_BASE_URL"], "https://gw.example")
        self.assertEqual(env["SHARED"], "dotfiles")
        self.assertEqual(env["ONLY_HARNESS"], "h")
        lost = json.loads(self.provenance.read_text())["lost"]
        self.assertIn({"key": "/env/ANTHROPIC_BASE_URL", "layer": "dotfiles", "winner": "company"}, lost)
        self.assertIn({"key": "/env/SHARED", "layer": "agent-harness", "winner": "dotfiles"}, lost)
        self.assertEqual(lost, sorted(lost, key=lambda e: (e["key"], e["layer"])))

    def test_type_conflict_recorded_in_lost(self):
        self.write_json(self.dotfiles_frag, dotfiles_fragment(theme={"name": "dark"}))
        self.write_json(self.harness_frag, {"theme": "light"})
        self.assertEqual(self.run_layers().returncode, 0)
        self.assertEqual(self.load_target()["theme"], {"name": "dark"})
        lost = json.loads(self.provenance.read_text())["lost"]
        self.assertEqual(lost, [{"key": "/theme", "layer": "agent-harness", "winner": "dotfiles"}])

    def test_plugin_dirs_joined_highest_first_with_dedup(self):
        home = str(self.home)
        self.write_json(self.dotfiles_frag, dotfiles_fragment(
            env={"CLAUDE_CODE_PLUGIN_DIRS": "~/x:/other"}))
        self.write_json(self.harness_frag, {"env": {
            "CLAUDE_CODE_PLUGIN_DIRS": f"{home}/x:~/y:"}})
        self.assertEqual(self.run_layers().returncode, 0)
        self.assertEqual(self.load_target()["env"]["CLAUDE_CODE_PLUGIN_DIRS"], "~/x:/other:~/y")
        lost = json.loads(self.provenance.read_text())["lost"]
        self.assertFalse([e for e in lost if e["key"].startswith("/env/CLAUDE_CODE_PLUGIN_DIRS")])

    def test_permissions_union_and_hooks_concatenated(self):
        self.write_json(self.dotfiles_frag, dotfiles_fragment(permissions={
            "allow": ["Bash(ls)", "Read"], "deny": ["Bash(rm)"]},
            hooks={"SessionStart": [{"matcher": "a"}]}))
        self.write_json(self.harness_frag, {
            "permissions": {"allow": ["Read", "Edit"], "deny": ["Bash(sudo)"]},
            "hooks": {"SessionStart": [{"matcher": "b"}]}})
        self.assertEqual(self.run_layers().returncode, 0)
        out = self.load_target()
        self.assertEqual(out["permissions"]["allow"], ["Bash(ls)", "Read", "Edit"])
        self.assertEqual(out["permissions"]["deny"], ["Bash(rm)", "Bash(sudo)"])
        self.assertEqual(out["hooks"]["SessionStart"], [{"matcher": "a"}, {"matcher": "b"}])
        lost = json.loads(self.provenance.read_text())["lost"]
        self.assertEqual(lost, [])

    def test_other_list_replaced_and_recorded(self):
        self.write_json(self.dotfiles_frag, dotfiles_fragment(enabledPlugins=["a"], same=["k"]))
        self.write_json(self.harness_frag, {"enabledPlugins": ["b", "c"], "same": ["k"]})
        self.assertEqual(self.run_layers().returncode, 0)
        out = self.load_target()
        self.assertEqual(out["enabledPlugins"], ["a"])
        lost = json.loads(self.provenance.read_text())["lost"]
        self.assertEqual(lost, [{"key": "/enabledPlugins", "layer": "agent-harness", "winner": "dotfiles"}])

    def test_object_below_nonobject_not_merged(self):
        """An object below a higher non-object is replaced, not merged; both entries are lost."""
        self.write_json(self.dotfiles_frag, dotfiles_fragment(a={"x": 1}))
        self.write_json(self.home / "mid.json", {"a": "s"})
        self.write_json(self.harness_frag, {"a": {"y": 2}})
        self.write_layers([
            {"name": "dotfiles", "path": "~/dotfiles/GenAI/claude/.claude/settings.json"},
            {"name": "mid", "path": "~/mid.json"},
            {"name": "agent-harness", "path": "~/repos/agent-harness/claude/settings.fragment.json"},
        ])
        self.assertEqual(self.run_layers().returncode, 0)
        self.assertEqual(self.load_target()["a"], {"x": 1})
        lost = json.loads(self.provenance.read_text())["lost"]
        self.assertEqual(lost, [
            {"key": "/a", "layer": "agent-harness", "winner": "dotfiles"},
            {"key": "/a", "layer": "mid", "winner": "dotfiles"},
        ])

    def test_absent_path_layer_skipped(self):
        self.write_json(self.dotfiles_frag, dotfiles_fragment())
        self.assertEqual(self.run_layers().returncode, 0)
        self.assertNotIn("agent-harness", self.target.read_text())
        prov = json.loads(self.provenance.read_text())
        by_name = {e["name"]: e for e in prov["layers"]}
        self.assertFalse(by_name["agent-harness"]["present"])
        self.assertTrue(by_name["dotfiles"]["present"])
        self.assertEqual([e["name"] for e in prov["layers"]], ["company", "dotfiles", "agent-harness"])

    def test_live_env_kit_values_kept_with_marker(self):
        self.render_with_kit({"ANTHROPIC_BASE_URL": "https://gw.example",
                              "ANTHROPIC_CUSTOM_HEADERS": SENTINEL})
        env = self.load_target()["env"]
        self.assertEqual(env["ANTHROPIC_BASE_URL"], "https://gw.example")
        self.assertEqual(env["ANTHROPIC_CUSTOM_HEADERS"], SENTINEL)
        prov = json.loads(self.provenance.read_text())
        self.assertTrue({e["name"]: e for e in prov["layers"]}["company"]["present"])

    def test_live_env_absent_without_marker(self):
        self.assertEqual(self.run_layers().returncode, 0)
        data = self.load_target()
        data.setdefault("env", {})["ANTHROPIC_BASE_URL"] = "https://gw.example"
        self.write_json(self.target, data)
        self.assertEqual(self.run_layers().returncode, 0)
        self.assertNotIn("ANTHROPIC_BASE_URL", self.load_target().get("env", {}))
        prov = json.loads(self.provenance.read_text())
        self.assertFalse({e["name"]: e for e in prov["layers"]}["company"]["present"])

    def test_bad_target_fails_and_writes_nothing(self):
        cases = {
            "no-parse": "{not json",
            "top-list": "[1, 2]",
            "env-string": '{"env": "text"}',
        }
        for label, content in cases.items():
            with self.subTest(case=label):
                self.target.parent.mkdir(parents=True, exist_ok=True)
                self.target.write_text(content)
                result = self.run_layers()
                self.assertEqual(result.returncode, 1)
                self.assertEqual(self.target.read_text(), content)
                self.assertFalse(self.state.exists())
                self.assertFalse(self.provenance.exists())
                self.assertFalse(self.target.with_name("settings.json.prev").exists())
                self.assertNotIn(content.strip(), result.stderr)
                self.target.unlink()

    def test_bad_target_parse_error_names_line_and_column(self):
        self.target.parent.mkdir(parents=True, exist_ok=True)
        self.target.write_text('{\n  "env": \n}')
        result = self.run_layers()
        self.assertEqual(result.returncode, 1)
        self.assertIn("line 3", result.stderr)
        self.assertIn("column", result.stderr)

    def test_redaction_on_refusal_and_force(self):
        self.render_with_kit({"ANTHROPIC_CUSTOM_HEADERS": SENTINEL})
        data = self.load_target()
        data["env"]["MY_NOTE"] = "hand-edited"
        self.write_json(self.target, data)
        refused = self.run_layers()
        self.assertEqual(refused.returncode, 1)
        self.assertNotIn(SENTINEL, refused.stdout)
        self.assertNotIn(SENTINEL, refused.stderr)
        self.assertIn("[live_env]", refused.stdout)
        forced = self.run_layers("--force")
        self.assertEqual(forced.returncode, 0)
        self.assertNotIn(SENTINEL, forced.stdout + forced.stderr)
        prev = self.target.with_name("settings.json.prev").read_text()
        self.assertNotIn(SENTINEL, prev)
        self.assertIn("[live_env]", prev)
        self.assertNotIn(SENTINEL, self.provenance.read_text())
        self.assertEqual(self.load_target()["env"]["ANTHROPIC_CUSTOM_HEADERS"], SENTINEL)

    def test_kit_only_change_not_refused(self):
        self.render_with_kit({"ANTHROPIC_BASE_URL": "https://old.example"})
        data = self.load_target()
        data["env"]["ANTHROPIC_BASE_URL"] = "https://new.example"
        self.write_json(self.target, data)
        result = self.run_layers()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.load_target()["env"]["ANTHROPIC_BASE_URL"], "https://new.example")

    def test_provenance_sha_matches_canonical_and_key_order_ignored(self):
        self.render_with_kit({"ANTHROPIC_BASE_URL": "https://gw.example"})
        first = json.loads(self.provenance.read_text())["sha256"]
        self.assertEqual(first, canonical(self.load_target(), KIT_KEYS))
        data = self.load_target()
        reordered = dict(reversed(list(data.items())))
        self.assertEqual(canonical(reordered, KIT_KEYS), canonical(data, KIT_KEYS))
        self.target.write_text(json.dumps(reordered, indent=4))
        result = self.run_layers()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(self.provenance.read_text())["sha256"], first)
        self.assertEqual(self.state.read_text().strip(), first)

    def test_bad_layer_file_writes_nothing(self):
        cases = {
            "duplicate-names": [
                {"name": "dotfiles", "path": "~/dotfiles/GenAI/claude/.claude/settings.json"},
                {"name": "dotfiles", "path": "~/repos/agent-harness/claude/settings.fragment.json"}],
            "path-and-live-env": [
                {"name": "company", "path": "~/x.json",
                 "live_env": {"marker": KIT_MARKER, "keys": KIT_KEYS}},
                {"name": "dotfiles", "path": "~/dotfiles/GenAI/claude/.claude/settings.json"}],
        }
        for label, layers in cases.items():
            with self.subTest(case=label):
                self.write_layers(layers)
                result = self.run_layers()
                self.assertEqual(result.returncode, 1)
                self.assertFalse(self.target.exists())
                self.assertFalse(self.state.exists())
                self.assertFalse(self.provenance.exists())
        self.write_layers(standard_layers(), version=2)
        result = self.run_layers()
        self.assertEqual(result.returncode, 1)
        self.assertFalse(self.target.exists())
        self.assertFalse(self.provenance.exists())

    def test_check_prints_stale_and_writes_nothing(self):
        self.assertEqual(self.run_layers().returncode, 0)
        self.kit({"ANTHROPIC_BASE_URL": "https://gw.example"})
        before = self.target.read_text()
        result = self.run_layers("--check")
        self.assertEqual(result.returncode, 0)
        self.assertIn("stale or hand-edited", result.stdout)
        self.assertEqual(self.target.read_text(), before)

    def test_bare_layers_flag_uses_home_default(self):
        self.write_layers(standard_layers())
        env = dict(os.environ, HOME=str(self.home), CLAUDE_SETTINGS_RENDER_OS="Linux")
        argv = [str(SCRIPT), "--target", str(self.target), "--state", str(self.state), "--layers"]
        result = subprocess.run(argv, env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(self.provenance.read_text())["layers"][0]["name"], "company")


def dotfiles_fragment(**extra):
    """Dotfiles layer with the sandbox shape of SOURCE so check_rendered passes."""
    data = {
        "sandbox": {
            "enabled": True,
            "excludedCommands": ["/Users/vietquocbui/dotfiles/GenAI/scripts/focus switch *"],
            "filesystem": {"allowWrite": ["~/.pi"], "denyWrite": ["~/.claude/state/focus"]},
        },
    }
    data.update(extra)
    return data


def standard_layers():
    return [
        {"name": "company", "live_env": {"marker": KIT_MARKER, "keys": KIT_KEYS}},
        {"name": "dotfiles", "path": "~/dotfiles/GenAI/claude/.claude/settings.json"},
        {"name": "agent-harness", "path": "~/repos/agent-harness/claude/settings.fragment.json"},
    ]


if __name__ == "__main__":
    unittest.main()
