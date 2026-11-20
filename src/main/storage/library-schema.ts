export const librarySchema = `
  CREATE TABLE folders (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    unavailable INTEGER NOT NULL DEFAULT 0,
    errors INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE tracks (
    id TEXT PRIMARY KEY,
    folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
    path TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    album TEXT NOT NULL,
    search_text TEXT NOT NULL,
    album_key TEXT NOT NULL,
    duration REAL NOT NULL,
    artwork TEXT,
    size INTEGER NOT NULL,
    modified REAL NOT NULL,
    changed REAL NOT NULL,
    available INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX tracks_folder ON tracks(folder_id);
  CREATE INDEX tracks_order ON tracks(album_key, search_text, id);
  CREATE TABLE playlists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE
  ) STRICT;
  CREATE TABLE playlist_tracks (
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    PRIMARY KEY (playlist_id, track_id)
  ) STRICT;
  CREATE INDEX playlist_order ON playlist_tracks(playlist_id, position);
  CREATE TABLE queue_tracks (
    position INTEGER PRIMARY KEY,
    original_position INTEGER NOT NULL,
    track_id TEXT NOT NULL UNIQUE REFERENCES tracks(id) ON DELETE CASCADE
  ) STRICT;
  CREATE TABLE queue_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    track_id TEXT REFERENCES tracks(id) ON DELETE SET NULL,
    seconds REAL NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    shuffle INTEGER NOT NULL DEFAULT 0,
    repeat TEXT NOT NULL DEFAULT 'off' CHECK (repeat IN ('off', 'all', 'one'))
  ) STRICT;
  INSERT INTO queue_state(singleton) VALUES (1);
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    track_id TEXT REFERENCES tracks(id) ON DELETE SET NULL
  ) STRICT;
  PRAGMA user_version = 1;
`
