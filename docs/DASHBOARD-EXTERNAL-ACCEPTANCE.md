# Внешний тестовый стенд веб-панели DCA800

Статус: подготовка конфигурации, не развёртывание. Только новые синтетические ресурсы. Не использовать production Worker, D1, токены, cron или Telegram. Реальная авторизация владельца (MFA) и доверенный gateway пока не реализованы; этот вход предназначен для контролируемой операторской HTTP-приёмки, а не для публичного входа с телефона.

## 1. Изоляция

В Cloudflare создать отдельный Worker с именем dca800-dashboard-test и две **новые** пустые D1: dca800-dashboard-test-ledger и dca800-dashboard-test-monitor. Сверить два различных database_id с карточкой ресурсов, не брать ID из рабочего Worker. Временный конфиг хранить вне Git. Образец: [wrangler.dashboard-test.example.json](../cloudflare/wrangler.dashboard-test.example.json). Путь main в образце относительно каталога cloudflare; при переносе конфига разрешить путь к тому же модулю. Не использовать wrangler.example.json (он относится к другой точке входа). Не запускать деплой образца как есть: в нём нет действительных ID, маршрута или секретов.

Настроить отдельный HTTPS hostname и Cloudflare Access с политикой deny by default, доступ только владельцу и выделенному операторскому сервисному токену. До привязки маршрута проверить защиту; workers.dev и preview URLs отключены; cron отсутствует. Никаких маршрутов рабочего бота. Если защищённый hostname, доступ или бесплатный ресурс отсутствуют — остановиться, ничего не покупать. Проверить реальные правила и лимиты в панели Cloudflare перед применением.

## 2. Схемы и конфигурация

В ledger D1 последовательно применить SQL из cloudflare/: trade-ledger-schema, development-ledger-account-schema, budget-store-schema, cash-store-schema, dashboard-rate-schema, dashboard-browser-security-schema, capital-confirm-schema. В monitor D1: trade-ledger-schema, development-ledger-account-schema, schema, operational-telemetry-schema. В обе базы после проверки пустой истории вставить ровно одну отметку `INSERT INTO dev_ledger_account VALUES (1,'dca800-dashboard-test');`. Метка неизменяемая. Не применять к существующим базам. Данные наполнить только синтетическими операциями через штатные хранилища, по образцу scripts/check-development-dashboard.mjs.

DEV_BROWSER_ORIGIN — точный согласованный HTTPS origin без пути. DEV_BROWSER_CONFIG_JSON — JSON-секрет, не открытая переменная. Значения: synthetic=true, accountId=dca800-dashboard-test, ownerId=test-owner, origin совпадает с DEV_BROWSER_ORIGIN, signingKey и gatewayToken — два независимых случайных 32-байтных base64url значения без padding; ttlSeconds=900; settingsEnabled=false при первом допуске; modelLevelsEnabled=false до наполнения мониторинга. ratePolicy={windowMs:60000,readLimit:60,issueLimit:2}, healthPolicy={maxTickAgeMs:120000,candleGraceMs:60000,pendingAgeMs:60000,dailyGraceMs:60000,dailyEnabled:false,sourceWindowMs:86400000}. Это тестовые лимиты, не эксплуатационные. При отдельном согласовании synthetic settings можно включить settingsEnabled=true и settingsTtlMs=60000. Секреты не передавать в чат, URL, HTML или Git; не логировать заголовки и cookie.

Внешняя точка входа development-dashboard-stand.mjs разбирает конфигурацию, проверяет фиксированный scope и HTTPS origin, передаёт только две изолированные привязки в проверенный synthetic browser handler. Она не реализует Cloudflare Access и не заменяет его. Access должен быть установлен отдельно.

## 3. Приёмка

Сначала локальные CI exact SHA. После настройки внешней среды проверить отсутствие обходного публичного маршрута, чужой identity denied, отсутствие cookie 401 за Access, неправильный gateway bearer 401. Оператор за Access выполняет пустой POST /synthetic/browser/session с временным gateway bearer, без Origin; ожидается 303 и Secure/HttpOnly/SameSite=Strict cookie. С этим cookie запросить page/history/health/chart, проверить no-store, отсутствие секретов и изоляцию. Не передавать gateway bearer в браузер. Не открывать ручной браузерный login до отдельной реализации доверенного обмена Access identity на сессию. При первом запуске settings отсутствуют. Все статусы и SHA — в журнал, секреты и реальные данные — нет.

Остановить стенд после проверки: закрыть маршрут/Access, отозвать временные секреты. Сохранить только тестовые результаты. Внешняя приёмка и физический Android не выполнены до фактической проверки. [Документация журнала](EXTERNAL-ACCEPTANCE.md) относится к отдельному сценарию и не является разрешением на его запуск.
