// Build an isolated ASAR fixture only. No WWAxis install, signing or release.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPackageWithOptions } from '@electron/asar';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const lab = path.join(root, 'dist/csp1-lab');
const stage = fs.mkdtempSync(path.join(lab, 'fixture-'));
const copy = (from, to) => fs.cpSync(path.join(root, from), path.join(stage, to || from), { recursive: true });
copy('tests/csp1/probe.js', 'probe.js');
copy('desktop/axis-runtime.js');
copy('desktop/runtime');
copy('js/axis-v4.js');
copy('dist/csp1-lab/node_modules/koffi', 'node_modules/koffi');
copy('dist/csp1-lab/node_modules/@koromix/koffi-win32-x64', 'node_modules/@koromix/koffi-win32-x64');
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({
  name: 'wwaxis-csp1-lab', version: '0.0.0', main: 'probe.js'
}));
await createPackageWithOptions(stage, path.join(lab, 'app.asar'), { unpack: '**/*.node' });
if (path.dirname(stage) === lab && /^fixture-[a-z0-9]{6}$/i.test(path.basename(stage))) {
  fs.rmSync(stage, { recursive: true });
}
console.log('CSP-1 fixture ready:', lab);
