/**
 * Guards against a crash found in the simulator: a React hook written below an
 * early `return` in a screen ("Rendered fewer hooks than expected" the moment
 * the early return is taken, which for Recovery was the "Feeling unwell? Stop
 * now" button).
 *
 * The project has no lint step, so this reads the source of every component
 * and hook and fails if a hook call sits after a top-level early return.
 */
import * as fs from 'fs';
import * as path from 'path';

const SRC = path.join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/** Hook calls that come after an early return, as "file:line". */
export function hooksAfterEarlyReturn(file: string, text: string): string[] {
  const found: string[] = [];
  const lines = text.split('\n');
  let inside = false; // inside a top-level component or hook
  let returned = false; // an early return has been seen in it
  let openIf = false; // inside a top-level `if (...) {` block
  lines.forEach((line, i) => {
    const start = /^(export )?(default )?(async )?function ([A-Z]\w*|use[A-Z]\w*)\b/.test(line) || /^(export )?const ([A-Z]\w*|use[A-Z]\w*)\b.*=>\s*\{$/.test(line);
    if (start) {
      inside = true;
      returned = false;
      openIf = false;
      return;
    }
    if (!inside) return;
    if (/^\}/.test(line)) {
      inside = false;
      return;
    }
    if (/^ {2}if \(.*\) return\b/.test(line)) returned = true;
    if (/^ {2}if \(.*\) \{$/.test(line)) openIf = true;
    if (openIf && /^ {4}return\b/.test(line)) returned = true;
    if (/^ {2}\}/.test(line)) openIf = false;
    if (returned && /^ {2}(const .*= )?(React\.)?use[A-Z]\w*\(/.test(line)) found.push(`${path.relative(SRC, file)}:${i + 1}`);
  });
  return found;
}

describe('hooks stay above early returns', () => {
  it('spots the mistake in a small example', () => {
    const bad = ['export function Screen() {', '  const [a] = useState(0);', '  if (a) {', '    return null;', '  }', '  useEffect(() => {}, []);', '  return null;', '}'].join('\n');
    expect(hooksAfterEarlyReturn(path.join(SRC, 'x.tsx'), bad)).toEqual(['x.tsx:6']);
    const good = ['export function Screen() {', '  const [a] = useState(0);', '  useEffect(() => {}, []);', '  if (a) return null;', '  return null;', '}'].join('\n');
    expect(hooksAfterEarlyReturn(path.join(SRC, 'x.tsx'), good)).toEqual([]);
  });

  it('finds none in the app', () => {
    const files = sourceFiles(SRC);
    expect(files.length).toBeGreaterThan(50);
    expect(files.flatMap((f) => hooksAfterEarlyReturn(f, fs.readFileSync(f, 'utf8')))).toEqual([]);
  });
});
