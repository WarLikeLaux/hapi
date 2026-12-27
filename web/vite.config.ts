import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { shareTargetPathnameFromBase } from './src/lib/sharePath'

function spaFallback(): Plugin {
    return {
        name: 'spa-fallback',
        configureServer(server) {
            server.middlewares.use((req, _res, next) => {
                const url = (req.url ?? '').split('?')[0]
                if (url === '/' || url === '' || url.includes('.') || url.startsWith('/@') || url.startsWith('/api') || url.startsWith('/socket.io') || url.startsWith('/src/')) {
                    next()
                    return
                }
                req.url = '/index.html'
                next()
            })
        }
    }
}

const base = process.env.VITE_BASE_URL || '/'
const shareAction = shareTargetPathnameFromBase(base)
const hubTarget = process.env.VITE_HUB_PROXY || 'http://127.0.0.1:3006'
const appVersion = readAppVersion()
const buildTime = process.env.VITE_HAPI_BUILD_TIME || new Date().toISOString()
const buildId = process.env.VITE_HAPI_BUILD_ID || `local-${buildTime.replace(/\D/g, '').slice(0, 14)}`

function buildInformation(): Plugin {
    const body = JSON.stringify({ buildId })
    return {
        name: 'build-information',
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                if (req.url?.split('?')[0] !== '/build-info.json') return next()
                res.setHeader('Content-Type', 'application/json')
                res.setHeader('Cache-Control', 'no-store')
                res.end(body)
            })
        },
        generateBundle() {
            this.emitFile({ type: 'asset', fileName: 'build-info.json', source: body })
        },
    }
}

function readAppVersion(): string {
    const buildInfoPath = resolve(__dirname, '../shared/src/buildInfo.ts')
    const buildInfo = readFileSync(buildInfoPath, 'utf8')
    const match = buildInfo.match(/export const APP_VERSION = ['"]([^'"]+)['"]/)

    if (!match) {
        throw new Error(`Could not read APP_VERSION from ${buildInfoPath}`)
    }

    return match[1]
}

function getManualChunkName(id: string): string | undefined {
    const normalizedId = id.replace(/\\/g, '/')
    if (normalizedId.includes('/src/lib/locales/')) {
        return 'locales'
    }

    if (!normalizedId.includes('/node_modules/')) {
        return undefined
    }

    const grammar = normalizedId.match(/\/node_modules\/@shikijs\/(?:langs|themes)\/dist\/([^/]+)\.mjs$/)
    if (grammar) return `shiki-${grammar[1]}`

    if (normalizedId.includes('/node_modules/@xterm/')) {
        return 'vendor-terminal'
    }

    if (
        normalizedId.includes('/node_modules/@assistant-ui/')
        || normalizedId.includes('/node_modules/remark-gfm/')
        || normalizedId.includes('/node_modules/hast-util-to-jsx-runtime/')
    ) {
        return 'vendor-assistant'
    }

    if (normalizedId.includes('/node_modules/@elevenlabs/')) {
        return 'vendor-voice'
    }

    return undefined
}

function copyKaTeXFonts(): Plugin {
    return {
        name: 'copy-katex-fonts',
        apply: 'build',
        generateBundle() {
            const fontsDir = resolve(__dirname, 'node_modules/katex/dist/fonts')
            for (const fileName of readdirSync(fontsDir)) {
                if (!/\.(?:ttf|woff|woff2)$/i.test(fileName)) continue
                this.emitFile({
                    type: 'asset',
                    fileName: `assets/fonts/${fileName}`,
                    source: readFileSync(resolve(fontsDir, fileName))
                })
            }
        }
    }
}

