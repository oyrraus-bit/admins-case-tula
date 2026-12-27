# ADMINS CASE TULA — backend

Node.js 20+, Express, PostgreSQL, Prisma. Это серверная основа проекта.

## Серверные возможности
- регистрация и вход по email, паролю и игровому нику;
- новый пользователь получает баланс 0;
- поиск пользователей по игровому нику или email;
- установка точного баланса выбранному аккаунту администратором;
- журналирование изменений баланса;
- кейсы, история открытий и одноразовое использование промокода каждым аккаунтом;
- серверный криптографический выбор награды;
- Helmet, CORS allowlist, rate limits и Zod validation.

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
Команда seed создаёт администратора из переменных окружения, два кейса, награды и исходные промокоды. Она не создаёт демо-пользователей и не меняет балансы существующих аккаунтов. Награды кейсов пересоздаются из исходной конфигурации при повторном seed. Перед production-применением миграций сделайте резервную копию БД.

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
После запуска API откройте `https://АДРЕС-API/admin.html`. Введите адрес API, войдите под учётной записью с ролью admin, найдите пользователя и задайте ему точный баланс.

## Подключение фронтенда
Фронтенд находится в `frontend/`. Если сайт и API работают на одном домене через reverse proxy, оставьте `<meta name="api-base" content="">`. Если фронтенд размещён отдельно, впишите в content полный HTTPS-адрес API, например `https://api.example.com`. В FRONTEND_ORIGINS укажите точный адрес сайта, без завершающего слеша.

Текущий исходный HTML был демо-страницей с локальным балансом; не используйте старый файл напрямую. Публиковать нужно только интегрированную версию из frontend после проверки.

## Важно
Это не production-аудит: перед публичным запуском нужны тесты, backup, мониторинг и проверка безопасности. Баланс — внутриигровые условные единицы; платежей и вывода денег здесь нет.
