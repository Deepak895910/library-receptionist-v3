import {generateKeyPairSync} from 'node:crypto';
const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const p=publicKey.export({format:'jwk'}),d=privateKey.export({format:'jwk'});
console.log('V3_PUSH_PUBLIC_KEY='+Buffer.concat([Buffer.from([4]),Buffer.from(p.x,'base64url'),Buffer.from(p.y,'base64url')]).toString('base64url'));
console.log('V3_PUSH_PRIVATE_KEY='+d.d);
console.log('V3_PUSH_SUBJECT=mailto:YOUR_ADMIN_EMAIL');
