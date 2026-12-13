import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const archivos = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const privado = /(^|\/)(sesion_bot[^/]*\/|creds[^/]*\.json$|grupo[^/]*\.json(?:\.tmp)?$|\.env(?!\.example$)(?:\.|$)|keystore\.properties$|local\.properties$)|\.(?:apk|aab|p12|pfx|dpapi|key|pem|keystore|jks|log)$/i;
assert(!archivos.some(nombre => privado.test(nombre)), 'El índice incluye datos locales o material de firma.');
assert(!/^\s*WA_ADMIN_NUMBER\s*=\s*\+?\d/m.test(readFileSync('.env.example', 'utf8')), 'Dejá el número del ejemplo vacío.');
const wrapper = 'android/gradle/wrapper/gradle-wrapper';
const hash = createHash('sha256').update(readFileSync(wrapper + '.jar')).digest('hex');
assert.equal(hash, '81a82aaea5abcc8ff68b3dfcb58b3c3c429378efd98e7433460610fecd7ae45f', 'Revisá el JAR del wrapper.');
const config = readFileSync(wrapper + '.properties', 'utf8');
assert.match(config, /^distributionSha256Sum=20f1b1176237254a6fc204d8434196fa11a4cfb387567519c61556e8710aed78$/m);
assert.match(config, /^distributionUrl=https\\:\/\/services\.gradle\.org\/distributions\/gradle-8\.13-bin\.zip$/m);
console.log('Índice, ejemplo de configuración y huellas de Gradle verificados.');
