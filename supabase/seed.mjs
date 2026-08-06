// Разовый скрипт: создаёт демо-сотрудников (auth.users + profiles).
// Запускать ЛОКАЛЬНО, не в браузере — использует service_role ключ.
//
// Использование:
//   SUPABASE_URL=https://xxx.supabase.co \
//   SUPABASE_SERVICE_ROLE_KEY=eyJ... \
//   node supabase/seed.mjs
//
// service_role ключ берётся в Supabase Dashboard → Project Settings → API
// (Project API keys → service_role, "secret"). НИКОГДА не кладите его в
// клиентский код или .env, который попадёт в браузер.

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = "https://koqhuyetgdptukyrfqap.supabase.co";
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error('Задайте переменные окружения SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

// ВАЖНО: по умолчанию Supabase Auth требует пароль от 6 символов,
// поэтому PIN-коды здесь — 6 цифр. Если хотите 4-значные PIN, как в
// исходном прототипе, уменьшите "Minimum password length" в
// Authentication → Providers → Email в панели Supabase, затем можно
// использовать более короткие PIN и здесь, и в реальном найме через UI.
const seedUsers = [
  { name: 'Администратор', username: 'admin', pin: '123456', role: 'admin' },
  { name: 'Айгерим Сатова', username: 'aigerim', pin: '111111', role: 'employee' },
  { name: 'Данияр Ахметов', username: 'daniyar', pin: '222222', role: 'employee' },
];

for (const u of seedUsers) {
  const email = `${u.username}@sim-reestr.internal`;
  const { data, error } = await admin.auth.admin.createUser({
    email, password: u.pin, email_confirm: true,
  });
  if (error) {
    console.error(`✗ ${u.username}: ${error.message}`);
    continue;
  }
  const { error: profErr } = await admin.from('profiles').insert({
    id: data.user.id, name: u.name, username: u.username, role: u.role, active: true,
  });
  if (profErr) {
    console.error(`✗ ${u.username}: профиль не создан — ${profErr.message}`);
  } else {
    console.log(`✓ ${u.username} создан (PIN ${u.pin})`);
  }
}
