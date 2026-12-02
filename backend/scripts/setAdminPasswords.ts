import bcrypt from 'bcryptjs';
import readline from 'readline';
import { Writable } from 'stream';
import { env } from '../config/env.ts';
import { ecommerceDb } from '../database/ecommerceDb.ts';
import { phishingDb } from '../database/phishingDb.ts';

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    let muted = false;
    const mutableStdout = new Writable({
      write(chunk, _encoding, callback) {
        if (!muted) {
          process.stdout.write(chunk);
        }
        callback();
      },
    });

    const rl = readline.createInterface({
      input: process.stdin,
      output: mutableStdout,
      terminal: true,
    });

    process.stdout.write(question);
    muted = true;
    rl.question('', (answer) => {
      muted = false;
      process.stdout.write('\n');
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function main() {
  console.log('=== Secure Administrator Password Setup ===');
  console.log('Input is hidden. Passwords must be at least 8 characters.\n');

  const ecomTargetEmail = env.ecommerceAdminEmail;
  const phishTargetEmail = env.phishingAdminEmail;

  const ecomPass = await promptHidden(
    `Enter new password for Kanso Goods admin (${ecomTargetEmail}): `
  );
  if (ecomPass.length < 8) {
    console.error('Error: Kanso Goods admin password must be at least 8 characters.');
    process.exit(1);
  }
  const ecomConfirm = await promptHidden('Confirm Kanso Goods admin password: ');
  if (ecomPass !== ecomConfirm) {
    console.error('Error: Kanso Goods passwords do not match.');
    process.exit(1);
  }

  const phishPass = await promptHidden(
    `Enter new password for AegisMail admin (${phishTargetEmail}): `
  );
  if (phishPass.length < 8) {
    console.error('Error: AegisMail admin password must be at least 8 characters.');
    process.exit(1);
  }
  const phishConfirm = await promptHidden('Confirm AegisMail admin password: ');
  if (phishPass !== phishConfirm) {
    console.error('Error: AegisMail passwords do not match.');
    process.exit(1);
  }

  const now = new Date().toISOString();
  const ecomHash = bcrypt.hashSync(ecomPass, 10);
  const phishHash = bcrypt.hashSync(phishPass, 10);

  const ecomExisting = ecommerceDb
    .prepare('SELECT id FROM users WHERE email = ?')
    .get(ecomTargetEmail) as { id: number } | undefined;

  let ecomChanges = 0;
  if (ecomExisting) {
    ecomChanges = Number(
      ecommerceDb
        .prepare("UPDATE users SET password_hash = ?, role = 'admin' WHERE id = ?")
        .run(ecomHash, ecomExisting.id).changes
    );
  } else {
    ecomChanges = Number(
      ecommerceDb
        .prepare(
          `INSERT INTO users (name, email, password_hash, role, address, phone, created_at)
           VALUES ('Store Operations Admin', ?, ?, 'admin', '', '', ?)`
        )
        .run(ecomTargetEmail, ecomHash, now).changes
    );
  }

  const phishExisting = phishingDb
    .prepare('SELECT id FROM users WHERE email = ?')
    .get(phishTargetEmail) as { id: number } | undefined;

  let phishChanges = 0;
  if (phishExisting) {
    phishChanges = Number(
      phishingDb
        .prepare("UPDATE users SET password_hash = ?, role = 'admin' WHERE id = ?")
        .run(phishHash, phishExisting.id).changes
    );
  } else {
    phishChanges = Number(
      phishingDb
        .prepare(
          `INSERT INTO users (name, email, password_hash, role, created_at)
           VALUES ('AegisMail Security Admin', ?, ?, 'admin', ?)`
        )
        .run(phishTargetEmail, phishHash, now).changes
    );
  }

  ecommerceDb
    .prepare(
      `INSERT INTO security_events (actor_email, event_type, severity, details, ip_address, created_at)
       VALUES (?, 'ADMIN_PASSWORD_UPDATED', 'INFO', 'E-Commerce administrator password updated via secure setup script.', 'cli', ?)`
    )
    .run(ecomTargetEmail, now);

  phishingDb
    .prepare(
      `INSERT INTO security_logs (actor_email, event_type, severity, details, ip_address, created_at)
       VALUES (?, 'ADMIN_PASSWORD_UPDATED', 'INFO', 'AegisMail administrator password updated via secure setup script.', 'cli', ?)`
    )
    .run(phishTargetEmail, now);

  console.log(
    `\nUpdated Kanso Goods admin records: ${ecomChanges}, AegisMail admin records: ${phishChanges}.`
  );
}

main().catch((err) => {
  console.error('Setup failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
