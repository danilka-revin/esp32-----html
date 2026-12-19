#!/usr/bin/env node
/* Подписывает APK схемами v1 (JAR), v2 и v3 — чистый TypeScript,
   без Android SDK. Ключ берётся из JKS-хранилища (см. build_apk.sh). */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ApkSigner, SigningKey, convertToPEM } from 'apk_sign_ts';

const here = dirname(fileURLToPath(import.meta.url));
const [inApk, outApk] = process.argv.slice(2);
if (!inApk || !outApk) {
  console.error('usage: sign_apk.mjs <in.apk> <out.apk>');
  process.exit(1);
}

const keystore = join(here, 'vendor', 'stampcontrol.keystore');
const password = 'stamp2026';

const apk = new Uint8Array(readFileSync(inApk));
const { privateKey, certificate } = await convertToPEM(
  new Uint8Array(readFileSync(keystore)), password, 'jks'
);

const signer = new ApkSigner({ signingKey: SigningKey.fromPEM(privateKey, certificate) });
const { signedApk } = await signer.sign(apk);
writeFileSync(outApk, signedApk);
console.log(`signed: ${outApk} (${signedApk.length} bytes)`);
