# VK Music Desktop

[Русская версия](README.ru.md)

An unofficial desktop client for VK Music. It opens the music site in a dedicated Electron window with a focused layout and a download button in the player.

- Listen with VK's own search, library, playlists and VK Mix.
- Save the playing track to a folder as MP3 or M4A when its source is supported.
- Sign in through VK ID. The app keeps the session when it can protect the browser's stored cookies.

## Run from source

Use the Node.js version in [`.node-version`](.node-version) and its bundled npm in a graphical desktop session.

```sh
npm ci
npm run dev
```

See the [development guide](docs/development.md) to build and run the compiled app. Target environments and audio support are described in [compatibility](docs/compatibility.md).

For Linux x64 AppImage and the Windows x64 installer, see [building releases](docs/releases.md).

## Save a track

Start playback, select **Скачать текущий трек** in the player, and choose a folder. The app gives repeated downloads a unique filename and includes metadata or artwork when available.

[Architecture](docs/architecture.md) · [Testing](docs/testing.md) · [Session and file handling](docs/security.md) · [Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)
