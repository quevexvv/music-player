# Локальная разработка

Установите Node.js из `.node-version` с комплектным npm, указанным в `package.json`.
Понадобится графическая сессия для запуска Electron.

```sh
npm ci
npm run dev
```

При первом запуске Electron скачивает свой бинарник. Команда `npm run dev` подготавливает его и включает шифрование cookies на Linux. При ручном запуске бандла выполните `npm run prepare:electron` до запуска.

`npm run build` собирает main, preload и renderer в `out/`.
`npm run typecheck`, `npm run lint` и `npm test` проверяют исходники и запускают unit-тесты.
После сборки `npm run test:integration` запускает Electron с временным профилем и проверяет офлайн-старт, IPC и локальный аудиопротокол.
