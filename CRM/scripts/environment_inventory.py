#!/usr/bin/env python3
"""Read-only configuration inventory. Never imports app code or emits values.

Run with --crm <repository> --core <repository>. JSON output is evidence of
local presence only, never deployment configuration or successful integration.
No .env is evaluated/sourced; service-account files are never opened.
"""
import argparse
import json
import os
from pathlib import Path
import re

SKIP_DIRS = {'.git', 'node_modules', '.next', 'dist', '.venv', 'venv', '__pycache__', 'scratch', 'coverage', '.vercel'}
SOURCE_EXTENSIONS = {'.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.py', '.sh', '.toml', '.yml', '.yaml'}
ENV_REF = re.compile(r'\b(?:process\.env|import\.meta\.env|env)\.([A-Z][A-Z0-9_]*)|(?:process\.env|import\.meta\.env|os\.environ)\[\s*[\x22\x27]([A-Z][A-Z0-9_]*)[\x22\x27]|(?:os\.getenv|os\.environ\.get|Deno\.env\.get)\(\s*[\x22\x27]([A-Z][A-Z0-9_]*)[\x22\x27]')
ASSIGNMENT = re.compile(r'^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$')


def env_presence(text):
    """Return variable names and states only; quoted multiline bodies stay private."""
    found = {}
    quote = None
    for line in text.splitlines():
        if quote:
            if re.search(r'(?<!\\)' + re.escape(quote), line):
                quote = None
            continue
        match = ASSIGNMENT.match(line)
        if not match:
            continue
        name, raw = match.groups()
        raw = raw.strip()
        if raw.startswith(('"', "'")):
            delimiter = raw[0]
            end = re.search(r'(?<!\\)' + re.escape(delimiter), raw[1:])
            if end is None:
                quote = delimiter
                found[name] = 'multiline-present-unverified'
                continue
            value = raw[1:end.start() + 1].strip()
        else:
            value = re.split(r'\s+#', raw, maxsplit=1)[0].strip()
            if value.startswith('#'):
                value = ''
        if not value:
            found[name] = 'empty'
        elif re.search(r'\$\{?[A-Za-z_]', value):
            found[name] = 'unresolved-reference'
        elif re.match(r'(?i)(your[-_]|replace[-_]|change[-_]?me|<|placeholder)', value):
            found[name] = 'placeholder'
        else:
            found[name] = 'nonempty-unverified'
    return found


def inspect_repository(root, runtime):
    root = Path(root).resolve()
    refs, local_files, examples = {}, {}, {}
    for parent, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS)
        for name in sorted(files):
            path = Path(parent) / name
            if path.is_symlink():
                continue
            relative = str(path.relative_to(root))
            if name.startswith('.env'):
                target = examples if 'example' in name or 'sample' in name else local_files
                target[relative] = env_presence(path.read_text())
            elif path.suffix in SOURCE_EXTENSIONS and not any(part in relative for part in ('.test.', '.spec.', '__tests__')) and name != Path(__file__).name and not name.startswith('test_environment_inventory'):
                try:
                    source = path.read_text()
                    lines = source.splitlines()
                except UnicodeError:
                    continue
                constants = dict(re.findall(r'\bconst\s+([A-Z][A-Z0-9_]*)\s*=\s*[\x22\x27]([A-Z][A-Z0-9_]*)[\x22\x27]', source))
                for number, line in enumerate(lines, 1):
                    if line.lstrip().startswith(('//', '#', '*')):
                        continue
                    for match in ENV_REF.finditer(line):
                        key = next(v for v in match.groups() if v)
                        refs.setdefault(key, []).append(f'{relative}:{number}')
                    for symbol in re.findall(r'\bprocess\.env\[([A-Z][A-Z0-9_]*)\]', line):
                        if symbol in constants:
                            refs.setdefault(constants[symbol], []).append(f'{relative}:{number}')
    names = set(refs)
    for values in (*local_files.values(), *examples.values()):
        names.update(values)
    variables = []
    for name in sorted(names):
        variables.append({
            'name': name,
            'source_references': sorted(set(refs.get(name, []))),
            'runtime_present': bool(runtime.get(name, '').strip()),
            'local_files': {path: fields[name] for path, fields in local_files.items() if name in fields},
            'example_files': [path for path, fields in examples.items() if name in fields],
            'deployment_configured': 'unknown',
            'integration_validated': False,
            'environment': 'unverified',
        })
    return variables


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--crm', required=True, type=Path)
    parser.add_argument('--core', required=True, type=Path)
    args = parser.parse_args()
    result = {'scope': 'Local static source and presence inspection only; no credential use or network requests.',
              'crm': inspect_repository(args.crm, os.environ),
              'core': inspect_repository(args.core, os.environ)}
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
