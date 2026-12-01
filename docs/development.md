# Локальная разработка

Установите Node.js из [`.node-version`](../.node-version) с комплектным npm и запустите в графической сессии.

```sh
npm ci
npm run dev
```

Для запуска уже собранного приложения без Vite выполните из корня проекта:

```sh
npm run prepare:electron
npm run build
```

На Linux запустите `./node_modules/electron/dist/electron .`, на Windows — `.\node_modules\electron\dist\electron.exe .`. Electron берёт точку входа из `package.json`, а сборка находится в каталоге `out/`. Подготовка локального бинарника включает шифрование cookies на Linux.

```sh
npm run typecheck
npm run lint
npm test
```

Команды запуска Electron на синтетических страницах описаны в [руководстве по проверкам](testing.md).
