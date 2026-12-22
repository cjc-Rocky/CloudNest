/**
 * The electron-builder `portable` target unpacks the app into %TEMP% and immediately
 * launches it. Electron 43+ then performs an AppContainer directory-access check.
 * On machines where the unpack directory's inherited ACL lacks ALL APPLICATION PACKAGES,
 * that check aborts with 0x80000003.
 *
 * electron-builder has a hook for NSIS installers but none for the portable stub, so
 * this build step adds one `icacls` call to its bundled portable.nsi template before
 * packaging. Only read+execute is granted, and only on the freshly extracted temp
 * directory; the stub removes that directory again when the app exits.
 *
 * Safe to run repeatedly. Run automatically by `npm run dist` (and manually here).
 */
import fs from 'node:fs';
import path from 'node:path';

const template = path.join(
  process.cwd(),
  'node_modules',
  'app-builder-lib',
  'templates',
  'nsis',
  'portable.nsi',
);

if (!fs.existsSync(template)) {
  throw new Error(`portable.nsi not found: ${template}. Run npm install first.`);
}

let content = fs.readFileSync(template, 'utf8');
const marker = 'CLOUDNEST_APP_CONTAINER_ACL';
if (content.includes(marker)) {
  console.log('portable.nsi already patched');
  process.exit(0);
}

const target = '\tExecWait "$INSTDIR\\${APP_EXECUTABLE_FILENAME} $R0" $0';
if (!content.includes(target)) {
  throw new Error('Unsupported electron-builder portable.nsi layout; cannot add the ACL launch fix.');
}

const injection = [
  '  ; CLOUDNEST_APP_CONTAINER_ACL: let Electron 43+ sandboxed children read the extracted tree.',
  '  nsExec::ExecToLog \'icacls "$INSTDIR" /grant "*S-1-15-2-1:(OI)(CI)(RX)" "*S-1-15-2-2:(OI)(CI)(RX)" /T /C /Q\'',
  '  Pop $0',
  '',
  '',
].join('\n');

content = content.replace(target, injection + target);
fs.writeFileSync(template, content, 'utf8');
console.log('Patched electron-builder portable.nsi with AppContainer ACL fix');
