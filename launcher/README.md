# fw launcher

`fw install` copies `.framework/launcher/fw.cjs` to `~/.fw/bin/` with `fw` (POSIX) and `fw.cmd` (Windows) wrappers. Put `~/.fw/bin` on your PATH once. The launcher finds the hub from the current folder, directly or through a code repo's `.fw/repo.json`, and runs that hub's own engine, so each project uses the framework version it pinned in `framework.lock`. Outside a hub it runs the engine it came with (for `fw init`, `fw install`, `fw help`); agent hooks outside a hub do nothing.

The wrappers in this folder run the launcher straight from a framework checkout, for trying things out. The npm package's `ai-sdlc` and `fw` commands run the same launcher. It is a `.cjs` file so it runs as CommonJS whatever `package.json` sits above it.
