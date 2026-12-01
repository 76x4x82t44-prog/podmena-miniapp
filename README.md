# «ПОДМЕНА». Пилот Telegram Mini App

«ПОДМЕНА» помогает сотрудникам и руководителям ПВЗ договариваться о сменах. Тестовый интерфейс находится в `telegram-test/`. Корневой `index.html` обслуживает прежнюю демонстрационную версию.

## Проверить локально

Нужны Node.js 24 и npm. Тесты используют временную PostgreSQL через PGlite и подменяют Telegram и HTTP API.

```bash
npm ci --prefix tests
npx --prefix tests playwright install chromium
npm test --prefix tests
```

На Linux, где не установлены библиотеки браузера, используйте `npx --prefix tests playwright install --with-deps chromium`. Для просмотра деморежима откройте папку через статический HTTP-сервер, затем перейдите на `/telegram-test/`.

## Проверить релизную версию

- [Готовность, изменения и блокеры](docs/RELEASE_READINESS_RU.md)
- [Тесты и скриншоты](docs/RELEASE_TEST_REPORT_RU.md)
- [Дизайн и мобильная адаптация](docs/UI_REDESIGN_RU.md)
- [Безопасность](docs/RELEASE_SECURITY_RU.md)
- [Установка](docs/RELEASE_DEPLOY_RU.md) и [откат](docs/RELEASE_ROLLBACK_RU.md)
- [Юридические условия и размещение в РФ](docs/RELEASE_LEGAL_RU.md)
- [Девять шагов владельца](docs/RELEASE_OWNER_CHECKLIST_RU.md)

## Материалы предыдущих этапов

- [Результат и архитектура](docs/IMPLEMENTATION_SUMMARY_RU.md)
- [Тесты и ограничения проверки](docs/TEST_REPORT.md)
- [Установка, мониторинг и откат](docs/DEPLOY_RUNBOOK_RU.md)
- [Имена секретов](docs/REQUIRED_SECRETS.md)
- [Проверка безопасности](docs/SECURITY_REVIEW.md)
- [Чеклист владельца](docs/USER_ACCEPTANCE_TEST_RU.md)
- [Дизайн-токены](docs/DESIGN_TOKENS_RU.md)
- [Схема аналитики](docs/ANALYTICS_SCHEMA_RU.md)
