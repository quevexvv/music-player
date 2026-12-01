# Сборки для Linux и Windows

## Linux x64

Установите версию Node.js из [`.node-version`](../.node-version) и выполните:

```sh
npm ci
npm run prepare:electron
npm run build
npm run dist:linux
```

Файл `vk-music-desktop-<версия>-linux-x64.AppImage` появится в каталоге `release/`. Для запуска AppImage может потребоваться FUSE 2 в системе. Node.js нужен только для сборки.

Workflow `Linux Release` собирает AppImage и SHA-256, сохраняет их как артефакт `linux-x64` и прикладывает к опубликованному GitHub-релизу. Чтобы добавить сборку к уже опубликованному релизу, запустите workflow вручную и укажите его тег, например `v0.1.0`.

## Windows x64

Установите версию Node.js из [`.node-version`](../.node-version) и выполните:

```powershell
npm ci
npm run build
npm run dist:win
```

Файл `vk-music-desktop-<версия>-windows-x64.exe` появится в каталоге `release/`. Node.js нужен для сборки. Установщик содержит Electron и запускает приложение напрямую.

Задание Windows в GitHub Actions проверяет установку и открытие окна, затем сохраняет установщик и `SHA256SUMS.txt` в артефакт `windows-x64`. Для выпуска используйте артефакт успешной проверки коммита, на который указывает тег. Установщик собирается без цифровой подписи, а SHA-256 позволяет проверить целостность скачанного файла.
