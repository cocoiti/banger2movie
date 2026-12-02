# ADR の目次: upload

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-upload-oauth-loopback-pkce](../2026-12-02-upload-oauth-loopback-pkce.md) | YouTube の認可は、使う人の Desktop app の OAuth クライアントで、127.0.0.1 のループバックの受け口と PKCE（S256）の流れを Node の標準の機能だけで自前に書き、ブラウザは open・xdg-open で開き（BANGER2MOVIE_NO_BROWSER=1 で開かない）、トークンは youtube-token.json に 0600 で置き、更新の invalid_grant はトークンがないものとして扱う | docs/spec/upload.md, docs/spec/operations.md, src/upload/oauth.ts, src/upload/auth.ts, src/commands/upload.ts, src/files.ts |
