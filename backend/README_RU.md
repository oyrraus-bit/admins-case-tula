# ADMINS CASE TULA — backend

Node.js 20+, Express, PostgreSQL, Prisma. Это серверная основа, а не уже запущенный сайт.

## Уже предусмотрено
- регистрация и вход, роли user/admin;
- новый пользователь получает баланс 0;
- поиск пользователей по игровому нику или email;
- установка точного баланса выбранному пользователю через админский API;
- журналирование изменений баланса;
- кейсы, история открытий и одноразовые промокоды;
- выбор награды на сервере через криптографический генератор;
- Helmet, CORS allowlist, rate limits и Zod validation.

## Важно
Текущий HTML сайта ещё использует localStorage и НЕ подключён к API. Для реального запуска фронтенд нужно отдельно переделать на API. Это не production-аудит: перед публикацией нужны тесты, backup, мониторинг и проверка безопасности. Баланс — внутриигровые условные единицы; платежей и вывода денег здесь нет.

## Переменные окружения
Скопируйте .env.example в .env и задайте DATABASE_URL, два разных случайных JWT-секрета длиной от 32 символов, FRONTEND_ORIGINS, ADMIN_EMAIL и уникальный ADMIN_PASSWORD длиной от 14 символов. Не публикуйте .env и не отправляйте секреты в чат.

## Запуск новой базы
```bash
npm install
npx prisma generate
npm run db:migrate
npm run db:seed
npm start
```
Перед production-применением миграций сделайте резервную копию БД.

## API
- POST /api/auth/register — {email,password,gameNick}
- POST /api/auth/login — {email,password}
- POST /api/auth/refresh и /api/auth/logout
- GET /api/auth/me
- GET /api/cases
- POST /api/promos/validate
- POST /api/cases/:caseId/open
- GET /api/history
- GET /api/admin/users?q=ник — только admin
- PUT /api/admin/users/:id/balance — {balance,note}, только admin
- POST /api/admin/users/:id/balance — {amount,note}, только admin

## Админка балансов
Файл public/admin.html. Разместите его на HTTPS-хостинге, введите адрес API и войдите под учётной записью с ролью admin. Найдите пользователя и задайте ему точный новый баланс.

## Миграции
Первая миграция создаёт все таблицы. Вторая меняет DEFAULT баланса на 0 и не обнуляет существующие балансы. Если ваша база создана ранее вне Prisma Migrate, не запускайте migrate deploy вслепую — сначала нужно согласовать baseline.
