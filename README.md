# SIM Реестр — версия на Supabase

Тот же интерфейс, но данные и бизнес-логика теперь живут в Supabase
(Postgres + Auth + Realtime), а не в браузере одного человека.

## Что изменилось по сравнению с локальной версией

- **Postgres-таблицы** вместо одного JSON-блока: `profiles`, `positions`
  (остатки+пороги), `shifts`, `movements`, `audit_log` — с RLS на каждой.
- **Вход по PIN сохранён как UX**, но под капотом это настоящий Supabase
  Auth: логин превращается в `username@sim-reestr.internal`, PIN — в
  пароль.
- **Вся бизнес-логика — атомарные RPC-функции на сервере** (`open_shift`,
  `submit_report`, `add_receipt`, `add_correction`, `cancel_movement` и
  т.д.), а не пересчёт остатка на клиенте. Это устраняет главный риск
  локальной версии: несколько планшетов, работающих параллельно, больше
  не могут рассинхронизировать остаток при одновременной записи —
  Postgres сериализует запись через `UPDATE`/`FOR UPDATE`.
- **Живая синхронизация между устройствами** через Supabase Realtime
  (вместо ручного обновления страницы).
- **Создание сотрудника** требует `service_role`-ключа (это создание
  записи в `auth.users`), поэтому вынесено в отдельную Edge Function,
  которая сама проверяет, что вызывающий — админ.

## Структура

```
sim-reestr-supabase/
├── supabase/schema.sql                  — таблицы, RLS, все RPC
├── supabase/functions/create-employee/  — Edge Function для найма
├── supabase/seed.mjs                    — разовый скрипт для демо-сотрудников
├── src/App.jsx                          — тот же UI/CSS, слой данных на Supabase
├── src/lib/db.js                        — обёртки над RPC + realtime-подписка
├── src/supabaseClient.js
└── .env.example
```

## Деплой: шаг за шагом

### 1. Создайте проект Supabase

На https://supabase.com → New Project. Сохраните пароль от БД в надёжном
месте (он не понадобится в коде, но нужен для прямого доступа к Postgres).

### 2. Примените схему

Supabase Dashboard → **SQL Editor** → вставьте содержимое `supabase/schema.sql`
целиком → Run. Это создаст таблицы, политики RLS, RPC-функции и 6 стартовых
позиций склада (Tele2/Altel × MNP/Замена/SP500, все с нулевым остатком).

Если в конце появится ошибка вида `relation "supabase_realtime" is already
member` — это нормально, просто пропустите последний блок (`alter
publication...`), Realtime уже включён по умолчанию.

### 3. Заполните `.env`

Supabase Dashboard → **Project Settings → API**:

```bash
cp .env.example .env
```

```
VITE_SUPABASE_URL=https://<ваш-проект>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon / public ключ>
```

### 4. Установите зависимости и запустите

```bash
npm install
npm run dev
```

Откроется экран входа — но список сотрудников будет пуст, пока не
выполните шаг 5.

### 5. Создайте демо-сотрудников

Нужен **service_role** ключ (Project Settings → API → Project API keys →
`service_role`, помечен как "secret"). **Никогда не кладите его в `.env`
фронтенда** — используйте только для разового запуска локально:

```bash
SUPABASE_URL=https://<ваш-проект>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service_role ключ> \
node supabase/seed.mjs
```

Создаст:

| Логин   | PIN    | Роль          |
|---------|--------|---------------|
| admin   | 123456 | Администратор |
| aigerim | 111111 | Сотрудник     |
| daniyar | 222222 | Сотрудник     |

> **Почему PIN теперь 6 цифр, а не 4, как раньше?** Supabase Auth по
> умолчанию требует пароль не короче 6 символов. Если хотите короткие
> 4-значные PIN — зайдите в Authentication → Providers → Email →
> **Minimum password length** и поставьте `4`, затем создавайте
> сотрудников с 4-значными PIN и через `seed.mjs`, и через раздел
> «Сотрудники» в самом приложении.

### 6. Разверните Edge Function (нужна для найма сотрудников из UI)

Понадобится [Supabase CLI](https://supabase.com/docs/guides/cli):

```bash
npx supabase login
npx supabase link --project-ref <ваш-project-ref>
npx supabase functions deploy create-employee
```

`project-ref` — это часть URL вашего проекта, `https://<project-ref>.supabase.co`.
Секреты (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`)
Supabase прокидывает в Edge Functions автоматически, вручную задавать не
нужно.

Без этого шага раздел «Сотрудники» → «Добавить» будет выдавать ошибку —
всё остальное (смены, склад, история, аудит) при этом работает.

## Тестирование

1. Войдите как `admin` (PIN `123456`).
2. Откройте вторую вкладку в режиме инкогнито, войдите как `aigerim`
   (PIN `111111`) — откройте смену, отправьте пару отчётов.
3. Вернитесь на вкладку admin — данные должны обновиться сами (Realtime),
   без нажатия «Обновить».
4. Проверьте: поступление и корректировку на складе, отмену операции в
   истории (остаток должен восстановиться), принудительное закрытие
   открытой смены с дашборда, добавление нового сотрудника (после
   деплоя Edge Function).

## Продакшен-сборка

```bash
npm run build
```

Статика в `dist/` — разместите на Netlify/Vercel/Cloudflare Pages/любом
статическом хостинге. `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` нужно
задать как переменные окружения сборки на хостинге (anon-ключ не
секретен — он и не должен быть, вся защита на стороне RLS/RPC).
