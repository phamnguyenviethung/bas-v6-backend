import { createInterface } from 'node:readline/promises';
import { emitKeypressEvents } from 'node:readline';
import { stdin, stdout } from 'node:process';

// Credentials stay in the terminal and never enter shell history or logs.
async function readPassword(): Promise<string> {
  stdout.write('Password (at least 8 characters): ');
  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise((resolve, reject) => {
    let password = '';
    const onKey = (text: string, key: { name?: string; ctrl?: boolean }) => {
      if (key.name === 'return' || (key.ctrl && key.name === 'c')) {
        stdin.off('keypress', onKey);
        stdin.setRawMode(false);
        stdin.pause();
        stdout.write('\n');
        if (key.ctrl) reject(new Error('Cancelled.'));
        else resolve(password);
      } else if (key.name === 'backspace') password = password.slice(0, -1);
      else if (text && !key.ctrl && !text.includes('\u001b')) password += text;
    };
    stdin.on('keypress', onKey);
  });
}

if (!stdin.isTTY) throw new Error('Run this command in an interactive terminal.');
const prompt = createInterface({ input: stdin, output: stdout });
const name = (await prompt.question('Admin name: ')).trim();
const email = (await prompt.question('Admin email: ')).trim();
prompt.close();
const password = await readPassword();
if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8)
  throw new Error('Enter a name, valid email and password of at least 8 characters.');

// A local bootstrap must not forward database failures to remote log transports.
const logger = (await import('../src/configs/logger.config')).default;
for (const transport of [...logger.transports]) if (transport.constructor.name !== 'Console') logger.remove(transport);
const { createStaff } = await import('../src/modules/staff/staff.service');
const { roles } = await import('../src/lib/db/schema/staff-schema');
const { eq } = await import('drizzle-orm');
const db = (await import('../src/lib/db/orm')).default;
try {
  // Server-side API only; no public bootstrap endpoint or signup is enabled.
  const [admin] = await db.select().from(roles).where(eq(roles.code, 'admin'));
  if (!admin) throw new Error('Run database migrations first.');
  await createStaff({ name, email, password, roleIds: [admin.id], isSuperAdmin: true });
  console.log('Super Admin created. You can now sign in to the dashboard.');
} catch {
  console.error('Could not create the admin. Check the database connection and whether the email is already used.');
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
