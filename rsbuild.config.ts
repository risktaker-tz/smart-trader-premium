import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginSass } from '@rsbuild/plugin-sass';
import { pluginBasicSsl } from '@rsbuild/plugin-basic-ssl';

const path = require('path');

// Smart Traders Premium serves the app under a fixed base path
// (https://dsmarttraders.com/premium). Set via PREMIUM_BASE_PATH; defaults to
// /premium so every environment (staging, production, vercel.app) uses the
// same asset URLs and OAuth redirect shape.
const PREMIUM_BASE_PATH = process.env.PREMIUM_BASE_PATH || '/premium';

export default defineConfig({
    plugins: [
        pluginSass({
            sassLoaderOptions: {
                sourceMap: true,
                sassOptions: {
                    // includePaths: [path.resolve(__dirname, 'src')],
                },
                // additionalData: `@use "${path.resolve(__dirname, 'src/components/shared/styles')}" as *;`,
            },
            exclude: /node_modules/,
        }),
        pluginReact(),
        pluginBasicSsl(),
    ],
    source: {
        entry: {
            index: './src/main.tsx',
        },
        define: {
            'process.env': {
                APP_ENV: JSON.stringify(process.env.APP_ENV),
                APP_ID: JSON.stringify(process.env.APP_ID),
                LEGACY_APP_ID: JSON.stringify(process.env.LEGACY_APP_ID),
                DERIV_REST_BASE_URL: JSON.stringify(process.env.DERIV_REST_BASE_URL),
                DERIV_PUBLIC_WS_URL: JSON.stringify(process.env.DERIV_PUBLIC_WS_URL),
                USE_DERIV_V1_API: JSON.stringify(process.env.USE_DERIV_V1_API),
                SUPABASE_URL: JSON.stringify(process.env.SUPABASE_URL),
                SUPABASE_ANON_KEY: JSON.stringify(process.env.SUPABASE_ANON_KEY),
                // i18n CDN path segments consumed by src/app/App.tsx. Without these
                // defines the translations request is built from literal "undefined"
                // segments and 404s on every page load (audit ERR-005). Defaults match
                // the upstream Deriv Bot translation hosting (verified HTTP 200):
                // https://translations.deriv.com/derivatives-bot/production/translations/en.json
                PREMIUM_BASE_PATH: JSON.stringify(PREMIUM_BASE_PATH),
                R2_PROJECT_NAME: JSON.stringify(process.env.R2_PROJECT_NAME || 'derivatives-bot'),
                CROWDIN_BRANCH_NAME: JSON.stringify(process.env.CROWDIN_BRANCH_NAME || 'production'),
            },
        },
    },
    resolve: {
        alias: {
            react: path.resolve('./node_modules/react'),
            'react-dom': path.resolve('./node_modules/react-dom'),
            '@/external': path.resolve(__dirname, './src/external'),
            '@/components': path.resolve(__dirname, './src/components'),
            '@/hooks': path.resolve(__dirname, './src/hooks'),
            '@/utils': path.resolve(__dirname, './src/utils'),
            '@/constants': path.resolve(__dirname, './src/constants'),
            '@/stores': path.resolve(__dirname, './src/stores'),
        },
    },
    output: {
        sourceMap: false,
        assetPrefix: `${PREMIUM_BASE_PATH}/`,
        copy: [
            {
                from: 'node_modules/@deriv-com/derivatives-charts/dist/*',
                to: 'js/smartcharts/[name][ext]',
                globOptions: {
                    ignore: ['**/*.LICENSE.txt', '**/*.map'],
                },
            },
            { from: 'node_modules/@deriv-com/derivatives-charts/dist/chart/assets/*', to: 'assets/[name][ext]' },
            {
                from: 'node_modules/@deriv-com/derivatives-charts/dist/chart/assets/fonts/*',
                to: 'assets/fonts/[name][ext]',
            },
            {
                from: 'node_modules/@deriv-com/derivatives-charts/dist/chart/assets/shaders/*',
                to: 'assets/shaders/[name][ext]',
            },
            // Accumulators chart — the standalone Accumulators app's own
            // SmartCharts (@deriv-com/smartcharts-champion). Its Flutter
            // engine, language chunks, fonts and sprite sheets are lazy-
            // loaded at runtime from the app's public path, so the whole
            // dist is copied (structure preserved) to /smartcharts-champion/
            // and the chart card calls setSmartChartsPublicPath(
            // '/smartcharts-champion/'). The two Flutter standalone-app
            // service-worker bootstrap files are excluded — they register a
            // SW that caches chart assets and produces a blank canvas on
            // later loads (the standalone app's own copy script excludes
            // exactly these two files).
            {
                from: 'node_modules/@deriv-com/smartcharts-champion/dist',
                to: 'smartcharts-champion',
                globOptions: {
                    ignore: [
                        '**/*.LICENSE.txt',
                        '**/*.map',
                        '**/flutter_bootstrap.js',
                        '**/flutter_service_worker.js',
                    ],
                },
            },
            { from: path.join(__dirname, 'public') },
        ],
    },
    html: {
        template: './index.html',
        templateParameters: {
            PREMIUM_BASE: PREMIUM_BASE_PATH,
        },
    },
    server: {
        port: 8443,
        compress: true,
    },
    dev: {
        hmr: true,
    },
    performance: {
        // Configure Rsbuild's native bundle analyzer
        bundleAnalyze:
            process.env.BUNDLE_ANALYZE === 'true'
                ? {
                      analyzerMode: 'server',
                      analyzerHost: 'localhost',
                      analyzerPort: 8888,
                      openAnalyzer: true,
                      generateStatsFile: true,
                      statsFilename: 'stats.json',
                  }
                : undefined,
    },
    tools: {
        rspack: {
            plugins: [],
            resolve: {},
            module: {
                rules: [
                    {
                        test: /\.xml$/,
                        exclude: /node_modules/,
                        use: 'raw-loader',
                    },
                ],
            },
        },
    },
});
