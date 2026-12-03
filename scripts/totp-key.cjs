// Makes the key that encrypts agents' authenticator secrets. Run once on your own computer: npm run totp:key
// Put the value in Vercel (Settings > Environment Variables) as TOTP_ENC_KEY, then redeploy.
// Keep it out of the code, chat and email. If it changes, every agent has to set up their code again.
const crypto = require('crypto');
console.log('');
console.log('TOTP_ENC_KEY=' + crypto.randomBytes(48).toString('base64url'));
console.log('');
