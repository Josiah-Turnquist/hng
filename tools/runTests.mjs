// Runs every test file, a few at a time, and says plainly which failed.
//   node tools/runTests.mjs            all of tests/*.test.js
//   node tools/runTests.mjs war bikes  only the files whose names hold one of these words
// Each file runs in its own process with a time limit. A file that fails is run
// once more by itself at the end: a test that only fails when the machine is
// busy passes then, and is listed as "passed on a second try" rather than
// hidden. The run fails if any file fails twice.
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';

const words = process.argv.slice(2);
const files = readdirSync('tests')
  .filter((f) => f.endsWith('.test.js') && (!words.length || words.some((w) => f.includes(w))))
  .sort();
const AT_ONCE = Math.max(1, Math.min(4, Number(process.env.TESTS_AT_ONCE) || availableParallelism() - 1));
const LIMIT = 15 * 60 * 1000;

function run(file) {
  return new Promise((done) => {
    const t0 = Date.now();
    let out = '';
    const p = spawn(process.execPath, ['--test', `tests/${file}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => p.kill('SIGKILL'), LIMIT);
    p.on('close', (code) => {
      clearTimeout(timer);
      done({ file, ok: code === 0, seconds: Math.round((Date.now() - t0) / 1000), out });
    });
  });
}

const t0 = Date.now();
const failed = [];
let next = 0;
let passed = 0;
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    while (next < files.length) {
      const r = await run(files[next++]);
      if (r.ok) passed++;
      else failed.push(r);
      console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.file} (${r.seconds} s)`);
    }
  }),
);

const twice = [];
const second = [];
for (const f of failed) {
  const r = await run(f.file);
  console.log(`${r.ok ? 'ok   on a second try, by itself:' : 'FAIL again, by itself:'} ${r.file} (${r.seconds} s)`);
  if (r.ok) second.push(f.file);
  else twice.push(r);
}

console.log(`\n${files.length} test files in ${Math.round((Date.now() - t0) / 1000)} s: ${passed + second.length} passed, ${twice.length} failed`);
if (second.length) console.log(`Passed only on a second try (a test that depends on the machine not being busy): ${second.join(', ')}`);
for (const r of twice) {
  // The lines that say what went wrong, without the thousands that passed.
  const bad = r.out
    .split('\n')
    .filter((l) => /^\s*(not ok|# fail|.*Error|\s+at |.*expected|.*actual|.*failureType)/.test(l))
    .slice(0, 60);
  console.log(`\n----- ${r.file} -----\n${bad.join('\n') || r.out.slice(-3000)}`);
}
process.exit(twice.length ? 1 : 0);
