import json
from pathlib import Path
import tempfile
import unittest

from environment_inventory import env_presence, inspect_repository


class EnvironmentInventoryTests(unittest.TestCase):
    def test_values_and_multiline_contents_never_escape(self):
        result = env_presence('KEY=private-sentinel\nJSON="{\nFAKE_SECRET=private-sentinel\n}"\nEMPTY=\nQUOTED=""\nREF=${KEY}\nEXAMPLE=your-key\n')
        self.assertEqual(result, {'KEY': 'nonempty-unverified', 'JSON': 'multiline-present-unverified', 'EMPTY': 'empty', 'QUOTED': 'empty', 'REF': 'unresolved-reference', 'EXAMPLE': 'placeholder'})
        self.assertNotIn('private-sentinel', json.dumps(result))

    def test_examples_runtime_and_actual_files_remain_distinct(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / '.env.local').write_text('TOKEN=private-sentinel\n')
            (root / '.env.example').write_text('ONLY_EXAMPLE=your-key\n')
            (root / 'app.ts').write_text("const CONFIG_NAME = 'INDIRECT'; const a = process.env.TOKEN; const b = env.ONLY_EXAMPLE; const c = process.env['MISSING']; const d = process.env[CONFIG_NAME];")
            result = {r['name']: r for r in inspect_repository(root, {'TOKEN': 'runtime-private-sentinel'})}
            self.assertTrue(result['TOKEN']['runtime_present'])
            self.assertEqual(result['ONLY_EXAMPLE']['local_files'], {})
            self.assertEqual(result['MISSING']['source_references'], ['app.ts:1'])
            self.assertEqual(result['INDIRECT']['source_references'], ['app.ts:1'])
            self.assertEqual(result['TOKEN']['deployment_configured'], 'unknown')
            self.assertFalse(result['TOKEN']['integration_validated'])
            self.assertNotIn('private-sentinel', json.dumps(result))

    def test_does_not_read_service_account_json_or_generated_bundles(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'service-account.json').write_text('{"private_key": "private-sentinel"}')
            (root / 'scratch').mkdir()
            (root / 'scratch' / 'bundle.js').write_text('process.env.GENERATED')
            self.assertEqual(inspect_repository(root, {}), [])


if __name__ == '__main__':
    unittest.main()
