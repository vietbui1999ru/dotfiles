"""The Pi AGENTS.md file is current."""
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
class GateRulesBlock(unittest.TestCase):
    def test_pi_agents_file_is_current(self):
        r = subprocess.run(["zsh", str(ROOT / "scripts" / "build-pi-agents"), "--check"],
                           cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__":
    unittest.main()
