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
assert.equal(hash, '621008afc4f5d59357fcf06ffa644dd5aade5e091bdc363742710445f73cdaf8', 'Revisá el JAR del wrapper.');
const config = readFileSync(wrapper + '.properties', 'utf8');
assert.match(config, /^distributionSha256Sum=4f2135b741f272acc88c168a52202a0a63fceee0cd61ee753da79694cd2b1e4b$/m);
assert.match(config, /^distributionUrl=https\\:\/\/services\.gradle\.org\/distributions\/gradle-9\.9\.3-bin\.zip$/m);
console.log('Índice, ejemplo de configuración y huellas de Gradle verificados.');
