# Changelog

## [0.8.3](https://github.com/gravlax7/gravlax/compare/v0.8.2...v0.8.3) (2026-12-17)


### Features

* **seedbox:** support SSH agent authentication ([#27](https://github.com/gravlax7/gravlax/issues/27)) ([97197e7](https://github.com/gravlax7/gravlax/commit/97197e790f74c5d2d79d26875829501eb78bda5e))


### Bug Fixes

* **seedbox:** verify SSH host keys before authentication ([#26](https://github.com/gravlax7/gravlax/issues/26)) ([99968dd](https://github.com/gravlax7/gravlax/commit/99968ddbdc6f99af8c6662c2746e33efa9b46c87))

## [0.8.2](https://github.com/gravlax7/gravlax/compare/v0.8.1...v0.8.2) (2026-12-16)


### Bug Fixes

* **upload:** snapshot Solid store values before building IPC payloads ([#28](https://github.com/gravlax7/gravlax/issues/28)) ([ae777ad](https://github.com/gravlax7/gravlax/commit/ae777ad87128706214d111293cd2fc7437f455bf))

## [0.8.1](https://github.com/gravlax7/gravlax/compare/v0.8.0...v0.8.1) (2026-12-14)


### Bug Fixes

* **windows:** hide spawned tool console windows ([#24](https://github.com/gravlax7/gravlax/issues/24)) ([1de2a54](https://github.com/gravlax7/gravlax/commit/1de2a541cc603a58cf86f831c8c89a2685b83d3f))

## [0.8.0](https://github.com/gravlax7/gravlax/compare/v0.7.3...v0.8.0) (2026-12-13)


### Features

* **descriptions:** add editable description templates and local BBCode preview ([#23](https://github.com/gravlax7/gravlax/issues/23)) ([cb3070d](https://github.com/gravlax7/gravlax/commit/cb3070d02b40d2528203896b4878c095a6851c9c))
* **settings:** rework settings panels and add connection tests ([#15](https://github.com/gravlax7/gravlax/issues/15)) ([9d66b33](https://github.com/gravlax7/gravlax/commit/9d66b3390603d3010537fd57d0aaa54e37a70a41))
* **transcode:** allow editing transcode output folder names ([#22](https://github.com/gravlax7/gravlax/issues/22)) ([f7551a7](https://github.com/gravlax7/gravlax/commit/f7551a7092a35b89858bd938b8b51d8f9e1eb589))


### Bug Fixes

* handle Windows non-ASCII paths in sox/lame and unblock failed spectrals ([#21](https://github.com/gravlax7/gravlax/issues/21)) ([8512fe8](https://github.com/gravlax7/gravlax/commit/8512fe8d40ba5ab979d63083c309e665a8507931))
* **naming:** add folder template preview, brace warnings, and downconvert naming fixes ([#19](https://github.com/gravlax7/gravlax/issues/19)) ([e6e734b](https://github.com/gravlax7/gravlax/commit/e6e734b56ba1aab54d7cdfc9b7e304449350f93b))
* **settings:** remove duplicate unsaved pill from sidebar ([#17](https://github.com/gravlax7/gravlax/issues/17)) ([6a75a37](https://github.com/gravlax7/gravlax/commit/6a75a3748b4a7654b19747236148059c3cd234c6))
* **upload:** simplify tracker group search queries and add accent fallback ([#20](https://github.com/gravlax7/gravlax/issues/20)) ([f2f7e53](https://github.com/gravlax7/gravlax/commit/f2f7e53573e0b00a8cf2e15f20896d77e5096ab8))

## [0.7.3](https://github.com/gravlax7/gravlax/compare/v0.7.2...v0.7.3) (2026-12-06)


### Bug Fixes

* keep major version for release tags without v prefix ([#11](https://github.com/gravlax7/gravlax/issues/11)) ([e439d04](https://github.com/gravlax7/gravlax/commit/e439d043eefb52fa93abbbb3f861f98abfcc6360))
