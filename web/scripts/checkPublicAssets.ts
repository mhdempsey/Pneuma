import { readdirSync } from 'node:fs';

// Git ignores do not stop Next.js from shipping files in public/.
const privateName = /^(?:\.env(?:\..*)?|\.vercel|\.aws|\.ssh|credentials.*\.json|service-account.*\.json)$|\.(?:pem|key|db|sqlite|sqlite3)(?:-.*)?$/i;
const unsafe = readdirSync('public', { recursive: true, encoding: 'utf8' })
  .filter((path) => path.split(/[\\/]/).some((name) => privateName.test(name)));

if (unsafe.length) {
  throw new Error(`Move private configuration out of public/ before building: ${unsafe.join(', ')}`);
}
