# banger2movie

Turn a [banger.page](https://banger.page/) presentation into a narrated video and upload it to YouTube. (Work in progress.)

Design notes: [docs/design/concept.md](docs/design/concept.md) (in Japanese).

## Development

Requires Node.js 20 or later.

```sh
npm ci
npm test          # build, typecheck, unit tests (src/**/*.test.ts), acceptance tests (acceptance/)
npm run lint
```

Specs live in [docs/spec/](docs/spec/README.md) and design decisions in [docs/adr/](docs/adr/README.md).

## License

[MIT](LICENSE)
