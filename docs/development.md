# Локальная разработка

Установите Node.js из `.node-version` с комплектным npm, указанным в `package.json`.
Понадобится графическая сессия для запуска Electron.

```sh
npm ci
npm run dev
```

`npm run build` собирает main, preload и renderer в `out/`.
`npm run typecheck`, `npm run lint` и `npm test` проверяют исходники и запускают unit-тесты.