export default defineConfig({
    appType: 'spa',
    define: {
        __APP_VERSION__: JSON.stringify(appVersion),
        __BUILD_ID__: JSON.stringify(buildId),
        __BUILD_TIME__: JSON.stringify(buildTime),
    },
    server: {
        host: true,
        allowedHosts: ['hapidev.weishu.me'],
        proxy: {
            '/api': {
                target: hubTarget,
                changeOrigin: true
            },
            '/socket.io': {
                target: hubTarget,
                ws: true
            }
        }
    },
    plugins: [
        react(),
        spaFallback(),
        buildInformation(),
        copyKaTeXFonts(),
        VitePWA({
            // Stay in prompt mode: waiting updates are surfaced as an in-app
            // banner via usePwaUpdate before requesting activation. The hook
            // reloads only once the new worker controls the page; autoUpdate
            // would bypass the indicator.
            registerType: 'prompt',
            injectRegister: false,
            // Same-origin auth gateways need the browser's session to serve the manifest.
            useCredentials: true,
            includeAssets: ['favicon.ico', 'apple-touch-icon-180x180.png', 'mask-icon.svg', 'icon.png', 'notification-badge.png'],
            strategies: 'injectManifest',
            srcDir: 'src',
            filename: 'sw.ts',
            manifest: {
                name: 'HAPI',
                short_name: 'HAPI',
                description: 'AI-powered development assistant',
                // An installed Android WebAPK stores theme_color once at install time and uses it
                // as a fixed toolbar color, so any value here pins the status bar to one appearance.
                // With none, Chrome falls back to white in light mode and black in dark mode. That
                // follows the Android system uiMode, not the in-app appearance setting, so the bar
                // and the app diverge while an appearance override is active. `undefined` is
                // explicit because the plugin fills in its own #42b883 default otherwise, and the
                // resulting "theme_color is missing" build warning is wrong: theme_color is
                // optional for installability.
                theme_color: undefined,
                // Android's launch splash cannot follow the in-app theme dynamically.
                // This fork is primarily used in dark mode, so avoid a bright flash while
                // Android starts a new standalone PWA window for chat file links.
                background_color: '#1c1c1e',
                display: 'standalone',
                orientation: 'portrait',
                scope: base,
                start_url: base,
                icons: [
                    {
                        src: 'pwa-16x16.png',
                        sizes: '16x16',
                        type: 'image/png',
                        purpose: 'any'
                    },
                    {
                        src: 'pwa-24x24.png',
                        sizes: '24x24',
                        type: 'image/png',
                        purpose: 'any'
                    },
                    {
                        src: 'pwa-32x32.png',
                        sizes: '32x32',
                        type: 'image/png',
                        purpose: 'any'
                    },
                    {
                        src: 'pwa-48x48.png',
                        sizes: '48x48',
                        type: 'image/png',
                        purpose: 'any'
                    },
                    {
                        src: 'pwa-64x64.png',
                        sizes: '64x64',
                        type: 'image/png',
                        purpose: 'any'
                    },
                    {
                        src: 'pwa-192x192.png',
                        sizes: '192x192',
                        type: 'image/png',
                        purpose: 'any'
                    },
                    {
                        src: 'pwa-512x512.png',
                        sizes: '512x512',
                        type: 'image/png',
                        purpose: 'any'
                    },
                    {
                        src: 'pwa-maskable-192x192.png',
                        sizes: '192x192',
                        type: 'image/png',
                        purpose: 'maskable'
                    },
                    {
                        src: 'pwa-maskable-512x512.png',
                        sizes: '512x512',
                        type: 'image/png',
                        purpose: 'maskable'
                    }
                ],
                // Web Share Target — Android Chrome routes POSTs to /share
                // when the user picks HAPI in the system share sheet. The
                // service worker (`web/src/sw.ts`) intercepts POST /share,
                // stashes the multipart payload in IndexedDB, and 303-
                // redirects to /share?id=<transferId> for the SPA picker.
                // `*/*` is the broad fallback; explicit MIME prefixes stay
                // first because some Chrome versions only honor declared
                // prefixes when surfacing in the share sheet.
                share_target: {
                    action: shareAction,
                    method: 'POST',
                    enctype: 'multipart/form-data',
                    params: {
                        title: 'title',
                        text: 'text',
                        url: 'url',
                        files: [
                            {
                                name: 'files',
                                accept: [
                                    'image/*',
                                    'application/pdf',
                                    'text/*',
                                    'application/json',
                                    'application/zip',
                                    '*/*'
                                ]
                            }
                        ]
                    }
                }
            },
            injectManifest: {
                globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
                // KaTeX fonts keep their stable filenames across releases, so
                // they must NOT match the default dontCacheBustURLsMatching
                // (/^assets\//): Workbox then gives each font a content-hash
                // revision, and a same-named font that changed after an
                // upgrade gets a new precache key that refreshes existing
                // installations instead of surviving worker updates forever.
                dontCacheBustURLsMatching: /^assets\/(?!fonts\/)/,
                // Optional syntax grammars are cached after use, not during PWA installation.
                // The worker reads grammar URLs from the manifest for migration.
                // It filters them out before registering the installation precache.
                // The multi-agent SPA entry is about 3.2 MB after minification.
                // Keep it in the offline shell precache.
                maximumFileSizeToCacheInBytes: 4 * 1024 * 1024
            },
            devOptions: {
                enabled: true,
                type: 'module'
            }
        })
    ],
    base,
    optimizeDeps: {
        // dev 下 VitePWA 会给每个页面注入 service worker 注册，而 sw.ts 里的
        // workbox 依赖要等 SW 真正注册后才被 Vite 发现，触发一次「optimized
        // dependencies changed → reloading」的整页刷新。这个刷新会打断当时
        // 正在跑的 e2e（表现为元素凭空消失）。提前声明即可在启动时一次预构建。
        include: [
            'workbox-precaching',
            'workbox-routing',
            'workbox-strategies',
            'workbox-expiration'
        ]
    },
    resolve: {
        // 单例 React 兜底：workspace 里个别依赖（如 @radix-ui/react-popover）
        // 没被链进 web/node_modules，只能从仓库根解析，于是拿到与应用代码
        // 不同的那份 react 实例。两份 React 同时存在会让带 hook 的第三方
        // 组件在渲染时抛 "Invalid hook call"，并连累整棵 React 树卸载。
        dedupe: ['react', 'react-dom'],
        alias: {
            '@': resolve(__dirname, 'src')
        }
    },
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        rollupOptions: {
            output: {
                manualChunks(id) {
                    return getManualChunkName(id)
                }
            }
        }
    }
})
